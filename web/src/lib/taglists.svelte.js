// Tag-Listen pro Nutzer: dynamische Top-Liste, kuratierte Presets nach
// Musikrichtung und eigene Listen. Gespeichert als JSON im Setting
// "ui_tag_lists" (serverseitig in SQLite), wie theme/favorites.
//
// Struktur:
//   active:    "top" | Preset-ID | eigene Listen-ID  (was die Sidebar zeigt)
//   overrides: { presetId: [tags] }  – nutzerspezifisch bearbeitete Presets
//   custom:    [{ id, name, tags }]  – selbst angelegte Listen
import { api } from "./api.js";

// Preset-Listen (Musikrichtungen). Die Tags sind gegen die radio-browser-API
// verifiziert (Top-Tags nach Reichweite), damit Klicks echte Ergebnisse liefern.
// Namen sind sprachneutral und daher ohne i18n.
export const TAG_PRESETS = [
  { id: "rock",       name: "Rock",          tags: ["rock", "classic rock", "hard rock", "metal", "heavy metal", "alternative", "punk", "indie", "grunge", "soft rock", "blues rock", "progressive rock"] },
  { id: "pop",        name: "Pop",           tags: ["pop", "pop rock", "synthpop", "dance pop", "hits", "top 40"] },
  { id: "electronic", name: "Electronic",    tags: ["electronic", "dance", "house", "techno", "trance", "edm", "dubstep", "electronica", "chillout", "ambient", "drum and bass"] },
  { id: "jazz",       name: "Jazz & Blues",  tags: ["jazz", "blues", "smooth jazz", "swing", "soul", "funk"] },
  { id: "classical",  name: "Classical",     tags: ["classical", "opera", "instrumental", "orchestra", "symphony", "choral"] },
  { id: "news",       name: "News & Talk",   tags: ["news", "talk", "speech", "sports", "traffic"] },
  { id: "oldies",     name: "Oldies",        tags: ["oldies", "60s", "70s", "80s", "90s", "hits"] },
  { id: "latin",      name: "Latin & World", tags: ["latin", "salsa", "reggae", "afrobeat", "african"] },
  { id: "christian",  name: "Christian",     tags: ["christian", "gospel", "worship", "church"] },
];

export const tagLists = $state({
  active: "top",
  overrides: {},
  custom: [],
});

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api.saveSettings({ ui_tag_lists: JSON.stringify(tagLists) }).catch(() => {});
  }, 300);
}

export async function loadTagLists() {
  try {
    const { settings } = await api.settings();
    if (settings.ui_tag_lists) {
      const saved = JSON.parse(settings.ui_tag_lists);
      if (saved && typeof saved === "object") {
        if (typeof saved.active === "string") tagLists.active = saved.active;
        if (saved.overrides && typeof saved.overrides === "object") tagLists.overrides = saved.overrides;
        if (Array.isArray(saved.custom)) {
          tagLists.custom = saved.custom
            .filter((l) => l && typeof l.id === "string" && typeof l.name === "string")
            .map((l) => ({
              id: l.id,
              name: l.name,
              tags: Array.isArray(l.tags) ? l.tags.filter((t) => typeof t === "string") : [],
            }));
        }
      }
    }
  } catch { /* Defaults behalten */ }
}

/** Tags der aktiven Liste; null bedeutet: dynamische Top-Liste (API). */
export function activeListTags() {
  const id = tagLists.active;
  if (id === "top") return null;
  const preset = TAG_PRESETS.find((p) => p.id === id);
  if (preset) return tagLists.overrides[id] ?? preset.tags;
  const custom = tagLists.custom.find((l) => l.id === id);
  return custom ? custom.tags : null;
}

/** Anzeigename der aktiven Liste; null für die dynamische Top-Liste. */
export function activeListName() {
  const id = tagLists.active;
  if (id === "top") return null;
  const preset = TAG_PRESETS.find((p) => p.id === id);
  if (preset) return preset.name;
  return tagLists.custom.find((l) => l.id === id)?.name ?? null;
}

export function setActiveList(id) {
  tagLists.active = id;
  scheduleSave();
}

export function setListTags(id, tags) {
  if (TAG_PRESETS.some((p) => p.id === id)) {
    tagLists.overrides[id] = tags;
    scheduleSave();
    return;
  }
  const custom = tagLists.custom.find((l) => l.id === id);
  if (custom) {
    custom.tags = tags;
    scheduleSave();
  }
}

export function createList(name) {
  const id = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  tagLists.custom.push({ id, name: name.trim(), tags: [] });
  scheduleSave();
  return id;
}

export function renameList(id, name) {
  const custom = tagLists.custom.find((l) => l.id === id);
  if (custom && name.trim()) {
    custom.name = name.trim();
    scheduleSave();
  }
}

export function deleteList(id) {
  tagLists.custom = tagLists.custom.filter((l) => l.id !== id);
  if (tagLists.active === id) tagLists.active = "top";
  scheduleSave();
}

/** Bringt die Bearbeitung eines Presets wieder auf die Original-Tags zurück. */
export function resetListToPreset(id) {
  delete tagLists.overrides[id];
  scheduleSave();
}

/** Nur lokal zurücksetzen (Logout/Userwechsel) – ohne zu speichern. */
export function resetTagLists() {
  tagLists.active = "top";
  tagLists.overrides = {};
  tagLists.custom = [];
}