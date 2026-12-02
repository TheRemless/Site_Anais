// Textes imprimés sur les vouchers de Secret et la Booking confirmation de Taxi, réglables dans Réglages > Vouchers (lot B du 17.11.2026).
// Une clé par ligne, avec le texte d'aujourd'hui comme défaut : un champ vidé revient au défaut. Toujours en anglais (le client les lit).
// Logique pure, sans DOM, testée dans tests/gestion-lot-b-vouchers.test.js.
import { N_ } from "./i18n.mjs";
import { PHRASE_RAMASSAGE, PAIEMENT_CHAUFFEUR } from "./message-voucher-calc.mjs";
import { avant190 } from "./documents-reglages-calc.mjs";
import { TEXTES_FR } from "./textes-voucher-fr.mjs";
import { modeleDuFonctionnement } from "./modeles-metier.mjs";

// L'entreprise de transferts (mode taxi) : sa Booking confirmation est la seule que ses réglages montrent. Lu par le modèle métier, jamais par un nom.
const enTransferts = (reglages) => !!reglages && modeleDuFonctionnement(reglages.fonctionnement).id === "transfers";

// Groupes affichés dans les réglages. `titre` : en français (interface) ; chaque ligne : [clé, texte par défaut].
export const GROUPES_VOUCHER = [
  {
    titre: N_("Titres et en-tête"),
    cles: [
      ["titre_billet", "Boat Ticket Voucher"],
      ["titre_bateau", "Boat Tour Voucher"],
      ["titre_transfert", "Transfer Voucher"],
      ["titre_activite", "Activity & Tour Voucher"],
      ["titre_location", "Rental Voucher"],
      ["numero", "Voucher No."],
      ["date_emission", "Date"],
      ["licence", "Licence"],
      ["whatsapp", "Whatsapp"],
      ["email", "E-mail"],
      ["rubrique_client", "CUSTOMER DETAILS"],
      ["rubrique_reservation", "BOOKING DETAILS"],
      ["rubrique_paiement", "PAYMENT DETAILS"],
    ],
  },
  {
    titre: N_("Client"),
    cles: [
      ["nom_client", "Guest Name"],
      ["telephone", "WhatsApp / Phone"],
      ["hotel", "Hotel / Accommodation"],
      ["chambre", "Room No"],
    ],
  },
  {
    titre: N_("Lignes de la réservation"),
    cles: [
      ["route", "Route"],
      ["date_trajet", "Travel Date"],
      ["heure_depart", "Departure Time"],
      ["heure_arrivee", "Arrival Time"],
      ["bateau", "Boat"],
      ["compagnie", "Company"],
      ["embarcadere", "Departure Pier / Check-in Point"],
      ["pickup_hotel", "Hotel Pickup"],
      ["a_heure", "at"],
      ["environ", "around"],
      // La phrase du message sous le voucher pour un ramassage partagé (Jérémy, 29.11.2026, relecture de la PR 383, R383-08).
      ["phrase_ramassage", PHRASE_RAMASSAGE],
      ["passagers", "Number of Passengers"],
      ["invites", "Number of Guests"],
      ["adultes", "Adults"],
      ["enfants", "Children"],
      ["bebes", "Infants"],
      ["bagages", "Luggage"],
      ["nom_tour", "Tour Name"],
      ["date", "Date"],
      ["horaires", "Tour Hours"],
      ["quai", "Departure Pier"],
      ["heure_pickup", "Pickup Time"],
      ["lieu_pickup", "Pickup Location"],
      ["type_tour", "Tour Type"],
      ["join", "Join Tour"],
      ["prive", "Private Tour"],
      ["operateur", "Company / Operator"],
      ["pickup_retour", "Pickup and return"],
      ["programme_trajet", "Plan"],
      ["duree", "Duration"],
      ["drop_off", "Drop-off Location"],
      ["vol", "Flight Number"],
      ["type_transfert", "Transfer Type"],
      ["taxi_prive", "Private Taxi"],
      ["minivan_prive", "Private Minivan"],
      ["minivan_partage", "Shared Minivan"],
      ["vehicule", "Vehicle"],
      ["type_moteur", "Type / Engine"],
      ["prise", "Pickup Date & Time"],
      ["retour", "Return Date & Time"],
      ["lieu_retour", "Return Location"],
      ["duree_location", "Rental Duration"],
      ["jour", "day"],
      ["jours", "days"],
      ["conducteur", "Driver's Name"],
      ["permis", "Driving Licence"],
      ["equipement", "Equipment"],
      ["activite", "Activity / Tour"],
      ["programme", "Program / Option"],
      ["date_heure", "Date & Time"],
      ["remarques", "Remarks"],
      ["ref_operateur", "Operator ref."],
      // Les options du service (26.11.2026).
      ["options", "Options"],
    ],
  },
  {
    titre: N_("Paiement"),
    cles: [
      ["prix_total", "Total Price"],
      ["montant_total", "Total Amount"],
      ["prix_personne", "Price per Person"],
      ["tarif_jour", "Daily Rate"],
      ["caution", "Security Deposit"],
      ["parc", "National Park Fee"],
      ["parc_inclus", "Included"],
      ["parc_non_inclus", "Not Included"],
      ["statut_paiement", "Payment Status"],
      ["paye", "Paid"],
      ["paye_tout", "Paid in Full"],
      ["acompte", "Deposit Paid"],
      ["en_attente", "Payment Pending"],
      ["sur_place_billet", "Pay at Counter"],
      ["sur_place_bateau", "Pay at Pier / Provider"],
      ["sur_place_transfert", "Pay Driver Directly"],
      ["sur_place_activite", "Pay on Arrival"],
      // Acompte versé sur un service payé sur place (26.11.2026).
      ["montant_verse", "Amount Already Paid"],
      ["reste_sur_place", "Balance to Pay on Arrival"],
      // Frais de parc non inclus : leur montant et le total du jour, service et frais de parc ensemble (01.12.2026).
      ["parc_jour", "National Park Fee to Pay on the Day"],
      ["total_jour", "Total to Pay on the Day"],
    ],
  },
  {
    titre: N_("Consignes"),
    cles: [
      ["checkin", "Check-in"],
      ["lobby", "Please be ready in your hotel lobby a few minutes before the pickup time, with this voucher and your passport or ID."],
      ["conditions_location", "Rental terms"],
    ],
  },
];

