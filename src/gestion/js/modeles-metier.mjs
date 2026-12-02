// Modèles métier (étape 3 du SaaS, 17.11.2026) : les réglages de départ d'une entreprise créée par un client du logiciel.
// Chaque modèle choisit une façon de travailler (reglages.fonctionnement) et lui donne des textes neutres, dans la langue de l'organisation
// (français ou anglais, lot L7 : MR-06, MR-07) :
// aucun nom, lieu, chiffre ni moyen de paiement propre aux entreprises d'Anaïs (Koh Lanta, VIP Taxi Lanta, Mr. Brown, TWINT, PostFinance, Wise 3 %).
// Le client complète ensuite seul ses réglages (coordonnées, paiement, conditions, logo) après l'appel de mise en route.
// Les entreprises existantes ne passent jamais par ici : leurs réglages restent ceux de la base.

import { N_ } from "./i18n.mjs";
import { LIBELLES_EN, LIBELLES_FR, MESSAGES_DEFAUT, MOYENS_DEFAUT, ROLES_SYSTEME, completerReglages } from "./defauts.mjs";

export const MODELES = [
  {
    id: "travel_planner",
    fonctionnement: "sur_mesure",
    nom: N_("Voyages sur mesure"),
    description: N_("Devis, acompte, facture et carnet de voyage. Catalogue de formules et de prix."),
  },
  {
    id: "tour_agency",
    fonctionnement: "excursions",
    nom: N_("Excursions et activités"),
    description: N_("Facture directe sans devis, prestataires avec leurs prix nets, réservations et vouchers."),
  },
  {
    id: "transfers",
    fonctionnement: "taxi",
    nom: N_("Transferts et taxi"),
    description: N_("Booking confirmation sans facture, le client paie le chauffeur, commissions des chauffeurs."),
  },
];
export const MODELE_DEFAUT = "travel_planner";
export const modele = (id) => MODELES.find((m) => m.id === id) || MODELES.find((m) => m.id === MODELE_DEFAUT);
// Le modèle qui correspond à une façon de travailler déjà enregistrée (pour l'afficher dans Réglages).
export const modeleDuFonctionnement = (fonctionnement) => MODELES.find((m) => m.fonctionnement === fonctionnement) || modele(MODELE_DEFAUT);

// La devise de chaque pays proposé (ISO 4217), lue par pays.mjs : la seule table des pays.
export const DEVISES_PAYS = {
  TH: "THB", CH: "CHF", FR: "EUR", BE: "EUR", DE: "EUR", AT: "EUR", NL: "EUR", GB: "GBP", IE: "EUR", PT: "EUR",
  ES: "EUR", IT: "EUR", GR: "EUR", HR: "EUR", MA: "MAD", US: "USD", CA: "CAD", MX: "MXN", BR: "BRL", ID: "IDR",
  MY: "MYR", SG: "SGD", VN: "VND", KH: "KHR", PH: "PHP", JP: "JPY", AU: "AUD", NZ: "NZD", AE: "AED", ZA: "ZAR",
};

// Messages anglais des modèles : les textes types sans les phrases propres à Koh Lanta (avis, frais de parc national).
const NEUTRE = {
  "rappel-en": "Hello {prenom},\n\nA quick reminder for tomorrow: {prestation}.\nPickup at {heure} from {hotel}. Please be ready a few minutes early, with your voucher on your phone.\n\nHave a great day,\n{entreprise}",
  "avis-en": "Hello {prenom},\n\nWe hope you enjoyed {prestation}! If you have two minutes, a Google review would help us a lot:\n{lien_avis}\nThank you in advance.\n\nHope to see you again,\n{entreprise}",
};
const NEUTRE_FR = {
  "rappel-fr": "Bonjour {prenom},\n\nPetit rappel pour demain : {prestation}.\nPrise en charge à {heure} à {hotel}. Merci d'être prêt quelques minutes avant, avec votre voucher sur votre téléphone.\n\nBonne journée,\n{entreprise}",
};
// Les messages aux clients dans la langue de l'organisation ; ceux aux partenaires restent en anglais (langue de travail des prestataires).
const messagesLangue = (langue, garder) =>
  MESSAGES_DEFAUT.filter((m) => (m.pour === "client" ? m.langue === langue : m.langue === "en") && garder(m)).map((m) => ({ ...m, ...(NEUTRE[m.id] ? { corps: NEUTRE[m.id] } : NEUTRE_FR[m.id] ? { corps: NEUTRE_FR[m.id] } : {}) }));

