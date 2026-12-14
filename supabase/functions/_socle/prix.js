// FICHIER FABRIQUÉ, ne pas modifier : « node scripts/regrouper-prix.mjs ». Source : src/gestion/js/prix-calc.mjs.
// Le prix d'un tarif à la date du service et pour la taille du groupe : périodes (`prestations.details.saisons`) et paliers
// (`details.paliers`), nets à part (`prestations_nets.details`, mêmes clés). UNE règle pour tous les chemins : écrans, Assistant, fonctions
// Supabase (copie fabriquée par scripts/regrouper-prix.mjs) ; la base a la même en SQL (migration 350, comparée par
// verif-350-tarifs-saisons.mjs). Sans période ni palier, tout revient tel quel : rien ne change au centime.
// Aucun import : ce fichier se copie tel quel dans supabase/functions.
//
// Période : { id, nom, du, au, annuel, prix, enfant, paliers }. `annuel` : du et au en « MM-JJ », la période revient chaque année et peut
// passer le 31 décembre ; sinon « AAAA-MM-JJ ». Un champ vide garde le prix habituel. Deux périodes sur la même date : celle d'une année
// précise avant une période annuelle, puis la plus courte, puis la première de la liste.
// Palier : { de, prix, enfant } : à partir de `de` personnes (adultes et enfants), ce prix remplace le prix.
// Ordre : palier de la période, sinon prix de la période, sinon palier habituel (seulement si la période ne donne pas de prix), sinon le prix habituel.

/** @param {unknown} v */
export const nombrePrix = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const liste = (v) => (Array.isArray(v) ? v : []);
const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;
const JOUR = 86400000;

export const saisonsDe = (p) => liste(p && p.details && p.details.saisons).filter((s) => s && typeof s.du === "string" && typeof s.au === "string" && s.du && s.au);
export const paliersDe = (x) => liste(x && x.paliers).filter((t) => t && Number(t.de) >= 1);
export const aDesVariantes = (p) => !!p && (saisonsDe(p).length > 0 || paliersDe(p.details).length > 0);

// La date tombe-t-elle dans la période ? Une fin au 28 février comprend le 29.
export function saisonContient(s, date) {
  if (!DATE_ISO.test(date || "")) return false;
  if (!s.annuel) return date >= s.du && date <= s.au;
  const md = date.slice(5);
  const du = s.du.slice(-5);
  const fin = s.au.slice(-5);
  const au = fin === "02-28" ? "02-29" : fin;
  return du <= au ? md >= du && md <= au : md >= du || md <= au;
}

// Le nombre de jours d'une période, pour dire laquelle est la plus précise. Une période annuelle se compte sur une année bissextile.
export function joursDeSaison(s) {
  const t = (d) => Date.parse(`${d}T00:00:00Z`);
  const n = s.annuel ? ((Math.round((t(`2000-${s.au.slice(-5)}`) - t(`2000-${s.du.slice(-5)}`)) / JOUR) + 366) % 366) + 1 : Math.round((t(s.au) - t(s.du)) / JOUR) + 1;
  return Number.isFinite(n) ? n : 100000;
}

export function saisonApplicable(saisons, date) {
  let meilleure = null;
  let rang = null;
  for (const s of liste(saisons)) {
    if (!s || !s.du || !s.au || !saisonContient(s, date)) continue;
    const r = [s.annuel ? 1 : 0, joursDeSaison(s)];
    if (!rang || r[0] < rang[0] || (r[0] === rang[0] && r[1] < rang[1])) (meilleure = s), (rang = r);
  }
  return meilleure;
}

export function palierApplicable(paliers, personnes) {
  const n = nombrePrix(personnes);
  if (n === null) return null;
  let meilleur = null;
  for (const t of liste(paliers)) if (t && Number(t.de) >= 1 && Number(t.de) <= n && (!meilleur || Number(t.de) > Number(meilleur.de))) meilleur = t;
  return meilleur;
}

// Ce qui s'applique à un tarif brut : { date, personnes, saison, palier, prix, enfant }.
/** @param {any} p @param {{ date?: string | null, personnes?: number | null }} [o] */
export function tarifApplicable(p, { date = "", personnes = null } = {}) {
  const d = (p && p.details) || {};
  const s = saisonApplicable(saisonsDe(p), date || "");
  const n = nombrePrix(personnes);
  const deSaison = s ? paliersDe(s) : [];
  const paliers = deSaison.length ? deSaison : s && nombrePrix(s.prix) !== null ? [] : paliersDe(d);
  const t = palierApplicable(paliers, n);
  return {
    date: date || "",
    personnes: n,
    saison: s ? { id: s.id, nom: s.nom || "", du: s.du, au: s.au, annuel: !!s.annuel } : null,
    palier: t ? { de: Number(t.de), saison: deSaison.length > 0 } : null,
    prix: nombrePrix(t && t.prix) ?? nombrePrix(s && s.prix) ?? nombrePrix(p && p.prix_vente),
    enfant: nombrePrix(t && t.enfant) ?? nombrePrix(s && s.enfant) ?? nombrePrix(d.enfant),
  };
}

