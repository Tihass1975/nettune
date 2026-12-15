<script>
  import Icons from "./Icons.svelte";
  import { api, flagUrl } from "../lib/api.js";
  import { player, playStation, toggleMute, setVolume, stop, audioEl } from "../lib/player.svelte.js";
  import { sleep, sleepLabel } from "../lib/sleep.svelte.js";
  import { ts, enterShift, resumeLive, tsWindow, handleStationChange } from "../lib/timeshift.svelte.js";
  import { np, syncNowPlaying } from "../lib/nowplaying.svelte.js";
  import { t } from "../lib/i18n.svelte.js";

  let { onOpenNpHistory = null } = $props();

  const hasStation = $derived(!!player.station);
  const isRecPlayback = $derived(
    typeof player.station?.stationuuid === "string" && player.station.stationuuid.startsWith("rec:")
  );
  const windowSec = $derived(tsWindow());
  // Die Time-Shift-Zeile bleibt standardmäßig verborgen (kein überraschender
  // zweiter Slider) und klappt über den Rewind-Knopf auf – oder solange
  // aktiv zurückgespult wird (shiftMode).
  const showTsRow = $derived(
    ts.enabled && hasStation && !isRecPlayback && (tsOpen || ts.shiftMode)
  );

  let sliderVal = $state(null); // Sekunden "zurück vom Live", null = live
  let tsOpen = $state(false);

  // Bei Senderwechsel den Time-Shift-Puffer (Browser-Cache) umschalten
  $effect(() => {
    handleStationChange(player.station);
    tsOpen = false;
    recPiconBroken = false;
    recPos = 0;
    recSeeking = false;
  });

  // Aufnahme-Status (läuft serverseitig)
  const rec = $state({ id: null });
  let recSeconds = $state(0);
  let recTimer = null;
  let recBusy = $state(false);

  async function toggleRecord() {
    if (recBusy || !player.station) return;
    recBusy = true;
    try {
      if (rec.id) {
        // auch bei 404 (Aufnahme existiert z. B. nicht mehr) lokal zurücksetzen
        try { await api.stopRecording(rec.id); } catch { /* egal */ }
        rec.id = null;
        if (recTimer) clearInterval(recTimer);
        recTimer = null;
        window.dispatchEvent(new Event("wr-recordings-changed"));
      } else {
        const r = await api.startRecording(player.station.stationuuid);
        rec.id = r.recording.id;
        recSeconds = 0;
        recTimer = setInterval(() => recSeconds++, 1000);
        window.dispatchEvent(new Event("wr-recordings-changed"));
      }
    } catch (e) {
      player.error = e.message || t("player.recFail");
    } finally {
      recBusy = false;
    }
  }

  function fmtRec(s) {
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  }

  function goLive() {
    resumeLive();
    sliderVal = null;
  }

  function onSliderInput(e) {
    sliderVal = Number(e.target.value);
  }

  function onSliderChange(e) {
    const v = Number(e.target.value);
    sliderVal = v;
    if (v >= windowSec - 2) goLive();
    else enterShift(v);
  }

  // ICY-Metadata: das Polling läuft zentral im Store (np) – hier wird nur
  // mitgeteilt, ob überhaupt ein Sender aktiv läuft.
  $effect(() => {
    const uuid = player.station?.stationuuid;
    syncNowPlaying(uuid, !!uuid && player.playing, player.station?.name || "");
  });

  let npCoverBroken = $state(false); // Cover 404 → Thumbnail ausblenden
  $effect(() => {
    np.current?.title;
    npCoverBroken = false;
  });

  function piconUrl() {
    if (!player.station) return "";
    const fav = encodeURIComponent(player.station.favicon || "");
    const name = encodeURIComponent(player.station.name || "");
    return `/picon/${encodeURIComponent(player.station.stationuuid)}?fav=${fav}&name=${name}`;
  }

  // Aufnahme-Wiedergabe: Senderlogo statt rotem Aufnahme-Icon (Fallback: Icon).
  let recPiconBroken = $state(false);
  function recPiconUrl() {
    const uuid = player.station?.recUuid;
    if (!uuid) return "";
    const name = encodeURIComponent(player.station.name || "");
    return `/picon/${encodeURIComponent(uuid)}?name=${name}`;
  }

  // Spulen: aktuelle Position + Länge der laufenden Aufnahme.
  const recSec = $derived(typeof player.station?.recSec === "number" ? player.station.recSec : 0);
  let recPos = $state(0);
  let recSeeking = $state(false);
  $effect(() => {
    if (!isRecPlayback) return;
    const a = audioEl();
    const onUpdate = () => { if (!recSeeking) recPos = a.currentTime; };
    a.addEventListener("timeupdate", onUpdate);
    return () => a.removeEventListener("timeupdate", onUpdate);
  });
  function onSeekInput(e) {
    recSeeking = true;
    recPos = Number(e.target.value);
  }
  function onSeekChange(e) {
    const v = Number(e.target.value);
    recSeeking = false;
    recPos = v;
    const a = audioEl();
    if (a) a.currentTime = v;
  }
  function fmtSeek(s) {
    const total = Math.max(0, Math.floor(s));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const ss = String(total % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }
</script>

<div class="player" class:rec-mode={isRecPlayback && recSec > 0}>
  {#if hasStation}
    {#if isRecPlayback}
      {#if player.station.recUuid && !recPiconBroken}
        <img class="picon" src={recPiconUrl()} alt="" onerror={() => (recPiconBroken = true)} />
      {:else}
        <div class="picon rec-picon" title={t("player.rec")}>
          <Icons name="record" size={22} />
        </div>
      {/if}
    {:else}
      <img class="picon" src={piconUrl()} alt="" />
    {/if}
    <div class="player-info">
      <div class="name">{player.station.name}</div>
      <div class="meta">
        {#if player.loading}
          <span>{t("player.loading")}</span>
        {:else if player.playing && ts.shiftMode}
          <span class="bars"><span></span><span></span><span></span></span>
          <span>{t("player.rewound")}</span>
        {:else if player.playing}
          <span class="bars"><span></span><span></span><span></span></span>
          <span>{isRecPlayback ? t("player.rec") : t("player.live")}</span>
        {:else}
          <span>{t("player.paused")}</span>
        {/if}
        {#if sleep.active}
          <span class="sleep-chip" title={t("player.sleepTitle")}>
            <Icons name="moon" size={12} /> {sleepLabel()}
          </span>
        {/if}
        {#if player.station.proxy}
          <span class="proxy-chip" title={t("player.proxyTitle")}>{t("player.proxy")}</span>
        {/if}
        {#if player.station.countrycode}
          <span>
            · {#if flagUrl(player.station.countrycode)}<img class="flag" src={flagUrl(player.station.countrycode)} alt="" onerror={(e) => (e.currentTarget.style.display = "none")} />{/if}
            {player.station.country || player.station.countrycode}
          </span>
        {/if}
      </div>
      {#if np.current && player.playing}
        <div class="nowplaying" title="{np.current.artist ? np.current.artist + ' – ' : ''}{np.current.title}">
          ♪ {np.current.artist ? np.current.artist + " – " : ""}{np.current.title}
        </div>
        <button
          class="np-mobile"
          title="{np.current.artist ? np.current.artist + ' – ' : ''}{np.current.title}"
          onclick={() => { if (onOpenNpHistory) onOpenNpHistory(); }}
        >
          {#if !npCoverBroken}
            <img
              class="np-mobile-cover"
              src="/api/cover?artist={encodeURIComponent(np.current.artist || "")}&title={encodeURIComponent(np.current.title)}"
              alt=""
              onerror={() => { npCoverBroken = true; }}
            />
          {/if}
          <span class="np-mobile-text">♪ {np.current.artist ? np.current.artist + " – " : ""}{np.current.title}</span>
        </button>
      {/if}
      {#if sleep.message}
        <div class="ts-hint">{sleep.message}</div>
      {/if}
      {#if player.error}
        <div class="error">{player.error}</div>
      {/if}
    </div>
  {:else}
    <div class="picon" style="display:flex;align-items:center;justify-content:center;color:var(--text-faint)">
      <Icons name="radio" size={26} />
    </div>
    <div class="player-info">
      <div class="name" style="color:var(--text-faint)">{t("player.noStation")}</div>
      <div class="meta">{t("player.noStationHint")}</div>
    </div>
  {/if}

  {#if isRecPlayback && recSec > 0}
    <div class="ts-row rec-seek" title={t("player.seek")}>
      <span class="rec-seek-label">{fmtSeek(recPos)} / {fmtSeek(recSec)}</span>
      <input
        class="ts-slider"
        type="range"
        min="0"
        max={recSec}
        step="1"
        value={recPos}
        oninput={onSeekInput}
        onchange={onSeekChange}
      />
    </div>
  {/if}

  <div class="player-controls">
    <div class="vol-wrap">
      <button class="icon-btn vol-btn" onclick={toggleMute} title={player.muted ? t("player.soundOn") : t("player.mute")}>
        <Icons name={player.muted ? "mute" : "volume"} size={23} />
      </button>
      <input
        class="vol"
        class:muted={player.muted}
        style="--vol: {Math.round(player.volume * 100)}%"
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={player.volume}
        oninput={(e) => setVolume(Number(e.target.value))}
        title={t("player.volume")}
      />
    </div>

    {#if ts.enabled && hasStation && !isRecPlayback}
      <button
        class="icon-btn ts-toggle"
        class:on={tsOpen || ts.shiftMode}
        onclick={() => (tsOpen = !tsOpen)}
        title={tsOpen || ts.shiftMode
          ? t("player.tsHide")
          : t("player.tsShow")}
      >
        <Icons name="rewind" size={16} />
      </button>
    {/if}

    {#if showTsRow}
      <div class="ts-row" title={t("player.tsShow")}>
        <input
          class="ts-slider"
          type="range"
          min="0"
          max={Math.max(60, windowSec)}
          step="15"
          value={sliderVal ?? Math.max(60, windowSec)}
          oninput={onSliderInput}
          onchange={onSliderChange}
        />
        <button class="ts-live" class:on={!ts.shiftMode} onclick={goLive} title="Live">
          LIVE
        </button>
        {#if ts.buffering}
          <span class="ts-hint" title={t("player.tsBuffering")}>⏺</span>
        {/if}
      </div>
    {/if}

    {#if hasStation && !isRecPlayback}
      <button
        class="icon-btn rec-btn"
        class:recording={!!rec.id}
        disabled={recBusy}
        onclick={toggleRecord}
        title={rec.id ? t("player.recStop") : t("player.recStart")}
      >
        <Icons name={rec.id ? "stoprec" : "record"} size={18} />
      </button>
      {#if rec.id}
        <span class="rec-chip" title={t("player.recRunning")}>
          <span class="rec-dot"></span> REC {fmtRec(recSeconds)}
        </span>
      {/if}
    {/if}

    <button
      class="btn-play"
      disabled={!hasStation}
      onclick={() => player.station && playStation(player.station)}
      title={player.playing ? t("app.pause") : t("player.play")}
    >
      <Icons name={player.playing ? "pause" : "play"} size={22} />
    </button>

    {#if hasStation}
      <button class="icon-btn" onclick={stop} title={t("player.stop")}>
        <Icons name="x" size={19} />
      </button>
    {/if}
  </div>
</div>