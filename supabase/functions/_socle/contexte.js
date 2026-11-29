// Contexte d'une organisation (lot L4, migration 157) : fuseau, pays, indicatif, locale, devise, langue et options, avec leurs défauts.
// Une seule logique pure pour l'écran et pour les fonctions : ce fichier est copié à l'identique dans supabase/functions/_socle/contexte.js
// (un test vérifie l'égalité). Aucune dépendance, aucun import : il sert au navigateur, à Deno et à node --test.
//
// Trois cas pour chaque champ d'une ligne `organisations` :
//   - la valeur est là : elle sert ;
//   - la colonne est lue mais vide (null) : le défaut neutre (fuseau UTC, locale en-GB, pas d'indicatif, aucune option) ;
//   - la colonne n'est pas lue du tout (base sans la migration 157, écran qui ne sélectionne pas encore la colonne) : le repli historique,
//     c'est-à-dire exactement le comportement d'avant le lot. Ce repli disparaît au lot de nettoyage.
// Aucune ligne (organisation pas encore chargée, fonction sans organisation) : le défaut neutre, pour tous les champs (R375-10).

export const DEFAUTS_ORGANISATION = Object.freeze({ fuseau: "UTC", pays: "", indicatif: "", locale: "en-GB", devise: "", langue: "en", options: Object.freeze([]) });
// Valeurs d'avant le lot L4, quand rien ne dit autre chose (voir plus haut).
export const REPLI_HISTORIQUE = Object.freeze({ fuseau: "Asia/Bangkok", pays: "TH", indicatif: "+66", locale: "fr-CH", devise: "", langue: "en", options: Object.freeze([]) }); // code-en-dur: repli d'avant la migration 157, retiré au nettoyage

// Pays proposés à la mise en route, avec leur indicatif et la façon d'écrire un numéro local :
//   `zero` : le numéro national commence par 0, qui tombe devant l'indicatif (081… devient +6681…) ;
//   `longueur` : pays sans 0 national, un numéro de cette longueur exacte est local (912 345 678 devient +351912345678) ;
//   `garde` : le 0 fait partie du numéro et reste après l'indicatif (Italie : 06… devient +3906…, un portable 333… devient +39333…).
export const PAYS = Object.freeze({
  TH: { indicatif: "+66", zero: true }, // code-en-dur: table des indicatifs par pays, une donnée et non un défaut
  CH: { indicatif: "+41", zero: true },
  FR: { indicatif: "+33", zero: true },
  BE: { indicatif: "+32", zero: true },
  DE: { indicatif: "+49", zero: true },
  AT: { indicatif: "+43", zero: true },
  NL: { indicatif: "+31", zero: true },
  GB: { indicatif: "+44", zero: true },
  IE: { indicatif: "+353", zero: true },
  PT: { indicatif: "+351", longueur: 9 },
  ES: { indicatif: "+34", longueur: 9 },
  IT: { indicatif: "+39", garde: true },
  GR: { indicatif: "+30", longueur: 10 },
  HR: { indicatif: "+385", zero: true },
  MA: { indicatif: "+212", zero: true },
  US: { indicatif: "+1", longueur: 10 },
  CA: { indicatif: "+1", longueur: 10 },
  MX: { indicatif: "+52", longueur: 10 },
  BR: { indicatif: "+55", zero: true },
  ID: { indicatif: "+62", zero: true },
  MY: { indicatif: "+60", zero: true },
  SG: { indicatif: "+65", longueur: 8 },
  VN: { indicatif: "+84", zero: true },
  KH: { indicatif: "+855", zero: true },
  PH: { indicatif: "+63", zero: true },
  JP: { indicatif: "+81", zero: true },
  AU: { indicatif: "+61", zero: true },
  NZ: { indicatif: "+64", zero: true },
  AE: { indicatif: "+971", zero: true },
  ZA: { indicatif: "+27", zero: true },
});
export const indicatifDuPays = (pays) => (PAYS[String(pays || "").toUpperCase()] || {}).indicatif || "";

