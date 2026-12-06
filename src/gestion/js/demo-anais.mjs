// Démonstration d'Anaïs (/gestion/?demo) et valeurs propres à l'organisation de Zwald, chargées seulement en ?demo (store-local.mjs) et
// par les tests. Rien d'ici n'est proposé à une agence neuve : ses valeurs de départ sont dans defauts.mjs (lot L3, 29.11.2026).
// Les mêmes valeurs sont écrites dans les réglages de Zwald par la migration 171 (docs/gestion/migration-171-images-entreprises.sql) :
// tests/gestion-l3-demo-defauts.test.js vérifie que les deux ne divergent pas et que les réglages complétés de Zwald restent identiques.

import { enrichirDemoStats } from "./demo-stats.mjs";
import { completerReglages, ROLES_SYSTEME, CONTENU_DEFAUT, nouvelleLigne, REGLES_PARTENAIRE_NEUTRES, LIBELLES_EN, MESSAGES_TAXI, MOYENS_DEFAUT, uid } from "./defauts.mjs";

// ---- Conditions de paiement de ZTP (devis avec QR Wise, ou coordonnées envoyées par e-mail) et leur version anglaise ----
// Texte de départ jusqu'au 8 novembre 2026 (taux de change écrit en dur, « de la facture » sur un devis) : reconnu pour proposer la version anglaise.
export const ANCIEN_COND_QR = `Un acompte de {acompte}% de la facture (non-remboursable) est demandé à la signature du devis, payable à {delai} jours, le reste du montant est à verser à la réception du carnet de voyage.
Modes de paiement :
- Virement bancaire en CHF.
- Paiement en EUR (1 CHF = 1,10€) possible sur demande (via PayPal ou virement bancaire)
- **Paiement facile avec un compte Wise** : scannez le QR code et réglez dans votre devise habituelle (CHF ou Euro). Je pourrai alors le changer en THB pour moi, sans frais supplémentaires pour vous.`;

export const COND_QR = `Un acompte de {acompte} % du montant total ({acompte_chf}) est demandé à la signature du devis. Il n'est pas remboursable et doit être réglé dans un délai de {delai} jours. Le solde est à verser à la réception du carnet de voyage.
Modes de paiement :
- Virement bancaire en CHF.
- Paiement en EUR possible sur demande{indicatif}, par PayPal ou par virement bancaire.
- **Paiement par Wise** : scannez le QR code et réglez en CHF ou en EUR.`;

export const COND_EMAIL = `Un acompte de {acompte} % du montant total est demandé à la signature du devis. Cet acompte est **non remboursable** et doit être réglé dans un délai de {delai} jours suivant l'acceptation du devis.
Le solde de {solde} % est à régler à la réception du carnet de voyage final.

Le montant total de la prestation s'élève à **{total}**{indicatif}.
Afin d'éviter les frais liés aux virements internationaux, le paiement peut être effectué facilement via **Wise**, en CHF ou en EUR, selon votre préférence.
_Les coordonnées de paiement Wise sont indiquées dans l'e-mail accompagnant le devis._`;

// Versions anglaises des deux conditions de départ. Un document en anglais les prend quand la variante n'a pas de version anglaise à elle
// ET que son texte français est resté celui de départ : sinon elle retomberait en français sur un document anglais.
export const COND_QR_EN = `A deposit of {acompte}% of the total amount ({acompte_chf}) is required when the quote is signed. It is non-refundable and must be paid within {delai} days. The balance is due when the travel booklet is delivered.
Payment methods:
- Bank transfer in CHF.
- Payment in EUR on request{indicatif}, by PayPal or bank transfer.
- **Pay with Wise**: scan the QR code and pay in CHF or EUR.`;
export const COND_EMAIL_EN = `A deposit of {acompte} % of the total amount is required when the quote is signed. This deposit is **non-refundable** and must be paid within {delai} days of acceptance.
The remaining {solde} % is due when the final travel booklet is delivered.

The total price of the services is **{total}**{indicatif}.
To avoid international transfer fees, you can pay through **Wise**, in CHF or EUR, as you prefer.
_The Wise payment details are in the e-mail that came with the quote._`;

// Une variante de ZTP dont le texte français est resté celui de départ s'imprime avec sa version anglaise sur un document anglais
// (conditionsDocument, defauts.mjs). La migration 171 écrit cette « traduction de départ » dans les variantes « qr » et « email » de ZTP.
export const TRADUCTIONS_ZTP = {
  qr: { fr: [COND_QR, ANCIEN_COND_QR], en: COND_QR_EN },
  email: { fr: [COND_EMAIL], en: COND_EMAIL_EN },
};

// ---- Valeurs de départ d'avant le lot L3 que Zwald garde (reprise de la migration 171) ----
// Une clé absente des réglages enregistrés reçoit sa valeur d'avant ; une clé déjà écrite n'est jamais touchée.
export const REPRISE_ZWALD = {
  taux: { eur: 1.058, thb: 40.54 },
  listes: { devises: ["CHF", "EUR", "THB", "USD"] },
  apparence: { couleur: "#0b9999", couleur_clair: "#53b7b7" },
  voucher: { merci: "Thank you for booking with {entreprise}!\nWe wish you a wonderful day.", merci_transfert: "Thank you for booking with {entreprise}!\nWe wish you a wonderful journey.", note_transfert: "Your driver will be waiting for you at the meeting point.\nIf your plan changes, please let us know as soon as possible." },
  options: { thai: true },
  // Le paiement d'une course de taxi (MR-03) et les moyens cités tant qu'une facture d'excursion n'est pas payée (MR-04).
  paiement_chauffeur: { avance: "Wise", frais_pct: 3 },
  dossier: { moyens_attente: ["virement", "wise", "especes"] },
  // Bandeau du site : le modèle proposé d'office à un nouveau bandeau (bandeau-calc.mjs, bandeauDepart).
  bandeau_site: { type: "sea", modele: "sea-today" },
  // Facture locale (comptabilité du pays) : la devise proposée d'office.
  facture_locale: { devise: "THB" },
  // Exemples en gris des champs : ceux de Koh Lanta (exemples.mjs).
  exemples: "lanta",
};
// Liste des moyens d'une entreprise sur mesure de Zwald jamais enregistrée : la liste complète d'avant (avec TWINT et PostFinance).
export const MOYENS_ZTP = ["virement", "wise", "paypal", "twint", "postfinance", "especes", "autre"];

