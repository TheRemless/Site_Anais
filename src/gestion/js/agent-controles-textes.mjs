// Ce que la carte de l'Assistant dit à la personne des points relevés avant qu'elle ne valide : les contrôles automatiques
// (supabase/functions/agent/controles.js) et la relecture par un second modèle (relecture.js). Texte seulement, rien n'est bloqué.
import { N_, tr } from "./i18n.mjs";
import { TITRES_VOUCHER } from "./operations-calc.mjs";

export const AVERTISSEMENTS_CONTROLES = {
  prestataire_non_pose: N_("Un chauffeur ou un prestataire est nommé dans la demande, mais le service n'a pas de partenaire."),
  prestataire_different: N_("Le prestataire nommé dans la demande n'est pas celui du service : vérifiez la ligne choisie."),
  pickup_egal_depose: N_("Le pickup et la dépose sont le même lieu pour un transfert : vérifiez."),
  voucher_sans_rapport: N_("Le type de voucher prévu ne correspond pas à la demande : corrigez-le sur la carte."),
  retour_absent: N_("Aller-retour sans le trajet du retour : ajoutez-le sur la carte ou demandez sa date."),
  reglement_fiche: N_("La fiche du partenaire dit « sur place », mais le service serait payé chez nous : vérifiez."),
  prix_vide: N_("Un service n'a pas de prix : fixez-le avant de valider."),
  tour_sans_heure: N_("Une sortie n'a pas d'heure de pickup."),
  client_existant: N_("Une fiche client porte déjà ce nom : pour la reprendre, choisissez-la avec « Vérifier avant »."),
};

// Un code avec sa valeur : le voucher prévu, ou la phrase de la relecture. null : le code n'est pas d'ici.
export function texteControle(code, valeur) {
  if (code === "relecture" && valeur) return tr("Relecture : {v}", { v: valeur });
  if (code === "voucher_sans_rapport" && TITRES_VOUCHER[valeur]) return tr("Voucher prévu « {v} » : il ne correspond pas à la demande. Corrigez-le sur la carte.", { v: tr(TITRES_VOUCHER[valeur]) });
  return AVERTISSEMENTS_CONTROLES[code] ? tr(AVERTISSEMENTS_CONTROLES[code]) : null;
}
