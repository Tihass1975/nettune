// Now-Playing über ICY-Metadata (Icecast/Shoutcast).
// radio-browser.info liefert keine Song-Infos – aber viele Radiostreams senden
// Metadata direkt im HTTP-Stream ("Icy-MetaData: 1" + icy-metaint Rhythmus).
// Wir öffnen dafür eine kurze Sekunden-Verbindung, lesen bis zum ersten
// Metadata-Block und brechen sofort wieder ab (kein Audio-Proxy nötig).
import { getCacheMeta } from "./db.js";

const SNIFF_TIMEOUT_MS = Number(process.env.NP_TIMEOUT_MS || 9000);
const CACHE_TTL_MS = Number(process.env.NP_CACHE_MS || 15000);
const USER_AGENT = process.env.USER_AGENT || "nettune-docker/0.1.0";

const cache = new Map(); // uuid -> { at, data }

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/**
 * Dekodiert einen Metadata-Block robust: erst striktes UTF-8 (moderne Streams),
 * bei ungültigen Sequenzen Fallback auf Latin-1 (ältere Icecast-Streams).
 * So bleiben Umlaute in beiden Welten lesbar statt zu Hieroglyphen zu werden.
 */
function decodeMeta(buf) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return buf.toString("latin1");
  }
}

/** Parst einen ICY-Metadata-Block zu { artist, title }. */
function parseMeta(raw) {
  let text = raw.replace(/\0+$/, "").trim();
  const m = text.match(/StreamTitle='([\s\S]*?)'/);
  if (m) text = m[1].trim();
  if (!text) return null;
  const idx = text.indexOf(" - ");
  if (idx > 2) {
    return { artist: text.slice(0, idx).trim(), title: text.slice(idx + 3).trim() };
  }
  return { artist: null, title: text };
}

/** Liest bis zu einem Metadata-Block aus dem Stream und bricht dann ab. */
async function sniff(url) {
  const controller = new AbortController();
  const killer = setTimeout(() => controller.abort(), SNIFF_TIMEOUT_MS);
  let reader = null;
  try {
    const res = await fetch(url, {
      headers: {
        "Icy-MetaData": "1",
        "User-Agent": USER_AGENT,
        Accept: "*/*",
      },
      signal: controller.signal,
    });
    if (!res.ok || !res.body) return null;
    const metaInt = Number(res.headers.get("icy-metaint"));
    if (!Number.isFinite(metaInt) || metaInt <= 0) return null; // Stream sendet keine Metadata

    reader = res.body.getReader();
    let buf = Buffer.alloc(0);
    let phase = "audio"; // audio -> length -> meta
    let audioCount = 0;
    let metaLen = 0;
    const deadline = Date.now() + SNIFF_TIMEOUT_MS - 500;

    while (Date.now() < deadline) {
      const { done, value } = await reader.read();
      if (done) return null;
      buf = buf.length ? Buffer.concat([buf, Buffer.from(value)]) : Buffer.from(value);

      let result = null;
      for (;;) {
        if (phase === "audio") {
          const need = metaInt - audioCount;
          if (buf.length >= need) {
            audioCount = need;
            buf = buf.subarray(need);
            phase = "length";
          } else {
            audioCount += buf.length;
            buf = Buffer.alloc(0);
            break;
          }
        } else if (phase === "length") {
          if (buf.length < 1) break;
          metaLen = buf[0] * 16;
          buf = buf.subarray(1);
          if (metaLen === 0) { phase = "audio"; audioCount = 0; continue; }
          phase = "meta";
        } else {
          if (buf.length < metaLen) break;
          const raw = decodeMeta(buf.subarray(0, metaLen));
          buf = buf.subarray(metaLen);
          const parsed = parseMeta(raw);
          if (parsed && (parsed.title || parsed.artist)) { result = parsed; break; }
          // leerer Block → nächster Audio-Zyklus
          phase = "audio";
          audioCount = 0;
        }
      }
      if (result) return result;
    }
    return null;
  } catch {
    return null; // Timeout/Abbruch/Fehler → "keine Info" ist okay
  } finally {
    clearTimeout(killer);
    try { if (reader) await reader.cancel(); } catch { /* ignore */ }
    controller.abort();
  }
}

/**
 * Liefert { artist, title } oder null. Ergebnisse werden kurz gecacht,
 * damit die UI nicht jede Sekunde eine neue Stream-Verbindung öffnet.
 */
export async function getNowPlaying(uuid, url) {
  const hit = cache.get(uuid);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  const data = await sniff(url);
  cache.set(uuid, { at: Date.now(), data });
  if (cache.size > 200) {
    // kleine Obergrenze halten
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  return data;
}