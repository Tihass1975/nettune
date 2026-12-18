# 🚀 How to install NetTune

Takes about five minutes. All you need is **Docker** — on Linux, Windows or macOS.
The same guide is available as a styled page: <https://tihass1975.github.io/nettune/install.html>

---

## 1 · Linux

**Install Docker** (if you don't have it yet):

```bash
curl -fsSL https://get.docker.com | sh
```

(Or follow the distro-specific guide: <https://docs.docker.com/engine/install/>.)
Check: `docker --version` and `docker compose version` should print version numbers.
If you are not in the `docker` group yet, prefix the commands with `sudo`.

**Start NetTune — Option A, Docker Compose (recommended):**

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

**Option B — Docker CLI (one command, no files):**

```bash
docker run -d \
  --name nettune \
  --restart unless-stopped \
  -p 8090:8080 \
  -v nettune-data:/data \
  ghcr.io/tihass1975/nettune:latest
```

## 2 · Windows

**Install Docker Desktop** (<https://docs.docker.com/desktop/setup/install/windows-install/>);
accept the WSL 2 prompt during setup. Check in PowerShell:
`docker --version` and `docker compose version`.

**Option A — Docker Compose (recommended):**

```powershell
mkdir $HOME\nettune; cd $HOME\nettune
@"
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
"@ | Out-File -Encoding utf8 docker-compose.yml
docker compose up -d
```

**Option B — Docker CLI (one line):**

```powershell
docker run -d --name nettune --restart unless-stopped -p 8090:8080 -v nettune-data:/data ghcr.io/tihass1975/nettune:latest
```

## 3 · macOS

**Install Docker Desktop** (<https://docs.docker.com/desktop/install/mac/>, choose Apple
Silicon or Intel) and start it once. Check in Terminal: `docker --version` and
`docker compose version`.

**Option A — Docker Compose (recommended):** same commands as Linux:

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

**Option B — Docker CLI:** same `docker run` command as Linux.

## 4 · First start

1. Open **http://localhost:8090** (from other devices: `http://<server-ip>:8090`).
2. **Register** — the *first* account becomes the **admin** (user management + backups).
3. Add your first favorite station and enjoy. 🎧

The image is pulled from the GitHub Container Registry; your data (database, logos,
recordings) lives in the Docker volume `nettune-data` and survives updates.

## Optional environment variables

Add them under `environment:` in the compose file, or with `-e NAME=value` for `docker run`:

| Variable | Default | Meaning |
|---|---|---|
| `USER_AGENT` | `nettune-docker/0.1.0 (…)` | radio-browser.info asks for a meaningful user agent — set your own. |
| `FULL_SYNC_HOURS` | `168` | Full station database re-sync interval (hours), `0` = off. |
| `MAX_PICONS` | `5000` | Cached station logos. |
| `HTTPS_CERT` / `HTTPS_KEY` | `/certs/…` | Serve NetTune over HTTPS (needed for PWA install on Android). |

## Where is my data? & backup

With the setup above, everything NetTune stores — the SQLite database (users,
favorites, history, settings, station cache), the logo cache and your recordings —
lives under `/data` inside the container, i.e. in the Docker volume `nettune-data`.
That makes updates safe, but the files are not directly visible on your computer.

**Backup** — copy the whole volume into a single archive:

```bash
# Linux / macOS
docker run --rm -v nettune-data:/data -v "$(pwd)":/backup alpine \
  tar czf /backup/nettune-backup.tar.gz -C /data .
```

```powershell
# Windows (PowerShell)
docker run --rm -v nettune-data:/data -v "${PWD}":/backup alpine `
  tar czf /backup/nettune-backup.tar.gz -C /data .
```

**Advanced option — host folders instead of a volume.** If you prefer to see and
back up the files directly, replace the volume line in `docker-compose.yml` with a
bind mount, e.g.:

```yaml
volumes:
  - ~/nettune/data:/data   # database, logo cache and recordings end up here
```

The container runs as UID 1000, so the folder must be writable for it:
`mkdir -p ~/nettune/data && sudo chown -R 1000:1000 ~/nettune`. Recordings go to
`~/nettune/data/recordings` by default; the folder can also be changed later in
the NetTune settings.

## Update & uninstall

- **Update (Compose):** `docker compose pull && docker compose up -d` — data stays in the volume.
- **Update (CLI):** `docker pull ghcr.io/tihass1975/nettune:latest`, then
  `docker rm -f nettune` and run the `docker run` command again.
- **Uninstall:** `docker rm -f nettune` (or `docker compose down`), optionally
  `docker volume rm nettune-data` to delete all data.

## Troubleshooting

- **“Port is already allocated”** — change the left number in `"8090:8080"`
  (e.g. `"8091:8080"`); the right number must stay `8080`.
- **No stations appear** — the first start needs internet access to radio-browser.info
  for the initial sync; afterwards the local cache works offline. Set a meaningful
  `USER_AGENT` if the API refuses requests.
- **Permission errors with a bind mount** — the container runs as UID 1000;
  `sudo chown -R 1000:100 <folder>` if you mount a host folder into `/data`.
- **Install as an app on Android** — needs HTTPS; see the “HTTPS & installing the PWA”
  section in the [README](../README.md).