const estObjet = (v) => v && typeof v === "object" && !Array.isArray(v);
function combler(base, ajout) {
  const out = estObjet(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(ajout)) {
    if (!(k in out)) out[k] = structuredClone(v);
    else if (estObjet(v) && estObjet(out[k])) out[k] = combler(out[k], v);
  }
  return out;
}
// La reprise de la migration 171, en JavaScript (la démo d'Anaïs et les tests) : mêmes règles que le SQL.
export function repriseZwald(brut) {
  const r = combler(brut || {}, REPRISE_ZWALD);
  const f = r.fonctionnement;
  if (!(r.listes && Array.isArray(r.listes.moyens)) && (!f || f === "sur_mesure")) r.listes = { ...r.listes, moyens: MOYENS_ZTP.map((id) => MOYENS_DEFAUT.find((m) => m.id === id)) };
  const variantes = r.textes && Array.isArray(r.textes.variantes) ? r.textes.variantes : null;
  if (variantes) r.textes = { ...r.textes, variantes: variantes.map((v) => (v && TRADUCTIONS_ZTP[v.id] && !v.traduction_depart && !v.corps_en ? { ...v, traduction_depart: structuredClone(TRADUCTIONS_ZTP[v.id]) } : v)) };
  return r;
}
export const completerZwald = (brut) => completerReglages(repriseZwald(brut));

// Messages du mode taxi de la démo : ceux de defauts.mjs, la confirmation avec la phrase Wise de VIP Taxi Lanta (12.11.2026).
const CONFIRMATION_TAXI_ANAIS = "Thank you for choosing {entreprise}. ✨\n\nPlease see the attached confirmation and show it to the driver at pick-up.\nLet us know if everything is correct\n\nPayment will be collected in cash directly by the driver (or you can pay through Wise before your transfer (3% fee), please let us know before.)\n\nIf you have any changes, please inform us as soon as possible.\n\nHave a nice day ☀️";
export const MESSAGES_TAXI_ANAIS = MESSAGES_TAXI.map((m) => (m.id === "taxi-confirmation-en" ? { ...m, corps: CONFIRMATION_TAXI_ANAIS } : m));

// ---------------------------------------------------------------------------------------------
// Démonstration : trois entreprises fictives, deux utilisateurs, des dossiers à tous les statuts.
// ---------------------------------------------------------------------------------------------
// La destination à passeport et les compagnies écrites par la migration 43 pour les entreprises d'Anaïs : la démonstration a les mêmes.
export const COMPAGNIES_DEMO = ["Lomprayah", "Seatran"];
// `lieux` : départ ou arrivée qui demande la consigne de check-in « passeport » ; `mentions` : mots qui, dans le libellé, ajoutent seulement la note.
export const DESTINATION_PASSEPORT_DEMO = {
  lieux: ["Langkawi"],
  mentions: ["Malaysia", "Malaisie"],
  note_en: "Travelling to or from Langkawi (Malaysia): please bring your passport, valid for at least six months.",
  note_fr: "Trajet vers ou depuis Langkawi (Malaisie) : prévoyez votre passeport, valable au moins six mois.",
};
const REGLAGES_DEMO_AGENCE = completerZwald({
  destinations_passeport: [DESTINATION_PASSEPORT_DEMO],
  compagnies: COMPAGNIES_DEMO,
  emetteur: { nom: "Agence démo", adresse: "1 rue de l'Exemple\n00000 Ville", telephone: "+00 00 000 00 00", licence: "00/00000", contact: "Prénom Nom\n+00 00 000 00 00 (WhatsApp)\ncontact@exemple.com" },
  paiement: { texte: "Banque: Banque démo\nIBAN: CH00 0000 0000 0000 0000 0\nSwift: XXXXXXXXXXX\nPrénom Nom\n0000 Ville", },
  devise: "CHF",
  conditions: { acompte_pct: 50, delai_jours: 10, relance_jours: 7, tva_mention: "TVA non applicable", cgv_url: "" },
  numerotation: { mode: "initiales", prefixe: "" },
  dossier: { modele_bandeau: "VOYAGE EN {PAYS} - {PERIODE}", libelle_pays: "Pays" },
  listes: { pays: ["Thaïlande", "Indonésie", "Vietnam"] },
  apparence: { logo: "assets/logo.png", titre_image: "assets/title.png", type_images: { devis: "assets/devis.png", facture: "assets/facture.png" }, qr_image: "assets/qr-wise.png", qr_pseudo: "@pseudo-wise" },
  libelles: { qr_titre: "WISE - virements internationaux" },
  textes: {
    variantes: [
      { id: "qr", nom: "Avec QR Wise dans le pied de page", corps: COND_QR, cloture: "Merci pour votre confiance !\nJe reste à votre disposition pour toute question ou demande supplémentaire.\nCordialement," },
      { id: "email", nom: "Coordonnées de paiement envoyées par e-mail", corps: COND_EMAIL, cloture: "Merci pour votre confiance !\nNous restons à votre disposition pour toute question ou demande supplémentaire.\nCordialement," },
    ],
  },
});

const REGLAGES_DEMO_TOURS = completerZwald({
  destinations_passeport: [DESTINATION_PASSEPORT_DEMO],
  compagnies: COMPAGNIES_DEMO,
  emetteur: { nom: "Excursions démo", adresse: "2 chemin de la Plage\n00000 Ville", telephone: "+00 00 000 00 01", licence: "00/00001", contact: "Équipe démo\ncontact@exemple.com" },
  paiement: { texte: "Banque: Banque démo\nNuméro de compte: 000-0-00000-0\nTitulaire: Excursions démo" },
  devise: "THB",
  conditions: { acompte_pct: 0, delai_jours: 5, relance_jours: 7, tva_mention: "", cgv_url: "" },
  numerotation: { mode: "sequence", prefixe: "EX" },
  fonctionnement: "excursions",
  voucher: { licence: "11/00000", email: "contact@exemple.com" },
  // Personne responsable de la démo (migration 44) : son prénom dans les écrans de l'assistante et de la fiduciaire.
  responsable: { prenom: "Nina", prenom_th: "นีน่า" },
  dossier: { modele_bandeau: "{PAYS} - {PERIODE}", libelle_pays: "Service" },
  listes: { pays: ["Excursion", "Transfer"] },
  libelles: LIBELLES_EN,
  textes: { variantes: [{ id: "standard", nom: "Standard", corps: "Payment is due on the day of the service.\nBank transfer or cash accepted.", cloture: "Thank you for your trust!" }] },
});