// Transferts : confirmation et avis du lendemain réécrits sans la marque d'Anaïs, messages au chauffeur repris du mode taxi en anglais.
const MESSAGES_TRANSFERTS_FR = [
  { id: "taxi-confirmation-fr", pour: "client", cle: "confirmation", titre: "Confirmation de réservation envoyée", langue: "fr", corps: "Merci d'avoir choisi {entreprise}.\n\nVous trouverez la confirmation en pièce jointe : montrez-la au chauffeur à la prise en charge.\nDites-nous si tout est correct.\n\nLe paiement se fait directement au chauffeur.\n\nPour tout changement, prévenez-nous dès que possible.\n\nBonne journée,\n{entreprise}" },
  { id: "taxi-avis-fr", pour: "client", cle: "avis", titre: "Demande d'avis le lendemain", langue: "fr", corps: "Merci encore d'avoir choisi {entreprise} aujourd'hui.\n\nNous espérons que le trajet s'est bien passé. Si vous êtes satisfait, un avis Google nous aiderait beaucoup :\n{lien_avis}\n\nMerci de votre confiance et bon voyage !\n{entreprise}" },
];
const MESSAGES_TRANSFERTS = [
  { id: "taxi-confirmation-en", pour: "client", cle: "confirmation", titre: "Booking confirmation sent", langue: "en", corps: "Thank you for choosing {entreprise}.\n\nPlease see the attached confirmation and show it to the driver at pick-up.\nLet us know if everything is correct.\n\nPayment will be collected directly by the driver.\n\nIf you have any changes, please inform us as soon as possible.\n\nHave a nice day,\n{entreprise}" },
  { id: "taxi-avis-en", pour: "client", cle: "avis", titre: "Review request the day after", langue: "en", corps: "Thank you again for choosing {entreprise} today.\n\nWe hope you had a comfortable journey. If you were satisfied with our service, a Google review would help us a lot:\n{lien_avis}\n\nThank you for your trust, and safe travels!\n{entreprise}" },
  { id: "taxi-partenaire-en", pour: "partenaire", cle: "partenaire", titre: "New transfer", langue: "en", corps: "Hello {contact},\n\nNew transfer:\n• {prestation}\n• Date: {date}\n• Pickup: {hotel}{a_heure}\n• Drop-off: {dropoff}\n• {personnes}\n• Guest: {client}\n• Price: {prix}, paid to the driver\n• Ref: {reference}\n\nCan you confirm? Thank you" },
  { id: "taxi-annulation-en", pour: "partenaire", cle: "annulation", titre: "Cancellation", langue: "en", corps: "Hello {contact},\n\nPlease cancel transfer {reference}: {prestation} on {date}, guest {client}.\nSorry for the change, thank you" },
  { id: "taxi-commission-en", pour: "partenaire", cle: "commission", titre: "Commission for yesterday's transfer", langue: "en", corps: "Hello {contact},\n\nAbout yesterday's transfer: {prestation} on {date}, guest {client} ({prix}).\nHow much is the commission for this one?\n\nThank you" },
  { id: "taxi-commissions-en", pour: "partenaire", cle: "commissions", titre: "Commissions for the last transfers", langue: "en", corps: "Hello {contact},\n\nCould you tell me the commission for these transfers?\n{courses}\n\nThank you" },
];

// Sans TWINT ni PostFinance (suisses, propres à ZTP). Espèces d'abord quand le client paie sur place.
// Les libellés sont ceux que le client lit et modifie dans ses réglages : écrits dans sa langue (V-18), l'identifiant reste le même.
const MOYENS_EN = { virement: "Bank transfer", especes: "Cash", autre: "Other" };
const moyensLangue = (fr, ids) => ids.map((id) => ({ ...MOYENS_DEFAUT.find((m) => m.id === id), ...(!fr && MOYENS_EN[id] ? { label: MOYENS_EN[id] } : {}) }));
// Les rôles de départ d'un client, dans sa langue. « Éditeur » devient « Équipe » : l'éditeur, pour un client, c'est celui du logiciel.
const ROLES_DEPART = {
  fr: [{ nom: "Administrateur" }, { nom: "Équipe" }, { nom: "Lecteur" }],
  en: [
    { nom: "Administrator", description: "Full access to the company." },
    { nom: "Team", description: "Clients, files, quotes, invoices and payments. No settings, no deletion." },
    { nom: "Viewer", description: "Read-only access, amounts visible." },
  ],
};
const CIVILITES_EN = ["Mrs", "Mr", "Ms"];
const CIVILITES_FR = ["Madame", "Monsieur"];
// AU-08 : la couleur claire porte du texte blanc (bandeau « UNITÉ », « QTÉ », « TOTAL ») : #5d7686 donne 4,6 pour 1, au-dessus de 4,5.
const APPARENCE_NEUTRE = { couleur: "#2f4858", couleur_clair: "#5d7686" };
// Langue des textes de départ : celle de l'organisation, français ou anglais (l'anglais pour toute autre langue).
export const langueModele = (langue) => (String(langue || "").toLowerCase().startsWith("fr") ? "fr" : "en");
// Les conditions de paiement : le texte de la langue de l'entreprise et sa version anglaise (MR-06 : aucune fausse alerte « s'imprime en
// français » sur un document en anglais).
const variante = (fr, corps, cloture, corpsEn, clotureEn) => [{ id: "standard", nom: fr ? "Standard" : "Standard", corps, cloture, corps_en: corpsEn, cloture_en: clotureEn }];

