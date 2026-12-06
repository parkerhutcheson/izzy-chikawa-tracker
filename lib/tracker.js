// The brains: fetches the jet's live position, route and schedule from free
// APIs, caches everything so we stay well inside free limits, and merges it
// into one friendly status object for the page.

const fs = require('fs');
const path = require('path');
const { findAirport, distanceKm, nearestAirport, AIRPORTS, POSSIBLE_FROM_HANEDA } = require('./airports');

const TAIL = (process.env.TAIL || 'JA609A').toUpperCase();
const LIVE_TTL_MS = Number(process.env.LIVE_REFRESH_SEC || 30) * 1000;
const SCHEDULE_TTL_MS = Number(process.env.SCHEDULE_REFRESH_MIN || 240) * 60 * 1000;
const ROUTE_TTL_MS = 6 * 60 * 60 * 1000;
const AERODATABOX_KEY = process.env.AERODATABOX_KEY || process.env.RAPIDAPI_KEY || '';
const AERODATABOX_PROVIDER = (process.env.AERODATABOX_PROVIDER || 'rapidapi').toLowerCase();
const DATA_FILE = path.join(__dirname, '..', 'data', 'cache.json');
const UA = 'IzzyChiikawaJetRadar/1.0 (personal hobby tracker)';

// ---------------------------------------------------------------- helpers

async function getJson(url, { headers = {}, timeoutMs = 8000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: ctrl.signal });
    if (res.status === 404) return { status: 404, body: null };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  } finally {
    clearTimeout(t);
  }
}

// ANA's ADS-B callsign is "ANA661"; humans know it as flight "NH 661".
function callsignToFlight(cs) {
  if (!cs) return null;
  const m = String(cs).trim().toUpperCase().match(/^([A-Z]{3})(\d{1,4}[A-Z]?)$/);
  if (!m) return null;
  const iata = { ANA: 'NH', AKX: 'NH', ADO: 'HD', SNJ: '6J', SFJ: '7G' }[m[1]];
  return iata ? `${iata} ${m[2]}` : `${m[1]} ${m[2]}`;
}

function tokyoDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(d); // YYYY-MM-DD
}

function tokyoHour() {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', hour12: false }).format(new Date()));
}

// AeroDataBox times look like "2026-10-19 23:15Z" (or older "...Utc" strings).
function parseAdbTime(t) {
  if (!t) return null;
  const raw = typeof t === 'string' ? t : t.utc || null;
  if (!raw) return null;
  const iso = raw.trim().replace(' ', 'T').replace(/Z?$/, 'Z');
  const d = new Date(iso);
  return isNaN(d) ? null : d.toISOString();
}

// ---------------------------------------------------------------- persistent cache
// Render's free disk is wiped on restart, so this is best-effort: it just
// helps us remember the last known spot between quick restarts.

const state = {
  live: { at: 0, data: null, error: null, inflight: null },
  schedule: { at: 0, data: null, error: null, inflight: null, calls: 0 },
  routes: new Map(), // callsign -> { at, data }
  lastSeen: null,
  trail: [],
  trailCallsign: null,
};

function loadDisk() {
  try {
    const saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (saved.tail !== TAIL) return;
    state.lastSeen = saved.lastSeen || null;
    if (saved.schedule) Object.assign(state.schedule, { at: saved.schedule.at || 0, data: saved.schedule.data || null });
    state.trail = saved.trail || [];
    state.trailCallsign = saved.trailCallsign || null;
  } catch (_) { /* first run */ }
}

let saveTimer = null;
function saveDisk() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify({
        tail: TAIL,
        lastSeen: state.lastSeen,
        schedule: { at: state.schedule.at, data: state.schedule.data },
        trail: state.trail,
        trailCallsign: state.trailCallsign,
      }));
    } catch (e) { console.warn('[cache] could not save:', e.message); }
  }, 1000);
}
loadDisk();

// ---------------------------------------------------------------- live position (free, no key)
// Three community ADS-B networks that share the same response format. We try
// them in order and use the first one that answers.