// ---- Valeurs lues ------------------------------------------------------------------------------------------------------------------
const formatsJour = new Map();
function formatJour(fuseau) {
  if (!formatsJour.has(fuseau)) formatsJour.set(fuseau, new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }));
  return formatsJour.get(fuseau);
}
const fuseauConnu = (z) => {
  if (typeof z !== "string" || !z) return false;
  try {
    formatJour(z);
    return true;
  } catch {
    return false;
  }
};
const localeConnue = (l) => {
  if (typeof l !== "string" || !/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/.test(l)) return false; // même forme que la base (R375-09)
  try {
    return Intl.NumberFormat.supportedLocalesOf([l]).length > 0;
  } catch {
    return false;
  }
};
export const indicatifValide = (x) => (typeof x === "string" && /^\+[1-9]\d{0,3}$/.test(x.trim()) ? x.trim() : "");
const paysValide = (x) => (typeof x === "string" && /^[A-Za-z]{2}$/.test(x.trim()) ? x.trim().toUpperCase() : "");
const deviseValide = (x) => (typeof x === "string" && /^[A-Za-z]{3}$/.test(x.trim()) ? x.trim().toUpperCase() : "");

// Le contexte d'une ligne `organisations` (ou de rien). Toujours complet, toujours valide : un fuseau ou une locale inconnus prennent le défaut.
// Le contexte d'avant le lot, nommé : pour les seuls appelants qui le veulent tel quel (enveloppes dateBangkok de assistant/calc.js,
// partenaires-calc avant que l'écran ne donne l'organisation). C'est une ligne sans aucune colonne lue, donc le repli historique.
export const contexteHistorique = () => contexteDe({});
export function contexteDe(o) {
  const ligne = o && typeof o === "object" ? o : null;
  const lue = (cle) => !!ligne && cle in ligne;
  // Ligne lue sans la colonne (base d'avant la 157) : le repli historique. Aucune ligne : le défaut neutre (R375-10).
  const champ = (cle, valide) => (lue(cle) ? valide(ligne[cle]) : ligne ? valide(REPLI_HISTORIQUE[cle]) : "") || DEFAUTS_ORGANISATION[cle];
  const pays = champ("pays", paysValide);
  // Colonne lue mais indicatif vide, pays connu : l'indicatif du pays.
  const indicatif = champ("indicatif", indicatifValide) || (lue("indicatif") ? indicatifDuPays(pays) : "");
  return {
    id: (ligne && ligne.id) || null,
    fuseau: champ("fuseau", (z) => (fuseauConnu(z) ? z : "")),
    pays,
    indicatif,
    locale: champ("locale", (l) => (localeConnue(l) ? l : "")),
    devise: champ("devise", deviseValide),
    langue: ligne && (ligne.langue === "fr" || ligne.langue === "en") ? ligne.langue : DEFAUTS_ORGANISATION.langue,
    options: ligne && Array.isArray(ligne.options) ? ligne.options.filter((x) => typeof x === "string") : [],
  };
}

export const optionActive = (ctx, cle) => !!ctx && Array.isArray(ctx.options) && ctx.options.includes(cle);

