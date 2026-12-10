// Recherche, état et tri de la liste des relevés d'un mois (07.12.2026), à part de releves-calc.mjs : celui-là est dans le premier écran, celui-ci arrive
// avec l'écran Relevés.
const sansAccents = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const estVide = (v) => v === null || v === undefined || v === "" || Number.isNaN(v);
const comparerPourTri = (a, b) => {
  const vide = (v) => v === null || v === undefined || v === "" || Number.isNaN(v);
  if (vide(a) && vide(b)) return 0;
  if (vide(a)) return 1;
  if (vide(b)) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "fr", { numeric: true, sensitivity: "base" });
};

// Les états regroupés en puces : chaque relevé est dans une seule puce, la somme des puces égale le mois.
//   a_preparer : à préparer ou périmé ; prepares : préparé, pas encore envoyé ; envoyes : envoyé ; a_revoir : modifié depuis l'envoi ou sans prestataire.
export const PUCES_RELEVES = ["a_preparer", "prepares", "envoyes", "a_revoir"];
export const puceDuReleve = (r) => ({ a_preparer: "a_preparer", perime: "a_preparer", prepare: "prepares", envoye: "envoyes", modifie: "a_revoir", sans_partenaire: "a_revoir" })[r.etat.code] || "a_preparer";
// Le texte où chercher : le partenaire, ses services et leurs clients.
export const texteDuReleve = (r) => [r.nom, ...(r.lignes || []).flatMap((l) => [l.libelle, l.client, l.dossier])].filter((x) => typeof x === "string" && x).join(" ");
export function filtrerReleves(liste, { recherche = "", puce = "" } = {}) {
  const mots = sansAccents(recherche).split(/\s+/).filter(Boolean);
  return liste.filter((r) => (!puce || puceDuReleve(r) === puce) && (!mots.length || mots.every((m) => sansAccents(texteDuReleve(r)).includes(m))));
}
// Les tris : partenaire, solde, part de l'agence, nombre de services, état. « Sans prestataire » (clé vide) reste en bas : ce n'est pas un partenaire.
const VALEURS_RELEVES = { nom: (r) => r.nom, solde: (r) => r.totaux.solde, part: (r) => r.totaux.part, services: (r) => r.totaux.services, etat: (r) => PUCES_RELEVES.indexOf(puceDuReleve(r)) };
export function trierReleves(liste, { cle = "", sens = 1 } = {}) {
  const valeur = VALEURS_RELEVES[cle];
  if (!valeur) return liste.slice();
  return liste.map((r, i) => ({ r, i, v: valeur(r) })).sort((a, b) => Number(!a.r.cle) - Number(!b.r.cle) || (estVide(a.v) || estVide(b.v) ? Number(estVide(a.v)) - Number(estVide(b.v)) : comparerPourTri(a.v, b.v) * sens) || a.i - b.i).map((x) => x.r);
}
