<script>
  import { onMount } from "svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import RightSidebar from "./components/RightSidebar.svelte";
  import MobileNav from "./components/MobileNav.svelte";
  import PlayerBar from "./components/PlayerBar.svelte";
  import { mobile } from "./lib/mobile.svelte.js";
  import StationCard from "./components/StationCard.svelte";
  import Login from "./components/Login.svelte";
  import SettingsPanel from "./components/SettingsPanel.svelte";
  import TagManager from "./components/TagManager.svelte";
  import FavoritesManager from "./components/FavoritesManager.svelte";
  import NpHistory from "./components/NpHistory.svelte";
  import Icons from "./components/Icons.svelte";
  import { api, flag } from "./lib/api.js";
  import { player, playStation, loadSettings, stop, playStreamUrl, audioEl } from "./lib/player.svelte.js";
  import { theme, loadTheme, applyStoredTheme, setBgImageUrl } from "./lib/theme.svelte.js";
  import { loadTagLists, resetTagLists, activeListTags, activeListName } from "./lib/taglists.svelte.js";
  import { favCats, loadFavCats, resetFavCats, pruneFav, pruneFavs, setCatOrder } from "./lib/favcats.svelte.js";
  import { loadSleep, cancelSleep } from "./lib/sleep.svelte.js";
  import { loadTimeshift, stopBuffer } from "./lib/timeshift.svelte.js";
  import { t, fmtNum, fmtDateTime, initI18n } from "./lib/i18n.svelte.js";

  // Direkt vor dem ersten Render das gespeicherte Schema anwenden,
  // damit der Login-Screen nicht in Default-Farben aufblitzt.
  applyStoredTheme();

  let settingsOpen = $state(false);
  let tagManagerOpen = $state(false);
  let favManagerOpen = $state(false);
  let npHistoryOpen = $state(false);

  // ---------------------------------------------------------------- Zustand
  let me = $state(null);                         // { id, username } | null
  let view = $state({ name: "home" });          // home | favorites | history | recordings
  let selCountry = $state(null);                 // aktiver Landesfilter { code, name } | null – mit Tag/Suchtext kombinierbar
  let selTag = $state(null);                     // aktiver Tag-Filter (String) | null
  let stations = $state([]);
  let loading = $state(false);
  let loadError = $state(null);
  let cacheMode = $state(false);                // true = lokaler Fallback-Cache aktiv
  let favUuids = $state(new Set());
  let countries = $state([]);
  let tags = $state([]);
  let status = $state(null);
  let history = $state([]);
  let recordings = $state([]);
  let searchInput = $state("");
  let searchQ = $state("");           // aktiver Suchtext – bleibt über Views hinweg erhalten (mit Land/Tag kombinierbar)
  let order = $state("clickcount");
  let codecFilter = $state("");    // "" = alle Codecs
  let bitrateFilter = $state("");  // "" = alle Bitraten

  // Sidebar-Tags: aktive Tag-Liste (Preset/eigene Liste) oder die Top-Liste
  const sidebarTagNames = $derived(activeListTags() ?? tags.map((x) => x.name || x.tag));
  const sidebarTagName = $derived(activeListName());

  // Pagination (Endlos-Scroll)
  const PAGE_SIZE = 60;
  let total = $state(null);
  let hasMore = $state(false);
  let loadingMore = $state(false);
  let loadToken = 0; // verhindert race-conditions bei schnell gewechselten Suchen

  let searchTimer = null;

  const paginatedViews = new Set(["home"]);

  const viewTitle = $derived({
    home: t("nav.discover"),
    favorites: t("nav.favorites"),
    history: t("nav.history"),
    recordings: t("nav.recordings"),
  }[view.name] || "NetTune");

  // Sichtbarer Titel inkl. aktiver Filter, z. B. „Deutschland · Tag: rock · Suche: „rock"“
  const viewTitleFull = $derived((() => {
    if (view.name !== "home") return viewTitle;
    const parts = [];
    if (selCountry) parts.push(selCountry.name);
    if (selTag) parts.push(t("app.tagTitle", { tag: selTag }));
    if (searchQ) parts.push(t("app.searchTitle", { q: searchQ }));
    return parts.length ? parts.join(" · ") : viewTitle;
  })());

  // ---------------------------------------------------------------- Laden
  async function loadStatus() {
    try { status = await api.status(); } catch { status = null; }
  }

  async function loadCatalogs() {
    try {
      const [c, t] = await Promise.all([api.countries(), api.tags(60)]);
      countries = c.countries.sort((a, b) => a.name.localeCompare(b.name, "de"));
      tags = t.tags;
    } catch { /* Sidebar bleibt ohne Kataloge */ }
  }

  async function loadFavoritesSet() {
    try {
      const { favorites } = await api.favorites();
      favUuids = new Set(favorites.map((f) => f.uuid));
    } catch { /* ignorieren */ }
  }

  function stationParams(offset) {
    const params = { limit: PAGE_SIZE, offset, order };
    if (codecFilter) params.codec = codecFilter;
    if (bitrateFilter) params.minbitrate = bitrateFilter;
    if (searchQ) params.q = searchQ; // Suchtext gilt immer, auch kombiniert mit Land/Tag
    if (selCountry) params.countrycode = selCountry.code;
    if (selTag) params.tag = selTag;
    return params;
  }

  async function loadStations() {
    const myToken = ++loadToken;
    loading = true;
    loadError = null;
    cacheMode = false;
    total = null;
    hasMore = false;
    try {
      if (view.name === "favorites") {
        const { favorites } = await api.favorites();
        if (myToken !== loadToken) return;
        stations = favorites.map((f) => ({
          stationuuid: f.uuid,
          name: f.name,
          url_resolved: f.url_resolved,
          favicon: f.favicon,
          countrycode: f.countrycode,
          tags: f.tags ? f.tags.split(",").map((s) => s.trim()).filter(Boolean) : [],
          codecs: f.codec,
          bitrate: f.bitrate,
          votes: f.votes,
          clickcount: f.clickcount,
        }));
        // Kategorien-Einträge aufgeräumt, die nicht mehr existierende Sender zeigen
        pruneFavs(new Set(stations.map((s) => s.stationuuid)));
        if (favFilter && !favCats.categories.some((c) => c.id === favFilter)) favFilter = null;
      } else if (view.name === "recordings") {
        const r = await api.recordings();
        if (myToken !== loadToken) return;
        recordings = r.recordings || [];
        stations = [];
      } else if (view.name === "history") {
        const h = await api.history(200);
        if (myToken !== loadToken) return;
        history = h.history;
        stations = h.history.map((r) => ({
          stationuuid: r.uuid,
          name: r.name || r.uuid,
          url_resolved: null,
          favicon: r.favicon || null,
          countrycode: r.countrycode || null,
          country: r.country || null,
          codecs: r.codecs || null,
          bitrate: r.bitrate ?? null,
          tags: Array.isArray(r.tags) ? r.tags : [],
        }));
      } else {
        const data = await api.search(stationParams(0));
        if (myToken !== loadToken) return;
        stations = data.stations;
        total = typeof data.total === "number" ? data.total : null;
        cacheMode = data.source === "cache";
        hasMore = paginatedViews.has(view.name) && data.stations.length >= PAGE_SIZE;
      }
    } catch (err) {
      if (myToken !== loadToken) return;
      loadError = err.message || t("app.loadFailed");
      stations = [];
    } finally {
      if (myToken === loadToken) loading = false;
    }
  }

  /** Nächste Seite nachladen (wird vom Scroll-Beobachter ausgelöst). */
  async function loadMore() {
    if (loadingMore || loading || !hasMore) return;
    const myToken = loadToken;
    loadingMore = true;
    try {
      const data = await api.search(stationParams(stations.length));
      if (myToken !== loadToken) return;
      // Doppelter Einträge wegen verschiebender Sortierung vorbeugen
      const known = new Set(stations.map((s) => s.stationuuid));
      stations = [...stations, ...data.stations.filter((s) => !known.has(s.stationuuid))];
      if (typeof data.total === "number") total = data.total;
      hasMore = data.stations.length >= PAGE_SIZE;
    } catch {
      // beim nächsten Scroll automatisch erneut versuchen
    } finally {
      loadingMore = false;
    }
  }

  // Sentinel hinter dem Sender-Raster beobachten → bei Sichtbarkeit nachladen
  function sentinelAction(node) {
    const io = new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting) loadMore(); },
      { rootMargin: "800px" }
    );
    io.observe(node);
    return { destroy: () => io.disconnect() };
  }

  // ---------------------------------------------------------------- Drag & Drop (Favoriten)
  const favSortable = $derived(view.name === "favorites");
  let favFilter = $state(null); // Kategorien-Filter auf der Favoriten-Seite

  const stationUuids = $derived(new Set(stations.map((s) => s.stationuuid)));
  const favCatCounts = $derived(
    Object.fromEntries(
      favCats.categories.map((c) => [
        c.id,
        c.items.filter((u) => stationUuids.has(u)).length,
      ])
    )
  );
  // Favoriten-Seite: bei aktivem Kategorie-Filter nur deren Sender, in Kategoriensortierung
  const shownStations = $derived(
    view.name === "favorites" && favFilter
      ? (() => {
          const c = favCats.categories.find((x) => x.id === favFilter);
          if (!c) return stations;
          const byUuid = new Map(stations.map((s) => [s.stationuuid, s]));
          return c.items.map((u) => byUuid.get(u)).filter(Boolean);
        })()
      : stations
  );
  let dragIndex = $state(null);
  let dragOverIndex = $state(null);

  function onDragStart(index) { dragIndex = index; }
  function onDragOver(index) { if (dragIndex !== null) dragOverIndex = index; }
  function onDragEnd() { dragIndex = null; dragOverIndex = null; }

  async function onDrop(targetIndex) {
    const from = dragIndex;
    dragIndex = null;
    dragOverIndex = null;
    if (from === null || from === targetIndex) return;
    // Kategorie-Filter aktiv: nur die Reihenfolge innerhalb der Kategorie ändern
    if (favFilter) {
      const c = favCats.categories.find((x) => x.id === favFilter);
      if (!c) return;
      const shownUuids = shownStations.map((s) => s.stationuuid);
      const [moved] = shownUuids.splice(from, 1);
      shownUuids.splice(targetIndex, 0, moved);
      const shownSet = new Set(shownUuids);
      // items, die (selten) nicht in der Ansicht stehen, hinten anhängen
      setCatOrder(favFilter, [...shownUuids, ...c.items.filter((u) => !shownSet.has(u))]);
      return;
    }
    const list = [...stations];
    const [moved] = list.splice(from, 1);
    list.splice(targetIndex, 0, moved);
    stations = list; // lokal sofort umsortieren
    try {
      await api.saveFavoriteOrder(list.map((s) => s.stationuuid));
    } catch {
      loadStations(); //server-Reihenheit wiederherstellen
    }
  }

  // ---------------------------------------------------------------- Aktionen
  function onNav(name) {
    view = { name };
    searchInput = "";
    searchQ = ""; // Navigation gilt als frischer Start
    selCountry = null;
    selTag = null;
    loadStations();
  }

  function onCountry(c) {
    // Filter betreffen nur die Sender-Liste: aus Favoriten/History/etc. zurück auf Discover
    if (view.name !== "home") view = { name: "home" };
    // Toggle: erneut Klick auf das aktive Land hebt den Filter auf, Tags bleiben erhalten
    selCountry = selCountry && selCountry.code === c.iso_3166_1
      ? null
      : { code: c.iso_3166_1, name: c.name };
    loadStations();
  }

  function onTag(tagName) {
    if (view.name !== "home") view = { name: "home" };
    // Toggle: Land bleibt bestehen, Tag/Kombination wird nur umgeschaltet
    selTag = selTag === tagName ? null : tagName;
    loadStations();
  }

  function onSearchInput(value) {
    searchInput = value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (view.name !== "home") view = { name: "home" };
      // Suchtext verfeinert nur – aktive Landes-/Tag-Filter bleiben erhalten
      searchQ = searchInput.trim();
      loadStations();
    }, 350);
  }

  async function toggleFavorite(station) {
    if (favUuids.has(station.stationuuid)) {
      try {
        await api.removeFavorite(station.stationuuid);
        favUuids.delete(station.stationuuid);
        favUuids = new Set(favUuids); // Reaktivität erzwingen
        pruneFav(station.stationuuid); // aus allen Favoriten-Kategorien entfernen
      } catch { /* ignorieren */ }
    } else {
      try {
        await api.addFavorite(station);
        favUuids.add(station.stationuuid);
        favUuids = new Set(favUuids);
      } catch { /* z.B. 409 */ }
    }
    if (view.name === "favorites") loadStations();
  }

  // ---------------------------------------------------------------- Aufnahmen-View
  function recKey(id) { return `rec:${id}`; }

  function fmtSize(b) {
    if (!b) return "–";
    if (b > 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + " MB";
    return Math.round(b / 1024) + " kB";
  }

  /** Nur das Datum (ohne Uhrzeit) der Aufnahme, in lokaler Zeitzone. */
  function fmtDate(s) {
    if (!s) return "";
    const d = new Date(s.replace(" ", "T") + "Z");
    return isNaN(d) ? s : fmtDateTime(d, { dateStyle: "medium" });
  }

  /** Länge einer Aufnahme in Sekunden: erst die aus der Datei gemessene Länge,
   *  sonst (laufende Aufnahme / Altbestand ohne Messung) die Uhrzeit-Differenz. */
  function recTotalSec(r) {
    if (r.duration && r.duration > 0) return Math.round(r.duration);
    const start = new Date((r.started_at || "").replace(" ", "T") + "Z");
    if (isNaN(start)) return 0;
    const end = r.ended_at ? new Date(r.ended_at.replace(" ", "T") + "Z") : new Date();
    return Math.max(0, Math.round((end - start) / 1000));
  }

  function fmtClock(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
  }

  function fmtDur(r) {
    const sec = recTotalSec(r);
    return sec > 0 || r.ended_at ? fmtClock(sec) : "–";
  }

  // Rest-Zeit-Countdown für die gerade abgespielte Aufnahme (läuft nur während Wiedergabe).
  let recLeft = $state(0);
  $effect(() => {
    const cur = recordings.find((r) => player.station?.stationuuid === recKey(r.id));
    if (!cur || !player.playing) return;
    const total = recTotalSec(cur);
    const update = () => {
      const a = audioEl();
      recLeft = Math.max(0, Math.round(total - (a && !isNaN(a.currentTime) ? a.currentTime : 0)));
    };
    update();
    const iv = setInterval(update, 1000);
    return () => clearInterval(iv);
  });

  /** Aufnahme im zentralen Player abspielen/pausieren. */
  function playRecording(r) {
    const a = audioEl();
    if (player.station?.stationuuid === recKey(r.id)) {
      if (player.playing) a.pause();
      else a.play().catch(() => { player.error = t("app.playFailed"); });
      return;
    }
    player.error = null;
    player.loading = true;
    player.playing = false;
    player.station = {
      stationuuid: recKey(r.id),
      name: r.name || t("app.recDefault", { id: r.id }),
      url_resolved: api.downloadUrl(r.id),
      favicon: null,
      countrycode: null,
      recUuid: r.uuid,          // Senderlogo in der Player-Leiste
      recSec: recTotalSec(r),   // Länge für den Spul-Schieber
    };
    // Ende der Aufnahme: Player zurücksetzen wie beim X-Button in der Player-Leiste.
    playStreamUrl(api.downloadUrl(r.id), () => stop());
  }

  async function deleteRecordingItem(id) {
    try {
      await api.deleteRecording(id);
    } catch (e) {
      loadError = e.message || t("app.deleteFailed");
      return;
    }
    if (player.station?.stationuuid === recKey(id)) stop();
    recordings = recordings.filter((r) => r.id !== id);
  }

  async function clearHistory() {
    try {
      await api.clearHistory();
      onNav("history");
    } catch { /* ignorieren */ }
  }

  // ---------------------------------------------------------------- Init & Auth
  let statusTimer = null;

  /** Aufnahme-Zähler (Sidebar-Badge) und Liste aktuell halten. */
  async function refreshRecordings() {
    if (!me) return;
    try {
      const r = await api.recordings();
      recordings = r.recordings || [];
    } catch { /* ignorieren */ }
  }

  function initApp() {
    initI18n();
    loadSettings();
    loadSleep();
    loadTimeshift();
    loadStatus();
    loadCatalogs();
    loadTagLists();
    loadFavCats();
    loadFavoritesSet();
    refreshRecordings();
    loadStations();
    loadTheme().then(() => {
      if (theme.bgActive) setBgImageUrl(`/api/settings/background?t=${Date.now()}`);
    });
    clearInterval(statusTimer);
    statusTimer = setInterval(loadStatus, 120_000); // Status alle 2 Minuten prüfen
  }

  function resetApp() {
    stop();
    cancelSleep();
    stopBuffer();
    me = null;
    settingsOpen = false;
    applyStoredTheme(); // Login-Screen im zuletzt gewählten Schema zeigen
    resetTagLists();    // Tag-Listen des vorherigen Nutzers verwerfen
    resetFavCats();     // Favoriten-Kategorien des vorherigen Nutzers verwerfen
    tagManagerOpen = false;
    favManagerOpen = false;
    favFilter = null;
    view = { name: "home" };
    selCountry = null;
    selTag = null;
    stations = [];
    favUuids = new Set();
    history = [];
    recordings = [];
    searchInput = "";
    searchQ = "";
    status = null;
    clearInterval(statusTimer);
  }

  function onAuthRequired() {
    if (me) resetApp();
  }

  function onAuth(user) {
    me = user;
    initApp();
  }

  async function onLogout() {
    try { await api.logout(); } catch { /* egal */ }
    resetApp();
  }

  onMount(() => {
    api.me()
      .then(({ user }) => { me = user; initApp(); })
      .catch(() => { me = null; }); // Login-Screen erscheint
    window.addEventListener("auth:required", onAuthRequired);
    const onRecChanged = () => refreshRecordings();
    window.addEventListener("wr-recordings-changed", onRecChanged);
    // Import/Export der Favoriten aus den Einstellungen: Zähler und Liste neu laden
    const onFavChanged = () => {
      loadFavoritesSet();
      loadFavCats(); // importierte Kategorien übernehmen
      if (view.name === "favorites") loadStations();
    };
    window.addEventListener("wr-favorites-changed", onFavChanged);
    return () => {
      window.removeEventListener("auth:required", onAuthRequired);
      window.removeEventListener("wr-recordings-changed", onRecChanged);
      window.removeEventListener("wr-favorites-changed", onFavChanged);
      clearInterval(statusTimer);
    };
  });
</script>

{#if !me}
  <Login {onAuth} />
{:else}
<div class="layout">
  <Sidebar
    {view}
    favCount={favUuids.size}
    recCount={recordings.length}
    {status}
    username={me.username}
    {onNav}
    {onLogout}
    onOpenSettings={() => { settingsOpen = true; }}
    onOpenFavManager={() => { favManagerOpen = true; }}
    onOpenNpHistory={() => { npHistoryOpen = true; }}
  />

  <main class="main">
    <div class="topbar">
      <div class="searchbox">
        <Icons name="search" size={18} />
        <input
          type="text"
          placeholder={t("app.searchPlaceholder")}
          value={searchInput}
          oninput={(e) => onSearchInput(e.target.value)}
        />
        {#if searchInput}
          <button class="clear" onclick={() => onSearchInput("")} title={t("app.clearSearch")}>
            <Icons name="x" size={16} />
          </button>
        {/if}
      </div>

      {#if status && !status.apiOnline}
        <div class="offline-chip">
          <Icons name="wifiOff" size={15} />
          {t("app.offlineChip")}
        </div>
      {:else if cacheMode}
        <div class="offline-chip">
          <Icons name="wifiOff" size={15} />
          {t("app.cacheChip")}
        </div>
      {/if}
    </div>

    <div class="content">
      <div class="view-head">
        <h1>{viewTitleFull}</h1>
        {#if !loading && stations.length && view.name !== "favorites" && view.name !== "history"}
          {#if total != null && total > stations.length}
            <span class="sub">{t("app.stationsOf", { shown: stations.length, total: fmtNum(total) })}</span>
          {:else}
            <span class="sub">{t("app.stationsCount", { n: stations.length })}</span>
          {/if}
        {/if}
        <span class="spacer"></span>

        {#if view.name === "favorites"}
          <button
            class="btn-ghost"
            onclick={() => { favManagerOpen = true; }}
            title={t("favManager.manage")}
          >
            <Icons name="pencil" size={15} />
          </button>
        {/if}

        {#if view.name === "home"}
          <select class="sort-select opt-filter" bind:value={codecFilter} onchange={loadStations}>
            <option value="">{t("filter.allCodecs")}</option>
            <option value="MP3">MP3</option>
            <option value="AAC">AAC</option>
            <option value="AAC+">AAC+</option>
            <option value="OGG">OGG</option>
            <option value="Opus">Opus</option>
            <option value="FLAC">FLAC</option>
          </select>
          <select class="sort-select opt-filter" bind:value={bitrateFilter} onchange={loadStations}>
            <option value="">{t("filter.allBitrates")}</option>
            <option value="32">32 kbps+</option>
            <option value="64">64 kbps+</option>
            <option value="96">96 kbps+</option>
            <option value="128">128 kbps+</option>
            <option value="192">192 kbps+</option>
            <option value="256">256 kbps+</option>
            <option value="320">320 kbps+</option>
          </select>
          <select class="sort-select" bind:value={order} onchange={loadStations}>
            <option value="clickcount">{t("app.sortPopularity")}</option>
            <option value="votes">{t("app.sortVotes")}</option>
            <option value="name">{t("app.sortName")}</option>
            <option value="lastcheckok">{t("app.sortReach")}</option>
          </select>
        {/if}

        {#if view.name === "history" && history.length}
          <button class="btn-ghost" onclick={clearHistory}>
            <Icons name="trash" size={15} /> {t("app.clearHistory")}
          </button>
        {/if}
      </div>

      {#if view.name === "favorites" && favCats.categories.length && !loading && !loadError}
        <div class="cat-row">
          <button class="cat-chip" class:active={!favFilter} onclick={() => { favFilter = null; }}>
            {t("favFilter.all")}
          </button>
          {#each favCats.categories as c (c.id)}
            <button class="cat-chip" class:active={favFilter === c.id} onclick={() => { favFilter = c.id; }}>
              {c.name} <span class="cat-n">{favCatCounts[c.id] ?? 0}</span>
            </button>
          {/each}
        </div>
      {/if}

      {#if loading}
        <div class="spinner"></div>
      {:else if loadError}
        <div class="empty">
          <div class="big">⚠️</div>
          <h3>{t("app.errorTitle")}</h3>
          <p>{loadError}</p>
        </div>
      {:else if view.name === "recordings"}
        {#if !recordings.length}
          <div class="empty">
            <div class="big">🎙️</div>
            <h3>{t("app.noRecTitle")}</h3>
            <p>{t("app.noRecText")}</p>
          </div>
        {:else}
          <div class="rec-view">
            {#each recordings as r (r.id)}
              {@const isCur = player.station?.stationuuid === recKey(r.id)}
              <div class="rec-tile" class:active={isCur} class:running={r.status === "active"}>
                <div class="rec-top">
                  <img
                    class="rec-picon-img"
                    src={`/picon/${encodeURIComponent(r.uuid)}?name=${encodeURIComponent(r.name || "")}`}
                    alt=""
                    loading="lazy"
                    onerror={(e) => (e.currentTarget.style.visibility = "hidden")}
                  />
                  <div class="rec-name" title={r.name}>{r.name || t("app.recDefault", { id: r.id })}</div>
                </div>
                <div class="rec-meta">
                  <span>{fmtDate(r.started_at)}</span>
                  <span>{fmtDur(r)}</span>
                  <span>{fmtSize(r.bytes)}</span>
                  {#if r.status === "active"}<span class="rec-running">{t("app.recRunning")}</span>{/if}
                </div>
                <div class="rec-actions">
                  {#if isCur && player.playing}
                    <span class="rec-count">{fmtClock(recLeft)}</span>
                  {/if}
                  <button
                    class="rec-play"
                    class:playing={isCur && player.playing}
                    onclick={() => playRecording(r)}
                    title={isCur && player.playing ? t("app.pause") : t("app.listen")}
                  >
                    <Icons name={isCur && player.playing ? "pause" : "play"} size={16} />
                  </button>
                  <a class="rec-act" href={api.downloadUrl(r.id)} title={t("app.download")}>
                    <Icons name="download" size={16} />
                  </a>
                  <button class="rec-act danger" title={t("app.delete")} onclick={() => deleteRecordingItem(r.id)}>
                    <Icons name="trash" size={16} />
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      {:else if !stations.length}
        <div class="empty">
          {#if view.name === "favorites"}
            <div class="big">⭐</div>
            <h3>{t("app.noFavTitle")}</h3>
            <p>{t("app.noFavText")}</p>
          {:else if view.name === "history"}
            <div class="big">🕐</div>
            <h3>{t("app.noHistTitle")}</h3>
            <p>{t("app.noHistText")}</p>
          {:else}
            <div class="big">📻</div>
            <h3>{t("app.noStationTitle")}</h3>
            <p>{t("app.noStationText")}</p>
          {/if}
        </div>
      {:else if !shownStations.length}
        <div class="empty">
          <div class="big">🗂️</div>
          <h3>{t("favManager.emptyCat")}</h3>
        </div>
      {:else}
        <div class="grid">
          {#each shownStations as station, i (station.stationuuid)}
            <StationCard
              {station}
              isFavorite={favUuids.has(station.stationuuid)}
              onToggleFavorite={toggleFavorite}
              sortable={favSortable}
              dragging={dragIndex === i}
              dragOver={dragOverIndex === i && dragIndex !== null && dragIndex !== i}
              onDragStart={() => onDragStart(i)}
              onDragOver={() => onDragOver(i)}
              onDrop={() => onDrop(i)}
              onDragEnd={onDragEnd}
            />
          {/each}
        </div>

        {#if hasMore}
          <div class="load-sentinel" use:sentinelAction>
            {#if loadingMore}<div class="spinner"></div>{/if}
          </div>
        {/if}
      {/if}
    </div>
  </main>

  <RightSidebar
    {selCountry}
    {selTag}
    {countries}
    tags={sidebarTagNames}
    tagListName={sidebarTagName}
    {onCountry}
    {onTag}
    onOpenTagManager={() => { tagManagerOpen = true; }}
  />

  {#if mobile.isMobile}
    <MobileNav
      {view}
      favCount={favUuids.size}
      recCount={recordings.length}
      {onNav}
      onOpenSettings={() => { settingsOpen = true; }}
    />
  {/if}

  <PlayerBar onOpenNpHistory={() => { npHistoryOpen = true; }} />
</div>

{#if tagManagerOpen}
  <TagManager onClose={() => { tagManagerOpen = false; }} />
{/if}

{#if favManagerOpen}
  <FavoritesManager onClose={() => { favManagerOpen = false; }} />
{/if}

{#if npHistoryOpen}
  <NpHistory onClose={() => { npHistoryOpen = false; }} />
{/if}

{#if settingsOpen}
  <SettingsPanel
    onClose={() => { settingsOpen = false; }}
    isAdmin={!!me.is_admin}
    currentUserId={me.id}
    onLogout={onLogout}
  />
{/if}
{/if}