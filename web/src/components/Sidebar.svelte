<script>
  import Icons from "./Icons.svelte";
  import BrandLogo from "./BrandLogo.svelte";
  import { flagUrl } from "../lib/api.js";
  import { t, locale, fmtNum } from "../lib/i18n.svelte.js";
  import { player } from "../lib/player.svelte.js";
  import { np } from "../lib/nowplaying.svelte.js";

  let {
    view,
    selCountry = null,
    selTag = null,
    favCount,
    recCount = 0,
    countries,
    tags,
    tagListName = null,
    status,
    username,
    onNav,
    onCountry,
    onTag,
    onLogout,
    onOpenSettings,
    onOpenTagManager,
    onOpenFavManager,
    onOpenNpHistory,
  } = $props();

  const activeCountry = $derived(selCountry ? selCountry.code : null);
  const activeTag = $derived(selTag);

  // Now-Playing-Bereich: Cover (Sonst Senderlogo), Titel/Interpret bzw. Sendername
  const station = $derived(player.station);
  const isRec = $derived(typeof station?.stationuuid === "string" && station.stationuuid.startsWith("rec:"));
  const track = $derived(isRec ? null : np.current);
  const npTitle = $derived(track?.title || station?.name || "");
  const npArtist = $derived(track?.artist || "");

  let coverBroken = $state(false); // Cover 404 → Senderlogo verwenden
  $effect(() => {
    track?.title;
    station?.stationuuid;
    coverBroken = false;
  });

  function piconUrl() {
    if (!station) return "";
    const fav = encodeURIComponent(station.favicon || "");
    const name = encodeURIComponent(station.name || "");
    return `/picon/${encodeURIComponent(station.stationuuid)}?fav=${fav}&name=${name}`;
  }

  const coverSrc = $derived(
    track?.title && !coverBroken
      ? `/api/cover?artist=${encodeURIComponent(track.artist || "")}&title=${encodeURIComponent(track.title)}`
      : piconUrl()
  );

  // Klick aufs Cover: kleines Menü zur Songsuche (neuer Tab)
  let menuOpen = $state(false);
  $effect(() => {
    station?.stationuuid;
    menuOpen = false;
  });

  const searchQuery = $derived(
    track ? `${track.artist ? track.artist + " " : ""}${track.title}` : station?.name || ""
  );

  function openSearch(svc) {
    const q = encodeURIComponent(searchQuery);
    const urls = {
      youtube: `https://www.youtube.com/results?search_query=${q}`,
      deezer: `https://www.deezer.com/search/${q}`,
      spotify: `https://open.spotify.com/search/${q}`,
    };
    window.open(urls[svc], "_blank", "noopener");
    menuOpen = false;
  }
</script>

<aside class="sidebar">
  <div class="brand">
    <div class="brand-line">
      <span class="logo"><BrandLogo size={44} /></span>
      <span class="name-stack">
        <span class="name">NetTune</span>
        <small>radio-browser.info</small>
      </span>
    </div>
  </div>

  <div class="nav-section">
    <button class="nav-item" class:active={view.name === "home"} onclick={() => onNav("home")}>
      <Icons name="compass" size={18} /> {t("nav.discover")}
    </button>
    <div class="nav-row">
      <button class="nav-item" class:active={view.name === "favorites"} onclick={() => onNav("favorites")}>
        <Icons name="star" size={18} /> {t("nav.favorites")}
        {#if favCount > 0}<span class="count">{favCount}</span>{/if}
      </button>
      <button
        class="pencil nav-pencil"
        onclick={onOpenFavManager}
        title={t("favManager.manage")}
      ><Icons name="pencil" size={14} /></button>
    </div>
    <button class="nav-item" class:active={view.name === "history"} onclick={() => onNav("history")}>
      <Icons name="clock" size={18} /> {t("nav.history")}
    </button>
    <button class="nav-item" onclick={onOpenNpHistory} title={t("nav.npHistory")}>
      <Icons name="music" size={18} /> {t("nav.npHistory")}
    </button>
    <button class="nav-item" class:active={view.name === "recordings"} onclick={() => onNav("recordings")}>
      <Icons name="record" size={18} /> {t("nav.recordings")}
      {#if recCount > 0}<span class="count">{recCount}</span>{/if}
    </button>
  </div>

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

  {#if station && !isRec}
    <div class="nav-section np-section">
      <div class="nav-title">{t("nowPlaying.title")}</div>
      <div class="np-wrap">
        <button
          class="np-card"
          title="{npArtist ? npArtist + ' – ' : ''}{npTitle} · {t("nowPlaying.search")}"
          onclick={() => { menuOpen = !menuOpen; }}
        >
          <img class="np-cover" src={coverSrc} alt="" onerror={() => { coverBroken = true; }} />
          <div class="np-text">
            <div class="np-line1">{npTitle}</div>
            {#if npArtist}<div class="np-line2">{npArtist}</div>{/if}
          </div>
        </button>
        {#if menuOpen}
          <div class="np-backdrop" onclick={() => { menuOpen = false; }}></div>
          <div class="np-menu">
            <button onclick={() => openSearch("youtube")}>YouTube</button>
            <button onclick={() => openSearch("deezer")}>Deezer</button>
            <button onclick={() => openSearch("spotify")}>Spotify</button>
          </div>
        {/if}
      </div>
    </div>
  {/if}

  <div class="user-line">
    <span class="avatar">{(username || "?").slice(0, 1).toUpperCase()}</span>
    <span class="user-name" title={username}>{username}</span>
    <button class="gear" onclick={onOpenSettings} title={t("nav.settings")}>
      <Icons name="settings" size={17} />
    </button>
    <button class="logout" onclick={onLogout} title={t("nav.logout")}>{t("nav.logout")}</button>
  </div>

  <div class="status-line">
    {#if status}
      <span class="status-dot" class:offline={!status.apiOnline}></span>
      {status.apiOnline
        ? t("nav.statusOnline", { n: fmtNum(status.stationsCached) })
        : t("nav.statusOffline")}
    {:else}
      <span class="status-dot"></span> {t("nav.connecting")}
    {/if}
  </div>

  {#if status}
    <div class="status-line">
      {t("nav.cacheUpdated")}
      {status.cacheUpdated
        ? new Date(status.cacheUpdated).toLocaleDateString(locale(), {
            dateStyle: "medium",
          })
        : t("nav.cacheNever")}
    </div>
  {/if}
</aside>