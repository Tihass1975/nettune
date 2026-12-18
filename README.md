# 📻 NetTune

**Self-hosted internet radio player** in a single Docker container.
Station data comes from [radio-browser.info](https://www.radio-browser.info) — a free,
community-driven station database with 60,000+ stations worldwide.

![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)
![Docker Image](https://img.shields.io/badge/image-ghcr.io%2Ftihass1975%2Fnettune-2496ED?logo=docker&logoColor=white)
![Station Data](https://img.shields.io/badge/stations-radio--browser.info-informational)
![UI Languages](https://img.shields.io/badge/UI%20languages-24-blue)

> 🖼 **Presentation & screenshot gallery:** <https://tihass1975.github.io/nettune/>
> 🚀 **How to install (Linux · Windows · macOS):** [`docs/INSTALL.md`](docs/INSTALL.md)

![NetTune Discover view](docs/screenshots/discover-1.png)

---

## What is NetTune?

NetTune turns any machine with Docker — a NAS, a home server, a Raspberry Pi, a
laptop — into a personal internet-radio hub for the whole family:

- **Open it in a browser**, discover stations from 60,000+ entries, save favorites,
  and listen through a polished, dark player UI.
- **Accounts per person**: favorites, history, recordings and design preferences
  are stored server-side, per user.
- **Resilient by design**: if radio-browser.info is unreachable, the app keeps
  working from its local station cache; station logos are cached locally too.
- **More than a player**: sleep timer, a rolling time-shift buffer, server-side
  recordings (MP3), automatic transcode proxy for tricky streams, now-playing
  metadata from the stream itself.

Everything runs in **one container**; all state lives in **one SQLite database**
inside a Docker volume. Backup = copy the volume.

## How it is built

```
┌───────────────────────────── Docker container ─────────────────────────────┐
│                                                                            │
│  Browser (desktop & mobile, PWA)  ←→  Node.js / Express server  :8080      │
│   • Svelte 5 frontend (Vite)            • REST API /api/*                 │
│   • Service Worker (offline shell)      • SQLite (better-sqlite3)         │
│   • IndexedDB time-shift buffer         • ICY "now playing" sniffer       │
│                                          • ffmpeg: recordings + proxy     │
│                    │                                │                      │
│                    │                          ┌─────┴──────┐               │
│                    │                          │ /data      │               │
│                    │                          │  webradio.db  (users,      │
│                    │                          │  favorites, history,       │
│                    │                          │  settings, station cache)  │
│                    │                          │  picons/  (logo cache)     │
│                    │                          │  recordings/ (MP3)         │
│                    │                          └────────────               │
│                    └── radio-browser.info API (live, cached, node failover)│
└────────────────────────────────────────────────────────────────────────────┘
```

- **Frontend** – Svelte 5 (runes) + Vite, built into static files and served by the
  server. Installable as a **PWA**; the app shell is served offline from the service
  worker cache, API answers are network-first with cache fallback.
- **Backend** – Node.js (≥ 20) + Express. Auth with scrypt password hashing and
  HttpOnly session cookies; login/register is rate-limited against brute force.
- **Station data** – full mirror of radio-browser.info (~68k stations) synced at
  startup and every 7 days into SQLite; search and browsing keep working offline.
  If one API node fails, the next one takes over automatically.
- **Audio path** – HTML5 audio plays the station stream directly; if a stream
  misbehaves (bad TLS, exotic codec), the player automatically falls back to a
  **server-side proxy** that re-transcodes to MP3 with ffmpeg.
- **Recordings** – recorded server-side, always transcoded to MP3 (192 kbit/s) so
  files play everywhere, independent of the station's format.

## Features

### Listening
- **Player bar** with cover/logo, volume (persisted), sleep timer with live countdown
- **Now playing** – artist/title read from the stream's ICY metadata, refreshed every 20 s
- **Time-shift** – a rolling 10–120 min buffer in the browser (IndexedDB); scrub back
  with a slider, jump back to LIVE with one button; survives page reloads
- **Recordings** – red button records the live stream to the server; list, stream,
  download and delete them in the *Recordings* view
- **Server proxy** for streams browsers refuse to play (invalid certs, odd codecs)

### Discovery
- **60,000+ stations** from radio-browser.info, sorted by popularity, rating, name or reachability
- **Live search** with debounce over station name, tags and country
- **Countries** (with flags & station counts) and **tags** as browse facets
- **Tag manager** – create, merge and assign your own tags to favorite stations
- **Station & player history** – what played, how often, and which song was running

### Favorites
- One-star toggle, server-side storage, stream URL renewed on add
- **Drag & drop** reordering, stored server-side
- **Export / import** favorites as JSON (merge on import) – easy backup & migration

### Personalization (per user, stored in the database)
- **24 UI languages** (all EU official languages + English), localized dates/numbers
- **Color schemes** – presets or free pickers for background, sidebar, top bar and
  player bar; 12 accent presets or free picker; dialogs follow the chosen scheme
- **Glass effects** – blur, opacity and tint for station tiles and search bar
- **Background image** – upload your own (JPEG/PNG/WebP/GIF) with dim & blur settings;
  served with immutable cache headers so mobile devices don't re-download it
- **Mobile layout** (< 860 px): bottom navigation bar, compact player bar

### Accounts & admin
- Register / login, scrypt hashes, HttpOnly cookies, brute-force limit
- **First registered account becomes admin**: user management, and a full
  **backup / restore** (single JSON file, applied in one transaction)
- Everything else stays private per user

### Reliability
- **Full station cache** synced every 7 days → browsing/search works without internet
- **Offline mode** with a visible hint when the API is down; API node failover
- **Picon cache** for station logos (5,000 files, favorites never evicted);
  broken/missing logos get a generated initials logo — never a broken image
- **PWA**: installable app shell, offline-capable UI; HTTPS supported in the LAN
  via a local CA script (`certs/make-certs.sh`) so Android can install it as an app

## Screenshots

| | | |
|---|---|---|
| ![Discover](docs/screenshots/discover-2.png) | ![Favorites](docs/screenshots/favorites.png) | ![Settings](docs/screenshots/settings.png) |
| ![Tag manager](docs/screenshots/tag-manager.png) | ![Recordings](docs/screenshots/recordings.png) | ![Mobile](docs/screenshots/discover-mobile.png) |

A paged gallery with all 16 screenshots lives on the
[presentation page](https://tihass1975.github.io/nettune/).

## Quick start

```bash
mkdir -p ~/nettune && cd ~/nettune
cat > docker-compose.yml <<'EOF'
services:
  nettune:
    image: ghcr.io/tihass1975/nettune:latest
    container_name: nettune
    restart: unless-stopped
    ports:
      - "8090:8080"
    volumes:
      - nettune-data:/data
volumes:
  nettune-data:
EOF
docker compose up -d
```

Then open **http://localhost:8090** and register — the **first account becomes the
admin**. Full, beginner-friendly guide for Linux, Windows and macOS (Docker CLI *and*
Compose): [`docs/INSTALL.md`](docs/INSTALL.md).

> The host port defaults to **8090** because 8080 is commonly taken. Change it under
> `ports` if you like.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP port inside the container |
| `DATA_DIR` | `/data` | Directory for DB, picons, recordings |
| `RADIO_BROWSER_API` | `https://all.api.radio-browser.info` | Preferred API node (mirrors de1/de2/fi1 are automatic fallbacks) |
| `USER_AGENT` | `nettune-docker/0.1.0 (…)` | Required by radio-browser.info — set your own meaningful value |
| `MAX_PICONS` | `5000` | Max cached station logos |
| `API_TIMEOUT_MS` | `8000` | Timeout against the radio-browser API |
| `FULL_SYNC_HOURS` | `168` | Full station sync interval in hours, `0` = off |
| `SYNC_DELAY_MS` | `350` | Pause between sync pages (API courtesy) |
| `NP_TIMEOUT_MS` | `9000` | Timeout for the now-playing metadata sniff |
| `HTTPS_CERT` / `HTTPS_KEY` | `/certs/cert.pem`, `/certs/key.pem` | Enable HTTPS when the files exist |

## Keeping your data

All state lives in the Docker volume / bind mount under `/data`:

- `webradio.db` — users, favorites, history, settings, station cache
- `picons/` — cached station logos
- `recordings/` — server-side recordings

A container update or restart loses nothing. Admins can additionally download a
complete JSON backup from the settings and restore it later.

## HTTPS & installing the PWA

Browsers only allow PWA installation on Android over HTTPS. For the LAN, generate a
local CA certificate and install `certs/ca.pem` on your devices:

```bash
./certs/make-certs.sh 192.168.1.50 radio.lan   # your IP / hostname
docker compose restart nettune
```

Android: install `ca.pem` as a CA certificate, then open `https://…:8090` and use
"Install app". Ubuntu: `sudo cp certs/ca.pem /usr/local/share/ca-certificates/nettune-ca.crt && sudo update-ca-certificates`.

## Development

```bash
# Backend directly (Node.js ≥ 20 required)
cd server && npm install && DATA_DIR=./.data node index.js

# Frontend with Vite dev server (proxies /api and /picon to :8080)
cd web && npm install && npm run dev
```

The image is published automatically to GHCR on every push to `main`.

## Roadmap

- [x] Sleep timer
- [x] Drag & drop sorting of favorites
- [x] Transcode proxy (ffmpeg) for problematic formats
- [x] PWA (installable app)
- [x] Multiple users / profiles
- [x] Recordings / time-shift
- [x] Now-playing metadata & history
- [ ] Chromecast / Sonos support
- [ ] Station notes / renaming of favorites

## Credits & license

Station data © the [radio-browser.info](https://www.radio-browser.info) community.
Please set your own `USER_AGENT` and be gentle with the API.

Code licensed under the [MIT License](LICENSE).