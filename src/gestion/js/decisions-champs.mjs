// Les champs de décision d'un service de carte (lot D) : lecture seule des valeurs, sans aucun import (agent-calc.mjs l'utilise).
// « nous » : la valeur de calc.mjs (CHEZ_NOUS), un test les compare.
export const REGLEMENTS = ["sur_place", "nous"];
export const SENS = ["aller_simple", "aller_retour", "retour_depart"];
// Les mêmes que operations-calc.mjs (MODELES_VOUCHER et SANS_VOUCHER) : un test les compare.
export const MODELES_CARTE = ["billet", "bateau", "transfert", "activite", "location", "aucun"];

// Les décisions explicites d'un service : ce que la carte porte, puis ce que la personne a choisi (`choix`). Une valeur inconnue est ignorée.
// partenaire_id : "" veut dire « Sans partenaire » (une décision), null ou absent « pas décidé ».
export function decisionsDe(s = {}, choix = {}) {
  const lu = {};
  for (const k of ["partenaire_id", "reglement", "modele_voucher", "sens"]) {
    const v = choix[k] !== undefined && choix[k] !== null ? choix[k] : s[k];
    if (v === undefined || v === null) continue;
    if (k === "partenaire_id") lu[k] = String(v);
    else if (k === "reglement" && REGLEMENTS.includes(v)) lu[k] = v;
    else if (k === "modele_voucher" && MODELES_CARTE.includes(v)) lu[k] = v;
    else if (k === "sens" && SENS.includes(v)) lu[k] = v;
  }
  // Le programme d'un retour au point de départ (imprimé sur le voucher) : un texte court, "" quand la personne l'a effacé.
  const programme = choix.programme_trajet !== undefined && choix.programme_trajet !== null ? choix.programme_trajet : s.programme_trajet;
  if (typeof programme === "string") lu.programme_trajet = programme.replace(/\s+/g, " ").trim().slice(0, 200);
  return lu;
}

// Les services en « retour au point de départ » dont le programme manque : la carte ne se valide pas (la fiche et la réservation l'exigent).
export const sansProgramme = (services = []) => services.filter((s) => s && s.sens === "retour_depart" && !String(s.programme_trajet || "").trim());
