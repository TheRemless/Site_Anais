// Valeurs de départ et textes types d'une entreprise, les mêmes pour toutes les agences : aucun nom, lieu, taux, logo ni règle d'une agence
// réelle (lot L3, 29.11.2026). Les valeurs propres à une agence vivent dans ses réglages (table « reglages », docs/gestion/schema.sql) ;
// la démonstration d'Anaïs et les valeurs reprises de Zwald sont dans demo-anais.mjs, chargé seulement en ?demo.

import { N_ } from "./i18n.mjs";

export const uid = () => crypto.randomUUID();

// Catalogue des droits : chaque rôle est un ensemble de ces codes. Le même catalogue sert à la base (schema.sql)
// et à l'écran des rôles, pour qu'ils ne puissent pas diverger.
export const PERMISSIONS = [
  { code: "clients.lire", groupe: N_("Clients"), libelle: N_("Voir les clients") },
  { code: "clients.ecrire", groupe: N_("Clients"), libelle: N_("Créer et modifier les clients") },
  { code: "clients.supprimer", groupe: N_("Clients"), libelle: N_("Supprimer un client") },
  { code: "clients.fusionner", groupe: N_("Clients"), libelle: N_("Fusionner deux fiches du même client"), aide: N_("Les dossiers de l'autre fiche passent sur celle qu'on garde, puis l'autre fiche disparaît. Sans ce droit, la fusion demande « Supprimer un client » et « Créer et modifier les dossiers ».") },
  { code: "dossiers.lire", groupe: N_("Dossiers"), libelle: N_("Voir les dossiers") },
  { code: "dossiers.ecrire", groupe: N_("Dossiers"), libelle: N_("Créer et modifier les dossiers") },
  { code: "dossiers.supprimer", groupe: N_("Dossiers"), libelle: N_("Supprimer un dossier") },
  { code: "documents.ecrire", groupe: N_("Devis et factures"), libelle: N_("Créer et modifier les devis et factures") },
  { code: "documents.supprimer", groupe: N_("Devis et factures"), libelle: N_("Supprimer un devis ou une facture") },
  { code: "finances.voir", groupe: N_("Finances"), libelle: N_("Voir les montants : devis, factures et paiements"), aide: N_("Sans ce droit, la personne voit les clients et les dossiers mais aucun chiffre.") },
  { code: "paiements.ecrire", groupe: N_("Finances"), libelle: N_("Enregistrer et corriger les paiements") },
  { code: "taches.ecrire", groupe: N_("Tâches"), libelle: N_("Créer et modifier les tâches et rappels"), aide: N_("Chacun peut toujours cocher comme faites les tâches qui lui sont confiées.") },
  { code: "catalogue.ecrire", groupe: N_("Catalogue"), libelle: N_("Modifier le catalogue de formules et de prix") },
  { code: "partenaires.lire", groupe: N_("Partenaires"), libelle: N_("Voir les partenaires, leurs tarifs et leurs trajets") },
  { code: "partenaires.ecrire", groupe: N_("Partenaires"), libelle: N_("Modifier les partenaires, les tarifs et les trajets"), aide: N_("Sans le droit « prix de vente », la fiche se modifie mais les prix restent ceux d'avant.") },
  { code: "partenaires.prix", groupe: N_("Partenaires"), libelle: N_("Modifier les prix de vente des tarifs et des trajets"), aide: N_("Prix de vente, prix enfant et unité d'un tarif ; prix adulte et enfant d'un trajet. Sans ce droit, un tarif ou un trajet créé naît sans prix.") },
  { code: "partenaires.supprimer", groupe: N_("Partenaires"), libelle: N_("Supprimer un partenaire, une prestation ou un trajet"), aide: N_("Seulement ce qu'aucun service n'utilise. Sans ce droit, on peut toujours masquer.") },
  { code: "partenaires.nets", groupe: N_("Partenaires"), libelle: N_("Voir les prix nets, les marges et les coordonnées bancaires des partenaires"), aide: N_("Sans ce droit, la personne voit les prix de vente mais ni les nets ni les marges.") },
  { code: "reglages.ecrire", groupe: N_("Administration"), libelle: N_("Modifier les réglages de l'entreprise (coordonnées bancaires comprises)") },
  { code: "exports.faire", groupe: N_("Administration"), libelle: N_("Exporter et sauvegarder les données") },
  { code: "analytics.voir", groupe: N_("Administration"), libelle: N_("Voir le tableau analytique") },
  { code: "journal.voir", groupe: N_("Administration"), libelle: N_("Voir le journal d'activité") },
  { code: "fiduciaire.preparer", groupe: N_("Fiduciaire"), libelle: N_("Préparer et envoyer les factures pour la fiduciaire"), aide: N_("Voir ce qui revient à l'agence sur chaque service (jamais les prix nets), émettre la facture, la télécharger et la marquer envoyée.") },
  { code: "fiduciaire.gerer", groupe: N_("Fiduciaire"), libelle: N_("Corriger les factures pour la fiduciaire : avoirs et revue du calcul"), aide: N_("Émettre un avoir, retirer la mention « envoyée » et revoir le calcul (les nets se voient avec le droit « nets »).") },
  { code: "salaires.voir", groupe: N_("Salaires"), libelle: N_("Voir les salariés et les fiches de salaire"), aide: N_("Adresses, numéros fiscaux, comptes bancaires et montants des salaires.") },
  { code: "salaires.gerer", groupe: N_("Salaires"), libelle: N_("Gérer les salariés et émettre ou annuler les fiches de salaire") },
  // Lot D (migration 146) : la boîte WhatsApp par permission, dans les entreprises du numéro. Mêmes codes que toutes_permissions() en base.
  { code: "whatsapp.lire", groupe: N_("WhatsApp"), libelle: N_("Lire la boîte WhatsApp"), aide: N_("Toutes les conversations du numéro, dans chaque entreprise qui le partage. Sans « nets », aucun prix net ni commission n'apparaît.") },
  { code: "whatsapp.repondre", groupe: N_("WhatsApp"), libelle: N_("Répondre aux clients et ranger les conversations"), aide: N_("Écrire, envoyer une réponse préparée ou un voucher, attribuer, épingler, noter. Les contrôles des montants s'appliquent à tous.") },
  { code: "whatsapp.regler", groupe: N_("WhatsApp"), libelle: N_("Régler WhatsApp : réception, message de nuit") },
  { code: "banque.voir", groupe: N_("Banque"), libelle: N_("Voir les relevés bancaires, les dépenses et la vue du mois"), aide: N_("Les mouvements du compte de l'entreprise, ce qui les explique, le registre des dépenses.") },
  { code: "banque.rapprocher", groupe: N_("Banque"), libelle: N_("Importer les relevés, valider les rapprochements, tenir les dépenses"), aide: N_("Importer le relevé du mois (avec le droit de voir les salaires), valider ou refuser ce que l'IA propose, répondre à ses questions, saisir une dépense.") },
  { code: "banque.regler", groupe: N_("Banque"), libelle: N_("Régler les comptes bancaires et les catégories de dépenses"), aide: N_("Ajouter un compte, poser le mot de passe des fichiers de la banque, modifier les catégories.") },
  // Droit d'interface, pas un droit sur les données : il réduit l'outil à un écran. Il n'entre donc jamais dans « tous les droits ».
  { code: "vouchers.seul", groupe: N_("Interface"), libelle: N_("Ne voir que l'écran « Nouveau voucher » (entreprise en mode taxi)"), aide: N_("Pour la personne à la saisie des vouchers : un formulaire, l'aperçu du voucher et l'envoi de l'image à la personne responsable. Avec le droit « Préparer et envoyer les factures pour la fiduciaire », un second onglet ouvre ces factures. Ni menu, ni autres écrans. Pour l'écran en thaï, choisir la langue ไทย du compte de la personne."), interface: true },
];
export const TOUTES_PERMISSIONS = PERMISSIONS.filter((p) => !p.interface).map((p) => p.code);

