<script>
  // NetTune-Signal-Logo (flach): Netz-Knoten + Play-Dreieck + Sendebögen.
  // Passt sich dem Farbschema an: Tinte = currentColor (über .logo gesetzt),
  // Bogen = var(--accent). Hintergrund bleibt transparent.
  let { size = 36 } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 96 96" aria-hidden="true" focusable="false">
  <g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
    <!-- Netz-Linien (auf Ringkante gekürzt) -->
    <path d="M39.1 25.1 L26.9 34.9 M23 44.5 V51.5 M26.9 61.1 L39.1 70.9" />
    <!-- Stiele zu Play-Dreieck -->
    <path d="M43 28.5 V38 M43 67.5 V58 M29 58 H39.5 M29 38 H39.5" />
    <!-- Play-Dreieck -->
    <path d="M43 38 L59 48 L43 58 Z" stroke-width="4" />
    <!-- Knoten-Ringe -->
    <circle cx="43" cy="22" r="4.5" />
    <circle cx="23" cy="38" r="4.5" />
    <circle cx="23" cy="58" r="4.5" />
    <circle cx="43" cy="74" r="4.5" />
  </g>
  <!-- Sendebögen in Akzentfarbe -->
  <path
    d="M54.6 37.4 A12 12 0 0 1 54.6 58.6 M57.9 31.2 A19 19 0 0 1 57.9 64.8 M61.2 25 A26 26 0 0 1 61.2 71"
    fill="none"
    stroke="var(--accent)"
    stroke-width="4"
    stroke-linecap="round"
  />
</svg>