// Time-Shift: ringförmiger Puffer der letzten Minuten im Browser (IndexedDB),
// damit live Gehörtes zurückgespult werden kann – ohne Server-Festplatte.
// Es wird ein zweiter Fetch auf denselben Stream gemacht und der Inhalt
// zeitgestempelt gespeichert; alte Chunks fallen aus dem Fenster.
import { api } from "./api.js";
import { player, playStreamUrl, audioEl } from "./player.svelte.js";

export const ts = $state({
  enabled: true,
  minutes: 30,        // Puffergröße in Minuten
  buffering: false,   // zweiter Stream läuft
  stationUuid: null,  // für den gerade gepufferten Sender
  start: 0,           // Zeitstempel ältester Chunk
  end: 0,             // Zeitstempel neuester Chunk
  count: 0,           // Anzahl Chunks
  shiftMode: false,   // Wiedergabe läuft aus dem Puffer (nicht live)
  mime: "audio/mpeg",
});

let chunks = [];        // { ts, data: Uint8Array, idb?: true }
let abort = null;
let dbPromise = null;
let blobUrl = null;
let swept = false;      // globalen Alt-Cleanup pro Session schon gelaufen?

export async function loadTimeshift() {
  try {
    const { settings } = await api.settings();
    const e = settings.timeshift_enabled;
    if (e !== undefined) ts.enabled = !(e === "0" || e === "false" || e === false);
    const m = Number(settings.timeshift_minutes);
    if (Number.isFinite(m) && m >= 5) ts.minutes = Math.min(240, Math.round(m));
  } catch { /* Standard behalten */ }
}

// ---------------------------------------------------------------- IndexedDB

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    // v2: zusammengesetzter Index ["station","ts"], damit Restore und Löschung
    // nur noch Chunks ab dem Zeit-Cutoff anfassen. Das alte Schema (v1) hatte
    // nur einen Einzel-Index auf "station" und musste beim Restore JEDE je
    // gespeicherte Zeile nachladen – bei großen Altbeständen (täglich genutzte
    // Instanz!) frass das den Speicher und ließ den Renderer abstürzen.
    const rq = indexedDB.open("webradio-timeshift", 2);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      const store = db.objectStoreNames.contains("chunks")
        ? rq.transaction.objectStore("chunks")
        : db.createObjectStore("chunks", { keyPath: "id", autoIncrement: true });
      if (store.indexNames.contains("station")) store.deleteIndex("station");
      if (!store.indexNames.contains("station-ts")) store.createIndex("station-ts", ["station", "ts"]);
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
    // Ein altes Tab mit offener v1-Verbindung kann das Upgrade blockieren:
    // dann nicht endlos hängen, sondern ohne Puffer weiterlaufen.
    rq.onblocked = () => reject(new Error("timeshift-db-blocked"));
  });
  return dbPromise;
}

/** Chunks eines Senders NUR ab cutoff laden (Index liefert sie schon sortiert). */
function idbFresh(db, station, cutoff) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("chunks", "readonly");
    const idx = tx.objectStore("chunks").index("station-ts");
    const rq = idx.getAll(IDBKeyRange.bound([station, cutoff], [station, Number.MAX_SAFE_INTEGER]));
    rq.onsuccess = () => resolve(rq.result || []);
    rq.onerror = () => reject(rq.error);
  });
}

function idbPut(db, rows) {
  return new Promise((resolve, reject) => {
    if (!rows.length) return resolve();
    const tx = db.transaction("chunks", "readwrite");
    const store = tx.objectStore("chunks");
    for (const r of rows) {
      const rq = store.put({ station: r.station, ts: r.ts, data: r.data });
      rq.onsuccess = () => { r.idb = true; };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDeleteOld(db, station, cutoff) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("chunks", "readwrite");
      const idx = tx.objectStore("chunks").index("station-ts");
      // Nur die alten Schlüssel abfragen – die Zeilen selbst bleiben im Speicher raus.
      const rq = idx.getAllKeys(IDBKeyRange.bound([station, 0], [station, cutoff], false, true));
      rq.onsuccess = () => {
        const store = tx.objectStore("chunks");
        for (const id of rq.result || []) store.delete(id);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch { resolve(); }
  });
}

/** Einmalig pro Session: Chunks ALLER Sender aus dem Fenster räumen.
 *  Der per-Flush-Cleanup deckt nur den gerade laufenden Sender ab; Chunks
 *  verlassener Sender wären sonst für immer drin (unbegrenztes Wachstum).
 *  Läuft über einen Schlüssel-Cursor, lädt also keine Audio-Daten in den RAM. */
function sweepOldChunks(db, cutoff) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("chunks", "readwrite");
      const idx = tx.objectStore("chunks").index("station-ts");
      const dead = [];
      const rq = idx.openKeyCursor();
      rq.onsuccess = () => {
        const c = rq.result;
        if (!c) {
          const store = tx.objectStore("chunks");
          for (const id of dead) store.delete(id);
          return;
        }
        if (c.key[1] < cutoff) dead.push(c.primaryKey);
        c.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch { resolve(); }
  });
}

