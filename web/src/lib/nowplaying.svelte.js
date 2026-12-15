// Gemeinsamer Now-Playing-Zustand (ICY-Metadata): PlayerBar und Sidebar
// lesen hieraus, das Polling läuft zentral – so wird der Stream-Metadata-
// Endpunkt nie doppelt abgefragt.
import { api } from "./api.js";

export const np = $state({
  current: null, // { artist, title } | null
  uuid: null,    // Sender, zu dem die Infos gehören
  stationName: "",
});

let timer = null;
let lastRecorded = ""; // Dedupe: zuletzt gemerkter Titel-Schlüssel

async function poll(uuid) {
  try {
    const r = await fetch(`/api/nowplaying/${encodeURIComponent(uuid)}`);
    if (!r.ok) return;
    const d = await r.json();
    // nur übernehmen, wenn immer noch derselbe Sender gemeint ist
    if (np.uuid === uuid && d.title) {
      np.current = { artist: d.artist || null, title: d.title };
      // Ohren-Gedichte: neuen Titel merken (einmalig pro Titelwechsel)
      const key = `${uuid}|${d.artist || ""}|${d.title}`;
      if (key !== lastRecorded) {
        lastRecorded = key;
        api.addNpHistory({
          stationUuid: uuid,
          stationName: np.stationName,
          artist: d.artist || "",
          title: d.title,
        }).catch(() => {});
      }
    }
  } catch {
    /* kein Metadata-Support – wird einfach nichts angezeigt */
  }
}

/**
 * Polling für den Sender starten/beenden. active = Sender ausgewählt und
 * Wiedergabe aktiv (keine Aufnahme-Wiedergabe).
 */
export function syncNowPlaying(stationUuid, active, stationName = "") {
  const uuid = active && stationUuid && !String(stationUuid).startsWith("rec:") ? stationUuid : null;
  if (uuid === np.uuid && (uuid === null || timer)) {
    if (uuid === null) np.current = null;
    if (stationName) np.stationName = stationName;
    return;
  }
  if (timer) { clearInterval(timer); timer = null; }
  np.uuid = uuid;
  np.current = null;
  np.stationName = stationName || "";
  if (!uuid) return;
  poll(uuid);
  timer = setInterval(() => poll(uuid), 20000);
}