const LIVE_PROVIDERS = [
  { name: 'airplanes.live', url: (r) => `https://api.airplanes.live/v2/reg/${r}` },
  { name: 'adsb.lol', url: (r) => `https://api.adsb.lol/v2/reg/${r}` },
  { name: 'adsb.fi', url: (r) => `https://opendata.adsb.fi/api/v2/registration/${r}` },
];

async function fetchLiveOnce() {
  const errors = [];
  for (const p of LIVE_PROVIDERS) {
    try {
      const { body } = await getJson(p.url(TAIL));
      const list = (body && (body.ac || body.aircraft)) || [];
      const ac = list.find((a) => (a.r || '').toUpperCase() === TAIL) || list[0];
      if (!ac || typeof ac.lat !== 'number') return { found: false, source: p.name };
      const onGround = ac.alt_baro === 'ground' || ac.ground === true;
      const callsign = (ac.flight || '').trim() || null;
      return {
        found: true,
        source: p.name,
        hex: ac.hex || null,
        callsign,
        flightNumber: callsignToFlight(callsign),
        type: ac.t || 'B763',
        lat: ac.lat,
        lon: ac.lon,
        onGround,
        altFt: onGround ? 0 : (typeof ac.alt_baro === 'number' ? ac.alt_baro : ac.alt_geom ?? null),
        speedKt: ac.gs ?? null,
        track: ac.track ?? ac.true_heading ?? ac.mag_heading ?? null,
        vertRateFpm: ac.baro_rate ?? ac.geom_rate ?? 0,
        squawk: ac.squawk || null,
        seenSec: ac.seen_pos ?? ac.seen ?? 0,
      };
    } catch (e) {
      errors.push(`${p.name}: ${e.name === 'AbortError' ? 'timeout' : e.message}`);
    }
  }
  throw new Error(errors.join(' · '));
}

async function getLive() {
  const s = state.live;
  if (Date.now() - s.at < LIVE_TTL_MS) return s;
  if (!s.inflight) {
    s.inflight = (async () => {
      try {
        s.data = await fetchLiveOnce();
        s.error = null;
        if (s.data.found) rememberPosition(s.data);
      } catch (e) {
        s.error = e.message;
        console.warn('[live]', e.message);
      } finally {
        s.at = Date.now();
        s.inflight = null;
      }
    })();
  }
  await s.inflight;
  return s;
}

function rememberPosition(d) {
  const ap = d.onGround ? nearestAirport(d.lat, d.lon) : null;
  state.lastSeen = {
    at: new Date(Date.now() - (d.seenSec || 0) * 1000).toISOString(),
    lat: d.lat, lon: d.lon, onGround: d.onGround, altFt: d.altFt,
    callsign: d.callsign, flightNumber: d.flightNumber,
    airport: ap,
  };
  // Breadcrumb trail for the current flight (reset when the callsign changes).
  if (d.callsign !== state.trailCallsign) {
    state.trail = [];
    state.trailCallsign = d.callsign;
  }
  if (!d.onGround) {
    const last = state.trail[state.trail.length - 1];
    if (!last || last[0] !== d.lat || last[1] !== d.lon) state.trail.push([d.lat, d.lon]);
    if (state.trail.length > 400) state.trail.shift();
  }
  saveDisk();
}

// ---------------------------------------------------------------- route by callsign (free, no key)