// Booking confirmation du mode taxi : le modèle d'Anaïs (12.11.2026). `paiement_wise` reste tel quel (décision 6 du 17.11.2026) ; il est
// seulement modifiable comme le reste. `{ENTREPRISE}` : le nom de l'entreprise du voucher, en capitales (migration 44 : les textes d'Anaïs,
// avec sa marque écrite en toutes lettres, sont dans ses réglages).
export const GROUPES_BOOKING = [
  {
    titre: N_("Titre et rubriques"),
    cles: [
      ["b_titre_1", "BOOKING"],
      ["b_titre_2", "CONFIRMATION"],
      ["b_nom", "NAME"],
      ["b_date", "DATE"],
      ["b_pickup", "PICK UP LOCATION"],
      ["b_pickup_retour", "PICK UP AND RETURN"],
      ["b_heure", "PICK UP TIME"],
      ["b_programme", "PLAN"],
      ["b_duree", "DURATION"],
      ["b_dropoff", "DROP OFF LOCATION"],
      ["b_passagers", "PASSENGERS"],
      ["b_bagages", "LUGGAGE"],
      ["b_prix", "TOTAL PRICE"],
      ["b_remarques", "REMARKS"],
      ["b_verse", "ALREADY PAID"],
      ["b_reste", "BALANCE TO PAY"],
      ["b_options", "OPTIONS"],
      ["b_tous_frais", "(all fees included)"],
      ["b_contact", "CONTACT US:"],
    ],
  },
  {
    titre: N_("Textes"),
    cles: [
      ["b_intro", "We’re happy to confirm your booking details as follows:"],
      ["b_paiement", "Payment will be collected in cash by the driver directly"],
      ["b_paiement_wise", "If you prefer to pay in advance, please let us know."],
      // Tout est déjà payé (26.11.2026) : rien à payer au chauffeur.
      ["b_paiement_paye", "Your transfer is fully paid: nothing to pay to the driver."],
      ["b_attente", "Your driver will be waiting for you at the meeting point."],
      ["b_changement", "If your plan changes, please let us know as soon as possible."],
      ["b_merci", "Thank you for choosing {ENTREPRISE}, we look forward to driving you to your destination!"],
      ["b_salutation", "Kind regards,"],
      ["b_signature", "{ENTREPRISE} Team"],
      // La phrase {paiement} du message envoyé avec la Booking confirmation, quand le client paie le chauffeur (lot L7).
      ["m_paiement", PAIEMENT_CHAUFFEUR],
    ],
  },
];

