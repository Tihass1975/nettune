// Sleep-Timer: stoppt die Wiedergabe nach einer eingestellten Zeit.
// Die Dauer liegt serverseitig (User-Setting "sleep_minutes"),
// der laufende Timer ist bewusst flüchtig (Session).
import { api } from "./api.js";
import { stop } from "./player.svelte.js";

export const sleep = $state({
  minutes: 30,      // eingestellte Dauer
  active: false,    // läuft ein Timer?
  endsAt: 0,        // Zeitstempel des Ablaufs
  remaining: 0,     // Restsekunden (für die Anzeige)
  message: null,    // Hinweis nach Ablauf
});

let tick = null;

export async function loadSleep() {
  try {
    const { settings } = await api.settings();
    const m = Number(settings.sleep_minutes);
    if (Number.isFinite(m) && m > 0) sleep.minutes = Math.min(240, Math.round(m));
  } catch { /* Standard behalten */ }
}

export function startSleep(minutes) {
  if (minutes) sleep.minutes = Math.min(240, Math.max(1, Math.round(minutes)));
  cancelTick();
  sleep.message = null;
  sleep.active = true;
  sleep.endsAt = Date.now() + sleep.minutes * 60000;
  update();
  tick = setInterval(update, 500);
  api.saveSettings({ sleep_minutes: String(sleep.minutes) }).catch(() => {});
}

function update() {
  sleep.remaining = Math.max(0, Math.round((sleep.endsAt - Date.now()) / 1000));
  if (sleep.remaining <= 0) expire();
}

function expire() {
  cancelTick();
  sleep.active = false;
  sleep.message = "Sleep-Timer abgelaufen – Wiedergabe gestoppt.";
  stop();
}

export function cancelSleep() {
  cancelTick();
  sleep.active = false;
  sleep.message = null;
}

function cancelTick() {
  if (tick) { clearInterval(tick); tick = null; }
}

/** "12:34" aus sleep.remaining */
export function sleepLabel() {
  const m = Math.floor(sleep.remaining / 60);
  const s = sleep.remaining % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}