async function getRoute(callsign) {
  if (!callsign) return null;
  const hit = state.routes.get(callsign);
  if (hit && Date.now() - hit.at < ROUTE_TTL_MS) return hit.data;
  let data = null;
  try {
    const { body } = await getJson(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`);
    const fr = body && body.response && body.response.flightroute;
    if (fr && fr.origin && fr.destination) {
      const toAp = (a) => ({
        iata: a.iata_code, icao: a.icao_code,
        name: (findAirport(a.iata_code) || {}).name || a.name,
        city: (findAirport(a.iata_code) || {}).city || a.municipality,
        lat: a.latitude, lon: a.longitude,
      });
      data = { origin: toAp(fr.origin), destination: toAp(fr.destination), source: 'adsbdb' };
    }
  } catch (e) {
    console.warn('[route]', e.message);
  }
  state.routes.set(callsign, { at: Date.now(), data });
  return data;
}

// ---------------------------------------------------------------- schedule (optional free AeroDataBox key)

function adbUrl(pathPart) {
  if (AERODATABOX_PROVIDER === 'apimarket') {
    return { url: `https://prod.api.market/api/v1/aedbx/aerodatabox${pathPart}`, headers: { 'x-magicapi-key': AERODATABOX_KEY } };
  }
  return {
    url: `https://aerodatabox.p.rapidapi.com${pathPart}`,
    headers: { 'X-RapidAPI-Key': AERODATABOX_KEY, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' },
  };
}

function normalizeAdbFlight(f) {
  const ap = (side) => {
    const a = (side && side.airport) || {};
    const known = findAirport(a.iata || a.icao) || {};
    return {
      iata: a.iata || known.iata || null,
      icao: a.icao || known.icao || null,
      name: known.name || a.shortName || a.name || a.iata || '?',
      city: known.city || a.municipalityName || '',
      lat: (a.location && a.location.lat) ?? known.lat ?? null,
      lon: (a.location && a.location.lon) ?? known.lon ?? null,
    };
  };
  const dep = f.departure || {};
  const arr = f.arrival || {};
  return {
    number: f.number || null,
    callsign: f.callSign || null,
    status: f.status || 'Unknown',
    from: ap(dep),
    to: ap(arr),
    depScheduled: parseAdbTime(dep.scheduledTime || dep.scheduledTimeUtc),
    depEstimated: parseAdbTime(dep.revisedTime || dep.runwayTime || dep.predictedTime || dep.actualTimeUtc),
    arrScheduled: parseAdbTime(arr.scheduledTime || arr.scheduledTimeUtc),
    arrEstimated: parseAdbTime(arr.revisedTime || arr.runwayTime || arr.predictedTime || arr.actualTimeUtc),
    depGate: dep.gate || null,
    arrGate: arr.gate || null,
  };
}

async function fetchScheduleOnce() {
  const { url, headers } = adbUrl(`/flights/reg/${TAIL}/${tokyoDate()}?withAircraftImage=false&withLocation=false`);
  state.schedule.calls += 1;
  const { status, body } = await getJson(url, { headers, timeoutMs: 12000 });
  if (status === 404 || !body) return { date: tokyoDate(), flights: [] };
  const list = Array.isArray(body) ? body : body.items || [];
  const flights = list.map(normalizeAdbFlight).sort((a, b) => (a.depScheduled || '').localeCompare(b.depScheduled || ''));
  return { date: tokyoDate(), flights };
}

async function getSchedule() {
  const s = state.schedule;
  if (!AERODATABOX_KEY) return { enabled: false };
  // After an error, try again in 15 min instead of waiting the full interval.
  const due = Date.now() - s.at > (s.error ? 15 * 60000 : SCHEDULE_TTL_MS) || (s.data && s.data.date !== tokyoDate());
  // Japanese domestic flying basically stops overnight, so don't spend free
  // credits between 23:00 and 05:00 Tokyo time unless we have nothing at all.
  const h = tokyoHour();
  const quietHours = h >= 23 || h < 5;
  const shouldRefresh = due && (!s.data || !quietHours);
  if (shouldRefresh && !s.inflight) {
    s.inflight = (async () => {
      try {
        s.data = await fetchScheduleOnce();
        s.error = null;
        saveDisk();
      } catch (e) {
        s.error = e.message;
        console.warn('[schedule]', e.message);
      } finally {
        s.at = Date.now();
        s.inflight = null;
      }
    })();
  }
  if (s.inflight && !s.data) await s.inflight; // first load: wait for it
  return {
    enabled: true,
    fetchedAt: s.at ? new Date(s.at).toISOString() : null,
    nextRefreshAt: s.at ? new Date(s.at + SCHEDULE_TTL_MS).toISOString() : null,
    error: s.error,
    date: s.data ? s.data.date : null,
    flights: s.data ? s.data.flights : [],
  };
}

// ---------------------------------------------------------------- merge it all

function pickScheduledLegs(flights) {
  const now = Date.now();
  const t = (iso) => (iso ? new Date(iso).getTime() : NaN);
  const doneStatuses = /arrived|landed|diverted|canceled|cancelled/i;
  const current = flights.find((f) => /enroute|departed|approaching/i.test(f.status)) ||
    flights.find((f) => t(f.depEstimated || f.depScheduled) <= now && now <= t(f.arrEstimated || f.arrScheduled) + 10 * 60000 && !doneStatuses.test(f.status));
  const next = flights.find((f) => f !== current && t(f.depEstimated || f.depScheduled) > now && !/cancel/i.test(f.status));
  const prev = [...flights].reverse().find((f) => f !== current && t(f.arrEstimated || f.arrScheduled) <= now);
  return { current: current || null, next: next || null, previous: prev || null };
}

function computeProgress(live, route) {
  if (!live || !live.found || live.onGround || !route) return null;
  const { origin: o, destination: d } = route;
  if ([o.lat, o.lon, d.lat, d.lon].some((v) => typeof v !== 'number')) return null;
  const total = distanceKm(o.lat, o.lon, d.lat, d.lon);
  const left = distanceKm(live.lat, live.lon, d.lat, d.lon);
  const pct = Math.max(0, Math.min(100, Math.round((1 - left / total) * 100)));
  const kmh = (live.speedKt || 0) * 1.852;
  return {
    pct,
    totalKm: Math.round(total),
    leftKm: Math.round(left),
    etaMin: kmh > 100 ? Math.round((left / kmh) * 60) + 5 : null, // +5 min for the approach & taxi-ish fudge
  };
}

async function getStatus() {
  if (process.env.DEMO === '1') return require('./demo').demoStatus(TAIL);

  const [liveState, schedule] = await Promise.all([getLive(), getSchedule()]);
  const live = liveState.data;
  const legs = schedule.enabled ? pickScheduledLegs(schedule.flights || []) : { current: null, next: null, previous: null };

  // Route: trust live callsign lookup first, then the schedule.
  let route = null;
  if (live && live.found && !live.onGround) route = await getRoute(live.callsign);
  if (!route && legs.current) route = { origin: legs.current.from, destination: legs.current.to, source: 'schedule' };

  let phase = 'unknown';
  if (live && live.found) phase = live.onGround ? 'ground' : 'air';
  else if (legs.current) phase = 'air-maybe'; // scheduled to be flying but no radar ping

  const seenAirport = state.lastSeen && state.lastSeen.airport;
  const groundAirport =
    (live && live.found && live.onGround && nearestAirport(live.lat, live.lon)) ||
    (phase !== 'air' && legs.previous && findAirport(legs.previous.to.iata)) ||
    (phase !== 'air' && seenAirport) || null;

  return {
    tail: TAIL,
    aircraft: { name: 'ANA Chiikawa Jet', type: 'Boeing 767-300ER', registration: TAIL },
    now: new Date().toISOString(),
    phase,
    live: live && live.found ? live : null,
    liveSource: live ? live.source : null,
    liveError: liveState.error,
    liveCheckedAt: liveState.at ? new Date(liveState.at).toISOString() : null,
    nextLiveCheckAt: new Date(liveState.at + LIVE_TTL_MS).toISOString(),
    lastSeen: state.lastSeen,
    trail: phase === 'air' ? state.trail : [],
    route,
    progress: computeProgress(live, route),
    groundAirport,
    schedule,
    legs,
    possibleDestinations: POSSIBLE_FROM_HANEDA.map((c) => AIRPORTS[c]),
    hub: AIRPORTS.HND,
  };
}

module.exports = { getStatus, TAIL, _test: { callsignToFlight, parseAdbTime, normalizeAdbFlight, pickScheduledLegs } };
