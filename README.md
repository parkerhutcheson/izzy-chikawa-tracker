# ✈️ Izzy's Chiikawa Jet Radar 🍀

A cute one-page tracker for **ANA's Chiikawa Jet**, a Boeing 767-300ER with the registration **JA609A**.
It started domestic service on Oct 19, 2026. ANA doesn't give it a fixed route; they pick it on the day.

The page shows:

- where the jet is right now on a map, with a pink plane, a trail and a dashed route line
- whether it's flying, climbing, landing, or napping at an airport 💤
- the route (e.g. Haneda → Sapporo), how far along it is, and a rough landing ETA
- altitude, speed, heading and flight number
- today's flights and what's **up next** (needs the optional free key below), shown in both Japan time and your own time
- a list of the routes ANA says it can fly, plus a secret clover 🍀

## Run it locally

You need Node 18 or newer. There's nothing to install because the app has no dependencies.

```bash
npm start            # real data → http://localhost:3000
npm run demo         # pretend flight, to see the look when the jet is asleep
```

To run it with settings, copy `.env.example` to `.env` and fill it in.

## Deploy on Render

1. Push this folder to a GitHub repo.
2. In Render, go to **New → Web Service** and pick the repo.
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: **Free** is fine
3. (Optional) Under **Environment**, add `AERODATABOX_KEY` (see below).

You can also use **New → Blueprint**, which reads `render.yaml`.

## Where the data comes from (all free)

| What | Source | Key? | How often we ask |
|---|---|---|---|
| Live position | airplanes.live → adsb.lol → adsb.fi (if one fails it tries the next) | No | At most once every 30 s, and only while someone has the page open |
| Route for the current flight | adsbdb.com (looked up by callsign) | No | Once per flight number every 6 h |
| Today's schedule / next flight | AeroDataBox | **Free key, optional** | Every 4 h, and never between 11pm and 5am Japan time |

Everything is cached on the server, so it doesn't matter how many people have the page open. The radar sites only get a request every 30 s at most.

### Getting the free AeroDataBox key (optional, about 2 minutes)

Without this key, the map and live position still work. You only lose the "today's flights / up next" list.

1. Go to **https://rapidapi.com/aedbx-aedbx/api/aerodatabox** and sign up.
2. Subscribe to the **Basic (free)** plan. It has a hard monthly limit, so it can't charge you.
3. Copy your `X-RapidAPI-Key` and set it as `AERODATABOX_KEY` on Render.

If you get the key from **api.market** instead, also set `AERODATABOX_PROVIDER=apimarket`.

A schedule check costs 2 credits. The default of every 4 h works out to roughly 300 credits a month, which keeps it inside the free tier.
If you hit the limit, raise `SCHEDULE_REFRESH_MIN` (e.g. to `360`).

> Render's free plan sleeps after about 15 minutes with no visitors. The first visit after that takes around 30 s to wake up, and it re-checks the schedule then.

## Settings (environment variables)

| Name | Default | What it does |
|---|---|---|
| `TAIL` | `JA609A` | Which plane to follow |
| `AERODATABOX_KEY` | none | Turns on the schedule list |
| `AERODATABOX_PROVIDER` | `rapidapi` | `rapidapi` or `apimarket` |
| `SCHEDULE_REFRESH_MIN` | `240` | Minutes between schedule checks |
| `LIVE_REFRESH_SEC` | `30` | Seconds between live radar checks |
| `DEMO` | `0` | `1` shows a pretend flight |

## Good to know

- The live position comes from volunteer ADS-B receivers. Coverage over Japan's main corridors is good, but the jet can vanish over the ocean (e.g. on the way to Okinawa or Ishigaki). When that happens, the page shows where it was last spotted.
- At night the jet is usually parked with its transponder off. The page says it's napping at the last airport it was seen at.
- The page refreshes itself every 30 seconds while it's open.

## Files

```
server.js          tiny web server + /api/status
lib/tracker.js     fetching, caching, merging the data
lib/airports.js    airport coordinates + ANA's possible routes
lib/demo.js        pretend flight for DEMO=1
public/            the page (index.html, style.css, app.js, Leaflet map library)
```

Fan-made for fun. Not affiliated with ANA or Chiikawa. Map © OpenStreetMap contributors © CARTO.
