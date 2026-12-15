// Server-seitige Stream-Aufnahmen.
// Der Server holt den Live-Stream, schickt die Bytes durch ffmpeg und
// schreibt alles als MP3-Datei in das vom Nutzer konfigurierte Verzeichnis
// (User-Setting "record_dir"). Damit ist jedes Aufnahme-File unabhängig vom
// Sender-Format (AAC/Opus/…) in jedem Player abspielbar.
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { db, getUserSetting } from "./db.js";
import { refreshStation } from "./api.js";

const DEFAULT_DIR = "/data/recordings";
const MP3_BITRATE = "192k";

/** Echte Audio-Länge einer Aufnahme-Datei in Sekunden (ffprobe), null bei Fehler. */
function probeDuration(file) {
  return new Promise((resolve) => {
    execFile(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
      { timeout: 15000 },
      (err, stdout) => {
        const d = err ? NaN : parseFloat(stdout);
        resolve(isNaN(d) ? null : d);
      }
    );
  });
}

// laufende Aufnahmen: id -> { ff } (ffmpeg-Prozess)
const active = new Map();

/** Beim Container-Start abgebrochene ("verwaiste") Aufnahmen sauber abschließen
 *  und für Bestandsaufnahmen die echte Dateilänge nachmessen. */
export async function initRecordings() {
  const stale = db.prepare("SELECT id, file FROM recordings WHERE status = 'active'").all();
  for (const r of stale) {
    db.prepare("UPDATE recordings SET status = 'done', ended_at = datetime('now') WHERE id = ?").run(r.id);
    try { if (fs.existsSync(r.file)) fs.statSync(r.file); } catch { /* egal */ }
  }
  // Altbestand: duration-Spalte ist neu → für alle fertigen Aufnahmen nachmessen.
  const missing = db
    .prepare("SELECT id, file FROM recordings WHERE status = 'done' AND duration IS NULL")
    .all();
  for (const r of missing) {
    const d = await probeDuration(r.file);
    if (d != null) db.prepare("UPDATE recordings SET duration = ? WHERE id = ?").run(d, r.id);
  }
}

/** Zielverzeichnis für eine Nutzer-Aufnahme (User-Setting, absolut, sicherheitshalber normalisiert). */
export function recordDirFor(userId) {
  let dir = String(getUserSetting(userId, "record_dir") || DEFAULT_DIR).trim();
  if (!dir.startsWith("/")) dir = path.resolve(DEFAULT_DIR, dir);
  dir = path.normalize(dir);
  return dir;
}

