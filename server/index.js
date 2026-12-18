import express from "express";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import {
  db, getCacheMeta, claimLegacyData,
  getUserSetting, setUserSetting, getAllUserSettings,
} from "./db.js";
import {
  hashPassword, verifyPassword, validateCredentials,
  createSession, destroySession, requireAuth, requireAdmin, getSessionUser, rateLimitLogin,
} from "./auth.js";
import { searchStations, getCountries, getTags, refreshStation, ping, warnThrottled } from "./api.js";
import { getPicon, piconStats } from "./picons.js";
import { getNowPlaying } from "./nowplaying.js";
import { getCover, coverStats } from "./covers.js";
import { syncStatus, startSyncScheduler } from "./sync.js";
import {
  initRecordings, startRecording, stopRecording,
  listRecordings, getRecording, deleteRecording, stopAllForUser,
} from "./recordings.js";

const PORT = Number(process.env.PORT || 8080);
const WEB_DIR = process.env.WEB_DIR || path.join(import.meta.dirname, "..", "web", "dist");
const app = express();
app.use(express.json({ limit: "256kb" }));

// ---------------------------------------------------------------- helpers

function stationToJson(row) {
  return { ...row };
}

// ---------------------------------------------------------------- status

app.get("/api/status", async (_req, res) => {
  // Ein ping() probt bereits alle radio-browser-Knoten durch (siehe api.js);
  // erst wenn keiner antwortet, melden wir die API als offline.
  const online = await ping();
  res.json({
    ok: true,
    version: "0.1.0",
    apiOnline: online,
    picons: piconStats(),
    covers: coverStats(),
    stationsCached: db.prepare("SELECT COUNT(*) AS n FROM stations_cache").get().n,
    cacheUpdated: Number(getCacheMeta("full_sync_at")) || null,
    cacheAgeHours: getCacheMeta("countries_at")
      ? Math.round((Date.now() - Number(getCacheMeta("countries_at"))) / 3.6e6)
      : null,
  });
});

// ---------------------------------------------------------------- suche & kataloge

const SEARCH_LIMIT_CAP = 500;
const ORDER_COLS = { clickcount: "clickcount", votes: "votes", name: "name", lastcheckok: "lastcheckok" };

/** WHERE-Bedingungen für die lokale Suche (Filter wie die Live-API, approximativ). */
function cacheSearchWhere({ q, countrycode, tag, codec, minbitrate }) {
  const clauses = ["hidden = 0"];
  const args = [];
  if (q) {
    clauses.push("(name LIKE ? COLLATE NOCASE OR tags LIKE ? COLLATE NOCASE)");
    args.push(`%${q}%`, `%${q}%`);
  }
  if (countrycode) { clauses.push("countrycode = ?"); args.push(countrycode); }
  if (tag) { clauses.push("tags LIKE ?"); args.push(`%${tag}%`); }
  if (codec) { clauses.push("codecs = ? COLLATE NOCASE"); args.push(codec); }
  if (minbitrate) { clauses.push("(bitrate_max >= ? OR bitrate_min >= ?)"); args.push(minbitrate, minbitrate); }
  return { where: clauses.join(" AND "), args };
}

/** Gesamtzahl lokaler Treffer – dient der UI auch im Live-Modus als Anzeige. */
function cacheSearchTotal(filters) {
  const { where, args } = cacheSearchWhere(filters);
  return db.prepare(`SELECT COUNT(*) AS n FROM stations_cache WHERE ${where}`).get(...args).n;
}

// ---------------------------------------------------------------- ländersuche

// Häufige Suchbegriffe (DE/EN) auf ISO-Codes gemappt, damit "Deutschland"
// oder "England" die Sender des Landes findet (radio-browser nennt Länder
// auf Englisch, teils mit langen offiziellen Namen).
const COUNTRY_ALIASES = {
  "deutschland": "DE", "germany": "DE",
  "österreich": "AT", "austria": "AT",
  "schweiz": "CH", "switzerland": "CH",
  "england": "GB", "uk": "GB", "united kingdom": "GB", "great britain": "GB",
  "großbritannien": "GB", "britannien": "GB", "britain": "GB",
  "usa": "US", "united states": "US", "united states of america": "US",
  "vereinigte staaten": "US", "amerika": "US",
  "frankreich": "FR", "france": "FR",
  "spanien": "ES", "spain": "ES",
  "italien": "IT", "italy": "IT",
  "niederlande": "NL", "netherlands": "NL", "holland": "NL",
  "belgien": "BE", "belgium": "BE",
  "dänemark": "DK", "denmark": "DK",
  "norwegen": "NO", "norway": "NO",
  "schweden": "SE", "sweden": "SE",
  "finnland": "FI", "finland": "FI",
  "polen": "PL", "poland": "PL",
  "tschechien": "CZ", "czechia": "CZ", "czech republic": "CZ",
  "tschechische republik": "CZ",
  "slowakei": "SK", "slovakia": "SK",
  "kroatien": "HR", "croatia": "HR",
  "slowenien": "SI", "slovenia": "SI",
  "ungarn": "HU", "hungary": "HU",
  "rumänien": "RO", "romania": "RO",
  "bulgarien": "BG", "bulgaria": "BG",
  "griechenland": "GR", "greece": "GR",
  "türkei": "TR", "turkey": "TR", "turkei": "TR",
  "russland": "RU", "russia": "RU",
  "ukraine": "UA",
  "irland": "IE", "ireland": "IE",
  "island": "IS", "iceland": "IS",
  "portugal": "PT",
  "brasilien": "BR", "brazil": "BR",
  "argentinien": "AR", "argentina": "AR",
  "mexiko": "MX", "mexico": "MX",
  "australien": "AU", "australia": "AU",
  "neuseeland": "NZ", "new zealand": "NZ",
  "südafrika": "ZA", "south africa": "ZA",
  "indien": "IN", "india": "IN",
  "china": "CN",
  "japan": "JP",
  "kanada": "CA", "canada": "CA",
};

