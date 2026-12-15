<script>
  import Icons from "./Icons.svelte";
  import { t } from "../lib/i18n.svelte.js";

  let {
    view,
    favCount = 0,
    recCount = 0,
    onNav,
    onOpenSettings,
  } = $props();
</script>

<!-- Untere Navigationsleiste für schmale Screens (ersetzt die Sidebar).
     Wird nur gerendert, wenn mobile aktiv ist – Desktop bleibt unberührt. -->
<nav class="mobile-nav" aria-label={t("nav.mainNav")}>
  <button class="mnav-item" class:active={view.name === "home"} onclick={() => onNav("home")}>
    <Icons name="compass" size={20} />
    <span>{t("nav.discover")}</span>
  </button>
  <button class="mnav-item" class:active={view.name === "favorites"} onclick={() => onNav("favorites")}>
    <Icons name="star" size={20} />
    <span>{t("nav.favorites")}</span>
    {#if favCount > 0}<span class="mnav-badge">{favCount}</span>{/if}
  </button>
  <button class="mnav-item" class:active={view.name === "history"} onclick={() => onNav("history")}>
    <Icons name="clock" size={20} />
    <span>{t("nav.history")}</span>
  </button>
  <button class="mnav-item" class:active={view.name === "recordings"} onclick={() => onNav("recordings")}>
    <Icons name="record" size={20} />
    <span>{t("nav.recordings")}</span>
    {#if recCount > 0}<span class="mnav-badge">{recCount}</span>{/if}
  </button>
  <button class="mnav-item" onclick={onOpenSettings} title={t("nav.settings")}>
    <Icons name="settings" size={20} />
    <span>{t("nav.more")}</span>
  </button>
</nav>