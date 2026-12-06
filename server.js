// Izzy's Chiikawa Jet Radar — tiny zero-dependency Node server.
// Serves the one-page site from /public and a cached JSON endpoint at /api/status.
// Run: npm start   (Node 18+; no npm install needed)

const http = require('http');
const fs = require('fs');
const path = require('path');

// Load a local .env file if there is one (Render sets env vars for you).
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch (_) { /* no .env, that's fine */ }

const { getStatus, TAIL } = require('./lib/tracker');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api/status') {
    try {
      const status = await getStatus();
      return send(res, 200, JSON.stringify(status), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    } catch (e) {
      console.error('[status]', e);
      return send(res, 500, JSON.stringify({ error: 'Something went bonk. Try again in a minute!' }), { 'Content-Type': 'application/json' });
    }
  }

  if (url.pathname === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });

  // Static files
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname)));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'nope');
  if (url.pathname === '/' ) file = path.join(PUBLIC, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found (the jet isn\'t here either)', { 'Content-Type': 'text/plain' });
    const ext = path.extname(file);
    // App code/styles revalidate every load so updates show up right away; images & vendor libs can be cached.
    const cache = ['.html', '.js', '.css', '.webmanifest'].includes(ext) && !url.pathname.startsWith('/vendor/')
      ? 'no-cache' : 'public, max-age=86400';
    send(res, 200, data, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': cache });
  });
});

server.listen(PORT, () => {
  console.log(`✈️  Izzy's Chiikawa Jet Radar is watching ${TAIL} on http://localhost:${PORT}`);
  if (process.env.DEMO === '1') console.log('   (DEMO mode — showing a pretend flight)');
  if (!process.env.AERODATABOX_KEY && !process.env.RAPIDAPI_KEY) {
    console.log('   No AERODATABOX_KEY set: live radar works, but the daily schedule list is off.');
  }
});
