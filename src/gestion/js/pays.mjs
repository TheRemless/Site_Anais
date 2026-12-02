// La seule table des pays de l'outil : indicatif et forme des numéros (PAYS de defauts-organisation.mjs, copiée à l'identique côté fonctions),
// devise (DEVISES_PAYS de modeles-metier.mjs) et façon d'écrire les montants et les dates. Elle sert à la demande d'essai, à « Nouveau client » et à Administration, Organisation.
// Sources : devises ISO 4217 (liste de la Banque de France et de SIX, table A.1, pays de la zone euro au 01.01.2026, Croatie comprise) ;
// formats CLDR du Consortium Unicode, ceux qu'Intl applique dans chaque navigateur. Logique pure, testée par tests/gestion-v0-pays.test.js.
//
// `locales` : la première est celle du pays ; une autre ne sert que si la langue de l'organisation est la sienne (fr au Canada, en en Suisse).
// Un pays dont les chiffres ou le calendrier usuels ne se lisent pas hors du pays (année bouddhique, chiffres khmers, yen pleine chasse)
// prend le format international en-GB : ses documents partent chez des voyageurs étrangers.
import { PAYS as NUMEROS, DEFAUTS_ORGANISATION, contexteDe, contexteHistorique, formatDate } from "./defauts-organisation.mjs";
import { DEVISES_PAYS } from "./modeles-metier.mjs";

const LOCALES = {
  TH: ["en-GB"],
  CH: ["fr-CH", "en-CH"],
  FR: ["fr-FR"],
  BE: ["fr-BE"],
  DE: ["de-DE"],
  AT: ["de-AT"],
  NL: ["nl-NL"],
  GB: ["en-GB"],
  IE: ["en-IE"],
  PT: ["pt-PT"],
  ES: ["es-ES"],
  IT: ["it-IT"],
  GR: ["el-GR"],
  HR: ["hr-HR"],
  MA: ["fr-MA"],
  US: ["en-US"],
  CA: ["en-CA", "fr-CA"],
  MX: ["es-MX"],
  BR: ["pt-BR"],
  ID: ["id-ID"],
  MY: ["en-MY"],
  SG: ["en-SG"],
  VN: ["vi-VN"],
  KH: ["en-GB"],
  PH: ["en-PH"],
  JP: ["en-GB"],
  AU: ["en-AU"],
  NZ: ["en-NZ"],
  AE: ["en-AE"],
  ZA: ["en-ZA"],
};
export const PAYS = Object.freeze(Object.fromEntries(Object.entries(NUMEROS).map(([code, numero]) => {
  return [code, Object.freeze({ ...numero, devise: DEVISES_PAYS[code] || "", locales: Object.freeze(LOCALES[code] || []) })];
})));
export const paysConnu = (code) => PAYS[String(code || "").toUpperCase()] || null;

// Toutes les devises des pays proposés, les plus demandées d'abord. Une devise déjà enregistrée hors de la liste reste proposée (`actuelle`).
export const devisesProposees = (actuelle = "") => {
  const d = String(actuelle || "").trim().toUpperCase();
  const toutes = [...new Set(Object.values(PAYS).map((p) => p.devise))].sort();
  return [...new Set(["EUR", "USD", "GBP", ...toutes, ...(/^[A-Z]{3}$/.test(d) ? [d] : [])])];
};

// La façon d'écrire les montants et les dates : celle du pays, dans la langue de l'organisation quand le pays l'écrit aussi.
export function localeDuPays(pays, langue = "") {
  const p = paysConnu(pays);
  if (!p) return DEFAUTS_ORGANISATION.locale;
  return p.locales.find((l) => l.startsWith(`${langue}-`)) || p.locales[0];
}
// Ce qu'un pays choisi propose pour une organisation. Un pays hors de la table (« Autre pays ») ne propose que le format international.
export function propositionsDuPays(pays, langue = "") {
  const p = paysConnu(pays);
  return { pays: p ? String(pays).toUpperCase() : "", indicatif: p ? p.indicatif : "", locale: localeDuPays(pays, langue), devise: p ? p.devise : "" };
}

// V-11 : les textes thaïs, le prénom en thaï, les tarifs thaïs et les bahts ne servent qu'à une agence installée en Thaïlande ou à une équipe
// dont une personne travaille en thaï (profils.langue « th », permise depuis la migration 237 ; avant elle, seul le pays compte).
export const thaiUtile = ({ pays = "", profils = [] } = {}) => pays === "TH" || (profils || []).some((p) => p && p.langue === "th");

// LINE, la messagerie de Thaïlande et du Japon : ni case ni champ ailleurs, sauf si une valeur est déjà là (R445-07).
export const lineUtile = (o = {}) => thaiUtile(o) || o.pays === "JP";

