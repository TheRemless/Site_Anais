// Le calcul commun des listes filtrables (07.12.2026) : recherche, puces, mois et filtres libres, avec le compte de chaque choix.
// Règle de l'outil : une puce ou un choix annonce ce qu'il montrerait avec les AUTRES filtres tels qu'ils sont ; chaque total affiché est la somme
// de la liste affichée. Rien ici ne touche à l'écran : views/liste-filtrable.mjs appelle ces fonctions, après barreFiltres et listeAdaptative.
import { normaliser } from "./mobile-calc.mjs";

// def : { texte(l), puces: [{ valeur, test(l) }], date(l) (pour le mois), extras: [{ cle, test(l, valeur) }] }
// etat : { recherche, puce, mois, extras: { cle: valeur } } ; une valeur vide (« ») ne filtre pas.
export const moisDe = (date) => String(date || "").slice(0, 7);

export function etatVide(def) {
  return { recherche: "", puce: "", mois: "", extras: Object.fromEntries((def.extras || []).map((x) => [x.cle, ""])) };
}

export function filtrer(lignes, def, etat) {
  const mots = normaliser(etat.recherche || "").split(/\s+/).filter(Boolean);
  const puce = etat.puce ? (def.puces || []).find((p) => p.valeur === etat.puce) : null;
  return lignes.filter((l) => {
    if (puce && puce.test && !puce.test(l)) return false;
    if (etat.mois && def.date && moisDe(def.date(l)) !== etat.mois) return false;
    for (const x of def.extras || []) {
      const v = (etat.extras || {})[x.cle];
      if (v && !x.test(l, v)) return false;
    }
    if (!mots.length) return true;
    const texte = normaliser(def.texte(l));
    return mots.every((m) => texte.includes(m));
  });
}

// Les mois présents, du plus récent au plus ancien.
export function moisDesLignes(lignes, date) {
  return [...new Set(lignes.map((l) => moisDe(date(l))).filter(Boolean))].sort().reverse();
}

// Le compte de chaque puce, de chaque mois et de chaque choix d'un filtre libre, les autres filtres restant ce qu'ils sont.
// `valeursExtras` : { cle: [valeur, …] }.
export function comptes(lignes, def, etat, valeursExtras = {}) {
  const n = (changement) => filtrer(lignes, def, { ...etat, ...changement, extras: { ...etat.extras, ...(changement.extras || {}) } }).length;
  const puces = {};
  if (def.puces) {
    puces[""] = n({ puce: "" });
    for (const p of def.puces) if (p.valeur) puces[p.valeur] = n({ puce: p.valeur });
  }
  const mois = {};
  if (def.date) {
    mois[""] = n({ mois: "" });
    for (const m of moisDesLignes(lignes, def.date)) mois[m] = n({ mois: m });
  }
  const extras = {};
  for (const x of def.extras || []) {
    extras[x.cle] = { "": n({ extras: { [x.cle]: "" } }) };
    for (const v of valeursExtras[x.cle] || []) extras[x.cle][v] = n({ extras: { [x.cle]: v } });
  }
  return { puces, mois, extras };
}

// Un filtre est actif quand il s'écarte de son départ : la recherche, une puce, un mois ou un choix.
export const filtresActifs = (etat) => !!((etat.recherche || "").trim() || etat.puce || etat.mois || Object.values(etat.extras || {}).some(Boolean));

// La somme d'une colonne de montants, au centime : jamais un flottant brut.
export const somme = (lignes, valeur) => Math.round(lignes.reduce((s, l) => s + (Number(valeur(l)) || 0), 0) * 100) / 100;

// Les lignes regroupées par mois, du plus récent au plus ancien, avec ce que `totaux(lignes)` calcule pour chacun.
export function parMois(lignes, date, totaux) {
  const m = new Map();
  for (const l of lignes) {
    const k = moisDe(date(l));
    m.set(k, [...(m.get(k) || []), l]);
  }
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([mois, l]) => ({ mois, n: l.length, ...totaux(l) }));
}

// Une durée écrite en toutes lettres (« 1 h », « 1 h 30 », « 45 min », « 2h30 ») en minutes, pour la trier ; rien de lisible : null (reste en bas).
export function minutesDeDuree(texte) {
  const m = /^\s*(?:(\d+(?:[.,]\d+)?)\s*h(?:eures?|ours?|rs?)?)?\s*(?:(\d+)\s*(?:min\w*|mn|m)?)?\s*$/i.exec(String(texte || ""));
  if (!m || !(m[1] || m[2])) return null;
  return Math.round((Number(String(m[1] || 0).replace(",", ".")) || 0) * 60 + (Number(m[2]) || 0));
}