// ---- Jour et heure dans le fuseau de l'organisation ------------------------------------------------------------------------------------
// Heures d'été comprises (Intl) : un décalage fixe ne vaut que pour un pays sans changement d'heure.
const fuseauDe = (ctx) => (ctx && fuseauConnu(ctx.fuseau) ? ctx.fuseau : DEFAUTS_ORGANISATION.fuseau);
function parties(fuseau, ms) {
  const o = {};
  for (const p of formatJour(fuseau).formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}
const instant = (d) => (d instanceof Date ? d.getTime() : typeof d === "number" ? d : typeof d === "string" ? Date.parse(d) : Date.now());
// « AAAA-MM-JJ » du jour local.
export function jourLocal(ctx, d = new Date()) {
  const p = parties(fuseauDe(ctx), instant(d));
  return `${p.year}-${p.month}-${p.day}`;
}
// L'heure locale, de 0 à 23.
export const heureLocale = (ctx, d = new Date()) => Number(parties(fuseauDe(ctx), instant(d)).hour) % 24;
// « HH:MM » local, sur 24 heures.
export function heureMinuteLocale(ctx, d = new Date()) {
  const p = parties(fuseauDe(ctx), instant(d));
  return `${String(Number(p.hour) % 24).padStart(2, "0")}:${p.minute}`;
}
// Décalage du fuseau sur UTC à cet instant (ms).
function decalage(fuseau, ms) {
  const p = parties(fuseau, ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
// Instant UTC (ms) d'une date et d'une heure locales.
export function instantLocal(ctx, a, m, j, h = 0, mi = 0) {
  const fuseau = fuseauDe(ctx);
  const naif = Date.UTC(a, m - 1, j, h, mi);
  return naif - decalage(fuseau, naif - decalage(fuseau, naif));
}
// Minuit local du jour de `d`, en ISO UTC : le début du jour pour compter les appels. Quand le passage à l'heure d'été saute minuit
// (Santiago, La Havane), minuit n'existe pas : le jour commence à 01:00, le premier instant qui lui appartient (R375-08).
export function debutJourLocal(ctx, d = new Date()) {
  const j = jourLocal(ctx, d);
  let t = instantLocal(ctx, +j.slice(0, 4), +j.slice(5, 7), +j.slice(8, 10));
  for (let i = 0; i < 4 && jourLocal(ctx, new Date(t)) !== j; i++) t += 3600 * 1000;
  return new Date(t).toISOString();
}

// ---- Formats -----------------------------------------------------------------------------------------------------------------------
const localeDe = (ctx) => (ctx && localeConnue(ctx.locale) ? ctx.locale : DEFAUTS_ORGANISATION.locale);
// Un montant dans la locale de l'organisation : entier sans décimales, sinon deux décimales (arrondi au centime). En Suisse, l'apostrophe
// droite pour les milliers et le point décimal, quelle que soit la version d'Intl (certaines rendent une espace fine ou une virgule) :
// « 1'234.50 », le format des documents de Zwald (calc.mjs formatNombre, taxi-calc prixBooking). Un montant inconnu ne s'écrit pas.
export function formatNombre(n, ctx) {
  if (n === null || n === undefined || n === "" || !Number.isFinite(Number(n))) return "";
  const v = Math.round(Number(n) * 100) / 100;
  const locale = localeDe(ctx);
  const decimales = Number.isInteger(v) ? 0 : 2;
  const parts = new Intl.NumberFormat(locale, { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).formatToParts(v);
  const suisse = /-CH$/.test(locale);
  return parts.map((p) => (suisse && p.type === "group" ? "'" : suisse && p.type === "decimal" ? "." : p.value)).join("");
}
// « 1'234 THB » : le montant puis le code de la devise (celle donnée, sinon celle de l'organisation). Rien pour un montant inconnu.
export function formatMontant(n, devise, ctx) {
  const x = formatNombre(n, ctx);
  if (!x) return "";
  const d = String(devise || (ctx && ctx.devise) || "").trim();
  return d ? `${x} ${d}` : x;
}
// Une date « AAAA-MM-JJ » (ou un instant) dans la locale de l'organisation. `style` : "court" (chiffres) ou "long" (mois en lettres).
export function formatDate(valeur, ctx, { style = "court" } = {}) {
  if (!valeur) return "";
  const jourSeul = typeof valeur === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valeur);
  const ms = jourSeul ? Date.parse(`${valeur}T12:00:00Z`) : instant(valeur);
  if (!Number.isFinite(ms)) return "";
  const options = style === "long" ? { day: "numeric", month: "long", year: "numeric" } : { day: "2-digit", month: "2-digit", year: "numeric" };
  return new Intl.DateTimeFormat(localeDe(ctx), { ...options, timeZone: jourSeul ? "UTC" : fuseauDe(ctx) }).format(ms);
}
// « 14:05 » d'un instant, à l'heure de l'organisation, dans la locale donnée (celle de l'organisation par défaut).
export function formatHeure(valeur, ctx, { locale = "" } = {}) {
  const ms = instant(valeur);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleTimeString(localeConnue(locale) ? locale : localeDe(ctx), { hour: "2-digit", minute: "2-digit", timeZone: fuseauDe(ctx) });
}

// ---- Téléphone -----------------------------------------------------------------------------------------------------------------------
// Un numéro local (sans + ni 00) écrit dans le pays de l'organisation, en numéro international. `chiffres` : les chiffres seuls.
// Rend "" quand on ne peut pas savoir (pas d'indicatif, ou numéro qui ne ressemble pas à un numéro local de ce pays).
export function numeroLocal(chiffres, ctx) {
  const d = String(chiffres || "").replace(/\D/g, "");
  const indicatif = (ctx && indicatifValide(ctx.indicatif)) || "";
  if (!d || !indicatif) return "";
  const regle = PAYS[(ctx && ctx.pays) || ""] || Object.values(PAYS).find((p) => p.indicatif === indicatif) || { zero: true };
  // Italie : fixes en 0 (le 0 reste), portables en 3 sur 9 ou 10 chiffres.
  if (regle.garde) return d[0] === "0" || (d[0] === "3" && (d.length === 9 || d.length === 10)) ? `${indicatif}${d}` : "";
  if (regle.longueur) return d[0] !== "0" && d.length === regle.longueur ? `${indicatif}${d}` : "";
  return d[0] === "0" ? `${indicatif}${d.slice(1)}` : "";
}

// ---- Côté fonctions : lire le contexte d'une organisation -------------------------------------------------------------------------------
// `admin` : un client Supabase (clé de service). Une Map par invocation garde la ligne 60 secondes. Sans la migration 157, les colonnes
// manquent : la ligne est relue sans elles et le repli historique s'applique.
const COLONNES = "id, nom, fuseau, langue, options";
const COLONNES_157 = `${COLONNES}, pays, indicatif, locale, devise`;
const DUREE_CACHE = 60 * 1000;
export async function lireContexte(admin, organisationId, { cache = null, maintenant = Date.now } = {}) {
  if (!organisationId) return contexteDe(null);
  const deja = cache && cache.get(organisationId);
  if (deja && maintenant() - deja.lu < DUREE_CACHE) return deja.ctx;
  let { data, error } = await admin.from("organisations").select(COLONNES_157).eq("id", organisationId).maybeSingle();
  if (error && (error.code === "42703" || error.code === "PGRST204" || /column [\w."]*(pays|indicatif|locale|devise)[\w"]* does not exist/i.test(error.message || ""))) ({ data, error } = await admin.from("organisations").select(COLONNES).eq("id", organisationId).maybeSingle());
  if (error) throw new Error(error.message);
  const ctx = contexteDe(data || null);
  if (cache) cache.set(organisationId, { ctx, lu: maintenant() });
  return ctx;
}

// Le contexte de l'organisation d'une entreprise (fonctions qui ne reçoivent que `entite_id` : assistant, agent). Deux lectures, la ligne de
// l'organisation gardée par le même cache. Une entreprise sans organisation : le défaut neutre (R375-10).
export async function lireContexteEntite(admin, entiteId, options = {}) {
  if (!entiteId) return contexteDe(null);
  const { data, error } = await admin.from("entites").select("organisation_id").eq("id", entiteId).maybeSingle();
  if (error) throw new Error(error.message);
  return lireContexte(admin, (data && data.organisation_id) || null, options);
}