// ---- Écrire un montant ---------------------------------------------------------------------------------------------------------------
// Une seule règle pour l'écran et les documents. L'euro et la livre ont leur signe ; toute autre devise garde son code (« USD 130 » : un « $ »
// ne dit pas lequel à un voyageur). La place du signe, les milliers et la virgule viennent de la locale : « 3 200 € », « 18,50 € », « USD 130 ».
// En Suisse, et pour les documents déjà émis sous ce format : le code puis l'apostrophe, « CHF 1'234.50 », lettre pour lettre.
const suisse = (locale) => /-CH$/.test(locale);
const SIGNES = new Set(["EUR", "GBP"]);
const insecable = (t) => t.replace(/\u202f/g, "\u00a0"); // espace fine : absente des polices des documents, sa largeur varie d'un appareil à l'autre
// R445-01 : jamais un point pour les milliers. Les documents se lisent en anglais ou en français, par des voyageurs de partout : « 3.200 MAD »
// s'y lit trois dirhams vingt. Neuf pays l'écrivent ainsi, l'Espagne et l'Italie à partir de 10 000. Une espace se lit pareil dans les deux
// langues et reste permise partout (ISO 80000-1) : « 3 200 MAD », « 12 345,60 € ». La virgule des milliers reste dans les pays anglophones.
const sansPoint = (parts) => insecable(parts.map((p) => (p.type === "group" && p.value === "." ? "\u00a0" : p.value)).join(""));
// Un formateur Intl coûte cher à créer (dix mille lignes d'un import : cinq secondes) : un seul par locale et par nombre de décimales.
const formateurs = new Map();
const formateur = (locale, decimales, devise = "") => {
  const cle = `${locale}|${decimales}|${devise}`;
  if (!formateurs.has(cle)) formateurs.set(cle, new Intl.NumberFormat(locale, { minimumFractionDigits: decimales, maximumFractionDigits: decimales, ...(devise ? { style: "currency", currency: devise, currencyDisplay: SIGNES.has(devise) ? "narrowSymbol" : "code" } : {}) }));
  return formateurs.get(cle);
};
// Comme formatNombre (defauts-organisation.mjs, copié côté fonctions), sauf le point des milliers : tests/gestion-v0-premiere-facture.test.js le compare.
export function nombreDuContexte(n, ctx) {
  if (n === null || n === undefined || n === "" || !Number.isFinite(Number(n))) return "";
  const v = Math.round(Number(n) * 100) / 100;
  const f = formateur(ctx.locale, Number.isInteger(v) ? 0 : 2);
  if (!suisse(ctx.locale)) return sansPoint(f.formatToParts(v));
  return f.formatToParts(v).map((p) => (p.type === "group" ? "'" : p.type === "decimal" ? "." : p.value)).join("");
}
// `apres` : la devise après le nombre sous ce même format (« 2'500 THB », Booking confirmation et phrases des conditions).
// `centimes` : sur un document, toujours les centimes (« 3 200,00 € », « USD 130.00 ») : deux décimales disent à tout lecteur lequel des deux
// signes sépare les milliers, dans sa langue ou non. Pas pour les monnaies qui n'en ont plus l'usage. Sous le format suisse, l'apostrophe le dit
// déjà et les documents en usage ne changent pas.
const SANS_CENTIMES = new Set(["JPY", "VND", "IDR", "KHR", "KRW", "CLP", "ISK", "XPF", "XOF", "XAF", "LAK", "MMK", "HUF", "TWD"]);
export function montantDuContexte(n, devise, ctx, { apres = false, centimes = false } = {}) {
  const v = Math.round(Number(n) * 100) / 100;
  const code = String(devise || "").trim().toUpperCase();
  if (suisse(ctx.locale)) return apres ? `${nombreDuContexte(v, ctx)} ${devise || ""}`.trim() : `${devise || ""} ${nombreDuContexte(v, ctx)}`;
  if (!/^[A-Z]{3}$/.test(code)) return [devise, nombreDuContexte(v, ctx)].filter(Boolean).join(" ");
  return sansPoint(formateur(ctx.locale, Number.isInteger(v) && !(centimes && !SANS_CENTIMES.has(code)) ? 0 : 2, code).formatToParts(v));
}

// ---- Écrire une date -----------------------------------------------------------------------------------------------------------------
// « AAAA-MM-JJ » dans la locale de l'organisation. La locale des documents émis avant ce lot garde leur format, « 02/12/2026 ».
const LOCALE_DES_EMIS = contexteHistorique().locale;
export function dateDuContexte(iso, ctx) {
  if (!iso) return "";
  const jour = String(iso).slice(0, 10);
  const [a, m, j] = jour.split("-");
  return ctx.locale === LOCALE_DES_EMIS ? `${j}/${m}/${a}` : formatDate(jour, ctx);
}
// Le même jour sans l'année, dans le même ordre : « 02/12 », « 12/02 », « 02.12. ».
export function jourMoisDuContexte(iso, ctx) {
  const [, m, j] = String(iso || "").slice(0, 10).split("-");
  if (!j) return "";
  return ctx.locale === LOCALE_DES_EMIS ? `${j}/${m}` : new Intl.DateTimeFormat(ctx.locale, { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(Date.UTC(2024, +m - 1, +j));
}

// Les formats proposés dans Administration, avec un exemple écrit par les mêmes fonctions que les documents.
export const LOCALES_PROPOSEES = Object.freeze([...new Set(Object.values(PAYS).flatMap((p) => p.locales))].sort());
export function exempleDeFormat(locale, devise = "") {
  const ctx = contexteDe({ locale });
  return `${montantDuContexte(3200, devise || "EUR", ctx)} · ${montantDuContexte(1234.5, devise || "EUR", ctx)} · ${dateDuContexte("2026-12-31", ctx)}`;
}