// Un droit en suppose d'autres : on ne peut pas modifier ce qu'on ne peut pas voir.
export const DEPENDANCES = {
  "clients.ecrire": ["clients.lire"],
  "clients.supprimer": ["clients.lire"],
  "clients.fusionner": ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire"],
  "dossiers.ecrire": ["dossiers.lire", "clients.lire"],
  "dossiers.supprimer": ["dossiers.lire"],
  "documents.ecrire": ["dossiers.lire", "finances.voir"],
  "documents.supprimer": ["dossiers.lire", "finances.voir"],
  "paiements.ecrire": ["dossiers.lire", "finances.voir"],
  "analytics.voir": ["finances.voir"],
  "taches.ecrire": ["dossiers.lire"],
  "partenaires.ecrire": ["partenaires.lire"],
  "partenaires.nets": ["partenaires.lire"],
  "partenaires.supprimer": ["partenaires.lire", "partenaires.ecrire"],
  "partenaires.prix": ["partenaires.lire", "partenaires.ecrire"],
  "fiduciaire.gerer": ["fiduciaire.preparer"],
  "salaires.gerer": ["salaires.voir"],
  "whatsapp.repondre": ["whatsapp.lire"],
  "whatsapp.regler": ["whatsapp.lire"],
  // Créer un voucher crée le client, le dossier, le prix interne de la course et sa réservation avec le partenaire.
  "vouchers.seul": ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire", "documents.ecrire", "finances.voir", "partenaires.lire"],
};