const REGLAGES_DEMO_TAXI = completerZwald({
  destinations_passeport: [DESTINATION_PASSEPORT_DEMO],
  compagnies: COMPAGNIES_DEMO,
  emetteur: { nom: "Taxi démo", adresse: "3 route de l'Aéroport\n00000 Ville", telephone: "+00 00 000 00 02", contact: "Taxi démo\ncontact@exemple.com" },
  // Taxi n'émet aucune facture : ni texte de paiement ni liste de pays (le client paie le chauffeur).
  paiement: { texte: "" },
  devise: "THB",
  conditions: { acompte_pct: 0, delai_jours: 5, relance_jours: 7, tva_mention: "", cgv_url: "" },
  numerotation: { mode: "sequence", prefixe: "TX" },
  fonctionnement: "taxi",
  messages: MESSAGES_TAXI_ANAIS,
  // Personne responsable de la démo (migration 44) : son prénom dans les écrans de l'assistante et de la fiduciaire.
  responsable: { prenom: "Nina", prenom_th: "นีน่า" },
  voucher: { whatsapp: "+00 00 000 00 02", email: "contact@exemple.com" },
  dossier: { modele_bandeau: "{PAYS} - {PERIODE}", libelle_pays: "Trajet" },
  listes: { pays: [] },
  libelles: LIBELLES_EN,
  textes: { variantes: [{ id: "standard", nom: "Standard", corps: "Payment on arrival.", cloture: "Thank you!" }] },
});

