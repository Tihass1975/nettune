// Zentraler Audio-Player. Lautstärke wird serverseitig in der DB gespeichert
// (Einstellungen), damit der Zustand browser-unabhängig bleibt.
import { api } from "./api.js";

export const player = $state({
  station: null,     // { stationuuid, name, url_resolved, countrycode, ... }
  playing: false,
  loading: false,
  volume: 1,
  muted: false,
  error: null,
});

let audio = null;

function ensureAudio() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = "none";
  audio.addEventListener("playing", () => {
    player.playing = true;
    player.loading = false;
    player.error = null;
  });
  audio.addEventListener("pause", () => {
    if (!audio.ended) player.playing = false;
  });
  audio.addEventListener("waiting", () => { player.loading = true; });
  audio.addEventListener("error", () => {
    player.playing = false;
    player.loading = false;
    if (!audio.error) return;
    const st = player.station;
    // Ein Versuch über den Server-Proxy (ffmpeg-Transcode), falls der
    // direkte Stream für den Browser nicht abspielbar ist.
    if (st && !st.proxy && !String(st.stationuuid || "").startsWith("rec:")) {
      const proxied = { ...st, proxy: true, url_resolved: `/api/proxy/${st.stationuuid}` };
      player.station = proxied;
      audio.src = proxied.url_resolved;
      audio.play().catch(() => {
        player.station = st;
        player.error = "Stream nicht verfügbar – bitte anderen Sender versuchen.";
      });
      return;
    }
    player.error = "Stream nicht verfügbar – bitte anderen Sender versuchen.";
  });
  return audio;
}

export async function loadSettings() {
  try {
    const { settings } = await api.settings();
    const vol = Number(settings.volume);
    if (Number.isFinite(vol) && vol >= 0 && vol <= 1) player.volume = vol;
  } catch { /* Standard behalten */ }
}

export async function persistSettings() {
  try {
    await api.saveSettings({ volume: String(player.volume) });
  } catch { /* nicht kritisch */ }
}

export async function playStation(station) {
  const a = ensureAudio();
  player.error = null;

  // Gleicher Sender erneut → Play/Pause umschalten
  if (player.station?.stationuuid === station.stationuuid) {
    if (player.playing) { a.pause(); return; }
    a.play().catch(() => { player.error = "Wiedergabe fehlgeschlagen."; });
    return;
  }

  player.station = station;
  player.loading = true;
  player.playing = false;

  let url = station.url_resolved;
  // Fallback bei fehlender/altester URL: frische Adresse vom Server holen
  if (!url) {
    try {
      const r = await fetch(`/api/stations/${encodeURIComponent(station.stationuuid)}`);
      if (r.ok) {
        const data = await r.json();
        url = data.station?.url_resolved;
        player.station = { ...station, url_resolved: url };
      }
    } catch { /* url bleibt leer */ }
  }
  if (!url) {
    player.loading = false;
    player.error = "Keine Stream-URL für diesen Sender verfügbar.";
    return;
  }

  a.src = url;
  a.volume = player.volume;
  a.muted = player.muted;
  a.play().catch(() => {
    player.loading = false;
    player.error = "Stream konnte nicht gestartet werden.";
  });

  // Hörverlauf serverseitig protokollieren
  api.addHistory(station.stationuuid, station.name).catch(() => {});
}

export function toggleMute() {
  const a = ensureAudio();
  player.muted = !player.muted;
  a.muted = player.muted;
}

export function setVolume(v) {
  player.volume = Math.min(1, Math.max(0, v));
  const a = ensureAudio();
  a.volume = player.volume;
  if (player.volume > 0 && player.muted) toggleMute();
  persistSettings();
}

export function stop() {
  const a = ensureAudio();
  a.pause();
  a.removeAttribute("src");
  player.playing = false;
  player.station = null;
}

/** Das interne <audio>-Element (für Time-Shift: Seeken auf Puffer-Position). */
export function audioEl() {
  return ensureAudio();
}

/** Spielt eine beliebige URL (z. B. Time-Shift-Puffer); onEnded bei Stream-Ende. */
export function playStreamUrl(url, onEnded = null) {
  const a = ensureAudio();
  if (a._endedHandler) {
    a.removeEventListener("ended", a._endedHandler);
    a._endedHandler = null;
  }
  if (onEnded) {
    a._endedHandler = () => onEnded();
    a.addEventListener("ended", a._endedHandler);
  }
  a.src = url;
  a.play().catch(() => {
    player.loading = false;
    player.error = "Wiedergabe fehlgeschlagen.";
  });
}