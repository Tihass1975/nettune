<script>
  // Favoriten-Manager: Kategorien anlegen (z. B. Musikrichtungen), Sender per
  // Drag & Drop zuweisen, umhersortieren und wieder entfernen. Links stehen
  // alle Favoriten, rechts die Kategorien mit ihren Sendern.
  import Icons from "./Icons.svelte";
  import { t } from "../lib/i18n.svelte.js";
  import { api } from "../lib/api.js";
  import {
    favCats,
    createCat,
    renameCat,
    deleteCat,
    addToCat,
    removeFromCat,
    moveItem,
  } from "../lib/favcats.svelte.js";

  let { onClose } = $props();

  let favs = $state([]);           // alle Favoriten des Nutzers
  let search = $state("");
  let newCatName = $state("");
  let renamingId = $state(null);
  let renameValue = $state("");

  // Drag & Drop-Zustand
  let dragUuid = $state(null);     // gezogener Sender
  let dragFrom = $state(null);     // Kategorien-ID oder "all"
  let dropHint = $state(null);     // { catId, index } Einfüge-Marker

  api.favorites().then((r) => { favs = r.favorites || []; }).catch(() => {});

  const searchLc = $derived(search.trim().toLowerCase());
  const filteredFavs = $derived(
    searchLc
      ? favs.filter((f) => (f.name || "").toLowerCase().includes(searchLc))
      : favs
  );

  function favByUuid(uuid) {
    return favs.find((f) => f.uuid === uuid);
  }

  // ------------------------------------------------------------ Kategorien
  function create() {
    const v = newCatName.trim();
    if (!v) return;
    createCat(v);
    newCatName = "";
  }

  function startRename(c) {
    renamingId = c.id;
    renameValue = c.name;
  }
  function commitRename() {
    if (renamingId) {
      const v = renameValue.trim();
      if (v) renameCat(renamingId, v);
    }
    renamingId = null;
  }

  function del(c) {
    if (confirm(t("favManager.deleteConfirm", { name: c.name }))) {
      deleteCat(c.id);
    }
  }

  // ------------------------------------------------------------ Drag & Drop
  function onDragStart(e, uuid, from) {
    dragUuid = uuid;
    dragFrom = from;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", uuid);
  }
  function onDragEnd() {
    dragUuid = null;
    dragFrom = null;
    dropHint = null;
  }

  /** Einfüge-Position ermitteln: über der Zeile, deren obere Hälfte die
   *  Maus überstreift; sonst ans Ende. */
  function calcIndex(e, rows) {
    let index = rows.length;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { index = i; break; }
    }
    return index;
  }

  function dragOverCat(e, c) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const index = calcIndex(e, [...e.currentTarget.querySelectorAll("[data-row]")]);
    if (!dropHint || dropHint.catId !== c.id || dropHint.index !== index) {
      dropHint = { catId: c.id, index };
    }
  }
  function dragLeaveCat(e, c) {
    if (!e.currentTarget.contains(e.relatedTarget) && dropHint?.catId === c.id) {
      dropHint = null;
    }
  }
  function dropOnCat(e, c) {
    e.preventDefault();
    const uuid = dragUuid || e.dataTransfer.getData("text/plain");
    if (uuid) {
      let index = dropHint?.catId === c.id ? dropHint.index : c.items.length;
      if (dragFrom === c.id) {
        // Innerhalb derselben Kategorie: Index nach Entfernen anpassen
        const cur = c.items.indexOf(uuid);
        if (cur > -1 && cur < index) index -= 1;
        moveItem(c.id, c.id, uuid, index);
      } else if (dragFrom && dragFrom !== "all") {
        moveItem(dragFrom, c.id, uuid, index);
      } else {
        addToCat(c.id, uuid, index);
      }
    }
    dropHint = null;
    dragUuid = null;
    dragFrom = null;
  }

  /** Touch-/Fallback-Weg: Sender per Dropdown einer Kategorie zufügen. */
  function addViaSelect(uuid, e) {
    const catId = e.target.value;
    if (catId) addToCat(catId, uuid);
    e.target.value = "";
  }
</script>

<div
  class="overlay"
  onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}
