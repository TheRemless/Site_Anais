// Les colonnes d'une fiche que la base compare avant d'écrire une réponse (compta_repondre, migration 261).
export const MEMES_COLONNES = {
  paiement: ["montant", "date", "moyen", "dossier_id"],
  net: ["net_prevu", "net_paye", "paye_le", "paye_moyen"],
  commission: ["commission_prevue", "commission_recue", "commission_recue_le", "commission_partielle_le", "commission_recue_moyen"],
};
