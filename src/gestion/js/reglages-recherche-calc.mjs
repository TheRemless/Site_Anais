// Les rubriques des Réglages et de l'Administration trouvables par la palette « / » (audit du 07.12.2026 : « devise », « corbeille » et
// « sauvegarde » ne rendaient rien). Logique pure : ce que la personne voit dans cette entreprise, et l'adresse qui y mène.
import { N_ } from "./i18n.mjs";

// `rubrique` : la clé de l'onglet des Réglages. `cible` : le titre exact du bloc à montrer (légende ou titre), écrit comme dans l'écran.
// `si` : enTaxi, surMesure (agence), exports (droit « exports.faire »), corbeille (droit « dossiers.supprimer »).
export const RUBRIQUES_REGLAGES = [
  { rubrique: "entreprise", cible: N_("Identité sur les documents"), titre: N_("Identité de l'entreprise"), mots: N_("nom adresse téléphone numéro fiscal licence identité") },
  { rubrique: "entreprise", cible: N_("Avis des clients"), titre: N_("Avis des clients"), mots: N_("lien avis google"), si: (c) => !c.surMesure },
  { rubrique: "entreprise", cible: N_("Bloc de contact du pied de page"), titre: N_("Bloc de contact du pied de page"), mots: N_("contact pied de page whatsapp e-mail site") },
  { rubrique: "paiement", cible: N_("Devise et paiement"), titre: N_("Devise et paiement"), mots: N_("devise monnaie banque iban compte paiement"), si: (c) => !c.enTaxi },
  { rubrique: "paiement", cible: N_("Devise"), titre: N_("Devise"), mots: N_("devise monnaie"), si: (c) => c.enTaxi },
  { rubrique: "paiement", cible: N_("QR code de paiement"), titre: N_("QR code de paiement"), mots: N_("qr code paiement"), si: (c) => !c.enTaxi },
  { rubrique: "fonctionnement", cible: N_("Dossiers"), titre: N_("Numérotation des dossiers"), mots: N_("numérotation numéro référence préfixe prochain") },
  { rubrique: "fonctionnement", cible: N_("Conditions"), titre: N_("Conditions et TVA"), mots: N_("acompte délai paiement tva conditions générales relance solde"), si: (c) => !c.enTaxi },
  { rubrique: "fonctionnement", cible: N_("Listes"), titre: N_("Listes et moyens de paiement"), mots: N_("moyens de paiement devises proposées civilités listes"), si: (c) => !c.enTaxi },
  { rubrique: "textes", cible: N_("Textes fixes des documents"), titre: N_("Textes des documents"), mots: N_("textes documents conditions de paiement libellés"), si: (c) => !c.enTaxi },
  { rubrique: "apparence", cible: N_("Logo et titre"), titre: N_("Logo et couleurs"), mots: N_("logo couleurs apparence titre") },
  { rubrique: "ecrans", cible: N_("Écrans de cette entreprise"), titre: N_("Écrans de cette entreprise"), mots: N_("écrans modules menu allumer activer") },
  { rubrique: "vouchers", cible: "", titre: N_("Vouchers"), mots: N_("voucher confirmation pickup"), si: (c) => !c.surMesure && !c.enTaxi },
  { rubrique: "vouchers", cible: "", titre: N_("Confirmation de réservation"), mots: N_("voucher confirmation pickup"), si: (c) => c.enTaxi },
  { rubrique: "donnees", cible: N_("Sauvegarde et exports"), titre: N_("Sauvegarde et exports"), mots: N_("sauvegarde export excel restaurer importer télécharger"), si: (c) => c.exports },
  { rubrique: "donnees", cible: N_("Dossiers supprimés"), titre: N_("Corbeille : dossiers supprimés"), mots: N_("corbeille supprimé restaurer récupérer dossier"), si: (c) => c.exports && c.corbeille },
  { rubrique: "historique", cible: N_("Historique des réglages"), titre: N_("Historique des réglages"), mots: N_("historique version revenir réglages") },
];

export const SECTIONS_ADMIN = [
  { section: "organisation", titre: N_("Organisation"), mots: N_("organisation fuseau pays langue format") },
  { section: "entreprises", titre: N_("Entreprises"), mots: N_("entreprise nouvelle société") },
  { section: "roles", titre: N_("Rôles et droits"), mots: N_("rôle droits permissions accès") },
  { section: "utilisateurs", titre: N_("Utilisateurs"), mots: N_("utilisateur personne inviter invitation accès compte équipe") },
];

const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const decouper = (s) => sansAccents(s).split(/[\s\-'’.,:()«»?!\/]+/).filter(Boolean);
// Chaque mot tapé commence un mot du texte (« sauveg » trouve « Sauvegarde », « art » ne trouve pas « partenaire »).
export function debutsDeMots(q, texte) {
  const mots = decouper(q);
  const dans = decouper(texte);
  return mots.length > 0 && mots.every((m) => dans.some((x) => x.startsWith(m)));
}

// `ctx` : { admin (administre cette entreprise), superAdmin, enTaxi, surMesure, exports, corbeille }. Rend [{ groupe, titre, href }], titres traduits.
export function rubriquesTrouvees(q, ctx, tr) {
  const sortie = [];
  if (ctx.admin)
    for (const r of RUBRIQUES_REGLAGES)
      if ((!r.si || r.si(ctx)) && debutsDeMots(q, `${tr("Réglages")} ${tr(r.titre)} ${tr(r.mots)}`)) sortie.push({ groupe: "reglages", titre: tr(r.titre), href: `#/reglages?r=${r.rubrique}${r.cible ? `&c=${encodeURIComponent(r.cible)}` : ""}` });
  if (ctx.superAdmin)
    for (const s of SECTIONS_ADMIN) if (debutsDeMots(q, `${tr("Administration")} ${tr(s.titre)} ${tr(s.mots)}`)) sortie.push({ groupe: "administration", titre: tr(s.titre), href: `#/admin?s=${s.section}` });
  return sortie;
}
