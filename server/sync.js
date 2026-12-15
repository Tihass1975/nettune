// Vollständiger Hintergrund-Sync der Senderdatenbank.
// radio-browser.info hat ~68.000 Sender; die API liefert 1000 pro Seite.
// Ein kompletter Durchlauf dauert mit höflichen Pausen ~2-4 Minuten und
// füllt stations_cache so, dass die App auch offline fast alles findet.
import { db, upsertStation, getCacheMeta, setCacheMeta } from "./db.js";
import { fetchStationsPage } from "./api.js";

const PAGE_SIZE = 1000;
const PAGE_DELAY_MS = Number(process.env.SYNC_DELAY_MS || 350);
const INTERVAL_MS = Number(process.env.FULL_SYNC_HOURS ?? 168) * 3600_000; // Standard: 7 Tage
const CHECK_INTERVAL_MS = 6 * 3600_000;

let running = false;
let progress = { offset: 0, total: null };

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

export function syncStatus() {
  return {
    running,
    enabled: INTERVAL_MS > 0,
    lastRun: getCacheMeta("full_sync_at"),
    cachedStations: db.prepare("SELECT COUNT(*) AS n FROM stations_cache").get().n,
    progress: running ? { ...progress } : null,
  };
}

async function runFullSync() {
  running = true;
  progress = { offset: 0, total: null };
  console.log("[sync] Vollständiger Sender-Sync startet …");
  try {
    let offset = 0;
    for (;;) {
      const page = await fetchStationsPage(offset, PAGE_SIZE, "name");
      if (!Array.isArray(page) || page.length === 0) break;
      const tx = db.transaction((rows) => {
        for (const s of rows) upsertStation(s);
      });
      tx(page);
      offset += page.length;
      progress = { offset, total: progress.total };
      if (page.length < PAGE_SIZE) break;
      await sleep(PAGE_DELAY_MS);
    }
    setCacheMeta("full_sync_at", String(Date.now()));
    console.log(`[sync] Fertig: ${offset} Sender im Cache`);
  } catch (err) {
    console.error("[sync] Fehlgeschlagen:", err.message || err);
  } finally {
    running = false;
  }
}

/** Startet den Sync nur, wenn er fällig ist (Cache leer oder zu alt). */
export async function maybeFullSync() {
  if (running || INTERVAL_MS <= 0) return;
  const last = Number(getCacheMeta("full_sync_at") || 0);
  const count = db.prepare("SELECT COUNT(*) AS n FROM stations_cache").get().n;
  if (count > 0 && Date.now() - last < INTERVAL_MS) return;
  await runFullSync();
}

/** Einmalig beim Serverstart + periodische Prüfung. */
export function startSyncScheduler() {
  setTimeout(() => { maybeFullSync().catch(() => {}); }, 5000);
  setInterval(() => { maybeFullSync().catch(() => {}); }, CHECK_INTERVAL_MS);
}