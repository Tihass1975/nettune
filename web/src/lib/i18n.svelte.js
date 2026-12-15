// i18n-Laufzeit: Sprachauswahl pro Benutzer, Übersetzung über t().
// Standard: Englisch. Fallback-Kette: aktuelle Sprache → Deutsch → Schlüssel.
import { api } from "./api.js";
import de from "./i18n/de.js";
import en from "./i18n/en.js";
import fr from "./i18n/fr.js";
import nl from "./i18n/nl.js";
import bg from "./i18n/bg.js";
import hr from "./i18n/hr.js";
import el from "./i18n/el.js";
import cs from "./i18n/cs.js";
import da from "./i18n/da.js";
import et from "./i18n/et.js";
import fi from "./i18n/fi.js";
import it from "./i18n/it.js";
import lv from "./i18n/lv.js";
import lt from "./i18n/lt.js";
import lb from "./i18n/lb.js";
import mt from "./i18n/mt.js";
import pl from "./i18n/pl.js";
import pt from "./i18n/pt.js";
import ro from "./i18n/ro.js";
import sk from "./i18n/sk.js";
import sl from "./i18n/sl.js";
import es from "./i18n/es.js";
import sv from "./i18n/sv.js";
import ga from "./i18n/ga.js";

// Alle Amtssprachen der EU-Länder (distinct) – in nativer Schreibweise.
export const LANGS = [
  { code: "de", name: "Deutsch" },
  { code: "en", name: "English" },
  { code: "fr", name: "Français" },
  { code: "nl", name: "Nederlands" },
  { code: "bg", name: "Български" },
  { code: "hr", name: "Hrvatski" },
  { code: "el", name: "Ελληνικά" },
  { code: "cs", name: "Čeština" },
  { code: "da", name: "Dansk" },
  { code: "et", name: "Eesti" },
  { code: "fi", name: "Suomi" },
  { code: "it", name: "Italiano" },
  { code: "lv", name: "Latviešu" },
  { code: "lt", name: "Lietuvių" },
  { code: "lb", name: "Lëtzebuergesch" },
  { code: "mt", name: "Malti" },
  { code: "pl", name: "Polski" },
  { code: "pt", name: "Português" },
  { code: "ro", name: "Română" },
  { code: "sk", name: "Slovenčina" },
  { code: "sl", name: "Slovenščina" },
  { code: "es", name: "Español" },
  { code: "sv", name: "Svenska" },
  { code: "ga", name: "Gaeilge" },
];

const CATALOGS = {
  de, en, fr, nl, bg, hr, el, cs, da, et, fi, it, lv, lt, lb, mt,
  pl, pt, ro, sk, sl, es, sv, ga,
};

let lang = $state("en");

export function currentLang() {
  return lang;
}

export function setLang(code) {
  lang = CATALOGS[code] ? code : "en";
  try {
    document.documentElement.lang = lang;
  } catch { /* kein DOM – egal */ }
}

/** Lädt die im Benutzerkonto gespeicherte Sprache vom Server. */
export async function initI18n() {
  try {
    const { settings } = await api.settings();
    setLang(settings.ui_language || "en");
  } catch {
    setLang("en");
  }
}

/** BCP-47-Locale für Datum/ZAhl-Formatierung (Deutsch → de-DE). */
export function locale() {
  return lang === "de" ? "de-DE" : lang;
}

export function fmtDate(d, opts) {
  return d.toLocaleDateString(locale(), opts);
}

export function fmtDateTime(d, opts) {
  return d.toLocaleString(locale(), opts);
}

export function fmtNum(n) {
  return n.toLocaleString(locale());
}

/** Übersetzt einen Schlüssel; {platzhalter} werden ersetzt. */
export function t(key, vars) {
  const dict = CATALOGS[lang] || de;
  let s = dict[key];
  if (s === undefined) s = de[key];
  if (s === undefined) s = key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.split("{" + k + "}").join(String(v));
    }
  }
  return s;
}