// Réglages bruts d'une nouvelle entreprise (completerReglages les complète ensuite avec les valeurs neutres).
export function reglagesModele(id, { nom = "", devise = "", langue = "en" } = {}) {
  const r = reglagesBruts(id, { nom, devise, langue: langueModele(langue) });
  // Les devises proposées dans un document : celle du client d'abord (la liste par défaut est celle de ZTP : CHF, EUR, THB, USD).
  if (devise) r.listes.devises = [...new Set([devise, "USD", "EUR"])];
  return r;
}

function reglagesBruts(id, { nom, devise, langue }) {
  const m = modele(id);
  const fr = langue === "fr";
  const moyens = (ids) => moyensLangue(fr, ids);
  const commun = {
    fonctionnement: m.fonctionnement,
    emetteur: { nom },
    devise: devise || "",
    libelles: { ...(fr ? LIBELLES_FR : LIBELLES_EN) },
    libelles_en: { ...LIBELLES_EN },
    apparence: { ...APPARENCE_NEUTRE },
    // Lot L7 (documents-reglages-calc.mjs) : la langue des documents, la civilité, la Booking confirmation aux couleurs de l'entreprise,
    // ni transfert sans partenaire en Booking confirmation ni image de fond (habitudes d'une agence, que le client allume s'il le veut).
    // Le numéro fiscal s'imprime dès qu'il est rempli (V-02). Sans la clé, une entreprise d'avant ce lot ne l'imprime pas : elle coche la case.
    documents: { langue, civilite: m.id === "travel_planner", numero_fiscal: true },
    // La fiduciaire (factures de commission à un partenaire) : ni écran ni facture au départ, le client l'allume s'il en a besoin, quel que
    // soit son modèle (réglage fiduciaire.disponible, migration 191).
    fiduciaire: { actif: false, disponible: false },
    // Équivalents indicatifs : base = la devise du client, taux vides à remplir dans Réglages (jamais ceux de ZTP, base CHF).
    // Tant qu'un taux manque, un document ne propose aucune conversion (equivalents et tauxVers ignorent un taux vide).
    taux: { eur: null, thb: null },
  };
  if (m.id === "travel_planner")
    return {
      ...commun,
      messages: messagesLangue(langue, (x) => x.pour === "client" && ["reponse", "envoi_devis", "envoi_facture", "objet_devis", "objet_facture", "renvoi_facture", "objet_renvoi_facture", "avis"].includes(x.cle)),
      conditions: { acompte_pct: 0, delai_jours: 10, relance_jours: 7, solde_jours: 30, tva_mention: "", tva_mention_en: "", cgv_url: "" },
      numerotation: { mode: "sequence", prefixe: "", chiffres: 4 },
      dossier: { modele_bandeau: "{PAYS} - {PERIODE}", libelle_pays: "Destination" },
      listes: { pays: [], civilites: fr ? CIVILITES_FR : CIVILITES_EN, moyens: moyens(["virement", "paypal", "wise", "especes", "autre"]) },
      voucher: { booking_couleurs: "apparence", booking_direct: false, booking_image: "", pickup_environ: false },
      // Deux variantes : celle des devis et celle des factures (V-17 : sans elle, la première facture s'ouvrait sur un message d'erreur).
      textes: { variantes: [["standard", "Standard"], ["facture", fr ? "Facture" : "Invoice"]].flatMap(([id, nom]) => variante(fr, "", fr ? "Merci pour votre confiance.\nCordialement," : "Thank you for your trust.\nKind regards,", "", "Thank you for your trust.\nKind regards,").map((v) => ({ ...v, id, nom }))) },
    };
  if (m.id === "tour_agency")
    return {
      ...commun,
      messages: messagesLangue(langue, () => true),
      conditions: { acompte_pct: 0, delai_jours: 5, relance_jours: 7, tva_mention: "", tva_mention_en: "", cgv_url: "" },
      numerotation: { mode: "sequence", prefixe: "", chiffres: 4 },
      dossier: { modele_bandeau: "{PAYS} - {PERIODE}", libelle_pays: fr ? "Prestation" : "Service" },
      listes: { pays: fr ? ["Excursion", "Transfert"] : ["Tour", "Transfer"], civilites: fr ? CIVILITES_FR : CIVILITES_EN, moyens: moyens(["especes", "virement", "paypal", "wise", "autre"]) },
      // Trajets et règles (horaires des bateaux, parc national) viennent de Koh Lanta : masqués au départ, le client les rallume dans Réglages, Écrans.
      modules: { partenaires: true, reservations: true, messages: true, catalogue: null, trajets: false },
      voucher: { nom, booking_couleurs: "apparence", booking_direct: false, booking_image: "", pickup_environ: true },
      textes: { variantes: variante(fr, fr ? "Le paiement est dû avant la prestation." : "Payment is due before the service.", fr ? "Merci pour votre réservation !" : "Thank you for booking with us!", "Payment is due before the service.", "Thank you for booking with us!") },
    };
  return {
    ...commun,
    messages: [...(fr ? MESSAGES_TRANSFERTS_FR : []), ...MESSAGES_TRANSFERTS.filter((x) => !fr || x.pour !== "client")].map((x) => ({ ...x })),
    conditions: { acompte_pct: 0, delai_jours: 5, relance_jours: 7, tva_mention: "", tva_mention_en: "", cgv_url: "" },
    numerotation: { mode: "sequence", prefixe: "", chiffres: 4 },
    dossier: { modele_bandeau: "{PAYS} - {PERIODE}", libelle_pays: fr ? "Trajet" : "Route" },
    listes: { pays: [], civilites: fr ? CIVILITES_FR : CIVILITES_EN, moyens: moyens(["especes", "virement", "autre"]) },
    modules: { partenaires: true, reservations: true, messages: true, catalogue: null },
    // Pied de la booking confirmation : sans la marque, le lieu ni le paiement Wise d'Anaïs (textes-voucher.mjs, clés « b_… »).
    voucher: {
      nom,
      booking_couleurs: "apparence",
      booking_direct: false,
      booking_image: "",
      pickup_environ: false,
      textes: {
        b_paiement: "Payment will be collected by the driver directly",
        b_paiement_wise: "If you prefer to pay in advance, please let us know.",
        b_merci: `Thank you for choosing ${nom || "us"}, we look forward to driving you to your destination!`,
        b_signature: nom ? `${nom} Team` : "The team",
        b_lieu: nom || "Booking confirmation",
      },
    },
    textes: { variantes: variante(fr, fr ? "Paiement à l'arrivée." : "Payment on arrival.", fr ? "Merci !" : "Thank you!", "Payment on arrival.", "Thank you!") },
  };
}

