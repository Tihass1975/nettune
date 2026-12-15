<script>
  import { onMount } from "svelte";
  import Icons from "./Icons.svelte";
  import { api } from "../lib/api.js";
  import { theme, ACCENT_PRESETS, BG_PRESETS, CHIP_PRESETS, applyTheme, setBgImageUrl } from "../lib/theme.svelte.js";
  import { sleep, startSleep, cancelSleep, sleepLabel } from "../lib/sleep.svelte.js";
  import { ts, stopBuffer } from "../lib/timeshift.svelte.js";

  import { mobile } from "../lib/mobile.svelte.js";
  import { t, locale, fmtNum, LANGS, currentLang, setLang } from "../lib/i18n.svelte.js";
  import QRCode from "qrcode";

  let { onClose, isAdmin = false, currentUserId = null, onLogout = null } = $props();

  let uploading = $state(false);
  let bgError = $state(null);
  let bgKey = $state(Date.now()); // Cache-Buster für die Hintergrundbild-URL

  // Benutzerverwaltung (Sektion nur für Admins sichtbar)
  let users = $state(null);            // null = wird noch geladen
  let userError = $state(null);
  let confirmDeleteId = $state(null);
  let deletingId = $state(null);

  async function loadUsers() {
    if (!isAdmin) return;
    userError = null;
    try {
      const res = await api.adminUsers();
      users = res.users;
    } catch (e) {
      userError = e.message || t("settings.usersLoadFailed");
    }
  }

  async function deleteUser(id) {
    userError = null;
    deletingId = id;
    try {
      await api.adminDeleteUser(id);
      confirmDeleteId = null;
      await loadUsers();
    } catch (e) {
      userError = e.message || t("settings.deleteFailed");
    } finally {
      deletingId = null;
    }
  }

  // Backup & Wiederherstellung (Admin)
  let backupBusy = $state(false);
  let backupError = $state(null);
  let backupInfo = $state(null);

  function downloadBackup() {
    backupError = null;
    const a = document.createElement("a");
    a.href = "/api/admin/backup"; // Cookie-Session wird automatisch mitgeschickt
    a.click();
  }

  async function onRestoreFile(ev) {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    if (!window.confirm(t("settings.restoreConfirm"))) return;
    backupBusy = true;
    backupError = null;
    backupInfo = null;
    try {
      const data = JSON.parse(await file.text());
      const res = await fetch("/api/admin/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
      backupInfo = t("settings.restoreOk", {
        users: fmtNum(out.users),
        favorites: fmtNum(out.favorites),
        history: fmtNum(out.history),
      });
      await loadUsers();
    } catch (e) {
      backupError = e.message || t("settings.restoreFailed");
    } finally {
      backupBusy = false;
    }
  }

  function fmtDate(s) {
    if (!s) return "–";
    const d = new Date(String(s).includes("T") ? s : String(s).replace(" ", "T") + "Z");
    return isNaN(d) ? "–" : d.toLocaleDateString(locale(), { dateStyle: "medium" });
  }

  // Sleep-Timer
  const SLEEP_PRESETS = [15, 30, 45, 60, 90];
  let customMinutes = $state("");

  // Aufnahmen: nur das Zielverzeichnis; die Aufnahmen-Liste lebt in der Sidebar-View
  let recDir = $state("/data/recordings");
  let recDirDirty = $state(false);
  let recError = $state(null);
  let recInfo = $state(null);

  async function loadRecDir() {
    recError = null;
    try {
      const { settings } = await api.settings();
      if (settings.record_dir !== undefined) {
        recDir = settings.record_dir;
        recDirDirty = false;
      }
    } catch (e) {
      recError = e.message || t("settings.loadFailed");
    }
  }

  async function saveRecordDir() {
    recError = null;
    try {
      await api.saveSettings({ record_dir: recDir });
      recInfo = t("settings.pathSaved");
      recDirDirty = false;
    } catch (e) {
      recError = e.message || t("settings.saveFailed");
    }
  }

  // Favoriten: Import/Export (pro Benutzer, Merge beim Import)
  let favError = $state(null);
  let favInfo = $state(null);

  function exportFavorites() {
    favError = null;
    favInfo = null;
    const a = document.createElement("a");
    a.href = "/api/favorites/export";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function onImportFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    favError = null;
    favInfo = null;
    try {
      const data = JSON.parse(await file.text());
      const r = await api.importFavorites(data);
      favInfo = t("settings.importResult", { imported: r.imported, skipped: r.skipped });
      window.dispatchEvent(new Event("wr-favorites-changed"));
    } catch (err) {
      favError = err instanceof SyntaxError
        ? t("settings.badJson")
        : (err.message || t("settings.importFailed"));
    } finally {
      e.target.value = "";
    }
  }

  onMount(() => {
    // Falls beim Öffnen schon ein Bild aktiv ist, Vorschau anzeigen
    if (theme.bgActive) bgKey = Date.now();
    loadRecDir();
    loadUsers();
    QRCode.toDataURL(lanUrl, { margin: 1, width: 240, color: { dark: "#101418", light: "#ffffff" } })
      .then((d) => { qrData = d; })
      .catch(() => {});
  });

  // Für die Farbschema-Schaltflächen: dunkle Flächenfarben aufhellen und
  // kräftigen, damit sie als Buttons sichtbar sind (wie die Akzentfarben).
  // Betrifft nur die Anzeige – angewendet wird weiterhin die echte Farbe.
  function hslToHex(h, s, l) {
    let r, g, b;
    if (s === 0) {
      r = g = b = l;
    } else {
      const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, "0");
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  function vivid(hex) {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || "");
    if (!m) return hex;
    let [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      const l = (max + min) / 2;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    // heller + gesättigter, damit der Button trägt
    return hslToHex(h, Math.max(s, 0.55), 0.62);
  }

  const activePreset = $derived(
    ACCENT_PRESETS.findIndex((p) => p.accent.toLowerCase() === theme.accent.toLowerCase())
  );

  const activeScheme = $derived(
    BG_PRESETS.findIndex(
      (p) =>
        p.bg.toLowerCase() === theme.bgColor.toLowerCase() &&
        p.sidebar.toLowerCase() === theme.sidebarColor.toLowerCase() &&
        p.bg.toLowerCase() === theme.topbarColor.toLowerCase() &&
        p.sidebar.toLowerCase() === theme.playerColor.toLowerCase()
    )
  );

  async function pickAccent(hex) {
    theme.accent = hex;
    applyTheme();
  }

  const activeChipPreset = $derived(
    CHIP_PRESETS.findIndex((p) => p.color.toLowerCase() === (theme.chipBg || "").toLowerCase())
  );
  const chipIsCustom = $derived(!!theme.chipBg && activeChipPreset === -1);

  function pickChip(color) {
    theme.chipBg = color;
    applyTheme();
  }

  function pickScheme(p) {
    theme.bgColor = p.bg;
    theme.sidebarColor = p.sidebar;
    theme.topbarColor = p.bg;
    theme.playerColor = p.sidebar;
    applyTheme();
  }

  // Ein Flächenfarbton etwas aufhellen (für Sidebar/Player aus einer Basisfarbe)
  function lift(hex) {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || "");
    if (!m) return hex;
    const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      const l = (max + min) / 2;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
      return hslToHex(h, s, Math.min(l + 0.07, 0.92));
    }
    return hslToHex(0, 0, Math.min((max + min) / 2 + 0.07, 0.92));
  }

  // Pipette fürs Farbschema: aus einer Basisfarbe ein komplettes Schema ableiten
  function pickSchemeFromBase(hex) {
    theme.bgColor = hex;
    theme.topbarColor = hex;
    theme.sidebarColor = lift(hex);
    theme.playerColor = lift(hex);
    applyTheme();
  }

  function resetColors() {
    theme.bgColor = "#0e1116";
    theme.sidebarColor = "#151a22";
    theme.topbarColor = "#0e1116";
    theme.playerColor = "#151a22";
    applyTheme();
  }

  async function onUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    bgError = null;
    
    if (file.size > 8 * 1024 * 1024) { bgError = t("settings.bgTooLarge"); return; }
    uploading = true;
    try {
      await api.uploadBackground(file);
      theme.bgActive = true;
      bgKey = Date.now();
      setBgImageUrl(`/api/settings/background?t=${bgKey}`);
      applyTheme();
      
    } catch (err) {
      bgError = err.message || t("settings.uploadFailed");
    } finally {
      uploading = false;
    }
  }

  // LAN-Zugang: QR-Code mit dem aktuellen Link
  const lanUrl = window.location.origin;
  let qrData = $state("");
  let copied = $state(false);

  async function copyLan() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lanUrl);
      } else {
        const ta = document.createElement("textarea");
        ta.value = lanUrl;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      copied = true;
      setTimeout(() => { copied = false; }, 2000);
    } catch { /* egal */ }
  }

  // Sprachauswahl: sofort übernehmen und pro Benutzer persistieren
  async function onLanguageChange(code) {
    setLang(code);
    try { await api.saveSettings({ ui_language: code }); } catch { /* UI wirkt trotzdem */ }
  }

  async function removeBg() {
    try { await api.removeBackground(); } catch { /* war vielleicht schon weg */ }
    theme.bgActive = false;
    setBgImageUrl(null);
    applyTheme();
    
  }
