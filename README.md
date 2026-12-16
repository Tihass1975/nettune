# NetTune

Ein selbst gehosteter Internet-Radio-Player als Docker-Container.
Datenbasis: [radio-browser.info](https://www.radio-browser.info) – eine kostenlose,
community-getriebene Sender-Datenbank mit über 60.000 Sendern weltweit.

## Konzept

```
┌──────────────────────── Docker-Container ────────────────────────┐
│                                                                  │
│  Browser (Chrome/Firefox/…)  ←→  Node.js-Server (Port 8080)      │
│                                   │                              │
│                    ┌──────────────┼──────────────┐               │
│                    │              │              │               │
│              Svelte-Frontend   SQLite DB     Picon-Cache         │
│              (statisch,        /data/        /data/picons/       │
│               modern, dunkel)  webradio.db   (Senderlogos)       │
│                    │                                             │
│                    └── radio-browser.info API (live, gecacht)    │
└──────────────────────────────────────────────────────────────────┘
```

**Grundsätze:**
- Alles Wichtige liegt serverseitig in SQLite – nichts Wichtiges im Browser-Cache.
- Fällt radio-browser.info aus, läuft die App einfach mit dem lokalen Cache weiter
  (Senderliste, Suchergebnisse, Logos, Favoriten).
- OS-unabhängig: läuft auf jedem System mit Docker (NAS, Home-Server, Pi, Proxmox).

## Start

```bash
docker compose up -d --build
```

Danach im Browser: **http://localhost:8090**

Hinweis: Der Port ist bewusst auf 8090 gesetzt, weil 8080 typischerweise
von Open WebUI belegt wird. In `docker-compose.yml` unter `ports` frei änderbar.

## Features (Stand v0.1)

- **Konten:** Registrierung + Login (Passwort-Hashing mit scrypt, Session per
  HttpOnly-Cookie, 30 Tage gültig). Jeder Nutzer hat eigene Favoriten, Verlauf
  und Einstellungen. **Der allererste registrierte Account übernimmt automatisch
  die bisher ohne Konto gespeicherten Daten** (Favoriten, Verlauf, Einstellungen)
  **und wird Admin-Konto**: In den Einstellungen gibt er unter „Benutzerverwaltung"
  weitere Konten einsehen und löschen (inkl. deren Favoriten, Einstellungen und
  Aufnahmen); normale Nutzer sehen die Verwaltung nicht.
  Anmelden/Registrieren ist gegen Brute-Force begrenzt (15 Versuche/15 min pro IP).
- **Design-Einstellungen (Zahnrad unten links):** Farbschema aus Presets oder frei
  wählbar – Hintergrund, Sidebar, Topbar und Player-Leiste jeweils per Farbpicker;
  Akzentfarbe aus 12 Presets oder per Farbpicker frei wählbar; Glas-Effekte
  (Unschärfe, Deckkraft, Farbe) für Sender-Kacheln und Suchleiste, Player-Leiste in
  eigener halbtransparenter Farbe; eigenes Hintergrundbild hochladen
  (JPEG/PNG/WebP/GIF, max. 8 MB) mit einstellbarer Abdunkelung und Weichzeichnung.
  Alles pro Nutzer in der SQLite-DB gespeichert.
- **Mobile-Layout (< 860 px):** statt der Sidebar eine untere Navigationsleiste
  (Entdecken / Favoriten / Verlauf / Aufnahmen / Mehr), kompakte Player-Leiste
  (Lautstärke über die Seitentasten des Smartphones), vereinfachte Einstellungen
  (nur Presets, keine Farbpicker pro Oberfläche, kein Hintergrundbild-Upload;
  Abmelden lebt in den Einstellungen). Die Erkennung läuft über die Media Query
  (`matchMedia`), nicht über den User-Agent – die Desktop-Darstellung bleibt
  dadurch unverändert.
- **Favoriten sichern:** pro Benutzer in den Einstellungen als JSON-Datei
  exportieren und wieder importieren (Merge – vorhandene Sender bleiben
  unangetastet). Praktisch für Umzüge, Backups oder die Geräteverwaltung.
- **PWA:** als App installierbar (Manifest, Icons, Service-Worker). Die
  App-Shell wird offline aus dem Cache ausgeliefert; API-Antworten kommen
  Netzwerk-first mit Cache-Fallback, Audio-Streams werden nie gecacht.
- **Backup & Wiederherstellung (Admin):** in den Einstellungen als JSON-Datei
  herunterladen und wieder einspielen. Die Wiederherstellung ersetzt alle
  vorhandenen Daten (Nutzer, Favoriten, Einstellungen, Verlauf, Aufnahmen-
  Metadaten) in einer Transaktion und meldet alle Sitzungsteilnehmer ab.
- **Sprache:** UI-Sprache pro Benutzer wählbar (Einstellungen → Sprache),
  Standard Englisch – 24 Sprachen: alle Amtssprachen der EU-Länder plus
  Englisch. Datum und Zahlen werden entsprechend lokalisiert.
- **Entdecken:** beliebteste Sender weltweit, sortierbar (Beliebtheit, Bewertung,
  Name, Erreichbarkeit)
- **Suche:** Live-Suche mit Debounce über den Sender-Namen
- **Kategorien:** Länder (mit Flaggen & Senderanzahl) und beliebte Tags in der Sidebar
- **Favoriten:** per Sternemarkierung, serverseitig gespeichert, Stream-URL wird
  beim Hinzufügen automatisch erneuert. In der Favoriten-Ansicht per
  **Drag & Drop sortierbar** – die Reihenfolge wird serverseitig gespeichert.
- **Verlauf:** zuletzt gespielte Sender mit Abspielzahl, serverseitig (max. 500 Einträge)
- **Picon-Cache:** Senderlogos werden einmal heruntergeladen und lokal serviert
  (Limit: 5000 Dateien, Favoriten werden nie gelöscht). Fehlende oder kaputte Logos
  (die Community-DB enthält zuweilen HTML-Seiten statt Bildern) bekommen ein
  generiertes Initiativ-Logo – Buchstabe + Farbverlauf, nie ein kaputtes Bild.
- **Now Playing:** bei Icecast/Shoutcast-Readern wird die im Stream übertragene
  ICY-Metadata gelesen und in der Player-Leiste als „Künstler – Titel" angezeigt
  (alle 20 s aktualisiert). Sender ohne Metadata-Unterstützung zeigen nichts.
- **Kompletter Sender-Cache:** beim Start und alle 7 Tage wird die komplette
  radio-browser-Datenbank (~68.000 Sender, ~24 MB SQLite) im Hintergrund
  synchronisiert. Status: `GET /api/sync/status`, abschaltbar mit
  `FULL_SYNC_HOURS=0`.
- **Player:** HTML5-Audio direkt vom Sender-Stream, Lautstärke wird in der DB gespeichert
- **Sleep-Timer (Einstellungen):** Wiedergabe stoppt nach 15–240 Minuten automatisch;
  Dauer wird pro Nutzer gespeichert, Restzeit läuft als Chip in der Player-Leiste.
- **Time-Shift (Browser-Cache):** während der Wiedergabe wird der Stream zusätzlich
  im Browser (IndexedDB) als rollierender Puffer der letzten 10–120 Minuten mitgelesen
  – überlebt auch einen Reload. Die Time-Shift-Zeile in der Player-Leiste bleibt standardmäßig verborgen und wird per
  Rewind-Knopf eingeblendet; mit dem Slider lässt sich zurückspulen, „LIVE“ springt
  zurück in den Live-Stream.
- **Aufnahmen (Server-Festplatte):** roter Knopf in der Player-Leiste nimmt den laufenden
  Stream serverseitig auf; ffmpeg transcodiert alles **MP3 (192 kbit/s)**, damit die
  Datei unabhängig vom Sender-Format (AAC/Opus/…) in jedem Player läuft. Während der
  Aufnahme pulsiert der Knopf und ein
  REC-Chip mit Laufzeit erscheint daneben. Die Sidebar-View „Aufnahmen“ (unter Verlauf)
  listet alle Dateien zum Anhören, Herunterladen und Löschen; das Zielverzeichnis ist
  pro Nutzer in den Einstellungen konfigurierbar (Standard `/data/recordings`, plus
  Bind-Mount `./recordings` → `/recordings` für direkten Zugriff auf den Host).
- **Server-Proxy für schwierige Streams:** kann ein Sender einen Stream nicht direkt
  abspielen lassen (z. B. ungültiges TLS-Zertifikat, exotischer Codec), schaltet der
  Player automatisch auf `/api/proxy/<uuid>` um: der Server holt den Stream und
  transcodiert ihn per ffmpeg in MP3. In der Player-Leiste erscheint dann ein
  „Server-Proxy“-Chip.
- **Offline-Modus:** bei API-Ausfall werden gecachte Daten ausgeliefert, mit sichtbarem
  Hinweis in der UI

## Konfiguration (Umgebungsvariablen)

| Variable            | Standard                              | Bedeutung |
|---------------------|---------------------------------------|-----------|
| `PORT`              | `8080`                                | HTTP-Port im Container |
| `DATA_DIR`          | `/data`                               | Verzeichnis für DB + Picons |
| `RADIO_BROWSER_API` | `https://all.api.radio-browser.info`  | API-Basis-URL (Muss erreichbar sein) |
| `USER_AGENT`        | `nettune-docker/0.1.0 (…)`            | Von radio-browser.info gefordert – bitte anpassen |
| `MAX_PICONS`        | `5000`                                | Maximale Anzahl gecachter Logos |
| `API_TIMEOUT_MS`    | `8000`                                | Timeout gegen die radio-browser-API |
| `FULL_SYNC_HOURS`   | `168` (7 Tage)                        | Intervall des kompletten Sender-Syncs, `0` = aus |
| `SYNC_DELAY_MS`     | `350`                                 | Pause zwischen den Sync-Seiten (API-Schonung) |
| `NP_TIMEOUT_MS`     | `9000`                                | Timeout für den Now-Playing-Metadata-Abruf |
| `HTTPS_CERT`        | `/certs/cert.pem`                     | Zertifikat; existiert die Datei nicht, läuft HTTP |
| `HTTPS_KEY`         | `/certs/key.pem`                      | zugehöriger privater Schlüssel |

## Daten persistent halten

Alle Zustandsdaten liegen in einem einzigen Docker-Volume (`webradio-data`):
- `webradio.db` – SQLite (Einstellungen, Favoriten, Verlauf, Sender-Cache)
- `picons/` – gecachte Senderlogos

Backup = Volume sichern. Ein Container-Neustart oder Image-Update verliert nichts.

## HTTPS und App-Installation (PWA)

Chrome auf Android erlaubt PWAs nur über HTTPS als App zu installieren –
bei HTTP gibt es allein die Verknüpfung „Zum Startbildschirm hinzufügen“.
Das ist Browser-Policy, kein NetTune-Fehler.

Für HTTPS im LAN wird ein lokales CA-Zertifikat erzeugt und vom Server
automatisch benutzt, sobald die Dateien unter `certs/` liegen:

```bash
./certs/make-certs.sh                                  # lokale IP + localhost
# oder mit eigenen Hostnamen:
./certs/make-certs.sh 192.168.178.102 radio.lan
docker compose restart webradio
```

Anschließend `certs/ca.pem` **auf jedem Gerät installieren**:
- **Android:** `ca.pem` aufs Handy kopieren → Einstellungen → Sicherheit →
  Verschlüsselung und Anmeldedaten → „Installiertes Zertifikat“ →
  CA-Zertifikat → Datei wählen und Warnung bestätigen. Danach in Chrome
  `https://<ip>:8090` öffnen → Menü → „App installieren“.
- **Ubuntu:** `sudo cp certs/ca.pem /usr/local/share/ca-certificates/nettune-ca.crt`
  und `sudo update-ca-certificates`.

Rückgängig (zurück zu HTTP): Dateien in `certs/` löschen, Container neu starten.
Hinweis: Nach dem Wechsel HTTP → HTTPS betrachtet der Browser die Seite als
neue Origin – alter Login und Timeshift-Cache werden nicht mitgenommen.

## Entwicklung

```bash
# Backend direkt lokal (benötigt Node.js ≥ 20)
cd server && npm install && DATA_DIR=./.data node index.js

# Frontend mit Vite-Dev-Server (proxyt /api und /picon auf :8080)
cd web && npm install && npm run dev
```

## Roadmap (Ideen)

- [x] Sleep-Timer
- [ ] Sender umbenennen / Notizen zu Favoriten
- [ ] Drag & Drop Sortierung der Favoriten
- [ ] Transcode-Proxy (ffmpeg) für problematische Formate / HTTPS-Mixed-Content
- [x] PWA (als App installierbar)
- [x] Mehrere Profile / Nutzer
- [ ] Chromecast-/Sonos-Unterstützung
- [x] Aufnahmen / Time-Shift

## Lizenz & Hinweis zu radio-browser.info

Die App nutzt die offene API von radio-browser.info. Bitte einen eigenen,
aussagekräftigen `USER_AGENT` setzen und die API nicht übermäßig belasten
(z. B. nicht jede Sekunde neu suchen). Die Projektidee und der Code dieser
App stehen frei zur Verfügung.
