// Les décisions qu'une carte « dossier » ou « reservation » porte pour un service (lot D, 10.12.2026, cas d'un tour à la journée) : mode de règlement,
// modèle de voucher, sens du trajet, et un autre partenaire que celui de la ligne du catalogue. L'écran les montre, la personne les change
// (src/gestion/js/decisions-service-calc.mjs, mêmes listes : un test les compare). "" : rien n'est dit, l'écran montre le défaut et l'écrit.
export const REGLEMENTS = ["sur_place", "nous"];
export const MODELES_CARTE = ["billet", "bateau", "transfert", "activite", "location", "aucun"];
export const SENS = ["aller_simple", "aller_retour", "retour_depart"];

const choix = (valeurs, description) => ({ type: "string", enum: ["", ...valeurs], description });

// Ajoutés au schéma d'un service (outils.js, SERVICE).
export const CHAMPS_DECISIONS = {
  reglement: choix(REGLEMENTS, "Qui encaisse, seulement si la conversation le dit : « sur_place » quand le client paie le prestataire ou le chauffeur, « nous » quand il nous paie. \"\" sinon : la fiche du partenaire décide."),
  modele_voucher: choix(MODELES_CARTE, "Le voucher, seulement si la personne le dit ou si le service ne s'imprimerait pas comme il est : bateau, billet (traversée), transfert (route), activite (tour ou journée par la route), location, aucun. \"\" sinon : l'écran le déduit et le montre."),
  sens: choix(SENS, "Pour un transfert ou une course : « aller_retour » quand le trajet se fait dans les deux sens (donne alors DEUX services, un par sens), « retour_depart » quand le chauffeur ramène le client où il l'a pris (un seul service, pas de dépose). \"\" pour un aller simple ou une excursion."),
  programme_trajet: { type: "string", description: "Seulement avec « retour_depart » : ce que le client veut faire, en anglais, court (« Old Town visit »), imprimé sur le voucher. \"\" sinon." },
};

// Ce qui part sur la carte pour un service. `courses` : entreprise de courses (tout se paie au chauffeur réglé, jamais un autre partenaire ni
// un voucher). `surMesure` : agence de voyages, ni voucher ni sens de trajet. `partenaire` : la fiche nommée par la conversation, déjà reconnue pour un service du catalogue.
export function decisionsDuService(s = {}, { courses = false, surMesure = false, partenaire = null, ligne = null, voitPartenaires = false } = {}) {
  const out = {};
  if (!courses && REGLEMENTS.includes(s.reglement)) out.reglement = s.reglement;
  if (!courses && !surMesure && MODELES_CARTE.includes(s.modele_voucher)) out.modele_voucher = s.modele_voucher;
  if (!surMesure && SENS.includes(s.sens)) out.sens = s.sens;
  const programme = typeof s.programme_trajet === "string" ? s.programme_trajet.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  if (out.sens === "retour_depart" && programme) out.programme_trajet = programme;
  // Un autre partenaire que celui de la ligne (« le tour 4 îles, avec Mr X ») : lui qui compte, pour le règlement aussi.
  if (!courses && partenaire && ligne && partenaire.id !== (ligne.partenaire_id || null)) {
    out.partenaire_id = partenaire.id;
    if (voitPartenaires) out.partenaire_nom = String(partenaire.nom || "").slice(0, 80);
  }
  return out;
}