</script>

<div class="overlay" onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
  <div class="panel" role="dialog" aria-label={t("settings.title")}>
    <div class="head">
      <h2><Icons name="settings" size={20} /> {t("settings.title")}</h2>
      <button class="close" onclick={onClose} title={t("settings.close")}><Icons name="x" size={18} /></button>
    </div>

    <div class="body">
      <!-- ---------------------------------------------------- Sprache -->
      <section>
        <h3>{t("settings.language")} <small>{t("settings.langSmall")}</small></h3>
        <select
          class="select"
          style="width:100%"
          value={currentLang()}
          onchange={(e) => onLanguageChange(e.target.value)}
        >
          {#each LANGS as l (l.code)}
            <option value={l.code}>{l.name}</option>
          {/each}
        </select>
        <p class="hint">{t("settings.langHint")}</p>
      </section>

      <!-- ---------------------------------------------------- LAN-Zugang -->
      <section>
        <h3><Icons name="qr" size={14} /> {t("settings.lanTitle")}</h3>
        <div class="lan-row">
          {#if qrData}<img class="qr-img" src={qrData} alt="QR-Code" />{/if}
          <div class="lan-text">
            <div class="lan-url">{lanUrl}</div>
            <button class="upload-btn" onclick={copyLan}>
              {copied ? "✓ " + t("settings.copied") : t("settings.copy")}
            </button>
          </div>
        </div>
        <p class="hint">{t("settings.lanHint")}</p>
      </section>

      <!-- ---------------------------------------------------- Farbschema -->
      <section>
        <h3>{t("settings.scheme")} <small>{t("settings.schemeSmall")}</small></h3>
        <div class="swatches">
          {#each BG_PRESETS as p, i (p.name)}
            <button
              class="swatch scheme"
              class:active={activeScheme === i}
              style="--bg1:{vivid(p.bg)}; --bg2:{vivid(p.sidebar)}"
              title={p.name}
              onclick={() => pickScheme(p)}
            >
              {#if activeScheme === i}<span class="check">✓</span>{/if}
            </button>
          {/each}
          {#if !mobile.isMobile}
            <label class="swatch custom" class:active={activeScheme === -1} title={t("settings.customScheme")}>
              <input
                type="color"
                value={theme.bgColor}
                oninput={(e) => pickSchemeFromBase(e.target.value)}
              />
              <Icons name="pipette" size={17} />
            </label>
          {/if}
        </div>
        {#if !mobile.isMobile}
          <label class="row">
            <span>{t("settings.bg")}</span>
            <input type="color" class="color-input" value={theme.bgColor}
                   oninput={(e) => { theme.bgColor = e.target.value; applyTheme(); }} />
          </label>
          <label class="row">
            <span>{t("settings.sidebar")}</span>
            <input type="color" class="color-input" value={theme.sidebarColor}
                   oninput={(e) => { theme.sidebarColor = e.target.value; applyTheme(); }} />
          </label>
          <label class="row">
            <span>{t("settings.topbar")}</span>
            <input type="color" class="color-input" value={theme.topbarColor}
                   oninput={(e) => { theme.topbarColor = e.target.value; applyTheme(); }} />
          </label>
          <label class="row">
            <span>{t("settings.playerBar")} <small>{t("settings.playerBarSmall")}</small></span>
            <input type="color" class="color-input" value={theme.playerColor}
                   oninput={(e) => { theme.playerColor = e.target.value; applyTheme(); }} />
          </label>
          <button class="btn-ghost small" onclick={resetColors}>{t("settings.defaultColors")}</button>
        {/if}
      </section>

      <!-- ---------------------------------------------------- Farben -->
      <section>
        <h3>{t("settings.accent")}</h3>
        <div class="swatches">
          {#each ACCENT_PRESETS as p, i (p.accent)}
            <button
              class="swatch"
              class:active={activePreset === i}
              style="--sw:{p.accent}"
              title={p.name}
              onclick={() => pickAccent(p.accent)}
            >
              {#if activePreset === i}<span class="check">✓</span>{/if}
            </button>
          {/each}
          {#if !mobile.isMobile}
            <label class="swatch custom" class:active={activePreset === -1} title={t("settings.customColor")}>
              <input
                type="color"
                value={theme.accent}
                oninput={(e) => pickAccent(e.target.value)}
              />
              <Icons name="pipette" size={17} />
            </label>
          {/if}
        </div>
      </section>

      <!-- ---------------------------------------------------- Chip-Hintergrund -->
      <section>
        <h3>{t("settings.chipTitle")} <small>{t("settings.chipSmall")}</small></h3>
        <div class="swatches">
          {#each CHIP_PRESETS as p (p.color)}
            <button
              class="swatch chip"
              class:active={activeChipPreset !== -1 && CHIP_PRESETS[activeChipPreset].color === p.color}
              style="background:{p.color}"
              title={p.name}
              onclick={() => pickChip(p.color)}
            >
              {#if activeChipPreset !== -1 && CHIP_PRESETS[activeChipPreset].color === p.color}<span class="check">✓</span>{/if}
            </button>
          {/each}
          <label class="swatch custom" class:active={chipIsCustom} title={t("settings.customColor")} style="background:{theme.chipBg || 'var(--bg-card)'}">
            <input
              type="color"
              value={theme.chipBg || "#151a22"}
              oninput={(e) => pickChip(e.target.value)}
            />
            <Icons name="pipette" size={17} />
          </label>
        </div>
        {#if theme.chipBg}
          <button class="btn-ghost small" onclick={() => pickChip("")}>{t("settings.chipReset")}</button>
        {/if}
      </section>

      <!-- ---------------------------------------------------- Glas -->
      <section>
        <h3>{t("settings.glass")} <small>{t("settings.glassSmall")}</small></h3>
        <label class="row">
          <span>{t("settings.enabled")}</span>
          <input type="checkbox" checked={theme.glass} onchange={(e) => { theme.glass = e.target.checked; applyTheme(); }} />
        </label>
        {#if !mobile.isMobile}
          <label class="row">
            <span>{t("settings.blur", { n: theme.glassBlur })}</span>
            <input type="range" min="0" max="30" step="1" bind:value={theme.glassBlur}
                   oninput={() => applyTheme()} disabled={!theme.glass} />
          </label>
          <label class="row">
            <span>{t("settings.opacity", { n: Math.round(theme.glassOpacity * 100) })}</span>
            <input type="range" min="0" max="1" step="0.05" bind:value={theme.glassOpacity}
                   oninput={() => applyTheme()} disabled={!theme.glass} />
          </label>
          <label class="row">
            <span>{t("settings.color")}</span>
            <input type="color" class="color-input" value={theme.glassTint}
                   oninput={(e) => { theme.glassTint = e.target.value; applyTheme(); }} disabled={!theme.glass} />
          </label>
        {/if}
      </section>

      <!-- ---------------------------------------------------- Hintergrund (mobil vereinfacht: nur Desktop) -->
      {#if !mobile.isMobile}
      <section>
        <h3>{t("settings.bgImage")}</h3>

        {#if theme.bgActive}
          <div class="bg-preview" style="--u:url('/api/settings/background?t={bgKey}')">
            <span class="bg-hint">{t("settings.bgActive")}</span>
          </div>
        {/if}

        <label class="upload-btn">
          <Icons name="upload" size={16} />
          {uploading ? t("settings.uploading") : theme.bgActive ? t("settings.replaceImage") : t("settings.uploadImage")}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif"
                 onchange={onUpload} disabled={uploading} hidden />
        </label>

        {#if theme.bgActive}
          <label class="row">
            <span>{t("settings.enabled")}</span>
            <input type="checkbox" checked={theme.bgActive} onchange={(e) => { theme.bgActive = e.target.checked; applyTheme(); }} />
          </label>
          <label class="row">
            <span>{t("settings.bgDim", { n: Math.round(theme.bgDim * 100) })}</span>
            <input type="range" min="0" max="0.9" step="0.05" bind:value={theme.bgDim}
                   oninput={() => applyTheme()} />
          </label>
          <label class="row">
            <span>{t("settings.blur", { n: theme.bgBlur })}</span>
            <input type="range" min="0" max="20" step="1" bind:value={theme.bgBlur}
                   oninput={() => applyTheme()} />
          </label>
          <button class="danger-btn" onclick={removeBg}>{t("settings.removeBg")}</button>
        {/if}

        {#if bgError}<div class="error">⚠️ {bgError}</div>{/if}
        <p class="hint">{t("settings.bgHint")}</p>
      </section>
      {/if}

      <!-- ---------------------------------------------------- Sleep-Timer -->
      <section>
        <h3><Icons name="moon" size={14} /> {t("settings.sleep")}</h3>
        {#if sleep.active}
          <p class="hint" style="margin-top:0">
            {t("settings.sleepRunningPre")} <strong>{sleepLabel()}</strong> {t("settings.sleepRunningPost", { min: sleep.minutes })}
          </p>
          <button class="danger-btn" onclick={cancelSleep}>{t("settings.cancelSleep")}</button>
        {:else}
          <div class="chip-row">
            {#each SLEEP_PRESETS as m (m)}
              <button
                class="chip"
                class:active={sleep.minutes === m && customMinutes === ""}
                onclick={() => { sleep.minutes = m; customMinutes = ""; }}
              >
                {t("settings.min", { m })}
              </button>
            {/each}
          </div>
          <label class="row">
            <span>{t("settings.customDuration")}</span>
            <input
              class="num-input"
              type="number"
              min="1"
              max="240"
              placeholder={t("settings.customPlaceholder")}
              bind:value={customMinutes}
              oninput={() => { const m = Number(customMinutes); if (m > 0) sleep.minutes = Math.min(240, m); }}
            />
          </label>
          <button class="upload-btn" onclick={() => startSleep(customMinutes ? Number(customMinutes) : sleep.minutes)}>
            <Icons name="moon" size={15} /> {t("settings.startSleep", { m: sleep.minutes })}
          </button>
          <p class="hint">{t("settings.sleepHint")}</p>
        {/if}
      </section>

      <!-- ---------------------------------------------------- Time-Shift -->
      <section>
        <h3><Icons name="rewind" size={14} /> {t("settings.timeshift")} <small>{t("settings.timeshiftSmall")}</small></h3>
        <label class="row">
          <span>{t("settings.bufferInBrowser")} <small>{t("settings.bufferSmall")}</small></span>
          <input
            type="checkbox"
            checked={ts.enabled}
            onchange={(e) => {
              ts.enabled = e.target.checked;
              api.saveSettings({ timeshift_enabled: e.target.checked ? "1" : "0" }).catch(() => {});
              if (!e.target.checked) stopBuffer();
            }}
          />
        </label>
        <label class="row">
          <span>{t("settings.bufferSize")}</span>
          <select
            class="select"
            value={ts.minutes}
            onchange={(e) => {
              ts.minutes = Number(e.target.value);
              api.saveSettings({ timeshift_minutes: String(ts.minutes) }).catch(() => {});
            }}
          >
            {#each [10, 15, 30, 60, 90, 120] as m (m)}
              <option value={m}>{t("settings.minutes", { m })}</option>
            {/each}
          </select>
        </label>
        <p class="hint">{t("settings.tsHint")}</p>
      </section>

      <!-- ---------------------------------------------------- Aufnahmen -->
      <section>
        <h3><Icons name="record" size={13} /> {t("settings.recTitle")} <small>{t("settings.recSmall")}</small></h3>
        <label class="row">
          <span>{t("settings.targetDir")} <small>{t("settings.targetDirSmall")}</small></span>
        </label>
        <div class="dir-row">
          <input
            class="text-input"
            type="text"
            bind:value={recDir}
            oninput={() => { recDirDirty = true; recInfo = null; }}
            placeholder="/data/recordings"
          />
          <button class="upload-btn" disabled={!recDirDirty} onclick={saveRecordDir}>{t("settings.save")}</button>
        </div>
        {#if recInfo}<p class="hint" style="color:var(--accent)">✓ {recInfo}</p>{/if}
        <p class="hint">{mobile.isMobile ? t("settings.recHintBottom") : t("settings.recHintSide")}</p>
        {#if recError}<div class="error">⚠️ {recError}</div>{/if}
        <p class="hint">{t("settings.recDirHint")}</p>
      </section>

      <!-- ---------------------------------------------------- Favoriten -->
      <section>
        <h3>{t("settings.favTitle")} <small>{t("settings.favSmall")}</small></h3>
        <div class="fav-actions">
          <button class="upload-btn" onclick={exportFavorites} title={t("settings.exportTitle")}>
            <Icons name="download" size={16} /> {t("settings.exportBtn")}
          </button>
          <label class="upload-btn" title={t("settings.importTitle")}>
            <Icons name="upload" size={16} /> {t("settings.importBtn")}
            <input type="file" accept=".json,application/json" onchange={onImportFile} hidden />
          </label>
        </div>
        {#if favError}<div class="error">⚠️ {favError}</div>{/if}
        {#if favInfo}<p class="hint">{favInfo}</p>{/if}
        <p class="hint">{t("settings.favHint")}</p>
      </section>

      <!-- ---------------------------------------------------- Benutzerverwaltung (Admin) -->
      {#if isAdmin}
        <section>
          <h3>{t("settings.users")} <small>{t("settings.usersSmall")}</small></h3>
          {#if userError}<div class="error">⚠️ {userError}</div>{/if}
          {#if users === null}
            <p class="hint">{t("settings.usersLoading")}</p>
          {:else}
            <ul class="user-list">
              {#each users as u (u.id)}
                <li class="user-row">
                  <div class="user-info">
                    <div class="user-main">
                      <span class="user-name">
                        {u.username}{#if u.id === currentUserId} <small>{t("settings.you")}</small>{/if}
                      </span>
                      <span class="role-chip" class:admin={u.is_admin}>
                        {u.is_admin ? t("settings.roleAdmin") : t("settings.roleUser")}
                      </span>
                    </div>
                    <div class="user-meta">
                      <span>{t("settings.since", { date: fmtDate(u.created_at) })}</span>
                      <span>· {t("settings.favCount", { n: fmtNum(u.fav_count) })}</span>
                      {#if u.rec_count}<span>· {t("settings.recCount", { n: fmtNum(u.rec_count) })}</span>{/if}
                    </div>
                  </div>
                  {#if u.id !== currentUserId}
                    {#if confirmDeleteId === u.id}
                      <div class="confirm-row">
                        <button
                          class="danger-btn small"
                          disabled={deletingId === u.id}
                          onclick={() => deleteUser(u.id)}
                        >
                          {deletingId === u.id ? t("settings.deleting") : t("settings.confirmDelete")}
                        </button>
                        <button class="btn-ghost small" onclick={() => { confirmDeleteId = null; }}>
                          {t("settings.cancel")}
                        </button>
                      </div>
                    {:else}
                      <button class="icon-btn" title={t("settings.deleteAccount")} onclick={() => { confirmDeleteId = u.id; }}>
                        <Icons name="trash" size={15} />
                      </button>
                    {/if}
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
          <p class="hint">{t("settings.deleteHint")}</p>
        </section>

        <!-- ---------------------------------------------------- Backup & Wiederherstellung (Admin) -->
        <section>
          <h3>{t("settings.backupTitle")}</h3>
          <p class="hint">{t("settings.backupHint")}</p>
          {#if backupError}<div class="error">⚠️ {backupError}</div>{/if}
          {#if backupInfo}<p class="hint">✓ {backupInfo}</p>{/if}
          <div class="fav-actions">
            <button class="upload-btn" disabled={backupBusy} onclick={downloadBackup} title={t("settings.backupHint")}>
              <Icons name="download" size={16} /> {t("settings.backupBtn")}
            </button>
            <label class="upload-btn" title={t("settings.restoreHint")}>
              <Icons name="upload" size={16} /> {t("settings.restoreBtn")}
              <input type="file" accept=".json,application/json" onchange={onRestoreFile} hidden disabled={backupBusy} />
            </label>
          </div>
          <p class="hint">{t("settings.restoreWarn")}</p>
        </section>
      {/if}

      {#if mobile.isMobile && onLogout}
        <section>
          <button class="btn-ghost" style="width:100%" onclick={onLogout}>{t("nav.logout")}</button>
        </section>
      {/if}
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    /* kein Blur, keine Abdunkelung: Farben sollen sich live und ungetrübt zeigen */
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 60;
    padding: 20px;
  }
  .panel {
    width: 100%;
    max-width: 480px;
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
  .body { overflow-y: auto; padding: 18px 20px 24px; display: flex; flex-direction: column; gap: 22px; }
  section h3 { margin: 0 0 10px; font-size: 13.5px; text-transform: uppercase; letter-spacing: 0.8px; color: var(--text-dim); }
  section h3 small { text-transform: none; letter-spacing: 0; font-weight: 400; color: var(--text-faint); }

  .swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(44px, 1fr)); gap: 10px; }
  .swatch {
    position: relative;
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--sw, var(--bg-card));
    border: 2px solid transparent;
    cursor: pointer;
    display: grid;
    place-items: center;
    transition: transform 0.1s;
  }
  .swatch:hover { transform: scale(1.08); }
  .swatch.active { border-color: var(--text); box-shadow: 0 0 0 2px var(--bg-soft) inset; }
  /* dunkle Presets (Chip-Hintergrund) brauchen einen hellen Rand, um sichtbar zu sein */
  .swatch.chip { border-color: rgb(255 255 255 / 0.35); }
  .swatch .check {
    position: absolute;
    top: -4px; right: -4px;
    width: 18px; height: 18px;
    border-radius: 50%;
    background: var(--text);
    color: var(--bg);
    font-size: 11px;
    font-weight: 700;
    display: grid;
    place-items: center;
  }
  .swatch.custom {
    background: var(--bg-card);
    border: 2px dashed var(--text-faint);
    color: var(--text-dim);
  }
  .swatch.custom input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .swatch.custom.active { border-color: var(--text); color: var(--text); }

  /* Farbschema-Swatches: obere Hälfte Grundfarbe, untere Hälfte Sidebar-Farbe
     (heller/kräftiger aufbereitet, damit die Buttons sichtbar bleiben) */
  .swatch.scheme {
    background: linear-gradient(180deg, var(--bg1) 0 50%, var(--bg2) 50% 100%);
    border: 2px solid rgba(255, 255, 255, 0.3);
    box-shadow: 0 1px 6px rgba(0, 0, 0, 0.45);
  }
  .swatch.scheme.active { border-color: var(--text); }

  .btn-ghost.small {
    margin-top: 8px;
    padding: 6px 12px;
    font-size: 12.5px;
    width: fit-content;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 7px 0;
    font-size: 13.5px;
    color: var(--text-dim);
  }
  .row > span:first-child { flex: 1; }
  .row small { color: var(--text-faint); font-size: 11px; }
  .row input[type="range"] { width: 160px; accent-color: var(--accent); }
  .row input[type="checkbox"] { width: 18px; height: 18px; accent-color: var(--accent); }
  .color-input { width: 42px; height: 28px; border: 1px solid var(--border); border-radius: 8px; background: none; padding: 2px; cursor: pointer; }

  .bg-preview {
    height: 90px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background-image: var(--u);
    background-size: cover;
    background-position: center;
    margin-bottom: 10px;
    position: relative;
  }
  .bg-hint {
    position: absolute;
    right: 8px; bottom: 8px;
    background: rgba(0,0,0,0.6);
    color: #fff;
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 999px;
  }
  .upload-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 9px 14px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--bg-card);
    color: var(--text);
    font-size: 13.5px;
    cursor: pointer;
    width: fit-content;
  }
  .upload-btn:hover { border-color: var(--accent); color: var(--accent); }
  .fav-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
  .fav-actions .upload-btn { border-style: solid; }
  .danger-btn {
    margin-top: 8px;
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid rgba(229, 83, 75, 0.4);
    color: var(--danger);
    font-size: 13px;
    cursor: pointer;
    width: fit-content;
  }
  .danger-btn:hover { background: rgba(229, 83, 75, 0.12); }
  .error {
    background: rgba(255, 90, 90, 0.12);
    border: 1px solid rgba(255, 90, 90, 0.35);
    color: #ff8a8a;
    border-radius: 10px;
    padding: 8px 12px;
    font-size: 13px;
    margin-top: 8px;
  }
  .hint { color: var(--text-faint); font-size: 12px; margin: 8px 0 0; }

  /* LAN-Zugang (QR-Code) */
  .lan-row { display: flex; gap: 14px; align-items: center; }
  .qr-img {
    width: 128px;
    height: 128px;
    border-radius: 10px;
    background: #fff;
    padding: 5px;
    flex: none;
  }
  .lan-text { min-width: 0; }
  .lan-url {
    font-size: 13px;
    color: var(--text);
    word-break: break-all;
    margin-bottom: 8px;
  }

  /* Sleep-Timer */
  .chip-row { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
  .chip {
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-card);
    color: var(--text-dim);
    font-size: 12.5px;
    cursor: pointer;
  }
  .chip.active { border-color: var(--accent); color: var(--accent); }
  .num-input, .text-input, .select {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 8px;
    color: var(--text);
    font-size: 13px;
    padding: 6px 9px;
  }
  .num-input { width: 110px; }
  .select { width: 160px; }
  .dir-row { display: flex; gap: 8px; align-items: center; }
  .text-input { flex: 1; min-width: 0; }

  /* Benutzerverwaltung */
  .user-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .user-row {
    display: flex;
    align-items: center;
    gap: 10px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--bg-card);
    padding: 8px 10px;
  }
  .user-info { flex: 1; min-width: 0; }
  .user-main { display: flex; align-items: center; gap: 8px; }
  .user-name { font-size: 13.5px; font-weight: 600; color: var(--text); }
  .user-name small { color: var(--text-faint); font-weight: 400; }
  .role-chip {
    font-size: 10.5px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--text-dim);
  }
  .role-chip.admin { border-color: var(--accent); color: var(--accent); }
  .user-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    font-size: 11.5px;
    color: var(--text-faint);
    margin-top: 2px;
  }
  .icon-btn {
    padding: 7px;
    border-radius: 8px;
    color: var(--text-faint);
    border: 1px solid transparent;
    display: flex;
  }
  .icon-btn:hover { color: var(--danger); border-color: rgba(229, 83, 75, 0.4); background: rgba(229, 83, 75, 0.1); }
  .confirm-row { display: flex; align-items: center; gap: 6px; }
  .confirm-row .danger-btn, .confirm-row .btn-ghost { margin-top: 0; padding: 6px 10px; font-size: 12px; }


</style>