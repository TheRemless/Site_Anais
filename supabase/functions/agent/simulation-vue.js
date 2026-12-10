// La simulation d'une carte telle que le modèle la lit (outil simuler_creation, résultat de proposer_dossier et proposer_reservation, et
// relecture). Sans identifiant, sans net ; le nom du partenaire seulement avec « partenaires.lire ».
// Clés choisies pour ne rien « sourcer » : memoDepuis (outils.js) relit les résultats d'outils et prend « prix » pour un prix rendu par un
// outil et une chaîne « HH:MM » pour une heure connue ; ici « montant » et « pickup HH:MM ».
import { libelleVoucher } from "./controles.js";
import { voitPartenaires } from "./outils.js";
import { entrepriseDe, estUnifie } from "./unifie.js";

const SENS = { aller_simple: "aller simple", aller_retour: "un des deux trajets d'un aller-retour", retour_depart: "retour au point de départ (pas de dépose)", activite: "activité (retour au pickup)", location: "location" };
const MANQUE = {
  offre_introuvable: "le tarif n'a pas été retrouvé au catalogue : le service resterait « à préciser »",
  prix_a_fixer: "prix à fixer",
  pickup_a_verifier: "pickup manquant : la création s'arrête",
  dropoff_a_verifier: "dépose manquante : la création s'arrête",
  sieges_a_choisir: "sièges à choisir : la création s'arrête",
};
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;

export function vuePourModele(simulation, carte, ctx = {}, partenaires = []) {
  if (!simulation) return null;
  const nom = (l) => (l.partenaire_id ? ((voitPartenaires(ctx, l.entite_id) && partenaires.find((p) => p.id === l.partenaire_id)) || {}).nom || "un partenaire" : "aucun");
  return simulation.services.map((l) => {
    const entreprise = estUnifie(ctx) ? (entrepriseDe(ctx, l.entite_id) || {}).slug : "";
    return {
      service: l.index + 1,
      texte: l.texte,
      ...(entreprise ? { entreprise } : {}),
      voucher: l.papier === "confirmation" ? "Booking confirmation" : l.papier === "aucun" ? "aucun (cette entreprise n'en imprime pas)" : libelleVoucher(l.voucher),
      ...(SENS[l.sens] ? { sens: SENS[l.sens] } : {}),
      ...(l.libelle !== undefined
        ? {
            libelle: l.libelle,
            date: l.date,
            heure: l.heure_pickup ? `pickup ${l.heure_pickup}` : "aucune",
            pickup: l.lieu_pickup,
            depose: l.depose,
            personnes: [pluriel(l.adultes, "adulte"), l.enfants ? pluriel(l.enfants, "enfant") : ""].filter(Boolean).join(", "),
            montant: l.montant,
            origine_prix: l.origine_prix || (l.montant === null ? "a_fixer" : "catalogue"),
            reglement: l.reglement === "sur_place" ? "sur place" : "chez nous",
            partenaire: nom(l),
          }
        : {}),
      ...(l.bloque ? { manque: MANQUE[l.bloque] || l.bloque } : {}),
      ...(((carte && carte.donnees) || {}).message_page ? { note: "message d'une page du carnet joint : la fiche reprendra le prix et les extras de la page" } : {}),
    };
  });
}