// Défauts d'avant le lot L7 (17.11.2026, textes d'Anaïs et paiement Wise) : la migration 190 les écrit dans les réglages des entreprises
// existantes qui ne les avaient pas changés ; une entreprise sans bloc `documents` (démo locale d'avant le lot) les garde ici, jusqu'au
// retrait de l'ancien écran. Une entreprise neuve a les défauts neutres ci-dessus.
export const HISTORIQUE_190 = Object.freeze({
  b_paiement_wise: "(or you can pay through Wise with a 3% fee, please inform us before)",
  b_merci: "Thank you for choosing {ENTREPRISE} – we look forward to driving you safely and comfortably to your destination! 🚐✨",
  m_paiement: "Payment will be collected in cash directly by the driver (or you can pay through Wise before your transfer (3% fee), please let us know before.)",
});

// Booking confirmation de Secret Travel & Tour (Jérémy, 18.11.2026) : le modèle « Minivan Booking Confirmation », mot pour mot, pour les transferts
// payés au chauffeur sans partenaire (taxi indépendant, voucher de Mook). Les rubriques (NAME, DATE…), le titre et « CONTACT US: » sont ceux de
// la Booking confirmation de Taxi (clés « b_… »). `{ENTREPRISE}` : le nom de l'entreprise du voucher, en capitales comme sur le modèle.
export const GROUPES_BOOKING_SECRET = [
  {
    titre: N_("Booking confirmation des transferts payés au chauffeur"),
    cles: [
      ["bs_intro", "We’re happy to confirm your transport reservation details:"],
      ["bs_info", "IMPORTANT INFORMATION & PAYMENT:"],
      ["bs_paiement", "Payment: To be paid directly in cash to your driver upon arrival/pickup."],
      ["bs_paiement_paye", "Payment: fully paid, nothing to pay to your driver."],
      ["bs_rencontre", "Meeting Point: Your assigned driver will be holding a sign with your name at the designated meeting area."],
      ["bs_assistance", "Assistance: For any urgent changes or flight delays, please contact us immediately on WhatsApp."],
      ["bs_merci", "Thank you for booking with {ENTREPRISE}!\nWe wish you a pleasant journey. ✨"],
      ["bs_signature", "{ENTREPRISE} Team"],
    ],
  },
];

// Le lieu sous la signature est l'adresse du bloc d'en-tête (« Adresse sur une ligne ») ; ce texte ne sert que quand elle est vide.
export const DEFAUTS_TEXTES = { ...Object.fromEntries([...GROUPES_VOUCHER, ...GROUPES_BOOKING, ...GROUPES_BOOKING_SECRET].flatMap((g) => g.cles)), b_lieu: "" };

// ---- Les langues du voucher (V3, 02.12.2026) -----------------------------------------------------------------------------------
// Une table de textes par langue : l'anglais (les textes ci-dessus, DEFAUTS_TEXTES) et le français (textes-voucher-fr.mjs). Une langue de plus
// (l'allemand) est un fichier textes-voucher-de.mjs, une entrée dans TABLES et une dans voucher-mots.mjs (formats) : aucun autre code.
// Les textes modifiés par l'agence : `voucher.textes` pour l'anglais (là où ils étaient avant le lot, ceux de Zwald restent les siens),
// `voucher.textes_<code>` pour les autres langues.
export const LANGUES_VOUCHER = [
  { code: "en", nom: "English" },
  { code: "fr", nom: N_("Français") },
];
export const LANGUE_PAR_DEFAUT = "en";
export const estLangueVoucher = (code) => LANGUES_VOUCHER.some((l) => l.code === code);