/** Puffer eines Senders aus dem Browser-Cache wiederherstellen (überlebt Reloads). */
async function restoreFromIdb(station) {
  chunks = [];
  updateMeta();
  try {
    const db = await openDb();
    const cutoff = Date.now() - ts.minutes * 60000;
    chunks = await idbFresh(db, station, cutoff);
    updateMeta();
  } catch { /* kein IndexedDB – Puffer bleibt leer */ }
}

function updateMeta() {
  ts.start = chunks.length ? chunks[0].ts : 0;
  ts.end = chunks.length ? chunks[chunks.length - 1].ts : 0;
  ts.count = chunks.length;
}

// ---------------------------------------------------------------- Puffern

export function stopBuffer() {
  if (abort) { abort.abort(); abort = null; }
  ts.buffering = false;
}

export async function startBuffer(station) {
  if (!ts.enabled || !station?.url_resolved) return;
  if (String(station.stationuuid || "").startsWith("rec:")) return; // Aufnahmen nicht puffern
  stopBuffer();
  ts.stationUuid = station.stationuuid;
  ts.mime = "audio/mpeg";
  await restoreFromIdb(station.stationuuid);

  // Einmal pro Session den gesamten Alt-Bestand (alle Sender) aus dem Fenster
  // räumen – im Hintergrund, damit der Senderstart nicht wartet.
  if (!swept) {
    swept = true;
    openDb()
      .then((db) => sweepOldChunks(db, Date.now() - ts.minutes * 60000))
      .catch(() => {});
  }

  ts.buffering = true;
  abort = new AbortController();
  const myAbort = abort;
  let lastFlush = Date.now();
  try {
    const res = await fetch(station.url_resolved, {
      signal: myAbort.signal,
      headers: { "Icy-MetaData": "0" },
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get("content-type");
    if (ct) ts.mime = ct.split(";")[0];

    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const now = Date.now();
      chunks.push({ ts: now, data: value });
      const cutoff = now - ts.minutes * 60000;
      while (chunks.length && chunks[0].ts < cutoff) chunks.shift();
      updateMeta();

      if (now - lastFlush > 5000) {
        lastFlush = now;
        try {
          const db = await openDb();
          await idbPut(db, chunks.filter((c) => !c.idb).map((c) => ({ station: ts.stationUuid, ts: c.ts, data: c.data })));
          await idbDeleteOld(db, ts.stationUuid, cutoff);
        } catch { /* Cache optional */ }
      }
    }
  } catch { /* Abbruch oder Stream-Ende */ }
  if (abort === myAbort) ts.buffering = false;
}

/** Puffern beenden und bei Senderwechsel den neuen Sender vorbereiten. */
export function handleStationChange(station) {
  if (ts.shiftMode) resumeLive();
  if (!station) { stopBuffer(); ts.stationUuid = null; return; }
  if (String(station.stationuuid || "").startsWith("rec:")) {
    stopBuffer(); ts.stationUuid = null; // Aufnahme-Wiedergabe: kein Live-Puffer
    return;
  }
  if (ts.stationUuid !== station.stationuuid) startBuffer(station);
}

// ---------------------------------------------------------------- Zurückspulen

export function enterShift(secondsBack) {
  if (!chunks.length || !player.station) return;
  const targetTs = Math.max(chunks[0].ts, ts.end - secondsBack * 1000);
  // Chunk finden, der targetTs enthält (letzter mit ts <= target)
  let idx = 0;
  for (let i = 0; i < chunks.length; i++) if (chunks[i].ts <= targetTs) idx = i;
  const from = chunks[idx];
  const parts = chunks.slice(idx).map((c) => c.data);
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  blobUrl = URL.createObjectURL(new Blob(parts, { type: ts.mime }));
  ts.shiftMode = true;
  playStreamUrl(blobUrl, resumeLive);
  const a = audioEl();
  a.addEventListener("loadedmetadata", () => {
    try { a.currentTime = Math.max(0, (targetTs - from.ts) / 1000); } catch { /* egal */ }
  }, { once: true });
}

export function resumeLive() {
  if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
  ts.shiftMode = false;
  const url = player.station?.url_resolved;
  if (url) playStreamUrl(url);
}

/** Verfügbares Time-Shift-Fenster in Sekunden. */
export function tsWindow() {
  return Math.max(0, Math.round((ts.end - ts.start) / 1000));
}