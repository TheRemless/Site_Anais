// Demandes du site, D18 : ce qu'on peut faire d'une demande déjà traitée, et ce qu'on lui dit. Logique pure (tests/gestion-listes-demandes-voucher.test.js),
// chargée à la demande par views/demandes-site-suite.mjs : l'accueil, qui montre ces demandes, n'en a pas besoin.
//
// Ce que l'écran PERMET, et pourquoi (la base décide, l'écran ne contourne rien) :
//   - demande « nouvelle » : tous les gestes (confirmer, modifier, refuser, classer, « il n'a pas écrit »), la version relue juste avant d'écrire ;
//   - demande confirmée avec un dossier créé ici : l'écran ne défait RIEN. Le dossier porte le client, la facture et les services ; le défaire
//     d'ici laisserait ce qui a bougé (paiement, facture ou voucher parti) sans lien. L'écran dit où est le dossier et ce qui en a déjà bougé ;
//   - demande confirmée par un lien posé depuis un dossier (WhatsApp, Assistant) : « Annuler ce lien », 24 heures, déjà là (migration 72) ;
//   - demande refusée ou classée : elle ne revient PAS à « à traiter » depuis l'application. La base l'interdit (déclencheur demandes_site_une_fois,
//     migration 72, et règle d'écriture « statut <> nouvelle ») : il faudrait une fonction SQL avec verrou. Voir le rapport du lot Listes.

import { numeroWhatsApp } from "./demandes-site-calc.mjs";
import { PRODUITS_SITE } from "./site-produits.mjs";
import { lieuRenseigne } from "./operations-calc.mjs";

// Le numéro du bouton « Appeler » (D18) : celui de la feuille (E.164), sinon le numéro tapé tel quel (carte « à vérifier »), jamais complété ni deviné.
// « 0041… » devient « +41… » ; ce qui n'est ni chiffre ni « + » de tête s'en va. Moins de 6 chiffres : pas de bouton. Un champ qui porte deux numéros
// (« 079 123 45 67 / 044 555 66 77 », séparés par « / », « ; », une virgule, un retour à la ligne, « ou », « or » ou « et ») ou plus de 15 chiffres (le plus long
// numéro international) n'est jamais collé en un seul : pas de bouton, la carte montre le texte tel que le client l'a tapé.
export function numeroAppel(d) {
  const n = numeroWhatsApp(d);
  if (n) return n;
  const morceaux = String((d && d.telephone_saisi) || "").split(/[/;,\n]|\s(?:ou|or|et|and)\s/i).filter((m) => m.replace(/\D/g, "").length >= 6);
  if (morceaux.length !== 1) return "";
  const brut = morceaux[0].replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "").replace(/^00/, "+");
  const chiffres = brut.replace(/\D/g, "").length;
  return chiffres >= 6 && chiffres <= 15 ? brut : "";
}
// Le voucher de cette demande aura-t-il besoin d'un lieu de pickup (la même règle que operations-calc.mjs, controlesVoucher) ? Pas une location ; pas non plus une
// activité ni un billet de bateau (speedboat et ferry) sans heure de pickup, qui n'impriment aucune prise en charge. Un tour en bateau, un transfert, un taxi, un produit
// inconnu : oui.
export function lieuExigePourDemande(d) {
  const p = PRODUITS_SITE.find((x) => x.id === (d && d.produit_id)) || null;
  if (p && p.section === "rental") return false;
  if (p && (p.section === "activities" || p.id === "speedboat-ferry")) return lieuRenseigne(d.heure);
  return true;
}
// L'état du dossier créé par une confirmation, d'après ce que l'écran a déjà lu (rien n'est relu : documents et paiements ne se chargent
// qu'à l'ouverture du dossier).
//   « absent » : supprimé (la base met dossier_id à null), ou hors des droits de la personne ;
//   « annule » : dossier annulé ;
//   « avance » : a déjà bougé, `raisons` dit ce qu'on en sait (paiement reçu si la personne voit les montants, voucher noté envoyé, devis envoyé) ;
//   « ouvert » : rien de connu n'a bougé (une facture envoyée ne se voit qu'à l'ouverture du dossier).
export function avancementDossier(dossier, reservations = []) {
  if (!dossier) return { etat: "absent", raisons: [] };
  if (dossier.annule) return { etat: "annule", raisons: [] };
  const raisons = [];
  if (Number(dossier.recu) > 0) raisons.push("paiement");
  if ((reservations || []).some((r) => r && r.dossier_id === dossier.id && r.statut !== "annule" && r.details && r.details.envois && r.details.envois.client)) raisons.push("voucher");
  if (dossier.devis_envoye_le) raisons.push("devis");
  return { etat: raisons.length ? "avance" : "ouvert", raisons };
}

// Le cas d'une demande pour l'écran : « confirmee_ouvert », « confirmee_avance », « confirmee_annule », « confirmee_absent », « refusee », « classee »,
// ou null (à traiter, ou confirmée par un lien posé depuis un dossier : « Annuler ce lien » suffit).
export function casDeLaDemande(d, { dossier = null, reservations = [] } = {}) {
  if (!d || d.statut === "nouvelle") return null;
  if (d.statut === "refusee" || d.statut === "classee") return d.statut;
  if (d.statut !== "confirmee" || (d.decision && d.decision.relie)) return null;
  return `confirmee_${avancementDossier(d.dossier_id ? dossier : null, reservations).etat}`;
}

// D18 (b), « Remettre en attente » (migration 280, demande_site_rouvrir) : la même règle que la base. null : permis ; sinon le motif.
// Refusée ou classée : oui. Confirmée : seulement si son dossier n'existe plus (`dossier` null) ou est annulé. Déjà à traiter : « deja ».
export function refusRouvrir(d, { lit = true, ecrit = true, dossier = null } = {}) {
  if (!d || !lit) return "introuvable";
  if (!ecrit) return "droit";
  if (d.statut === "nouvelle") return "deja";
  if (d.statut === "refusee" || d.statut === "classee") return null;
  if (d.statut === "confirmee") return !d.dossier_id || !dossier || dossier.annule ? null : "dossier_actif";
  return "statut";
}

// « Qui et quand » : la date de traitement (posée par la base à chaque changement de statut) ou null.
export const traceTraitement = (d) => {
  const t = Date.parse(d && d.traitee_le);
  return Number.isFinite(t) && d.statut !== "nouvelle" ? { le: new Date(t).toISOString(), par: d.traitee_par || null } : null;
};
