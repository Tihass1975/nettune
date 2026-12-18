// Theme-/Stil-Einstellungen pro Nutzer.
// Gespeichert als JSON im Setting "ui_theme" (serverseitig in SQLite),
// angewendet über CSS-Variablen auf :root.
import { api } from "./api.js";

export const ACCENT_PRESETS = [
  { name: "Bernstein", accent: "#f5a623" },
  { name: "Blau",      accent: "#4f8ef7" },
  { name: "Grün",      accent: "#4cc38a" },
  { name: "Türkis",    accent: "#2dd4bf" },
  { name: "Violett",   accent: "#a06bf3" },
  { name: "Indigo",    accent: "#6366f1" },
  { name: "Rot",       accent: "#e5534b" },
  { name: "Rosa",      accent: "#f472b6" },
  { name: "Orange",    accent: "#fb7a3c" },
  { name: "Cyan",      accent: "#22d3ee" },
  { name: "Limette",   accent: "#a3e635" },
  { name: "Rosé",      accent: "#fb7185" },
];

export const BG_PRESETS = [
  { name: "Nacht",      bg: "#0e1116", sidebar: "#151a22" },
  { name: "Mitternacht", bg: "#0a0f1e", sidebar: "#111a30" },
  { name: "Kohle",      bg: "#121212", sidebar: "#1c1c1c" },
  { name: "Schiefer",   bg: "#141a22", sidebar: "#1b2430" },
  { name: "Wald",       bg: "#0d1512", sidebar: "#14211a" },
  { name: "Aubergine",  bg: "#140e1a", sidebar: "#201529" },
  { name: "Petrol",     bg: "#0a1418", sidebar: "#122129" },
  { name: "Sand",       bg: "#17130c", sidebar: "#221c12" },
  { name: "Granate",    bg: "#180d10", sidebar: "#251418" },
  { name: "Oliv",       bg: "#111408", sidebar: "#1a200e" },
  { name: "Stahl",      bg: "#0e151b", sidebar: "#16222b" },
  { name: "Amethyst",   bg: "#150f22", sidebar: "#1f1633" },
];

// Presets für die Chip-Flächen (Titel, Zähler, Labels auf den Kacheln).
// Bewusst 12 Stück wie die Akzentfarben; jede Hue klar unterscheidbar.
export const CHIP_PRESETS = [
  { name: "Nacht",     color: "#232a36" },
  { name: "Kohle",     color: "#3a3a40" },
  { name: "Kaffee",    color: "#4a3322" },
  { name: "Bernstein", color: "#5c4a1a" },
  { name: "Moos",      color: "#3a5222" },
  { name: "Wald",      color: "#1f5237" },
  { name: "Petrol",    color: "#1f525c" },
  { name: "Blau",      color: "#2a4a7a" },
  { name: "Indigo",    color: "#3a3178" },
  { name: "Violett",   color: "#4a2a72" },
  { name: "Pflaume",   color: "#5c2050" },
  { name: "Granate",   color: "#5c2020" },
];

export const theme = $state({
  bgColor: "#0e1116",     // Grundfarbe (Hintergrund der App)
  sidebarColor: "#151a22", // Farbe der Sidebar
  topbarColor: "#0e1116",  // Farbe der Topbar (leicht transparent darüber)
  playerColor: "#151a22",  // Farbe der Player-Leiste
  accent: "#f5a623",     // Akzentfarbe
  chipBg: "",            // Farbe der Chip-Flächen ("" = Standard)
  glass: true,           // Glas-Effekte an/aus
  glassBlur: 14,         // Unschärfe in px (0–30)
  glassTint: "#0e1116",  // Farbe der Glas-Fläche
  glassOpacity: 0.55,    // Deckkraft der Glas-Fläche (0–1)
  bgActive: false,       // Hintergrundbild aktiv
  bgDim: 0.55,           // Abdunkelung des Hintergrunds (0–1)
  bgBlur: 0,             // Unschärfe des Hintergrundbilds (px)
});

// Versions-Token des Hintergrundbilds (Server liefert es per HEAD-Check und
// beim Upload). Wird als ?v=… an die Bild-URL gehängt: der Browser darf das
// Bild dann dauerhaft cachen und lädt es nur neu, wenn sich das Bild ändert.
export const bg = $state({ version: 0 });

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api.saveSettings({ ui_theme: JSON.stringify(theme) }).catch(() => {});
  }, 300);
}

// Lokaler Spiegel des zuletzt genutzten Schemas – damit der Login-Screen
// (vor dem Login) im gewählten Farbschema ercheint.
const LS_KEY = "nettune-theme";
function persistTheme() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(theme)); } catch { /* egal */ }
}

function hexToRgba(hex, alpha) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || "");
  if (!m) return `rgba(14, 17, 22, ${alpha})`;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
}

export function applyTheme() {
  applyThemeQuiet();
  persistTheme();
  scheduleSave();
}

