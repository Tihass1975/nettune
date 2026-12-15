// Picon-Cache: Senderlogos einmal laden und lokal servieren,
// damit Favoriten-Logos auch bei Ausfall von radio-browser.info / Hostern erhalten bleiben.
// Wenn kein gültiges Bild vorhanden ist (fehlend, kaputt oder HTML-Müll in der
// Community-Datenbank), wird ein generiertes Initialen-Logo angezeigt.
import fs from "node:fs";
import path from "node:path";
import { db } from "./db.js";

const PICON_DIR = path.join(process.env.DATA_DIR || "/data", "picons");
fs.mkdirSync(PICON_DIR, { recursive: true });

const MAX_PICONS = Number(process.env.MAX_PICONS || 5000);
const FETCH_TIMEOUT_MS = Number(process.env.PICON_TIMEOUT_MS || 6000);

const IMAGE_EXTS = ["png", "jpg", "jpeg", "webp", "gif", "svg"];

// ------------------------------------------------------------------ Fallback-Logo

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Erzeugt ein Initialen-Logo (Buchstabe + Farbbox) für einen Sender. */
export function fallbackLogo(name, uuid) {
  const letter = (() => {
    const m = (name || "").match(/[A-Za-z0-9ÄÖÜäöüß]/);
    return m ? m[0].toUpperCase() : "R";
  })();
  const hue = hashCode(uuid || name || "x") % 360;
  const hue2 = (hue + 40) % 360;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="hsl(${hue}, 55%, 44%)"/>
      <stop offset="1" stop-color="hsl(${hue2}, 60%, 26%)"/>
    </linearGradient>
  </defs>
  <rect width="96" height="96" rx="20" fill="url(#g)"/>
  <text x="48" y="62" font-family="Segoe UI, system-ui, sans-serif" font-size="42"
        font-weight="700" fill="rgba(255,255,255,0.93)" text-anchor="middle">${letter}</text>
</svg>`,
    "utf8"
  );
}

// ------------------------------------------------------------------ Bild-Validierung

/** Erkennt Bild-Formate an den Magic Bytes (unabhängig vom Content-Type). */
function magicIsImage(buf) {
  if (!buf || buf.length < 12) return false;
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === "PNG") return true; // PNG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
  if (buf.subarray(0, 3).toString() === "GIF") return true; // GIF
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return true;
  return false;
}

/** Prüft, ob ein Antwort-Puffer wirklich ein Bild ist (nicht HTML/Fehlerseite). */
function looksLikeImage(buf, contentType) {
  const ct = (contentType || "").split(";")[0].trim().toLowerCase();
  if (ct.startsWith("image/")) {
    // SVG darf mit "<" starten; alles andere braucht Bild-Magic-Bytes
    if (ct === "image/svg+xml") {
      const head = buf.subarray(0, 200).toString("utf8").trimStart();
      return head.startsWith("<");
    }
    return true;
  }
  return magicIsImage(buf);
}

const MAX_PICON_BYTES = 3 * 1024 * 1024;

/**
 * Liest den Antwort-Body mit Größenlimit. Wichtig: bei klarem Nicht-Bild-Content-Type
 * (z. B. audio/mpeg bei Live-Streams) wird der Stream sofort abgebrochen statt
 * "vollständig" gelesen – sonst hängt die Anfrage ewig (unendlicher Audio-Stream).
 */
async function readImageBody(res, ct) {
  const isImageCt = ct.startsWith("image/");
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    const first = await reader.read();
    if (first.done) return Buffer.alloc(0);
    const b = Buffer.from(first.value);
    // Nicht-Bild-Content-Typen nur übernehmen, wenn die Magic Bytes trotzdem
    // ein Bild erkennen lassen (Mislabeled-Content-Type).
    if (!isImageCt && !magicIsImage(b)) {
      try { await reader.cancel(); } catch { /* ignore */ }
      return null;
    }
    chunks.push(b);
    total = b.length;
    while (total < MAX_PICON_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.length;
    }
  } catch {
    try { await reader.cancel(); } catch { /* ignore */ }
    return null;
  }
  if (total > MAX_PICON_BYTES) return null;
  return Buffer.concat(chunks);
}

// ------------------------------------------------------------------ Cache-Dateien

function localPath(uuid, ext) {
  return path.join(PICON_DIR, `${uuid}.${ext}`);
}

function findExisting(uuid) {
  for (const ext of IMAGE_EXTS) {
    const p = path.join(PICON_DIR, `${uuid}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  const stale = path.join(PICON_DIR, `${uuid}.img`);
  if (fs.existsSync(stale)) {
    try { fs.unlinkSync(stale); } catch { /* ignore */ }
  }
  return null;
}

function enforceLimit() {
  const files = fs.readdirSync(PICON_DIR)
    .map((f) => {
      const full = path.join(PICON_DIR, f);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => a.mtime - b.mtime);
  let excess = files.length - MAX_PICONS;
  if (excess <= 0) return;
  const favoriteUuids = new Set(db.prepare("SELECT uuid FROM favorites").all().map((r) => r.uuid));
  for (const f of files) {
    if (excess <= 0) break;
    const uuid = path.basename(f.full, path.extname(f.full));
    if (favoriteUuids.has(uuid)) continue;
    try { fs.unlinkSync(f.full); excess--; } catch { /* ignore */ }
  }
}

function extFor(contentType, url) {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("png")) return "png";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("gif")) return "gif";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  if (ct.includes("svg")) return "svg";
  return null;
}

/**
 * Liefert { file, contentType } oder { body, contentType } für einen Sender.
 * Reihenfolge: lokaler Cache -> gültiges Bild von URL laden -> Initialen-Logo.
 */
export async function getPicon(stationUuid, faviconUrl, name) {
  const existing = findExisting(stationUuid);
  if (existing) {
    return { file: existing, contentType: contentTypeFor(existing) };
  }
  if (faviconUrl && /^https?:\/\//i.test(faviconUrl)) {
    let timer = null;
    try {
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      const res = await fetch(faviconUrl, {
        headers: { "User-Agent": "nettune-docker/0.1.0 (picon cache)" },
        signal: controller.signal,
      });
      if (res.ok && res.body) {
        const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const buf = await readImageBody(res, ct);
        if (buf && buf.length > 0 && looksLikeImage(buf, ct)) {
          const ext = extFor(ct, faviconUrl);
          if (ext) {
            const file = localPath(stationUuid, ext);
            fs.writeFileSync(file, buf);
            enforceLimit();
            return { file, contentType: ct };
          }
        }
        // Ungültiges Bild (HTML, Redirect-Seite, Audio-Stream, …) wird NICHT gecacht
      }
    } catch { /* auf Fallback fallen */ }
    finally {
      clearTimeout(timer);
    }
  }
  return { body: fallbackLogo(name, stationUuid), contentType: "image/svg+xml" };
}

function contentTypeFor(file) {
  const ext = path.extname(file).toLowerCase();
  const map = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  };
  return map[ext] || "application/octet-stream";
}

export function piconStats() {
  const files = fs.readdirSync(PICON_DIR);
  let bytes = 0;
  for (const f of files) {
    try { bytes += fs.statSync(path.join(PICON_DIR, f)).size; } catch { /* ignore */ }
  }
  return { count: files.length, bytes };
}