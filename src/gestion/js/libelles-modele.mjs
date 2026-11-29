// Les mots du nouveau dossier selon le modèle métier (MR-15, 29.11.2026). La clé est la façon de travailler que le modèle écrit dans les
// réglages (modeles-metier.mjs, `fonctionnement`) : jamais le nom ni le code d'une entreprise. Aucun lieu ni prénom d'une agence réelle.
import { N_ } from "./i18n.mjs";

const EXCURSIONS = {
  presentation: N_("Indiquez le client et ses services. Les services et la facture se créent en même temps."),
  services: N_("Services"),
  aucunService: N_("Aucun service pour l'instant. Ajoutez une excursion, un transfert ou une activité de la base partenaires."),
  serviceManquant: N_("Ajoutez au moins un service."),
  ajouter: N_("Ajouter un service"),
  libelleLigne: N_("Description sur la facture"),
  hotel: N_("Hôtel"),
  exempleHotel: N_("Hotel Sunset, Beach Road"),
  exempleNote: N_("Vol, allergies, demande particulière"),
  aideNote: N_("La remarque imprimée sur le voucher se saisit avec chaque service."),
  document: N_("Facture"),
  numeroManquant: N_("Indiquez le numéro de facture."),
  creer: N_("Créer la facture"),
  total: N_("Total de la facture : {montant}"),
  // Adultes et enfants du dossier : le prix enfant du catalogue sert dès l'ajout d'un service.
  personnes: true,
};

const TRANSFERTS = {
  presentation: N_("Indiquez le client et sa course. La réservation et sa Booking confirmation se créent en même temps."),
  services: N_("Courses"),
  aucunService: N_("Aucune course pour l'instant. Ajoutez une course du catalogue, ou une course hors catalogue avec son pickup et son drop-off."),
  serviceManquant: N_("Ajoutez au moins une course."),
  ajouter: N_("Course du catalogue"),
  libelleLigne: N_("Libellé de la course"),
  hotel: N_("Hôtel ou adresse"),
  exempleHotel: N_("Hotel Sunset, Beach Road"),
  exempleNote: N_("Vol, bagages volumineux, demande particulière"),
  aideNote: N_("La remarque imprimée sur la Booking confirmation se saisit avec chaque course."),
  document: N_("Réservation"),
  numeroManquant: N_("Indiquez le numéro de réservation."),
  creer: N_("Créer la réservation"),
  total: N_("Prix de la course : {montant}, payé au chauffeur"),
  personnes: false,
};

export const LIBELLES_DOSSIER = { excursions: EXCURSIONS, taxi: TRANSFERTS };
export const libellesDossier = (reglages) => LIBELLES_DOSSIER[reglages && reglages.fonctionnement] || EXCURSIONS;