export function donneesDemo(ajd, ajouterJours) {
  const j = (n) => ajouterJours(ajd, n);
  const e1 = { id: uid(), created_at: j(-90), slug: "agence", nom: "Agence démo", actif: true, ordre: 1 };
  const e2 = { id: uid(), created_at: j(-90), slug: "excursions", nom: "Excursions démo", actif: true, ordre: 2 };
  const e3 = { id: uid(), created_at: j(-90), slug: "taxi", nom: "Taxi démo", actif: true, ordre: 3 };
  const admin = { user_id: uid(), email: "admin@demo.local", nom: "Administratrice démo", super_admin: true, actif: true };
  const assistante = { user_id: uid(), email: "assistante@demo.local", nom: "Saisie démo", super_admin: false, actif: true };
  const stagiaire = { user_id: uid(), email: "stagiaire@demo.local", nom: "Stagiaire démo", super_admin: false, actif: true };
  const comptable = { user_id: uid(), email: "comptable@demo.local", nom: "Comptable démo", super_admin: false, actif: true };
  const voucheuse = { user_id: uid(), email: "vouchers@demo.local", nom: "Saisie taxi démo (vouchers et factures)", super_admin: false, actif: true };
  // Partenaire chauffeur (migration 115) : aucun accès à une entreprise, seulement ses courses de Taxi en thaï et sa commission.
  const chauffeurDemo = { user_id: uid(), email: "chauffeur@demo.local", nom: "Partenaire chauffeur démo (ses courses)", super_admin: false, actif: true };
  // Lot D : une personne qui lit et répond sur WhatsApp, sans réglages ni nets (ce que voit un employé de l'accueil).
  const accueil = { user_id: uid(), email: "accueil@demo.local", nom: "Accueil WhatsApp démo", super_admin: false, actif: true };
  const roles = [];
  const roleDe = {};
  for (const e of [e1, e2, e3]) {
    for (const r of ROLES_SYSTEME) {
      const ro = { id: uid(), created_at: j(-90), entite_id: e.id, nom: r.nom, description: r.description, portee: r.portee, permissions: [...r.permissions], systeme: true, tous_droits: !!r.tous_droits };
      roles.push(ro);
      roleDe[`${e.id}:${r.nom}`] = ro.id;
    }
  }
  const rSans = { id: uid(), created_at: j(-30), entite_id: e3.id, nom: "Sans chiffres", description: "Voit les clients et les dossiers, jamais les montants.", portee: "toute", permissions: ["clients.lire", "dossiers.lire"], systeme: false };
  const rSes = { id: uid(), created_at: j(-30), entite_id: e2.id, nom: "Ses dossiers", description: "Travaille uniquement sur les dossiers dont elle est responsable.", portee: "mes_dossiers", permissions: ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire", "documents.ecrire", "finances.voir", "paiements.ecrire"], systeme: false };
  const rVouchers = { id: uid(), created_at: j(-1), entite_id: e3.id, nom: "Vouchers et factures fiduciaire", description: "En thaï : l'écran « Nouveau voucher » et les factures pour la fiduciaire de toutes les courses de Taxi (jamais les nets). Ni menu, ni autres écrans.", portee: "toute", permissions: ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire", "documents.ecrire", "finances.voir", "partenaires.lire", "vouchers.seul", "fiduciaire.preparer"], systeme: false };
  // Comme en production : l'Éditeur plus la préparation des factures pour la fiduciaire (ni nets, ni avoirs), sans les prix de vente (décision 3, 17.11.2026).
  const editeur2 = roles.find((r) => r.entite_id === e2.id && r.nom === "Éditeur");
  const rFiduciaire = { id: uid(), created_at: j(-1), entite_id: e2.id, nom: "Éditeur + factures fiduciaire", description: "Les droits de l'Éditeur sans les prix de vente, plus la préparation et l'envoi des factures pour la fiduciaire (jamais les nets).", portee: editeur2.portee, permissions: [...editeur2.permissions.filter((d) => d !== "partenaires.prix"), "fiduciaire.preparer"], systeme: false };
  const rWhatsApp = (e) => ({ id: uid(), created_at: j(-1), entite_id: e.id, nom: "Accueil WhatsApp", description: "Lit la boîte et répond aux clients. Ni réglages de WhatsApp, ni prix nets.", portee: "toute", permissions: ["clients.lire", "dossiers.lire", "partenaires.lire", "whatsapp.lire", "whatsapp.repondre"], systeme: false });
  const rWa2 = rWhatsApp(e2);
  const rWa3 = rWhatsApp(e3);
  roles.push(rSans, rSes, rVouchers, rFiduciaire, rWa2, rWa3);
  const membres = [
    { user_id: assistante.user_id, entite_id: e2.id, role_id: roleDe[`${e2.id}:Éditeur`] },
    { user_id: assistante.user_id, entite_id: e3.id, role_id: roleDe[`${e3.id}:Éditeur`] },
    // L'agence aussi (assemblage, 06.12.2026) : un compte de saisie sans les nets dans chacune des trois entreprises, pour la matrice des droits.
    { user_id: assistante.user_id, entite_id: e1.id, role_id: roleDe[`${e1.id}:Éditeur`] },
    { user_id: stagiaire.user_id, entite_id: e2.id, role_id: rSes.id },
    { user_id: comptable.user_id, entite_id: e3.id, role_id: rSans.id },
    { user_id: voucheuse.user_id, entite_id: e2.id, role_id: rFiduciaire.id },
    { user_id: voucheuse.user_id, entite_id: e3.id, role_id: rVouchers.id },
    { user_id: accueil.user_id, entite_id: e2.id, role_id: rWa2.id },
    { user_id: accueil.user_id, entite_id: e3.id, role_id: rWa3.id },
  ];
  const reglages = { [e1.id]: REGLAGES_DEMO_AGENCE, [e2.id]: REGLAGES_DEMO_TOURS, [e3.id]: REGLAGES_DEMO_TAXI };

  const clients = [];
  const dossiers = [];
  const documents = [];
  const paiements = [];
  const catalogue = [];
  const client = (e, civilite, prenom, nom, adresse, tel) => {
    const c = { id: uid(), created_at: j(-30), entite_id: e.id, civilite, prenom, nom, adresse, telephone: tel, email: "", notes: "" };
    clients.push(c);
    return c;
  };
  const contenu = (bandeau, lignes, colonnes, extra = {}) => ({ ...CONTENU_DEFAUT(), bandeau, colonnes, lignes, variante: extra.variante || "", ...extra });
  const ligne = (libelle, montant) => nouvelleLigne("ligne", { libelle, montant });
  const bloc = (libelle, puces, unite, qte) => nouvelleLigne("bloc", { libelle, intro: "comprenant:", puces, unite, qte });
  const ajoute = (e, c, creeLe, pays, bandeau, extra, devis, facture, pais) => {
    const rg = reglages[e.id];
    const initiales = `${c.prenom[0]}${c.nom[0]}`;
    const ref = rg.numerotation.mode === "sequence" ? `${rg.numerotation.prefixe}-${creeLe.slice(0, 4)}-${String(dossiers.filter((d) => d.entite_id === e.id).length + 1).padStart(4, "0")}` : `${initiales}${creeLe.replaceAll("-", "")} ${pays}`;
    const d = { id: uid(), created_at: creeLe, entite_id: e.id, ref, client_id: c.id, pays, bandeau, date_depart: null, date_retour: null, accepte_le: null, annule: false, notes: "", ...extra };
    dossiers.push(d);
    if (devis) documents.push({ id: uid(), created_at: creeLe, updated_at: creeLe, entite_id: e.id, dossier_id: d.id, type: "devis", date_emission: creeLe, envoye_le: null, ...devis });
    if (facture) documents.push({ id: uid(), created_at: j(0), updated_at: j(0), entite_id: e.id, dossier_id: d.id, type: "facture", date_emission: ajd, envoye_le: null, ...facture });
    (pais || []).forEach((p) => paiements.push({ id: uid(), created_at: p.date, entite_id: e.id, dossier_id: d.id, type: "acompte", moyen: "virement", origine_montant: null, origine_devise: "", note: "", ...p }));
  };

  // Entreprise 1 : cinq dossiers à tous les statuts
  const c1 = client(e1, "Madame", "Hélène", "Marchand", "Rue du Lac 12\n1204 Genève, Suisse", "+41 79 000 00 01");
  const c2 = client(e1, "Monsieur", "Julien", "Rochat", "Chemin des Vignes 4\n1004 Lausanne, Suisse", "+41 79 000 00 02");
  const c3 = client(e1, "Madame", "Sophie", "Perrin", "12 rue des Fleurs\n74000 Annecy, FR", "+33 6 00 00 00 03");
  const c4 = client(e1, "Monsieur", "Marc", "Delaye", "Rue Centrale 8\n1700 Fribourg, Suisse", "+41 79 000 00 04");
  const regions = (l) => [bloc("Formule “par région”", ["création de l'itinéraire personnalisé", "sélection d'hébergements par région", "carnet de voyage personnalisé"]), ...l.map(([n, m]) => ligne(n, m))];
  const duo = (jours) => [bloc("Formule complète DUO", ["conception de l'itinéraire sur mesure", "sélection d'hébergements par ville", "carnet de voyage personnalisé"], 40, jours)];
  const b = (m) => `VOYAGE EN THAÏLANDE - ${m}`;
  ajoute(e1, c1, j(-1), "Thaïlande", b("DÉCEMBRE 2026"), {}, { contenu: contenu(b("DÉCEMBRE 2026"), regions([["Bangkok", 120], ["Chiang Mai", 120], ["Koh Lanta", 150]]), "total", { variante: "qr" }) });
  ajoute(e1, c2, j(-9), "Thaïlande", b("JANVIER 2027"), {}, { envoye_le: j(-9), contenu: contenu(b("JANVIER 2027"), duo(12), "detail", { variante: "qr" }) });
  ajoute(e1, c3, j(-20), "Thaïlande", b("FÉVRIER 2027"), { accepte_le: j(-14), date_depart: j(95) }, { envoye_le: j(-20), contenu: contenu(b("FÉVRIER 2027"), regions([["Bangkok", 120], ["Koh Lanta", 150]]), "total", { variante: "qr" }) });
  ajoute(e1, c4, j(-50), "Thaïlande", b("NOVEMBRE 2026"), { accepte_le: j(-45), date_depart: j(18), date_retour: j(32) }, { envoye_le: j(-50), contenu: contenu(b("NOVEMBRE 2026"), duo(14), "detail", { variante: "qr" }) }, { contenu: contenu(b("NOVEMBRE 2026"), duo(14), "detail", { variante: "qr" }) }, [{ date: j(-40), montant: 280 }]);
  ajoute(e1, c1, j(-80), "Thaïlande", b("SEPTEMBRE 2026"), { accepte_le: j(-75), date_depart: j(-20), date_retour: j(-6) }, { envoye_le: j(-80), contenu: contenu(b("SEPTEMBRE 2026"), regions([["Chiang Mai", 120], ["Koh Lanta", 150]]), "total", { variante: "qr" }) }, null, [{ date: j(-70), montant: 135 }, { date: j(-25), montant: 135, type: "solde" }]);
  [["formule", "Formule “par région”", null], ["formule", "Formule complète DUO", 40], ["region", "Bangkok", 120], ["region", "Chiang Mai", 120], ["region", "Koh Lanta", 150]].forEach(([kind, libelle, prix], i) => {
    catalogue.push({ id: uid(), created_at: j(-90), entite_id: e1.id, kind, libelle, intro: kind === "formule" ? "comprenant:" : "", puces: kind === "formule" ? ["création de l'itinéraire personnalisé", "carnet de voyage personnalisé"] : [], prix, ordre: i + 1, actif: true });
  });

  // Entreprise 2 : excursions, facturation directe en bahts, sans devis ni catalogue. Comme chez Secret, tout ce que voit le client est en anglais.
  const c5 = client(e2, "Monsieur", "Ben", "Walker", "Hotel Sunset, Room 12\nKoh Lanta", "+44 7000 000000");
  const c6 = client(e2, "Madame", "Anna", "Keller", "Hotel Palm, Bungalow 3\nKoh Lanta", "+49 160 0000000");
  ajoute(e2, c5, j(-6), "Excursion", "Excursion - 4 Islands", { accepte_le: j(-6), responsable_id: assistante.user_id }, null, { created_at: j(-6), date_emission: j(-6), envoye_le: j(-6), contenu: contenu("Excursion - 4 Islands", [nouvelleLigne("ligne", { libelle: "4 Islands by longtail, full day", unite: 1200, qte: 2 })], "detail") });
  ajoute(e2, c6, j(-2), "Transfer", "Airport transfer", { accepte_le: j(-2), responsable_id: stagiaire.user_id }, null, { created_at: j(-2), date_emission: j(-2), contenu: contenu("Airport transfer", [ligne("Krabi Airport → Koh Lanta, private minivan", 1500)], "total") }, [{ date: j(-1), montant: 1500, type: "solde", moyen: "especes" }]);

  // Entreprise 3 : taxi (mode taxi : pas de facture montrée, tout payé au chauffeur). Les réservations sont ajoutées plus bas.
  const c7 = client(e3, "Madame", "Lea", "Moreau", "Hotel Sea, Koh Lanta", "+33 6 00 00 00 07");
  const c8 = client(e3, "Monsieur", "Tom", "Becker", "Villa Demo, Klong Nin", "+49 170 0000008");
  const course = (libelle, montant) => nouvelleLigne("ligne", { libelle, unite: montant, qte: 1, paye_sur_place: true });
  const lc7 = course("Private minivan: Krabi Airport → Koh Lanta", 1800);
  const lc8 = course("Private minivan: Koh Lanta → Phuket Airport", 2700);
  ajoute(e3, c7, j(-3), "", "Private minivan: Krabi Airport → Koh Lanta", { accepte_le: j(-3), date_depart: j(-1), responsable_id: assistante.user_id }, null, { contenu: contenu("", [{ ...lc7, date_service: j(-1) }], "detail", { langue: "en" }) });
  ajoute(e3, c8, j(-1), "", "Private minivan: Koh Lanta → Phuket Airport", { accepte_le: j(-1), date_depart: j(1) }, null, { contenu: contenu("", [{ ...lc8, date_service: j(1) }], "detail", { langue: "en" }) });
  // Une course d'avant-hier encore sans commission : la carte « Commissions à demander » la garde et la groupe avec celle d'hier.
  const c9 = client(e3, "Monsieur", "Noah", "Schmid", "Lanta Demo Resort, Long Beach", "+41 79 000 00 09");
  const lc9 = course("Private Taxi: Koh Lanta → Ao Nang", 2700);
  ajoute(e3, c9, j(-4), "", "Private Taxi: Koh Lanta → Ao Nang", { accepte_le: j(-4), date_depart: j(-2) }, null, { contenu: contenu("", [{ ...lc9, date_service: j(-2) }], "detail", { langue: "en" }) });
  // Deux courses à venir pour l'écran du partenaire chauffeur : aujourd'hui depuis l'aéroport avec un vol, et un aller-retour dans trois jours.
  const c10 = client(e3, "Madame", "Mia", "Fischer", "Lanta Demo Villas, Kantiang", "+49 151 0000010");
  const lc10 = course("Private Taxi: Krabi Airport → Koh Lanta", 2300);
  ajoute(e3, c10, j(-2), "", "Private Taxi: Krabi Airport → Koh Lanta", { accepte_le: j(-2), date_depart: j(0) }, null, { contenu: contenu("", [{ ...lc10, date_service: j(0) }], "detail", { langue: "en" }) });
  const c11 = client(e3, "Monsieur", "Liam", "Dupont", "Lanta Demo Lodge, Klong Khong", "+33 6 00 00 00 11");
  const lc11 = course("Private Taxi: Old Town tour", 1500);
  ajoute(e3, c11, j(-1), "", "Private Taxi: Old Town tour", { accepte_le: j(-1), date_depart: j(3) }, null, { contenu: contenu("", [{ ...lc11, date_service: j(3) }], "detail", { langue: "en" }) });

  // Entreprise 2 : quatre partenaires fictifs avec leurs tarifs, leurs nets et les trajets de deux compagnies de bateaux.
  const partenaires = [];
  const partenaires_prives = [];
  const prestations = [];
  const prestations_nets = [];
  const trajets = [];
  const trajets_nets = [];
  const partenaire = (nom, categorie, groupe, role, extra = {}) => {
    const p = { id: uid(), created_at: j(-90), updated_at: j(-90), entite_id: e2.id, nom, nom_thai: "", categorie, groupe, role, contact: {}, regles: {}, contrat: {}, notes: "", ordre: partenaires.length + 1, actif: true, ...REGLES_PARTENAIRE_NEUTRES, ...extra };
    partenaires.push(p);
    return p;
  };
  const prestation = (p, famille, groupe, libelle, prix, unite, net, details = {}, extra = {}) => {
    const x = { id: uid(), created_at: j(-90), updated_at: j(-90), entite_id: e2.id, partenaire_id: p ? p.id : null, famille, groupe, libelle, libelle_en: "", details, prix_vente: prix, unite, sur_place: false, ordre: prestations.length + 1, actif: true, ...extra };
    prestations.push(x);
    if (net != null) prestations_nets.push({ id: uid(), entite_id: e2.id, prestation_id: x.id, net, net_enfant: null, note: "" });
    return x;
  };
  const trajet = (p, de, vers, mode, depart, arrivee, duree, ad, adn, ch, chn, fenetres = [], periode = "Whole contract period") => {
    const t = { id: uid(), created_at: j(-90), entite_id: e2.id, partenaire_id: p.id, numero: trajets.length + 1, de, vers, mode, depart, arrivee, duree, prix_adulte: ad, prix_enfant: ch, bebe: "Free", periode, fenetres, actif: true };
    trajets.push(t);
    trajets_nets.push({ id: uid(), entite_id: e2.id, trajet_id: t.id, net_adulte: adn, net_enfant: chn });
    return t;
  };
  const longtail = partenaire("Longtail démo", "Excursions bateaux", "mer", "Excursions en longtail, 4 îles et Koh Rok (groupe et privé)", {
    contact: { personne: "M. Démo", telephones: [{ numero: "081-000-0001", libelle: "Réservations", whatsapp: true }], emails: ["longtail@demo.local"], adresse: "66 Moo 2, Koh Lanta", embarcadere: "Old Town Pier", guichets: [] },
    regles: { annulation: "Plus de 24 h avant le départ, sans frais. Ensuite 100 %.", enfants: ["3 à 9 ans, tarif enfant. Moins de 3 ans gratuit."] },
    contrat: { statut: "Tarifs nets confirmés", etat: "ok", saison: "Octobre 2026 à mai 2027", validite: "Oct 2026 – Mai 2027", fin: j(45), documents: ["Contrat Longtail démo.pdf"], evenements: [] },
    notes: "Petit-déjeuner léger offert sur les tours en groupe.",
  });
  partenaires_prives.push({ id: uid(), entite_id: e2.id, partenaire_id: longtail.id, banque: { banque: "Banque démo", compte: "000-0-00000-0", titulaire: "Longtail démo" }, paiement: "Virement local après chaque tour.", commissions: ["Net fixe par personne, frais de parc jamais inclus."] });
  const speed = partenaire("Speedboat démo", "Ferries et speedboats", "mer", "Liaisons en speedboat entre Lanta, Phi Phi, Lipe et Phuket", {
    contact: { personne: "Équipe réservations", telephones: [{ numero: "088-000-0002", libelle: "", whatsapp: true }], emails: ["info@speedboat.demo"], guichets: [{ lieu: "Saladan Pier", adresse: "Koh Lanta", telephones: ["075-000-000"], line: "", email: "" }] },
    regles: { annulation: "Plus de 24 h avant, sans frais. No show 100 %.", enfants: ["3 à 9 ans, tarif enfant. Moins de 3 ans gratuit sur les genoux."], checkin: ["Ouverture 45 min avant le départ, fermeture 15 min avant."], points_embarquement: [{ lieu: "Koh Lanta", ou: "Saladan Pier" }, { lieu: "Koh Phi Phi", ou: "Tonsai Bay, behind the 7-Eleven" }], pickups: [{ titre: "Pickup à Lanta", colonnes: ["Bateau 10h30", "Bateau 13h00"], lignes: [["Klong Dao", "09:40", "12:10"], ["Long Beach", "09:30", "12:00"], ["Old Town", "09:00", "11:30"]] }] },
    contrat: { statut: "Tarifs agents reçus", etat: "ok", saison: "Haute saison 2026-2027", validite: "15 oct 2026 – 20 mai 2027", fin: "2027-05-20", documents: [], evenements: [{ date: "15 oct 2026", libelle: "Début de la haute saison", genre: "debut" }] },
  });
  const ferry = partenaire("Ferry démo", "Ferries et speedboats", "mer", "Ferry lent entre Lanta et Phi Phi", { contact: { telephones: [{ numero: "089-000-0003", libelle: "", whatsapp: false }], adresse: "Saladan Pier, Koh Lanta, Krabi 81150" }, contrat: { statut: "Sans contrat, tarifs publics", etat: "attention", fin: null } });
  const taxi = partenaire("Transferts démo", "Transferts terrestres et taxis", "transport", "Minivans privés depuis et vers les aéroports", { contact: { telephones: [{ numero: "083-000-0004", libelle: "", whatsapp: true }], adresse: "12 Moo 1, Saladan, Koh Lanta, Krabi 81150" }, contrat: { statut: "Accord oral", etat: "attention", fin: j(-5) } });
  partenaires_prives.push({ id: uid(), entite_id: e2.id, partenaire_id: taxi.id, banque: {}, paiement: "", commissions: ["Marge de 10 % en attendant un accord."] });
  prestation(longtail, "excursion", "Group tours", "4 Islands by longtail, full day", 1200, "pp", 800, { horaires: "08:00 - 15:30 (departure 09:00)", inclus: "Hotel pickup, lunch, mask and snorkel, fruit.", parc: "Park fee 200 ฿ per adult, paid on site.", conditions: "Weather permitting." });
  prestation(longtail, "excursion", "Group tours", "4 Islands by longtail, child 3 to 9 years", 900, "ch", 600, {});
  const rokPrive = prestation(longtail, "excursion", "Private charter", "Koh Rok by private longtail, 1 to 6 people", 6500, "boat", 5000, { capacite: "1 to 6 people", inclus: "Boat, skipper, lunch, snorkelling gear." });
  // Options du Koh Rok privé (26.11.2026) : elles se choisissent sous le service et vont sur sa réservation et son voucher.
  prestation(longtail, "excursion", "Private charter", "Koh Ha extension on the private Koh Rok trip", 800, "boat", 600, {}, { option_de: [rokPrive.id] });
  prestation(longtail, "excursion", "Private charter", "Lunch box, per person", 150, "pp", 100, {}, { option_de: [rokPrive.id] });
  prestation(null, "frais", "National park fees", "Koh Rok and Koh Ha", 400, "ad", null, { enfant: 200, thai_adulte: 40, thai_enfant: 20, note: "Paid in cash to the ranger on the island." }, { sur_place: true });
  prestation(null, "frais", "National park fees", "4 Islands", 200, "ad", null, { enfant: 100, note: "Paid in cash on site." }, { sur_place: true });
  prestation(taxi, "transfert", "Private minivan", "Krabi Airport → Koh Lanta", 2500, "veh", 2250, { note: "Up to 9 people, luggage included." });
  prestation(taxi, "transfert", "Private minivan", "Koh Lanta → Phuket Airport", 4500, "veh", 4050, {});
  prestation(taxi, "transfert", "Local taxi", "Saladan → Klong Dao", 80, "pp", null, { note: "Taxi association rates." });
  prestation(longtail, "activite", "Sunset trip", "Sunset by longtail, 2 hours", 700, "pp", 500, { duree: "17:00 - 19:00" });
  // Koh Phi Phi et Koh Rok en speedboat, aux libellés et prix de vente publics du site (18.11.2026, sorties au coucher du soleil du 22.11.2026) : une demande collée depuis le site trouve
  // le tarif de son option (site-produits.mjs les relie par leur libellé, faute d'identifiant en démonstration). Aucun net : rien de confidentiel ici.
  const speedTours = partenaire("Speedboat tours démo", "Excursions bateaux", "mer", "Koh Phi Phi et Koh Rok en speedboat, en groupe et au coucher du soleil", { contact: { telephones: [{ numero: "082-000-0005", libelle: "", whatsapp: true }] } });
  for (const [groupe, libelle, prix, enfant] of [
    ["Shared speedboat excursions (join trip)", "One Day Trip Koh Phi Phi + Bamboo Island", 2000, 1000],
    ["Sunset island trips", "Phi Phi Bamboo Island + Sunset", 2900, 1900],
    ["Shared speedboat excursions (join trip)", "One Day Trip Koh Rok + Koh Ha", 2000, 1000],
    ["Sunset island trips", "Rok Haa Island + Sunset", 2900, 1900],
  ]) {
    prestation(speedTours, "excursion", groupe, libelle, prix, "pp", null, {}, { libelle_en: libelle });
    prestation(speedTours, "excursion", groupe, `${libelle}, child (4-11)`, enfant, "ch", null, {}, { libelle_en: `${libelle}, child (4-11)` });
  }
  // Speedboat privé à la journée, sans prix de vente (prix sur WhatsApp sur le site) : le prix se saisit à la main sur la réservation.
  prestation(speedTours, "excursion", "Private speedboat (custom day)", "Private speedboat OctopuSea, custom day", null, "grp", null, { capacite: "20 passengers plus crew" }, { libelle_en: "Private speedboat, custom day" });
  trajet(speed, "Koh Lanta", "Koh Phi Phi", "Speedboat", "10:30", "11:30", "1 h", 900, 700, 700, 500);
  trajet(speed, "Koh Lanta", "Koh Phi Phi", "Speedboat", "13:00", "14:00", "1 h", 900, 700, 700, 500);
  trajet(speed, "Koh Phi Phi", "Koh Lanta", "Speedboat", "15:00", "16:00", "1 h", 900, 700, 700, 500);
  trajet(speed, "Koh Lanta", "Koh Lipe", "Speedboat", "10:30", "13:30", "3 h", 1900, 1500, 1500, 1200, [[j(10), j(190)]], "High season only");
  trajet(speed, "Koh Lanta", "Phuket", "Speedboat", "10:30", "13:00", "2 h 30", 1700, 1300, 1300, 1000);
  trajet(ferry, "Koh Lanta", "Koh Phi Phi", "Ferry", "11:00", "12:30", "1 h 30", 800, 650, 600, 500);
  trajet(ferry, "Koh Phi Phi", "Koh Lanta", "Ferry", "14:30", "16:00", "1 h 30", 800, 650, 600, 500);
  // Phi Phi → Koh Mook : deux compagnies à la même marge (400 par adulte, 300 par enfant), pour montrer « Prix et horaires » qui garde tous les horaires.
  trajet(speed, "Koh Phi Phi", "Koh Mook", "Speedboat", "11:30", "13:00", "1 h 30", 1500, 1100, 1100, 800);
  trajet(ferry, "Koh Phi Phi", "Koh Mook", "Ferry", "13:30", "16:00", "2 h 30", 1300, 900, 1000, 700);

  // Réservations auprès des partenaires pour les dossiers de l'entreprise 2.
  const reservations = [];
  const reservations_nets = [];
  const reservation = (dossier, x, libelle, date, extra, nets) => {
    const r = { id: uid(), created_at: j(-2), updated_at: j(-2), entite_id: e2.id, dossier_id: dossier.id, ligne_id: "", prestation_id: x ? x.id : null, trajet_id: null, partenaire_id: x ? x.partenaire_id : null, libelle, date_service: date, heure_pickup: "", lieu_pickup: "", personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", reference_partenaire: "", montant_vente: null, notes: "", details: {}, cree_par: admin.user_id, ...extra };
    reservations.push(r);
    if (nets) reservations_nets.push({ id: uid(), entite_id: e2.id, reservation_id: r.id, net_prevu: null, net_paye: null, paye_le: null, ...nets });
    return r;
  };
  reservation(dossiers[5], prestations[0], "4 Islands by longtail, full day", j(1), { heure_pickup: "08:00", lieu_pickup: "Hotel Sunset, Klong Dao", statut: "confirme", reference_partenaire: "LT-2211", montant_vente: 2400 }, { net_prevu: 1600 });
  reservation(dossiers[5], prestations[3], "Koh Rok and Koh Ha, park fees", j(1), { statut: "confirme", personnes: { adultes: 2, enfants: 0, bebes: 0 }, notes: "Paid in cash on the island." }, null);
  reservation(dossiers[6], prestations[5], "Krabi Airport → Koh Lanta", j(0), { heure_pickup: "14:30", lieu_pickup: "Krabi Airport, flight FD3217", statut: "confirme", montant_vente: 2500, personnes: { adultes: 1, enfants: 1, bebes: 0 } }, { net_prevu: 2250 });
  reservation(dossiers[5], prestations[8], "Sunset by longtail, 2 hours", j(3), { montant_vente: 1400 }, { net_prevu: 1000 });
  // Taxi : une course avant-hier et une hier (commissions à demander, avis d'hier) et une demain.
  const dossiersTaxi = dossiers.filter((d) => d.entite_id === e3.id);
  const chauffeurs = { id: uid(), created_at: j(-90), updated_at: j(-90), entite_id: e3.id, nom: "Chauffeurs démo", nom_thai: "", categorie: "Transferts terrestres et taxis", groupe: "transport", role: "Minivans privés", contact: { personne: "M. Démo", telephones: [{ numero: "083-000-0009", libelle: "", whatsapp: true }] }, regles: { mode_reglement: "sur_place" }, contrat: {}, notes: "", ordre: 1, actif: true, ...REGLES_PARTENAIRE_NEUTRES };
  partenaires.push(chauffeurs);
  // Trois tarifs du catalogue de VIP Taxi Lanta (prix de vente par véhicule, au départ de Koh Lanta, tels qu'en base le 13.11.2026) :
  // sans eux, « Ajouter un service » affichait « 0 tarif » et le parcours d'Anaïs n'était pas testable en démo.
  const NOTE_TAXI = "Child seat provided free. Price for 1 to 2 guests. Koh Lanta ferry crossing included up to 4 people (VIP Taxi Lanta pays the tickets), 60 ฿ per person from the 5th.";
  [["Krabi Airport", 2300], ["Ao Nang", 2700], ["Phuket Airport and town", 4500]].forEach(([libelle, prix]) => prestations.push({ id: uid(), created_at: j(-90), updated_at: j(-90), entite_id: e3.id, partenaire_id: chauffeurs.id, famille: "transfert", groupe: "Private Taxi", libelle, libelle_en: "", details: { note: NOTE_TAXI }, prix_vente: prix, unite: "veh", sur_place: false, ordre: prestations.length + 1, actif: true }));
  const courseTaxi = (dossier, ligneC, date, extra) => reservations.push({ id: uid(), created_at: j(-2), updated_at: j(-2), entite_id: e3.id, dossier_id: dossier.id, ligne_id: ligneC.id, prestation_id: null, trajet_id: null, partenaire_id: chauffeurs.id, libelle: ligneC.libelle, date_service: date, heure_pickup: "", lieu_pickup: "", personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", reference_partenaire: "", montant_vente: ligneC.unite, paye_sur_place: true, notes: "", details: {}, ...extra });
  courseTaxi(dossiersTaxi[0], lc7, j(-1), { heure_pickup: "11:00", lieu_pickup: "Krabi Airport, arrivals hall", personnes: { adultes: 4, enfants: 0, bebes: 0 }, details: { drop_off: "Hotel Sea, Koh Lanta", bagages: "oui" } });
  courseTaxi(dossiersTaxi[2], lc9, j(-2), { heure_pickup: "09:00", lieu_pickup: "Lanta Demo Resort, Long Beach", personnes: { adultes: 2, enfants: 0, bebes: 0 }, details: { drop_off: "Ao Nang", bagages: "2" } });
  courseTaxi(dossiersTaxi[1], lc8, j(1), { heure_pickup: "06:30", lieu_pickup: "Villa Demo, Klong Nin", personnes: { adultes: 2, enfants: 1, bebes: 1 }, statut: "confirme", details: { drop_off: "Phuket Airport", bagages: "3" } });
  courseTaxi(dossiersTaxi[3], lc10, j(0), { heure_pickup: "14:30", lieu_pickup: "Krabi Airport", personnes: { adultes: 2, enfants: 1, bebes: 0 }, details: { drop_off: "Lanta Demo Villas, Kantiang", vol: "FD3217 (lands 14:05)", bagages: "3", sieges: 1, embarquement: "Arrivals hall, exit 2, name sign", remarques: "Child seat for a 3-year-old" } });
  courseTaxi(dossiersTaxi[4], lc11, j(3), { heure_pickup: "09:00", lieu_pickup: "Lanta Demo Lodge, Klong Khong", personnes: { adultes: 2, enfants: 0, bebes: 0 }, details: { type_trajet: "retour_depart", programme_trajet: "Old Town and viewpoint tour", duree_h: 4 } });
  reservation(dossiers[6], prestations[6], "Koh Lanta → Phuket Airport", j(-20), { statut: "confirme", heure_pickup: "06:00", lieu_pickup: "Hotel Palm", montant_vente: 4500 }, { net_prevu: 4050, net_paye: 4050, paye_le: j(-15) });

  const tache = (e, titre, jours, assignee, dossier, extra = {}) => ({ id: uid(), created_at: j(-3), entite_id: e.id, dossier_id: dossier ? dossier.id : null, partenaire_id: null, titre, description: "", echeance: jours === null ? null : j(jours), assignee_id: assignee ? assignee.user_id : null, fait: false, fait_le: null, fait_par: null, cree_par: admin.user_id, ...extra });
  const taches = [
    tache(e1, "Relancer Julien Rochat pour son devis", 0, admin, dossiers[1]),
    tache(e1, "Envoyer le carnet de voyage de Marc Delaye", 6, admin, dossiers[3]),
    tache(e1, "Mettre à jour les prix de la haute saison", null, null, null),
    tache(e2, "Confirmer l'heure de prise en charge", 1, assistante, dossiers[5]),
    tache(e2, "Envoyer la facture du transfert", -1, stagiaire, dossiers[6]),
    tache(e2, "[À vérifier] Obtenir le contrat signé de Longtail démo", null, null, null, { partenaire_id: longtail.id, description: "Le contrat du dossier n'est pas contresigné." }),
    tache(e3, "Vérifier le planning de la semaine", 2, assistante, null),
  ];
  // Treize mois d'activité fictive pour les statistiques (demo-stats.mjs).
  return enrichirDemoStats({ entites: [e1, e2, e3], profils: [admin, assistante, stagiaire, comptable, voucheuse, chauffeurDemo, accueil], partenaires_acces: [{ user_id: chauffeurDemo.user_id, partenaire_id: chauffeurs.id, created_at: j(-1) }], roles, membres, reglages, clients, dossiers, documents, paiements, catalogue, taches, partenaires, partenaires_prives, prestations, prestations_nets, trajets, trajets_nets, reservations, reservations_nets, pieces: [], fichiers: {}, journal: [] }, { ajd, ajouterJours, uid, contenu, nouvelleLigne });
}
