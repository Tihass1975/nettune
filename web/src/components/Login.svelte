<script>
  import { api } from "../lib/api.js";
  import BrandLogo from "./BrandLogo.svelte";
  import { t } from "../lib/i18n.svelte.js";

  let { onAuth } = $props();

  let mode = $state("login"); // login | register
  let username = $state("");
  let password = $state("");
  let repeat = $state("");
  let error = $state(null);
  let busy = $state(false);
  let needsConfirm = $state(false);

  async function submit() {
    error = null;
    const name = username.trim();
    if (!name || !password) { error = t("login.errMissing"); return; }
    if (mode === "register") {
      if (password.length < 8) { error = t("login.errShort"); return; }
      if (needsConfirm && password !== repeat) { error = t("login.errMismatch"); return; }
    }
    busy = true;
    try {
      const data = mode === "register"
        ? await api.register(name, password)
        : await api.login(name, password);
      onAuth(data.user, { claimedLegacy: !!data.claimedLegacy });
    } catch (err) {
      // Bei unklarem Fehler (z. B. verlorene Antwort nach erfolgreichem Anlegen):
      // Bestätigung anfordern statt blind erneut registrieren
      if (mode === "register" && /HTTP/.test(err.message)) {
        needsConfirm = true;
        error = t("login.errUnclear");
      } else {
        error = err.message || t("login.errFailed");
      }
    } finally {
      busy = false;
    }
  }

  function onKeydown(e) {
    if (e.key === "Enter") submit();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="login-wrap">
  <form class="login-card" onsubmit={(e) => { e.preventDefault(); submit(); }}>
    <div class="brand">
      <BrandLogo size={56} />
      <h1>NetTune</h1>
    </div>

    <p class="hint">
      {mode === "register" ? t("login.registerHint") : t("login.loginHint")}
    </p>

    <label>
      {t("login.username")}
      <input type="text" bind:value={username} autocomplete="username" autofocus />
    </label>

    <label>
      {t("login.password")}
      <input type="password" bind:value={password} autocomplete={mode === "register" ? "new-password" : "current-password"} />
    </label>

    {#if mode === "register"}
      <label>
        {t("login.repeat")}
        <input type="password" bind:value={repeat} autocomplete="new-password" />
      </label>
    {/if}

    {#if error}
      <div class="error">⚠️ {error}</div>
    {/if}

    <button class="primary" type="submit" disabled={busy}>
      {busy ? t("login.busy") : mode === "register" ? t("login.register") : t("login.login")}
    </button>

    <button class="link" type="button" onclick={() => { mode = mode === "login" ? "register" : "login"; error = null; needsConfirm = false; repeat = ""; }}>
      {mode === "login" ? t("login.toRegister") : t("login.toLogin")}
    </button>
  </form>
</div>

<style>
  .login-wrap {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg);
    padding: 20px;
    z-index: 50;
  }
  .login-card {
    width: 100%;
    max-width: 380px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 28px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .brand { display: flex; flex-direction: row; align-items: center; gap: 14px; justify-content: center; }
  .brand svg { color: var(--text); }
  .brand h1 { margin: 0; font-size: 30px; }
  .hint { margin: 0; color: var(--text-dim); font-size: 13.5px; text-align: center; }
  label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--text-dim); }
  input {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 10px;
    color: var(--text);
    padding: 10px 12px;
    font-size: 14px;
    outline: none;
  }
  input:focus { border-color: var(--accent); }
  .error {
    background: rgba(255, 90, 90, 0.12);
    border: 1px solid rgba(255, 90, 90, 0.35);
    color: #ff8a8a;
    border-radius: 10px;
    padding: 8px 12px;
    font-size: 13px;
  }
  button.primary {
    background: var(--accent);
    color: #1a1206;
    border: none;
    border-radius: 10px;
    padding: 11px;
    font-size: 14.5px;
    font-weight: 700;
    cursor: pointer;
  }
  button.primary:disabled { opacity: 0.6; cursor: default; }
  button.link {
    background: none;
    border: none;
    color: var(--text-dim);
    font-size: 13px;
    cursor: pointer;
    text-decoration: underline;
  }
  button.link:hover { color: var(--text); }
</style>