// Le tarif tel qu'il vaut ce jour-là pour ce groupe : une copie avec `prix_vente` et `details.enfant` du moment, qui garde le tarif brut
// (`tarif_brut`) pour se recalculer à une autre date. Ne s'écrit jamais en base. Sans période ni palier : le tarif lui-même.
// `p.enfant_de` : la ligne « enfant » virtuelle d'un tarif (demande-base.mjs), dont le prix est celui de l'enfant.
/** @param {any} p @param {{ date?: string | null, personnes?: number | null }} [o] @returns {any} */
export function tarifAu(p, { date = "", personnes = null } = {}) {
  if (!p) return p;
  const brut = p.tarif_brut || p;
  if (!aDesVariantes(brut)) return p;
  const avant = p.tarif_applique || {};
  const a = tarifApplicable(brut, { date: date || avant.date || "", personnes: personnes ?? avant.personnes ?? null });
  if (p.enfant_de) return { ...p, prix_vente: a.enfant, tarif_brut: brut, tarif_applique: a };
  if (!a.saison && !a.palier) return brut;
  const details = { ...brut.details };
  if (a.enfant === null) delete details.enfant;
  else details.enfant = a.enfant;
  return { ...brut, prix_vente: a.prix, details, tarif_brut: brut, tarif_applique: a };
}

const netsVariante = (a, netRow) => {
  const d = netRow.details || {};
  const sN = a.saison ? liste(d.saisons).find((x) => x && x.id === a.saison.id) || null : null;
  const tN = a.palier ? liste(a.palier.saison ? sN && sN.paliers : d.paliers).find((x) => x && Number(x.de) === a.palier.de) || null : null;
  // Le palier de la période avant la période ; la période avant le palier habituel ; puis le net habituel.
  const choisir = (k) =>
    a.palier && a.palier.saison ? nombrePrix(tN && tN[k]) ?? nombrePrix(sN && sN[k]) ?? nombrePrix(netRow[k]) : nombrePrix(sN && sN[k]) ?? nombrePrix(tN && tN[k]) ?? nombrePrix(netRow[k]);
  return { ...netRow, net: choisir("net"), net_enfant: choisir("net_enfant") };
};

// La ligne de nets telle qu'elle vaut pour ce tarif ce jour-là. `p` : le tarif (brut ou déjà daté) ; `net` : sa ligne prestations_nets.
/** @param {any} p @param {any} net @param {{ date?: string | null, personnes?: number | null }} [o] @returns {any} */
export function netAu(p, net, { date = "", personnes = null } = {}) {
  if (!p || !net) return net;
  const brut = p.tarif_brut || p;
  if (!aDesVariantes(brut)) return net;
  const avant = p.tarif_applique || {};
  const a = tarifApplicable(brut, { date: date || avant.date || "", personnes: personnes ?? avant.personnes ?? null });
  return a.saison || a.palier ? netsVariante(a, net) : net;
}

// Le net écrit sur une ligne suit le catalogue tant qu'il en venait : égal au net d'avant (ancienne date, ancien groupe), il prend le nouveau ;
// tapé à la main, il reste. Migration 350 (net_suivi).
/** @param {number | null} ecrit @param {number | null} avant @param {number | null} apres */
export const netSuivi = (ecrit, avant, apres) => (ecrit !== null && ecrit === avant && apres !== null && apres !== avant ? apres : ecrit);

// Le groupe d'une ligne de document. Tarif par personne : les quantités des lignes du même tarif à la même date (adultes et enfants). Sinon
// ce qu'on sait d'ailleurs (`defaut` : le dossier, la réservation), puis les participants de la ligne. null : rien ne le dit.
// Migration 350 (groupe_ligne).
/** @param {any[]} lignes @param {any} l @param {string | null | undefined} unite @param {number | null} [defaut] @returns {number | null} */
export function groupeDeLigne(lignes, l, unite, defaut = null) {
  if (!l) return defaut;
  const memes = () => liste(lignes)
    .filter((x) => x && x.kind !== "texte" && x.kind !== "remise" && x.prestation_id === l.prestation_id && (x.date_service || null) === (l.date_service || null))
    .reduce((s, x) => s + (nombrePrix(x.qte) || 0), 0) || null;
  if (unite === "pp") return memes() ?? defaut;
  const p = l.personnes || {};
  return defaut ?? ((Number(p.adultes) || 0) + (Number(p.enfants) || 0) || (unite === "ad" ? memes() : null));
}

// Tous les prix de vente qu'un tarif peut prendre (contrôles des messages : un prix de période est un prix de vente).
export function tousLesPrix(p) {
  const d = (p && p.details) || p || {};
  const out = [p && p.prix_vente, d.enfant];
  for (const s of liste(d.saisons)) out.push(s && s.prix, s && s.enfant, ...liste(s && s.paliers).flatMap((t) => [t && t.prix, t && t.enfant]));
  for (const t of liste(d.paliers)) out.push(t && t.prix, t && t.enfant);
  return out.map(nombrePrix).filter((v) => v !== null && v > 0);
}

// Tous les nets d'une ligne prestations_nets, périodes et paliers compris : { montant, genre, saison, de } (un net ne part jamais vers un client).
export function tousLesNets(netRow) {
  const out = [];
  if (!netRow) return out;
  const d = netRow.details || netRow;
  const ajouter = (x, saison, de) => {
    for (const [k, genre] of [["net", "adulte"], ["net_enfant", "enfant"]]) {
      const v = nombrePrix(x && x[k]);
      if (v !== null && v > 0) out.push({ montant: v, genre, saison, de });
    }
  };
  ajouter(netRow, "", 0);
  for (const s of liste(d.saisons)) {
    ajouter(s, (s && s.id) || "", 0);
    for (const t of liste(s && s.paliers)) ajouter(t, (s && s.id) || "", Number(t && t.de) || 0);
  }
  for (const t of liste(d.paliers)) ajouter(t, "", Number(t && t.de) || 0);
  return out;
}