// Les textes qui ne sont pas des lignes de la liste d'en haut : fin des vouchers de Secret, consignes de check-in par défaut, phrases du
// message qui accompagne le voucher, nom du fichier. En anglais, ils vivent ailleurs (réglages du bloc Vouchers, operations-calc.mjs, messages de
// l'entreprise) et ne changent pas : cette table ne sert qu'à garder la même liste de clés dans toutes les langues.
export const AUTRES_TEXTES = {
  merci: "Thank you for booking with {entreprise}!\nWe wish you a wonderful day.",
  merci_transfert: "Thank you for booking with {entreprise}!\nWe wish you a wonderful journey.",
  note_transfert: "Your driver will be waiting for you at the meeting point.\nIf your plan changes, please let us know as soon as possible.",
  msg_pickup_heure: "Your pickup will be {heure}.",
  msg_pickup_lieu: "Pickup location: {lieu}.",
  msg_a_heure: "at {heure}",
  a_heure_environ: "at",
  lieu_pickup_location: "Pickup Location",
  msg_deja_paye: "Your transfer is already paid.",
  msg_reste: "The remaining {montant} will be collected in cash directly by the driver.",
  msg_jour_billet: "trip",
  msg_jour_bateau: "trip",
  msg_jour_transfert: "transfer",
  msg_jour_activite: "activity",
  message_voucher: "Thank you for booking with {entreprise}. ✨\n\nPlease find your voucher attached and keep it on your phone for the day of your {jour}.\nLet us know if everything is correct.\n\n{pickup}\n\nIf anything changes, please let us know as soon as possible.\n\nHave a nice day ☀️\n{entreprise} 🌴",
  message_booking: "Thank you for choosing {ENTREPRISE}. ✨\n\nPlease see the attached confirmation and show it to the driver at pick-up.\nLet us know if everything is correct\n\n{paiement}\n\nIf you have any changes, please inform us as soon as possible.\n\nHave a nice day ☀️\n{ENTREPRISE} 🌴",
  fichier_voucher: "Voucher",
  fichier_booking: "Booking confirmation",
  fichier_vouchers: "Vouchers",
  fichier_bookings: "Booking confirmations",
};
// Les trois textes de fin des vouchers de Secret, réglables par langue autre que l'anglais (en anglais : « Texte de fin », « Texte de fin des
// vouchers de transfert » et « Note des vouchers de transfert » du bloc Vouchers).
export const GROUPE_FIN = { titre: N_("Fin du voucher"), cles: ["merci", "merci_transfert", "note_transfert"].map((k) => [k, AUTRES_TEXTES[k]]) };

export const TABLES = { en: { ...DEFAUTS_TEXTES, ...AUTRES_TEXTES }, fr: TEXTES_FR };
// Les textes livrés d'une langue : l'anglais d'une entreprise d'avant la migration 190 garde ceux d'alors.
const defautsDe = (reglages, langue) => (langue === "en" && reglages && avant190(reglages) ? { ...TABLES.en, ...HISTORIQUE_190 } : TABLES[langue] || TABLES.en);
export const cleReglageTextes = (langue) => (langue === "en" ? "textes" : `textes_${langue}`);

// La fonction qui donne le texte d'une clé pour ces réglages et cette langue : celui saisi dans `voucher.textes` (`textes_fr`…), sinon le défaut
// de la langue. Un texte fait seulement d'espaces vaut le défaut (un champ vidé ne doit jamais imprimer un intitulé vide). `figes` : les textes
// gardés à l'envoi du voucher (ils passent avant tout, voir figerVoucher dans views/voucher.mjs).
export function textesVoucher(reglages, langue = LANGUE_PAR_DEFAUT, figes = null) {
  const saisis = (reglages && reglages.voucher && reglages.voucher[cleReglageTextes(langue)]) || {};
  const defauts = defautsDe(reglages, langue);
  return (cle) => {
    if (figes && typeof figes[cle] === "string") return figes[cle];
    const v = saisis[cle];
    return typeof v === "string" && v.trim() ? v.trim() : defauts[cle] ?? TABLES.en[cle] ?? cle;
  };
}

