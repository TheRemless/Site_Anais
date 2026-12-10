// Cartes « correction » et « rattachement » (lot D) : ce que vaut un champ aujourd'hui, la ligne après correction, et les seules colonnes à
// écrire (celles que la base accepte pour ces champs, migration 301, agent_correction_colonnes). Pur, testé dans tests/gestion-corrections.test.js.
import { modeParDefaut } from "./operations-calc.mjs";
import { RETOUR_DEPART } from "./trajet-calc.mjs";
import { tarifDunAutre } from "./decisions-service-calc.mjs";

export const GENRES_CORRECTION = ["correction", "rattachement", "fusion_clients"];
const vide = (v) => (v === null || v === undefined ? "" : v);

export function valeurActuelle(champ, ligne) {
  if (!ligne) return "";
  const dt = ligne.details || {};
  switch (champ) {
    case "partenaire": return vide(ligne.partenaire_id);
    case "reglement": return ligne.paye_sur_place ? "sur_place" : "nous";
    case "modele_voucher": return dt.modele_voucher || "";
    case "sens": return dt.type_trajet === RETOUR_DEPART ? RETOUR_DEPART : "aller_simple";
    case "drop_off": return vide(dt.drop_off);
    case "adultes":
    case "enfants": return Number((ligne.personnes || {})[champ]) || 0;
    case "prix": return vide(ligne.montant_vente);
    case "hotel": return vide(ligne.adresse);
    default: return vide(ligne[champ]);
  }
}
// Déjà comme la carte le demande (corrigé entre-temps, ou par la carte d'une collègue).
export const dejaFait = (changements = [], ligne) => changements.every((x) => String(valeurActuelle(x.champ, ligne)) === String(x.valeur));

// La réservation après la correction. `programme` : ce que la personne a écrit sur la carte pour un retour au point de départ.
export function apresReservation(r, changements = [], { partenaires = [], prestations = [], trajets = [], programme = "" } = {}) {
  const out = { ...r, personnes: { ...(r.personnes || {}) }, details: { ...(r.details || {}) } };
  const champs = new Set(changements.map((x) => x.champ));
  for (const { champ, valeur } of changements) {
    if (champ === "partenaire") {
      out.partenaire_id = valeur || null;
      if (out.partenaire_id !== (r.partenaire_id || null)) {
        // La zone de pickup était celle de la grille de l'autre partenaire ; son tarif ne le suit pas.
        delete out.details.pickup_zone;
        const tarif = r.trajet_id ? trajets.find((x) => x.id === r.trajet_id) : prestations.find((x) => x.id === r.prestation_id);
        if (tarifDunAutre(out.partenaire_id, tarif)) (out.prestation_id = null), (out.trajet_id = null);
        // Le règlement suit la fiche du nouveau partenaire, sauf s'il est dit par la carte.
        if (!champs.has("reglement")) out.paye_sur_place = modeParDefaut(partenaires.find((p) => p.id === out.partenaire_id)) === "sur_place";
      }
    } else if (champ === "reglement") out.paye_sur_place = valeur === "sur_place";
    else if (champ === "modele_voucher") out.details.modele_voucher = valeur;
    else if (champ === "sens") {
      if (valeur === RETOUR_DEPART) {
        out.details.type_trajet = RETOUR_DEPART;
        out.details.programme_trajet = programme || out.details.programme_trajet || "";
        delete out.details.drop_off;
      } else delete out.details.type_trajet, delete out.details.programme_trajet, delete out.details.duree_h;
    } else if (champ === "drop_off") out.details.drop_off = valeur;
    else if (champ === "adultes" || champ === "enfants") out.personnes[champ] = Number(valeur) || 0;
    else if (champ === "prix") out.montant_vente = valeur === "" ? null : Number(valeur);
    else out[champ] = valeur;
  }
  return out;
}

const COLONNES = ["partenaire_id", "prestation_id", "trajet_id", "paye_sur_place", "lieu_pickup", "heure_pickup", "personnes", "montant_vente", "libelle", "details"];
const trie = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, trie(v[k])])) : v);
const egal = (a, b) => JSON.stringify(trie(a ?? null)) === JSON.stringify(trie(b ?? null));
export const colonnesChangees = (avant, apres) => Object.fromEntries(COLONNES.filter((k) => !egal(k === "paye_sur_place" ? !!avant[k] : avant[k], k === "paye_sur_place" ? !!apres[k] : apres[k])).map((k) => [k, apres[k] ?? null]));

// Les colonnes d'une correction de dossier ou de fiche cliente.
export const colonnesSimples = (changements = []) => Object.fromEntries(changements.map((x) => [x.champ === "hotel" ? "adresse" : x.champ, x.champ.startsWith("date_") && !x.valeur ? null : x.valeur]));

// L'argent d'une correction : le montant que le bouton nomme, ou null quand aucun montant ni mode de règlement ne change.
export function argentDe(changements = [], ligne, apres) {
  if (!apres || !ligne) return null;
  const prix = !egal(ligne.montant_vente === null ? null : Number(ligne.montant_vente), apres.montant_vente === null ? null : Number(apres.montant_vente));
  const mode = !!ligne.paye_sur_place !== !!apres.paye_sur_place;
  return prix || mode ? { montant: apres.montant_vente ?? null, mode } : null;
}
