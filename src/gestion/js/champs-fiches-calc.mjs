// Les champs que l'agence ajoute elle-même aux fiches des partenaires et des tarifs. Définitions dans les réglages de l'entreprise
// (`reglages.champs_fiches`, dans l'ordre d'affichage), valeurs dans `partenaires.contact.champs` et `prestations.details.champs`. Masquer un
// champ garde ses valeurs. Logique pure (node --test) ; les types et la lecture d'une valeur sont ceux des champs des clients (champs-calc).
import { N_ } from "./i18n.mjs";
import { TYPES_CHAMPS, PLAFOND_ACTIFS, erreursDefinition, champRempli, texteValeur, cleDepuisLibelle } from "./champs-calc.mjs";

export const OBJETS_FICHES = [
  ["partenaire", N_("Champs des partenaires")],
  ["tarif", N_("Champs des tarifs")],
];
const TYPES = TYPES_CHAMPS.map(([t]) => t);

export function champsFiches(reglages, objet, { masques = false } = {}) {
  const vus = new Set();
  return (Array.isArray((reglages || {}).champs_fiches) ? reglages.champs_fiches : [])
    .filter((d) => d && d.objet === objet && typeof d.cle === "string" && d.cle && String(d.libelle || "").trim() && TYPES.includes(d.type))
    .filter((d) => !vus.has(d.cle) && vus.add(d.cle))
    .filter((d) => masques || !d.masque);
}

export const valeursFiche = (objet, ligne) => ((ligne && (objet === "partenaire" ? ligne.contact : ligne.details)) || {}).champs || {};

// Les valeurs remplies des champs visibles, dans l'ordre de l'agence : [{ def, texte }].
export function lectureFiche(reglages, objet, ligne, formats = {}) {
  const v = valeursFiche(objet, ligne);
  return champsFiches(reglages, objet)
    .filter((def) => champRempli(v[def.cle]))
    .map((def) => ({ def, texte: texteValeur(def, v[def.cle], formats) }));
}
// Ce que la recherche lit : les valeurs des champs visibles, et le libellé d'un « oui » (chercher « Permis » trouve les fiches qui l'ont).
export function rechercheFiche(reglages, objet, ligne) {
  return lectureFiche(reglages, objet, ligne)
    .map(({ def, texte }) => (def.type === "oui_non" ? (valeursFiche(objet, ligne)[def.cle] ? def.libelle : "") : texte))
    .filter(Boolean)
    .join(" ");
}

// Les valeurs à écrire : les champs visibles saisis remplacent les leurs, les autres (masqués, inconnus) restent. `saisies` : { cle: valeur }.
export function champsDeFicheAEcrire(avant = {}, saisies = {}) {
  const sortie = { ...(avant || {}) };
  for (const [cle, v] of Object.entries(saisies)) {
    if (champRempli(v)) sortie[cle] = v;
    else delete sortie[cle];
  }
  return sortie;
}

// La liste éditée d'un objet : une phrase à dire, ou null. Une définition sans clé est nouvelle.
export function erreurChampsFiches(liste) {
  if (liste.filter((d) => !d.masque).length > PLAFOND_ACTIFS) return N_("Vingt champs actifs au plus sur une même fiche.");
  const libelles = new Set();
  for (const d of liste) {
    const e = erreursDefinition({ id: d.cle || "neuf", objet: d.objet, libelle: d.libelle, type: d.type, choix: d.type === "liste" ? d.choix || [] : [] }, [], { creation: false });
    if (e.length) return e[0];
    const l = String(d.libelle).trim().toLowerCase();
    if (libelles.has(l)) return N_("Deux champs portent le même libellé.");
    libelles.add(l);
  }
  return null;
}

// La liste complète à enregistrer : celle de l'objet édité remplace la sienne, l'autre ne bouge pas. Les nouveaux champs reçoivent leur clé.
export function listeAEnregistrer(toutes, objet, liste) {
  const prises = [...(toutes || []), ...liste].filter((d) => d.objet === objet && d.cle).map((d) => d.cle);
  const propres = liste.map((d) => {
    const cle = d.cle || cleDepuisLibelle(d.libelle, prises);
    prises.push(cle);
    return { cle, objet, libelle: String(d.libelle).trim(), type: d.type, ...(d.type === "liste" ? { choix: d.choix } : {}), ...(d.masque ? { masque: true } : {}) };
  });
  return [...(toutes || []).filter((d) => d.objet !== objet), ...propres];
}
