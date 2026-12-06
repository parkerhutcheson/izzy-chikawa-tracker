// DEMO=1 mode: a pretend Haneda -> Sapporo hop that loops every 20 minutes,
// so you can see the page working even when the real jet is asleep.

const { AIRPORTS, distanceKm, POSSIBLE_FROM_HANEDA } = require('./airports');

function lerp(a, b, t) { return a + (b - a) * t; }

function bearing(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

function demoStatus(tail) {
  const o = AIRPORTS.HND;
  const d = AIRPORTS.CTS;
  const cycle = 20 * 60 * 1000;
  const t = (Date.now() % cycle) / cycle; // 0..1
  const lat = lerp(o.lat, d.lat, t);
  const lon = lerp(o.lon, d.lon, t);
  const alt = t < 0.2 ? Math.round(35000 * (t / 0.2)) : t > 0.8 ? Math.round(35000 * ((1 - t) / 0.2)) : 35000;
  const vr = t < 0.2 ? 2200 : t > 0.8 ? -1800 : 0;
  const total = distanceKm(o.lat, o.lon, d.lat, d.lon);
  const left = distanceKm(lat, lon, d.lat, d.lon);
  const trail = [];
  for (let i = 0; i <= 30; i++) {
    const s = (t * i) / 30;
    trail.push([lerp(o.lat, d.lat, s) + Math.sin(s * 6) * 0.05, lerp(o.lon, d.lon, s)]);
  }
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const depAt = now - t * 90 * 60000;
  const arrAt = depAt + 90 * 60000;
  const leg = (num, from, to, dep, arr, status) => ({
    number: num, callsign: null, status, from, to,
    depScheduled: iso(dep), depEstimated: iso(dep), arrScheduled: iso(arr), arrEstimated: iso(arr),
  });
  const flights = [
    leg('NH 661', AIRPORTS.HND, AIRPORTS.NGS, depAt - 5 * 3600000, depAt - 3 * 3600000, 'Arrived'),
    leg('NH 664', AIRPORTS.NGS, AIRPORTS.HND, depAt - 2.5 * 3600000, depAt - 45 * 60000, 'Arrived'),
    leg('NH 63', o, d, depAt, arrAt, 'EnRoute'),
    leg('NH 70', d, o, arrAt + 60 * 60000, arrAt + 155 * 60000, 'Expected'),
  ];
  const live = {
    found: true, source: 'demo', hex: '86e4d0', callsign: 'ANA63', flightNumber: 'NH 63', type: 'B763',
    lat, lon, onGround: false, altFt: alt, speedKt: 470, track: Math.round(bearing(lat, lon, d.lat, d.lon)),
    vertRateFpm: vr, squawk: '1200', seenSec: 2,
  };
  return {
    demo: true,
    tail,
    aircraft: { name: 'ANA Chiikawa Jet', type: 'Boeing 767-300ER', registration: tail },
    now: iso(now),
    phase: 'air',
    live,
    liveSource: 'demo',
    liveError: null,
    liveCheckedAt: iso(now),
    nextLiveCheckAt: iso(now + 30000),
    lastSeen: { at: iso(now), lat, lon, onGround: false, altFt: alt, callsign: 'ANA63', flightNumber: 'NH 63', airport: null },
    trail,
    route: { origin: o, destination: d, source: 'demo' },
    progress: { pct: Math.round((1 - left / total) * 100), totalKm: Math.round(total), leftKm: Math.round(left), etaMin: Math.round((left / (470 * 1.852)) * 60) + 5 },
    groundAirport: null,
    schedule: { enabled: true, fetchedAt: iso(now), nextRefreshAt: iso(now + 4 * 3600000), error: null, date: null, flights },
    legs: { previous: flights[1], current: flights[2], next: flights[3] },
    possibleDestinations: POSSIBLE_FROM_HANEDA.map((c) => AIRPORTS[c]),
    hub: AIRPORTS.HND,
  };
}

module.exports = { demoStatus };
