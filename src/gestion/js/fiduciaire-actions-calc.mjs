// Fiduciaire : pour chaque motif « sans facture », l'action qui le règle (retour de Jérémy du 02.12.2026 : devant « Le prestataire n'est
// pas encore payé », aucun bouton ne permettait de le noter, il a fallu passer hors de l'outil). Un motif sans action est un défaut.
// Logique pure : la vue (views/fiduciaire-actions.mjs) dessine les boutons et ouvre la fenêtre de paiement.
// Les codes sont ceux de cibleAgence (fiduciaire-calc.mjs) et de MANQUE (fiduciaire-textes.mjs).
import { N_ } from "./i18n.mjs";

// Chaque motif : son action principale. `type` : « payer » ouvre la fenêtre « Payer » du service (paiements partenaires) ; « lien » mène
// à l'écran qui règle le manque.
const PAR_MOTIF = {
  prestataire_non_paye: { type: "payer", libelle: N_("Noter le paiement du prestataire") },
  prestataire_partiel: { type: "payer", libelle: N_("Noter le solde du prestataire") },
  client_non_solde: { type: "lien", vers: "paiement_client", libelle: N_("Noter le paiement du client") },
  commission_non_recue: { type: "lien", vers: "encaisser", libelle: N_("Encaisser la commission") },
  date_reception: { type: "lien", vers: "encaisser", libelle: N_("Compléter la date de réception") },
  prix_vente: { type: "lien", vers: "dossier", libelle: N_("Compléter le prix de vente") },
  marge_nulle: { type: "lien", vers: "dossier", libelle: N_("Revoir le prix de vente et le net") },
  service_supprime: { type: "lien", vers: "fiduciaire", libelle: N_("Voir les factures à annuler") },
  partenaire_change: { type: "lien", vers: "fiduciaire", libelle: N_("Voir les factures à annuler") },
};
export const MOTIFS_AVEC_ACTION = Object.keys(PAR_MOTIF);

// Les actions d'une ligne. `l` : { reservation_id, manque: [codes], date_service, signal (relevés : « sans_facture », « ecart ») }.
// `ctx` : { dossierId (du service, ou null s'il n'est pas chargé), nets (droit « prix nets »), ecrit (droit d'écrire les dossiers),
//   reste (ce qui reste à payer au prestataire, null si inconnu), banque (l'écran Banque est visible), sortiBanque (montant déjà sorti
//   en banque pour ce net), sortiLe (date de cette sortie) }.
// Renvoie [{ code, type, libelle, href?, secondaire? }], sans doublon : deux motifs qui mènent au même écran font un seul bouton.
export function actionsManque(l, ctx = {}) {
  const sortie = [];
  const vus = new Set();
  const ajouter = (a) => {
    const cle = a.type === "payer" ? "payer" : a.href;
    if (vus.has(cle)) return;
    vus.add(cle);
    sortie.push(a);
  };
  const dossier = ctx.dossierId ? `#/dossier/${ctx.dossierId}` : null;
  const mois = (date) => (/^\d{4}-\d{2}/.test(date || "") ? date.slice(0, 7) : "");
  // Relevés : une ligne « sans facture » sans aucun motif est prête, il ne manque que la facture ; une ligne « facturé, à revoir »
  // (part et facturé qui diffèrent) se règle par un avoir. Les deux se font dans l'écran des factures.
  if (l && l.signal === "sans_facture" && !((l.manque || []).length)) ajouter({ code: "facture_a_creer", type: "lien", href: "#/fiduciaire", libelle: N_("Créer la facture") });
  if (l && l.signal === "ecart") ajouter({ code: "ecart", type: "lien", href: "#/fiduciaire", libelle: N_("Revoir les factures de ce service") });
  for (const code of (l && l.manque) || []) {
    const regle = PAR_MOTIF[code];
    if (!regle) continue;
    if (regle.type === "payer") {
      // La fenêtre « Payer » demande les droits sur les nets et un reste à payer. Sinon, le dossier : la section « À payer aux partenaires »
      // y dit pourquoi (net à saisir, par exemple).
      if (ctx.nets && ctx.ecrit && ctx.reste > 0) ajouter({ code, type: "payer", libelle: regle.libelle });
      else if (dossier) ajouter({ code, type: "lien", href: dossier, libelle: ctx.nets && ctx.reste === 0 && ctx.sortiBanque ? N_("Voir le service dans le dossier") : N_("Compléter le net dans le dossier") });
      // Payé en partie pour de bon (le prestataire a coûté moins) : le net prévu se corrige dans le dossier.
      if (code === "prestataire_partiel" && dossier && ctx.nets) ajouter({ code, type: "lien", secondaire: true, href: `${dossier}#services`, libelle: N_("Corriger le net prévu") });
      // La banque a déjà sorti l'argent, ou peut l'avoir : le mois de la sortie connue, sinon celui du service.
      if (ctx.banque) {
        const m = mois(ctx.sortiLe) || mois(l.date_service);
        ajouter({ code, type: "lien", secondaire: true, href: m ? `#/banque?mois=${m}` : "#/banque", libelle: ctx.sortiBanque ? N_("Voir la sortie dans la Banque") : N_("Chercher la sortie dans la Banque") });
      }
      continue;
    }
    const href = regle.vers === "encaisser" ? "#/encaisser" : regle.vers === "fiduciaire" ? "#/fiduciaire" : regle.vers === "paiement_client" ? (dossier ? `${dossier}?paiement=1` : null) : dossier;
    if (href) ajouter({ code, type: "lien", href, libelle: regle.libelle });
  }
  return sortie;
}