let countryIndex = null;
let countryIndexAt = 0;
function getCountryIndex() {
  if (countryIndex && Date.now() - countryIndexAt < 36e5) return countryIndex;
  const rows = db
    .prepare(
      "SELECT DISTINCT countrycode, country FROM stations_cache WHERE countrycode != '' AND country IS NOT NULL AND country != ''"
    )
    .all();
  countryIndex = new Map(rows.map((r) => [String(r.country).toLowerCase(), r.countrycode]));
  countryIndexAt = Date.now();
  return countryIndex;
}

/** Erkennt Ländereingaben in der Suchleiste und liefert den ISO-Code. */
function resolveCountryCode(q) {
  if (!q) return null;
  const nq = String(q).trim().toLowerCase();
  if (nq.length < 3) return null;
  if (COUNTRY_ALIASES[nq]) return COUNTRY_ALIASES[nq];
  const idx = getCountryIndex();
  if (idx.has(nq)) return idx.get(nq);
  // eindeutiger Teiltreffer, z. B. "united kingdom" → UK-Name
  let hit = null, ambiguous = false;
  for (const [name, code] of idx) {
    if (name.includes(nq)) {
      if (hit === null) hit = code;
      else if (hit !== code) { ambiguous = true; break; }
    }
  }
  return ambiguous ? null : hit;
}

app.get("/api/search", async (req, res) => {
  let { q, countrycode, tag, language, codec, minbitrate, order, reverse } = req.query;
  const limit = Math.min(Number(req.query.limit) || 50, SEARCH_LIMIT_CAP);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  // Ländereingaben ("Deutschland", "England", …) in einen Landesfilter umwandeln;
  // kommaseparierte Eingaben ("deutschland, rock") zerlegen: Länder tokens werden
  // als Landesfilter, der Rest als Suchtext verwendet.
  if (q) {
    const parts = String(q).split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1) {
      const kws = [];
      for (const p of parts) {
        const code = countrycode ? null : resolveCountryCode(p);
        if (code) countrycode = code;
        else kws.push(p);
      }
      q = kws.length ? kws.join(" ") : null;
    } else if (!countrycode) {
      const code = resolveCountryCode(q);
      if (code) { countrycode = code; q = null; }
    }
  }
  const filters = { q, countrycode, tag, codec, minbitrate };
  try {
    let stations;
    try {
      stations = await searchStations({ q, countrycode, tag, language, codec, minbitrate, order, reverse, offset, limit });
    } catch (err) {
      // Vorübergehender Ausreißer (Rate-Limit/Timeout): ein Retry nach kurzer
      // Pause, bevor die UI in den Cache-Modus geschickt wird.
      warnThrottled(`[nettune] Live-Suche fehlgeschlagen (${err.message || err}), Retry…`);
      await new Promise((r) => setTimeout(r, 700));
      stations = await searchStations({ q, countrycode, tag, language, codec, minbitrate, order, reverse, offset, limit });
    }
    // Freitext auch in Tags suchen: radio-browser matcht name und tag getrennt.
    // Tag-Treffer ergänzen (Name-Treffer bleiben vorne), Dubletten entfernen.
    if (q && !tag) {
      try {
        const tagged = await searchStations({ tag: q, countrycode, codec, minbitrate, order, reverse, offset: 0, limit });
        const seen = new Set(stations.map((s) => s.stationuuid));
        stations = stations.concat(tagged.filter((s) => !seen.has(s.stationuuid)));
      } catch { /* Tag-Ergänzung ist optional */ }
    }
    stations = stations
      .map((s) => ({
        ...s,
        // radio-browser liefert "codec" – die UI erwartet "codecs"
        codecs: s.codecs || s.codec || null,
        // radio-browser liefert Tags als Komma-String – für die UI vereinheitlichen
        tags: typeof s.tags === "string"
          ? s.tags.split(",").map((x) => x.trim()).filter(Boolean)
          : Array.isArray(s.tags) ? s.tags : [],
      }));
    res.json({ source: "live", total: cacheSearchTotal(filters), stations });
  } catch (err) {
    // Fallback: lokaler Cache (SQLite) – UI bleibt bei API-Ausfall nutzbar
    warnThrottled(`[nettune] radio-browser nicht erreichbar, Cache ausgeliefert (${String(err.message || err)})`);
    const { where, args } = cacheSearchWhere(filters);
    const col = ORDER_COLS[order] || "clickcount";
    const dir = reverse === "true" ? "ASC" : "DESC";
    const orderSql = order === "name" ? "name COLLATE NOCASE ASC" : `${col} ${dir}`;
    const total = cacheSearchTotal(filters);
    const rows = db.prepare(
      `SELECT * FROM stations_cache WHERE ${where} ORDER BY ${orderSql} LIMIT ? OFFSET ?`
    ).all(...args, limit, offset);
    res.json({ source: "cache", warning: String(err.message || err), total, stations: rows.map(cacheRowToJson) });
  }
});

app.get("/api/countries", async (_req, res) => {
  try {
    res.json({ source: "live", countries: await getCountries() });
  } catch (err) {
    res.status(503).json({ error: "Länderliste nicht verfügbar", detail: String(err.message || err) });
  }
});

app.get("/api/tags", async (req, res) => {
  try {
    res.json({ tags: await getTags(Number(req.query.limit) || 100) });
  } catch (err) {
    res.status(503).json({ error: "Tags nicht verfügbar", detail: String(err.message || err) });
  }
});

