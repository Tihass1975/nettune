// Client für die radio-browser.info API inkl. einfachem Cache-Layer.
import { upsertStation, getCacheMeta, setCacheMeta } from "./db.js";

const BASE = (process.env.RADIO_BROWSER_API || "https://all.api.radio-browser.info").replace(/\/+$/, "");
const USER_AGENT = process.env.USER_AGENT || "nettune-docker/0.1.0 (self-hosted LAN radio player)";
const TIMEOUT_MS = Number(process.env.API_TIMEOUT_MS || 8000);
const CATALOG_TTL_MS = 12 * 60 * 60 * 1000; // Länder/Tags 12 h cachen

async function apiFetch(pathname, params = {}) {
  const url = new URL(BASE + pathname);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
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
    return true;
  } catch (err) {
    // Fehler protokollieren: der eigentliche Grund (429/Timeout/DNS) steht
    // dann im docker-Log und lässt sich einordnen statt zu raten.
    console.warn(`[nettune] radio-browser-Ping fehlgeschlagen: ${err.message || err}`);
    return false;
  }
}