// La devise d'un dossier encaissé ne change plus (audit argent du 07.12.2026). Un paiement n'a pas de devise à lui : il prend celle de la
// dernière facture, sinon du dernier devis, sinon de l'entreprise (comme dossiers_resume.devise). Changer cette devise relisait CHF 280 reçus
// comme EUR 280, sur la facture du client et sur la fiche. La base refuse la même chose (migration 285).

const dernier = (docs, type) =>
  (docs || [])
    .filter((d) => d.type === type)
    .sort((a, b) => (`${a.date_emission}${a.created_at}` > `${b.date_emission}${b.created_at}` ? 1 : -1))
    .pop();

export function deviseDuDossier(documents, deviseEntreprise) {
  const d = dernier(documents, "facture") || dernier(documents, "devis");
  return (d && d.contenu && d.contenu.devise) || deviseEntreprise || "";
}

// Rend { avant, apres } quand le geste changerait la devise d'un dossier où un paiement est noté (même remboursé), sinon null.
export function refusDevise({ documentsAvant, documentsApres, paiements, deviseEntreprise }) {
  if (!(paiements || []).length) return null;
  const avant = deviseDuDossier(documentsAvant, deviseEntreprise);
  const apres = deviseDuDossier(documentsApres, deviseEntreprise);
  return avant === apres ? null : { avant, apres };
}

// Le code que la base lève (migration 285) : l'écran le traduit.
export const CODE_REFUS_DEVISE = "devise_paiements";
export const estRefusDevise = (erreur) => !!erreur && String(erreur.message || erreur).includes(CODE_REFUS_DEVISE);

// Le prix converti d'un service (migration 285, vente_convertie_valable) : seulement s'il vaut encore pour la devise du dossier, le prix de
// vente et la remise du moment de sa saisie. `remise` non fournie : elle n'est pas contrôlée (écrans qui ne la lisent pas).
export function venteConvertieValable(net, { vente, devise, remise = null }) {
  const n = net || {};
  const meme = (a, b) => (a === null || a === undefined || a === "" ? b === null || b === undefined || b === "" : Number(a) === Number(b));
  if (n.vente_convertie === null || n.vente_convertie === undefined || n.vente_convertie_devise !== devise || !meme(n.vente_convertie_origine, vente)) return null;
  if (remise !== null && Number(n.vente_convertie_remise || 0) !== Number(remise || 0)) return null;
  return Number(n.vente_convertie);
}