// Catalogue d'exemple (formules d'un travel planner) : des intitulés en anglais, sans prix. Le client met les siens pendant l'appel,
// ou supprime les lignes. Les excursions et les transferts n'en ont pas : leurs prix vivent dans les partenaires.
const CATALOGUE_TRAVEL_PLANNER = [
  { kind: "formule", libelle: "Itinerary design", intro: "including:", puces: ["discovery call", "day-by-day itinerary", "transport options between stops"], prix: null },
  { kind: "formule", libelle: "Full trip planning", intro: "including:", puces: ["day-by-day itinerary", "accommodation selection", "transport and activity bookings", "support during the trip"], prix: null },
  { kind: "supplement", libelle: "Extra destination", intro: "", puces: [], prix: null },
];
export const catalogueModele = (id) => (modele(id).id === "travel_planner" ? CATALOGUE_TRAVEL_PLANNER.map((c) => ({ ...c, puces: [...c.puces] })) : []);

// Code court de la première entreprise : tiré du nom (« Agence Bleue » donne « agence-bleue »).
export const codeCourt = (nom) =>
  String(nom || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "agence";

// Tout le départ d'une entreprise créée depuis un modèle (migration 45) : la seule source pour la base (installer_entreprise),
// pour l'écran « Nouvelle entreprise » et pour la démo. Réglages complets, trois rôles (Administrateur d'abord), catalogue d'exemple.
export function departModele(id, { nom = "", devise = "", langue = "en" } = {}) {
  return {
    reglages: completerReglages(reglagesModele(id, { nom, devise, langue })),
    roles: ROLES_SYSTEME.map((r) => ({ ...r, ...ROLES_DEPART[langueModele(langue)][ROLES_SYSTEME.indexOf(r)] })).map((r) => ({ nom: r.nom, description: r.description, portee: r.portee, permissions: [...r.permissions], tous_droits: !!r.tous_droits })),
    catalogue: catalogueModele(id),
  };
}