function cacheRowToJson(r) {
  return {
    stationuuid: r.uuid,
    name: r.name,
    url_resolved: r.url_resolved,
    favicon: r.favicon,
    countrycode: r.countrycode,
    country: r.country,
    language: r.language,
    tags: r.tags ? r.tags.split(",").map((s) => s.trim()).filter(Boolean) : [],
    codecs: r.codecs,
    bitrate: r.bitrate_max ?? r.bitrate_min,
    votes: r.votes,
    clickcount: r.clickcount,
    lastcheckok: r.lastcheckok,
  };
}

app.get("/api/stations/:uuid", async (req, res) => {
  try {
    const fresh = await refreshStation(req.params.uuid);
    if (fresh) return res.json({ source: "live", station: fresh });
  } catch { /* auf Cache zurückfallen */ }
  const row = db.prepare("SELECT * FROM stations_cache WHERE uuid = ?").get(req.params.uuid);
  if (!row) return res.status(404).json({ error: "Sender nicht gefunden" });
  res.json({ source: "cache", station: cacheRowToJson(row) });
});

// ---------------------------------------------------------------- auth

function userJson(user) {
  return { id: user.id, username: user.username, is_admin: !!user.is_admin };
}

app.post("/api/auth/register", rateLimitLogin, (req, res) => {
  const { username, password } = req.body || {};
  const problem = validateCredentials(username, password);
  if (problem) return res.status(400).json({ error: problem });
  const name = String(username).trim();
  const existing = db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(name);
  if (existing) return res.status(409).json({ error: "Benutzername ist bereits vergeben." });
  const isFirstUser = db.prepare("SELECT COUNT(*) AS n FROM users").get().n === 0;
  let user;
  try {
    const info = db.prepare("INSERT INTO users (username, pass_hash) VALUES (?, ?)")
      .run(name, hashPassword(String(password)));
    user = { id: info.lastInsertRowid, username: name, is_admin: isFirstUser ? 1 : 0 };
  } catch {
    return res.status(409).json({ error: "Benutzername ist bereits vergeben." });
  }
  if (isFirstUser) {
    // Frische Installation: die erste Registrierung wird Admin-Konto.
    db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(user.id);
    claimLegacyData(user.id);
    console.log(`[auth] Erster Account "${name}" wird Admin und übernimmt bisherige Daten.`);
  }
  createSession(user.id, res);
  res.status(201).json({ user: userJson(user), claimedLegacy: isFirstUser });
});

app.post("/api/auth/login", rateLimitLogin, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "Bitte Benutzername und Passwort übergeben." });
  }
  const user = db.prepare("SELECT * FROM users WHERE username = ? COLLATE NOCASE").get(username.trim());
  if (!user || !verifyPassword(password, user.pass_hash)) {
    return res.status(401).json({ error: "Benutzername oder Passwort falsch." });
  }
  createSession(user.id, res);
  res.json({ user: userJson(user) });
});

app.post("/api/auth/logout", (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

app.get("/api/auth/me", (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: "Nicht angemeldet." });
  res.json({ user: userJson(user) });
});

// ---------------------------------------------------------------- benutzerverwaltung (admin)