export async function loadTheme() {
  try {
    const { settings } = await api.settings();
    if (settings.ui_theme) {
      const saved = JSON.parse(settings.ui_theme);
      for (const key of Object.keys(theme)) {
        if (key in saved && typeof saved[key] === typeof theme[key]) theme[key] = saved[key];
      }
    }
    persistTheme(); // Gerät merkt sich das Schema des gerade aktiven Nutzers
    // Hintergrundbild-Status + Versions-Token vom Server abgleichen
    const res = await fetch("/api/settings/background", { method: "HEAD" });
    if (res.ok) {
      bg.version = Number(res.headers.get("etag")?.replace(/"/g, "")) || 0;
      if (!theme.bgActive && settings.bg_active === "1") theme.bgActive = true;
      // versionierte URL => Browser-Cache greift, Bild wird nicht bei jedem Laden neu geladen
      if (theme.bgActive) setBgImageUrl(`/api/settings/background?v=${bg.version}`);
    } else {
      theme.bgActive = false;
      bg.version = 0;
    }
  } catch { /* Standardbehalte */ }
  applyThemeQuiet();
}

// Wie applyTheme, ohne Speicher-Timeout (beim Laden)
export function applyThemeQuiet() {
  const root = document.documentElement;
  root.style.setProperty("--bg", theme.bgColor);
  root.style.setProperty("--sidebar-bg", theme.sidebarColor);
  // Weiche Flächen (Dialogfenster, Chips, Hover-Zustände) folgen dem Schema
  // wie die Sidebar – so passen Fenster zu jedem gewählten Farbschema.
  root.style.setProperty("--bg-soft", theme.sidebarColor);
  root.style.setProperty("--topbar-color", theme.topbarColor);
  // Player-Leiste: immer derselbe Style wie die Topbar (eigene Farbe mit
  // 88 % Deckkraft + Unschärfe), unabhängig vom Glas-Effekt.
  root.style.setProperty(
    "--player-bg",
    `color-mix(in srgb, ${theme.playerColor} 88%, transparent)`
  );
  root.style.setProperty("--accent", theme.accent);
  root.style.setProperty("--accent-soft", hexToRgba(theme.accent, 0.14));
  // Chip-Flächen (Titel/Zähler/Labels): eigene Farbe, sonst Standard
  if (theme.chipBg) root.style.setProperty("--chip-bg", theme.chipBg);
  else root.style.removeProperty("--chip-bg");
  root.style.setProperty("--glass-blur", theme.glass ? `${theme.glassBlur}px` : "0px");
  root.style.setProperty(
    "--glass-tint",
    theme.glass ? hexToRgba(theme.glassTint, theme.glassOpacity) : "transparent"
  );
  root.style.setProperty("--bg-dim", String(theme.bgActive ? theme.bgDim : 0));
  root.style.setProperty("--bg-blur", theme.bgActive ? `${theme.bgBlur}px` : "0px");
  root.style.setProperty("--bg-image", theme.bgActive ? "var(--bg-image-url, none)" : "none");
  // Kontrastfarbe für Akzent-Flächen (heller Akzent → dunkle Schrift)
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(theme.accent || "");
  let lum = 0.5;
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255);
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  root.style.setProperty("--on-accent", lum > 0.55 ? "#1a1206" : "#ffffff");
  document.body.classList.toggle("bg-set", theme.bgActive);
  document.body.classList.toggle("glass-on", theme.glass);
}

export function setBgImageUrl(url) {
  if (url) document.documentElement.style.setProperty("--bg-image-url", `url("${url}")`);
  else document.documentElement.style.removeProperty("--bg-image-url");
}

/** Wendet das auf diesem Gerät zuletzt gespeicherte Schema an – z. B. damit
 *  der Login-Screen in den gewählten Farben ercheint. Ohne Spiegel: Defaults. */
export function applyStoredTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || "null");
    if (saved) {
      for (const key of Object.keys(theme)) {
        if (key in saved && typeof saved[key] === typeof theme[key]) theme[key] = saved[key];
      }
    }
  } catch { /* Defaults behalten */ }
  // Hintergrundbild ist nutzerspezifisch und erst nach Login verfügbar
  theme.bgActive = false;
  setBgImageUrl(null);
  applyThemeQuiet();
}

/** Zurück auf Standard – OHNE zu speichern (beim Logout/Userwechsel). */
export function resetTheme() {
  Object.assign(theme, {
    bgColor: "#0e1116",
    sidebarColor: "#151a22",
    topbarColor: "#0e1116",
    playerColor: "#151a22",
    accent: "#f5a623",
    chipBg: "",
    glass: true,
    glassBlur: 14,
    glassTint: "#0e1116",
    glassOpacity: 0.55,
    bgActive: false,
    bgDim: 0.55,
    bgBlur: 0,
  });
  setBgImageUrl(null);
  applyThemeQuiet();
}