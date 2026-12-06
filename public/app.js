/* Izzy's Chiikawa Jet Radar — front end. Plain JS, no build step. */
(() => {
  const POLL_MS = 30_000;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let last = null;
  let follow = true;
  let pollTimer = null;
  let firstFit = true;

  // ------------------------------------------------------------ time helpers
  const myTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const inJapan = myTz === 'Asia/Tokyo';
  const fmt = (iso, tz) => iso ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(iso)) : '—';
  const fmtDay = (iso, tz) => iso ? new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(iso)) : '—';
  const both = (iso) => {
    if (!iso) return '—';
    if (inJapan) return `${fmt(iso, 'Asia/Tokyo')}`;
    return `${fmt(iso, 'Asia/Tokyo')} Japan · ${fmtDay(iso, myTz)} your time`;
  };
  const ago = (iso) => {
    if (!iso) return '';
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  };
  const dur = (min) => (min == null ? '' : min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min} min`);
  const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  const place = (ap) => (ap ? ap.city || ap.name || ap.iata : '?');

  // ------------------------------------------------------------ map
  const map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true }).setView([36.2, 137.5], 5);
  L.control.zoom({ position: 'topright' }).addTo(map);
  // OpenStreetMap's own tiles: free, no API key. (CARTO's basemaps now return an "API KEY REQUIRED" watermark.)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const layers = {
    pins: L.layerGroup().addTo(map),
    route: L.layerGroup().addTo(map),
    trail: L.layerGroup().addTo(map),
    jet: L.layerGroup().addTo(map),
  };

  const planeSvg = (color, sleepy) => `
    <svg viewBox="0 0 64 64" width="44" height="44" style="display:block;filter:drop-shadow(0 2px 2px rgba(91,64,64,.35))">
      <path d="M32 3c3 0 5 4 5 9v12l21 13v6l-21-6v12l7 5v5l-12-3-12 3v-5l7-5V37L6 43v-6l21-13V12c0-5 2-9 5-9z"
        fill="${color}" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="32" cy="14" r="2.2" fill="#fff"/>
      ${sleepy ? '' : '<circle cx="24" cy="31" r="2" fill="#ffb3c6"/><circle cx="40" cy="31" r="2" fill="#ffb3c6"/>'}
    </svg>`;

  function jetIcon(track, sleepy) {
    const color = sleepy ? '#c9b3b9' : '#f58aa8';
    return L.divIcon({
      className: '',
      iconSize: [44, 44],
      iconAnchor: [22, 22],
      html: `<div class="jet-icon" style="position:relative;transform:rotate(${sleepy ? 0 : track || 0}deg)">
               ${sleepy ? '' : '<div class="halo"></div>'}${planeSvg(color, sleepy)}
             </div>${sleepy ? '<div style="position:absolute;top:-14px;right:-14px;font-size:16px">💤</div>' : ''}`,
    });
  }

  function apPin(ap, main) {
    return L.marker([ap.lat, ap.lon], {
      icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<span class="ap-pin ${main ? 'main' : ''}">${esc(ap.iata)}</span>` }),
      keyboard: false,
    }).bindPopup(`<b>${esc(ap.name)}</b><br>${esc(ap.city || '')}`);
  }

  function drawMap(d) {
    Object.values(layers).forEach((l) => l.clearLayers());
    const focus = [];

    // Little pins for every airport it might visit.
    const routeCodes = new Set([d.route?.origin?.iata, d.route?.destination?.iata]);
    (d.possibleDestinations || []).concat(d.hub ? [d.hub] : []).forEach((ap) => {
      if (!routeCodes.has(ap.iata)) apPin(ap, false).addTo(layers.pins);
    });

    if (d.route && d.route.origin?.lat != null && d.route.destination?.lat != null) {
      const o = d.route.origin, t = d.route.destination;
      L.polyline([[o.lat, o.lon], [t.lat, t.lon]], { color: '#9fd2ff', weight: 4, dashArray: '2 10', lineCap: 'round' }).addTo(layers.route);
      apPin(o, true).addTo(layers.route);
      apPin(t, true).addTo(layers.route);
      focus.push([o.lat, o.lon], [t.lat, t.lon]);
    }

    if (d.trail && d.trail.length > 1) {
      L.polyline(d.trail, { color: '#f58aa8', weight: 4, opacity: 0.85, lineCap: 'round' }).addTo(layers.trail);
    }

    let jetPos = null;
    if (d.live) {
      jetPos = [d.live.lat, d.live.lon];
      L.marker(jetPos, { icon: jetIcon(d.live.track, d.live.onGround), zIndexOffset: 1000 })
        .bindPopup(`<b>${esc(d.live.flightNumber || d.live.callsign || d.tail)}</b><br>${d.live.onGround ? 'on the ground' : `${Math.round(d.live.altFt || 0).toLocaleString()} ft`}`)
        .addTo(layers.jet);
    } else if (d.lastSeen) {
      jetPos = [d.lastSeen.lat, d.lastSeen.lon];
      L.marker(jetPos, { icon: jetIcon(0, true), zIndexOffset: 1000, opacity: 0.85 })
        .bindPopup(`Last spotted here ${esc(ago(d.lastSeen.at))}`)
        .addTo(layers.jet);
    } else if (d.groundAirport?.lat != null) {
      // Radar can't see it (transponder off), but the schedule says it's parked here.
      const ap = d.groundAirport;
      jetPos = [ap.lat, ap.lon];
      L.marker(jetPos, { icon: jetIcon(0, true), zIndexOffset: 1000 })
        .bindPopup(`<b>Napping at ${esc(ap.name)}</b><br>${d.legs?.previous?.number ? `arrived as ${esc(d.legs.previous.number)}` : 'parked for now'}`)
        .addTo(layers.jet);
    }
    if (jetPos) focus.push(jetPos);

    // Parked = zoom right in on the airport so you can see where it's resting.
    const parked = jetPos && !(d.live && !d.live.onGround) && !(d.phase === 'air' || d.phase === 'air-maybe');

    if (!follow) return;
    if (d.live && !d.live.onGround && !firstFit) {
      map.panTo(jetPos, { animate: true });
    } else if (parked) {
      if (firstFit) map.setView(jetPos, d.live ? 15 : 13);
      else if (!map.getBounds().contains(jetPos)) map.panTo(jetPos, { animate: true });
    } else if (focus.length > 1) {
      map.fitBounds(focus, { padding: [40, 40], maxZoom: 8 });
    } else if (focus.length === 1) {
      map.setView(focus[0], d.live && !d.live.onGround ? 7 : 9);
    } else if (firstFit) {
      map.fitBounds([[24.2, 123.8], [45.5, 145.8]], { padding: [10, 10] });
    }
    firstFit = false;
  }

  $('btnFollow').onclick = () => {
    follow = !follow;
    $('btnFollow').classList.toggle('on', follow);
    firstFit = true;
    if (follow && last) drawMap(last);
  };
  $('btnJapan').onclick = () => {
    follow = false;
    $('btnFollow').classList.remove('on');
    map.fitBounds([[24.2, 123.8], [45.5, 145.8]], { padding: [10, 10] });
  };
  map.on('dragstart', () => { follow = false; $('btnFollow').classList.remove('on'); });

  // ------------------------------------------------------------ hero
  function hero(d) {
    const h = $('hero');
    h.classList.remove('air', 'ground');
    let emoji = '🙈', title = 'Hiding somewhere…', sub = 'The radar can’t see it right now — it might be parked with its transponder off.';
    const next = d.legs?.next;
    const nextLine = next ? `Next up: ${next.number || 'a flight'} to ${place(next.to)} · ${both(next.depEstimated || next.depScheduled)}` : null;

    if (d.phase === 'air' && d.live) {
      h.classList.add('air');
      const vr = d.live.vertRateFpm || 0;
      emoji = '✈️';
      title = vr > 600 ? 'Going up, up, up!' : vr < -600 ? 'Coming in for a landing~' : 'Cruising through the clouds ☁️';
      const fl = d.live.flightNumber || d.live.callsign || 'Flying';
      sub = d.route ? `${fl} · ${place(d.route.origin)} → ${place(d.route.destination)}` : `${fl} · somewhere over Japan`;
      if (d.progress?.etaMin != null) sub += ` · lands in ~${dur(d.progress.etaMin)}`;
    } else if (d.phase === 'ground' || (!d.live && d.lastSeen?.onGround) || (d.phase !== 'air-maybe' && d.groundAirport && !d.live)) {
      h.classList.add('ground');
      const ap = d.groundAirport || d.lastSeen?.airport;
      emoji = '💤';
      title = ap ? `Taking a little nap at ${ap.name}` : 'Resting on the ground';
      const prev = d.legs?.previous;
      const arrived = prev && prev.to?.iata === ap?.iata
        ? `Landed as ${prev.number || 'a flight'} from ${place(prev.from)} · ${both(prev.arrEstimated || prev.arrScheduled)}`
        : null;
      sub = nextLine || arrived || (d.live || !d.lastSeen?.at ? 'Waiting for its next adventure' : `Last spotted ${ago(d.lastSeen.at)}. Waiting for its next adventure`);
    } else if (d.phase === 'air-maybe' && d.legs?.current) {
      const c = d.legs.current;
      h.classList.add('air');
      emoji = '☁️';
      title = 'Probably flying! (just out of radar range)';
      sub = `${c.number || ''} ${place(c.from)} → ${place(c.to)} · due ${both(c.arrEstimated || c.arrScheduled)}`;
    } else if (d.lastSeen) {
      emoji = '🫥';
      title = 'Off the radar right now';
      sub = `Last spotted ${ago(d.lastSeen.at)}${d.lastSeen.flightNumber ? ` as ${d.lastSeen.flightNumber}` : ''}.`;
      if (nextLine) sub += ` ${nextLine}`;
    } else if (nextLine) {
      emoji = '⏳';
      title = 'Getting ready for take-off';
      sub = nextLine;
    }
    $('heroEmoji').textContent = emoji;
    $('heroTitle').textContent = title;
    $('heroSub').textContent = sub;
    $('demoPill').hidden = !d.demo;
  }

  // ------------------------------------------------------------ route progress
  function routeCard(d) {
    const r = d.route;
    const show = !!(r && (d.phase === 'air' || d.phase === 'air-maybe'));
    $('routeCard').hidden = !show;
    if (!show) return;
    $('fromCode').textContent = r.origin.iata || '?';
    $('fromCity').textContent = place(r.origin);
    $('toCode').textContent = r.destination.iata || '?';
    $('toCity').textContent = place(r.destination);
    const p = d.progress;
    const pct = p ? p.pct : 50;
    $('progFill').style.width = `${pct}%`;
    $('progPlane').style.left = `${pct}%`;
    $('progMeta').textContent = p
      ? `${p.pct}% of the way · ${p.leftKm.toLocaleString()} km (${Math.round(p.leftKm * 0.621).toLocaleString()} mi) to go`
      : 'somewhere in between ✨';
  }

  // ------------------------------------------------------------ stats
  function stats(d) {
    const l = d.live;
    const set = (id, v, sub) => { $(id).textContent = v; $(id + 'Sub').textContent = sub || ''; };
    if (!l) {
      set('sAlt', '—', 'no radar ping');
      set('sSpd', '—', '');
      set('sHdg', '—', '');
      set('sFlt', d.lastSeen?.flightNumber || d.legs?.next?.number || '—', d.lastSeen ? `seen ${ago(d.lastSeen.at)}` : '');
      return;
    }
    if (l.onGround) set('sAlt', 'ground', 'wheels down 🛞');
    else set('sAlt', `${Math.round(l.altFt || 0).toLocaleString()} ft`, `${Math.round((l.altFt || 0) * 0.3048).toLocaleString()} m ${l.vertRateFpm > 600 ? '⬆️' : l.vertRateFpm < -600 ? '⬇️' : ''}`);
    set('sSpd', l.speedKt != null ? `${Math.round(l.speedKt)} kt` : '—', l.speedKt != null ? `${Math.round(l.speedKt * 1.852)} km/h · ${Math.round(l.speedKt * 1.151)} mph` : '');
    set('sHdg', l.track != null ? `${Math.round(l.track)}°` : '—', l.track != null ? `heading ${compass(l.track)}` : '');
    set('sFlt', l.flightNumber || l.callsign || '—', `${l.callsign || ''} · via ${l.source}`);
  }

  // ------------------------------------------------------------ schedule
  function pillFor(f, d) {
    const s = (f.status || '').toLowerCase();
    if (f === d.legs?.current || /enroute|departed|approaching/.test(s)) return '<span class="pill air">in the air</span>';
    if (/arrived|landed/.test(s)) return '<span class="pill done">landed ✓</span>';
    if (/cancel/.test(s)) return '<span class="pill bad">canceled</span>';
    if (/delay/.test(s)) return '<span class="pill bad">delayed</span>';
    if (f === d.legs?.next) return '<span class="pill next">up next!</span>';
    return `<span class="pill">${esc(f.status || 'scheduled')}</span>`;
  }

  function schedule(d) {
    const s = d.schedule || {};
    $('adbCredit').hidden = !s.enabled;
    if (!s.enabled) {
      $('schedCard').hidden = true;
      console.info('Tip: set AERODATABOX_KEY on the server to show today\'s flight list (see README).');
      return;
    }
    $('schedCard').hidden = false;
    const flights = s.flights || [];
    if (!flights.length) {
      $('schedBody').innerHTML = `<div class="empty"><div class="big">🍃</div><p class="muted">No flights listed for ${esc(d.tail)} yet today.<br>ANA picks the Chiikawa Jet's routes on the day, so check back later!</p>${s.error ? '<p class="tiny muted">(couldn’t reach the schedule service just now — will try again soon)</p>' : ''}</div>`;
      return;
    }
    const items = flights.map((f) => {
      const cls = f === d.legs?.current ? 'now' : f === d.legs?.next ? 'next' : /arrived|landed/i.test(f.status) ? 'done' : '';
      const dep = f.depEstimated || f.depScheduled;
      const arr = f.arrEstimated || f.arrScheduled;
      return `<li class="leg ${cls}">
        <span class="num">${esc(f.number || '—')}</span>
        <span class="path">${esc(f.from.iata || '?')} → ${esc(f.to.iata || '?')} <span class="muted" style="font-weight:400;font-size:12px">${esc(place(f.from))} to ${esc(place(f.to))}</span></span>
        ${pillFor(f, d)}
        <span class="times">🛫 ${esc(both(dep))}<br>🛬 ${esc(both(arr))}</span>
      </li>`;
    });
    $('schedBody').innerHTML = `<ul class="legs">${items.join('')}</ul>
      <p class="tiny muted" style="margin:8px 0 0">Schedule checked ${esc(ago(s.fetchedAt))} (we only peek every few hours to stay on the free plan).</p>`;
  }

  function maybe(d) {
    const showMaybe = !(d.schedule?.enabled && d.schedule.flights?.length);
    $('maybeCard').hidden = !showMaybe;
    $('maybeChips').innerHTML = (d.possibleDestinations || [])
      .map((a) => `<span><b>${esc(a.iata)}</b> ${esc(a.city)}</span>`).join('');
  }

  // ------------------------------------------------------------ fetch loop
  async function load() {
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      last = d;
      $('tailTag').textContent = d.tail;
      hero(d);
      kuri(d);
      routeCard(d);
      stats(d);
      schedule(d);
      maybe(d);
      drawMap(d);
      const warn = d.liveError ? ' · radar is being shy, retrying soon' : '';
      $('updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}${warn} · auto-refreshes every 30s`;
    } catch (e) {
      $('heroEmoji').textContent = '😵‍💫';
      $('heroTitle').textContent = 'Oops, couldn’t reach the radar';
      $('heroSub').textContent = 'Will try again in a moment.';
    }
  }

  function schedulePoll() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { load(); schedulePoll(); } });

  $('btnRefresh').onclick = () => { load(); toast('Checking the skies… 🔭'); };

  // ------------------------------------------------------------ cute extras
  let toastT;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.hidden = true), 2600);
  }

  const cheers = [
    'hi Izzy!! 💕', 'the jet says hello ✈️', 'have you had a snack today? 🍙', 'you’re doing amazing 🌸',
    'zoom zoom! 🛫', 'cloud hug incoming ☁️', 'fly safe, little jet!', 'window seat energy 🪟',
  ];
  $('mascot').onclick = () => {
    const m = $('mascot');
    m.classList.remove('wiggle'); void m.offsetWidth; m.classList.add('wiggle');
    toast(cheers[Math.floor(Math.random() * cheers.length)]);
  };

  // ------------------------------------------------------------ Kuri buddy
  // He reacts to what the jet is doing, and says "kanpai!" when tapped.
  const kuriEl = $('kuri');
  const kuriLines = {
    up: ['Up, up and away! Kanpai! 🍻', 'Look at it climb~ cheers!', 'Wheee, there it goes ✈️🍺'],
    cruise: ['It’s flying! A toast to the little jet 🍻', 'Cruising… so I’m cruising too 🍺', 'Fly safe! I’ll hold your drink ✈️'],
    down: ['Almost there… beer’s ready 🍺', 'Welcome back soon, little jet!', 'Landing time! One more round~'],
    nap: ['It’s napping, so I’m having a little drink 💤🍺', 'Shh… the jet is sleeping', 'Rest well, little jet. Cheers~'],
    lost: ['Where did it go? I’ll wait right here 🍺', 'Probably over the ocean… kanpai anyway!', 'It’ll be back. More beer meanwhile~'],
    soon: ['Getting ready for take-off! 🍻', 'Ooh, an adventure is coming~'],
  };
  const kuriTap = ['Kanpai, Izzy!! 🍻', 'Cheers! 💕', 'Hehe… one more? 🍺', 'You’re the best co-pilot ✈️', 'Glug glug~', 'Foam mustache! 🫧'];
  let kuriMood = null, kuriLineT;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  function kuriSay(text, ms = 5000) {
    const b = $('kuriBubble');
    b.textContent = text;
    b.classList.add('show');
    clearTimeout(kuriLineT);
    kuriLineT = setTimeout(() => b.classList.remove('show'), ms);
  }

  function kuri(d) {
    let mood = 'lost';
    const vr = d.live?.vertRateFpm || 0;
    if (d.phase === 'air' && d.live) mood = vr > 600 ? 'up' : vr < -600 ? 'down' : 'cruise';
    else if (d.phase === 'air-maybe') mood = 'cruise';
    else if (d.phase === 'ground' || d.groundAirport || d.lastSeen?.onGround) mood = 'nap';
    else if (d.legs?.next) mood = 'soon';
    kuriEl.classList.toggle('sleepy', mood === 'nap');
    kuriEl.classList.toggle('party', ['up', 'cruise', 'down'].includes(mood));
    // Only speak when the mood changes (and on first load), so he isn't chatty every 30 s.
    if (mood !== kuriMood) {
      kuriMood = mood;
      setTimeout(() => kuriSay(pick(kuriLines[mood])), 1200);
    }
  }

  $('kuriBtn').onclick = () => {
    kuriEl.classList.remove('cheers'); void kuriEl.offsetWidth; kuriEl.classList.add('cheers');
    kuriSay(Math.random() < 0.5 && kuriMood ? pick(kuriLines[kuriMood]) : pick(kuriTap), 3500);
  };
  kuriEl.addEventListener('animationend', (e) => { if (e.animationName === 'kuri-cheers') kuriEl.classList.remove('cheers'); });

  $('clover').onclick = () => {
    toast('You found the lucky clover! 🍀 There’s one hidden on the real jet too.');
    for (let i = 0; i < 24; i++) {
      const c = document.createElement('div');
      c.className = 'confetti';
      c.textContent = ['🍀', '💗', '✨', '☁️'][i % 4];
      c.style.left = `${Math.random() * 100}vw`;
      c.style.animationDuration = `${2 + Math.random() * 2}s`;
      c.style.animationDelay = `${Math.random() * 0.6}s`;
      document.body.appendChild(c);
      setTimeout(() => c.remove(), 5000);
    }
  };

  load();
  schedulePoll();
})();