/** Startet eine Aufnahme: holt Stream-URL, transcodiert per ffmpeg nach MP3. */
export async function startRecording(userId, uuid) {
  let row = db.prepare("SELECT name, url_resolved FROM stations_cache WHERE uuid = ?").get(uuid);
  let url = row?.url_resolved;
  if (!url) {
    const fresh = await refreshStation(uuid);
    url = fresh?.url_resolved;
    row = { name: row?.name || fresh?.name || uuid, url_resolved: url };
  }
  if (!url) throw Object.assign(new Error("Keine Stream-URL für diesen Sender."), { status: 422 });

  const dir = recordDirFor(userId);
  fs.mkdirSync(dir, { recursive: true });
  const id = Number(
    db.prepare("INSERT INTO recordings (user_id, uuid, name, file) VALUES (?, ?, ?, '')")
      .run(userId, uuid, row.name || uuid).lastInsertRowid
  );
  const file = path.join(dir, `aufnahme-${id}.mp3`);

  // ffmpeg liest die Stream-URL selbst (funktioniert auch bei HLS/m3u8 wie
  // z. B. BBC-Stationen) und legt daraus eine MP3-Datei an.
  const ff = spawn(
    "ffmpeg",
    [
      "-hide_banner", "-loglevel", "error",
      "-i", url,
      "-vn", "-map", "0:a:0",
      "-c:a", "libmp3lame", "-b:a", MP3_BITRATE,
      "-f", "mp3", file,
    ],
    { stdio: ["pipe", "ignore", "pipe"] }
  );
  let ffmpegErr = "";
  ff.stderr.on("data", (d) => { ffmpegErr += d.toString(); });

  db.prepare("UPDATE recordings SET file = ? WHERE id = ?").run(file, id);
  const closed = new Promise((resolve) => ff.once("close", resolve));
  active.set(id, { ff, closed });

  // Sofortige Fehler (toter Stream, kaputte m3u8) nach kurzer Frist erkennen,
  // damit der Aufruf nicht fälschlich "ok" zurückgibt.
  const exitedEarly = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 1500);
    ff.once("close", () => { clearTimeout(t); resolve(true); });
  });
  if (exitedEarly) {
    db.prepare("DELETE FROM recordings WHERE id = ?").run(id);
    try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch { /* egal */ }
    throw Object.assign(
      new Error("Stream ließ sich nicht öffnen: " + (ffmpegErr.trim().split("\n").pop() || "unbekannt")),
      { status: 502 }
    );
  }

  // Solange die Aufnahme läuft, die Dateigröße periodisch melden.
  const report = setInterval(() => {
    try {
      db.prepare("UPDATE recordings SET bytes = ? WHERE id = ? AND status = 'active'")
        .run(fs.statSync(file).size, id);
    } catch { /* egal */ }
  }, 5000);

  // Abschluss, sobald ffmpeg die Datei fertig geschrieben hat.
  ff.on("close", () => {
    clearInterval(report);
    active.delete(id);
    let size = 0;
    try { size = fs.statSync(file).size; } catch { /* keine Datei */ }
    if (size < 1024) {
      // praktisch nichts geschrieben (z. B. Decode-Fehler) → Zeile entfernen
      db.prepare("DELETE FROM recordings WHERE id = ?").run(id);
      try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch { /* egal */ }
      console.error(`Aufnahme ${id} fehlgeschlagen:`, ffmpegErr.trim() || "unbekannt");
      return;
    }
    db.prepare(
      "UPDATE recordings SET bytes = ?, ended_at = datetime('now'), status = 'done' WHERE id = ?"
    ).run(size, id);
    // Echte Audio-Länge aus der Datei messen (Weckzeit ≠ Wiedergabelänge).
    probeDuration(file).then((d) => {
      if (d != null) db.prepare("UPDATE recordings SET duration = ? WHERE id = ?").run(d, id);
    });
  });

  return { id, name: row.name, file };
}

/** Beendet eine Aufnahme: "q" an ffmpeg → sauberer Exit, Datei wird finalisiert.
 *  Wartet auf den ffmpeg-Exit (max. 4 s), damit der Client sofort "done" sieht. */
export async function stopRecording(userId, id) {
  const row = db.prepare("SELECT user_id, file FROM recordings WHERE id = ?").get(id);
  if (!row || row.user_id !== userId) return false;
  const a = active.get(id);
  if (a) {
    try { a.ff.stdin.write("q\n"); a.ff.stdin.end(); } catch { /* Prozess evtl. schon tot */ }
    await Promise.race([a.closed, new Promise((r) => setTimeout(r, 4000))]);
  } else {
    db.prepare("UPDATE recordings SET status = 'done', ended_at = datetime('now') WHERE id = ?").run(id);
    // z. B. nach Server-Neustart: Länge aus der Datei nachmessen.
    probeDuration(row.file).then((d) => {
      if (d != null) db.prepare("UPDATE recordings SET duration = ? WHERE id = ?").run(d, id);
    });
  }
  return true;
}

export function listRecordings(userId) {
  return db.prepare(
    `SELECT id, uuid, name, bytes, started_at, ended_at, status, duration
     FROM recordings WHERE user_id = ? ORDER BY started_at DESC LIMIT 200`
  ).all(userId);
}

export function getRecording(userId, id) {
  return db.prepare("SELECT * FROM recordings WHERE id = ? AND user_id = ?").get(id, userId);
}

/** Beendet alle laufenden Aufnahmen eines Nutzers (z. B. bei Kontolöschung). */
export function stopAllForUser(userId) {
  for (const [id, a] of [...active]) {
    const row = db.prepare("SELECT user_id FROM recordings WHERE id = ?").get(id);
    if (row?.user_id === userId) {
      try { a.ff.kill("SIGKILL"); } catch { /* Prozess evtl. schon tot */ }
      active.delete(id);
    }
  }
}

export async function deleteRecording(userId, id) {
  const row = getRecording(userId, id);
  if (!row) return false;
  if (row.status === "active") {
    const a = active.get(id);
    if (a) { try { a.ff.kill("SIGKILL"); } catch { /* egal */ } }
    else await stopRecording(userId, id);
  }
  try { if (fs.existsSync(row.file)) fs.unlinkSync(row.file); } catch { /* egal */ }
  db.prepare("DELETE FROM recordings WHERE id = ?").run(id);
  return true;
}