// Rôles créés avec chaque entreprise. Ils se modifient ensuite librement dans l'écran Administration.
// L'Administrateur a `tous_droits` (migration 38) : ses droits sont calculés, comme ceux de l'administratrice générale. Un droit ajouté plus tard
// lui arrive sans rien toucher à son rôle ; sa liste enregistrée ne sert qu'à une base où la migration 38 n'est pas encore appliquée.
export const ROLES_SYSTEME = [
  { nom: N_("Administrateur"), description: N_("Tous les droits dans l'entreprise."), portee: "toute", permissions: TOUTES_PERMISSIONS, tous_droits: true },
  { nom: N_("Éditeur"), description: N_("Clients, dossiers, devis, factures et paiements. Ni réglages ni suppression."), portee: "toute", permissions: ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire", "documents.ecrire", "finances.voir", "paiements.ecrire", "taches.ecrire", "catalogue.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix"] },
  { nom: N_("Lecteur"), description: N_("Consultation seulement, montants visibles."), portee: "toute", permissions: ["clients.lire", "dossiers.lire", "finances.voir", "analytics.voir", "partenaires.lire"] },
];

export const LIBELLES_FR = {
  devis: "DEVIS",
  facture: "FACTURE",
  facture_locale: "",
  ref_devis: "Devis: réf.",
  ref_facture: "Facture: réf.",
  date_emission: "Date d'émission:",
  unite: "UNITÉ",
  qte: "QTÉ",
  total: "TOTAL",
  colonne_montant: "",
  total_final: "",
  sous_total: "SOUS-TOTAL",
  remise: "Remise",
  montant_recu: "Montant reçu",
  equivalent: "Équivalent indicatif :",
  conditions: "CONDITIONS DE PAIEMENT",
  signature_1: "NOM, PRENOM, DATE ET SIGNATURE DU CLIENT",
  signature_2: "précédé de la mention “Bon pour accord”",
  coordonnees: "COORDONNÉES",
  infos_paiement: "INFORMATIONS DE PAIEMENT",
  pied_court: "voir les instructions de paiement transmises par e-mail.",
  qr_titre: "",
  facture_a: "",
  prestataire: "Prestataire :",
  note_devise: "",
  pied_note: "",
  cgv: "Le client reconnaît avoir pris connaissance des [Conditions Générales de Vente]({cgv_url}) de {entreprise} et les accepter sans réserve. La signature du présent devis vaut acceptation des CGV et engagement contractuel.",
};

export const LIBELLES_EN = {
  devis: "QUOTE",
  facture: "INVOICE",
  facture_locale: "",
  ref_devis: "Quote: ref.",
  ref_facture: "Invoice: ref.",
  date_emission: "Date of issue:",
  unite: "UNIT",
  qte: "QTY",
  total: "TOTAL",
  colonne_montant: "",
  total_final: "",
  sous_total: "SUBTOTAL",
  remise: "Discount",
  montant_recu: "Amount received",
  equivalent: "Indicative equivalent:",
  conditions: "PAYMENT TERMS",
  signature_1: "FULL NAME, DATE AND SIGNATURE OF THE CLIENT",
  signature_2: "preceded by the words “Approved”",
  coordonnees: "CONTACT",
  infos_paiement: "PAYMENT DETAILS",
  pied_court: "see the payment instructions sent by e-mail.",
  qr_titre: "",
  facture_a: "",
  prestataire: "Service provider:",
  note_devise: "",
  pied_note: "",
  cgv: "The client acknowledges having read the [Terms and Conditions]({cgv_url}) of {entreprise} and accepts them in full. Signing this quote constitutes acceptance of the Terms and Conditions and a binding commitment.",
};

// Les moyens de paiement connus : ils nomment un moyen enregistré (analyses, paiements). La liste de départ d'une entreprise est plus courte.
export const MOYENS_DEFAUT = [
  { id: "virement", label: N_("Virement bancaire") },
  { id: "wise", label: N_("Wise") },
  { id: "paypal", label: N_("PayPal") },
  { id: "twint", label: N_("TWINT") },
  { id: "postfinance", label: N_("PostFinance") },
  { id: "especes", label: N_("Espèces") },
  { id: "autre", label: N_("Autre") },
];
// Liste de départ : sans les moyens propres à un pays (TWINT, PostFinance). Une entreprise d'excursions ou de taxi encaisse surtout sur place :
// Espèces en premier (choix par défaut d'un paiement).
const moyensParId = (ids) => ids.map((id) => MOYENS_DEFAUT.find((m) => m.id === id));
export const MOYENS_NEUTRES = moyensParId(["virement", "wise", "paypal", "especes", "autre"]);
export const MOYENS_SUR_PLACE = moyensParId(["especes", "virement", "wise", "paypal", "autre"]);
export const moyensDefautPour = (fonctionnement) => (fonctionnement === "excursions" || fonctionnement === "taxi" ? MOYENS_SUR_PLACE : MOYENS_NEUTRES);

// Clôtures de départ, en français et en anglais : une clôture française restée celle de départ s'imprime en anglais sur un document anglais.
export const CLOTURE_EN = "Thank you for choosing us!\nPlease contact us with any question or additional request.\nKind regards,";
const CLOTURES_FR_DEFAUT = ["Merci pour votre confiance !\nJe reste à votre disposition pour toute question ou demande supplémentaire.\nCordialement,", "Merci pour votre confiance !\nNous restons à votre disposition pour toute question ou demande supplémentaire.\nCordialement,"];
// Conditions de paiement d'un document : le texte et la clôture à imprimer, et `manqueEn` quand le document est en anglais mais que les
// réglages n'ont pas de version anglaise (le texte français s'imprimerait alors tel quel : l'éditeur le signale).
// Une variante peut porter sa « traduction de départ » ({ fr: [textes], en }) : tant que son texte français est l'un de ceux-là, le document
// anglais prend `en`. Aucune n'est livrée avec le logiciel ; une agence reprise la reçoit dans ses réglages (Zwald : migration 171).
export function conditionsDocument(reglages, contenu, en) {
  const variantes = (reglages.textes && reglages.textes.variantes) || [];
  const perso = contenu.variante === "perso";
  const choisie = perso ? { corps: contenu.conditions_corps || "", cloture: contenu.conditions_cloture || "" } : variantes.find((v) => v.id === contenu.variante) || variantes[0] || { corps: "", cloture: "" };
  if (!en || perso) return { corps: choisie.corps, cloture: choisie.cloture, manqueEn: false };
  const depart = choisie.traduction_depart;
  const corpsDefaut = depart && Array.isArray(depart.fr) && depart.fr.includes(choisie.corps) && typeof depart.en === "string" ? depart.en : "";
  const clotureDefaut = CLOTURES_FR_DEFAUT.includes(choisie.cloture) ? CLOTURE_EN : "";
  const corps = choisie.corps_en || corpsDefaut;
  const cloture = choisie.cloture_en || clotureDefaut;
  return { corps: corps || choisie.corps, cloture: cloture || choisie.cloture, manqueEn: !corps || (!cloture && !!choisie.cloture) };
}

// Mention de TVA : celle des réglages en anglais, sinon « VAT not applicable » si la mention française est restée « TVA non applicable ».
export function mentionTva(conditions, en) {
  if (!en) return conditions.tva_mention;
  return conditions.tva_mention_en || (conditions.tva_mention === "TVA non applicable" ? "VAT not applicable" : conditions.tva_mention);
}

// Messages types proposés au départ, modifiables dans l'écran Messages. Variables : {client}, {prenom}, {date}, {hotel},
// {heure}, {a_heure} (« à 08:00 », vide sans heure), {personnes}, {prestation}, {partenaire}, {reference}, {entreprise}, {telephone}.
// Les textes thaïs sont des propositions à faire relire par une personne qui lit le thaï avant usage réel ; ils ne sont proposés qu'à une
// entreprise qui a allumé les textes thaïs (reglages.options.thai). `pour` : « client » ou « partenaire », la fenêtre « Copier un message »
// ne propose que ceux du destinataire. Les clients reçoivent du français ou de l'anglais, les partenaires de l'anglais (ou du thaï).
export const MESSAGES_DEFAUT = [
  { id: "confirmation-fr", pour: "client", cle: "confirmation", titre: "Confirmation au client", langue: "fr", corps: "Bonjour {prenom},\n\nVotre réservation est confirmée :\n• {prestation}\n• Date : {date}\n• {personnes}\n• Prise en charge : {hotel}{a_heure}\n\nSi quelque chose change, écrivez-nous ici. Merci d'avoir réservé avec {entreprise}, à très bientôt !\n{telephone}" },
  { id: "confirmation-en", pour: "client", cle: "confirmation", titre: "Confirmation to the client", langue: "en", corps: "Hello {prenom},\n\nYour booking is confirmed:\n• {prestation}\n• Date: {date}\n• {personnes}\n• Pickup: {hotel}{a_heure}\n\nIf anything changes, just message us here. Thank you for booking with {entreprise}, see you soon!\n{telephone}" },
  { id: "rappel-fr", pour: "client", cle: "rappel", titre: "Rappel de la veille", langue: "fr", corps: "Bonjour {prenom},\n\nPetit rappel pour demain : {prestation}.\nPrise en charge à {heure} à {hotel}. Merci d'être prêt quelques minutes avant, avec votre voucher sur votre téléphone.\nPensez à l'eau, à la crème solaire et à des espèces pour les éventuels frais de parc national.\n\nBonne journée,\n{entreprise}" },
  { id: "rappel-en", pour: "client", cle: "rappel", titre: "Reminder for tomorrow", langue: "en", corps: "Hello {prenom},\n\nA quick reminder for tomorrow: {prestation}.\nPickup at {heure} from {hotel}. Please be ready a few minutes early, with your voucher on your phone.\nBring water, sunscreen and some cash for any national park fees.\n\nHave a great day,\n{entreprise}" },
  { id: "avis-fr", pour: "client", cle: "avis", titre: "Demande d'avis après le voyage", langue: "fr", corps: "Bonjour {prenom},\n\nNous espérons que {prestation} vous a plu ! Si vous avez deux minutes, un avis Google nous aiderait beaucoup :\n{lien_avis}\nMerci d'avance.\n\nÀ bientôt,\n{entreprise}" },
  { id: "avis-en", pour: "client", cle: "avis", titre: "Review request after the trip", langue: "en", corps: "Hello {prenom},\n\nWe hope you enjoyed {prestation}! If you have two minutes, a Google review would help us a lot:\n{lien_avis}\nThank you in advance.\n\nHope to see you again,\n{entreprise}" },
  { id: "meteo-fr", pour: "client", cle: "meteo", titre: "Météo, report ou annulation", langue: "fr", corps: "Bonjour {prenom},\n\nLa météo du {date} ne permet pas de maintenir {prestation} en toute sécurité. Nous pouvons reporter à une autre date ou vous rembourser intégralement. Dites-nous ce que vous préférez.\n\nDésolés pour ce contretemps,\n{entreprise}" },
  { id: "meteo-en", pour: "client", cle: "meteo", titre: "Weather, postponement or cancellation", langue: "en", corps: "Hello {prenom},\n\nThe weather on {date} does not allow us to run {prestation} safely. We can move it to another date or refund you in full. Let us know what you prefer.\n\nSorry for the inconvenience,\n{entreprise}" },
  { id: "reponse-fr", pour: "client", cle: "reponse", titre: "Réponse à une demande", langue: "fr", corps: "{bonjour}\n\nMerci pour votre message. Voici ce que nous pouvons vous proposer :\n\n{services}\n\nTotal : {total}\n\nSouhaitez-vous que je réserve ?\n{entreprise}" },
  { id: "reponse-en", pour: "client", cle: "reponse", titre: "Reply to a request", langue: "en", corps: "{bonjour}\n\nThank you for your message. Here is what we can offer:\n\n{services}\n\nTotal: {total}\n\nWould you like me to book it?\n{entreprise}" },
  // Envoi d'un devis ou d'une facture (fenêtre « Envoyer ») : le message et l'objet de l'e-mail. Variables : {bonjour}, {prenom}, {numero}, {client}, {entreprise}, {total}.
  { id: "envoi-devis-fr", pour: "client", cle: "envoi_devis", titre: "Envoi du devis", langue: "fr", corps: "{bonjour} voici votre devis {numero}." },
  { id: "envoi-facture-fr", pour: "client", cle: "envoi_facture", titre: "Envoi de la facture", langue: "fr", corps: "{bonjour} voici votre facture {numero}." },
  { id: "objet-devis-fr", pour: "client", cle: "objet_devis", titre: "Objet de l'e-mail du devis", langue: "fr", corps: "Votre devis {numero}" },
  { id: "objet-facture-fr", pour: "client", cle: "objet_facture", titre: "Objet de l'e-mail de la facture", langue: "fr", corps: "Votre facture {numero}" },
  { id: "envoi-devis-en", pour: "client", cle: "envoi_devis", titre: "Sending the quote", langue: "en", corps: "{bonjour} here is your quote {numero}." },
  { id: "envoi-facture-en", pour: "client", cle: "envoi_facture", titre: "Sending the invoice", langue: "en", corps: "{bonjour} here is your invoice {numero}." },
  { id: "objet-devis-en", pour: "client", cle: "objet_devis", titre: "Email subject for the quote", langue: "en", corps: "Your quote {numero}" },
  { id: "objet-facture-en", pour: "client", cle: "objet_facture", titre: "Email subject for the invoice", langue: "en", corps: "Your invoice {numero}" },
  // Renvoi d'une facture corrigée après envoi (décision 1, contrôle du 17.11.2026, D16) : le client comprend que c'est une nouvelle version.
  { id: "renvoi-facture-fr", pour: "client", cle: "renvoi_facture", titre: "Renvoi de la facture mise à jour", langue: "fr", corps: "{bonjour} voici votre facture {numero} mise à jour. Elle remplace celle envoyée plus tôt." },
  { id: "objet-renvoi-facture-fr", pour: "client", cle: "objet_renvoi_facture", titre: "Objet de l'e-mail de la facture mise à jour", langue: "fr", corps: "Votre facture {numero} mise à jour" },
  { id: "renvoi-facture-en", pour: "client", cle: "renvoi_facture", titre: "Sending the updated invoice", langue: "en", corps: "{bonjour} here is your updated invoice {numero}. It replaces the one we sent earlier." },
  { id: "objet-renvoi-facture-en", pour: "client", cle: "objet_renvoi_facture", titre: "Email subject for the updated invoice", langue: "en", corps: "Your updated invoice {numero}" },
  { id: "partenaire-en", pour: "partenaire", cle: "partenaire", titre: "Booking request", langue: "en", corps: "Hello {partenaire},\n\nBooking request from {entreprise}:\n• {prestation}\n• Date: {date}\n• {personnes}\n• Pickup: {hotel}{a_heure}\n• Guest: {client}\n• Our ref: {reference}\n\nCould you please confirm availability and the pickup time? Thank you!" },
  { id: "relance-en", pour: "partenaire", cle: "relance", titre: "Follow-up, no answer yet", langue: "en", corps: "Hello {partenaire},\n\nJust following up on our booking request {reference}: {prestation} on {date}, {personnes}, guest {client}.\nCould you confirm? Thank you!" },
  { id: "modification-en", pour: "partenaire", cle: "modification", titre: "Change on a booking", langue: "en", corps: "Hello {partenaire},\n\nChange on our booking {reference} ({client}):\n• {prestation}\n• Date: {date}\n• {personnes}\n• Pickup: {hotel}{a_heure}\n\nPlease confirm the change. Thank you!" },
  { id: "annulation-en", pour: "partenaire", cle: "annulation", titre: "Cancellation", langue: "en", corps: "Hello {partenaire},\n\nPlease cancel our booking {reference}: {prestation} on {date}, guest {client}.\nSorry for the inconvenience, and thank you!" },
  { id: "partenaire-th", pour: "partenaire", cle: "partenaire", titre: "ขอจอง (à relire)", langue: "th", corps: "สวัสดีค่ะ {partenaire}\n\nขอจองจาก {entreprise} ค่ะ\n• {prestation}\n• วันที่ {date}\n• {personnes}\n• รับที่ {hotel}{a_heure}\n• ชื่อลูกค้า: {client}\n• เลขอ้างอิง: {reference}\n\nรบกวนยืนยันที่ว่างและเวลารับด้วยนะคะ ขอบคุณค่ะ" },
  { id: "relance-th", pour: "partenaire", cle: "relance", titre: "ติดตามการจอง (à relire)", langue: "th", corps: "สวัสดีค่ะ {partenaire}\n\nขอติดตามการจอง {reference} ค่ะ: {prestation} วันที่ {date} {personnes} ลูกค้า {client}\nรบกวนยืนยันด้วยนะคะ ขอบคุณค่ะ" },
  { id: "modification-th", pour: "partenaire", cle: "modification", titre: "แก้ไขการจอง (à relire)", langue: "th", corps: "สวัสดีค่ะ {partenaire}\n\nขอแก้ไขการจอง {reference} ({client}) ค่ะ\n• {prestation}\n• วันที่ {date}\n• {personnes}\n• รับที่ {hotel}{a_heure}\n\nรบกวนยืนยันการแก้ไขด้วยนะคะ ขอบคุณค่ะ" },
  { id: "annulation-th", pour: "partenaire", cle: "annulation", titre: "ยกเลิกการจอง (à relire)", langue: "th", corps: "สวัสดีค่ะ {partenaire}\n\nขอยกเลิกการจอง {reference} ค่ะ: {prestation} วันที่ {date} ลูกค้า {client}\nขออภัยในความไม่สะดวกนะคะ ขอบคุณค่ะ" },
];

// D22 (refonte, 06.12.2026) : les messages aux clients d'excursions et de taxi n'ont pas de signature. Les modèles anglais de MESSAGES_DEFAUT
// la gardent pour l'Agence (qui écrit en français et signe), les entreprises d'excursions et de taxi reçoivent ces textes-ci, même identifiant
// (« Remettre ceux de départ » reprend donc la version sans signature). Les textes déjà enregistrés par une entreprise ne changent pas : voir
// la requête de contrôle du rapport. Le nom de l'entreprise reste une variable des modèles pour qui en veut une.
// Seule la dernière ligne « {entreprise} » part ; la virgule qui l'annonçait devient un point (une excuse) ou un point d'exclamation (un au revoir).
const FIN_SANS_SIGNATURE = { "rappel-en": "!", "avis-en": "!" };
export const sansSignature = (liste) => liste.map((m) => (m.langue === "en" && m.pour === "client" && /\n\{entreprise\}$/.test(m.corps) ? { ...m, corps: m.corps.replace(/(,?)\n\{entreprise\}$/, (_, virgule) => (virgule ? FIN_SANS_SIGNATURE[m.id] || "." : "")) } : m));

// Messages types du mode taxi, la marque en {entreprise} et le lien d'avis en {lien_avis} (réglé dans Réglages). Les messages au chauffeur
// suivent le même ton, en anglais (et en thaï, à faire relire avant usage réel). {contact} = la personne du partenaire, {dropoff} et {prix}
// = ceux de la course. La confirmation au client ne cite aucun moyen de paiement à l'avance : chaque entreprise écrit le sien (Messages).
export const MESSAGES_TAXI = [
  // Rappel de la veille (point du soir, 22.11.2026) : daté plutôt que « tomorrow », il sert aussi entre minuit et 6h. Sans signature : le
  // message part dans une conversation déjà ouverte.
  { id: "taxi-rappel-en", pour: "client", cle: "rappel", titre: "Reminder before the transfer", langue: "en", corps: "Hello {prenom},\n\nA quick reminder for your transfer on {date}: pickup at {heure} at {hotel}, drop-off at {dropoff}.\n\nIf anything changes, just message us here." },
  { id: "taxi-confirmation-en", pour: "client", cle: "confirmation", titre: "Booking confirmation sent", langue: "en", corps: "Thank you for choosing {entreprise}. ✨\n\nPlease see the attached confirmation and show it to the driver at pick-up.\nLet us know if everything is correct\n\nPayment will be collected in cash directly by the driver.\n\nIf you have any changes, please inform us as soon as possible.\n\nHave a nice day ☀️" },
  // Le message sous la Booking confirmation (22.11.2026) : {ENTREPRISE} en capitales,
  // {paiement} (le paiement au chauffeur, ou « Your transfer is already paid. »). Voir message-voucher-calc.mjs.
  { id: "taxi-voucher-en", pour: "client", cle: "voucher", titre: "Message with the Booking confirmation", langue: "en", corps: "Thank you for choosing {ENTREPRISE}. ✨\n\nPlease see the attached confirmation and show it to the driver at pick-up.\nLet us know if everything is correct\n\n{paiement}\n\nIf you have any changes, please inform us as soon as possible.\n\nHave a nice day ☀️" },
  { id: "taxi-avis-en", pour: "client", cle: "avis", titre: "Review request the day after", langue: "en", corps: "Thank you again for choosing {entreprise} today.\n\nWe hope you had a comfortable journey and that everything went smoothly with the driver and the transfer.\n\nIf you were satisfied with our service, we would truly appreciate it if you could leave us a review on Google. It really helps us grow and allows other travelers to discover our service 😊 ✨\n\nYou can leave your review here:\n{lien_avis}\n\nThank you very much for your trust, and we hope to drive you again in the future!\n\nSafe travels ✨🌴" },
  { id: "taxi-partenaire-en", pour: "partenaire", cle: "partenaire", titre: "New transfer", langue: "en", corps: "Hello {contact},\n\nNew transfer:\n• {prestation}\n• Date: {date}\n• Pickup: {hotel}{a_heure}\n• Drop-off: {dropoff}\n• {personnes}\n• Guest: {client}\n• Price: {prix}, paid to the driver\n• Ref: {reference}\n\nCan you confirm? Thank you 🙏" },
  { id: "taxi-relance-en", pour: "partenaire", cle: "relance", titre: "Follow-up, no answer yet", langue: "en", corps: "Hello {contact},\n\nJust checking on transfer {reference}: {prestation} on {date}, {personnes}, guest {client}.\nCan you confirm? Thank you 🙏" },
  { id: "taxi-modification-en", pour: "partenaire", cle: "modification", titre: "Change on a transfer", langue: "en", corps: "Hello {contact},\n\nChange on transfer {reference} ({client}):\n• {prestation}\n• Date: {date}\n• Pickup: {hotel}{a_heure}\n• Drop-off: {dropoff}\n• {personnes}\n\nCan you confirm the change? Thank you 🙏" },
  { id: "taxi-annulation-en", pour: "partenaire", cle: "annulation", titre: "Cancellation", langue: "en", corps: "Hello {contact},\n\nPlease cancel transfer {reference}: {prestation} on {date}, guest {client}.\nSorry for the change, thank you 🙏" },
  { id: "taxi-commission-en", pour: "partenaire", cle: "commission", titre: "Commission for yesterday's transfer", langue: "en", corps: "Hello {contact},\n\nAbout yesterday's transfer: {prestation} on {date}, guest {client} ({prix}).\nHow much is the commission for this one?\n\nThank you 🙏" },
  // Un seul message pour toutes les courses à demander au même chauffeur (audit du 13.11.2026, point 8). {courses} : une ligne par course.
  { id: "taxi-commissions-en", pour: "partenaire", cle: "commissions", titre: "Commissions for the last transfers", langue: "en", corps: "Hello {contact},\n\nCould you tell me the commission for these transfers?\n{courses}\n\nThank you 🙏" },
  { id: "taxi-partenaire-th", pour: "partenaire", cle: "partenaire", titre: "งานใหม่ (à relire)", langue: "th", corps: "สวัสดีค่ะ {contact}\n\nมีงานรับส่งใหม่ค่ะ\n• {prestation}\n• วันที่ {date}\n• รับที่: {hotel}{a_heure}\n• ส่งที่: {dropoff}\n• {personnes}\n• ลูกค้า: {client}\n• ราคา: {prix} ลูกค้าจ่ายคนขับ\n• เลขอ้างอิง: {reference}\n\nช่วยยืนยันด้วยนะคะ ขอบคุณค่ะ 🙏" },
  { id: "taxi-relance-th", pour: "partenaire", cle: "relance", titre: "ติดตามงาน (à relire)", langue: "th", corps: "สวัสดีค่ะ {contact}\n\nขอติดตามงาน {reference} ค่ะ: {prestation} วันที่ {date} {personnes} ลูกค้า {client}\nช่วยยืนยันด้วยนะคะ ขอบคุณค่ะ 🙏" },
  { id: "taxi-modification-th", pour: "partenaire", cle: "modification", titre: "แก้ไขงาน (à relire)", langue: "th", corps: "สวัสดีค่ะ {contact}\n\nขอแก้ไขงาน {reference} ({client}) ค่ะ\n• {prestation}\n• วันที่ {date}\n• รับที่: {hotel}{a_heure}\n• ส่งที่: {dropoff}\n• {personnes}\n\nช่วยยืนยันด้วยนะคะ ขอบคุณค่ะ 🙏" },
  { id: "taxi-annulation-th", pour: "partenaire", cle: "annulation", titre: "ยกเลิกงาน (à relire)", langue: "th", corps: "สวัสดีค่ะ {contact}\n\nขอยกเลิกงาน {reference} ค่ะ: {prestation} วันที่ {date} ลูกค้า {client}\nขอโทษด้วยนะคะ ขอบคุณค่ะ 🙏" },
  { id: "taxi-commission-th", pour: "partenaire", cle: "commission", titre: "ค่าคอมมิชชั่นงานเมื่อวาน (à relire)", langue: "th", corps: "สวัสดีค่ะ {contact}\n\nงานเมื่อวาน: {prestation} วันที่ {date} ลูกค้า {client} ({prix})\nค่าคอมมิชชั่นงานนี้เท่าไหร่คะ\n\nขอบคุณค่ะ 🙏" },
  { id: "taxi-commissions-th", pour: "partenaire", cle: "commissions", titre: "ค่าคอมมิชชั่นงานที่ผ่านมา (à relire)", langue: "th", corps: "สวัสดีค่ะ {contact}\n\nรบกวนแจ้งค่าคอมมิชชั่นของงานเหล่านี้ด้วยค่ะ\n{courses}\n\nขอบคุณค่ะ 🙏" },
];
// Messages de départ d'une entreprise selon sa façon de travailler : ceux du mode taxi, sinon les messages généraux.
// Le mode taxi garde aussi la « réponse à une demande » en anglais (bouton « Répondre au client » de la demande collée).
// Une entreprise d'excursions écrit à ses clients en anglais : aucun modèle français ne lui est proposé.
// Le message sous le voucher (22.11.2026) : {jour} (« activity », « transfer » ou « trip »), {pickup} (la ligne de pickup de la réservation,
// rien sans pickup). Voir message-voucher-calc.mjs. À part de MESSAGES_DEFAUT : il ne sert qu'aux excursions.
export const MESSAGES_VOUCHER_EXCURSIONS = [
  { id: "voucher-en", pour: "client", cle: "voucher", titre: "Message with the voucher", langue: "en", corps: "Thank you for booking with {entreprise}. ✨\n\nPlease find your voucher attached and keep it on your phone for the day of your {jour}.\nLet us know if everything is correct.\n\n{pickup}\n\nIf anything changes, please let us know as soon as possible.\n\nHave a nice day ☀️" },
];
export const thaiAllume = (reglages) => !!(reglages && reglages.options && reglages.options.thai === true);
const avecThai = (reglages, liste) => (thaiAllume(reglages) ? liste : liste.filter((m) => m.langue !== "th"));
export const messagesDefautPour = (reglages) => avecThai(reglages, reglages && reglages.fonctionnement === "taxi" ? [...MESSAGES_TAXI, ...sansSignature(MESSAGES_DEFAUT.filter((m) => m.id === "reponse-en"))] : reglages && reglages.fonctionnement === "excursions" ? [...sansSignature(MESSAGES_DEFAUT.filter((m) => m.langue !== "fr")), ...MESSAGES_VOUCHER_EXCURSIONS] : MESSAGES_DEFAUT);

// Textes du voucher : le voucher est imprimé en anglais (rubriques de textes-voucher.mjs), ses phrases de départ aussi, quelle que soit
// la langue de l'organisation (sinon un client reçoit un voucher en deux langues). Ils suivront la langue du document quand elle existera.
const VOUCHER_DEPART = { merci: "Thank you for booking with {entreprise}!\nWe wish you a wonderful day.", merci_transfert: "Thank you for booking with {entreprise}!\nWe wish you a wonderful journey.", note_transfert: "Your driver will be waiting for you at the meeting point.\nIf your plan changes, please let us know as soon as possible." };

// Textes de départ selon la langue de l'organisation (organisations.langue) : libellés des documents, civilités, nom du champ « pays »
// et messages types. Une organisation en français les a en français, une en anglais en anglais.
const DEPART_LANGUE = {
  fr: {
    libelles: LIBELLES_FR,
    civilites: ["Madame", "Monsieur", "Mademoiselle"],
    libelle_pays: "Pays",
    voucher: VOUCHER_DEPART,
    messages: (m) => m.langue !== "th",
  },
  en: {
    libelles: LIBELLES_EN,
    civilites: ["Mrs", "Mr", "Ms"],
    libelle_pays: "Destination",
    voucher: VOUCHER_DEPART,
    messages: (m) => m.langue === "en",
  },
};
export const langueDepart = (langue) => (langue === "en" ? "en" : "fr");

// Réglages d'une entreprise nouvellement créée : aucun fait propre à une entreprise réelle (ni taux de change, ni devise, ni couleur,
// ni logo, ni règle de paiement d'une agence). `langue` : celle de l'organisation, le français à défaut.
export function reglagesNeutre(langue = "fr") {
  const t = DEPART_LANGUE[langueDepart(langue)];
  return {
    messages: MESSAGES_DEFAUT.filter(t.messages),
    // Écrans propres à l'entreprise : null = automatique (Partenaires dès qu'il y a un partenaire, Réservations et Messages
    // avec Partenaires, Catalogue toujours), true = affiché, false = masqué.
    modules: { partenaires: null, reservations: null, messages: null, catalogue: null },
    // « sur_mesure » : voyages sur mesure avec devis, acompte et facture. « excursions » : excursions et transferts facturés directement,
    // puis vouchers pour le client et le prestataire. « taxi » : booking confirmation, le client paie le chauffeur.
    fonctionnement: "sur_mesure",
    // Assistant IA (Claude) dans « Coller une demande » : éteint tant que l'entreprise ne l'allume pas dans Réglages > Écrans.
    assistant_ia: false,
    // Agent de l'onglet « Assistant » (conversation, planification, propositions à valider) : éteint tant que l'entreprise ne l'allume pas.
    agent_ia: false,
    // Boîte WhatsApp : l'agent ne rédige une réponse qu'au clic sur « Préparer une réponse ». Coché, il la prépare dès qu'un client écrit
    // (environ 0,06 $ par réponse, mesuré le 20.11.2026). Le tri des messages tourne dans les deux cas.
    whatsapp_reponses_auto: false,
    // Textes thaïs (messages aux partenaires, prénom en thaï, écrans en thaï) : éteints tant que l'entreprise ne les allume pas.
    options: { thai: false },
    // Vouchers (mode excursions) : en-tête et textes fixes, dans la langue de l'organisation.
    voucher: { nom: "", sous_titre: "", adresse: "", whatsapp: "", email: "", licence: "", ...t.voucher, whatsapp_responsable: "" },
    emetteur: { nom: "", sous_titre: "", adresse: "", telephone: "", licence: "", licence_libelle: "", licence_libelle_en: "", contact: "" },
    // Migration 44 : la personne responsable (son prénom dans les textes de l'outil, vide = la première administratrice) et la voix
    // de l'assistant IA (vide = voix neutre signée du nom de l'entreprise). Voir noms-calc.mjs et supabase/functions/assistant/calc.js.
    responsable: { user_id: "", prenom: "", prenom_th: "" },
    assistant_voix: { lieu: "", fr: "", en: "" },
    paiement: { texte: "", nom: "", autres: [] },
    // Paiement d'une course de taxi : un moyen accepté à l'avance et ses frais ({ avance: "…", frais_pct: n }). Vide : payé au chauffeur.
    paiement_chauffeur: { avance: "", frais_pct: null },
    devise: "",
    // `solde_jours` : le solde d'un voyage sur mesure se relève ce nombre de jours avant le départ, tant que le carnet n'est pas envoyé (calc.mjs).
    conditions: { acompte_pct: 0, delai_jours: 10, relance_jours: 7, solde_jours: 30, tva_mention: "", tva_mention_en: "", cgv_url: "" },
    // Équivalents indicatifs : aucun taux au départ. Tant qu'un taux manque, un document ne propose aucune conversion.
    taux: { eur: null, thb: null },
    numerotation: { mode: "sequence", prefixe: "", chiffres: 4 },
    // `moyens_attente` : les moyens cités tant qu'une facture n'est pas payée (vide : ceux de la liste des moyens, sauf « Autre »).
    dossier: { modele_bandeau: "{PAYS} - {PERIODE}", libelle_pays: t.libelle_pays, moyens_attente: null },
    listes: { pays: [], civilites: t.civilites, moyens: MOYENS_NEUTRES, devises: ["EUR", "USD"] },
    apparence: { couleur: "#2f4858", couleur_clair: "#8aa1b1", entete: "classique", logo: "", titre_image: "", type_images: null, titre_texte: "", qr_image: "", qr_pseudo: "" },
    libelles: t.libelles,
    libelles_en: LIBELLES_EN,
    textes: { variantes: [{ id: "standard", nom: "Standard", corps: "", cloture: "" }] },
    // Destinations à passeport (migration 43) : un trajet vers ou depuis l'un de ces lieux porte la note du passeport (vouchers, messages,
    // rappels, réponse à une demande) et la consigne de check-in « passeport » de la compagnie. { lieux: ["…"], note_en, note_fr }.
    destinations_passeport: [],
    // Compagnies citées dans les libellés sans être partenaires (« par X » → « by X » sur les vouchers), en plus des noms des partenaires.
    compagnies: [],
    // Bandeau du site : le modèle proposé d'office à un nouveau bandeau (bandeau-calc.mjs). Vide : « Information ».
    bandeau_site: { type: "", modele: "" },
    // Facture locale (la même facture dans la devise du pays) : la devise proposée d'office. Vide : la première autre devise de la liste.
    facture_locale: { devise: "" },
    // Exemples en gris des champs (exemples.mjs) : vides = exemples neutres.
    exemples: "",
  };
}
export const REGLAGES_NEUTRE = reglagesNeutre("fr");

// Informations de paiement proposées pour un document : celles de l'entreprise (avec le QR code des réglages), puis les autres.
// Une information archivée (lot D, audit n° 37) n'est plus proposée, sauf au document qui l'utilise déjà (`garder`), et s'imprime toujours.
export function modesPaiement(r, { garder = null, archives = false } = {}) {
  const principal = { id: "", nom: r.paiement.nom || "Principal", texte: r.paiement.texte, qr_image: r.apparence.qr_image, qr_pseudo: r.apparence.qr_pseudo };
  const autres = (r.paiement.autres || []).filter((m) => archives || !m.archive || (garder && m.id === garder)).map((m) => ({ id: m.id, nom: m.nom || "Sans nom", texte: m.texte || "", qr_image: m.qr_image || "", qr_pseudo: m.qr_pseudo || "" }));
  return [principal, ...autres];
}
export const modePaiement = (r, id) => modesPaiement(r, { archives: true }).find((m) => m.id === (id || "")) || modesPaiement(r)[0];

const estObjet = (v) => v && typeof v === "object" && !Array.isArray(v);
function fusion(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) out[k] = estObjet(v) && estObjet(base[k]) ? fusion(base[k], v) : v;
  return out;
}

