// Payer depuis la fiche du partenaire (refonte D17, 06.12.2026) : ce que la fenêtre « Payer » coche d'office, le total par devise, ce qui éteint
// « Payer la sélection » et les services d'un partenaire qui attendent un geste. Logique pure, sans navigateur ni base.
// Rien de tout cela n'écrit : la fenêtre envoie à nets_payer les services que la personne a cochés, avec ce qu'elle a vu (`vu`). La base ne
// regarde jamais la date du service : choisir ce qui est coché d'office est un choix d'écran, sans migration.
// Fichier à part : paiements-partenaire-calc.mjs sert aussi au premier écran, qui n'a pas à porter ce code.
import { arrondi, ajouterJours } from "./calc.mjs";
import { dateFinService } from "./operations-calc.mjs";
import { payable, detailDu, compteDansDu } from "./paiements-partenaire-calc.mjs";

// Un service est passé quand sa FIN est strictement avant `ajd` (le jour de l'organisation) : un service de plusieurs jours (location) commencé
// hier et pas encore rendu court encore. La fin est le retour de la location (dateFinService), sinon la prise plus `details.jours` moins un, sinon
// le jour du service. Sans date, aujourd'hui ou à venir : pas passé. Sans jour de référence lisible, rien n'est passé : on ne coche jamais d'avance
// dans le doute.
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function finDuService(r) {
  const date = String((r && r.date_service) || "").slice(0, 10);
  if (!ISO.test(date)) return null;
  const fin = dateFinService({ ...r, date_service: date });
  const jours = Math.floor(Number(r.details && r.details.jours));
  return fin === date && jours > 1 ? ajouterJours(date, jours - 1) : fin;
}
export const servicePasse = (r, ajd) => ISO.test(String(ajd || "")) && (finDuService(r) || "9999-99-99") < ajd;

// Les services cochés d'office : à payer ET passés, les plus anciens d'abord (l'ordre de `detailDu`), au plus `max` (limite d'un paiement).
export const cocheesParDefaut = (lignes, ajd, max = Infinity) => new Set((lignes || []).filter((l) => payable(l) && servicePasse(l.reservation, ajd)).slice(0, max).map((l) => l.reservation.id));

// Le dû d'un lot de lignes, par devise : jamais une addition entre devises. `deviseDe(ligne)` : la devise de l'entreprise de la ligne.
// Rend [{ devise, total }] dans l'ordre où les devises apparaissent.
export function totauxParDevise(lignes, deviseDe = () => "") {
  const t = new Map();
  for (const l of lignes || []) {
    const d = String(deviseDe(l) || "");
    t.set(d, arrondi((t.get(d) || 0) + (l.reste || 0)));
  }
  return [...t].map(([devise, total]) => ({ devise, total }));
}

// Ce que la fenêtre dit de la sélection : combien de services, combien par devise, et pourquoi « Payer la sélection » reste éteint.
//   aucun_passe : aucun service passé n'est à payer, rien n'est coché d'avance : la personne peut cocher les autres ;
//   aucune_case : des services passés existent mais la personne a tout décoché ;
//   devises     : la sélection mélange des devises, un virement n'en a qu'une : on les paie séparément ;
//   trop        : plus de `max` services dans un même paiement.
export function etatSelection(lignes, coches, { ajd = "", deviseDe = () => "", max = Infinity } = {}) {
  const choisies = (lignes || []).filter((l) => coches.has(l.reservation.id));
  const parDevise = totauxParDevise(choisies, deviseDe);
  const passeesAPayer = (lignes || []).filter((l) => payable(l) && servicePasse(l.reservation, ajd)).length;
  const raison = !choisies.length ? (passeesAPayer ? "aucune_case" : "aucun_passe") : parDevise.length > 1 ? "devises" : choisies.length > max ? "trop" : null;
  return { choisies, parDevise, raison, actif: raison === null, aPayerAVenir: (lignes || []).filter((l) => payable(l) && !servicePasse(l.reservation, ajd)).length };
}

// Les services d'un partenaire qui attendent un geste (un reste à payer, une sortie en banque à noter ou à départager), de la même façon
// que l'écran Dû : ni annulé, ni payé sur place, ni dossier annulé. Les plus anciens d'abord, ceux qui restent à payer en tête.
export function servicesADuPartenaire(reservations, netDe, partenaireId, ecartees = new Set()) {
  return detailDu((reservations || []).filter((r) => r && r.partenaire_id === partenaireId && compteDansDu(r, ecartees)), netDe).filter((l) => l.reste > 0 || l.question || l.aNoter > 0);
}

// Le geste d'un ensemble de lignes : « payer » s'il reste un service payable, « repondre » s'il ne reste qu'une question sur une sortie en banque
// (rien ne se paie avant la réponse), « detail » pour une sortie à noter, null quand rien n'attend.
export const gesteDu = (lignes) => ((lignes || []).some(payable) ? "payer" : (lignes || []).some((l) => l.question) ? "repondre" : (lignes || []).some((l) => l.aNoter > 0) ? "detail" : null);
