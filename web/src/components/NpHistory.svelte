<script>
  import Icons from "./Icons.svelte";
  import { api } from "../lib/api.js";
  import { t, locale } from "../lib/i18n.svelte.js";

  let { onClose } = $props();

  let entries = $state(null); // null = wird noch geladen
  let error = $state(null);
  let menuFor = $state(null);   // Zeile, deren Suchmenü offen ist
  let coverFail = $state({});   // id → Cover 404, dann Senderlogo zeigen (reaktiv!)

  async function load() {
    try {
      const r = await api.npHistory(60);
      entries = r.history;
    } catch (e) {
      error = e.message || "…";
      entries = [];
    }
  }
  load();

  function relTime(ts) {
    try {
      const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
      const m = Math.round((ts - Date.now()) / 60000);
      if (Math.abs(m) < 60) return rtf.format(m, "minute");
      const h = Math.round(m / 60);
      if (Math.abs(h) < 24) return rtf.format(h, "hour");
      return rtf.format(Math.round(h / 24), "day");
    } catch {
      return "";
    }
  }

  function query(e) {
    return encodeURIComponent([e.artist, e.title].filter(Boolean).join(" "));
  }

  function openSearch(svc, e) {
    const urls = {
      youtube: `https://www.youtube.com/results?search_query=${query(e)}`,
      deezer: `https://www.deezer.com/search/${query(e)}`,
      spotify: `https://open.spotify.com/search/${query(e)}`,
    };
    window.open(urls[svc], "_blank", "noopener");
    menuFor = null;
  }

  async function clearAll() {
    if (!window.confirm(t("npHistory.clearConfirm"))) return;
    try {
      await api.clearNpHistory();
      entries = [];
    } catch { /* egal */ }
  }
</script>

<div class="overlay" onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
  <div class="panel" role="dialog" aria-label={t("npHistory.title")}>
    <div class="head">
      <h2><Icons name="music" size={19} /> {t("npHistory.title")}</h2>
      <button class="close" onclick={onClose} title={t("settings.close")}><Icons name="x" size={18} /></button>
    </div>
    <div class="body">
      {#if error}<div class="error">⚠️ {error}</div>{/if}
      {#if entries === null}
        <p class="hint">…</p>
      {:else if !entries.length}
        <p class="hint">{t("npHistory.empty")}</p>
      {:else}
        <button class="clear-btn" onclick={clearAll}>
          <Icons name="trash" size={14} /> {t("npHistory.clear")}
        </button>
        <ul class="list">
          {#each entries as e (e.id)}
            <li class="row-item">
              <img
                class="row-cover"
                src={coverFail[e.id]
                  ? `/picon/${encodeURIComponent(e.station_uuid)}?fav=&name=${encodeURIComponent(e.station_name || "")}`
                  : `/api/cover?artist=${encodeURIComponent(e.artist || "")}&title=${encodeURIComponent(e.title)}`}
                alt=""
                onerror={() => { coverFail[e.id] = true; }}
              />
              <div class="row-text">
                <div class="row-title">{e.title}</div>
                <div class="row-meta">
                  {e.artist ? e.artist + " · " : ""}{e.station_name || ""} · {relTime(e.played_at)}
                </div>
              </div>
              <button
                class="row-search"
                title={t("nowPlaying.search")}
                onclick={() => { menuFor = menuFor === e.id ? null : e.id; }}
              >
                <Icons name="search" size={15} />
              </button>
              {#if menuFor === e.id}
                <div class="row-menu">
                  <button onclick={() => openSearch("youtube", e)}>YouTube</button>
                  <button onclick={() => openSearch("deezer", e)}>Deezer</button>
                  <button onclick={() => openSearch("spotify", e)}>Spotify</button>
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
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
    max-width: 460px;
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
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
  }
  .head h2 { margin: 0; font-size: 16px; display: flex; align-items: center; gap: 8px; }
  .head .close { color: var(--text-dim); display: flex; padding: 4px; border-radius: 8px; }
  .head .close:hover { color: var(--text); background: var(--bg-card); }
  .body { overflow-y: auto; padding: 14px 16px 18px; }

  .hint { color: var(--text-faint); font-size: 13px; margin: 6px 2px; }
  .error {
    background: rgba(255, 90, 90, 0.12);
    border: 1px solid rgba(255, 90, 90, 0.35);
    color: #ff8a8a;
    border-radius: 10px;
    padding: 8px 12px;
    font-size: 13px;
    margin-bottom: 8px;
  }

  .clear-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 11px;
    margin-bottom: 10px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--bg-card);
    color: var(--text-dim);
    font-size: 12.5px;
    cursor: pointer;
  }
  .clear-btn:hover { border-color: var(--danger); color: var(--danger); }

  .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  .row-item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 9px;
    border-radius: 10px;
    background: var(--bg-card);
    border: 1px solid var(--border);
  }
  .row-cover {
    width: 40px;
    height: 40px;
    border-radius: 7px;
    object-fit: cover;
    flex: none;
    background: var(--bg-soft);
  }
  .row-text { flex: 1; min-width: 0; }
  .row-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-meta {
    margin-top: 1px;
    font-size: 11.5px;
    color: var(--text-faint);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-search {
    padding: 7px;
    border-radius: 8px;
    color: var(--text-faint);
    display: flex;
    flex: none;
  }
  .row-search:hover { color: var(--accent); background: var(--bg-soft); }

  .row-menu {
    position: absolute;
    right: 8px;
    top: calc(100% - 6px);
    z-index: 5;
    min-width: 130px;
    border-radius: 10px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    box-shadow: 0 10px 28px rgb(0 0 0 / 0.4);
    overflow: hidden;
  }
  .row-menu button {
    display: block;
    width: 100%;
    padding: 8px 12px;
    font-size: 12.5px;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }
  .row-menu button:hover { background: var(--bg-card-hover); color: var(--accent); }
</style>