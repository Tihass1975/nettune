<script>
  import Icons from "./Icons.svelte";
  import { flagUrl } from "../lib/api.js";
  import { t, fmtNum } from "../lib/i18n.svelte.js";

  // Zweite Sidebar (rechts): Länder- und Tag-Filter.
  // Gleiche Breite wie die linke Sidebar (--sidebar-w), damit das Hauptfenster
  // auf schmalen Notebooks (14 Zoll) aufgeräumter bleibt.
  let {
    selCountry = null,
    selTag = null,
    countries,
    tags,
    tagListName = null,
    onCountry,
    onTag,
    onOpenTagManager,
  } = $props();

  const activeCountry = $derived(selCountry ? selCountry.code : null);
  const activeTag = $derived(selTag);
</script>

<aside class="rside">
  <div class="side-lists">
    {#if countries.length}
      <div class="nav-section">
        <div class="nav-title">{t("nav.countries")}</div>
        <div class="list-scroll">
          {#each countries as c (c.iso_3166_1 || c.name)}
            <button
              class="nav-item"
              class:active={activeCountry === c.iso_3166_1}
              onclick={() => onCountry(c)}
            >
              <span style="width:22px;text-align:center">
                {#if flagUrl(c.iso_3166_1)}
                  <img class="flag" src={flagUrl(c.iso_3166_1)} alt="" loading="lazy" onerror={(e) => (e.currentTarget.style.display = "none")} />
                {/if}
              </span>
              {c.name}
              <span class="count">{fmtNum(c.stationcount)}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    {#if tags.length || tagListName}
      <div class="nav-section">
        <div class="nav-title tag-title">
          <span class="tag-title-text">{tagListName || t("nav.popularTags")}</span>
          <button
            class="pencil"
            onclick={onOpenTagManager}
            title={t("tagManager.manage")}
          ><Icons name="pencil" size={14} /></button>
        </div>
        <div class="list-scroll">
          <div class="tag-cloud">
            {#each tags as tagName (tagName)}
              <button
                class="tag-chip"
                class:active={activeTag === tagName}
                onclick={() => onTag(tagName)}
              >{tagName}</button>
            {/each}
          </div>
        </div>
      </div>
    {/if}
  </div>
</aside>