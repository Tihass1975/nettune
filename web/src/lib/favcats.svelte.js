// Favoriten-Kategorien pro Nutzer: z. B. Musikrichtungen. Sender werden im
// Favoriten-Manager per Drag & Drop einer Kategorie zugewiesen und darin
// sortiert. Gespeichert als JSON im Setting "ui_fav_categories" (serverseitig
// in SQLite), wie Tag-Listen und Theme – ist also automatisch im Backup
// enthalten.
//
// Struktur:
//   categories: [{ id: string, name: string, items: [uuid, …] }]
import { api } from "./api.js";

export const favCats = $state({ categories: [] });

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api.saveSettings({ ui_fav_categories: JSON.stringify(favCats) }).catch(() => {});
  }, 250);
}

function parseFavCats(raw) {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data?.categories)) return [];
    return data.categories
      .filter((c) => c && typeof c.id === "string" && typeof c.name === "string")
      .map((c) => ({
        id: c.id,
        name: c.name,
        items: Array.isArray(c.items) ? c.items.filter((u) => typeof u === "string") : [],
      }));
  } catch {
    return [];
  }
}

export async function loadFavCats() {
  try {
    const { settings } = await api.settings();
    favCats.categories = parseFavCats(settings.ui_fav_categories);
  } catch {
    favCats.categories = [];
  }
}

/** Kategorien des vorherigen Nutzers verwerfen (Logout). */
export function resetFavCats() {
  favCats.categories = [];
}

export function createCat(name) {
  const id =
    "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  favCats.categories = [
    ...favCats.categories,
    { id, name: name.trim(), items: [] },
  ];
  scheduleSave();
  return id;
}

export function renameCat(id, name) {
  const c = favCats.categories.find((x) => x.id === id);
  if (!c) return;
  c.name = name;
  scheduleSave();
}

export function deleteCat(id) {
  favCats.categories = favCats.categories.filter((x) => x.id !== id);
  scheduleSave();
}

/** Sender an Kategorie an Position index (default: ans Ende) anhängen. */
export function addToCat(id, uuid, index = -1) {
  const c = favCats.categories.find((x) => x.id === id);
  if (!c || c.items.includes(uuid)) return;
  const items = [...c.items];
  if (index < 0 || index > items.length) items.push(uuid);
  else items.splice(index, 0, uuid);
  c.items = items;
  scheduleSave();
}

export function removeFromCat(id, uuid) {
  const c = favCats.categories.find((x) => x.id === id);
  if (!c) return;
  c.items = c.items.filter((u) => u !== uuid);
  scheduleSave();
}

/** Sender in (auch andere) Kategorie verschieben bzw. innerhalb neu sortieren. */
export function moveItem(fromId, toId, uuid, index = -1) {
  const from = favCats.categories.find((x) => x.id === fromId);
  const to = favCats.categories.find((x) => x.id === toId);
  if (!to) return;
  if (from && from.id !== to.id) {
    from.items = from.items.filter((u) => u !== uuid);
  }
  const items = to.items.filter((u) => u !== uuid);
  if (index < 0 || index > items.length) items.push(uuid);
  else items.splice(index, 0, uuid);
  to.items = items;
  scheduleSave();
}

/** Items einer Kategorie direkt neu sortieren (z. B. Drag & Drop auf der Favoriten-Seite). */
export function setCatOrder(id, items) {
  const c = favCats.categories.find((x) => x.id === id);
  if (!c) return;
  c.items = items;
  scheduleSave();
}

/** Sender aus allen Kategorien entfernen (z. B. wenn er nicht mehr Favorit ist). */
export function pruneFav(uuid) {
  let changed = false;
  for (const c of favCats.categories) {
    if (c.items.includes(uuid)) {
      c.items = c.items.filter((u) => u !== uuid);
      changed = true;
    }
  }
  if (changed) scheduleSave();
}

/** Einträge entfernen, die auf nicht mehr existierende Favoriten zeigen. */
export function pruneFavs(validUuids /* Set<string> */) {
  let changed = false;
  for (const c of favCats.categories) {
    const next = c.items.filter((u) => validUuids.has(u));
    if (next.length !== c.items.length) {
      c.items = next;
      changed = true;
    }
  }
  if (changed) scheduleSave();
}