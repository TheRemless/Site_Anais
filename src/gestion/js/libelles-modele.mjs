// Les mots du nouveau dossier selon le modèle métier (MR-15, 29.11.2026). La clé est la façon de travailler que le modèle écrit dans les
// réglages (modeles-metier.mjs, `fonctionnement`) : jamais le nom ni le code d'une entreprise. Les lieux d'exemple viennent de exemple(cle) (exemples.mjs).
import { N_ } from "./i18n.mjs";
import { estTaxi } from "./taxi-calc.mjs";
import { departModele } from "./modeles-metier.mjs";

const EXCURSIONS = {
  presentation: N_("Indiquez le client et ses services. Les services et la facture se créent en même temps."),
  services: N_("Services"),
  aucunService: N_("Aucun service pour l'instant. Ajoutez une excursion, un transfert ou une activité de la base partenaires."),
  serviceManquant: N_("Ajoutez au moins un service."),
  ajouter: N_("Ajouter un service"),
  libelleLigne: N_("Description sur la facture"),
  hotel: N_("Hôtel"),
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
  presentation: N_("Indiquez le client et sa course. La réservation et sa confirmation de réservation se créent en même temps."),
  services: N_("Courses"),
  aucunService: N_("Aucune course pour l'instant. Ajoutez une course du catalogue, ou une course hors catalogue avec son pickup et son drop-off."),
  serviceManquant: N_("Ajoutez au moins une course."),
  ajouter: N_("Course du catalogue"),
  libelleLigne: N_("Libellé de la course"),
  hotel: N_("Hôtel ou adresse"),
  exempleNote: N_("Vol, bagages volumineux, demande particulière"),
  aideNote: N_("La remarque imprimée sur la confirmation de réservation se saisit avec chaque course."),
  document: N_("Réservation"),
  numeroManquant: N_("Indiquez le numéro de réservation."),
  creer: N_("Créer la réservation"),
  total: N_("Prix de la course : {montant}, payé au chauffeur"),
  personnes: false,
};

export const LIBELLES_DOSSIER = [EXCURSIONS, TRANSFERTS];
// Les transferts se reconnaissent à la façon de travailler enregistrée (estTaxi), tout autre modèle de cet écran parle d'excursions.
export const libellesDossier = (reglages) => (estTaxi(reglages) ? TRANSFERTS : EXCURSIONS);

// Réservations vides (MR-15, R386-15) : « fiche » sous la liste d'un dossier, « liste » dans l'écran Réservations. Les transferts créent la
// réservation avec la course, les excursions avec « Ajouter un service » ; seul le modèle à devis parle des lignes de partenaires du devis.
const VIDES_TRANSFERTS = {
  fiche: N_("Aucune réservation. Ajoutez une course au dossier, ou créez-la à la main."),
  liste: N_("Les réservations se créent depuis la fiche d'un dossier, avec sa course."),
};
const VIDES_EXCURSIONS = {
  fiche: N_("Aucune réservation. « Ajouter un service » met la prestation sur la facture et crée sa réservation."),
  liste: N_("Les réservations se créent depuis la fiche d'un dossier, avec « Ajouter un service »."),
};
const VIDES_DEVIS = {
  fiche: N_("Aucune réservation. Elles se créent depuis les lignes de partenaires du devis, ou à la main."),
  liste: N_("Les réservations se créent depuis la fiche d'un dossier, à partir des lignes de partenaires du devis."),
};
// La façon de travailler du modèle « agence d'excursions », lue sur le modèle lui-même (modeles-metier.mjs) et non écrite ici.
const FONCTIONNEMENT_EXCURSIONS = departModele("tour_agency").reglages.fonctionnement;
export const reservationsVides = (reglages) => (estTaxi(reglages) ? VIDES_TRANSFERTS : reglages && reglages.fonctionnement === FONCTIONNEMENT_EXCURSIONS ? VIDES_EXCURSIONS : VIDES_DEVIS);
