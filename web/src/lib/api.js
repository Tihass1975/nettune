// Dünner Client für die eigene Backend-API.
// Wichtig: hier wird bewusst NICHTS Wichtiges im Browser gespeichert –
// alles liegt serverseitig in SQLite. Die Session läuft über ein
// HttpOnly-Cookie, das der Browser automatisch mitschickt.

async function json(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.json())?.error || ""; } catch { /* ignore */ }
    // Session abgelaufen/abgemeldet → App zeigt Login
    if (res.status === 401 && !url.startsWith("/api/auth/")) {
      window.dispatchEvent(new CustomEvent("auth:required"));
    }
    throw new Error(detail || `HTTP ${res.status}`);
  }
  return res.json();
}

function qs(params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") u.set(k, v);
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

export const api = {
  status: () => json("/api/status"),

  me: () => json("/api/auth/me"),
  register: (username, password) =>
    json("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  login: (username, password) =>
    json("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  logout: () => json("/api/auth/logout", { method: "POST" }),

  adminUsers: () => json("/api/admin/users"),
  adminDeleteUser: (id) => json(`/api/admin/users/${id}`, { method: "DELETE" }),

  search: (params) => json("/api/search" + qs(params)),
  countries: () => json("/api/countries"),
  tags: (limit = 60) => json("/api/tags" + qs({ limit })),

  favorites: () => json("/api/favorites"),
  addFavorite: (station) =>
    json("/api/favorites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ station }),
    }),
  removeFavorite: (uuid) =>
    json(`/api/favorites/${encodeURIComponent(uuid)}`, { method: "DELETE" }),
  saveFavoriteOrder: (uuids) =>
    json("/api/favorites/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uuids }),
    }),
  importFavorites: (payload) =>
    json("/api/favorites/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  history: (limit = 30) => json("/api/history" + qs({ limit })),
  addHistory: (stationuuid, name) =>
    json("/api/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stationuuid, name }),
    }),
  clearHistory: () => json("/api/history", { method: "DELETE" }),

  npHistory: (limit = 60) => json("/api/np-history" + qs({ limit })),
  addNpHistory: (entry) =>
    json("/api/np-history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    }),
  clearNpHistory: () => json("/api/np-history", { method: "DELETE" }),

  settings: () => json("/api/settings"),
  saveSettings: (obj) =>
    json("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(obj),
    }),

  /** Hintergrundbild als Rohdatei hochladen (kein JSON-Body). */
  uploadBackground: (file) =>
    fetch("/api/settings/background", {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    }).then(async (res) => {
      if (!res.ok) {
        let detail = "";
        try { detail = (await res.json())?.error || ""; } catch { /* ignore */ }
        if (res.status === 401) window.dispatchEvent(new CustomEvent("auth:required"));
        throw new Error(detail || `HTTP ${res.status}`);
      }
      return res.json();
    }),
  removeBackground: () => json("/api/settings/background", { method: "DELETE" }),

  /** Aufnahmen (Server-Festplatte). */
  recordings: () => json("/api/recordings"),
  startRecording: (uuid) =>
    json("/api/recordings/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uuid }),
    }),
  stopRecording: (id) => json(`/api/recordings/${id}/stop`, { method: "POST" }),
  deleteRecording: (id) =>
    json(`/api/recordings/${id}`, { method: "DELETE" }),
  downloadUrl: (id) => `/api/recordings/${id}/download`,
};

/**
 * Ländercode → lokale Flaggen-SVG (web/public/flags).
 * Emoji-Flaggen funktionieren nicht auf allen Systemen (Windows/Chrome zeigt
 * statt Grafik nur "DE" o. ä.), deshalb echte SVG-Dateien ausliefern.
 * Unbekannt/ungültig → leerer String.
 */
export function flagUrl(code) {
  if (!code || code.length !== 2) return "";
  const c = String(code).toLowerCase();
  if (c < "aa" || c > "zz") return "";
  return `/flags/${c}.svg`;
}