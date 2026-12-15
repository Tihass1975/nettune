// Cover-Cache für Now-Playing (Interpret + Song): einmal von Deezer/iTunes
// laden und lokal servieren, damit die APIs geschont werden. Reihenfolge:
// lokaler Cache -> Negativ-Cache (kein Cover gefunden) -> Deezer -> iTunes.
// Finde auch kein Bild, wird ein ".miss"-Marker geschrieben (mit TTL), damit
// nicht für jeden Song erneut bei den APIs angefragt wird.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const COVER_DIR = path.join(process.env.DATA_DIR || "/data", "covers");
fs.mkdirSync(COVER_DIR, { recursive: true });

const MAX_COVERS = Number(process.env.MAX_COVERS || 800);
const FETCH_TIMEOUT_MS = Number(process.env.COVER_TIMEOUT_MS || 6000);
const NEG_TTL_MS = Number(process.env.COVER_NEG_MS || 24 * 60 * 60 * 1000);

const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp", "gif"];

/** Normalisiert "Artist | Title" zu einem stabilen Cache-Schlüssel. */
function cacheKey(artist, title) {
  const norm = (s) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
  return crypto.createHash("sha1").update(`${norm(artist)}|${norm(title)}`).digest("hex");
}

function findCached(key) {
  for (const ext of IMAGE_EXTS) {
    const p = path.join(COVER_DIR, `${key}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function freshMiss(key) {
  const p = path.join(COVER_DIR, `${key}.miss`);
  if (!fs.existsSync(p)) return false;
  try {
    return Date.now() - fs.statSync(p).mtimeMs < NEG_TTL_MS;
  } catch {
    return false;
  }
}

function markMiss(key) {
  try { fs.writeFileSync(path.join(COVER_DIR, `${key}.miss`), ""); } catch { /* ignore */ }
}

function enforceLimit() {
  const files = fs.readdirSync(COVER_DIR)
    .filter((f) => !f.endsWith(".miss"))
    .map((f) => {
      const full = path.join(COVER_DIR, f);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => a.mtime - b.mtime);
  let excess = files.length - MAX_COVERS;
  for (const f of files) {
    if (excess <= 0) break;
    try { fs.unlinkSync(f.full); excess--; } catch { /* ignore */ }
  }
  // auch alte Miss-Marker aufräumen
  for (const f of fs.readdirSync(COVER_DIR)) {
    if (!f.endsWith(".miss")) continue;
    const full = path.join(COVER_DIR, f);
    try {
      if (Date.now() - fs.statSync(full).mtimeMs > NEG_TTL_MS) fs.unlinkSync(full);
    } catch { /* ignore */ }
  }
}

/** Prüft, ob ein Antwort-Puffer wirklich ein Bild ist (nicht HTML/Fehlerseite). */
function looksLikeImage(buf, contentType) {
  const ct = (contentType || "").split(";")[0].trim().toLowerCase();
  if (ct.startsWith("image/")) return true;
  if (buf.length < 12) return false;
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === "PNG") return true;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  if (buf.subarray(0, 3).toString() === "GIF") return true;
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return true;
  return false;
}

function extFor(contentType) {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("png")) return "png";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("gif")) return "gif";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  return null;
}

async function fetchImage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "nettune-docker/0.1.0 (cover cache)" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get("content-type");
    if (buf.length > 0 && buf.length <= 3 * 1024 * 1024 && looksLikeImage(buf, ct)) {
      return { buf, contentType: ct.split(";")[0] };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchDeezer(query) {
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=5`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let json = null;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "nettune-docker/0.1.0 (cover cache)" },
        signal: controller.signal,
      });
      if (res.ok) json = await res.json();
    } finally {
      clearTimeout(timer);
    }
    for (const item of json?.data || []) {
      const cover = item?.album?.cover_xl || item?.album?.cover_big || null;
      if (cover) {
        const img = await fetchImage(cover);
        if (img) return img;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function searchItunes(query) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=5`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let json = null;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "nettune-docker/0.1.0 (cover cache)" },
        signal: controller.signal,
      });
      if (res.ok) json = await res.json();
    } finally {
      clearTimeout(timer);
    }
    for (const item of json?.results || []) {
      const art = item?.artworkUrl100;
      if (!art) continue;
      // 100x100-Thumbnail auf 500x500 hochskalieren
      const big = art.replace(/\/\d+x\d+bb/, "/500x500bb").replace(/100x100/, "500x500");
      const img = await fetchImage(big);
      if (img) return img;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Liefert { file, contentType } oder { body, contentType } für Interpret+Titel,
 * sonst null (kein Cover gefunden). Cache wird vor den API-Abfragen bedient.
 */
export async function getCover(artist, title) {
  const a = (artist || "").trim().slice(0, 200);
  const t = (title || "").trim().slice(0, 200);
  if (!a && !t) return null;
  const key = cacheKey(a, t);

  const hit = findCached(key);
  if (hit) return { file: hit, contentType: contentTypeFor(hit) };
  if (freshMiss(key)) return null;

  const query = a && t ? `${a} ${t}` : a || t;
  let img = await searchDeezer(query);
  if (!img) img = await searchItunes(query);

  if (img) {
    const ext = extFor(img.contentType) || "jpg";
    const file = path.join(COVER_DIR, `${key}.${ext}`);
    try {
      fs.writeFileSync(file, img.buf);
      enforceLimit();
      return { file, contentType: img.contentType };
    } catch {
      return { body: img.buf, contentType: img.contentType };
    }
  }
  markMiss(key);
  return null;
}

function contentTypeFor(file) {
  const ext = path.extname(file).toLowerCase();
  const map = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp",
  };
  return map[ext] || "application/octet-stream";
}

export function coverStats() {
  let count = 0, bytes = 0, misses = 0;
  for (const f of fs.readdirSync(COVER_DIR)) {
    if (f.endsWith(".miss")) { misses++; continue; }
    count++;
    try { bytes += fs.statSync(path.join(COVER_DIR, f)).size; } catch { /* ignore */ }
  }
  return { count, bytes, misses };
}