app.get("/api/admin/users", requireAuth, requireAdmin, (_req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.created_at, u.is_admin,
      (SELECT COUNT(*) FROM favorites  f WHERE f.user_id = u.id) AS fav_count,
      (SELECT COUNT(*) FROM recordings r WHERE r.user_id = u.id) AS rec_count
    FROM users u
    ORDER BY u.id ASC
  `).all();
  res.json({ users: rows.map((u) => ({ ...u, is_admin: !!u.is_admin })) });
});

app.delete("/api/admin/users/:id", requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Ungültige Nutzer-ID." });
  }
  if (id === req.user.id) {
    return res.status(400).json({ error: "Das eigene Konto kann hier nicht gelöscht werden." });
  }
  const target = db.prepare("SELECT id, username FROM users WHERE id = ?").get(id);
  if (!target) return res.status(404).json({ error: "Konto nicht gefunden." });

  // Laufende Aufnahmen beenden und Dateien aufräumen;
  // Datenzeilen (Favoriten, Einstellungen, Sessions, Aufnahmen) kaskadieren mit.
  stopAllForUser(id);
  const files = db.prepare("SELECT file FROM recordings WHERE user_id = ?").all(id);
  for (const r of files) {
    try { if (r.file && fs.existsSync(r.file)) fs.unlinkSync(r.file); } catch { /* egal */ }
  }
  // user_settings hat keine FK-Cascade, deshalb explizit mitlöschen
  db.prepare("DELETE FROM user_settings WHERE user_id = ?").run(id);
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
  console.log(`[admin] Konto "${target.username}" (id ${id}) wurde von Admin #${req.user.id} gelöscht.`);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- backup / wiederherstellung (admin)

app.get("/api/admin/backup", requireAuth, requireAdmin, (_req, res) => {
  const payload = {
    app: "NetTune",
    version: 1,
    exportedAt: new Date().toISOString(),
    users: db.prepare("SELECT * FROM users").all(),
    user_settings: db.prepare("SELECT * FROM user_settings").all(),
    favorites: db.prepare("SELECT * FROM favorites").all(),
    history: db.prepare("SELECT * FROM history").all(),
    recordings: db.prepare("SELECT * FROM recordings").all(),
  };
  const day = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Disposition", `attachment; filename="nettune-backup-${day}.json"`);
  res.json(payload);
});

function insertAll(table, rows) {
  // Nur Spalten übernehmen, die in der Tabelle existieren (robust gegen Schema-Drift)
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const use = cols.filter((c) => c in row);
    const stmt = db.prepare(
      `INSERT INTO ${table} (${use.join(", ")}) VALUES (${use.map((c) => "@" + c).join(", ")})`
    );
    const params = {};
    for (const c of use) params[c] = row[c];
    stmt.run(params);
  }
  return rows.length;
}

app.post("/api/admin/restore", requireAuth, requireAdmin, (req, res) => {
  const b = req.body;
  if (!b || b.app !== "NetTune" || b.version !== 1) {
    return res.status(400).json({ error: "Kein gültiges NetTune-Backup (app/version prüfen)." });
  }
  const need = ["users", "user_settings", "favorites", "history", "recordings"];
  for (const k of need) {
    if (!Array.isArray(b[k])) return res.status(400).json({ error: `Backup unvollständig: ${k} fehlt.` });
  }
  // Laufende Aufnahmen stoppen, damit während des Transfers nichts mehr schreibt
  for (const r of b.recordings) {
    if (r && r.status === "active") {
      try { stopAllForUser(r.user_id); } catch { /* egal */ }
    }
  }
  try {
    const counts = db.transaction(() => {
      db.prepare("DELETE FROM recordings").run();
      db.prepare("DELETE FROM history").run();
      db.prepare("DELETE FROM favorites").run();
      db.prepare("DELETE FROM user_settings").run();
      db.prepare("DELETE FROM users").run(); // Sessions kaskadieren mit
      const n = {};
      n.users = insertAll("users", b.users);
      n.user_settings = insertAll("user_settings", b.user_settings);
      n.favorites = insertAll("favorites", b.favorites);
      n.history = insertAll("history", b.history);
      n.recordings = insertAll("recordings", b.recordings);
      return n;
    })();
    console.log(`[admin] Wiederherstellung durch Admin #${req.user.id}:`, JSON.stringify(counts));
    res.json({ ok: true, ...counts });
  } catch (err) {
    console.error("[admin] Wiederherstellung fehlgeschlagen:", err.message);
    res.status(400).json({ error: "Wiederherstellung fehlgeschlagen (Transaktion zurückgerollt)." });
  }
});

// ---------------------------------------------------------------- favoriten

app.get("/api/favorites", requireAuth, (req, res) => {
  const rows = db.prepare(
    "SELECT * FROM favorites WHERE user_id = ? ORDER BY position, added_at"
  ).all(req.user.id);
  res.json({ favorites: rows });
});

app.post("/api/favorites", requireAuth, (req, res) => {
  const s = req.body?.station;
  if (!s || !s.stationuuid) return res.status(400).json({ error: "station.stationuuid fehlt" });
  const exists = db.prepare("SELECT 1 FROM favorites WHERE user_id = ? AND uuid = ?").get(req.user.id, s.stationuuid);
  if (exists) return res.status(409).json({ error: "Sender ist bereits Favorit" });
  const pos = db.prepare(
    "SELECT COALESCE(MAX(position), -1) + 1 AS p FROM favorites WHERE user_id = ?"
  ).get(req.user.id).p;
  db.prepare(`
    INSERT INTO favorites (user_id, uuid, name, url_resolved, favicon, countrycode, tags, codec, bitrate, votes, clickcount, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.user.id,
    s.stationuuid,
    s.name || "",
    s.url_resolved || null,
    s.favicon || null,
    s.countrycode || null,
    Array.isArray(s.tags) ? s.tags.join(",") : (s.tags || ""),
    s.codecs || null,
    s.bitrate ?? null,
    s.votes ?? 0,
    s.clickcount ?? 0,
    pos
  );
  // Stream-URL im Hintergrund erneuern (fire & forget)
  refreshStation(s.stationuuid)
    .then((fresh) => {
      if (fresh?.url_resolved) {
        db.prepare("UPDATE favorites SET url_resolved = ? WHERE user_id = ? AND uuid = ?")
          .run(fresh.url_resolved, req.user.id, s.stationuuid);
      }
    })
    .catch(() => {});
  res.status(201).json({ ok: true });
});

/** Neu sortieren: Array der uuids in gewünschter Reihenfolge. */
app.put("/api/favorites/order", requireAuth, (req, res) => {
  const uuids = req.body?.uuids;
  if (!Array.isArray(uuids) || uuids.some((u) => typeof u !== "string")) {
    return res.status(400).json({ error: "uuids (Array) fehlt" });
  }
  const tx = db.transaction(() => {
    uuids.forEach((uuid, index) => {
      db.prepare("UPDATE favorites SET position = ? WHERE user_id = ? AND uuid = ?")
        .run(index, req.user.id, uuid);
    });
  });
  tx();
  res.json({ ok: true });
});

app.delete("/api/favorites/:uuid", requireAuth, (req, res) => {
  const info = db.prepare("DELETE FROM favorites WHERE user_id = ? AND uuid = ?").run(req.user.id, req.params.uuid);
  if (info.changes === 0) return res.status(404).json({ error: "Favorit nicht gefunden" });
  res.json({ ok: true });
});

app.patch("/api/favorites/:uuid", requireAuth, (req, res) => {
  const pos = Number(req.body?.position);
  if (!Number.isFinite(pos)) return res.status(400).json({ error: "position fehlt" });
  const info = db.prepare("UPDATE favorites SET position = ? WHERE user_id = ? AND uuid = ?")
    .run(pos, req.user.id, req.params.uuid);
  if (info.changes === 0) return res.status(404).json({ error: "Favorit nicht gefunden" });
  res.json({ ok: true });
});

/** Export: eigene Favoriten als JSON-Datei (Download für Sicherung/Umzug). */
app.get("/api/favorites/export", requireAuth, (req, res) => {
  const rows = db.prepare(
    "SELECT * FROM favorites WHERE user_id = ? ORDER BY position, added_at"
  ).all(req.user.id);
  // Favoriten-Kategorien (z. B. Musikrichtungen) mitexportieren
  const catRow = db.prepare(
    "SELECT value FROM user_settings WHERE user_id = ? AND key = 'ui_fav_categories'"
  ).get(req.user.id);
  let categories = [];
  try {
    const parsed = catRow ? JSON.parse(catRow.value) : null;
    if (Array.isArray(parsed?.categories)) categories = parsed.categories;
  } catch { /* ungültiges JSON ignorieren */ }

  const payload = {
    type: "webradio-favorites",
    version: 2,
    exported_at: new Date().toISOString(),
    categories,
    favorites: rows.map((f) => ({
      stationuuid: f.uuid,
      name: f.name,
      url_resolved: f.url_resolved,
      favicon: f.favicon,
      countrycode: f.countrycode,
      tags: f.tags ? String(f.tags).split(",").map((s) => s.trim()).filter(Boolean) : [],
      codecs: f.codec,
      bitrate: f.bitrate,
      votes: f.votes,
      clickcount: f.clickcount,
    })),
  };
  const day = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="nettune-favoriten-${day}.json"`);
  res.json(payload);
});

/** Import: Favoriten aus einer JSON-Datei zusammenführen (Merge, kein Überschreiben).
 *  Akzeptiert ein Array oder ein {favorites:[…]}-Objekt (Export-Format). */
app.post("/api/favorites/import", requireAuth, (req, res) => {
  const body = req.body;
  const list = Array.isArray(body) ? body : Array.isArray(body?.favorites) ? body.favorites : null;
  if (!list) {
    return res.status(400).json({ error: "Keine Favoriten-Liste gefunden (erwartet: Array oder {favorites:[…]})." });
  }
  if (list.length > 2000) return res.status(400).json({ error: "Maximal 2000 Favoriten pro Import." });
  let imported = 0;
  let skipped = 0;
  const tx = db.transaction(() => {
    let pos = db.prepare(
      "SELECT COALESCE(MAX(position), -1) + 1 AS p FROM favorites WHERE user_id = ?"
    ).get(req.user.id).p;
    const existsStmt = db.prepare("SELECT 1 FROM favorites WHERE user_id = ? AND uuid = ?");
    const insert = db.prepare(`
      INSERT INTO favorites (user_id, uuid, name, url_resolved, favicon, countrycode, tags, codec, bitrate, votes, clickcount, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of list) {
      const uuid = typeof s?.stationuuid === "string" ? s.stationuuid.trim() : "";
      if (!uuid || existsStmt.get(req.user.id, uuid)) { skipped++; continue; }
      insert.run(
        req.user.id,
        uuid,
        s.name || "",
        s.url_resolved || null,
        s.favicon || null,
        s.countrycode || null,
        Array.isArray(s.tags) ? s.tags.join(",") : (s.tags || ""),
        s.codecs ?? s.codec ?? null,
        s.bitrate ?? null,
        s.votes ?? 0,
        s.clickcount ?? 0,
        pos++
      );
      imported++;
    }
  });
  tx();

  // Kategorien mitimportieren (Merge über Namen; nur UUIDs, die danach auch
  // wirklich als Favoriten existieren, werden übernommen)
  let catsImported = 0;
  if (Array.isArray(body?.categories)) {
    const valid = new Set(
      db.prepare("SELECT uuid FROM favorites WHERE user_id = ?").all(req.user.id).map((r) => r.uuid)
    );
    const norm = (arr) => arr
      .filter((c) => c && typeof c.name === "string")
      .map((c) => ({
        name: c.name,
        items: (Array.isArray(c.items) ? c.items : []).filter((u) => typeof u === "string" && valid.has(u)),
      }));
    const cur = db.prepare(
      "SELECT value FROM user_settings WHERE user_id = ? AND key = 'ui_fav_categories'"
    ).get(req.user.id);
    let existing = [];
    try {
      const parsed = JSON.parse(cur?.value || "null");
      if (Array.isArray(parsed?.categories)) existing = parsed.categories;
    } catch { /* ignorieren */ }
    for (const c of norm(body.categories)) {
      const same = existing.find((x) => x.name === c.name);
      if (same) {
        for (const u of c.items) if (!same.items.includes(u)) same.items.push(u);
      } else {
        existing.push({
          id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          name: c.name,
          items: c.items,
        });
      }
      catsImported++;
    }
    setUserSetting(req.user.id, "ui_fav_categories", JSON.stringify({ categories: existing }));
  }

  res.json({ ok: true, imported, skipped, categories: catsImported });
});

// ---------------------------------------------------------------- verlauf

app.get("/api/history", requireAuth, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 30, 200);
  const rows = db.prepare(`
    SELECT h.uuid, h.name, MAX(h.played_at) AS played_at, COUNT(*) AS plays
    FROM history h WHERE h.user_id = ? GROUP BY h.uuid ORDER BY played_at DESC LIMIT ?
  `).all(req.user.id, limit);
  // Metadaten (Logo, Codec, Bitrate, Tags, Land) aus dem Sender-Cache bzw.
  // den Favoriten ergänzen, damit die Verlauf-Kacheln dieselben Angaben zeigen
  const uuids = rows.map((r) => r.uuid);
  const meta = new Map();
  if (uuids.length) {
    const ph = uuids.map(() => "?").join(",");
    const tagList = (s) =>
      typeof s === "string" ? s.split(",").map((x) => x.trim()).filter(Boolean)
      : Array.isArray(s) ? s : [];
    for (const c of db.prepare(`SELECT * FROM stations_cache WHERE uuid IN (${ph})`).all(...uuids)) {
      meta.set(c.uuid, {
        favicon: c.favicon,
        countrycode: c.countrycode,
        country: c.country,
        codecs: c.codecs,
        bitrate: c.bitrate_max ?? c.bitrate_min,
        tags: tagList(c.tags),
      });
    }
    for (const f of db.prepare(`SELECT * FROM favorites WHERE user_id = ? AND uuid IN (${ph})`).all(req.user.id, ...uuids)) {
      const m = meta.get(f.uuid) || {};
      meta.set(f.uuid, {
        ...m,
        favicon: m.favicon || f.favicon,
        countrycode: m.countrycode || f.countrycode,
        codecs: m.codecs || f.codec,
        bitrate: m.bitrate ?? f.bitrate,
        tags: m.tags?.length ? m.tags : tagList(f.tags),
      });
    }
  }
  const history = rows.map((r) => ({ ...r, ...(meta.get(r.uuid) || {}) }));
  res.json({ history });
});

app.post("/api/history", requireAuth, (req, res) => {
  const { stationuuid, name } = req.body || {};
  if (!stationuuid) return res.status(400).json({ error: "stationuuid fehlt" });
  db.prepare("INSERT INTO history (user_id, uuid, name) VALUES (?, ?, ?)").run(req.user.id, stationuuid, name || null);
  // Verlaufsdaten des Nutzers begrenzen
  db.prepare(`
    DELETE FROM history
    WHERE user_id = ? AND id NOT IN (
      SELECT id FROM history WHERE user_id = ? ORDER BY played_at DESC LIMIT 500
    )
  `).run(req.user.id, req.user.id);
  res.status(201).json({ ok: true });
});

app.delete("/api/history", requireAuth, (req, res) => {
  db.prepare("DELETE FROM history WHERE user_id = ?").run(req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Ohren-Gedichte (Now-Playing-Verlauf)

app.get("/api/np-history", requireAuth, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 60, 200);
  const rows = db.prepare(
    "SELECT id, station_uuid, station_name, artist, title, played_at FROM np_history WHERE user_id = ? ORDER BY played_at DESC LIMIT ?"
  ).all(req.user.id, limit);
  res.json({ history: rows });
});

app.post("/api/np-history", requireAuth, (req, res) => {
  const { stationUuid, stationName, artist, title } = req.body || {};
  if (!stationUuid || !title) return res.status(400).json({ error: "stationUuid/title fehlt" });
  const t = String(title).slice(0, 300);
  const a = String(artist || "").slice(0, 200);
  // Doppelte Einträge vermeiden: gleiche Kombination hintereinander nicht nochmal
  const last = db.prepare(
    "SELECT artist, title FROM np_history WHERE user_id = ? AND station_uuid = ? ORDER BY played_at DESC LIMIT 1"
  ).get(req.user.id, String(stationUuid));
  if (last && last.title === t && (last.artist || "") === a) return res.json({ ok: true, skipped: true });
  db.prepare(
    "INSERT INTO np_history (user_id, station_uuid, station_name, artist, title, played_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(req.user.id, String(stationUuid), String(stationName || "").slice(0, 200), a, t, Date.now());
  // Pro Nutzer begrenzen
  db.prepare(`
    DELETE FROM np_history
    WHERE user_id = ? AND id NOT IN (
      SELECT id FROM np_history WHERE user_id = ? ORDER BY played_at DESC LIMIT 500
    )
  `).run(req.user.id, req.user.id);
  res.status(201).json({ ok: true });
});

app.delete("/api/np-history", requireAuth, (req, res) => {
  db.prepare("DELETE FROM np_history WHERE user_id = ?").run(req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- einstellungen (pro Nutzer)

app.get("/api/settings", requireAuth, (req, res) => {
  res.json({ settings: getAllUserSettings(req.user.id) });
});

app.put("/api/settings", requireAuth, (req, res) => {
  const body = req.body || {};
  const allowed = new Set([
    "theme", "volume", "default_order", "api_base", "ui_language", "ui_theme",
    "sleep_minutes", "timeshift_minutes", "timeshift_enabled", "record_dir",
    "ui_tag_lists", "ui_fav_categories",
  ]);
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(body)) {
      if (allowed.has(k)) setUserSetting(req.user.id, k, v);
    }
  });
  tx();
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Hintergrundbild (pro Nutzer)

const BG_DIR = process.env.DATA_DIR || "/data";
const BG_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

function userBgFile(userId) {
  for (const ext of Object.values(BG_TYPES)) {
    const p = path.join(BG_DIR, `bg-${userId}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// Versions-Token für den Browser-Cache: die Bild-URL trägt ?v=<mtime>,
// dadurch darf der Browser das Bild dauerhaft cachen (immutable). Jeder
// neue Upload ändert die Version => neue URL => erst jetzt wird neu geladen.
function bgVersion(userId) {
  const p = userBgFile(userId);
  if (!p) return null;
  try { return Math.round(fs.statSync(p).mtimeMs); } catch { return null; }
}

app.get("/api/settings/background", requireAuth, (req, res) => {
  const file = userBgFile(req.user.id);
  if (!file) return res.status(404).json({ error: "Kein Hintergrundbild hochgeladen." });
  res.setHeader("ETag", `"${bgVersion(req.user.id)}"`);
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.sendFile(file);
});

app.post(
  "/api/settings/background",
  requireAuth,
  express.raw({ type: () => true, limit: "8mb" }),
  (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100) {
      return res.status(400).json({ error: "Bild zu klein oder leer." });
    }
    const ct = String(req.headers["content-type"] || "").split(";")[0].trim();
    const ext = BG_TYPES[ct] || sniffImageExt(buf);
    if (!ext) return res.status(415).json({ error: "Nur JPEG, PNG, WebP oder GIF erlaubt." });
    try {
      fs.mkdirSync(BG_DIR, { recursive: true });
      // Alte Hintergründe dieses Nutzers entfernen
      for (const old of Object.values(BG_TYPES)) {
        const p = path.join(BG_DIR, `bg-${req.user.id}.${old}`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
      fs.writeFileSync(path.join(BG_DIR, `bg-${req.user.id}.${ext}`), buf);
      setUserSetting(req.user.id, "bg_active", "1");
      res.status(201).json({ ok: true, v: bgVersion(req.user.id) });
    } catch {
      res.status(500).json({ error: "Bild konnte nicht gespeichert werden." });
    }
  }
);

app.delete("/api/settings/background", requireAuth, (req, res) => {
  const file = userBgFile(req.user.id);
  if (!file) return res.status(404).json({ error: "Kein Hintergrundbild vorhanden." });
  fs.unlinkSync(file);
  setUserSetting(req.user.id, "bg_active", "0");
  res.json({ ok: true });
});

function sniffImageExt(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.subarray(0, 3).toString() === "GIF") return "gif";
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "webp";
  return null;
}

// ---------------------------------------------------------------- picon-cache

app.get("/picon/:uuid", async (req, res) => {
  const uuid = req.params.uuid;
  if (!/^[A-Za-z0-9-]+$/.test(uuid)) return res.status(400).end();
  let favicon = req.query.fav || null;
  let name = req.query.name || null;
  if (!favicon || !name) {
    const fav = db.prepare("SELECT favicon, name FROM favorites WHERE uuid = ?").get(uuid)
      || db.prepare("SELECT favicon, name FROM stations_cache WHERE uuid = ?").get(uuid);
    if (!favicon) favicon = fav?.favicon || null;
    if (!name) name = fav?.name || null;
  }
  const result = await getPicon(uuid, favicon, name);
  if (result.body) {
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Cache-Control", "public, max-age=604800");
    return res.send(result.body);
  }
  res.setHeader("Cache-Control", "public, max-age=604800");
  res.sendFile(result.file);
});

// ---------------------------------------------------------------- Cover-Cache (Now Playing)

app.get("/api/cover", async (req, res) => {
  const artist = String(req.query.artist || "").slice(0, 200);
  const title = String(req.query.title || "").slice(0, 200);
  const result = await getCover(artist, title);
  if (!result) return res.status(404).json({ error: "Kein Cover gefunden." });
  res.setHeader("Cache-Control", "public, max-age=604800");
  if (result.body) {
    res.setHeader("Content-Type", result.contentType);
    return res.send(result.body);
  }
  res.sendFile(result.file);
});

// ---------------------------------------------------------------- now playing (ICY-Metadata)

app.get("/api/nowplaying/:uuid", async (req, res) => {
  const uuid = req.params.uuid;
  if (!/^[A-Za-z0-9-]+$/.test(uuid)) return res.status(400).json({ title: null });
  let url = db.prepare("SELECT url_resolved FROM favorites WHERE uuid = ?").get(uuid)?.url_resolved
    || db.prepare("SELECT url_resolved FROM stations_cache WHERE uuid = ?").get(uuid)?.url_resolved
    || null;
  if (!url) {
    try {
      const fresh = await refreshStation(uuid);
      url = fresh?.url_resolved || null;
    } catch { /* keine URL */ }
  }
  if (!url) return res.json({ title: null });
  const np = await getNowPlaying(uuid, url);
  res.json(np || { title: null });
});

// ---------------------------------------------------------------- Stream-Proxy (ffmpeg)
// Für Streams, die der Browser nicht direkt abspielen kann (ungültige TLS-
// Zertifikate, exotische Codecs): der Server holt den Stream und transcodiert
// ihn in MP3. Der Player schaltet automatisch darauf um, wenn der direkte
// Stream einen Wiedergabefehler wirft.

function openStreamUrl(url, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error("zu viele Redirects"));
    const isHttps = url.startsWith("https:");
    const opts = {
      headers: { "Icy-MetaData": "0", "User-Agent": "nettune-docker/0.1.0" },
      // bewusst nachsichtig: der Proxy ist auch für Sender mit kaputten
      // Zertifikaten da (Heimserver/LAN)
      ...(isHttps ? { rejectUnauthorized: false } : {}),
    };
    const req = (isHttps ? https : http).get(url, opts, (upstream) => {
      if ([301, 302, 303, 307, 308].includes(upstream.statusCode) && upstream.headers.location) {
        upstream.resume();
        resolve(openStreamUrl(new URL(upstream.headers.location, url).toString(), depth + 1));
        return;
      }
      resolve(upstream);
    });
    req.setTimeout(10000, () => req.destroy(new Error("Zeitüberschreitung")));
    req.on("error", reject);
  });
}

app.get("/api/proxy/:uuid", requireAuth, async (req, res) => {
  const uuid = req.params.uuid;
  if (!/^[A-Za-z0-9-]+$/.test(uuid)) return res.status(400).json({ error: "ungültige uuid" });
  let url = db.prepare("SELECT url_resolved FROM favorites WHERE uuid = ?").get(uuid)?.url_resolved
    || db.prepare("SELECT url_resolved FROM stations_cache WHERE uuid = ?").get(uuid)?.url_resolved
    || null;
  if (!url) {
    try {
      const fresh = await refreshStation(uuid);
      url = fresh?.url_resolved || null;
    } catch { /* keine URL */ }
  }
  if (!url) return res.status(404).json({ error: "Keine Stream-URL für diesen Sender." });

  // HLS-Playlists muss ffmpeg selbst lesen (Segment-Nachladen)
  if (/\.m3u8($|\?)/i.test(url)) return streamViaFfmpeg(url, res);

  let upstream;
  try { upstream = await openStreamUrl(url); }
  catch (err) { return res.status(502).json({ error: `Stream nicht erreichbar: ${err.message}` }); }
  if (upstream.statusCode !== 200) {
    upstream.resume();
    return res.status(502).json({ error: `Stream antwortet mit ${upstream.statusCode}` });
  }
  const ct = String(upstream.headers["content-type"] || "");
  if (/mpegurl|m3u8/i.test(ct)) {
    upstream.destroy();
    return streamViaFfmpeg(url, res);
  }

  const ff = spawn("ffmpeg", [
    "-hide_banner", "-loglevel", "error",
    "-i", "pipe:0",
    "-vn", "-map", "0:a:0",
    "-c:a", "libmp3lame", "-b:a", "192k",
    "-f", "mp3", "pipe:1",
  ], { stdio: ["pipe", "pipe", "ignore"] });

  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "no-store");
  upstream.pipe(ff.stdin);
  ff.stdout.pipe(res);

  const cleanup = () => {
    upstream.destroy();
    if (ff.exitCode === null) ff.kill("SIGKILL");
  };
  res.on("close", cleanup);
  ff.on("close", cleanup);
  ff.on("error", () => {
    upstream.destroy();
    if (!res.headersSent) res.status(500).json({ error: "ffmpeg-Fehler" });
  });
});

/** Leitet einen Stream um, den ffmpeg selbst anliest (HLS/m3u8 etc.). */
function streamViaFfmpeg(url, res) {
  const ff = spawn("ffmpeg", [
    "-hide_banner", "-loglevel", "error",
    "-i", url,
    "-vn", "-map", "0:a:0",
    "-c:a", "libmp3lame", "-b:a", "192k",
    "-f", "mp3", "pipe:1",
  ], { stdio: ["pipe", "pipe", "ignore"] });

  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "no-store");
  ff.stdout.pipe(res);

  const cleanup = () => { if (ff.exitCode === null) ff.kill("SIGKILL"); };
  res.on("close", cleanup);
  ff.on("close", cleanup);
  ff.on("error", () => { if (!res.headersSent) res.status(500).json({ error: "ffmpeg-Fehler" }); });
}

// ---------------------------------------------------------------- sync-status

app.get("/api/sync/status", (_req, res) => {
  res.json(syncStatus());
});

// ---------------------------------------------------------------- Aufnahmen (Server-Festplatte)

app.get("/api/recordings", requireAuth, (req, res) => {
  res.json({ recordings: listRecordings(req.user.id) });
});

app.post("/api/recordings/start", requireAuth, async (req, res) => {
  const uuid = String((req.body || {}).uuid || "");
  if (!uuid) return res.status(400).json({ error: "uuid fehlt." });
  try {
    const rec = await startRecording(req.user.id, uuid);
    res.json({ ok: true, recording: { id: rec.id, name: rec.name } });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || "Aufnahme fehlgeschlagen." });
  }
});

