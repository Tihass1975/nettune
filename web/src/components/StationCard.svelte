<script>
  import Icons from "./Icons.svelte";
  import { flagUrl } from "../lib/api.js";
  import { player, playStation } from "../lib/player.svelte.js";
  import { t } from "../lib/i18n.svelte.js";

  let {
    station,
    isFavorite,
    onToggleFavorite,
    sortable = false,
    dragging = false,
    dragOver = false,
    onDragStart,
    onDragOver,
    onDrop,
    onDragEnd,
  } = $props();

  // Klick während eines Ziehens nicht als "Abspielen" werten
  let suppressClick = false;

  const isPlaying = $derived(
    player.station?.stationuuid === station.stationuuid && player.playing
  );

  function piconUrl() {
    const fav = encodeURIComponent(station.favicon || "");
    const name = encodeURIComponent(station.name || "");
    return `/picon/${encodeURIComponent(station.stationuuid)}?fav=${fav}&name=${name}`;
  }
</script>

<div
  class="station-card"
  class:playing={isPlaying}
  class:sortable
  class:dragging
  class:dragover={dragOver}
  draggable={sortable}
  onclick={() => { if (!suppressClick) playStation(station); suppressClick = false; }}
  ondragstart={(e) => {
    if (!sortable) return;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", station.stationuuid);
    onDragStart?.();
  }}
  ondragover={(e) => { if (sortable) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; onDragOver?.(); } }}
  ondrop={(e) => { if (sortable) { e.preventDefault(); onDrop?.(); suppressClick = true; } }}
  ondragend={() => { onDragEnd?.(); }}
  role="button"
  tabindex="0"
  onkeydown={(e) => { if (e.key === "Enter") playStation(station); }}
>
  <button
    class="fav-btn"
    class:on={isFavorite}
    title={isFavorite ? t("card.removeFav") : t("card.addFav")}
    onclick={(e) => { e.stopPropagation(); onToggleFavorite(station); }}
  >
    <Icons name="star" size={18} />
  </button>

  <div class="station-top">
    <img class="picon" src={piconUrl()} alt="" loading="lazy" />
    <div style="min-width:0">
      <div class="station-name">{station.name}</div>
      {#if station.countrycode || station.country}
        <div class="station-meta">
          {#if flagUrl(station.countrycode)}
            <img
              class="flag"
              src={flagUrl(station.countrycode)}
              alt=""
              loading="lazy"
              onerror={(e) => (e.currentTarget.style.display = "none")}
            />
          {/if}
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
            {station.country || station.countrycode || ""}
          </span>
        </div>
      {/if}
    </div>
  </div>

  <div class="badges">
    {#if station.codecs}
      <span class="badge">{station.codecs}</span>
    {/if}
    {#if station.bitrate}
      <span class="badge">{station.bitrate} kbps</span>
    {/if}
    {#if Array.isArray(station.tags) && station.tags.length}
      {#each station.tags.slice(0, 2) as t}
        <span class="badge">{t}</span>
      {/each}
    {/if}
  </div>

  <div class="play-overlay">
    <div class="circle">
      <Icons name={isPlaying ? "pause" : "play"} size={22} />
    </div>
  </div>
</div>