// Complète des réglages enregistrés avec les valeurs neutres et reprend l'ancien format (coordonnées en champs séparés).
// Phrase sur les conditions générales. Sur un devis, celle des réglages. Sur une facture, une phrase propre à la facture : « la
// signature du devis » n'a rien à faire sur une facture, et une entreprise d'excursions n'a pas de devis. Sans lien dans les réglages, le texte entre
// crochets reste du texte simple (pas de « [texte]() » brut sur le document).
export const CGV_FACTURE = {
  fr: "Cette facture est établie selon les [Conditions Générales de Vente]({cgv_url}) de {entreprise}.",
  en: "This invoice is issued under the [Terms and Conditions]({cgv_url}) of {entreprise}.",
};
export function phraseCgv(lb, { estFacture = false, en = false, cgvUrl = "" } = {}) {
  if (!lb.cgv) return "";
  const anglais = en || /invoice/i.test(lb.facture || "");
  const phrase = estFacture ? lb.cgv_facture || CGV_FACTURE[anglais ? "en" : "fr"] : lb.cgv;
  return cgvUrl ? phrase : phrase.replace(/\[([^\]]+)\]\(\{cgv_url\}\)/g, "$1");
}

// `langue` : celle de l'organisation (organisations.langue), qui choisit les textes de départ d'une clé jamais enregistrée.
export function completerReglages(brut, { langue = "fr" } = {}) {
  const r = structuredClone(brut || {});
  const p = r.paiement || {};
  if (p.texte === undefined && (p.banque || p.iban)) {
    p.texte = [p.banque && `Banque: ${p.banque}`, p.iban && `IBAN: ${p.iban}`, p.swift && `Swift: ${p.swift}`, p.titulaire, p.ville_titulaire].filter(Boolean).join("\n");
    r.paiement = p;
  }
  r.apparence = { ...(r.apparence || {}) };
  if (r.apparence.qr_pseudo === undefined && p.wise_pseudo) r.apparence.qr_pseudo = p.wise_pseudo;
  const e = r.emetteur || {};
  if (e.contact === undefined && (e.contact_nom || e.whatsapp || e.email)) r.emetteur = { ...e, contact: [e.contact_nom, e.whatsapp, e.email].filter(Boolean).join("\n") };
  const out = fusion(langueDepart(langue) === "fr" ? REGLAGES_NEUTRE : reglagesNeutre(langue), r);
  // Liste jamais enregistrée : celle de la façon de travailler (Espèces d'abord en excursions et en taxi). Une liste enregistrée reste telle quelle.
  if (!(r.listes && Array.isArray(r.listes.moyens))) out.listes = { ...out.listes, moyens: moyensDefautPour(out.fonctionnement) };
  // Messages jamais enregistrés : ceux de la langue, plus les messages thaïs si l'entreprise les a allumés.
  // D22 : sans signature pour une entreprise d'excursions ou de taxi (selon sa façon de travailler, pas la langue de l'organisation : une agence signe).
  if (!Array.isArray(r.messages)) out.messages = (out.fonctionnement !== "sur_mesure" ? sansSignature(MESSAGES_DEFAUT) : MESSAGES_DEFAUT).filter((m) => DEPART_LANGUE[langueDepart(langue)].messages(m) || (m.langue === "th" && thaiAllume(out)));
  return out;
}

