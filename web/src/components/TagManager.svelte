<script>
  // Tag-Manager: Listen auswählen (Top-Liste, Presets nach Musikrichtung,
  // eigene Listen), Presets/eigene Listen bearbeiten, eigene Listen anlegen.
  // Die ausgewählte Liste erscheint anschließend in der Sidebar.
  import Icons from "./Icons.svelte";
  import { t } from "../lib/i18n.svelte.js";
  import {
    TAG_PRESETS,
    tagLists,
    setActiveList,
    setListTags,
    createList,
    renameList,
    deleteList,
    resetListToPreset,
  } from "../lib/taglists.svelte.js";

  let { onClose } = $props();

  let newName = $state("");
  let newTag = $state("");

  const isTop = $derived(tagLists.active === "top");
  const activePreset = $derived(TAG_PRESETS.find((p) => p.id === tagLists.active) || null);
  const activeCustom = $derived(tagLists.custom.find((l) => l.id === tagLists.active) || null);

  const listTags = $derived(
    activePreset
      ? tagLists.overrides[activePreset.id] ?? activePreset.tags
      : activeCustom
        ? activeCustom.tags
        : []
  );

  // Vorschlags-Pool für das Eingabefeld: alle Preset- und eigenen Tags
  const pool = $derived(
    [
      ...new Set([
        ...TAG_PRESETS.flatMap((p) => p.tags),
        ...tagLists.custom.flatMap((l) => l.tags),
      ]),
    ].sort()
  );

  function addTag() {
    const v = newTag.trim();
    if (!v || listTags.includes(v)) return;
    setListTags(tagLists.active, [...listTags, v]);
    newTag = "";
  }

  function removeTag(tag) {
    setListTags(tagLists.active, listTags.filter((x) => x !== tag));
  }

  function create() {
    if (!newName.trim()) return;
    const id = createList(newName);
    setActiveList(id);
    newName = "";
  }
</script>

<div
  class="overlay"
  onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}
>
  <div class="panel" role="dialog" aria-label={t("tagManager.title")}>
    <div class="head">
      <h2><Icons name="tag" size={18} /> {t("tagManager.title")}</h2>
      <button class="close" onclick={onClose} title={t("settings.close")}>
        <Icons name="x" size={18} />
      </button>
    </div>

    <div class="body">
      <p class="hint">{t("tagManager.hint")}</p>

      <section>
        <h3>{t("tagManager.presets")}</h3>
        <div class="chips">
          <button
            class="list-chip"
            class:active={isTop}
            onclick={() => setActiveList("top")}
          >{t("nav.popularTags")}</button>
          {#each TAG_PRESETS as p (p.id)}
            <button
              class="list-chip"
              class:active={tagLists.active === p.id}
              onclick={() => setActiveList(p.id)}
            >{p.name}</button>
          {/each}
        </div>
      </section>

      <section>
        <h3>{t("tagManager.custom")}</h3>
        {#if !tagLists.custom.length}
          <p class="hint">{t("tagManager.noCustom")}</p>
        {/if}
        <div class="chips">
          {#each tagLists.custom as l (l.id)}
            <button
              class="list-chip"
              class:active={tagLists.active === l.id}
              onclick={() => setActiveList(l.id)}
            >{l.name}</button>
          {/each}
        </div>
        <div class="row">
          <input
            class="input"
            placeholder={t("tagManager.namePh")}
            bind:value={newName}
            onkeydown={(e) => { if (e.key === "Enter") create(); }}
          />
          <button class="btn" disabled={!newName.trim()} onclick={create}>
            {t("tagManager.create")}
          </button>
        </div>
      </section>

      <section>
        <h3>
          {activePreset ? activePreset.name : activeCustom ? activeCustom.name : t("nav.popularTags")}
        </h3>
        {#if isTop}
          <p class="hint">{t("tagManager.topHint")}</p>
        {:else}
          {#if activeCustom}
            <div class="row">
              <input
                class="input"
                value={activeCustom.name}
                aria-label={t("tagManager.namePh")}
                oninput={(e) => renameList(activeCustom.id, e.target.value)}
              />
              <button
                class="btn danger"
                title={t("tagManager.deleteList")}
                onclick={() => deleteList(activeCustom.id)}
              ><Icons name="trash" size={15} /></button>
            </div>
          {/if}

          <div class="chips">
            {#each listTags as tag (tag)}
              <button
                class="list-chip removable"
                title={t("tagManager.removeTag")}
                onclick={() => removeTag(tag)}
              >{tag} <span class="x">×</span></button>
            {/each}
          </div>
          {#if !listTags.length}
            <p class="hint">{t("tagManager.empty")}</p>
          {/if}

          <div class="row">
            <input
              class="input"
              list="tm-pool"
              placeholder={t("tagManager.addTagPh")}
              bind:value={newTag}
              onkeydown={(e) => { if (e.key === "Enter") addTag(); }}
            />
            <button class="btn" disabled={!newTag.trim()} onclick={addTag}>
              {t("tagManager.add")}
            </button>
            {#if activePreset && tagLists.overrides[activePreset.id]}
              <button
                class="btn ghost"
                onclick={() => resetListToPreset(activePreset.id)}
              >{t("tagManager.resetPreset")}</button>
            {/if}
          </div>
          <datalist id="tm-pool">
            {#each pool as p (p)}<option value={p} />{/each}
          </datalist>
        {/if}
      </section>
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
    max-width: 520px;
    max-height: 85vh;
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
  }
  .head h2 { margin: 0; font-size: 17px; display: flex; align-items: center; gap: 8px; }
  .head .close { color: var(--text-dim); display: flex; padding: 4px; border-radius: 8px; }
  .head .close:hover { color: var(--text); background: var(--bg-card); }
  .body { overflow-y: auto; padding: 18px 20px 24px; display: flex; flex-direction: column; gap: 20px; }

  section h3 {
    margin: 0 0 10px;
    font-size: 13.5px;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: var(--text-dim);
  }
  .hint { margin: 0; font-size: 13px; color: var(--text-faint); }

  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .list-chip {
    font-size: 12.5px;
    padding: 5px 12px;
    border-radius: 999px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    color: var(--text-dim);
    transition: all 0.12s;
  }
  .list-chip:hover { border-color: var(--accent); color: var(--accent); }
  .list-chip.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .list-chip .x { margin-left: 2px; opacity: 0.7; }
  .list-chip.removable:hover .x { opacity: 1; }

  .row { display: flex; gap: 8px; margin-top: 10px; align-items: center; }
  .row .input {
    flex: 1;
    min-width: 0;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 10px;
    color: var(--text);
    padding: 8px 12px;
    font-size: 13px;
  }
  .row .input:focus { outline: none; border-color: var(--accent); }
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
  }
  .btn:disabled { opacity: 0.45; }
  .btn:not(:disabled):hover { background: var(--accent); color: var(--on-accent); }
  .btn.danger { border-color: var(--border); background: var(--bg-card); color: var(--text-dim); }
  .btn.danger:hover { border-color: #e5534b; color: #e5534b; background: transparent; }
  .btn.ghost { background: transparent; border-color: var(--border); color: var(--text-dim); }
  .btn.ghost:hover { color: var(--text); background: var(--bg-card); }
</style>