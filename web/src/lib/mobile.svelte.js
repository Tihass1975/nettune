// Mobile-Erkennung über die Media Query (kein UA-Sniffing): dieselbe Codebasis
// passt sich strukturell an (Bottom-Navigation, vereinfachte Einstellungen).
// Alle Styles liegen zusätzlich in @media-Regeln, dadurch bleibt die Desktop-
// Darstellung byte-identisch unberührt.
const QUERY = "(max-width: 860px)";

const mql = window.matchMedia(QUERY);
const state = $state({ isMobile: mql.matches });
mql.addEventListener("change", (e) => {
  state.isMobile = e.matches;
});

export const mobile = state;