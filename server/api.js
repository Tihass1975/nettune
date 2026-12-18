// Client für die radio-browser.info API inkl. einfachem Cache-Layer.
import { upsertStation, getCacheMeta, setCacheMeta } from "./db.js";

// radio-browser betreibt mehrere Knoten; "all.api…" ist nur der
// Round-Robin-Einstieg. Fällt ein Knoten aus (502/503/Timeout), probieren wir
// die übrigen durch, statt sofort in den Cache-Modus zu gehen.
const DEFAULT_NODES = [
  "https://all.api.radio-browser.info",
  "https://de1.api.radio-browser.info",
  "https://de2.api.radio-browser.info",
  "https://fi1.api.radio-browser.info",
];
// RADIO_BROWSER_API bestimmt nur den bevorzugten Knoten; die übrigen Standard-
// Mirrors bleiben immer als Fallback aktiv (auch wenn die Env gesetzt ist).
const ENV_NODE = process.env.RADIO_BROWSER_API?.replace(/\/+$/, "") || null;
const BASES = ENV_NODE
  ? [ENV_NODE, ...DEFAULT_NODES.filter((n) => n !== ENV_NODE)]
  : DEFAULT_NODES;
const USER_AGENT = process.env.USER_AGENT || "nettune-docker/0.1.0 (self-hosted LAN radio player)";
const TIMEOUT_MS = Number(process.env.API_TIMEOUT_MS || 8000);
// Gesamtbudget über alle Knoten: bei Komplett-Ausfall soll eine Suche nicht
// 4×8 s hängen, sondern nach spätestens ~15 s auf den Cache zurückfallen.
const FAIL_BUDGET_MS = 15000;
const CATALOG_TTL_MS = 12 * 60 * 60 * 1000; // Länder/Tags 12 h cachen

let nodeIdx = 0;       // zuletzt erfolgreich beantworteter Knoten (wird bevorzugt)
let lastWarnAt = 0;    // Drosselung der Fehler-Logs
let wasOffline = false; // für die "wieder erreichbar"-Meldung

/** Fehler-Logs drosseln: bei anhaltendem Ausfall sonst Log-Flut. */
export function warnThrottled(msg) {
  const now = Date.now();
  if (now - lastWarnAt >= 5 * 60 * 1000) {
    console.warn(msg);
    lastWarnAt = now;
  }
}

async function apiFetchOnBase(base, pathname, params, timeoutMs) {
  const url = new URL(base + pathname);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`radio-browser API: HTTP ${res.status} für ${pathname}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Holt einen Pfad von der API; probiert bei Fehler die übrigen Knoten durch. */
async function apiFetch(pathname, params = {}) {
  const deadline = Date.now() + FAIL_BUDGET_MS;
  let lastErr;
  for (let i = 0; i < BASES.length; i++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const idx = (nodeIdx + i) % BASES.length;
    try {
      const data = await apiFetchOnBase(BASES[idx], pathname, params, Math.min(TIMEOUT_MS, remaining));
      nodeIdx = idx; // erfolgreichen Knoten beim nächsten Mal bevorzugen
      return data;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("radio-browser API: keine Knoten konfiguriert");
}

/** Sucht Sender über die Live-API und speichert Treffer im lokalen Cache. */
export async function searchStations(params = {}) {
  const query = {
    hidebroken: true,
    order: params.order || "clickcount",
    reverse: params.reverse === true || params.reverse === "true",
    offset: params.offset || 0,
    limit: Math.min(Number(params.limit) || 50, 500),
  };
  if (params.q) query.name = params.q;
  if (params.countrycode) query.countrycode = params.countrycode;
  if (params.tag) query.tag = params.tag;
  if (params.language) query.language = params.language;
  if (params.codec) query.codec = params.codec;
  if (params.minbitrate) query.bitrateMin = params.minbitrate;

  const list = await apiFetch("/json/stations/search", query);
  const tx = list.filter((s) => s && s.stationuuid);
  for (const s of tx) upsertStation(s);
  return tx;
}

/** Ländert-Liste (12 h gecacht, bei API-Ausfall wird der Cache ausgeliefert). */
export async function getCountries() {
  const cachedAt = Number(getCacheMeta("countries_at") || 0);
  const cached = getCacheMeta("countries");
  if (cached && Date.now() - cachedAt < CATALOG_TTL_MS) {
    try { return JSON.parse(cached); } catch { /* neu laden */ }
  }
  try {
    const list = await apiFetch("/json/countries");
    setCacheMeta("countries", JSON.stringify(list));
    setCacheMeta("countries_at", String(Date.now()));
    return list;
  } catch (err) {
    if (cached) return JSON.parse(cached); // Fallback bei API-Ausfall
    throw err;
  }
}

/** Top-Tags (12 h gecacht). Die API liefert die volle Liste; wir sortieren lokal. */
export async function getTags(limit = 100) {
  const cachedAt = Number(getCacheMeta("tags_at") || 0);
  const cached = getCacheMeta("tags");
  if (cached && Date.now() - cachedAt < CATALOG_TTL_MS) {
    try { return JSON.parse(cached); } catch { /* neu laden */ }
  }
  try {
    const list = await apiFetch("/json/tags");
    const top = list
      .filter((t) => t && t.name)
      .sort((a, b) => (b.stationcount || 0) - (a.stationcount || 0))
      .slice(0, Math.min(limit, 500));
    setCacheMeta("tags", JSON.stringify(top));
    setCacheMeta("tags_at", String(Date.now()));
    return top;
  } catch (err) {
    if (cached) return JSON.parse(cached);
    throw err;
  }
}

/** Eine Seite der vollständigen Senderliste (für den Voll-Sync). */
export async function fetchStationsPage(offset, limit = 1000, order = "name") {
  return apiFetch("/json/stations/search", {
    hidebroken: true,
    order,
    offset,
    limit,
  });
}

/** Holt einen einzelnen Sender (frische Stream-URL) und cached ihn. */
export async function refreshStation(uuid) {
  const list = await apiFetch(`/json/stations/byuuid/${encodeURIComponent(uuid)}`);
  const station = Array.isArray(list) ? list[0] : list;
  if (station && station.stationuuid) upsertStation(station);
  return station || null;
}

export async function ping() {
  try {
    await apiFetch("/json/stats");
    if (wasOffline) console.log("[nettune] radio-browser wieder erreichbar");
    wasOffline = false;
    return true;
  } catch (err) {
    // Fehler protokollieren (gedrosselt): der eigentliche Grund (429/Timeout/
    // 502/503) steht dann im docker-Log und lässt sich einordnen statt zu raten.
    wasOffline = true;
    warnThrottled(`[nettune] radio-browser-Ping fehlgeschlagen (alle Knoten): ${err.message || err}`);
    return false;
  }
}