app.post("/api/recordings/:id/stop", requireAuth, async (req, res) => {
  const ok = await stopRecording(req.user.id, Number(req.params.id));
  if (!ok) return res.status(404).json({ error: "Aufnahme nicht gefunden." });
  res.json({ ok: true });
});

app.get("/api/recordings/:id/download", requireAuth, (req, res) => {
  const row = getRecording(req.user.id, Number(req.params.id));
  if (!row || !fs.existsSync(row.file)) return res.status(404).end();
  res.download(row.file, `aufnahme-${row.name || row.id}${path.extname(row.file) || ""}`);
});

app.delete("/api/recordings/:id", requireAuth, async (req, res) => {
  const ok = await deleteRecording(req.user.id, Number(req.params.id));
  if (!ok) return res.status(404).json({ error: "Aufnahme nicht gefunden." });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- statisch + SPA-Fallback

// Assets sind hash-benannt → dürften lange gecacht werden.
// index.html MUSS fresh bleiben, damit Updates sofort ankommen.
app.use(express.static(WEB_DIR, {
  index: false,
  setHeaders: (res, filePath) => {
    res.setHeader("Cache-Control", filePath.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
  },
}));
app.get(/^(?!\/api\/|\/picon\/).*/, (_req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(WEB_DIR, "index.html"));
});

// ---------------------------------------------------------------- errors

app.use((err, _req, res, _next) => {
  console.error("[server]", err);
  res.status(500).json({ error: "Interner Serverfehler" });
});

// HTTPS optional: werden Zertifikate unter /certs (oder per Env) vorgefunden,
// sonst läuft der Server normal per HTTP. (PWA-Installation auf Android
// braucht HTTPS – siehe certs/make-certs.sh und README.)
const HTTPS_CERT = process.env.HTTPS_CERT || "/certs/cert.pem";
const HTTPS_KEY = process.env.HTTPS_KEY || "/certs/key.pem";

function serverRunning(protocol) {
  console.log(`[nettune] Server läuft auf ${protocol}://0.0.0.0:${PORT}`);
  console.log(`[nettune] Web-Verzeichnis: ${WEB_DIR} (${fs.existsSync(WEB_DIR) ? "ok" : "FEHLT"})`);
  initRecordings();
  startSyncScheduler();
}

if (fs.existsSync(HTTPS_CERT) && fs.existsSync(HTTPS_KEY)) {
  https
    .createServer(
      { cert: fs.readFileSync(HTTPS_CERT), key: fs.readFileSync(HTTPS_KEY) },
      app
    )
    .listen(PORT, "0.0.0.0", () => serverRunning("https"));
} else {
  app.listen(PORT, "0.0.0.0", () => serverRunning("http"));
}