// Ce qu'il manque pour que les documents d'une entreprise soient présentables.
// Textes français marqués N_ : l'accueil les traduit à l'affichage (tr), les tests comparent la valeur française.
export function reglagesIncomplets(r) {
  const manque = [];
  if (!r.emetteur.nom.trim()) manque.push(N_("le nom de l'entreprise"));
  if (!r.emetteur.adresse.trim()) manque.push(N_("l'adresse"));
  if (!r.devise.trim()) manque.push(N_("la devise"));
  if (!r.emetteur.contact.trim()) manque.push(N_("les coordonnées du pied de page"));
  // Le mode taxi n'émet aucune facture : ni informations de paiement ni conditions à fournir (le client paie le chauffeur).
  if (r.fonctionnement === "taxi") return manque;
  if (!r.paiement.texte.trim() && !r.apparence.qr_image) manque.push(N_("les informations de paiement"));
  if (!r.textes.variantes.some((v) => v.corps.trim())) manque.push(N_("les conditions de paiement"));
  return manque;
}

export const CONTENU_DEFAUT = () => ({
  bandeau: "",
  colonnes: "total",
  lignes: [],
  equivalents: { actif: false },
  pied: "qr",
  variante: "",
  langue: "",
  prestataire: "",
  tva: true,
  montant_recu: null,
});

export function nouvelleLigne(kind, props = {}) {
  return { id: uid(), kind, libelle: "", intro: "", puces: [], unite: null, qte: null, montant: null, pct: null, ...props };
}

// Colonnes des règles d'un partenaire (migration 43), aux valeurs par défaut de la base : aucune règle.
export const REGLES_PARTENAIRE_NEUTRES = { payer_avant_veille: false, payer_avant_veille_sauf: "", checkin_passeport: "", tarif_zone: false, taxi_defaut: false };


// Règles de réponse au client lues par l'agent (20.11.2026), une par ligne. Texte livré vide (lot L5, 29.11.2026) : les règles d'une agence
// sont dans ses réglages (Zwald : migration 158). Même logique que supabase/functions/agent/ameliorer.js, vérifiée par les tests.
export function reglesReponse(reglages) {
  const v = reglages && reglages.assistant_voix ? reglages.assistant_voix.regles_reponse : undefined;
  return typeof v === "string" ? v.trim() : "";
}
