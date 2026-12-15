import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR || "/data";
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "picons"), { recursive: true });

export const db = new Database(path.join(DATA_DIR, "webradio.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash   TEXT NOT NULL,
  is_admin    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id INTEGER,
  key     TEXT NOT NULL,
  value   TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_settings ON user_settings (user_id, key);

CREATE TABLE IF NOT EXISTS favorites (
  uuid        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  url_resolved TEXT,
  favicon     TEXT,
  countrycode TEXT,
  tags        TEXT,
  codec       TEXT,
  bitrate     INTEGER,
  votes       INTEGER DEFAULT 0,
  clickcount  INTEGER DEFAULT 0,
  added_at    TEXT NOT NULL DEFAULT (datetime('now')),
  position    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid       TEXT NOT NULL,
  name       TEXT,
  played_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_history_time ON history (played_at DESC);

CREATE TABLE IF NOT EXISTS stations_cache (
  uuid         TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  url_resolved TEXT,
  url_source   TEXT,
  favicon      TEXT,
  countrycode  TEXT,
  country      TEXT,
  language     TEXT,
  tags         TEXT,
  codecs       TEXT,
  bitrate_min  INTEGER,
  bitrate_max  INTEGER,
  votes        INTEGER DEFAULT 0,
  clickcount   INTEGER DEFAULT 0,
  lastcheckok  INTEGER,
  hidden       INTEGER DEFAULT 0,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stations_name ON stations_cache (name);
CREATE INDEX IF NOT EXISTS idx_stations_country ON stations_cache (countrycode);

CREATE TABLE IF NOT EXISTS cache_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recordings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  uuid       TEXT NOT NULL,
  name       TEXT,
  file       TEXT NOT NULL,
  bytes      INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at   TEXT,
  status     TEXT NOT NULL DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS idx_recordings_user ON recordings (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS np_history (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  station_uuid TEXT NOT NULL,
  station_name TEXT,
  artist       TEXT,
  title        TEXT NOT NULL,
  played_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nph_user ON np_history (user_id, played_at DESC);
`);

// ---------------------------------------------------------------- Migration: Mehrbenutzer

function tableHasColumn(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

function migrateToMultiUser() {
  if (tableHasColumn("favorites", "user_id")) return; // bereits migriert
  console.log("[db] Migriere auf Mehrbenutzer-Schema …");
  db.transaction(() => {
    // Falls eine alte user_settings-Tabelle mit NOTNULL-Schema existiert
    // (Migrations-Abbruch), neu anlegen – sie ist zu diesem Zeitpunkt leer.
    const us = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='user_settings'"
    ).get();
    if (us && /user_id\s+INTEGER\s+NOT\s+NULL/i.test(us.sql)) {
      db.exec("DROP TABLE user_settings; DROP INDEX IF EXISTS idx_user_settings;");
      db.exec(`
        CREATE TABLE user_settings (
          user_id INTEGER,
          key     TEXT NOT NULL,
          value   TEXT NOT NULL
        );
        CREATE UNIQUE INDEX idx_user_settings ON user_settings (user_id, key);
      `);
    }
    // Favoriten: Composite-PK (user_id, uuid). Alt-Daten behalten user_id NULL
    // und werden beim Anlegen des ersten Accounts "übernommen" (claim).
    db.exec(`
      ALTER TABLE favorites RENAME TO favorites_old;
      CREATE TABLE favorites (
        user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
        uuid        TEXT NOT NULL,
        name        TEXT NOT NULL,
        url_resolved TEXT,
        favicon     TEXT,
        countrycode TEXT,
        tags        TEXT,
        codec       TEXT,
        bitrate     INTEGER,
        votes       INTEGER DEFAULT 0,
        clickcount  INTEGER DEFAULT 0,
        added_at    TEXT NOT NULL DEFAULT (datetime('now')),
        position    INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, uuid)
      );
      INSERT INTO favorites (user_id, uuid, name, url_resolved, favicon, countrycode,
                             tags, codec, bitrate, votes, clickcount, added_at, position)
        SELECT NULL, uuid, name, url_resolved, favicon, countrycode,
               tags, codec, bitrate, votes, clickcount, added_at, position
        FROM favorites_old;
      DROP TABLE favorites_old;
    `);
    db.exec("ALTER TABLE history ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE");
    // Alte globale Einstellungen in user_settings überführen (user_id NULL = Altbestand)
    db.exec(`
      INSERT INTO user_settings (user_id, key, value)
        SELECT NULL, key, value FROM settings;
    `);
  })();
  console.log("[db] Migration abgeschlossen.");
}

migrateToMultiUser();

// ---------------------------------------------------------------- Migration: Admin-Rechte

function migrateAdmin() {
  if (!tableHasColumn("users", "is_admin")) {
    db.prepare("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0").run();
  }
  // Bootstrap: Gibt es noch keinen Admin (z. B. frisch migrierte Datenbank
  // mit Altkonten), wird der älteste Account (= erste Registrierung) Admin.
  const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE is_admin = 1").get().n;
  if (admins === 0) {
    const first = db.prepare("SELECT id FROM users ORDER BY id ASC LIMIT 1").get();
    if (first) {
      db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(first.id);
      console.log(`[db] Account #${first.id} wird als Admin angelegt (ältester Account).`);
    }
  }
}

migrateAdmin();

// ---------------------------------------------------------------- Migration: Aufnahmen-Länge (aus der Datei gemessen)

function migrateRecordingDuration() {
  if (!tableHasColumn("recordings", "duration")) {
    db.exec("ALTER TABLE recordings ADD COLUMN duration REAL");
  }
}
migrateRecordingDuration();

/** Überträgt alle "verwaisten" Alt-Daten (user_id NULL) an den ersten Account. */
export function claimLegacyData(userId) {
  if (getCacheMeta("legacy_claimed")) return false;
  db.transaction(() => {
    db.prepare("UPDATE favorites SET user_id = ? WHERE user_id IS NULL").run(userId);
    db.prepare("UPDATE history SET user_id = ? WHERE user_id IS NULL").run(userId);
    db.prepare("UPDATE user_settings SET user_id = ? WHERE user_id IS NULL").run(userId);
    setCacheMeta("legacy_claimed", String(userId));
  })();
  return true;
}

// ---------------------------------------------------------------- Einstellungen (pro Nutzer)

export function getUserSetting(userId, key, fallback = null) {
  const row = db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = ?").get(userId, key);
  return row ? row.value : fallback;
}

export function setUserSetting(userId, key, value) {
  db.prepare(
    "INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value"
  ).run(userId, key, String(value));
}

export function getAllUserSettings(userId) {
  const rows = db.prepare("SELECT key, value FROM user_settings WHERE user_id = ?").all(userId);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function upsertStation(s) {
  if (!s || !s.stationuuid) return;
  db.prepare(`
    INSERT INTO stations_cache
      (uuid, name, url_resolved, url_source, favicon, countrycode, country, language,
       tags, codecs, bitrate_min, bitrate_max, votes, clickcount, lastcheckok, hidden, updated_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(uuid) DO UPDATE SET
      name         = excluded.name,
      url_resolved = excluded.url_resolved,
      url_source   = excluded.url_source,
      favicon      = excluded.favicon,
      countrycode  = excluded.countrycode,
      country      = excluded.country,
      language     = excluded.language,
      tags         = excluded.tags,
      codecs       = excluded.codecs,
      bitrate_min  = excluded.bitrate_min,
      bitrate_max  = excluded.bitrate_max,
      votes        = excluded.votes,
      clickcount   = excluded.clickcount,
      lastcheckok  = excluded.lastcheckok,
      hidden       = excluded.hidden,
      updated_at   = datetime('now')
  `).run(
    s.stationuuid,
    s.name || "",
    s.url_resolved || null,
    s.url_source || null,
    s.favicon || null,
    s.countrycode || null,
    s.country || null,
    s.language || null,
    Array.isArray(s.tags) ? s.tags.join(",") : (s.tags || ""),
    // radio-browser liefert "codec"/"bitrate" (Singular), manche Queries "codecs"/"bitrate_min/max"
    s.codecs || s.codec || null,
    s.bitrate_min ?? s.bitrate ?? null,
    s.bitrate_max ?? s.bitrate ?? null,
    s.votes ?? 0,
    s.clickcount ?? 0,
    s.lastcheckok ?? null,
    s.hidden ? 1 : 0
  );
}

export function getCacheMeta(key) {
  const row = db.prepare("SELECT value FROM cache_meta WHERE key = ?").get(key);
  return row ? row.value : null;
}

export function setCacheMeta(key, value) {
  db.prepare(
    "INSERT INTO cache_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, String(value));
}