>
  <div class="panel" role="dialog" aria-label={t("favManager.title")}>
    <div class="head">
      <h2><Icons name="star" size={18} /> {t("favManager.title")}</h2>
      <button class="close" onclick={onClose} title={t("settings.close")}>
        <Icons name="x" size={18} />
      </button>
    </div>

    <div class="body">
      <p class="hint">{t("favManager.hint")}</p>

      <div class="cols">
        <!-- Alle Favoriten -->
        <section class="col">
          <h3>{t("favManager.all")} · {filteredFavs.length}</h3>
          <input
            class="input search"
            type="text"
            placeholder={t("favManager.searchPh")}
            bind:value={search}
          />
          <div class="list">
            {#each filteredFavs as f (f.uuid)}
              <div
                class="fav-row"
                draggable="true"
                title={f.name}
                ondragstart={(e) => onDragStart(e, f.uuid, "all")}
                ondragend={onDragEnd}
              >
                {#if f.favicon}<img class="fav-img" src={f.favicon} alt="" />{/if}
                <span class="fav-name">{f.name}</span>
                <select
                  class="add-select"
                  title={t("favManager.addPh")}
                  onchange={(e) => addViaSelect(f.uuid, e)}
                >
                  <option value="">＋</option>
                  {#each favCats.categories as c (c.id)}
                    <option value={c.id}>{c.name}</option>
                  {/each}
                </select>
              </div>
            {:else}
              <p class="hint">{t("favManager.noFavs")}</p>
            {/each}
          </div>
        </section>

        <!-- Kategorien -->
        <section class="col cats-col">
          <div class="row">
            <input
              class="input"
              type="text"
              placeholder={t("favManager.addCatPh")}
              bind:value={newCatName}
              onkeydown={(e) => { if (e.key === "Enter") create(); }}
            />
            <button class="btn" disabled={!newCatName.trim()} onclick={create}>
              {t("favManager.addCat")}
            </button>
          </div>

          {#if !favCats.categories.length}
            <p class="hint">{t("favManager.noCats")}</p>
          {/if}

          {#each favCats.categories as c (c.id)}
            <div
              class="cat"
              class:droptarget={dropHint?.catId === c.id}
              ondragover={(e) => dragOverCat(e, c)}
              ondragleave={(e) => dragLeaveCat(e, c)}
              ondrop={(e) => dropOnCat(e, c)}
            >
              <div class="cat-head">
                {#if renamingId === c.id}
                  <input
                    class="input rename"
                    type="text"
                    bind:value={renameValue}
                    onkeydown={(e) => {
                      if (e.key === "Enter") commitRename();
                      if (e.key === "Escape") renamingId = null;
                    }}
                    onblur={commitRename}
                  />
                {:else}
                  <button
                    class="cat-name"
                    onclick={() => startRename(c)}
                    title={t("favManager.rename")}
                  >{c.name}</button>
                {/if}
                <span class="cat-count">{c.items.length}</span>
                <button
                  class="cat-del"
                  title={t("favManager.deleteCat")}
                  onclick={() => del(c)}
                ><Icons name="trash" size={14} /></button>
              </div>

              <div class="cat-items">
                {#if !c.items.length}
                  <div class="cat-empty">{t("favManager.emptyCat")}</div>
                {/if}
                {#each c.items as uuid, i (uuid)}
                  {@const f = favByUuid(uuid)}
                  {#if f}
                    {#if dropHint?.catId === c.id && dropHint.index === i}
                      <div class="drop-line"></div>
                    {/if}
                    <div
                      class="item"
                      data-row
                      draggable="true"
                      title={f.name}
                      ondragstart={(e) => onDragStart(e, uuid, c.id)}
                      ondragend={onDragEnd}
                    >
                      {#if f.favicon}<img class="fav-img" src={f.favicon} alt="" />{/if}
                      <span class="fav-name">{f.name}</span>
                      <button
                        class="item-x"
                        title={t("favManager.remove")}
                        onclick={() => removeFromCat(c.id, uuid)}
                      >×</button>
                    </div>
                  {/if}
                {/each}
                {#if dropHint?.catId === c.id && dropHint.index >= c.items.length}
                  <div class="drop-line"></div>
                {/if}
              </div>
            </div>
          {/each}
        </section>
      </div>
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(3px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 60;
    padding: 20px;
  }
  .panel {
    width: 100%;
    max-width: 820px;
    height: min(640px, 88vh);
    background: var(--bg-soft);
    border: 1px solid var(--border);
    border-radius: 18px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px;
    border-bottom: 1px solid var(--border);
    flex: none;
  }
  .head h2 { margin: 0; font-size: 17px; display: flex; align-items: center; gap: 8px; }
  .head .close { color: var(--text-dim); display: flex; padding: 4px; border-radius: 8px; }
  .head .close:hover { color: var(--text); background: var(--bg-card); }
  .body {
    flex: 1;
    min-height: 0;
    padding: 16px 20px 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .hint { margin: 0; font-size: 13px; color: var(--text-faint); flex: none; }

  .cols {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(240px, 300px) 1fr;
    gap: 16px;
  }
  .col {
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .col h3 {
    margin: 0;
    font-size: 12.5px;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: var(--text-dim);
    flex: none;
  }
  .col.cats-col { overflow-y: auto; }

  .input {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 10px;
    color: var(--text);
    padding: 8px 12px;
    font-size: 13px;
    width: 100%;
    flex: none;
  }
  .input:focus { outline: none; border-color: var(--accent); }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-right: 2px;
  }

  .fav-row, .item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 8px;
    cursor: grab;
    transition: background 0.1s;
  }
  .fav-row:hover, .item:hover { background: var(--bg-card); }
  .fav-row:active, .item:active { cursor: grabbing; }
  .fav-img {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    object-fit: cover;
    background: var(--bg-card);
    flex: none;
  }
  .fav-name {
    flex: 1;
    min-width: 0;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .add-select {
    flex: none;
    max-width: 90px;
    font-size: 11px;
    padding: 3px 4px;
    border-radius: 6px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    color: var(--text-dim);
  }

  .row { display: flex; gap: 8px; align-items: center; flex: none; }
  .row .input { flex: 1; }
  .btn {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--accent-soft);
    border: 1px solid var(--accent);
    color: var(--accent);
    border-radius: 10px;
    padding: 8px 14px;
    font-size: 13px;
    font-weight: 600;
    transition: all 0.12s;
    flex: none;
  }
  .btn:disabled { opacity: 0.45; }
  .btn:not(:disabled):hover { background: var(--accent); color: var(--on-accent); }

  .cat {
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 8px 10px 10px;
    background: var(--bg-card);
    flex: none;
    transition: border-color 0.12s;
  }
  .cat.droptarget { border-color: var(--accent); }
  .cat-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 2px 6px;
  }
  .cat-name {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cat-name:hover { color: var(--accent); }
  .rename { flex: 1; min-width: 0; padding: 4px 8px; font-size: 13px; }
  .cat-count {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-faint);
    background: var(--bg-soft);
    border-radius: 999px;
    padding: 1px 8px;
    flex: none;
  }
  .cat-del {
    color: var(--text-faint);
    display: flex;
    padding: 4px;
    border-radius: 8px;
    flex: none;
  }
  .cat-del:hover { color: #e5534b; background: rgb(229 83 75 / 0.12); }

  .cat-items { display: flex; flex-direction: column; gap: 2px; min-height: 34px; }
  .cat-empty {
    font-size: 12px;
    color: var(--text-faint);
    border: 1px dashed var(--border);
    border-radius: 8px;
    padding: 8px 10px;
    text-align: center;
  }
  .drop-line {
    height: 2px;
    border-radius: 2px;
    background: var(--accent);
    margin: 1px 4px;
  }
  .item-x {
    flex: none;
    color: var(--text-faint);
    font-size: 14px;
    line-height: 1;
    padding: 2px 6px;
    border-radius: 6px;
  }
  .item-x:hover { color: #e5534b; background: rgb(229 83 75 / 0.12); }

  @media (max-width: 700px) {
    .cols { grid-template-columns: 1fr; overflow-y: auto; }
    .col { min-height: 220px; }
    .list { max-height: 260px; }
  }
</style>