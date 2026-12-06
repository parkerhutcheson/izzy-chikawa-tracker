// Airports the Chiikawa Jet (JA609A) is likely to visit, plus a few big neighbours.
// Used to say "parked at ___" when the plane is on the ground and as a fallback
// for route coordinates. Coordinates are approximate (good enough for a map pin).

const AIRPORTS = {
  HND: { iata: 'HND', icao: 'RJTT', name: 'Tokyo Haneda', city: 'Tokyo', lat: 35.5494, lon: 139.7798 },
  NRT: { iata: 'NRT', icao: 'RJAA', name: 'Tokyo Narita', city: 'Narita', lat: 35.7647, lon: 140.3864 },
  CTS: { iata: 'CTS', icao: 'RJCC', name: 'New Chitose', city: 'Sapporo', lat: 42.7752, lon: 141.6923 },
  ITM: { iata: 'ITM', icao: 'RJOO', name: 'Osaka Itami', city: 'Osaka', lat: 34.7855, lon: 135.4382 },
  KIX: { iata: 'KIX', icao: 'RJBB', name: 'Kansai Intl', city: 'Osaka', lat: 34.4347, lon: 135.2440 },
  NGO: { iata: 'NGO', icao: 'RJGG', name: 'Chubu Centrair', city: 'Nagoya', lat: 34.8584, lon: 136.8054 },
  FUK: { iata: 'FUK', icao: 'RJFF', name: 'Fukuoka', city: 'Fukuoka', lat: 33.5859, lon: 130.4511 },
  OKA: { iata: 'OKA', icao: 'ROAH', name: 'Naha', city: 'Okinawa', lat: 26.1958, lon: 127.6459 },
  MYJ: { iata: 'MYJ', icao: 'RJOM', name: 'Matsuyama', city: 'Matsuyama', lat: 33.8272, lon: 132.6997 },
  NGS: { iata: 'NGS', icao: 'RJFU', name: 'Nagasaki', city: 'Nagasaki', lat: 32.9169, lon: 129.9136 },
  HKD: { iata: 'HKD', icao: 'RJCH', name: 'Hakodate', city: 'Hakodate', lat: 41.7700, lon: 140.8219 },
  YGJ: { iata: 'YGJ', icao: 'RJOH', name: 'Yonago Kitaro', city: 'Yonago', lat: 35.4922, lon: 133.2364 },
  KMJ: { iata: 'KMJ', icao: 'RJFT', name: 'Kumamoto', city: 'Kumamoto', lat: 32.8373, lon: 130.8551 },
  KMI: { iata: 'KMI', icao: 'RJFM', name: 'Miyazaki', city: 'Miyazaki', lat: 31.8772, lon: 131.4486 },
  HIJ: { iata: 'HIJ', icao: 'RJOA', name: 'Hiroshima', city: 'Hiroshima', lat: 34.4361, lon: 132.9194 },
  UBJ: { iata: 'UBJ', icao: 'RJDC', name: 'Yamaguchi Ube', city: 'Ube', lat: 33.9300, lon: 131.2789 },
  KCZ: { iata: 'KCZ', icao: 'RJOK', name: 'Kochi Ryoma', city: 'Kochi', lat: 33.5461, lon: 133.6694 },
  KOJ: { iata: 'KOJ', icao: 'RJFK', name: 'Kagoshima', city: 'Kagoshima', lat: 31.8034, lon: 130.7194 },
  ISG: { iata: 'ISG', icao: 'ROIG', name: 'New Ishigaki', city: 'Ishigaki', lat: 24.3964, lon: 124.2450 },
};

const BY_ICAO = Object.fromEntries(Object.values(AIRPORTS).map((a) => [a.icao, a]));

function findAirport(code) {
  if (!code) return null;
  const c = String(code).toUpperCase();
  return AIRPORTS[c] || BY_ICAO[c] || null;
}

// Great-circle distance in km.
function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function nearestAirport(lat, lon, maxKm = 15) {
  let best = null;
  for (const a of Object.values(AIRPORTS)) {
    const d = distanceKm(lat, lon, a.lat, a.lon);
    if (!best || d < best.d) best = { a, d };
  }
  return best && best.d <= maxKm ? { ...best.a, distanceKm: Math.round(best.d * 10) / 10 } : null;
}

// Routes ANA lists for the Chiikawa Jet (winter 2026 schedule). Shown as
// "places it might pop up" when we have nothing better.
const POSSIBLE_FROM_HANEDA = ['CTS', 'ITM', 'FUK', 'OKA', 'MYJ', 'NGS', 'HKD', 'YGJ', 'KMJ', 'KMI', 'HIJ', 'UBJ', 'KCZ', 'KOJ', 'ISG'];

module.exports = { AIRPORTS, findAirport, distanceKm, nearestAirport, POSSIBLE_FROM_HANEDA };