// Les clés que l'écran des réglages montre à cette entreprise, et que son voucher lit (V3, relecture de la PR 447) : Taxi n'a que sa Booking confirmation ; les autres ont
// le voucher, la Booking confirmation des transferts payés au chauffeur (sans « tous frais compris », avec ses propres textes « bs_… ») et la phrase de paiement du message.
// Une clé qu'elle ne voit pas ne se signale pas : l'agence ne pourrait ni la saisir ni la reprendre.
const cles = (g) => g.flatMap((x) => x.cles.map(([k]) => k));
export function clesAffichees(reglages, booking = null) {
  const taxi = enTransferts(reglages);
  const voucher = taxi ? [] : cles(GROUPES_VOUCHER);
  const confirmation = taxi ? cles(GROUPES_BOOKING) : [...cles([GROUPES_BOOKING[0]]).filter((k) => k !== "b_tous_frais"), ...cles(GROUPES_BOOKING_SECRET), "m_paiement"];
  return [...new Set([...(booking === true ? [] : voucher), ...(booking === false ? [] : confirmation)])];
}

// Les textes que l'agence a personnalisés en anglais et qui n'ont pas de français (V3) : l'anglais de Zwald propose par exemple un paiement par Wise avec 3 % de
// frais (migration 190), le français livré n'en dit rien, car ce sont des faits de l'agence et non du logiciel. Rend [{ cle, texte }] : les textes saisis en
// anglais (`voucher.textes` : la migration 190 y a écrit le texte Wise de Zwald ; les trois textes de fin de `voucher`) qui diffèrent du texte livré, affichés dans les réglages de cette
// entreprise, sans équivalent dans cette langue. `booking` : true pour la Booking confirmation, false pour le voucher, null pour les deux (l'écran des réglages).
// Une entreprise qui part des réglages livrés n'a donc aucune alerte.
export function textesSeulementEn(reglages, langue, booking = null) {
  if (langue === LANGUE_PAR_DEFAUT) return [];
  const v = (reglages && reglages.voucher) || {};
  const saisis = v.textes || {};
  const propres = v[cleReglageTextes(langue)] || {};
  const plein = (x) => typeof x === "string" && x.trim() !== "";
  const out = [];
  for (const cle of clesAffichees(reglages, booking)) {
    const texte = plein(saisis[cle]) && saisis[cle].trim() !== TABLES.en[cle] ? saisis[cle].trim() : "";
    if (texte && !plein(propres[cle])) out.push({ cle, texte });
  }
  const taxi = enTransferts(reglages);
  if (booking !== true && !taxi) for (const cle of ["merci", "merci_transfert", "note_transfert"]) if (plein(v[cle]) && v[cle].trim() !== TABLES.en[cle] && !plein(propres[cle])) out.push({ cle, texte: v[cle].trim() });
  return out;
}

// Ce qui s'enregistre : seulement les textes différents du défaut (un défaut qui change plus tard reste suivi).
export function textesAEnregistrer(saisis, langue = LANGUE_PAR_DEFAUT) {
  const defauts = TABLES[langue] || TABLES.en;
  return Object.fromEntries(Object.entries(saisis || {}).filter(([k, v]) => typeof v === "string" && v.trim() && v.trim() !== defauts[k]).map(([k, v]) => [k, v.trim()]));
}

// Les textes qu'un voucher (ou une Booking confirmation) imprime, à figer à l'envoi : les clés de ses groupes, sans les phrases du message.
export const clesDuModele = (booking) => (booking ? [...GROUPES_BOOKING, ...GROUPES_BOOKING_SECRET] : GROUPES_VOUCHER).flatMap((g) => g.cles.map(([k]) => k)).concat(booking ? [] : ["a_heure_environ", "lieu_pickup_location"]);
export const textesFiges = (t, booking = false) => Object.fromEntries(clesDuModele(booking).map((k) => [k, t(k)]));
