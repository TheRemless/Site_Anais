// Les refus de la base sur les paiements aux partenaires et leur message à l'écran. À part : les cartes de service de l'accueil n'ont besoin que de
// cela, et la fenêtre de paiement entière (avec ses calculs) entrait dans le premier écran (budget de vitesse, R438-03).
// paiements-partenaire-calc.mjs et views/paiement-partenaire.mjs les réexportent.
import { tr, N_ } from "./i18n.mjs";

// ---- Les règles de la base, rejouées pour la démonstration (store-local) ---------------------------------------------------------------
// Les refus de nets_payer, de nets_annuler_paiement et des gardes de la migration 236, mot pour mot : la base les lève en français, l'écran
// les reconnaît pour les dire dans sa langue (relecture R404-10).
export const REFUS_BASE = {
  introuvable: N_("Service introuvable, ou sans net à payer"),
  hors_du: N_("Ce service ne compte plus dans le dû : annulé ou payé sur place"),
  futur: N_("La date du paiement ne peut pas être dans le futur"),
  sans_net: N_("Net à saisir avant de payer ce service"),
  rien: N_("Rien à payer : montant nul, ou service déjà réglé"),
  trop: N_("Le montant dépasse ce qui reste à payer"),
  max: N_("50 versements au plus pour un service"),
  long: N_("Référence trop longue"),
  rapproche: N_("Ce paiement est rapproché d'une ligne de banque : rouvrez d'abord le mouvement dans Banque"),
  change: N_("Ce service a changé depuis son affichage : vérifiez ce qui est déjà payé"),
  autre: N_("Ce paiement est déjà enregistré avec un autre montant ou une autre date : fermez la fenêtre et vérifiez le service"),
  // Migration 255 : une sortie validée dans Banque attend sa réponse sur ce service.
  attend: N_("Une sortie en banque attend sur ce service : dites d'abord si elle est déjà notée"),
  sans_main: N_("Aucun paiement n'est noté à la main sur ce service"),
};

// Le refus de la base contenu dans un message d'erreur, ou null : la vue le traduit, sinon elle montre le message tel quel.
export const refusBase = (message) => Object.values(REFUS_BASE).find((t) => String(message || "").includes(t)) || null;

// Un refus de la base (nets_payer, nets_annuler_paiement, gardes de la migration 236) arrive en français : il se dit dans la langue de
// l'écran. Toute autre erreur garde son message.
export const messageRefus = (err) => {
  const refus = refusBase(err && err.message);
  return refus ? tr(refus) : (err && err.message) || "";
};
