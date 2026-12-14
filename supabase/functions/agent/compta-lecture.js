// FICHIER FABRIQUÉ, ne pas modifier : « node scripts/regrouper-compta.mjs ». Source : src/gestion/js/agent-compta-lecture.mjs et les calculs des écrans
// qu'il importe (src/gestion/js). Lecture seule : outils comptables de la fonction « agent ».
// src/gestion/js/i18n.mjs
var LANGUES = [
  { code: "fr", nom: "Français", locale: "fr-CH" },
  { code: "en", nom: "English", locale: "en-GB" }
];
var THAI = { code: "th", nom: "ไทย", repli: "en" };
var LANGUES_PERSONNE = [...LANGUES, THAI];
var EN = {};
var langue = "fr";
var absents = /* @__PURE__ */ new Set();
var langueActive = () => langue === THAI.code ? THAI.repli : langue;
var remplacer = (texte2, vars) => vars ? texte2.replace(/\{(\w+)\}/g, (m, k) => k in vars ? vars[k] : m) : texte2;
function tr(fr, vars) {
  if (langueActive() === "fr") return remplacer(fr, vars);
  const en = EN[fr];
  if (en === void 0) {
    absents.add(fr);
    return remplacer(fr, vars);
  }
  return remplacer(en, vars);
}
var N_ = (fr) => fr;
function pluriel(n, un, plusieurs, vars) {
  const plur = langueActive() === "fr" ? n > 1 : n !== 1;
  const cle = plur ? plusieurs : un;
  return cle.includes("{n}") ? tr(cle, { n, ...vars }) : `${n} ${tr(cle, vars)}`;
}

// src/gestion/js/defauts-organisation.mjs
var DEFAUTS_ORGANISATION = Object.freeze({ fuseau: "UTC", pays: "", indicatif: "", locale: "en-GB", devise: "", langue: "en", options: Object.freeze([]) });
var REPLI_HISTORIQUE = Object.freeze({ fuseau: "Asia/Bangkok", pays: "TH", indicatif: "+66", locale: "fr-CH", devise: "", langue: "en", options: Object.freeze([]) });
var PAYS = Object.freeze({
  TH: { indicatif: "+66", zero: true },
  // code-en-dur: table des indicatifs par pays, une donnée et non un défaut
  CH: { indicatif: "+41", zero: true },
  FR: { indicatif: "+33", zero: true },
  BE: { indicatif: "+32", zero: true },
  DE: { indicatif: "+49", zero: true },
  AT: { indicatif: "+43", zero: true },
  NL: { indicatif: "+31", zero: true },
  GB: { indicatif: "+44", zero: true },
  IE: { indicatif: "+353", zero: true },
  PT: { indicatif: "+351", longueur: 9 },
  ES: { indicatif: "+34", longueur: 9 },
  IT: { indicatif: "+39", garde: true },
  GR: { indicatif: "+30", longueur: 10 },
  HR: { indicatif: "+385", zero: true },
  MA: { indicatif: "+212", zero: true },
  US: { indicatif: "+1", longueur: 10 },
  CA: { indicatif: "+1", longueur: 10 },
  MX: { indicatif: "+52", longueur: 10 },
  BR: { indicatif: "+55", zero: true },
  ID: { indicatif: "+62", zero: true },
  MY: { indicatif: "+60", zero: true },
  SG: { indicatif: "+65", longueur: 8 },
  VN: { indicatif: "+84", zero: true },
  KH: { indicatif: "+855", zero: true },
  PH: { indicatif: "+63", zero: true },
  JP: { indicatif: "+81", zero: true },
  AU: { indicatif: "+61", zero: true },
  NZ: { indicatif: "+64", zero: true },
  AE: { indicatif: "+971", zero: true },
  ZA: { indicatif: "+27", zero: true }
});
var indicatifDuPays = (pays) => (PAYS[String(pays || "").toUpperCase()] || {}).indicatif || "";
var formatsJour = /* @__PURE__ */ new Map();
function formatJour(fuseau) {
  if (!formatsJour.has(fuseau)) formatsJour.set(fuseau, new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }));
  return formatsJour.get(fuseau);
}
var fuseauConnu = (z) => {
  if (typeof z !== "string" || !z) return false;
  try {
    formatJour(z);
    return true;
  } catch {
    return false;
  }
};
var localeConnue = (l) => {
  if (typeof l !== "string" || !/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/.test(l)) return false;
  try {
    return Intl.NumberFormat.supportedLocalesOf([l]).length > 0;
  } catch {
    return false;
  }
};
var indicatifValide = (x) => typeof x === "string" && /^\+[1-9]\d{0,3}$/.test(x.trim()) ? x.trim() : "";
var paysValide = (x) => typeof x === "string" && /^[A-Za-z]{2}$/.test(x.trim()) ? x.trim().toUpperCase() : "";
var deviseValide = (x) => typeof x === "string" && /^[A-Za-z]{3}$/.test(x.trim()) ? x.trim().toUpperCase() : "";
var contexteHistorique = () => contexteDe({});
function contexteDe(o) {
  const ligne = o && typeof o === "object" ? o : null;
  const lue = (cle) => !!ligne && cle in ligne;
  const champ = (cle, valide) => (lue(cle) ? valide(ligne[cle]) : ligne ? valide(REPLI_HISTORIQUE[cle]) : "") || DEFAUTS_ORGANISATION[cle];
  const pays = champ("pays", paysValide);
  const indicatif = champ("indicatif", indicatifValide) || (lue("indicatif") ? indicatifDuPays(pays) : "");
  return {
    id: ligne && ligne.id || null,
    fuseau: champ("fuseau", (z) => fuseauConnu(z) ? z : ""),
    pays,
    indicatif,
    locale: champ("locale", (l) => localeConnue(l) ? l : ""),
    devise: champ("devise", deviseValide),
    langue: ligne && (ligne.langue === "fr" || ligne.langue === "en") ? ligne.langue : DEFAUTS_ORGANISATION.langue,
    options: ligne && Array.isArray(ligne.options) ? ligne.options.filter((x) => typeof x === "string") : []
  };
}
var COLONNES = "id, nom, fuseau, langue, options";
var COLONNES_157 = `${COLONNES}, pays, indicatif, locale, devise`;
var DUREE_CACHE = 60 * 1e3;

// src/gestion/js/defauts.mjs
var PERMISSIONS = [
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
  { code: "vouchers.seul", groupe: N_("Interface"), libelle: N_("Ne voir que l'écran « Nouveau voucher » (entreprise en mode taxi)"), aide: N_("Pour la personne à la saisie des vouchers : un formulaire, l'aperçu du voucher et l'envoi de l'image à la personne responsable. Avec le droit « Préparer et envoyer les factures pour la fiduciaire », un second onglet ouvre ces factures. Ni menu, ni autres écrans. Pour l'écran en thaï, choisir la langue ไทย du compte de la personne."), interface: true }
];
var TOUTES_PERMISSIONS = PERMISSIONS.filter((p) => !p.interface).map((p) => p.code);
var ROLES_SYSTEME = [
  { nom: N_("Administrateur"), description: N_("Tous les droits dans l'entreprise."), portee: "toute", permissions: TOUTES_PERMISSIONS, tous_droits: true },
  { nom: N_("Éditeur"), description: N_("Clients, dossiers, devis, factures et paiements. Ni réglages ni suppression."), portee: "toute", permissions: ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire", "documents.ecrire", "finances.voir", "paiements.ecrire", "taches.ecrire", "catalogue.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix"] },
  { nom: N_("Lecteur"), description: N_("Consultation seulement, montants visibles."), portee: "toute", permissions: ["clients.lire", "dossiers.lire", "finances.voir", "analytics.voir", "partenaires.lire"] }
];
var LIBELLES_FR = {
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
  cgv: "Le client reconnaît avoir pris connaissance des [Conditions Générales de Vente]({cgv_url}) de {entreprise} et les accepter sans réserve. La signature du présent devis vaut acceptation des CGV et engagement contractuel."
};
var LIBELLES_EN = {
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
  cgv: "The client acknowledges having read the [Terms and Conditions]({cgv_url}) of {entreprise} and accepts them in full. Signing this quote constitutes acceptance of the Terms and Conditions and a binding commitment."
};
var MOYENS_DEFAUT = [
  { id: "virement", label: N_("Virement bancaire") },
  { id: "wise", label: N_("Wise") },
  { id: "paypal", label: N_("PayPal") },
  { id: "twint", label: N_("TWINT") },
  { id: "postfinance", label: N_("PostFinance") },
  { id: "especes", label: N_("Espèces") },
  { id: "autre", label: N_("Autre") }
];
var moyensParId = (ids) => ids.map((id) => MOYENS_DEFAUT.find((m) => m.id === id));
var MOYENS_NEUTRES = moyensParId(["virement", "wise", "paypal", "especes", "autre"]);
var MOYENS_SUR_PLACE = moyensParId(["especes", "virement", "wise", "paypal", "autre"]);
var MESSAGES_DEFAUT = [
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
  { id: "annulation-th", pour: "partenaire", cle: "annulation", titre: "ยกเลิกการจอง (à relire)", langue: "th", corps: "สวัสดีค่ะ {partenaire}\n\nขอยกเลิกการจอง {reference} ค่ะ: {prestation} วันที่ {date} ลูกค้า {client}\nขออภัยในความไม่สะดวกนะคะ ขอบคุณค่ะ" }
];
var VOUCHER_DEPART = { merci: "Thank you for booking with {entreprise}!\nWe wish you a wonderful day.", merci_transfert: "Thank you for booking with {entreprise}!\nWe wish you a wonderful journey.", note_transfert: "Your driver will be waiting for you at the meeting point.\nIf your plan changes, please let us know as soon as possible." };
var DEPART_LANGUE = {
  fr: {
    libelles: LIBELLES_FR,
    civilites: ["Madame", "Monsieur", "Mademoiselle"],
    libelle_pays: "Pays",
    voucher: VOUCHER_DEPART,
    messages: (m) => m.langue !== "th"
  },
  en: {
    libelles: LIBELLES_EN,
    civilites: ["Mrs", "Mr", "Ms"],
    libelle_pays: "Destination",
    voucher: VOUCHER_DEPART,
    messages: (m) => m.langue === "en"
  }
};
var langueDepart = (langue2) => langue2 === "en" ? "en" : "fr";
function reglagesNeutre(langue2 = "fr") {
  const t = DEPART_LANGUE[langueDepart(langue2)];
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
    exemples: ""
  };
}
var REGLAGES_NEUTRE = reglagesNeutre("fr");

// src/gestion/js/modeles-metier.mjs
var MODELES = [
  {
    id: "travel_planner",
    fonctionnement: "sur_mesure",
    nom: N_("Voyages sur mesure"),
    description: N_("Devis, acompte, facture et carnet de voyage. Catalogue de formules et de prix.")
  },
  {
    id: "tour_agency",
    fonctionnement: "excursions",
    nom: N_("Excursions et activités"),
    description: N_("Facture directe sans devis, prestataires avec leurs prix nets, réservations et vouchers.")
  },
  {
    id: "transfers",
    fonctionnement: "taxi",
    nom: N_("Transferts et taxi"),
    description: N_("Confirmation de réservation sans facture, le client paie le chauffeur, commissions des chauffeurs.")
  }
];
var MODELE_DEFAUT = "travel_planner";
var modele = (id) => MODELES.find((m) => m.id === id) || MODELES.find((m) => m.id === MODELE_DEFAUT);
var modeleDuFonctionnement = (fonctionnement) => MODELES.find((m) => m.fonctionnement === fonctionnement) || modele(MODELE_DEFAUT);
var DEVISES_PAYS = {
  TH: "THB",
  CH: "CHF",
  FR: "EUR",
  BE: "EUR",
  DE: "EUR",
  AT: "EUR",
  NL: "EUR",
  GB: "GBP",
  IE: "EUR",
  PT: "EUR",
  ES: "EUR",
  IT: "EUR",
  GR: "EUR",
  HR: "EUR",
  MA: "MAD",
  US: "USD",
  CA: "CAD",
  MX: "MXN",
  BR: "BRL",
  ID: "IDR",
  MY: "MYR",
  SG: "SGD",
  VN: "VND",
  KH: "KHR",
  PH: "PHP",
  JP: "JPY",
  AU: "AUD",
  NZ: "NZD",
  AE: "AED",
  ZA: "ZAR"
};

// src/gestion/js/pays.mjs
var LOCALES = {
  TH: ["en-GB"],
  CH: ["fr-CH", "en-CH"],
  FR: ["fr-FR"],
  BE: ["fr-BE"],
  DE: ["de-DE"],
  AT: ["de-AT"],
  NL: ["nl-NL"],
  GB: ["en-GB"],
  IE: ["en-IE"],
  PT: ["pt-PT"],
  ES: ["es-ES"],
  IT: ["it-IT"],
  GR: ["el-GR"],
  HR: ["hr-HR"],
  MA: ["fr-MA"],
  US: ["en-US"],
  CA: ["en-CA", "fr-CA"],
  MX: ["es-MX"],
  BR: ["pt-BR"],
  ID: ["id-ID"],
  MY: ["en-MY"],
  SG: ["en-SG"],
  VN: ["vi-VN"],
  KH: ["en-GB"],
  PH: ["en-PH"],
  JP: ["en-GB"],
  AU: ["en-AU"],
  NZ: ["en-NZ"],
  AE: ["en-AE"],
  ZA: ["en-ZA"]
};
var PAYS2 = Object.freeze(Object.fromEntries(Object.entries(PAYS).map(([code, numero]) => {
  return [code, Object.freeze({ ...numero, devise: DEVISES_PAYS[code] || "", locales: Object.freeze(LOCALES[code] || []) })];
})));
var suisse = (locale) => /-CH$/.test(locale);
var SIGNES = /* @__PURE__ */ new Set(["EUR", "GBP"]);
var insecable = (t) => t.replace(/\u202f/g, " ");
var sansPoint = (parts) => insecable(parts.map((p) => p.type === "group" && p.value === "." ? " " : p.value).join(""));
var formateurs = /* @__PURE__ */ new Map();
var formateur = (locale, decimales, devise2 = "") => {
  const cle = `${locale}|${decimales}|${devise2}`;
  if (!formateurs.has(cle)) formateurs.set(cle, new Intl.NumberFormat(locale, { minimumFractionDigits: decimales, maximumFractionDigits: decimales, ...devise2 ? { style: "currency", currency: devise2, currencyDisplay: SIGNES.has(devise2) ? "narrowSymbol" : "code" } : {} }));
  return formateurs.get(cle);
};
function nombreDuContexte(n, ctx) {
  if (n === null || n === void 0 || n === "" || !Number.isFinite(Number(n))) return "";
  const v = Math.round(Number(n) * 100) / 100;
  const f = formateur(ctx.locale, Number.isInteger(v) ? 0 : 2);
  if (!suisse(ctx.locale)) return sansPoint(f.formatToParts(v));
  return f.formatToParts(v).map((p) => p.type === "group" ? "'" : p.type === "decimal" ? "." : p.value).join("");
}
var SANS_CENTIMES = /* @__PURE__ */ new Set(["JPY", "VND", "IDR", "KHR", "KRW", "CLP", "ISK", "XPF", "XOF", "XAF", "LAK", "MMK", "HUF", "TWD"]);
function montantDuContexte(n, devise2, ctx, { apres = false, centimes = false } = {}) {
  const v = Math.round(Number(n) * 100) / 100;
  const code = String(devise2 || "").trim().toUpperCase();
  if (suisse(ctx.locale)) return apres ? `${nombreDuContexte(v, ctx)} ${devise2 || ""}`.trim() : `${devise2 || ""} ${nombreDuContexte(v, ctx)}`;
  if (!/^[A-Z]{3}$/.test(code)) return [devise2, nombreDuContexte(v, ctx)].filter(Boolean).join(" ");
  return sansPoint(formateur(ctx.locale, Number.isInteger(v) && !(centimes && !SANS_CENTIMES.has(code)) ? 0 : 2, code).formatToParts(v));
}
var LOCALE_DES_EMIS = contexteHistorique().locale;
var LOCALES_PROPOSEES = Object.freeze([...new Set(Object.values(PAYS2).flatMap((p) => p.locales))].sort());

// src/gestion/js/calc.mjs
var STATUTS = {
  brouillon: N_("Brouillon"),
  devis_envoye: N_("Devis envoyé"),
  accepte: N_("Accepté, paiement attendu"),
  acompte: N_("Acompte reçu"),
  solde: N_("Soldé"),
  sur_place: N_("Tout sur place"),
  annule: N_("Annulé"),
  sans_suite: N_("Sans suite")
};
var estNombre = (v) => v !== null && v !== void 0 && v !== "" && !Number.isNaN(Number(v));
function decimal(x) {
  const s = String(Number(x));
  if (!Number.isFinite(Number(x)) || /e/i.test(s)) return null;
  const neg = s.startsWith("-");
  const [entier, frac = ""] = s.replace("-", "").split(".");
  return { v: BigInt(entier + frac) * (neg ? -1n : 1n), e: frac.length };
}
function produitArrondi(a, b, diviseur = 1) {
  const A = decimal(a);
  const B2 = decimal(b);
  if (!A || !B2) return arrondi(Number(a) * Number(b) / diviseur);
  const num = A.v * B2.v * 100n;
  const den = 10n ** BigInt(A.e + B2.e) * BigInt(diviseur);
  const absolu = num < 0n ? -num : num;
  const q = (2n * absolu + den) / (2n * den);
  return Number(num < 0n ? -q : q) / 100;
}
function arrondi(n) {
  const x = Number(n) || 0;
  const s = String(Math.abs(x));
  const centimes = s.includes("e") ? Math.round(Math.abs(x) * 100) : Math.round(Number(`${s}e2`));
  return Math.sign(x) * centimes / 100;
}
var contexteFormat = contexteHistorique();
var NOMBRE_TEXTE = { en: new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }), fr: new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }) };
var devise = "CHF";
var masquer = false;
function formatMontant(n, code) {
  if (masquer) return "—";
  const v = arrondi(n);
  return `${v < 0 ? "- " : ""}${montantEnDevise(v, code || devise, { centimes: false })}`;
}
var montantEnDevise = (n, code, options) => montantDuContexte(Math.abs(arrondi(n)), code, contexteFormat, { centimes: true, ...options });
var enMs = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
function joursEntre(debutIso, finIso) {
  return Math.round((enMs(finIso) - enMs(debutIso)) / 864e5);
}
function ajouterJours(iso, n) {
  const d = new Date(enMs(iso) + n * 864e5);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function montantLigne(l) {
  if (!l || l.kind === "texte" || l.offert) return 0;
  if (estNombre(l.unite) && estNombre(l.qte)) return produitArrondi(l.unite, l.qte);
  return estNombre(l.montant) ? arrondi(l.montant) : 0;
}
function montantBrut(l) {
  return l && l.paye_sur_place ? 0 : montantLigne(l);
}
function montantSurPlace(contenu) {
  return arrondi((contenu && contenu.lignes || []).filter((l) => l.paye_sur_place && l.kind !== "remise" && l.kind !== "texte").reduce((s, l) => s + montantLigne(l), 0));
}
var acceptationAuPaiement = (dossier, datePaiement, rembourse) => !rembourse && datePaiement && dossier && !dossier.accepte_le && !dossier.annule ? datePaiement : null;
function totaux(contenu, recu = 0) {
  const lignes2 = contenu && contenu.lignes || [];
  const sousTotal = arrondi(lignes2.filter((l) => l.kind !== "remise").reduce((s, l) => s + montantBrut(l), 0));
  const montants = lignes2.map((l) => {
    if (l.kind !== "remise") return montantBrut(l);
    if (estNombre(l.pct)) return -produitArrondi(sousTotal, l.pct, 100);
    return -montantBrut(l);
  });
  const remises = arrondi(lignes2.reduce((s, l, i) => l.kind === "remise" ? s + montants[i] : s, 0));
  const net = arrondi(sousTotal + remises);
  const r = arrondi(recu);
  return { sousTotal, remises, net, recu: r, reste: sousTotal < 0 && r === 0 ? net : arrondi(Math.max(0, net - r)), montants };
}
function sommePaiements(paiements) {
  return arrondi((paiements || []).reduce((s, p) => s + (Number(p.montant) || 0), 0));
}
var dernier = (docs, type) => (docs || []).filter((d) => d.type === type).sort((a, b) => a.date_emission + a.created_at > b.date_emission + b.created_at ? 1 : -1).pop();
function totalDossier(documents) {
  const doc = dernier(documents, "facture") || dernier(documents, "devis");
  return doc ? totaux(doc.contenu).net : 0;
}
var pctConnu = (v) => v !== null && v !== void 0 && v !== "" && Number.isFinite(Number(v));
function acomptePct(dossier, documents, reglages) {
  if (dossier && pctConnu(dossier.acompte_pct)) return Number(dossier.acompte_pct);
  const figes = (documents || []).filter((d) => d && d.contenu && d.contenu.fige && pctConnu(d.contenu.fige.acompte_pct));
  const doc = figes.find((d) => d.type === "devis") || figes.find((d) => d.type === "facture");
  if (doc) return Number(doc.contenu.fige.acompte_pct);
  return Number(reglages && reglages.conditions && reglages.conditions.acompte_pct) || 0;
}
function acompteDu(total2, pct) {
  return arrondi(total2 * (Number(pct) || 0) / 100);
}
function statutDepuis({ annule, total: total2, recu, accepteLe, devisEnvoyeLe, pct, surPlace = 0, sansSuite = false }) {
  if (annule) return "annule";
  if (sansSuite && !accepteLe && !(recu > 0)) return "sans_suite";
  if (total2 > 0 && recu >= total2) return "solde";
  if (!(total2 > 0) && surPlace > 0 && accepteLe) return "sur_place";
  const acompte = acompteDu(total2, pct);
  if (acompte > 0 && recu >= acompte) return "acompte";
  if (accepteLe) return "accepte";
  if (devisEnvoyeLe) return "devis_envoye";
  return "brouillon";
}
function resume(dossier, db, reglages) {
  const documents = db.documents.filter((d) => d.dossier_id === dossier.id);
  const paiements = db.paiements.filter((p) => p.dossier_id === dossier.id);
  const charge = documents.length > 0 || paiements.length > 0;
  const devis = dernier(documents, "devis");
  const doc = dernier(documents, "facture") || devis;
  const total2 = charge ? totalDossier(documents) : Number(dossier.total) || 0;
  const recu = charge ? sommePaiements(paiements) : Number(dossier.recu) || 0;
  const surPlace = charge ? doc ? montantSurPlace(doc.contenu) : 0 : Number(dossier.sur_place) || 0;
  const devisEnvoyeLe = charge ? devis && devis.envoye_le || null : dossier.devis_envoye_le || null;
  const pct = acomptePct(dossier, documents, reglages);
  return {
    dossier,
    client: db.clients.find((c) => c.id === dossier.client_id) || null,
    documents,
    paiements,
    // Devise du dossier : celle de son dernier document, sinon celle de l'entreprise.
    devise: doc && doc.contenu.devise || !charge && dossier.devise || reglages.devise || null,
    total: total2,
    recu,
    // Jamais négatif (migration 131) : ce qui dépasse le dû chez nous paie les services sur place, ou se dit en alerte (à rembourser, trop-perçu).
    reste: arrondi(Math.max(0, total2 - recu)),
    surPlace,
    devisEnvoyeLe,
    pct,
    statut: statutDepuis({ annule: dossier.annule, total: total2, recu, accepteLe: dossier.accepte_le, devisEnvoyeLe, pct, surPlace, sansSuite: !!dossier.sans_suite_le })
  };
}
var commissionNulle = (n) => !!n && n.commission_prevue !== null && n.commission_prevue !== void 0 && n.commission_prevue !== "" && Number(n.commission_prevue) === 0 && !Number(n.commission_recue);

// src/gestion/js/partenaires-calc.mjs
var FAMILLES = [
  ["excursion", N_("Excursions")],
  ["activite", N_("Activités")],
  ["location", N_("Locations")],
  ["transfert", N_("Transferts")],
  ["frais", N_("Frais de parc")],
  ["autre", N_("Autres")]
];

// src/gestion/js/voucher-mots.mjs
var MOTS = {
  en: {
    mois: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    // « 10 December 2026 » (voucher) et « December 10th 2026 » (Booking confirmation, suffixe en exposant).
    date: "{j} {mois} {a}",
    dateOrdinale: "{mois} {j}{sfx} {a}",
    suffixes: { defaut: "th", fin: { 1: "st", 2: "nd", 3: "rd" }, sauf: [11, 12, 13], exact: {} },
    // « 11 am », « 2:30 pm », « 12 pm ».
    heure: { format: "12h", matin: "am", apres: "pm", pile: "{h} {ampm}", minutes: "{h}:{mm} {ampm}" },
    personnes: { adulte: ["adult", "adults"], enfant: ["child", "children"], bebe: ["baby", "babies"], liaison: ", ", siege: "{liste} ({sieges})" },
    sieges: { enfant: ["child seat", "child seats"], bebe: ["baby seat", "baby seats"], liaison: ", ", aucun: "no child seat needed" },
    // « 3 pieces of luggage » (avec les personnes), « 3 pieces » (ligne LUGGAGE), « luggage » (un oui sans nombre), « Yes ».
    bagages: { unite: ["piece", "pieces"], avecPersonnes: "{n} {unite} of luggage", seul: "{n} {unite}", oui: "luggage", ouiSeul: "Yes", liaison: " + " },
    // « about 3 hours » : le singulier va de singulier[0] à singulier[1] heures.
    duree: { format: "about {n} {unite}", unite: ["hour", "hours"], singulier: [1, 1], virgule: "." },
    lieuVol: { vol: "flight", bateau: "boat", format: "{lieu}, {mot} {v}" },
    deuxPoints: ": ",
    roles: { driver: ["driver", "drivers"], passenger: ["passenger", "passengers"] },
    // Le catalogue de l'agence est écrit dans sa langue principale : seul l'anglais peut en traduire des morceaux (horaires, durées, points
    // d'embarquement, frais de parc). Les autres langues impriment le texte du catalogue tel qu'il est (le repli est signalé avant l'envoi).
    traduitDuCatalogue: true,
    locale: "en-US"
  },
  fr: {
    mois: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
    date: "{j}{sfx} {mois} {a}",
    dateOrdinale: "{j}{sfx} {mois} {a}",
    suffixes: { defaut: "", fin: {}, sauf: [], exact: { 1: "er" } },
    // « 8 h », « 14 h 30 ».
    heure: { format: "24h", pile: "{h} h", minutes: "{h} h {mm}" },
    personnes: { adulte: ["adulte", "adultes"], enfant: ["enfant", "enfants"], bebe: ["bébé", "bébés"], liaison: ", ", siege: "{liste} ({sieges})" },
    sieges: { enfant: ["siège enfant", "sièges enfant"], bebe: ["siège bébé", "sièges bébé"], liaison: ", ", aucun: "pas de siège enfant nécessaire" },
    bagages: { unite: ["bagage", "bagages"], avecPersonnes: "{n} {unite}", seul: "{n}", oui: "bagages", ouiSeul: "Oui", liaison: " + " },
    duree: { format: "environ {n} {unite}", unite: ["heure", "heures"], singulier: [0, 1.999], virgule: "," },
    lieuVol: { vol: "vol", bateau: "bateau", format: "{lieu}, {mot} {v}" },
    // Typographie française : une espace insécable avant les deux-points d'un libellé.
    deuxPoints: " : ",
    roles: { driver: ["conducteur", "conducteurs"], passenger: ["passager", "passagers"] },
    // Dans le message, un montant non rond s'écrit toujours avec deux décimales (« 1 034,50 »).
    decimalesFixes: true,
    traduitDuCatalogue: false,
    locale: "fr-FR",
    // Les exemples de l'aperçu des réglages (noms de lieux et de prestations fictifs) : jamais enregistrés.
    exemple: { billet: "Bateau rapide : Embarcadère principal → Île de la Tortue", transfert: "Minivan privé : Aéroport → Plage du Nord", location: "Scooter 125 cc", activite: "Cours de cuisine, visite du marché et déjeuner", bateau: "Tour des îles en bateau, journée complète", hotel: "Hôtel Exemple, Plage du Nord", vol: "AB 1234", embarquement: "Embarcadère principal", parc: "Droit d'entrée payé en espèces sur l'île", typeBateau: "Bateau rapide", de: "Embarcadère principal", vers: "Île de la Tortue", mode: "Bateau rapide", bagages3: "3 valises", bagages2: "2 valises" }
  }
};
var LANGUES_CODES = Object.keys(MOTS);

// src/gestion/js/message-voucher-calc.mjs
var PAIEMENT_CHAUFFEUR = "Payment will be collected in cash directly by the driver.";
var PHRASE_RAMASSAGE = "The driver picks up other guests along the way and may come a little earlier or later, so please be ready a few minutes before.";

// src/gestion/js/documents-reglages-calc.mjs
var modeleDe = (r) => modeleDuFonctionnement(r && r.fonctionnement).id;
var bloc = (r, cle) => r && r[cle] && typeof r[cle] === "object" ? r[cle] : {};
function fiduciaireDisponible(r) {
  const f = bloc(r, "fiduciaire");
  return typeof f.disponible === "boolean" ? f.disponible : modeleDe(r) !== MODELE_DEFAUT;
}
var fiduciaireActifRepli = (r) => modeleDe(r) === "tour_agency";

// src/gestion/js/textes-voucher-fr.mjs
var TEXTES_FR = {
  // Titres et en-tête
  titre_billet: "Voucher de traversée en bateau",
  titre_bateau: "Voucher d'excursion en bateau",
  titre_transfert: "Voucher de transfert",
  titre_activite: "Voucher d'activité ou d'excursion",
  titre_location: "Voucher de location",
  numero: "Voucher n°",
  date_emission: "Date",
  licence: "Licence",
  whatsapp: "WhatsApp",
  email: "E-mail",
  rubrique_client: "COORDONNÉES DU CLIENT",
  rubrique_reservation: "DÉTAILS DE LA RÉSERVATION",
  rubrique_paiement: "DÉTAILS DU PAIEMENT",
  // Client
  nom_client: "Nom du client",
  telephone: "WhatsApp / téléphone",
  hotel: "Hôtel / hébergement",
  chambre: "Chambre n°",
  // Lignes de la réservation
  route: "Trajet",
  date_trajet: "Date du trajet",
  heure_depart: "Heure de départ",
  heure_arrivee: "Heure d'arrivée",
  bateau: "Bateau",
  compagnie: "Compagnie",
  embarcadere: "Embarcadère / lieu d'enregistrement",
  pickup_hotel: "Prise en charge à l'hôtel",
  a_heure: "à",
  environ: "vers",
  phrase_ramassage: "Le chauffeur passe prendre d'autres clients en route et peut arriver un peu plus tôt ou un peu plus tard. Merci d'être sur place quelques minutes avant.",
  passagers: "Nombre de passagers",
  invites: "Nombre de participants",
  adultes: "Adultes",
  enfants: "Enfants",
  bebes: "Bébés",
  bagages: "Bagages",
  nom_tour: "Nom de l'excursion",
  date: "Date",
  horaires: "Horaires de l'excursion",
  quai: "Quai de départ",
  heure_pickup: "Heure de prise en charge",
  lieu_pickup: "Lieu de prise en charge",
  type_tour: "Type d'excursion",
  join: "Excursion collective",
  prive: "Excursion privée",
  operateur: "Compagnie / prestataire",
  pickup_retour: "Prise en charge et retour",
  programme_trajet: "Programme",
  duree: "Durée",
  drop_off: "Lieu de dépose",
  vol: "Numéro de vol",
  type_transfert: "Type de transfert",
  taxi_prive: "Taxi privé",
  minivan_prive: "Minivan privé",
  minivan_partage: "Minivan partagé",
  vehicule: "Véhicule",
  type_moteur: "Type / moteur",
  prise: "Prise du véhicule",
  retour: "Retour du véhicule",
  lieu_retour: "Lieu de retour",
  duree_location: "Durée de la location",
  jour: "jour",
  jours: "jours",
  conducteur: "Nom du conducteur",
  permis: "Permis de conduire",
  equipement: "Équipement",
  activite: "Activité / excursion",
  programme: "Programme / option",
  date_heure: "Date et heure",
  remarques: "Remarques",
  ref_operateur: "Réf. prestataire",
  options: "Options",
  // Paiement
  prix_total: "Prix total",
  montant_total: "Montant total",
  prix_personne: "Prix par personne",
  tarif_jour: "Tarif par jour",
  caution: "Caution",
  parc: "Droit d'entrée du parc national",
  parc_inclus: "Inclus",
  parc_non_inclus: "Non inclus",
  statut_paiement: "Statut du paiement",
  paye: "Payé",
  paye_tout: "Payé en totalité",
  acompte: "Acompte versé",
  en_attente: "Paiement en attente",
  sur_place_billet: "À payer au comptoir",
  sur_place_bateau: "À payer au quai ou auprès du prestataire",
  sur_place_transfert: "À payer directement au chauffeur",
  sur_place_activite: "À payer sur place",
  montant_verse: "Montant déjà versé",
  reste_sur_place: "Reste à payer sur place",
  parc_jour: "Droit d'entrée du parc à payer le jour même",
  total_jour: "Total à payer le jour même",
  // Consignes
  checkin: "Enregistrement",
  lobby: "Merci d'attendre dans le hall de votre hôtel quelques minutes avant l'heure de prise en charge, avec ce voucher et votre passeport ou une pièce d'identité.",
  conditions_location: "Conditions de location",
  // Booking confirmation de Taxi
  b_titre_1: "CONFIRMATION",
  b_titre_2: "DE RÉSERVATION",
  b_nom: "NOM",
  b_date: "DATE",
  b_pickup: "LIEU DE PRISE EN CHARGE",
  b_pickup_retour: "PRISE EN CHARGE ET RETOUR",
  b_heure: "HEURE DE PRISE EN CHARGE",
  b_programme: "PROGRAMME",
  b_duree: "DURÉE",
  b_dropoff: "LIEU DE DÉPOSE",
  b_passagers: "PASSAGERS",
  b_bagages: "BAGAGES",
  b_prix: "PRIX TOTAL",
  b_remarques: "REMARQUES",
  b_verse: "DÉJÀ PAYÉ",
  b_reste: "RESTE À PAYER",
  b_options: "OPTIONS",
  b_tous_frais: "(tous frais compris)",
  b_contact: "CONTACT :",
  b_intro: "Nous avons le plaisir de confirmer votre réservation :",
  b_paiement: "Le paiement se fait en espèces, directement auprès du chauffeur.",
  b_paiement_wise: "Si vous préférez payer à l'avance, merci de nous le dire.",
  b_paiement_paye: "Votre transfert est payé en totalité. Rien à régler au chauffeur.",
  b_attente: "Votre chauffeur vous attendra au point de rendez-vous.",
  b_changement: "Si votre programme change, merci de nous prévenir dès que possible.",
  b_merci: "Merci d'avoir choisi {ENTREPRISE}. Nous serons ravis de vous conduire à destination.",
  b_salutation: "Cordialement,",
  b_signature: "L'équipe {ENTREPRISE}",
  m_paiement: "Le paiement se fait en espèces, directement auprès du chauffeur.",
  b_lieu: "",
  // Booking confirmation de Secret (transferts payés au chauffeur)
  bs_intro: "Nous avons le plaisir de confirmer votre réservation de transport :",
  bs_info: "INFORMATIONS IMPORTANTES ET PAIEMENT :",
  bs_paiement: "Le transfert se règle en espèces directement à votre chauffeur, à l'arrivée ou à la prise en charge.",
  bs_paiement_paye: "Votre transfert est payé en totalité. Rien à régler au chauffeur.",
  bs_rencontre: "Votre chauffeur vous attendra au point de rendez-vous prévu, avec une pancarte à votre nom.",
  bs_assistance: "En cas de changement urgent ou de retard de vol, écrivez-nous tout de suite sur WhatsApp.",
  bs_merci: "Merci d'avoir réservé avec {ENTREPRISE}.\nNous vous souhaitons un agréable voyage. ✨",
  bs_signature: "L'équipe {ENTREPRISE}",
  // Fin des vouchers de Secret (réglages « Texte de fin », « Texte de fin des vouchers de transfert », « Note des vouchers de transfert »)
  merci: "Merci d'avoir réservé avec {entreprise}.\nNous vous souhaitons une belle journée.",
  merci_transfert: "Merci d'avoir réservé avec {entreprise}.\nNous vous souhaitons un bon voyage.",
  note_transfert: "Votre chauffeur vous attendra au point de rendez-vous.\nSi votre programme change, merci de nous prévenir dès que possible.",
  // Le message qui accompagne le voucher (WhatsApp, e-mail) : ses phrases
  msg_pickup_heure: "Votre prise en charge est prévue {heure}.",
  msg_pickup_lieu: "Lieu de rendez-vous : {lieu}.",
  msg_a_heure: "à {heure}",
  a_heure_environ: "",
  lieu_pickup_location: "Lieu de prise du véhicule",
  msg_deja_paye: "Votre transfert est déjà payé.",
  msg_reste: "Il reste {montant} à régler en espèces, directement auprès du chauffeur.",
  msg_jour_billet: "traversée",
  msg_jour_bateau: "excursion",
  msg_jour_transfert: "transfert",
  msg_jour_activite: "activité",
  message_voucher: "Merci d'avoir réservé avec {entreprise}. ✨\n\nVoici votre voucher. Gardez-le sur votre téléphone pour le jour de votre {jour}.\nDites-nous si tout est correct.\n\n{pickup}\n\nEn cas de changement, merci de nous prévenir dès que possible.\n\nBonne journée ☀️",
  message_booking: "Merci d'avoir choisi {ENTREPRISE}. ✨\n\nVoici votre confirmation. Montrez-la au chauffeur à la prise en charge.\nDites-nous si tout est correct.\n\n{paiement}\n\nEn cas de changement, merci de nous prévenir dès que possible.\n\nBonne journée ☀️",
  // Titres de l'image et du fichier
  fichier_voucher: "Voucher",
  fichier_booking: "Confirmation de réservation",
  fichier_vouchers: "Vouchers",
  fichier_bookings: "Confirmations de réservation"
};

// src/gestion/js/textes-voucher.mjs
var GROUPES_VOUCHER = [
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
      ["rubrique_paiement", "PAYMENT DETAILS"]
    ]
  },
  {
    titre: N_("Client"),
    cles: [
      ["nom_client", "Guest Name"],
      ["telephone", "WhatsApp / Phone"],
      ["hotel", "Hotel / Accommodation"],
      ["chambre", "Room No"]
    ]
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
      ["options", "Options"]
    ]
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
      ["total_jour", "Total to Pay on the Day"]
    ]
  },
  {
    titre: N_("Consignes"),
    cles: [
      ["checkin", "Check-in"],
      ["lobby", "Please be ready in your hotel lobby a few minutes before the pickup time, with this voucher and your passport or ID."],
      ["conditions_location", "Rental terms"]
    ]
  }
];
var GROUPES_BOOKING = [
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
      ["b_contact", "CONTACT US:"]
    ]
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
      ["m_paiement", PAIEMENT_CHAUFFEUR]
    ]
  }
];
var HISTORIQUE_190 = Object.freeze({
  b_paiement_wise: "(or you can pay through Wise with a 3% fee, please inform us before)",
  b_merci: "Thank you for choosing {ENTREPRISE} – we look forward to driving you safely and comfortably to your destination! 🚐✨",
  m_paiement: "Payment will be collected in cash directly by the driver (or you can pay through Wise before your transfer (3% fee), please let us know before.)"
});
var GROUPES_BOOKING_SECRET = [
  {
    titre: N_("Confirmation de réservation des transferts payés au chauffeur"),
    cles: [
      ["bs_intro", "We’re happy to confirm your transport reservation details:"],
      ["bs_info", "IMPORTANT INFORMATION & PAYMENT:"],
      ["bs_paiement", "Payment: To be paid directly in cash to your driver upon arrival/pickup."],
      ["bs_paiement_paye", "Payment: fully paid, nothing to pay to your driver."],
      ["bs_rencontre", "Meeting Point: Your assigned driver will be holding a sign with your name at the designated meeting area."],
      ["bs_assistance", "Assistance: For any urgent changes or flight delays, please contact us immediately on WhatsApp."],
      ["bs_merci", "Thank you for booking with {ENTREPRISE}!\nWe wish you a pleasant journey. ✨"],
      ["bs_signature", "{ENTREPRISE} Team"]
    ]
  }
];
var DEFAUTS_TEXTES = { ...Object.fromEntries([...GROUPES_VOUCHER, ...GROUPES_BOOKING, ...GROUPES_BOOKING_SECRET].flatMap((g) => g.cles)), b_lieu: "" };
var LANGUES_VOUCHER = [
  { code: "en", nom: "English" },
  { code: "fr", nom: N_("Français") }
];
var AUTRES_TEXTES = {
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
  message_voucher: "Thank you for booking with {entreprise}. ✨\n\nPlease find your voucher attached and keep it on your phone for the day of your {jour}.\nLet us know if everything is correct.\n\n{pickup}\n\nIf anything changes, please let us know as soon as possible.\n\nHave a nice day ☀️",
  message_booking: "Thank you for choosing {ENTREPRISE}. ✨\n\nPlease see the attached confirmation and show it to the driver at pick-up.\nLet us know if everything is correct\n\n{paiement}\n\nIf you have any changes, please inform us as soon as possible.\n\nHave a nice day ☀️",
  fichier_voucher: "Voucher",
  fichier_booking: "Booking confirmation",
  fichier_vouchers: "Vouchers",
  fichier_bookings: "Booking confirmations"
};
var GROUPE_FIN = { titre: N_("Fin du voucher"), cles: ["merci", "merci_transfert", "note_transfert"].map((k) => [k, AUTRES_TEXTES[k]]) };
var TABLES = { en: { ...DEFAUTS_TEXTES, ...AUTRES_TEXTES }, fr: TEXTES_FR };

// src/gestion/js/taxi-calc.mjs
var FONCTIONNEMENT_TAXI = "taxi";
var estTaxi = (reglages) => !!reglages && reglages.fonctionnement === FONCTIONNEMENT_TAXI;
var PIED_BOOKING = Object.fromEntries(["intro", "paiement", "paiement_wise", "attente", "changement", "merci", "salutation", "signature", "lieu"].map((k) => [k, DEFAUTS_TEXTES[`b_${k}`]]));

// src/gestion/js/sortie-banque-calc.mjs
var MOYEN_SORTIE_BANQUE = "@banque";
var nombre = (v) => v === null || v === void 0 || v === "" || Number.isNaN(Number(v)) ? 0 : Number(v);
var somme = (t, f = (x) => x.montant) => arrondi(t.reduce((s, x) => s + Number(f(x) || 0), 0));
function calculerNets(versements2, liens, prevu) {
  const lies = new Set(liens.map((l) => l.rapprochement));
  const main = /* @__PURE__ */ new Map();
  const deja = /* @__PURE__ */ new Map();
  let base = 0;
  const ajouter = (m, k, x) => m.set(k, arrondi((m.get(k) || 0) + x));
  for (const v of versements2) {
    const k = v.lot || "";
    if (v.moyen === MOYEN_SORTIE_BANQUE && lies.has(k)) ajouter(deja, k, Number(v.montant));
    else {
      ajouter(main, k, Number(v.montant));
      base = arrondi(base + Number(v.montant));
    }
  }
  const veut = /* @__PURE__ */ new Map();
  const ecrit = /* @__PURE__ */ new Map();
  for (const l of liens) {
    let reste = Number(l.montant);
    if (l.mode === "relie") {
      for (const k of l.sur || []) {
        const pris = Math.min(reste, main.get(k) || 0);
        if (pris > 0) {
          ajouter(main, k, -pris);
          reste = arrondi(reste - pris);
        }
      }
    } else base = arrondi(base + reste);
    veut.set(l.rapprochement, reste);
    ecrit.set(l.rapprochement, l.mode === "relie" ? Math.min(reste, deja.get(l.rapprochement) || 0) : reste);
  }
  const relies = liens.filter((l) => l.mode === "relie");
  let place = prevu === null || prevu === void 0 ? 0 : arrondi(prevu - base - somme(relies, (l) => ecrit.get(l.rapprochement)));
  for (const l of relies) {
    const pris = Math.max(0, Math.min(place, arrondi(veut.get(l.rapprochement) - ecrit.get(l.rapprochement))));
    ajouter(ecrit, l.rapprochement, pris);
    place = arrondi(place - pris);
  }
  const sortie = [];
  for (const v of versements2) {
    const k = v.lot || "";
    if (v.moyen !== MOYEN_SORTIE_BANQUE || !ecrit.has(k)) sortie.push(v);
    else if (ecrit.get(k) > 0) {
      sortie.push({ ...v, montant: ecrit.get(k) });
      ecrit.set(k, 0);
    }
  }
  for (const l of liens) if (ecrit.get(l.rapprochement) > 0) {
    sortie.push({ date: l.date || null, montant: ecrit.get(l.rapprochement), moyen: MOYEN_SORTIE_BANQUE, note: null, lot: l.rapprochement });
    ecrit.set(l.rapprochement, 0);
  }
  return { versements: sortie, total: somme(sortie), libre: arrondi([...main.values()].reduce((s, x) => s + x, 0)) };
}
function sortieBanque(n) {
  const paye = nombre(n && n.net_paye);
  const prevu = n && n.net_prevu !== null && n.net_prevu !== void 0 && n.net_prevu !== "" ? Number(n.net_prevu) : null;
  const sorti = nombre(n && n.sorti_banque);
  const liste = Array.isArray(n && n.paye_versements) ? n.paye_versements.filter((v) => v && Number(v.montant) > 0) : [];
  const versements2 = liste.length && somme(liste) === arrondi(paye) ? liste : paye > 0 ? [{ montant: paye, moyen: n.paye_moyen || null, lot: n.paye_lot || null }] : [];
  const liens = Array.isArray(n && n.paye_liens) ? n.paye_liens.filter((l) => l && Number(l.montant) > 0) : [];
  const lies = new Set(liens.map((l) => l.rapprochement));
  const calcul = calculerNets(versements2, liens, prevu);
  const liste255 = Array.isArray(n && n.sorties_attente) ? n.sorties_attente.filter((x) => x && Number(x.montant) > 0) : null;
  const sansLien = liste255 ? 0 : somme(versements2.filter((v) => v.moyen === MOYEN_SORTIE_BANQUE && !lies.has(v.lot)));
  const main = Math.max(0, arrondi(calcul.libre - sansLien));
  const banque = arrondi(paye - main);
  const connu = liste255 ? somme(liste255) : 0;
  const inconnu = Math.max(0, arrondi(sorti - somme(liens) - sansLien - connu));
  const muette = main > 0 && (prevu === null || arrondi(prevu - banque - Math.max(main, inconnu)) <= 0 && arrondi(Math.min(inconnu, prevu - banque) - main) <= 0);
  const perime = !!liste255 && !connu && inconnu > 0 && !muette;
  const relire = perime || !!liste255 && (calcul.total !== arrondi(paye) || liens.length > 0 && somme(liens) > sorti);
  const attend = liste255 && !perime ? connu : arrondi(inconnu + connu);
  const une = liste255 && liste255.length ? { rapprochement: liste255[0].rapprochement, montant: arrondi(Number(liste255[0].montant)), date: liste255[0].date_sortie || null, autres: liste255.length - 1 } : null;
  const le = attend ? (une ? liste255[liste255.length - 1].date_sortie : n && n.sorti_banque_le) || null : null;
  const base = { main, banque, une, perime, relire };
  if (!attend) return { ...base, montre: arrondi(paye), attend: 0, question: false, le: null };
  if (!main) return { ...base, montre: arrondi(paye + attend), attend, question: false, le };
  return { ...base, montre: arrondi(banque + Math.max(main, attend)), attend, question: !perime, le };
}

// src/gestion/js/trajet-calc.mjs
var LIEU_DEPART = "(?:the |our |my )?(?:hotel|resort|villa|bungalows?|guest ?house|homestay|accommodation|room|place|same (?:place|spot|point)|starting point|pick-?up (?:place|point|spot))";
var RETOURS = [
  new RegExp(`\\b(?:back|return(?:ing)?|come back) to ${LIEU_DEPART}\\b`),
  /\b(?:bring|take|drive) (?:us|me) back\b/,
  /\b(?:nous|me) ramener\b/,
  /\b(?:ramene|ramener|revenir|retour|rentrer)\w* (?:a|à|au) (?:l['’]\s*)?(?:hotel|villa|resort|bungalow|logement)\b/
];
var bateauPour = (ile) => new RegExp(`\\b(?:speed ?boats?|boats?|bateaux?|ferry|longtail|islands|island hopping|iles|koh ${ile ? `(?!${ile}\\b)` : ""}\\w+)\\b`);
var BATEAU = bateauPour("");

// src/gestion/js/variables-agence-calc.mjs
var NOMS = {
  client: N_("Nom du client"),
  prenom: N_("Prénom"),
  date: N_("Date"),
  heure: N_("Heure de pickup"),
  a_heure: N_("« à » et l'heure"),
  hotel: N_("Hôtel"),
  lieu: N_("Lieu de pickup"),
  depose: N_("Lieu de dépose"),
  dropoff: N_("Lieu de dépose"),
  personnes: N_("Personnes"),
  prestation: N_("Service"),
  partenaire: N_("Partenaire"),
  contact: N_("Contact du partenaire"),
  prix: N_("Prix"),
  reference: N_("Référence"),
  numero: N_("Numéro"),
  entreprise: N_("Nom de l'entreprise"),
  ENTREPRISE: N_("Entreprise en majuscules"),
  telephone: N_("Téléphone"),
  whatsapp: N_("WhatsApp"),
  email: N_("E-mail"),
  adresse: N_("Adresse"),
  licence: N_("Licence"),
  lien_avis: N_("Lien d'avis Google"),
  pickup: N_("Phrase de pickup"),
  jour: N_("« trip », « transfer » ou « activity »"),
  paiement: N_("Phrase de paiement"),
  bonjour: N_("Formule d'appel"),
  total: N_("Total"),
  services: N_("Services"),
  reste: N_("Montant restant"),
  echeance: N_("Échéance du solde"),
  moyens: N_("Moyens de paiement"),
  signature: N_("Signature"),
  le_date: N_("« le » et la date d'origine"),
  raison: N_("Raison"),
  remboursement: N_("Remboursement"),
  courses: N_("Liste des courses")
};
var CLIENT = ["prenom", "client"];
var SERVICE = ["prestation", "date", "heure", "a_heure", "hotel", "dropoff", "personnes", "prix", "reference", "partenaire", "contact"];
var AGENCE = ["entreprise", "telephone", "whatsapp", "email", "adresse", "lien_avis"];
var FACTURE = ["bonjour", "prenom", "client", "numero", "total", "entreprise"];
var PAR_USAGE = {
  voucher: [...CLIENT, "pickup", "jour", "paiement", "prestation", "date", "heure", "reference", "entreprise", "ENTREPRISE", "telephone", "whatsapp", "email"],
  reponse: ["bonjour", ...CLIENT, "services", "total", "entreprise", "telephone"],
  envoi_facture: FACTURE,
  objet_facture: FACTURE,
  renvoi_facture: FACTURE,
  objet_renvoi_facture: FACTURE,
  envoi_devis: FACTURE,
  objet_devis: FACTURE,
  relance_solde: ["bonjour", ...CLIENT, "reste", "reference", "echeance", "moyens", "signature"],
  commission: ["contact", "date", "prestation", "client", "prix", "entreprise"],
  commissions: ["contact", "courses", "entreprise"],
  report_meteo: [...CLIENT, "prestation", "le_date", "raison", "remboursement", "reference", "entreprise"],
  annulation_meteo: [...CLIENT, "prestation", "le_date", "raison", "remboursement", "reference", "entreprise"]
};
var GENERAL = [...CLIENT, ...SERVICE, ...AGENCE];
var METEO = [...GENERAL, "le_date", "raison", "remboursement"];
var SANS_CHAMPS = {
  envoi_facture: FACTURE,
  objet_facture: FACTURE,
  renvoi_facture: FACTURE,
  objet_renvoi_facture: FACTURE,
  envoi_devis: FACTURE,
  objet_devis: FACTURE,
  reponse: PAR_USAGE.reponse,
  commissions: PAR_USAGE.commissions,
  relance_solde: [...PAR_USAGE.relance_solde, "entreprise", "telephone"]
};
var AVEC = { voucher: [...GENERAL, "pickup", "jour", "paiement", "ENTREPRISE"], report_meteo: METEO, annulation_meteo: METEO, automatisme: [...GENERAL, "bonjour", "reste", "services"] };

// src/gestion/js/operations-calc.mjs
var STATUTS_RESERVATION = { confirme: N_("Confirmée"), annule: N_("Annulée") };
var MOTIF_FRAIS_PARC = "frais (de|du) parc|frais d['’]entr[ée]e|(national )?park (entrance )?fees?|entrance fees?|droits? (d['’]entr[ée]e|(de|du) parc)";
var FRAIS_DEBUT = new RegExp(`^\\s*(${MOTIF_FRAIS_PARC})`, "i");
var FRAIS_PARC = new RegExp(MOTIF_FRAIS_PARC, "i");
function duParPartenaire(reservations, netDe, ecartees = /* @__PURE__ */ new Set(), venteDe = (r, _net) => Number(r.montant_vente) || 0) {
  const groupes2 = /* @__PURE__ */ new Map();
  for (const r of reservations) {
    if (r.statut === "annule" || ecartees.has(r.dossier_id) || r.paye_sur_place) continue;
    const mois = (r.date_service || "").slice(0, 7) || "sans-date";
    const cle = `${r.partenaire_id || ""}|${mois}`;
    const g = groupes2.get(cle) || { partenaire_id: r.partenaire_id || null, mois, nb: 0, vente: 0, venteAvecNet: 0, netMarge: 0, autreDevise: 0, net_prevu: 0, net_paye: 0, sansNet: 0, reste: 0, trop: 0, payeSansNet: 0, sorti_banque: 0, reservations: [] };
    const n = netDe(r);
    g.nb++;
    const vente2 = venteDe(r, n);
    if (vente2 === null) g.autreDevise++;
    else g.vente += vente2;
    if (n && n.net_prevu !== null && n.net_prevu !== void 0) {
      g.net_prevu += Number(n.net_prevu);
      if (vente2 !== null) {
        g.venteAvecNet += vente2;
        g.netMarge += Number(n.net_prevu);
      }
    } else g.sansNet++;
    const sb = sortieBanque(n);
    const montre = sb.montre;
    g.net_paye += montre;
    const prevuN = n && n.net_prevu !== null && n.net_prevu !== void 0 ? Number(n.net_prevu) : null;
    const muette = sb.question && (prevuN === null || prevuN - montre <= 0 && Math.min(sb.attend, prevuN - sb.banque) - sb.main <= 0);
    if (!muette) g.sorti_banque += sb.attend;
    if (n && n.net_prevu !== null && n.net_prevu !== void 0) g.reste += Math.max(0, Number(n.net_prevu) - montre);
    if (n && n.net_prevu !== null && n.net_prevu !== void 0) g.trop += Math.max(0, (Number(n.net_paye) || 0) - Number(n.net_prevu));
    else if (n && Number(n.net_paye) > 0) g.payeSansNet += Number(n.net_paye);
    g.reservations.push(r);
    groupes2.set(cle, g);
  }
  return [...groupes2.values()].map((g) => ({ ...g, vente: arr(g.vente), net_prevu: arr(g.net_prevu), net_paye: arr(g.net_paye), reste: arr(g.reste), trop: arr(g.trop), payeSansNet: arr(g.payeSansNet), sorti_banque: arr(g.sorti_banque), netMarge: arr(g.netMarge), marge: arr(g.venteAvecNet - g.netMarge) })).sort((a, b) => b.mois.localeCompare(a.mois) || b.reste - a.reste);
}
var TYPES_COMMISSION = { pourcent_vente: N_("% du prix de vente"), pourcent_net: N_("% du net"), fixe_personne: N_("Montant par personne"), fixe_reservation: N_("Montant par réservation"), vente_moins_net: N_("Prix de vente moins net") };
var CHAMPS_VOUCHER = {
  billet: ["de", "vers", "embarquement", "depart", "arrivee", "bateau", "checkin", "bagages", "remarques", "remarques_paiement"],
  bateau: ["hotel", "chambre", "type_tour", "bateau", "parc", "parc_texte", "remarques", "remarques_paiement"],
  // `type_trajet` : aller simple (drop-off) ou retour au point de départ (programme et durée à la place du drop-off, trajet-calc.mjs).
  transfert: ["type_trajet", "drop_off", "programme_trajet", "duree_h", "vol", "bagages", "sieges", "type_transfert", "remarques", "remarques_paiement"],
  // `type_tour` (relecture de la PR 383, R383-05) : une activité privée sans « private » dans son nom se remet à l'heure de pickup ferme.
  activite: ["hotel", "chambre", "type_tour", "programme", "heure_service", "remarques", "remarques_paiement"],
  location: ["hotel", "chambre", "retour_date", "retour_heure", "retour_lieu", "permis", "equipement", "caution", "conditions", "remarques", "remarques_paiement"]
};
var CHAMPS_EMPREINTE_DETAILS = [.../* @__PURE__ */ new Set([...Object.values(CHAMPS_VOUCHER).flat(), "modele_voucher", "jours", "champs_voucher"])];
var arr = (n) => Math.round(n * 100) / 100;

// src/gestion/js/encaisser-calc.mjs
var MOTIFS_ECART = [
  ["rabais", N_("Rabais au client")],
  ["plus_cher", N_("Vendu plus cher")],
  ["autre", N_("Autre")]
];
var NOTE_ECART_MAX = 300;
var nombre2 = (v) => v === null || v === void 0 || v === "" ? null : Number(v);
var actif = (r, ecartees) => r.paye_sur_place && r.statut !== "annule" && !ecartees.has(r.dossier_id);
function aRecevoirParPartenaire(reservations, netDe, { ecartees = /* @__PURE__ */ new Set(), ajd = "", avecNulles = false } = {}) {
  const parCle2 = /* @__PURE__ */ new Map();
  for (const r of reservations || []) {
    if (!actif(r, ecartees)) continue;
    const n = netDe(r) || {};
    if (n.commission_recue_le || !avecNulles && commissionNulle(n)) continue;
    const cle = `${r.partenaire_id || ""}|${r.dossier_id}`;
    const d = parCle2.get(cle) || { cle, dossier_id: r.dossier_id, partenaire_id: r.partenaire_id || null, reservations: [], prevue: 0, dejaRecu: 0, reste: 0, sansCommission: 0, aVenir: false, partielLe: null, date: null };
    const prevue = nombre2(n.commission_prevue);
    const recu = nombre2(n.commission_recue) || 0;
    d.reservations.push(r);
    if (prevue === null) d.sansCommission++;
    else {
      d.prevue += prevue;
      d.reste += Math.max(0, prevue - recu);
    }
    d.dejaRecu += recu;
    if (!r.date_service || !ajd || r.date_service >= ajd) d.aVenir = true;
    if (n.commission_partielle_le && (!d.partielLe || n.commission_partielle_le > d.partielLe)) d.partielLe = n.commission_partielle_le;
    if (r.date_service && (!d.date || r.date_service < d.date)) d.date = r.date_service;
    parCle2.set(cle, d);
  }
  const parPartenaire = /* @__PURE__ */ new Map();
  for (const d of parCle2.values()) {
    d.prevue = arrondi(d.prevue);
    d.dejaRecu = arrondi(d.dejaRecu);
    d.reste = arrondi(d.reste);
    d.reservations.sort((a, b) => String(a.date_service || "9999").localeCompare(String(b.date_service || "9999")));
    d.coche = !d.aVenir && d.sansCommission === 0 && d.reste > 0;
    const p = parPartenaire.get(d.partenaire_id || "") || { partenaire_id: d.partenaire_id, dossiers: [], reste: 0 };
    p.dossiers.push(d);
    parPartenaire.set(d.partenaire_id || "", p);
  }
  return [...parPartenaire.values()].map((p) => ({ ...p, dossiers: p.dossiers.sort((a, b) => String(a.date || "9999").localeCompare(String(b.date || "9999"))), reste: sommeRestes(p.dossiers) })).sort((a, b) => b.reste - a.reste);
}
var sommeRestes = (dossiers) => arrondi((dossiers || []).reduce((s, d) => s + (Number(d.reste) || 0), 0));
function natureMontant(dossier, montant) {
  if (montant === null || montant === void 0 || Number.isNaN(Number(montant)) || Number(montant) < 0) return "invalide";
  const m = arrondi(Number(montant));
  if (dossier.sansCommission === dossier.reservations.length) return m > 0 ? "libre" : "invalide";
  if (m === dossier.reste) return "egal";
  return m < dossier.reste ? "moins" : "plus";
}
function repartirSurDossier(dossier, netDe, montant) {
  const m = arrondi(Number(montant) || 0);
  const lignes2 = dossier.reservations.map((r) => {
    const n = netDe(r) || {};
    const prevue = nombre2(n.commission_prevue);
    const recu = nombre2(n.commission_recue) || 0;
    return { reservation: r, prevue, recu, poids: prevue === null ? 0 : Math.max(0, prevue - recu) };
  });
  const total2 = lignes2.reduce((s, l) => s + l.poids, 0);
  const poids = total2 > 0 ? lignes2.map((l) => l.poids) : lignes2.map(() => 1);
  const somme5 = poids.reduce((s, x) => s + x, 0);
  let reste = m;
  return lignes2.map((l, i) => {
    const part = i === lignes2.length - 1 ? reste : arrondi(m * poids[i] / somme5);
    reste = arrondi(reste - part);
    return { reservation: l.reservation, part, prevue: l.prevue, recu: l.recu };
  });
}
function ecrituresEncaissement(dossier, netDe, choix) {
  const nature = natureMontant(dossier, choix.montant);
  if (nature === "invalide") return { ecritures: [], erreur: "montant" };
  if (!choix.date) return { ecritures: [], erreur: "date" };
  const suite = nature === "moins" ? choix.suite : "solder";
  if (suite !== "solder" && suite !== "plus_tard") return { ecritures: [], erreur: "suite" };
  if (suite === "plus_tard" && !(arrondi(Number(choix.montant)) > 0)) return { ecritures: [], erreur: "montant" };
  const ecart = nature === "libre" ? 0 : arrondi(dossier.dejaRecu + Number(choix.montant) - dossier.prevue);
  const avecMotif = suite === "solder" && ecart !== 0;
  const motif = avecMotif ? choix.motif : null;
  if (avecMotif && !MOTIFS_ECART.some(([k]) => k === motif)) return { ecritures: [], erreur: "motif" };
  const note = avecMotif ? String(choix.note || "").trim().slice(0, NOTE_ECART_MAX) || null : null;
  const moyen = choix.moyen || null;
  const partielLe = (reservation) => {
    const n = netDe(reservation) || {};
    const avant = dejaRecu(n) ? n.commission_partielle_le || "" : "";
    return avant > choix.date ? avant : choix.date;
  };
  const orpheline = (reservation) => {
    const n = netDe(reservation) || {};
    return !!n.commission_partielle_le && !dejaRecu(n);
  };
  const ecritures = repartirSurDossier(dossier, netDe, choix.montant).map(({ reservation, part, recu }) => ({
    reservation_id: reservation.id,
    valeurs: suite === "plus_tard" ? { commission_recue: arrondi(recu + part), commission_partielle_le: partielLe(reservation), commission_recue_moyen: moyen } : {
      // Aucune commission prévue sur le dossier : le montant reçu devient la commission du service (comme la commission saisie de Taxi),
      // sinon les statistiques et le dossier y verraient un écart égal à tout le montant.
      ...nature === "libre" ? { commission_prevue: arrondi(recu + part) } : {},
      commission_recue: arrondi(recu + part),
      commission_recue_le: choix.date,
      commission_recue_moyen: moyen,
      commission_ecart_motif: motif,
      commission_ecart_note: note,
      ...orpheline(reservation) ? { commission_partielle_le: null } : {}
    }
  }));
  return { ecritures, erreur: null, ecart, suite };
}
var dejaRecu = (n) => Number((n || {}).commission_recue) > 0;
var VALEURS_ANNULATION = { commission_recue: null, commission_recue_le: null, commission_partielle_le: null, commission_recue_moyen: null, commission_ecart_motif: null, commission_ecart_note: null, commission_soldee_par_correction: false };
function recuesParPartenaire(reservations, netDe, { ecartees = /* @__PURE__ */ new Set(), depuis = "" } = {}) {
  const parCle2 = /* @__PURE__ */ new Map();
  for (const r of reservations || []) {
    if (!actif(r, ecartees)) continue;
    const n = netDe(r) || {};
    const le = n.commission_recue_le || (nombre2(n.commission_recue) !== null ? n.commission_partielle_le : null);
    if (!le || depuis && le < depuis) continue;
    if (n.commission_soldee_par_correction && !(nombre2(n.commission_recue) > 0)) continue;
    const cle = `${r.partenaire_id || ""}|${r.dossier_id}`;
    const d = parCle2.get(cle) || { cle, dossier_id: r.dossier_id, partenaire_id: r.partenaire_id || null, reservations: [], recu: 0, prevue: 0, le: null, partiel: false, motif: null, note: null, moyen: null, parCorrection: false };
    d.reservations.push(r);
    d.recu += nombre2(n.commission_recue) || 0;
    d.prevue += nombre2(n.commission_prevue) || 0;
    if (!n.commission_recue_le) d.partiel = true;
    if (!d.le || le > d.le) d.le = le;
    d.motif = d.motif || n.commission_ecart_motif || null;
    d.note = d.note || n.commission_ecart_note || null;
    d.moyen = d.moyen || n.commission_recue_moyen || null;
    if (n.commission_soldee_par_correction) d.parCorrection = true;
    parCle2.set(cle, d);
  }
  const parPartenaire = /* @__PURE__ */ new Map();
  for (const d of parCle2.values()) {
    d.recu = arrondi(d.recu);
    d.prevue = arrondi(d.prevue);
    d.ecart = d.partiel ? 0 : arrondi(d.recu - d.prevue);
    const p = parPartenaire.get(d.partenaire_id || "") || { partenaire_id: d.partenaire_id, dossiers: [] };
    p.dossiers.push(d);
    parPartenaire.set(d.partenaire_id || "", p);
  }
  return [...parPartenaire.values()].map((p) => ({ ...p, dossiers: p.dossiers.sort((a, b) => String(b.le).localeCompare(String(a.le))) }));
}
var MOTIFS_CORRECTION = [
  ["remboursement_partiel", N_("Remboursement partiel")],
  ["geste_commercial", N_("Geste commercial")],
  ["erreur_saisie", N_("Erreur de saisie")],
  ["autre", N_("Autre")]
];
function derniereCorrection(n) {
  if (!n || !n.commission_corrigee_le) return null;
  const posee = nombre2(n.commission_apres_correction);
  const actuelle = nombre2(n.commission_prevue);
  return {
    le: String(n.commission_corrigee_le).slice(0, 10),
    avant: nombre2(n.commission_avant_correction),
    apres: posee === null ? actuelle : posee,
    actuelle,
    modifieeDepuis: posee !== null && (actuelle === null || arrondi(actuelle) !== arrondi(posee)),
    prixAvant: nombre2(n.prix_avant_correction),
    motif: n.commission_corrigee_motif || null,
    note: n.commission_corrigee_note || null
  };
}

// src/gestion/js/refus-paiement.mjs
var REFUS_BASE = {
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
  sans_main: N_("Aucun paiement n'est noté à la main sur ce service")
};

// src/gestion/js/paiements-partenaire-calc.mjs
var NOTE_PAIEMENT_MAX = 200;
var nombre3 = (v) => v === null || v === void 0 || v === "" ? null : Number(v);
function versementsDe(n) {
  const liste = Array.isArray(n && n.paye_versements) ? n.paye_versements.filter((v) => v && Number(v.montant) > 0) : [];
  const paye = nombre3(n && n.net_paye);
  return liste.length && paye !== null && arrondi(liste.reduce((s, v) => s + Number(v.montant), 0)) === arrondi(paye) ? liste : [];
}
var liensDe = (n) => Array.isArray(n && n.paye_liens) ? n.paye_liens.filter((l) => l && Number(l.montant) > 0) : [];
var ecritParBanque = (v, liens) => v.moyen === MOYEN_SORTIE_BANQUE && liens.some((l) => l.rapprochement === v.lot);
var vuEnBanque = (n) => Number(n && n.sorti_banque || 0) > 0 && !liensDe(n).length;
function versementsMarques(n) {
  const v = versementsDe(n);
  const liens = liensDe(n);
  if (!liens.length) return v;
  const relies = liens.filter((l) => l.mode === "relie");
  const main = v.filter((x) => !ecritParBanque(x, liens));
  const tout = relies.some((l) => !main.some((x) => arrondi(Number(x.montant)) === arrondi(Number(l.montant))));
  const parMontant = /* @__PURE__ */ new Map();
  for (const l of relies) parMontant.set(arrondi(Number(l.montant)), (parMontant.get(arrondi(Number(l.montant))) || 0) + 1);
  return v.map((x) => {
    if (ecritParBanque(x, liens) || tout) return { ...x, rapprochement: true };
    const m = arrondi(Number(x.montant));
    if (!(parMontant.get(m) > 0)) return x;
    parMontant.set(m, parMontant.get(m) - 1);
    return { ...x, rapprochement: true };
  });
}
function resteNet(prevu, paye) {
  const p = nombre3(prevu);
  return p === null ? 0 : Math.max(0, arrondi(p - (nombre3(paye) || 0)));
}
function ligneAPayer(r, n, { horsDu = false } = {}) {
  const prevu = nombre3(n && n.net_prevu);
  const paye = nombre3(n && n.net_paye);
  const s = sortieBanque(n);
  const montre = s.montre;
  const reste = horsDu ? 0 : resteNet(prevu, montre);
  const doute = !horsDu && prevu !== null && s.question;
  const aNoter = horsDu || prevu === null || !s.attend || s.question || s.perime ? 0 : Math.max(0, arrondi(Math.min(s.attend, prevu - (paye || 0))));
  const enQuestion = s.une ? s.une.montant : s.attend;
  const ouiNote = doute ? Math.max(0, arrondi(Math.min(enQuestion, prevu - s.banque) - s.main)) : 0;
  const nonNote = doute && arrondi((paye || 0) + enQuestion) <= prevu ? enQuestion : 0;
  const question2 = doute && (!!s.une || reste > 0 || ouiNote > 0);
  const depasse = !horsDu && prevu !== null && !s.question && !s.perime && s.attend > 0 && arrondi((paye || 0) + s.attend) > prevu;
  const etat = horsDu ? "paye" : prevu === null ? montre ? "paye" : "sans_net" : reste === 0 ? montre || prevu > 0 ? "paye" : "rien" : montre ? "partiel" : "a_payer";
  const trop2 = !horsDu && prevu !== null && paye && paye > prevu ? arrondi(paye - prevu) : 0;
  const sansPrevu = !horsDu && prevu === null && paye ? arrondi(paye) : 0;
  return {
    reservation: r,
    partenaire_id: r.partenaire_id || null,
    prevu,
    paye: paye || 0,
    montre: arrondi(montre),
    reste,
    etat,
    horsDu,
    trop: trop2,
    sansPrevu,
    sortiBanque: horsDu || s.question && !question2 ? 0 : s.attend,
    sortiLe: horsDu || s.question && !question2 ? null : s.le,
    // Relecture R404-19 : une sortie que rien de noté n'explique se NOTE d'abord (`aNoter`), puis le solde se paie. Sans cela l'écran
    // déduisait la sortie du reste affiché, la base ne recevait que le montant payé, et une fois le solde payé l'écran réclamait encore
    // la part déjà sortie : le partenaire pouvait être payé deux fois.
    // La Banque vient de noter un paiement et cette ligne date d'avant (R465-02) : aucun geste avant de l'avoir relue.
    perime: !horsDu && s.perime,
    relire: s.relire,
    aNoter,
    question: question2,
    ouiNote,
    nonNote,
    noteMain: question2 ? s.main : 0,
    depasse,
    // La sortie en question : son montant, sa date, son rapprochement (null sans la liste de la base) et combien d'autres attendent.
    sortieQuestion: question2 ? enQuestion : 0,
    sortieQuestionLe: question2 ? s.une ? s.une.date : s.le : null,
    sortieRapprochement: s.une ? s.une.rapprochement : null,
    sortiesApres: s.une ? s.une.autres : 0,
    // Le nombre de sorties déjà reliées à un paiement noté à la main : sert à dire si une réponse « c'est le même argent » a écrit quelque chose.
    relies: liensDe(n).filter((x) => x.mode === "relie").length,
    paye_le: n && n.paye_le || null,
    moyen: n && n.paye_moyen || null,
    note: n && n.paye_note || "",
    lot: n && n.paye_lot || null,
    versements: versementsMarques(n),
    // Un versement que la banque tient (elle l'a écrit, ou une sortie reliée le prouve) ne s'annule pas à la main : la base le
    // refuserait. `annulable` : ce que la personne peut annuler ici ; `rapproche` : ce que la banque tient.
    ...!horsDu && vuEnBanque(n) && !(s.attend > 0 && !s.question) && !question2 ? { annulable: 0, rapproche: arrondi(paye || 0) } : partsRapprochees(n, paye || 0),
    // Sans net prévu, une sortie vue en banque ne peut pas être notée : l'écran le dit.
    sansPrevuSortie: !horsDu && prevu === null && !(paye > 0) && s.attend > 0
  };
}
function partsRapprochees(n, paye) {
  const v = versementsMarques(n);
  if (!v.length) return liensDe(n).some((l) => l.mode === "relie") ? { annulable: 0, rapproche: arrondi(paye) } : { annulable: arrondi(paye), rapproche: 0 };
  const tenu = arrondi(v.filter((x) => x.rapprochement).reduce((t, x) => t + Number(x.montant), 0));
  return { annulable: arrondi(paye - tenu), rapproche: tenu };
}
var sortisParNet = (lignes2) => new Map((lignes2 || []).filter((x) => x && x.net_id && Number(x.montant) > 0).map((x) => [x.net_id, { montant: arrondi(Number(x.montant)), dernier: x.dernier || null }]));
var netAvecBanque = (n, sortis, attentes = null) => {
  const s = n && sortis && sortis.get(n.id);
  const avec = s ? { ...n, sorti_banque: s.montant, sorti_banque_le: s.dernier } : n;
  return n && attentes ? { ...avec, sorti_banque: s ? s.montant : 0, sorties_attente: attentes.get(n.id) || [] } : avec;
};
var attentesParNet = (lignes2) => {
  const m = /* @__PURE__ */ new Map();
  for (const x of lignes2 || []) if (x && x.net_id && Number(x.montant) > 0) m.set(x.net_id, [...m.get(x.net_id) || [], { rapprochement: x.rapprochement, montant: arrondi(Number(x.montant)), date_sortie: x.date_sortie || null }]);
  return m;
};
var payable = (l) => !!l && l.reste > 0 && !(l.aNoter > 0) && !l.question && !l.perime;
var compteDansDu = (r, ecartees = /* @__PURE__ */ new Set()) => !!r && r.statut !== "annule" && !r.paye_sur_place && !ecartees.has(r.dossier_id);
function erreurPaiement(lignes2, { montant = null, date = "", note = "" } = {}, ajd = "") {
  if (!lignes2 || !lignes2.length || lignes2.some((l) => !(l.reste > 0))) return { champ: "montant", code: "rien" };
  if (lignes2.some((l) => l.aNoter > 0 || l.question)) return { champ: "montant", code: "sortie" };
  if (lignes2.length === 1) {
    if (montant === null || montant === void 0 || Number.isNaN(Number(montant))) return { champ: "montant", code: "vide" };
    if (!(arrondi(Number(montant)) > 0)) return { champ: "montant", code: "nul" };
    if (arrondi(Number(montant)) > lignes2[0].reste) return { champ: "montant", code: "trop" };
  }
  if (lignes2.some((l) => Math.max((l.versements || []).length, l.paye ? 1 : 0) >= VERSEMENTS_MAX)) return { champ: "montant", code: "max" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return { champ: "date", code: "date" };
  if (ajd && date > ajd) return { champ: "date", code: "futur" };
  if (String(note || "").trim().length > NOTE_PAIEMENT_MAX) return { champ: "note", code: "long" };
  return null;
}
var vuPourAnnuler = (l, lot = void 0) => ({
  reservation_id: l.reservation.id,
  vu: l.paye,
  lots: lot !== void 0 ? [lot] : l.versements.length ? l.versements.filter((v) => !v.rapprochement).map((v) => v.lot ?? null) : [l.lot ?? null]
});
var VERSEMENTS_MAX = 50;
function detailDu(reservations, netDe) {
  return (reservations || []).map((r) => ligneAPayer(r, netDe(r))).sort((a, b) => Number(b.reste > 0) - Number(a.reste > 0) || String(a.reservation.date_service || "9999").localeCompare(String(b.reservation.date_service || "9999")));
}

// src/gestion/js/images-entreprise.mjs
var DUREE_SIGNATURE_S = 7 * 24 * 3600;

// src/gestion/js/fiduciaire-calc.mjs
var arrondi2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
var nombre4 = (x) => x === null || x === void 0 || x === "" || !Number.isFinite(Number(x)) ? null : Number(x);
var plusTard = (a, b) => a && b ? a > b ? a : b : a || b || null;
var FID_DEFAUT = {
  depuis: "",
  prefixe_facture: "COM",
  prefixe_avoir: "CN",
  titre_facture: "INVOICE",
  titre_avoir: "CREDIT NOTE",
  ref_facture: "Invoice no.",
  ref_avoir: "Credit note no.",
  mot_commission: "Commission on",
  mot_marge: "Margin on"
};
var texte = (v, defaut) => typeof v === "string" && v.trim() ? v.trim() : defaut;
function reglagesFid(reglages) {
  const r = reglages || {};
  const f = r.fiduciaire || {};
  const out = { actif: typeof f.actif === "boolean" ? f.actif : fiduciaireActifRepli(r) };
  for (const [k, v] of Object.entries(FID_DEFAUT)) out[k] = texte(f[k], v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.depuis)) out.depuis = "";
  return out;
}
var dateCommission = (n) => plusTard(n.commission_recue_le || null, n.commission_partielle_le || null);
function dernierVersement(n) {
  const liste = versementsDe({ net_paye: n.net_paye, paye_versements: n.paye_versements ?? n.versements });
  return liste.length > 1 ? liste.reduce((d, v) => plusTard(d, v.date || null), n.paye_le || null) : n.paye_le || null;
}
function cibleAgence(reservation, net, paiement, deja = 0) {
  const r = reservation || {};
  const n = net || {};
  const dejaFacture = arrondi2(deja || 0);
  const sortie = { cas: r.paye_sur_place ? "sur_place" : "chez_nous", cible: 0, date: null, pret: false, manque: [], ecart: null, a_revoir: false };
  if (r.paye_sur_place) {
    const recue = nombre4(n.commission_recue);
    const prevue = nombre4(n.commission_prevue);
    const recueLe2 = dateCommission(n);
    if (!(recue > 0)) {
      if (!commissionNulle(n) || dejaFacture) sortie.manque.push("commission_non_recue");
    } else if (!recueLe2) sortie.manque.push("date_reception");
    else {
      sortie.cible = arrondi2(recue);
      sortie.date = recueLe2;
      sortie.pret = true;
      if (prevue !== null) sortie.ecart = arrondi2(recue - prevue);
    }
  } else if (r.statut === "annule" || r.dossier_annule) {
    sortie.pret = dejaFacture > 0;
  } else {
    const etrangere = !!r.devise_etrangere;
    const brute = nombre4(etrangere ? n.vente_convertie : r.montant_vente);
    const vente2 = brute === null ? null : arrondi2(brute - (etrangere ? 0 : nombre4(r.remise) || 0));
    const netPaye = nombre4(n.net_paye);
    if (vente2 === null) sortie.manque.push(etrangere ? "prix_vente_devise" : "prix_vente");
    if (!paiement || !paiement.regle) sortie.manque.push("client_non_solde");
    const reste = resteNet(n.net_prevu, netPaye);
    if (netPaye > 0 && reste > 0) sortie.manque.push("prestataire_partiel");
    else if (netPaye === null || !n.paye_le || reste > 0) sortie.manque.push("prestataire_non_paye");
    if (n.sortie_attend) sortie.manque.push("sortie_banque_attend");
    if (!sortie.manque.length) {
      const marge = arrondi2(vente2 - netPaye);
      if (marge <= 0) sortie.manque.push("marge_nulle");
      else {
        sortie.cible = marge;
        sortie.date = plusTard(paiement.date, dernierVersement(n));
        sortie.pret = true;
      }
    }
  }
  sortie.a_revoir = !sortie.pret && dejaFacture > 0;
  return sortie;
}
function aEmettre(cible, deja = 0) {
  if (!cible || !cible.pret) return { type: null, montant: 0 };
  const ecart = arrondi2(cible.cible - (deja || 0));
  if (ecart > 0) return { type: "facture", montant: ecart };
  if (ecart < 0) return { type: "avoir", montant: arrondi2(-ecart) };
  return { type: null, montant: 0 };
}
var PREFIXES = { facture: FID_DEFAUT.prefixe_facture, avoir: FID_DEFAUT.prefixe_avoir };

// src/gestion/js/releves-calc.mjs
var arrondi3 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
var nombre5 = (x) => x === null || x === void 0 || x === "" || !Number.isFinite(Number(x)) ? null : Number(x);
var somme2 = (liste, f) => arrondi3(liste.reduce((s, x) => s + (nombre5(f(x)) || 0), 0));
var relevesAllumes = (reglages) => ((reglages || {}).fiduciaire || {}).releves === true;
var peutVoirReleves = (peut, { voitTout = false, reglages = null } = {}) => !!(peut("fiduciaire.gerer") && peut("partenaires.nets") && voitTout === true && fiduciaireDisponible(reglages || {}));
function moisVoisin(mois, pas) {
  const [a, m] = mois.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + pas, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function versementsDe2(l) {
  const v = Array.isArray(l.versements) ? l.versements.filter((x) => x && nombre5(x.montant)) : [];
  if (v.length > 1) return v.map((x) => ({ date: x.date || null, montant: Number(x.montant) }));
  return nombre5(l.net_paye) ? [{ date: l.paye_le || null, montant: Number(l.net_paye) }] : [];
}
function calculerLigne(l) {
  const factures = l.factures || [];
  const facture = somme2(factures, (f) => f.montant);
  const base = { ...l, factures, facture, entree: 0, sortie: 0, part: null, reste_net: 0, reste_commission: 0, manque: [], signal: null };
  if (l.origine !== "service") return { ...base, part: 0, signal: facture !== 0 ? "ecart" : null };
  const cible = cibleAgence(
    { statut: l.annule ? "annule" : "", paye_sur_place: l.sur_place, montant_vente: l.vente, remise: l.remise, devise_etrangere: l.devise_vente || null },
    l.devise_vente ? { ...l, vente_convertie: l.vente } : l,
    { regle: l.client_regle, date: l.client_regle_le },
    facture
  );
  base.entree = nombre5(l.commission_recue) || 0;
  base.sortie = nombre5(l.net_paye) || 0;
  const sansRien = l.sur_place && commissionNulle(l) && facture === 0;
  base.part = cible.pret ? cible.cible : l.annule && !l.sur_place || sansRien ? 0 : null;
  base.manque = cible.manque;
  if (!l.annule && l.sur_place && !l.commission_recue_le) base.reste_commission = Math.max(0, arrondi3((nombre5(l.commission_prevue) || 0) - base.entree));
  if (!l.annule && !l.sur_place) base.reste_net = resteNet(l.net_prevu, base.sortie);
  if (sansRien) base.signal = null;
  else if (!factures.length || facture === 0 && base.part === null && base.manque.length) base.signal = l.annule && !(base.part > 0) ? null : "sans_facture";
  else if (base.part !== null ? base.part !== facture : facture !== 0) base.signal = "ecart";
  return base;
}
function totaux2(lignes2) {
  const entrees = somme2(lignes2, (l) => l.entree);
  const sorties = somme2(lignes2, (l) => l.sortie);
  return {
    services: lignes2.length,
    vente: somme2(lignes2, (l) => l.annule ? 0 : l.vente),
    entrees,
    sorties,
    solde: arrondi3(entrees - sorties),
    part: somme2(lignes2, (l) => l.part),
    facture: somme2(lignes2, (l) => l.facture),
    reste_net: somme2(lignes2, (l) => l.reste_net),
    reste_commission: somme2(lignes2, (l) => l.reste_commission),
    sans_facture: lignes2.filter((l) => l.signal === "sans_facture").length,
    ecarts: lignes2.filter((l) => l.signal === "ecart").length
  };
}
var CHAMPS_SUIVIS = ["date_service", "dossier", "libelle", "annule", "sur_place", "vente", "net_prevu", "net_paye", "paiements", "commission_prevue", "commission_recue", "commission_recue_le", "part", "factures"];
var valeurSuivie = (l, champ) => {
  if (champ === "paiements") return versementsDe2(l).map((v) => `${v.date || ""} ${v.montant}`).join(" + ");
  if (champ === "factures") return (l.factures || []).map((f) => `${f.numero} ${Number(f.montant)}`).join(" + ");
  if (champ === "annule" || champ === "sur_place") return !!l[champ];
  if (champ === "commission_recue_le") return dateCommission(l) || "";
  if (champ === "date_service" || champ === "dossier" || champ === "libelle") return l[champ] || "";
  return nombre5(l[champ]);
};
var cleLigne = (l) => `${l.reservation_id}`;
function comparer(avant, apres) {
  const a = new Map(avant.map((l) => [cleLigne(l), calculerLigne(l)]));
  const b = new Map(apres.map((l) => [cleLigne(l), calculerLigne(l)]));
  const sortie = [];
  for (const [cle, l] of b) {
    const v = a.get(cle);
    if (!v) sortie.push({ type: "ajoute", ligne: l, champs: [] });
    else {
      const champs = CHAMPS_SUIVIS.map((champ) => ({ champ, avant: valeurSuivie(v, champ), apres: valeurSuivie(l, champ) })).filter((c) => c.avant !== c.apres);
      if (champs.length) sortie.push({ type: "modifie", ligne: l, champs });
    }
  }
  for (const [cle, l] of a) if (!b.has(cle)) sortie.push({ type: "retire", ligne: l, champs: [] });
  return sortie;
}
var stable = (v) => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);
function etatReleve(lignes2, versions) {
  const tri = [...versions || []].sort((x, y) => y.version - x.version);
  const derniere = tri[0] || null;
  const envoyee = tri.find((v) => v.envoye_le) || null;
  const brouillon = derniere && !derniere.envoye_le ? derniere : null;
  const aJour = brouillon ? stable(brouillon.contenu.lignes) === stable(lignes2) : false;
  if (envoyee) {
    const changements = comparer(envoyee.contenu.lignes, lignes2);
    return { code: changements.length ? "modifie" : "envoye", envoyee, brouillon, pret: aJour ? brouillon : null, changements };
  }
  if (brouillon) return { code: aJour ? "prepare" : "perime", envoyee: null, brouillon, pret: aJour ? brouillon : null, changements: aJour ? [] : comparer(brouillon.contenu.lignes, lignes2) };
  return { code: "a_preparer", envoyee: null, brouillon: null, pret: null, changements: [] };
}
function relevesDuMois(lignes2, versions) {
  const groupes2 = /* @__PURE__ */ new Map();
  const groupe = (cle) => {
    if (!groupes2.has(cle)) groupes2.set(cle, { cle, brutes: [], versions: [] });
    return groupes2.get(cle);
  };
  for (const l of lignes2 || []) groupe(l.cle || "").brutes.push(l);
  for (const v of versions || []) groupe(v.partenaire_cle).versions.push(v);
  const releves = [...groupes2.values()].filter((g) => g.brutes.length || g.versions.some((v) => v.envoye_le)).map((g) => {
    const tri = [...g.versions].sort((x, y) => y.version - x.version);
    const ligne = g.brutes.find((l) => String(l.partenaire || "").trim()) || g.brutes[0];
    const qui = ligne ? { nom: ligne.partenaire, adresse: ligne.adresse } : tri[0] && tri[0].contenu.partenaire || { nom: "", adresse: "" };
    const calculees = g.brutes.map(calculerLigne);
    return { cle: g.cle, nom: String(qui.nom || "").trim(), adresse: qui.adresse || "", brutes: g.brutes, lignes: calculees, totaux: totaux2(calculees), versions: tri, etat: g.cle ? etatReleve(g.brutes, g.versions) : { code: "sans_partenaire", changements: [], pret: null, envoyee: null, brouillon: null } };
  });
  return releves.sort((x, y) => Number(!x.cle) - Number(!y.cle) || x.nom.localeCompare(y.nom, "en", { sensitivity: "base" }));
}

// src/gestion/js/banque-calc.mjs
var STATUTS_MOUVEMENT = {
  rapproche: N_("Rapproché"),
  propose: N_("À valider"),
  a_expliquer: N_("À expliquer"),
  ignore: N_("Ignoré")
};
var TYPES_PART = {
  paiement: N_("Paiement client"),
  commission: N_("Commission reçue"),
  net: N_("Net payé au partenaire"),
  depense: N_("Dépense"),
  salaire: N_("Salaire"),
  transfert: N_("Transfert entre comptes"),
  apport: N_("Apport de l'associée"),
  // Migration 216.
  rembourse_recu: N_("Remboursement d'un partenaire, à reverser au client"),
  rembourse_client: N_("Remboursement fait à un client"),
  retrait: N_("Retrait de l'associée"),
  pret_recu: N_("Prêt de l'associée"),
  pret_rembourse: N_("Remboursement du prêt de l'associée"),
  erreur: N_("Virement reçu par erreur ou renvoyé"),
  autre: N_("Autre")
};
var DETAIL_SALAIRE = N_("Détail réservé à qui voit les salaires");
var c2 = (x) => Math.round(Number(x) * 100);
function compteParStatut(mouvements) {
  const n = { rapproche: 0, propose: 0, a_expliquer: 0, ignore: 0 };
  for (const m of mouvements || []) n[m.statut] = (n[m.statut] || 0) + 1;
  return n;
}
function syntheseMois({ imp, mouvements = [], rapprochements = [], depenses = [], categories = [] }) {
  const valides = rapprochements.filter((r) => r.statut === "valide");
  const parType = {};
  for (const r of valides) parType[r.cible] = (parType[r.cible] || 0) + c2(r.montant);
  const nomCat = new Map(categories.map((c) => [c.cle, c]));
  const parCategorie = /* @__PURE__ */ new Map();
  for (const d of depenses.filter((x) => !x.annule_le)) {
    const k = d.categorie;
    const e = parCategorie.get(k) || { cle: k, libelle: (nomCat.get(k) || {}).libelle || k, banque: 0, especes: 0, nombre: 0, sans_piece: 0 };
    if (d.moyen === "banque") e.banque += c2(d.montant);
    else e.especes += c2(d.montant);
    e.nombre += 1;
    if (!d.piece && !d.masque && k !== "frais_bancaires") e.sans_piece += 1;
    parCategorie.set(k, e);
  }
  const restant = mouvements.filter((m) => m.statut === "a_expliquer" || m.statut === "propose");
  const entrees = mouvements.filter((m) => m.montant > 0).reduce((t, m) => t + c2(m.montant), 0);
  const sorties = -mouvements.filter((m) => m.montant < 0).reduce((t, m) => t + c2(m.montant), 0);
  return {
    solde_debut: imp ? c2(imp.solde_debut) / 100 : null,
    solde_fin: imp ? c2(imp.solde_fin) / 100 : null,
    entrees: entrees / 100,
    sorties: sorties / 100,
    parType: Object.fromEntries(Object.entries(parType).map(([k, v]) => [k, v / 100])),
    categories: [...parCategorie.values()].map((e) => ({ ...e, banque: e.banque / 100, especes: e.especes / 100, total: (e.banque + e.especes) / 100 })).sort((a, b) => b.total - a.total),
    restant: restant.length,
    montant_restant: restant.reduce((t, m) => t + Math.abs(c2(m.montant)), 0) / 100,
    pret: restant.length === 0 && mouvements.length > 0
  };
}
var TITRES_CONTROLE = {
  compte: N_("Bon compte"),
  lignes_lues: N_("Lecture"),
  equation: N_("Soldes"),
  solde_courant: N_("Solde ligne à ligne"),
  totaux: N_("Totaux du fichier"),
  doublons: N_("Doublons"),
  reimport: N_("Mois déjà importé"),
  continuite: N_("Suite du mois d'avant"),
  mois_complet: N_("Mois complet"),
  codes: N_("Codes d'opération")
};
var adresseBanque = ({ compteId, periode, onglet }) => `#/banque?${compteId ? `compte=${compteId}&` : ""}mois=${periode}&vue=${onglet}`;

// src/gestion/js/banque-fiches.mjs
var c22 = (x) => Math.round(Number(x) * 100);
var sansAccents2 = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
var score = (ecart, vise, jours2) => (ecart === 0 ? 0 : 1e6) + (vise ? ecart / vise * 30 : 0) + Math.min(jours2, 999);
var memeDevise = (fiche, compte) => !compte || !!fiche && String(fiche).toUpperCase() === String(compte).toUpperCase();
function paiementsCandidats(brut, paiements, { montant, date, recherche = "", deja = /* @__PURE__ */ new Map(), devise: devise2 = "", deviseDe: deviseDe2 = () => "", autresDevises = false, limite = 40 }) {
  const b = brut || {};
  const dossiers = new Map((b.dossiers || []).map((d) => [d.id, d]));
  const clients = new Map((b.clients || []).map((c) => [c.id, c]));
  const mots2 = sansAccents2(recherche).split(/\s+/).filter(Boolean);
  const vise = c22(Math.abs(Number(montant) || 0));
  const jour2 = (iso) => iso ? Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 864e5 : null;
  const jMvt = jour2(date);
  return (paiements || []).filter((p) => Number(p.montant) > 0).map((p) => {
    const d = dossiers.get(p.dossier_id) || {};
    const c = clients.get(d.client_id);
    const dejaP = (deja.get(`paiement:${p.id}`) || 0) / 100;
    const dev = d.devise || deviseDe2(p.entite_id) || "";
    const origine = p.origine_montant && p.origine_devise ? { montant: Number(p.origine_montant), devise: p.origine_devise } : null;
    return { id: p.id, entite_id: p.entite_id, dossier_id: p.dossier_id, ref: d.ref || "", client: c ? [c.prenom, c.nom].filter(Boolean).join(" ") : "", date: p.date, montant: Number(p.montant), moyen: p.moyen || "", deja: dejaP, reste: Math.max(0, c22(p.montant) - c22(dejaP)) / 100, devise: dev, origine, autreDevise: !memeDevise(dev, devise2) };
  }).filter((p) => autresDevises || !p.autreDevise).filter((p) => !mots2.length || mots2.every((m) => sansAccents2([p.ref, p.client, String(p.montant), String(p.montant).replace(".", ",")].join(" ")).includes(m))).map((p) => ({ ...p, exact: c22(p.deja ? p.reste : p.montant) === vise })).map((p) => ({ p, rang: score(Math.abs(c22(p.deja ? p.reste : p.montant) - vise), vise, jMvt !== null && p.date ? Math.abs(jour2(p.date) - jMvt) : 365) + (p.autreDevise ? 1e7 : 0) })).sort((a, b2) => a.rang - b2.rang).slice(0, limite).map((x) => x.p);
}
var MANQUE_FICHE = {
  paiement: N_("Choisissez le paiement que ce dépôt règle."),
  commission: N_("Choisissez la commission que ce virement règle."),
  net: N_("Choisissez le service dont ce virement paie le net."),
  rembourse_recu: N_("Choisissez le service que le partenaire rembourse."),
  rembourse_client: N_("Choisissez le remboursement enregistré dans le dossier du client."),
  service: N_("Choisissez le service que ce mouvement concerne.")
};

// src/gestion/js/stats-calc.mjs
var dans = (iso, du, au) => !!iso && iso >= du && iso <= au;
var nb = (v) => Number(v) || 0;
var debutMois = (jour2, decalage = 0) => {
  const d = /* @__PURE__ */ new Date(`${jour2.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + decalage);
  return d.toISOString().slice(0, 10);
};
var finDeMois = (jour2) => ajouterJours(debutMois(jour2, 1), -1);
var joursDuMois = (jour2) => Number(finDeMois(jour2).slice(8, 10));
function decalerMois(jour2, n) {
  const debut = debutMois(jour2, n);
  return `${debut.slice(0, 8)}${String(Math.min(Number(jour2.slice(8, 10)), joursDuMois(debut))).padStart(2, "0")}`;
}
var PERIODES = [
  ["aujourdhui", N_("Aujourd'hui")],
  ["sept", N_("7 jours")],
  ["mois", N_("Ce mois")],
  ["mois_dernier", N_("Mois dernier")],
  ["trois", N_("3 mois")],
  ["annee", N_("Année")],
  ["perso", N_("Dates au choix")]
];
var COMPARAISONS = [
  ["aucune", N_("Sans comparaison")],
  ["prec", N_("Période précédente")],
  ["an", N_("Même période l'an dernier")]
];
function periodeComparee(du, au, mode) {
  if (!du || !au || !mode || mode === "aucune") return null;
  const an = [decalerMois(du, -12), decalerMois(au, -12)];
  if (mode === "an") return an;
  if (du.slice(5) === "01-01") return an;
  if (du.slice(8) === "01") {
    const n = (Number(au.slice(0, 4)) - Number(du.slice(0, 4))) * 12 + Number(au.slice(5, 7)) - Number(du.slice(5, 7)) + 1;
    return [debutMois(du, -n), au === finDeMois(au) ? finDeMois(debutMois(au, -n)) : decalerMois(au, -n)];
  }
  const longueur = joursEntre(du, au) + 1;
  return [ajouterJours(du, -longueur), ajouterJours(du, -1)];
}
var dateRef = (D) => D.f_date || D.accepte_le || D.v_date;
var vente = (D) => arrondi(nb(D.total) + nb(D.sur_place));
var resteDu = (D) => arrondi(nb(D.total) - nb(D.recu));
var personnesDe = (R) => nb(R.adultes) + nb(R.enfants);
var nomCourt = (D) => `${D.ref} · ${D.client || "—"}`;
var tranche = (age, bornes) => {
  const [a, b, c] = bornes;
  return age <= a ? `0-${a}` : age <= b ? `${a + 1}-${b}` : age <= c ? `${b + 1}-${c}` : `${c}+`;
};
var actifR = (R) => R.statut !== "annule" && !R.dossier_annule;
var venteEtrangere = (R, c) => !!c.entreprise && !!R.devise && R.devise !== c.entreprise;
var EN_DEVISE_ENTREPRISE = /* @__PURE__ */ new Set(["commission_prevue", "commission_recue", "commission_a_recevoir", "commission_ecart", "net_paye", "net_a_payer"]);
var deviseLigne = (id, src, entreprise) => entreprise && (EN_DEVISE_ENTREPRISE.has(id) || id === "marge" && src.paye_sur_place) ? entreprise : src.devise;
var estEcartSolde = (P) => !!P && P.type === "ecart";
var MESURES = {
  vendu: {
    source: "dossiers",
    flux: true,
    garde: (D, c) => !D.annule && (D.accepte_le || D.f_date) && dans(dateRef(D), c.du, c.au),
    montant: vente,
    date: dateRef
  },
  facture: {
    source: "dossiers",
    flux: true,
    garde: (D, c) => !D.annule && D.f_date && dans(D.f_date, c.du, c.au),
    montant: (D) => nb(D.total),
    date: (D) => D.f_date
  },
  // Un « Écart soldé (frais, change) » solde le dossier sans que l'argent soit arrivé chez nous (frais Wise, change) : il n'est pas de l'encaissé
  // et se compte à part (Jérémy, 17.11.2026). Le reste à encaisser d'un dossier, lui, le compte toujours comme réglé.
  encaisse: { source: "paiements", flux: true, garde: (P, c) => dans(P.date, c.du, c.au) && !estEcartSolde(P), montant: (P) => nb(P.montant), date: (P) => P.date },
  ecart_solde: { source: "paiements", flux: true, garde: (P, c) => dans(P.date, c.du, c.au) && estEcartSolde(P), montant: (P) => nb(P.montant), date: (P) => P.date },
  a_encaisser: {
    source: "dossiers",
    flux: false,
    garde: (D) => !D.annule && D.f_date && resteDu(D) > 0,
    montant: resteDu,
    date: (D) => D.f_date
  },
  devis_emis: { source: "dossiers", flux: true, garde: (D, c) => D.v_date && dans(D.v_date, c.du, c.au), montant: vente, date: (D) => D.v_date },
  devis_acceptes: { source: "dossiers", flux: true, garde: (D, c) => D.v_date && D.accepte_le && dans(D.v_date, c.du, c.au), montant: vente, date: (D) => D.v_date },
  devis_attente: {
    source: "dossiers",
    flux: false,
    garde: (D, c) => !D.annule && !D.accepte_le && !D.f_date && D.v_date && D.v_date <= c.jour,
    montant: vente,
    date: (D) => D.v_date
  },
  ouverts: { source: "dossiers", flux: true, garde: (D, c) => dateRef(D) && dans(dateRef(D), c.du, c.au), montant: vente, date: dateRef },
  annules: { source: "dossiers", flux: true, garde: (D, c) => D.annule && dateRef(D) && dans(dateRef(D), c.du, c.au), montant: vente, date: dateRef },
  departs: { source: "dossiers", flux: false, garde: (D, c) => !D.annule && D.date_depart && D.date_depart >= c.jour && (D.accepte_le || D.f_date), montant: vente, date: (D) => D.date_depart },
  services: { source: "reservations", flux: true, garde: (R, c) => actifR(R) && dans(R.date_service, c.du, c.au), montant: (R) => nb(R.montant_vente), date: (R) => R.date_service },
  services_nous: { source: "reservations", flux: true, garde: (R, c) => actifR(R) && !R.paye_sur_place && dans(R.date_service, c.du, c.au), montant: (R) => nb(R.montant_vente), date: (R) => R.date_service },
  services_place: { source: "reservations", flux: true, garde: (R, c) => actifR(R) && R.paye_sur_place && dans(R.date_service, c.du, c.au), montant: (R) => nb(R.montant_vente), date: (R) => R.date_service },
  a_venir: { source: "reservations", flux: false, garde: (R, c) => actifR(R) && R.date_service && R.date_service >= c.jour, montant: (R) => nb(R.montant_vente), date: (R) => R.date_service },
  a_venir_7: { source: "reservations", flux: false, garde: (R, c) => actifR(R) && R.date_service && dans(R.date_service, c.jour, ajouterJours(c.jour, 6)), montant: (R) => nb(R.montant_vente), date: (R) => R.date_service },
  sans_date: { source: "reservations", flux: false, garde: (R) => actifR(R) && !R.date_service, montant: (R) => nb(R.montant_vente), date: () => null },
  // Les mesures ci-dessous demandent le droit « nets » : sans lui, les champs sont vides et la mesure est indisponible.
  commission_prevue: {
    nets: true,
    source: "reservations",
    flux: true,
    garde: (R, c) => actifR(R) && R.paye_sur_place && R.commission_prevue !== null && dans(R.date_service, c.du, c.au),
    montant: (R) => nb(R.commission_prevue),
    date: (R) => R.date_service
  },
  commission_recue: {
    nets: true,
    source: "reservations",
    flux: true,
    garde: (R, c) => R.commission_recue !== null && dans(R.commission_recue_le, c.du, c.au),
    montant: (R) => nb(R.commission_recue),
    date: (R) => R.commission_recue_le
  },
  // Une réservation dont la réception est datée est réglée : ce que le partenaire a versé en plus ou en moins est un écart, pas un reste à recevoir.
  commission_a_recevoir: {
    nets: true,
    source: "reservations",
    flux: false,
    garde: (R) => actifR(R) && R.paye_sur_place && !R.commission_recue_le && R.commission_prevue !== null && arrondi(nb(R.commission_prevue) - nb(R.commission_recue)) > 0,
    montant: (R) => arrondi(nb(R.commission_prevue) - nb(R.commission_recue)),
    date: (R) => R.date_service
  },
  commission_a_renseigner: {
    nets: true,
    source: "reservations",
    flux: false,
    garde: (R) => actifR(R) && R.paye_sur_place && !R.commission_recue_le && R.commission_prevue === null,
    montant: (R) => nb(R.montant_vente),
    date: (R) => R.date_service
  },
  commission_ecart: {
    nets: true,
    source: "reservations",
    flux: true,
    garde: (R, c) => actifR(R) && R.paye_sur_place && !!R.commission_recue_le && dans(R.commission_recue_le, c.du, c.au) && arrondi(nb(R.commission_recue) - nb(R.commission_prevue)) !== 0,
    montant: (R) => arrondi(nb(R.commission_recue) - nb(R.commission_prevue)),
    date: (R) => R.commission_recue_le
  },
  net_paye: {
    nets: true,
    source: "reservations",
    flux: true,
    garde: (R, c) => R.net_paye !== null && dans(R.paye_le, c.du, c.au),
    montant: (R) => nb(R.net_paye),
    date: (R) => R.paye_le
  },
  net_a_payer: {
    nets: true,
    source: "reservations",
    flux: false,
    garde: (R) => actifR(R) && !R.paye_sur_place && R.net_prevu !== null && arrondi(nb(R.net_prevu) - nb(R.net_paye)) > 0,
    montant: (R) => arrondi(nb(R.net_prevu) - nb(R.net_paye)),
    date: (R) => R.date_service
  },
  // Marge prévue des services de la période : vente moins net quand le client paie chez nous, commission quand il paie sur place.
  // Les services dont le net ou la commission n'est pas saisi sont à part (marge_inconnue) : on ne devine pas.
  marge: {
    nets: true,
    source: "reservations",
    flux: true,
    garde: (R, c) => actifR(R) && dans(R.date_service, c.du, c.au) && (R.paye_sur_place ? R.commission_prevue !== null : R.net_prevu !== null && R.montant_vente !== null && !venteEtrangere(R, c)),
    montant: (R) => R.paye_sur_place ? nb(R.commission_prevue) : arrondi(nb(R.montant_vente) - nb(R.net_prevu)),
    date: (R) => R.date_service
  },
  marge_inconnue: {
    nets: true,
    source: "reservations",
    flux: true,
    garde: (R, c) => actifR(R) && dans(R.date_service, c.du, c.au) && (R.paye_sur_place ? R.commission_prevue === null : R.net_prevu === null || R.montant_vente === null || venteEtrangere(R, c)),
    montant: (R) => nb(R.montant_vente),
    date: (R) => R.date_service
  }
};
var REVENU = { nets: true, flux: true, parts: [["encaisse", 1, N_("Paiement client")], ["net_paye", -1, N_("Net payé au partenaire")], ["commission_recue", 1, N_("Commission reçue")]] };
var aDroit = (m, faits) => !m.nets || faits.nets;
function ligneDe(id, m, src, c) {
  const base = { mesure: id, src, montant: arrondi(m.montant(src)), devise: src.devise, date: m.date(src) || null };
  if (m.source === "dossiers") {
    const age = id === "a_encaisser" ? joursEntre(src.f_date, c.jour) : id === "devis_attente" ? joursEntre(src.v_date, c.jour) : null;
    return { ...base, genre: "dossier", id: src.id, dossier_id: src.id, ref: src.ref, client: src.client, titre: nomCourt(src), age, tranche: age === null ? null : tranche(age, id === "a_encaisser" ? [30, 60, 90] : [7, 14, 30]) };
  }
  if (m.source === "paiements") return { ...base, genre: "paiement", id: src.id, dossier_id: src.dossier_id, ref: src.ref, client: src.client, titre: src.ref ? nomCourt(src) : "—", moyen: src.moyen || "" };
  return { ...base, genre: "reservation", id: src.id, dossier_id: src.dossier_id, ref: src.ref, client: src.client, titre: src.libelle || "—", partenaire: src.partenaire || "", personnes: personnesDe(src), statut: src.statut, sur_place: !!src.paye_sur_place };
}
function lignes(id, faits, ctx) {
  if (id === "revenu") {
    return REVENU.parts.flatMap(([sous, signe, nature]) => lignes(sous, faits, ctx).map((l) => ({ ...l, mesure: "revenu", montant: arrondi(l.montant * signe), nature })));
  }
  const m = MESURES[id];
  if (!m || !aDroit(m, faits)) return [];
  const out = [];
  const c = { ...ctx, entreprise: faits.devise_defaut || "" };
  for (const src of faits[m.source] || []) {
    const devise2 = deviseLigne(id, src, c.entreprise);
    if (ctx.devise && devise2 !== ctx.devise) continue;
    if (m.garde(src, c)) out.push({ ...ligneDe(id, m, src, c), devise: devise2 });
  }
  return out;
}
function somme3(rows) {
  return { montant: arrondi(rows.reduce((s, l) => s + l.montant, 0)), nombre: rows.length };
}
var valeur = (id, faits, ctx) => somme3(lignes(id, faits, ctx));
function variation(actuel, precedent) {
  const delta = arrondi(actuel - precedent);
  if (precedent === 0) return { delta, pct: null, sens: actuel === 0 ? "stable" : actuel > 0 ? "nouveau" : "baisse" };
  const pct = Math.round(delta / Math.abs(precedent) * 100);
  return { delta, pct, sens: delta === 0 || pct === 0 ? "stable" : delta > 0 ? "hausse" : "baisse" };
}
var SANS = { pays: N_("Non renseigné"), responsable: N_("Sans responsable"), partenaire: N_("Sans partenaire"), famille: N_("autre"), moyen: N_("Non précisé") };
var DEFINITIONS = {
  vendu: [N_("Volume vendu"), N_("Valeur des services vendus sur la période, y compris ceux que le client paie directement au prestataire. Dossiers acceptés ou facturés, hors dossiers annulés. La date retenue est celle de la facture, sinon celle de l'acceptation, sinon celle du devis.")],
  facture: [N_("Facturé"), N_("Total à régler chez nous des factures émises sur la période, hors dossiers annulés. Les services payés sur place n'y sont pas, car le client ne nous les paie pas.")],
  encaisse: [N_("Encaissé chez nous"), N_("Argent passé par nous, c'est-à-dire les paiements des clients datés de la période, remboursements déduits. Les écarts soldés (frais, change) n'y sont pas : ils sont comptés à part.")],
  ecart_solde: [N_("Écarts soldés"), N_("Petits restes soldés sans que l'argent arrive chez nous (frais Wise, change), datés de la période. Le dossier est soldé, mais ces montants ne sont pas de l'encaissé.")],
  a_encaisser: [N_("Factures à encaisser"), N_("Ce que les clients nous doivent encore sur les factures émises, à ce jour. Les devis acceptés pas encore facturés n'y sont pas : Argent, « À encaisser », les compte. Les services payés sur place n'entrent pas dans ce chiffre.")],
  devis_emis: [N_("Devis émis"), N_("Devis datés de la période, quel que soit leur sort.")],
  devis_acceptes: [N_("Devis acceptés"), N_("Parmi les devis émis sur la période, ceux dont le dossier est accepté. Le taux est la part des devis émis.")],
  devis_attente: [N_("Devis en attente"), N_("Devis ni acceptés, ni facturés, ni annulés, à ce jour. C'est le chiffre d'affaires possible.")],
  ouverts: [N_("Dossiers ouverts"), N_("Dossiers dont la date de référence tombe dans la période, annulés compris. Sert au taux d'annulation.")],
  annules: [N_("Dossiers annulés"), N_("Dossiers annulés dont la date de référence tombe dans la période.")],
  departs: [N_("Départs à venir"), N_("Dossiers acceptés ou facturés dont le départ est à venir.")],
  services: [N_("Services"), N_("Réservations auprès des partenaires dont la date de service tombe dans la période, hors annulées. Le montant est le prix de vente.")],
  services_nous: [N_("Services payés chez nous"), N_("Services dont le client nous paie le prix. Nous réglons ensuite le net au partenaire.")],
  services_place: [N_("Services payés sur place"), N_("Services que le client règle directement au prestataire. Le prestataire nous reverse ensuite une commission.")],
  a_venir: [N_("Services à venir"), N_("Réservations non annulées dont la date de service est aujourd'hui ou plus tard.")],
  a_venir_7: [N_("Services des 7 prochains jours"), N_("Réservations non annulées dont la date de service tombe entre aujourd'hui et dans six jours.")],
  sans_date: [N_("Services sans date"), N_("Réservations non annulées dont la date de service n'est pas encore fixée.")],
  commission_prevue: [N_("Commissions prévues"), N_("Commissions attendues sur les services payés sur place dont la date de service tombe dans la période. Montant saisi sur chaque réservation.")],
  commission_recue: [N_("Commissions reçues"), N_("Commissions encaissées, datées par leur jour de réception.")],
  commission_a_recevoir: [N_("Commissions à recevoir"), N_("Commission prévue moins commission reçue, sur les services payés sur place non annulés dont la réception n'est pas encore datée, à ce jour.")],
  commission_ecart: [N_("Écarts de commission"), N_("Commissions réglées dont le montant reçu diffère du montant prévu, sur la période. Un écart positif signifie que le partenaire a versé plus que prévu.")],
  commission_a_renseigner: [N_("Commission non saisie"), N_("Services payés sur place, pas encore réglés, dont la commission prévue n'est pas notée sur la réservation.")],
  net_paye: [N_("Nets payés aux partenaires"), N_("Nets réglés aux partenaires, datés par leur jour de paiement.")],
  net_a_payer: [N_("Nets à payer"), N_("Net prévu moins net payé sur les services payés chez nous, à ce jour.")],
  marge: [N_("Marge prévue"), N_("Services de la période, avec le prix de vente moins le net quand le client paie chez nous et la commission prévue quand il paie sur place. Les services sans net ni commission saisis sont comptés à part.")],
  marge_inconnue: [N_("Marge inconnue"), N_("Services de la période dont le net ou la commission n'est pas saisi. Leur marge n'est pas devinée.")],
  revenu: [N_("Revenu"), N_("Encaissé chez nous, moins les nets payés aux partenaires, plus les commissions reçues. Chaque élément porte la date du jour où l'argent a bougé.")]
};

// src/gestion/js/modules.mjs
var FONCTIONNEMENTS = ["sur_mesure", "excursions", "taxi"];
var fonctionnementDe = (r) => r && FONCTIONNEMENTS.includes(r.fonctionnement) ? r.fonctionnement : "sur_mesure";
var MODULES = [
  { id: "catalogue", nom: N_("Catalogue de formules"), aide: N_("Les formules et leurs prix, à ajouter aux devis."), ecrans: ["catalogue"], pour: ["sur_mesure"] },
  { id: "partenaires", nom: N_("Partenaires et tarifs"), aide: N_("Les prestataires, leurs prix de vente et leurs nets."), ecrans: ["partenaires", "tarifs"], pour: ["excursions", "taxi"] },
  { id: "trajets", nom: N_("Trajets et règles"), aide: N_("Horaires des bateaux et conditions des partenaires (parc, enfants, annulation)."), ecrans: ["trajets", "regles"], pour: ["excursions"], requiert: "partenaires" },
  { id: "du", nom: N_("Dû aux partenaires"), aide: N_("Ce qui reste à payer à chaque partenaire."), ecrans: [], pour: ["excursions"], requiert: "partenaires" },
  { id: "reservations", nom: N_("Réservations et agenda du jour"), aide: N_("Une réservation par service, avec son voucher, et l'agenda sur l'accueil."), ecrans: ["reservations"], pour: ["excursions", "taxi"] },
  { id: "messages", nom: N_("Messages types"), aide: N_("Les messages à copier pour le client et le partenaire."), ecrans: ["messages"], pour: ["excursions", "taxi"] },
  { id: "commissions", nom: N_("Commissions de la veille"), aide: N_("Sur l'accueil, les courses d'hier dont la commission est à demander."), ecrans: [], pour: ["taxi"], requiert: "reservations" },
  { id: "demandes_site", nom: N_("Demandes du site"), aide: N_("Les demandes envoyées par le formulaire du site."), ecrans: ["demandes"], pour: ["excursions", "taxi"], site: true },
  { id: "bandeau_site", nom: N_("Bandeau du site"), aide: N_("Le message affiché en haut des pages du site."), ecrans: ["bandeau"], pour: ["excursions", "taxi"], site: true },
  { id: "fiduciaire", nom: N_("Factures pour la fiduciaire"), aide: "", ecrans: [], pour: ["excursions", "taxi"], reglable: false },
  // Salaires (01.12.2026, migrations 211 et 212) : éteint tant qu'une entreprise ne l'allume pas dans « Écrans » (parDefaut).
  { id: "salaires", nom: N_("Salaires"), aide: N_("La liste des salariés et leurs fiches de salaire en PDF. Les droits sur les salaires s'appliquent en plus."), ecrans: ["salaires"], pour: FONCTIONNEMENTS, parDefaut: false },
  // Options payantes : réglées par l'éditeur (Administration), allumées ensuite par l'entreprise dans ses propres réglages (Assistant IA,
  // Réglages WhatsApp). « Suivi de l'assistant » (#/assistant) et « Mémoire de l'assistant » (#/memoire, migration 186) ont la clé de
  // route « reglages » : app.mjs les rattache par leur adresse.
  { id: "whatsapp", nom: N_("WhatsApp"), aide: N_("La boîte WhatsApp partagée : messages des clients, réponses, vouchers envoyés."), ecrans: ["whatsapp"], pour: FONCTIONNEMENTS, option: "whatsapp", reglable: false },
  { id: "assistant", nom: N_("Assistant IA"), aide: N_("L'onglet Assistant, l'import de brochures et les réponses WhatsApp préparées."), ecrans: ["agent", "temps-trajets"], adresses: ["#/assistant", "#/memoire"], pour: FONCTIONNEMENTS, option: "assistant", reglable: false },
  // Banque (migrations 200 à 206, 01.12.2026) : relevés, rapprochement proposé par l'IA, registre de dépenses. Option payante.
  { id: "banque", nom: N_("Banque"), aide: N_("Le relevé du mois importé et contrôlé, chaque mouvement rapproché avec l'aide de l'IA, le registre des dépenses."), ecrans: [], pour: FONCTIONNEMENTS, option: "banque", reglable: false },
  { id: "ameliorations", nom: N_("Demandes d'amélioration"), aide: N_("Demander un changement de l'outil depuis l'Assistant."), ecrans: [], pour: FONCTIONNEMENTS, option: "ameliorations", requiert: "assistant", reglable: false }
];
var OPTIONS = MODULES.filter((m) => m.option).map((m) => m.option);
var PAR_ID = new Map(MODULES.map((m) => [m.id, m]));
var moduleDe = (id) => PAR_ID.get(id) || null;
var optionPrise = (option, options) => Array.isArray(options) && options.includes(option);
function moduleDisponible(id, { reglages, publieSite, options } = {}) {
  const m = moduleDe(id);
  if (!m) return false;
  if (!m.pour.includes(fonctionnementDe(reglages))) return false;
  if (m.site && publieSite === false) return false;
  if (m.option && !optionPrise(m.option, options)) return false;
  if (m.requiert && !moduleAllume(m.requiert, { reglages, publieSite, options })) return false;
  return true;
}
function moduleAllume(id, contexte = {}) {
  if (!moduleDisponible(id, contexte)) return false;
  return choixModule(id, contexte.reglages);
}
function choixModule(id, reglages) {
  const v = (reglages && reglages.modules || {})[id];
  return (moduleDe(id) || {}).parDefaut === false ? v === true : v !== false;
}

// src/gestion/js/fiduciaire-textes.mjs
var MANQUE = {
  commission_non_recue: N_("La commission n'est pas encore reçue"),
  date_reception: N_("La date de réception de la commission manque"),
  prix_vente: N_("Le prix de vente du service manque"),
  prix_vente_devise: N_("Dossier en autre devise : notez le prix converti"),
  client_non_solde: N_("Le client n'a pas encore tout payé"),
  prestataire_non_paye: N_("Le prestataire n'est pas encore payé (net payé et date)"),
  prestataire_partiel: N_("Le prestataire n'est noté payé qu'en partie"),
  sortie_banque_attend: N_("Une sortie en banque attend votre réponse sur ce service : aucune facture avant"),
  marge_nulle: N_("La marge est nulle ou négative"),
  service_supprime: N_("Le service a été supprimé alors qu'il était déjà facturé"),
  partenaire_change: N_("Le prestataire du service a changé : l'ancien garde une facture pour ce service")
};
var netAZero = (n) => !!n && n.net_prevu !== null && n.net_prevu !== void 0 && Number(n.net_prevu) === 0 && !(Number(n.net_paye) > 0);
var texteManque = (code, reste = null, aZero = false) => code === "prestataire_partiel" && reste ? tr("Le prestataire n'est noté payé qu'en partie, il manque {montant}", { montant: reste }) : code === "prestataire_non_paye" && aZero ? tr("Le net prévu est à 0 : saisissez le net réel dans la fiche du service") : tr(MANQUE[code] || code);

// src/gestion/js/agent-banque-lecture.mjs
var NOMS_OUTILS_BANQUE = ["banque_mouvements", "banque_mouvement", "banque_fiches_possibles", "banque_nets_sortis", "banque_preparer_classement"];
var NOMS_OUTILS_COMPTA = ["compta_dus", "compta_mois", "compta_a_boucler", "compta_fiduciaire", "compta_detail"];
var NOMS_OUTILS_ECRITURE = ["compta_noter", "compta_repondre"];
var NOMS_OUTILS_ARGENT = [...NOMS_OUTILS_BANQUE, ...NOMS_OUTILS_COMPTA, ...NOMS_OUTILS_ECRITURE];
var TEXTE_MAX = 160;
var FICHES = ["dossiers.lire", "clients.lire", "partenaires.lire", "partenaires.nets", "finances.voir"];
var BANQUE = [...FICHES, "banque.voir", "salaires.voir"];
var FIDUCIAIRE = ["fiduciaire.preparer", "fiduciaire.gerer"];
var DROITS_PAR_OUTIL = Object.freeze({
  compta_dus: BANQUE,
  compta_mois: [...BANQUE, ...FIDUCIAIRE, "analytics.voir"],
  compta_a_boucler: [...BANQUE, ...FIDUCIAIRE],
  compta_fiduciaire: [...FICHES, ...FIDUCIAIRE],
  compta_detail: [...FICHES, ...FIDUCIAIRE, "journal.voir"],
  compta_noter: BANQUE,
  compta_repondre: [...BANQUE, ...FIDUCIAIRE],
  banque_mouvements: BANQUE,
  banque_mouvement: [...BANQUE, ...FIDUCIAIRE],
  banque_fiches_possibles: BANQUE,
  banque_nets_sortis: BANQUE,
  banque_preparer_classement: [...BANQUE, "banque.rapprocher"]
});
var RESULTAT_RETIRE = JSON.stringify({ retire: true, raison: "relire avec l'outil" });
var S = (description) => ({ type: "string", description });
var B = (description) => ({ type: "boolean", description });
var obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
var GESTES = " L'Assistant ne modifie rien dans la Banque : les gestes (valider, refuser, expliquer, ignorer, rouvrir) se font dans l'écran Banque, dont tu dis le compte, la date, le montant et le geste (champ « ecran »). Une ligne se désigne par sa référence « M-… » ; le champ « lien » ouvre l'écran Banque, recopie-le tel quel. Numéros de compte, de carte et d'IBAN masqués : jamais en entier.";
var CHAMPS_RECHERCHE = {
  compte: S('Le compte : mot de son libellé ou de sa banque, ou les derniers chiffres de son numéro (« 5018 »). "" pour tous les comptes que la personne voit.'),
  mois: S('Le mois du relevé, AAAA-MM, ou "" pour le dernier relevé importé de chaque compte.'),
  du: S('AAAA-MM-JJ, premier jour des lignes voulues, ou "".'),
  au: S('AAAA-MM-JJ, dernier jour des lignes voulues, ou "".'),
  montant: S('Montant exact de la ligne, sans signe (« 200 », « 1400.50 »), ou "".'),
  sens: { type: "string", enum: ["", "entree", "sortie"], description: '« entree » pour un virement reçu, « sortie » pour un paiement fait, "" pour les deux.' },
  texte: S('Mots à retrouver dans la description, le nom de la contrepartie ou la note, ou "".')
};
var OUTILS_BANQUE = [
  {
    name: "banque_mouvements",
    description: "Liste les lignes d'un relevé de la Banque (lecture seule) : référence « M-… », compte, date, montant, sens, statut (a_expliquer, propose, rapproche, ignore), contrepartie, ce qui explique déjà la ligne et ce qui reste. Filtres : compte, mois (ou du et au), montant exact, sens, statut, mots. Rend 25 lignes au plus ; « total » dit combien correspondent. Pour comprendre une ligne, appelle ensuite banque_mouvement." + GESTES,
    input_schema: obj({
      ...CHAMPS_RECHERCHE,
      statut: { type: "string", enum: ["", "a_expliquer", "propose", "rapproche", "ignore", "non_rapproche"], description: '« non_rapproche » : à expliquer ou proposé. "" pour tous.' }
    })
  },
  {
    name: "banque_mouvement",
    description: "Explique un mouvement de la Banque (lecture seule) : la ligne, ses parts validées, ses propositions en attente (sorte, montant, origine, confiance, RAISON de l'IA de la Banque), la fiche visée (dossier, client, partenaire, ce qui est déjà rapproché, ce qui reste) et le « blocage_probable » (ce que la base refuserait d'après sa règle : fiche déjà pleine, montant trop grand, autre devise, mauvais sens ; c'est un calcul sur les fiches commission et net, pas un refus enregistré, et il ignore les autres propositions encore en attente sur la même fiche). Donne soit la référence « M-… » rendue par banque_mouvements, soit de quoi retrouver la ligne (montant, date, compte, sens, mots) : s'il y en a plusieurs, tu reçois les candidates. Une ligne de salaire n'a que son montant." + GESTES,
    input_schema: obj({ mouvement: S(`Référence « M-… » d'une ligne, ou "" pour la chercher avec les champs suivants.`), ...CHAMPS_RECHERCHE })
  },
  {
    name: "banque_fiches_possibles",
    description: "Cherche les commissions (virement reçu d'un partenaire), les paiements des clients (dépôt reçu) et les nets (virement payé à un partenaire) qu'un montant pourrait régler, autour d'une date (lecture seule) : dossier, client, partenaire, service, montant attendu, déjà rapproché en banque, reste, fiche « pleine » (reste nul), devise. Donne la référence « M-… » d'une ligne (montant, date et sens en viennent), ou un montant et une date. Rend 8 fiches au plus de chaque sorte, les plus proches d'abord. Les commissions et les nets demandent le droit « partenaires.nets », les paiements « finances.voir »." + GESTES,
    input_schema: obj({
      mouvement: S(`Référence « M-… » d'une ligne de la Banque, ou "".`),
      sorte: { type: "string", enum: ["", "commission", "paiement", "net"], description: `« commission » ou « paiement » d'un client (entrée d'argent) ou « net » (sortie) ; "" pour la déduire du sens de la ligne (une entrée cherche commissions et paiements).` },
      montant: S('Montant cherché (« 200 »), ou "" avec une ligne.'),
      date: S('AAAA-MM-JJ autour de laquelle chercher, ou "".'),
      recherche: S('Mots du partenaire, du dossier (« 2026-0142 »), du client ou du service, ou "".')
    })
  },
  {
    name: "banque_nets_sortis",
    description: "Les nets payés à un partenaire qui figurent sur un relevé de la Banque (rapprochés), comparés à ce que le dossier note payé (lecture seule) : « net_sorti_banque », « net_paye » noté, écart, dernier virement. Par défaut seulement les écarts (virement rapproché mais net pas noté payé, ou noté payé en partie). Sert à « pourquoi ce net est-il noté non payé alors que le virement est sur le relevé ». Rend 20 nets au plus. Sans les droits « banque.voir » et « partenaires.nets » dans l'entreprise, rien." + GESTES,
    input_schema: obj({ tout: B("Vrai pour lister aussi les nets déjà notés payés pour tout leur montant."), recherche: S('Mots du partenaire, du dossier ou du service, ou "".') })
  },
  {
    name: "banque_preparer_classement",
    description: "Prépare le classement d'un mouvement que la personne vient de t'expliquer, ou que tu connais avec certitude : rend le lien qui ouvre l'écran Banque sur cette ligne, la nature et la recherche déjà posées. N'écrit rien : elle vérifie et enregistre elle-même. En cas de doute sur la nature, demande-lui d'abord.",
    input_schema: obj({
      mouvement: S("Référence « M-… » de la ligne."),
      nature: { type: "string", enum: ["paiement", "commission", "rembourse_recu", "apport", "pret_recu", "net", "depense", "fiduciaire", "salaire", "rembourse_client", "retrait", "pret_rembourse", "transfert", "erreur", "autre"], description: "paiement : un client a payé. commission : un partenaire nous verse. rembourse_recu : un partenaire rend de l'argent à reverser au client. net : nous payons un partenaire. fiduciaire : facture du comptable. apport, retrait, pret_recu, pret_rembourse : l'associée." },
      recherche: S(`Nom du partenaire ou du client, ou référence du dossier, pour trouver la fiche ; "" si la nature n'a pas de fiche.`),
      categorie: S('Pour une dépense, la clé de sa catégorie : frais_bancaires, honoraires_fiduciaire, salaires, loyer, carburant_transport, telephone_internet, publicite, fournitures, impots_taxes, divers. "" si aucune ne convient : la personne choisira. "" pour toute autre nature.')
    })
  }
];
var court = (t, n) => {
  const x = String(t || "").replace(/\s+/g, " ").trim();
  return x.length > n ? `${x.slice(0, n - 1)}…` : x;
};
var refMouvement = (id) => `M-${String(id || "").replace(/-/g, "").slice(0, 8).toLowerCase()}`;
var chiffresDe = (x) => String(x).replace(/\D/g, "");
var finMasquee = (x) => {
  const c = chiffresDe(x);
  return `…${c.slice(c.length >= 10 ? -4 : -2)}`;
};
var enChiffresAscii = (t) => t.replace(/\p{Nd}/gu, (c) => {
  if (c >= "0" && c <= "9") return c;
  let cp = c.codePointAt(0);
  let debut = cp;
  while (/\p{Nd}/u.test(String.fromCodePoint(debut - 1))) debut -= 1;
  return String((cp - debut) % 10);
});
var DATE_SEULE = /^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/;
var MONTANT_A_GROUPES = /^\d{1,3}(?:[ ,.]\d{3})+(?:[.,]\d{1,2})?$/;
var masquerNumeros = (texte2) => enChiffresAscii(String(texte2 ?? "").normalize("NFKC").replace(/[\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\uFEFF]/g, "")).replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/gi, finMasquee).replace(/\b\d{4}(?: \d{4}){3}\b/g, finMasquee).replace(/\d+(?:-\d+)*/g, (x) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(x) || /^\d{2}-\d{2}-\d{4}$/.test(x) || /^20\d{2}-\d{4}$/.test(x)) return x;
  const c = chiffresDe(x);
  return (x.includes("-") ? c.length >= 6 : c.length >= 7) ? finMasquee(x) : x;
}).replace(/(?<![\d…])\d+(?:[ ./]\d+)+(?!\d)/g, (x) => chiffresDe(x).length >= 9 && !DATE_SEULE.test(x) && !MONTANT_A_GROUPES.test(x) ? finMasquee(x) : x);
var propre = (t, n = TEXTE_MAX) => court(masquerNumeros(String(t ?? "").replace(/\u0000/g, "")).replace(/[\[\]<>]/g, (c) => ({ "[": "(", "]": ")", "<": "‹", ">": "›" })[c]), n);

// src/gestion/js/comptabilite-calc.mjs
var c23 = (x) => Math.round((Number(x) || 0) * 100);
var rond = (c) => c / 100;
var nombre6 = (x) => x === null || x === void 0 || x === "" ? null : Number(x);
var finDe = (mois) => {
  const [a, m] = mois.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
var moisDe = (iso) => String(iso || "").slice(0, 7);
var jusquA = (mois) => (iso) => !!iso && moisDe(iso) <= mois;
var ETAT = (n, total2) => n ? "a_faire" : total2 ? "fait" : "rien";
var actives = (reservations, ecartees) => (reservations || []).filter((r) => r.statut !== "annule" && !ecartees.has(r.dossier_id));
function manquesDuService(r, n, { voitNets = false, avecPrix = true } = {}) {
  const m = [];
  if (!r.partenaire_id) m.push("prestataire");
  if (avecPrix && nombre6(r.montant_vente) === null) m.push("prix");
  if (voitNets && !r.paye_sur_place && nombre6(n && n.net_prevu) === null && nombre6(n && n.net_paye) === null) m.push("net");
  return m;
}
function etapeServices({ reservations, netDe, ecartees = /* @__PURE__ */ new Set(), mois, voitNets = false }) {
  const duMois = actives(reservations, ecartees).filter((r) => moisDe(r.date_service) === mois);
  const lignes2 = duMois.map((r) => ({ reservation: r, manques: manquesDuService(r, netDe(r), { voitNets }) })).filter((x) => x.manques.length);
  return { cle: "services", etat: ETAT(lignes2.length, duMois.length), n: lignes2.length, total: duMois.length, montants: [], lignes: lignes2 };
}
var clientsQuiDoivent = (resumes) => (resumes || []).filter((r) => (r.statut === "accepte" || r.statut === "acompte") && r.reste > 0);
var departDe = (r) => r.depart || r.dossier.date_depart || null;
function etapeClients({ resumes, mois, devise: devise2 }) {
  const dans2 = jusquA(mois);
  const lignes2 = clientsQuiDoivent(resumes).filter((r) => dans2(departDe(r)));
  const total2 = (resumes || []).filter((r) => r.total > 0 && moisDe(departDe(r)) === mois).length;
  return { cle: "clients", etat: ETAT(lignes2.length, total2), n: lignes2.length, total: total2, montants: lignes2.map((r) => ({ montant: r.reste, devise: r.devise || devise2 })), avant: lignes2.filter((r) => moisDe(departDe(r)) < mois).length, montantsAvant: lignes2.filter((r) => moisDe(departDe(r)) < mois).map((r) => ({ montant: r.reste, devise: r.devise || devise2 })), lignes: lignes2 };
}
function etapeCommissions({ reservations, netDe, ecartees = /* @__PURE__ */ new Set(), mois, devise: devise2, ajd = "" }) {
  const dans2 = jusquA(mois);
  const sur = (reservations || []).filter((r) => r.paye_sur_place && dans2(r.date_service));
  const futur = (r) => !!ajd && !!r.date_service && r.date_service >= ajd;
  const partenaires = aRecevoirParPartenaire(sur.filter((r) => !futur(r)), netDe, { ecartees, ajd });
  const dossiers = partenaires.flatMap((p) => p.dossiers);
  const faits = new Set(dossiers.map((d) => d.cle));
  const aVenir = aRecevoirParPartenaire(sur.filter(futur), netDe, { ecartees, ajd }).flatMap((p) => p.dossiers).filter((d) => !faits.has(d.cle)).length;
  const anciens = dossiers.filter((d) => d.date && moisDe(d.date) < mois);
  const total2 = actives(sur, ecartees).filter((r) => moisDe(r.date_service) === mois).length;
  return { cle: "commissions", etat: !dossiers.length && aVenir ? "attente" : ETAT(dossiers.length, total2), n: dossiers.length, aVenir, total: total2, partenaires: partenaires.length, sansMontant: dossiers.filter((d) => d.sansCommission === d.reservations.length).length, montants: [{ montant: sommeRestes(dossiers), devise: devise2 }], avant: anciens.length, montantsAvant: [{ montant: sommeRestes(anciens), devise: devise2 }], lignes: partenaires };
}
function etapeDu({ reservations, netDe, ecartees = /* @__PURE__ */ new Set(), mois, devise: devise2 }) {
  const groupes2 = duParPartenaire(reservations || [], netDe, ecartees).filter((g) => g.mois !== "sans-date" && g.mois <= mois);
  const dus2 = groupes2.filter((g) => g.reste > 0);
  const anciens = dus2.filter((g) => g.mois < mois);
  const somme5 = (liste) => rond(liste.reduce((s, g) => s + c23(g.reste), 0));
  return { cle: "du", etat: ETAT(dus2.length, groupes2.filter((g) => g.mois === mois).length), n: new Set(dus2.map((g) => g.partenaire_id || "")).size, total: groupes2.filter((g) => g.mois === mois).length, montants: [{ montant: somme5(dus2), devise: devise2 }], avant: anciens.length, montantsAvant: [{ montant: somme5(anciens), devise: devise2 }], lignes: dus2 };
}
var DELAI_VIREMENT = 4;
function etapeIntrouvables({ passages, mois, devise: devise2, verifiable }) {
  const limite = Number(finDe(mois).slice(8)) - DELAI_VIREMENT;
  const manquent = passages.flatMap((x) => [...x.lignes.filter((l) => l.manque > 0), ...x.apart.filter((p) => p.cle === "sans").flatMap((p) => p.lignes.map((l) => ({ ...l, manque: l.montant, sans: true })))].map((l) => ({ ...l, sens: x.sens })));
  const tard = (l) => !!l.date && Number(l.date.slice(8)) > limite;
  const lignes2 = verifiable ? manquent.filter((l) => !tard(l)) : [];
  return { cle: "introuvables", etat: ETAT(lignes2.length, 0), n: lignes2.length, montants: lignes2.map((l) => ({ montant: l.manque, devise: devise2 })), sans: lignes2.filter((l) => l.sans).length, lignes: lignes2, plusTard: verifiable ? manquent.filter(tard).length : 0 };
}
function etapeSansDate({ reservations, netDe, ecartees = /* @__PURE__ */ new Set(), resumes = [], commissions = false, nets = false }) {
  const services = actives(reservations, ecartees).filter((r) => {
    if (r.date_service) return false;
    const n = netDe(r) || {};
    return r.paye_sur_place ? commissions && !n.commission_recue_le && c23(n.commission_prevue) > c23(n.commission_recue) : nets && c23(n.net_prevu) > c23(n.net_paye);
  });
  const dossiers = clientsQuiDoivent(resumes).filter((r) => !departDe(r));
  const lignes2 = [...services.map((r) => ({ reservation: r })), ...dossiers.map((r) => ({ dossier: r.dossier }))];
  return { cle: "sans_date", etat: ETAT(lignes2.length, 0), n: lignes2.length, total: lignes2.length, montants: [], services: services.length, dossiers: dossiers.length, lignes: lignes2 };
}
function aRendreAuClient(r) {
  const d = r && r.dossier || {};
  const trop2 = Number(r.total) + Number(r.sur_place || 0) > 0 ? Number(d.trop_percu) || 0 : 0;
  return Math.round(((Number(d.a_rembourser) || 0) + trop2) * 100) / 100;
}
var sansService = (l) => (l.manque || []).includes("service_supprime");
function causeFacture(l) {
  if (l.a_revoir && !l.type) return (l.manque || [])[0] || "a_revoir";
  if (!l.type && (l.manque || []).includes("prix_vente_devise")) return "prix_vente_devise";
  if (!l.destinataire_nom) return "sans_prestataire";
  if (!l.destinataire_adresse) return "sans_adresse";
  if (l.type === "avoir") return "avoir";
  return null;
}
var facturesAPreparer = ({ preparer, id, mois = null, responsable = true }) => (preparer || []).filter((l) => l.entite_id === id && (!mois || !l.date_service || moisDe(l.date_service) <= mois) && (responsable || l.type === "facture" && !l.a_revoir));
function etapeFactures({ preparer, id, mois, devise: devise2 = "", responsable = true, releves = null }) {
  const lignes2 = facturesAPreparer({ preparer, id, mois, responsable }).map((l) => ({ ...l, cause: causeFacture(l) }));
  const pretes = lignes2.filter((l) => !l.cause);
  const attente = /* @__PURE__ */ new Map();
  for (const r of releves || []) for (const l of r.lignes) if (l.signal === "sans_facture" && l.manque.length) for (const m of l.manque) attente.set(m, (attente.get(m) || 0) + 1);
  const montants = pretes.map((l) => ({ montant: l.montant, devise: l.devise || devise2 }));
  return { cle: "factures", etat: ETAT(lignes2.length, lignes2.length), n: lignes2.length, pretes: pretes.length, bloquees: lignes2.length - pretes.length, montants, avant: lignes2.filter((l) => l.date_service && moisDe(l.date_service) < mois).length, lignes: lignes2, attente: [...attente].map(([code, n]) => ({ code, n })) };
}
function etapeEnvoi({ factures, id, mois, devise: devise2 = "", dateService = () => null }) {
  const siennes = (factures || []).filter((f) => f.entite_id === id && moisDe(dateService(f.reservation_id) || f.date_facture) <= mois);
  const lignes2 = siennes.filter((f) => !f.envoyee_le);
  const duMois = siennes.filter((f) => moisDe(dateService(f.reservation_id) || f.date_facture) === mois).length;
  return { cle: "envoi", etat: ETAT(lignes2.length, duMois), n: lignes2.length, total: duMois, montants: lignes2.map((f) => ({ montant: Number(f.montant), devise: f.devise || devise2 })), lignes: lignes2 };
}
function etapeReleves({ releves }) {
  const siens = (releves || []).filter((r) => r.cle);
  const de = (...codes) => siens.filter((r) => codes.includes(r.etat.code));
  const preparer = de("a_preparer", "perime");
  const envoyer = de("prepare");
  const modifies = de("modifie");
  const n = preparer.length + envoyer.length + modifies.length;
  return { cle: "releves", etat: ETAT(n, siens.length), n, total: siens.length, montants: [], preparer: preparer.length, envoyer: envoyer.length, modifies: modifies.length, lignes: [...modifies, ...envoyer, ...preparer] };
}
function etapeSalaires({ employes, fiches: fiches2, mois }) {
  const fin = finDe(mois);
  const enPoste = (employes || []).filter((e) => e.actif !== false && (!e.date_entree || e.date_entree <= fin));
  const payes = new Set((fiches2 || []).filter((f) => moisDe(f.periode) === mois && f.statut === "emise").map((f) => f.employe_id));
  const lignes2 = enPoste.filter((e) => !payes.has(e.id));
  return { cle: "salaires", etat: ETAT(lignes2.length, enPoste.length), n: lignes2.length, total: enPoste.length, montants: [], lignes: lignes2 };
}
var importPartiel = (imp) => !!imp && (imp.controles || []).some((c) => c.code === "mois_complet" && c.etat !== "ok");
function etapesCompte({ compte, d, mois, ajd }) {
  if (!d) return [{ cle: "import", compte, etat: "illisible", n: 0, montants: [] }];
  const fini = ajd > finDe(mois);
  const imp = d.imp;
  const partiel = importPartiel(imp);
  const pret = !!imp && !partiel;
  const etapes = [];
  etapes.push({ cle: "import", compte, etat: pret ? "fait" : fini ? "a_faire" : "attente", n: pret ? 0 : 1, montants: [], partiel, importe: !!imp });
  if (imp) {
    const s = compteParStatut(d.mouvements);
    const n = s.propose + s.a_expliquer;
    etapes.push({ cle: "expliquer", compte, etat: ETAT(n, d.mouvements.length), n, total: d.mouvements.length, proposes: s.propose, montants: [] });
  }
  return etapes;
}
var resteAFaire = (etapes) => (etapes || []).filter((e) => e.etat === "a_faire" || e.etat === "illisible");
var utiles = (etapes) => (etapes || []).filter((e) => e.etat !== "rien");
var versements = {
  // Une commission reçue en plusieurs fois n'a qu'une date, celle du dernier versement.
  commission: (n) => nombre6(n.commission_recue) ? [{ date: dateCommission(n), montant: Number(n.commission_recue), moyen: n.commission_recue_moyen || null }] : [],
  net: (n) => {
    const v = versementsDe(n);
    return v.length ? v.map((x) => ({ date: x.date || null, montant: Number(x.montant), moyen: x.moyen || null })) : nombre6(n.net_paye) ? [{ date: n.paye_le || null, montant: Number(n.net_paye), moyen: n.paye_moyen || null }] : [];
  }
};
var POSTES = ["pas_encore", "ecarts", "annules", "avant", "apres", "sans_date", "autres_mois"];
var HORS_DIFFERENCE = ["hors", "sans", "ailleurs", "plusieurs"];
function duServiceALaBanque({ sens, mois, services, parts = null, toutes = null, classe = () => "banque" }) {
  const poste = Object.fromEntries(POSTES.map((p) => [p, { cle: p, centimes: 0, lignes: [] }]));
  const ajouter = (p, centimes, x) => {
    if (!centimes) return;
    poste[p].centimes += centimes;
    poste[p].lignes.push({ ...x, montant: rond(Math.abs(centimes)), signe: Math.sign(centimes) });
  };
  let prevu = 0;
  let nbPrevus = 0;
  let recu = 0;
  const notes = /* @__PURE__ */ new Map();
  for (const s of services || []) {
    const n = s.net || {};
    const concerne = sens === "commission" ? !!s.reservation.paye_sur_place : !s.reservation.paye_sur_place;
    const vs = versements[sens](n);
    if (!concerne && !vs.length) continue;
    const annule = s.annule || !concerne;
    const regle = vs.reduce((t, v) => t + c23(v.montant), 0);
    const duMois = moisDe(s.reservation.date_service) === mois;
    const ligne = { reservation: s.reservation, net: s.net };
    if (duMois) {
      const p = annule ? 0 : c23(sens === "commission" ? n.commission_prevue : n.net_prevu);
      if (p) nbPrevus++;
      prevu += p;
      const solde = sens === "commission" ? !!n.commission_recue_le : nombre6(n.net_prevu) === null;
      if (annule) ajouter("annules", regle, ligne);
      else if (!solde && regle < p) ajouter("pas_encore", regle - p, ligne);
      else ajouter("ecarts", regle - p, ligne);
    }
    for (const v of vs) {
      const m = moisDe(v.date);
      if (m === mois) {
        recu += c23(v.montant);
        if (!duMois) ajouter("autres_mois", c23(v.montant), { ...ligne, date: v.date });
        if (s.net) {
          const deja = notes.get(s.net.id) || { centimes: 0, banque: 0, hors: 0, sans: 0 };
          notes.set(s.net.id, { ...deja, ...ligne, centimes: deja.centimes + c23(v.montant), [classe(v.moyen)]: deja[classe(v.moyen)] + c23(v.montant), date: v.date, moyen: v.moyen });
        }
      } else if (duMois) ajouter(!m ? "sans_date" : m < mois ? "avant" : "apres", -c23(v.montant), { ...ligne, date: v.date });
    }
  }
  const sortie = { sens, mois, prevu: rond(prevu), nbPrevus, postes: POSTES.map((p) => ({ ...poste[p], montant: rond(poste[p].centimes) })).filter((p) => p.lignes.length), total: rond(recu), banque: null, ecart: null, lignes: [], apart: [], aRetrouver: null };
  if (!parts) return sortie;
  const parFiche = new Map((services || []).filter((s) => s.net).map((s) => [s.net.id, s]));
  const banque = /* @__PURE__ */ new Map();
  for (const p of parts) if (p.cible === sens && p.cible_id) banque.set(p.cible_id, (banque.get(p.cible_id) || 0) + c23(p.montant));
  const apart = Object.fromEntries(HORS_DIFFERENCE.map((k) => [k, { cle: k, centimes: 0, lignes: [] }]));
  const poser = (k, centimes, x) => {
    if (!centimes) return;
    apart[k].centimes += centimes;
    apart[k].lignes.push({ ...x, montant: rond(Math.abs(centimes)), signe: -Math.sign(centimes) });
  };
  let total2 = 0;
  for (const id of /* @__PURE__ */ new Set([...banque.keys(), ...notes.keys()])) {
    const vu = banque.get(id) || 0;
    const note = notes.get(id) || { centimes: 0, banque: 0, hors: 0, sans: 0 };
    const s = parFiche.get(id) || {};
    const ligne = { reservation: s.reservation || null, net: s.net || null, date: note.date || null, moyen: note.moyen || null };
    const prouve2 = Math.max(vu, toutes && toutes.get(`${sens}:${id}`) || 0);
    total2 += vu;
    if (!prouve2) {
      poser("hors", note.hors, ligne);
      poser("sans", note.sans, ligne);
      if (note.banque) sortie.lignes.push({ ...ligne, type: "pas_vu", note: rond(note.banque), banque: 0, ecart: rond(-note.banque), manque: rond(note.banque) });
      continue;
    }
    const vs = versements[sens](s.net || {});
    const enTout = vs.reduce((t, v) => t + c23(v.montant), 0);
    const parBanque = vs.filter((v) => classe(v.moyen) !== "hors").reduce((t, v) => t + c23(v.montant), 0);
    const hors = prouve2 === parBanque ? note.hors : 0;
    const reste = note.centimes - hors;
    poser("hors", hors, ligne);
    if (prouve2 === enTout || prouve2 === parBanque) poser("ailleurs", reste - vu, ligne);
    else if (sens === "commission" && s.net && s.net.commission_partielle_le) poser("plusieurs", reste - vu, ligne);
    else if (reste !== vu) sortie.lignes.push({ ...ligne, type: reste ? "different" : "pas_note", note: rond(reste), banque: rond(vu), ecart: rond(vu - reste), manque: rond(Math.max(0, Math.min(reste, enTout) - prouve2)) });
  }
  sortie.apart = HORS_DIFFERENCE.map((k) => ({ ...apart[k], montant: rond(-apart[k].centimes) })).filter((p) => p.lignes.length);
  const compare = recu - HORS_DIFFERENCE.reduce((t, k) => t + apart[k].centimes, 0);
  sortie.aRetrouver = rond(compare);
  sortie.banque = rond(total2);
  sortie.ecart = rond(total2 - compare);
  sortie.lignes.sort((a, b) => Math.abs(b.ecart) - Math.abs(a.ecart));
  return sortie;
}
var bougeDepuisLEnvoi = (releves) => (releves || []).filter((r) => r.etat.code === "modifie").map((r) => ({ cle: r.cle, nom: r.nom, envoye_le: r.etat.envoyee.envoye_le, version: r.etat.envoyee.version, changements: r.etat.changements }));

// src/gestion/js/moyens-banque.mjs
var PAR_VIREMENT = ["virement", "@banque"];
var plat = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
var compteWise = (c) => /\bwise\b/i.test(`${c.banque || ""} ${c.libelle || ""}`);
function comptesDuMoyen(moyen, devise2, comptes) {
  const memes = (comptes || []).filter((c) => c.actif !== false && plat(c.devise) === plat(devise2));
  if (!moyen || PAR_VIREMENT.includes(moyen)) return memes.filter((c) => !compteWise(c));
  return ["especes", "autre"].includes(moyen) ? [] : memes.filter((c) => plat(`${c.banque || ""} ${c.libelle || ""}`).split(/[^a-z0-9]+/).includes(plat(moyen)));
}
var classeMoyen = (moyen, devise2, comptes) => !moyen ? "sans" : PAR_VIREMENT.includes(moyen) || comptesDuMoyen(moyen, devise2, comptes).length ? "banque" : "hors";

// src/gestion/js/controles-compta-colonnes.mjs
var MEMES_COLONNES = {
  paiement: ["montant", "date", "moyen", "dossier_id"],
  net: ["net_prevu", "net_paye", "paye_le", "paye_moyen"],
  commission: ["commission_prevue", "commission_recue", "commission_recue_le", "commission_partielle_le", "commission_recue_moyen"]
};

// src/gestion/js/controles-compta-calc.mjs
var N_2 = (x) => x;
var c24 = (x) => Math.round((Number(x) || 0) * 100);
var rond2 = (c) => c / 100;
var JOUR = 864e5;
var jours = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * JOUR).toISOString().slice(0, 10);
var ecartJours = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / JOUR;
var moisDe2 = (iso) => String(iso || "").slice(0, 7);
var finDuMois = (mois) => {
  const [a, m] = mois.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
var plat2 = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
var grouper = (liste, cle) => {
  const m = /* @__PURE__ */ new Map();
  for (const x of liste) m.set(cle(x), [...m.get(cle(x)) || [], x]);
  return m;
};
var DELAI_BANQUE = 4;
var DELAI_COMMISSION = 7;
var HORIZON = 45;
var ATTENTE = 7;
var delaiCommission = (reglages) => {
  const v = Number(((reglages || {}).comptabilite || {}).delai_commission);
  return Number.isInteger(v) && v >= 1 && v <= 90 ? v : DELAI_COMMISSION;
};
var petitEcart = (centimes) => Math.min(Math.round(centimes * 0.02), 5e3);
var finCouverte = (imp) => imp.demande_le && imp.demande_le <= finDuMois(imp.periode) ? jours(imp.demande_le, -1) : finDuMois(imp.periode);
function couvre(compte, du, au) {
  const imports = new Map((compte.imports || []).filter((i) => !i.statut || i.statut === "garde").map((i) => [i.periode, i]));
  for (let m = moisDe2(du); m <= moisDe2(au); m = moisDe2(jours(finDuMois(m), 1))) {
    const i = imports.get(m);
    if (!i || finCouverte(i) < (m === moisDe2(au) ? au : finDuMois(m))) return false;
  }
  return true;
}
var tousCouvrent = (comptes, du, au) => comptes.length > 0 && comptes.every((c) => couvre(c, du, au));
var recueLe = (n) => [n && n.commission_recue_le, n && n.commission_partielle_le].filter(Boolean).sort().pop() || null;
function fiches({ entreprises, paiements }) {
  const liste = [];
  for (const e of entreprises || []) {
    const base = { entite_id: e.id, devise: e.devise };
    for (const r of e.reservations || []) {
      const n = e.netDe(r);
      const annule = r.statut === "annule" || !!(e.ecartees && e.ecartees.has(r.dossier_id));
      const commun = { ...base, reservation: r, net: n, annule, dossier_id: r.dossier_id, partenaire_id: r.partenaire_id || null, libelle: r.libelle || "", date_service: r.date_service || null };
      if (r.paye_sur_place) {
        const recu = c24(n && n.commission_recue);
        const le = recueLe(n);
        if (recu > 0) liste.push({ ...commun, cible: "commission", id: n.id, sens: 1, centimes: recu, attendu: c24(n.commission_prevue), date: le, moyen: n.commission_recue_moyen || "", solde: !!n.commission_recue_le, versements: [{ date: le, centimes: recu }] });
        else if (!annule && !(n && n.commission_recue_le) && c24(n && n.commission_prevue) > 0) liste.push({ ...commun, cible: "commission", id: n.id, sens: 1, centimes: 0, attendu: c24(n.commission_prevue), date: null, moyen: "", versements: [] });
      } else if (c24(n && n.net_paye) > 0) {
        const vs = versementsDe(n);
        const v = (vs.length ? vs : [{ date: n.paye_le, montant: n.net_paye, moyen: n.paye_moyen, lot: n.paye_lot }]).map((x) => ({ date: x.date || null, centimes: c24(x.montant), moyen: x.moyen || "", lot: x.lot || null }));
        const moyens = [...new Set(v.map((x) => x.moyen))];
        liste.push({ ...commun, cible: "net", id: n.id, sens: -1, centimes: c24(n.net_paye), attendu: c24(n.net_prevu), date: v[v.length - 1].date, moyen: moyens.length === 1 ? moyens[0] : "@mixte", lot: v.length === 1 ? v[0].lot : null, versements: v });
      }
    }
  }
  const parId = new Map((entreprises || []).map((e) => [e.id, e]));
  for (const p of paiements || []) {
    const e = parId.get(p.entite_id);
    if (!e || !(c24(p.montant) > 0)) continue;
    const origine = p.origine_montant && p.origine_devise;
    liste.push({ entite_id: e.id, devise: (origine ? p.origine_devise : p.devise) || e.devise, cible: "paiement", id: p.id, paiement: p, client: p.client || "", client_id: p.client_id || null, dossier_id: p.dossier_id, partenaire_id: null, libelle: "", date_service: null, annule: false, sens: 1, centimes: c24(origine ? p.origine_montant : p.montant), attendu: 0, date: p.date || null, moyen: p.moyen || "", converti: !!origine || !!p.devise && plat2(p.devise) !== plat2(origine && p.origine_devise || p.devise), versements: [{ date: p.date || null, centimes: c24(p.montant) }] });
  }
  for (const f of liste) {
    f.cle = cleFiche(f);
    const jour2 = f.centimes ? f.date : f.date_service;
    if (!jour2) continue;
    f.jour = jour2;
    f.du = f.centimes ? jours(jour2, -DELAI_BANQUE) : jour2;
    f.au = jours(jour2, f.centimes ? DELAI_BANQUE : Math.max(delaiCommission((parId.get(f.entite_id) || {}).reglages), DELAI_BANQUE));
  }
  return liste;
}
var cleFiche = (f) => `${f.cible}:${f.id}`;
var empreinte = (f, rattache = 0) => [f.centimes, f.attendu, f.date || "", f.moyen || "", f.solde ? 1 : 0, f.annule ? 1 : 0, f.versements.length, rattache].join("|");
var vuDe = (f) => {
  const x = f.cible === "paiement" ? f.paiement : f.net;
  return Object.fromEntries(MEMES_COLONNES[f.cible].map((k) => [k, x[k] ?? null]));
};
var VAGUES = ["autre", "rembourse_recu", "erreur"];
var mots = (s) => plat2(s).split(/[^a-z0-9]+/).filter((m) => m.length >= 2 && !/^\d+$/.test(m));
var COURANTS = new Set("transfer transfers transfert transferts travel tour tours trip trips company co ltd limited part partnership from to the and by of koh ko lanta krabi phuket phi railay nang ao andaman thailand thai bank demo partner promptpay boat boats speedboat speedboats longtail long tail ferry diving dive divers center centre resort hotel bungalow bungalows house island islands beach bay sea snorkeling snorkelling kayak kayaking taxi taxis van minivan car rental rent service services group shop restaurant bar spa massage cave caves mr mrs ms miss khun nai nang nangsao".split(" "));
var compteDe = (m) => String((m.contrepartie || {}).compte || "").replace(/\D/g, "");
function reconnaissance({ entreprises, contreparties, parts, mouvements, partenaireDeFiche }) {
  const parNom = /* @__PURE__ */ new Map();
  for (const e of entreprises || []) for (const p of e.partenaires || []) parNom.set(mots(p.nom).join(" "), [...parNom.get(mots(p.nom).join(" ")) || [], p.id]);
  parNom.delete("");
  const porteurs = /* @__PURE__ */ new Map();
  for (const nom of parNom.keys()) for (const m of new Set(nom.split(" "))) porteurs.set(m, (porteurs.get(m) || 0) + 1);
  const noms = [...parNom].map(([nom, ids]) => ({ ids, nom, propres: [...new Set(nom.split(" "))].filter((m) => !COURANTS.has(m) && porteurs.get(m) === 1) }));
  const memes = new Map(noms.flatMap((x) => x.ids.map((id) => [id, x.ids])));
  const parMouvement = new Map(mouvements.map((m) => [m.id, m]));
  const comptes = /* @__PURE__ */ new Map();
  for (const p of parts || []) {
    const qui = partenaireDeFiche.get(p.cible_id);
    const c = parMouvement.has(p.mouvement_id) && compteDe(parMouvement.get(p.mouvement_id));
    if (qui && c) comptes.set(c, (comptes.get(c) || /* @__PURE__ */ new Set()).add((memes.get(qui) || [qui])[0]));
  }
  const appris = (m) => {
    const cp = m.contrepartie || {};
    const c = compteDe(m);
    return (contreparties || []).find((k) => c ? k.compte === c && (!k.banque || !cp.banque || k.banque === cp.banque) : !k.compte && k.nom_cle && k.nom_cle === String(cp.nom || "").trim().toUpperCase().slice(0, 120));
  };
  const contient2 = (texte2, mot) => texte2.includes(mot) || mot.length > 3 && texte2.length > 1 && texte2.at(-1).length >= 3 && mot.startsWith(texte2.at(-1));
  return (m) => {
    const k = appris(m);
    if (k && k.genre === "partenaire" && k.partenaire_id) return { partenaires: memes.get(k.partenaire_id) || [k.partenaire_id] };
    if (k && k.genre === "client") return { client_id: k.client_id || "?" };
    if (k && k.genre !== "autre" && k.genre !== "partenaire") return { autre: true };
    const connus = comptes.get(compteDe(m));
    if (connus) return connus.size === 1 ? { partenaires: memes.get([...connus][0]) || [...connus] } : { autre: true };
    const texte2 = mots([(m.contrepartie || {}).nom, m.description].join(" "));
    const trouves = noms.filter((x) => x.propres.length ? x.propres.every((mot) => contient2(texte2, mot)) : mots((m.contrepartie || {}).nom).filter((y) => !["co", "ltd", "limited"].includes(y)).join(" ") === x.nom);
    return trouves.length === 1 ? { partenaires: trouves[0].ids } : trouves.length ? { autre: true } : null;
  };
}
var nomDuClient = (f, m) => {
  const siens = mots(f.client).filter((x) => !COURANTS.has(x));
  const texte2 = mots([(m.contrepartie || {}).nom, m.description].join(" "));
  return siens.length > 0 && (siens.length > 1 || siens[0].length >= 4) && siens.every((x) => texte2.includes(x));
};
function lien(f, m) {
  const a = m.a;
  if (f.cible === "paiement") {
    if (a && a.client_id) return a.client_id === f.client_id ? "sien" : "non";
    return a ? "non" : nomDuClient(f, m) ? "sien" : "inconnu";
  }
  if (!a) return "inconnu";
  return f.partenaire_id && a.partenaires && a.partenaires.includes(f.partenaire_id) ? "sien" : "non";
}
function preparerMouvements(x, partenaireDeFiche) {
  const bruts = (x.comptes || []).flatMap((compte) => (compte.mouvements || []).filter((m) => !m.masque && m.statut !== "ignore" && !m.frais_de).map((m) => ({ ...m, compte })));
  const valides = (x.parts || []).filter((p) => p.statut === "valide");
  const parMvt = grouper(valides, (p) => p.mouvement_id);
  const proposees = grouper((x.parts || []).filter((p) => p.statut === "propose"), (p) => p.mouvement_id);
  const disparues = new Set(x.disparues || []);
  const aQui = reconnaissance({ ...x, parts: valides, mouvements: bruts, partenaireDeFiche });
  return bruts.map((m) => {
    const siennes = [...parMvt.get(m.id) || []].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const explique = siennes.reduce((s, p) => s + c24(p.montant), 0);
    const vagues = siennes.filter((p) => disparues.has(p.id) || VAGUES.includes(p.cible) && !p.cible_id);
    return { ...m, a: aQui(m), valides: siennes, vagues, propose: proposees.has(m.id), centimes: Math.abs(c24(m.montant)), sens: c24(m.montant) < 0 ? -1 : 1, libre: Math.abs(c24(m.montant)) - explique, vague: vagues.reduce((s, p) => s + c24(p.montant), 0) };
  });
}
var peutContenir = (f, m, comptes) => m.sens === f.sens && comptes.includes(m.compte) && !m.propose && !m.valides.some((p) => p.cible === f.cible && p.cible_id === f.id);
function facons(montants, somme5) {
  let sommes = /* @__PURE__ */ new Map([[0, { n: 1, dernier: -1, avant: null }]]);
  for (let i = 0; i < montants.length; i++) {
    const suite = new Map(sommes);
    for (const [s, v2] of sommes) {
      const t = s + montants[i];
      if (t > somme5) continue;
      const deja = suite.get(t);
      suite.set(t, deja ? { ...deja, n: 2 } : { n: v2.n, dernier: i, avant: v2 });
    }
    if (suite.size > 2e4) return { n: 2, choisis: [] };
    sommes = suite;
  }
  const v = somme5 > 0 && sommes.get(somme5);
  const choisis = [];
  if (v && v.n === 1) for (let y = v; y && y.dernier >= 0; y = y.avant) choisis.push(y.dernier);
  return { n: v ? v.n : 0, choisis };
}
function preuves(ouvertes, mouvements) {
  const trouvees = [];
  for (const m of mouvements) {
    if (!m.a && !ouvertes.some((f) => f.cible === "paiement")) continue;
    if (m.libre <= 0 || m.propose) continue;
    for (const cible of m.sens > 0 ? ["commission", "paiement"] : ["net"]) {
      const siennes = ouvertes.filter((f) => f.cible === cible && peutContenir(f, m, f.comptes) && lien(f, m) === "sien");
      const rangs = [
        (f, d) => f.centimes ? ecartJours(f.date, d) <= DELAI_BANQUE : f.date_service <= d && d <= jours(f.date_service, HORIZON),
        (f, d) => f.centimes && f.date_service && f.date_service <= d && d <= jours(f.date_service, HORIZON)
      ];
      for (const rang of rangs) {
        const possibles = siennes.filter((f) => rang(f, m.date));
        const { n, choisis } = facons(possibles.map((f) => f.manque), m.libre);
        if (!n) continue;
        const lot = choisis.map((i) => possibles[i]);
        const pareil = mouvements.some((y) => y !== m && y.sens === m.sens && y.libre === m.libre && lot.some((f) => peutContenir(f, y, f.comptes) && lien(f, y) !== "non" && rang(f, y.date)));
        if (n === 1 && !pareil && new Set(lot.map((f) => f.entite_id)).size === 1) trouvees.push({ m, lot });
        break;
      }
    }
  }
  const prises = /* @__PURE__ */ new Map();
  for (const t of trouvees) for (const f of t.lot) prises.set(f.cle, (prises.get(f.cle) || 0) + 1);
  const mvts = grouper(trouvees, (t) => t.m.id);
  return trouvees.filter((t) => mvts.get(t.m.id).length === 1 && t.lot.every((f) => prises.get(f.cle) === 1));
}
function rattachement(m, parts) {
  let aPrendre = Math.max(0, parts.reduce((s, p) => s + c24(p.montant), 0) - m.libre);
  const vu = m.valides.map((p) => {
    const pris = m.vagues.includes(p) ? Math.min(aPrendre, c24(p.montant)) : 0;
    aPrendre -= pris;
    return { id: p.id, montant: Number(p.montant), prendre: rond2(pris) };
  });
  const montre = (p, montant) => ({ cible: p.cible, cible_id: p.cible_id || null, libelle: p.libelle || "", montant });
  const apres = [...parts.map((p) => montre(p, p.montant)), ...m.valides.map((p, i) => montre(p, rond2(c24(p.montant) - c24(vu[i].prendre)))).filter((p) => p.montant > 0)];
  return { mouvement_id: m.id, compte_id: m.compte.id, compte_entite_id: m.compte.entite_id, periode: moisDe2(m.date), date: m.date, montant: rond2(m.centimes), nom: (m.contrepartie || {}).nom || "", vu, parts, avant: m.valides.map((p) => montre(p, Number(p.montant))), apres, rouvrir: vu.some((v) => v.prendre > 0) };
}
var partDe = (f, centimes = f.manque) => ({ cible: f.cible, cible_id: f.id, montant: rond2(centimes) });
var TYPES = ["doublon", "facture_introuvable", "introuvable", "montant", "mouvement", "pas_note", "attendue", "moyen", "disparue", "facture_orpheline"];
var argent = (centimes, devise2) => ({ montant: rond2(centimes), devise: devise2 });
function controler(x) {
  const { mois, ajd, entreprises = [], comptes = [] } = x;
  const toutes = fiches(x).sort(parService);
  const valides = (x.parts || []).filter((p) => p.statut === "valide");
  const rattaches = /* @__PURE__ */ new Map();
  for (const p of valides) if (p.cible_id) rattaches.set(`${p.cible}:${p.cible_id}`, (rattaches.get(`${p.cible}:${p.cible_id}`) || 0) + c24(p.montant));
  const dejaProposees = new Set((x.parts || []).filter((p) => p.statut === "propose" && p.cible_id).map((p) => `${p.cible}:${p.cible_id}`));
  const partenaireDeFiche = new Map(toutes.filter((f) => f.partenaire_id).map((f) => [f.id, f.partenaire_id]));
  const mouvements = preparerMouvements(x, partenaireDeFiche);
  const facture = /* @__PURE__ */ new Map();
  for (const f of x.factures || []) facture.set(f.reservation_id, { centimes: ((facture.get(f.reservation_id) || {}).centimes || 0) + c24(f.montant), numeros: [...(facture.get(f.reservation_id) || {}).numeros || [], f.numero] });
  const reponses = x.reponses && new Map(x.reponses.map((r) => [`${r.entite_id}|${r.cle}`, r]));
  const repondues = [];
  const repondu = (entite_id, cle, vue, quoi = null) => {
    const r = reponses && reponses.get(`${entite_id}|${cle}`);
    const tient = !!r && r.empreinte === vue && (r.reponse === "normal" || !!r.jusqua && r.jusqua >= ajd);
    if (tient && quoi) repondues.push({ ...quoi, entite_id, cle, reponse: r.reponse, jusqua: r.jusqua || null, motif: r.motif || "", cree_le: r.cree_le || null });
    return tient;
  };
  const cachees = x.cachees && new Set([...x.cachees].map(plat2));
  const cachee = (devise2) => !cachees || cachees.has(plat2(devise2));
  const sansDroits = /* @__PURE__ */ new Set();
  const parEntreprise = new Map(entreprises.map((e) => [e.id, e]));
  const ctx = { ajd, garde: !!reponses, mouvements, comptes, ouvertes: [], faites: /* @__PURE__ */ new Set() };
  const ouvertes = ctx.ouvertes;
  const ici = (f) => moisDe2(f.au) === mois;
  for (const f of toutes) {
    if (!f.jour) continue;
    f.e = parEntreprise.get(f.entite_id);
    f.rattache = rattaches.get(f.cle) || 0;
    f.empreinte = empreinte(f, f.rattache);
    f.comptes = comptesDuMoyen(f.moyen, f.devise, comptes);
    f.manque = (f.centimes || f.attendu) - f.rattache;
    f.facture = f.reservation && facture.get(f.reservation.id) || null;
    if (f.facture && f.facture.centimes <= 0) f.facture = null;
    f.ecrit = f.e.peut("dossiers.ecrire") && (f.cible === "paiement" ? f.e.peut("paiements.ecrire") : f.e.peut("partenaires.nets"));
    if (repondu(f.entite_id, f.cle, f.empreinte, ici(f) ? ligneDe2(f) : null) || dejaProposees.has(f.cle)) continue;
    if (cachee(f.devise) && !(!f.centimes && f.rattache)) {
      if (ici(f) && f.manque > 0 && classeMoyen(f.moyen, f.devise, comptes) !== "hors") sansDroits.add(f.devise);
      continue;
    }
    if (!f.comptes.length) continue;
    f.cherchable = f.manque > 0 && !f.converti;
    ouvertes.push(f);
  }
  const couverte = (f) => tousCouvrent(f.comptes, f.du, f.au);
  const sortie = [];
  const faites = ctx.faites;
  const ajouter = (lot, c) => {
    for (const f of lot) faites.add(f.cle);
    if (c) sortie.push(assembler(lot, c));
  };
  for (const [enTrop, autre] of doublons(ouvertes.filter((f) => f.cible === "paiement"), toutes, mouvements)) {
    if (couverte(enTrop) && ici(enTrop)) ajouter([enTrop], doublon(enTrop, autre, ctx));
    else faites.add(enTrop.cle);
    faites.add(autre.cle);
  }
  const libres = () => ouvertes.filter((f) => !faites.has(f.cle));
  for (const { m, lot } of preuves(libres().filter((f) => f.cherchable), mouvements)) {
    if (!m.compte.rapproche || lot.some((f) => !f.ecrit)) continue;
    const quand = lot.map((f) => moisDe2(f.au)).sort().pop();
    if (quand === mois) ajouter(lot, prouve(lot, m, ctx));
    else for (const f of lot) faites.add(f.cle);
    m.pris = true;
  }
  const restent = libres().filter((f) => ici(f) && couverte(f));
  const sorte = (f) => !f.centimes ? f.rattache ? "pas_note" : "attendue" : f.rattache ? "montant" : !f.moyen ? "moyen" : "introuvable";
  const prets = restent.filter((f) => {
    f.sorte = sorte(f);
    if (f.sorte === "attendue") return ajd > f.au;
    if (f.sorte === "pas_note") return true;
    if (f.sorte === "montant") return !f.converti && f.manque !== 0 && !(f.cible === "net" && f.manque < 0);
    return f.manque > 0 || f.converti;
  });
  for (const lot of grouper(prets, (f) => ["montant", "pas_note"].includes(f.sorte) || f.converti ? f.cle : f.cible === "paiement" ? [f.entite_id, f.dossier_id, f.sorte, f.moyen, f.centimes].join("|") : !f.partenaire_id ? f.cle : [f.entite_id, f.cible, f.sorte, f.partenaire_id, f.moyen, f.facture ? 1 : 0].join("|")).values()) {
    let reste = lot;
    if (lot.length > 1 && lot[0].cible !== "paiement")
      for (const groupe of [...grouper(lot.filter((f) => f.lot), (f) => f.lot).values(), ...grouper(lot.filter((f) => !f.lot && f.centimes), (f) => f.date).values()]) {
        if (groupe.length === reste.length || !groupe.every((f) => reste.includes(f))) continue;
        const p = piste(groupe, ctx);
        if (p) ajouter(groupe, question(groupe, p, ctx)), reste = reste.filter((f) => !groupe.includes(f));
      }
    if (reste.length) ajouter(reste, question(reste, piste(reste, ctx), ctx));
  }
  sortie.push(...partsDisparues(x, { ...ctx, mouvements, mois, repondu, parEntreprise, reprises: new Set(sortie.flatMap((c) => c.solutions.flatMap((s) => (s.mouvements || []).flatMap((m) => m.vu.filter((v) => v.prendre > 0).map((v) => v.id))))) }), ...facturesOrphelines(x, { ...ctx, mois, repondu, parEntreprise }));
  const attendent = ouvertes.filter((f) => !faites.has(f.cle) && f.manque > 0 && moisDe2(f.jour) === mois && moisDe2(f.au) > mois);
  const bloques = /* @__PURE__ */ new Map();
  for (const f of ouvertes) if (ici(f) && f.manque > 0 && !couverte(f)) {
    for (const c of f.comptes) if (!couvre(c, f.du, f.au)) {
      for (const p of /* @__PURE__ */ new Set([moisDe2(f.du), mois])) if (!couvre(c, p === mois ? `${p}-01` : f.du, p === mois ? f.au : finDuMois(p))) bloques.set(`${c.id}|${p}`, { compte_id: c.id, periode: p, ...p < mois && !(c.imports || []).some((i) => i.periode <= p) ? { debut: true } : {} });
    }
  }
  const trouve = (c) => c.solutions[0] && c.solutions[0].principal ? 0 : 1;
  return {
    constats: sortie.sort((a, b) => trouve(a) - trouve(b) || TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || c24(b.montant) - c24(a.montant) || a.id.localeCompare(b.id)),
    plusTard: attendent.map((f) => ({ ...ligneDe2(f), releve: moisDe2(f.au) })).sort((a, b) => a.date.localeCompare(b.date) || a.cle.localeCompare(b.cle)),
    bloques: [...bloques.values(), ...[...sansDroits].map((devise2) => ({ devise: devise2, droits: true }))],
    repondues: repondues.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.cle.localeCompare(b.cle))
  };
}
var ligneDe2 = (f) => ({ entite_id: f.entite_id, cle: f.cle, cible: f.cible, fiche_id: f.id, reservation_id: f.reservation ? f.reservation.id : null, dossier_id: f.dossier_id || null, partenaire_id: f.partenaire_id, libelle: f.libelle, date: f.jour, montant: rond2(f.centimes || f.attendu), devise: f.devise, moyen: f.moyen, attendu: !f.centimes });
var parService = (a, b) => String(a.date_service || a.date).localeCompare(String(b.date_service || b.date)) || a.id.localeCompare(b.id);
function assembler(lot, c) {
  const tri = [...lot].sort(parService);
  const f = tri[0];
  return {
    id: tri.length === 1 ? `${f.entite_id}:${f.cle}` : `${f.entite_id}:${c.type}:${f.cle}+${tri.length}`,
    entite_id: f.entite_id,
    cible: f.cible,
    fiche_id: f.id,
    reservation_id: f.reservation ? f.reservation.id : null,
    dossier_id: f.dossier_id || null,
    partenaire_id: f.partenaire_id,
    date: f.jour,
    empreinte: f.empreinte,
    devise: f.devise,
    fiches: tri.map((y) => ({ cle: y.cle, cible: y.cible, fiche_id: y.id, reservation_id: y.reservation ? y.reservation.id : null, dossier_id: y.dossier_id || null, libelle: y.libelle, date: y.jour, montant: rond2(y.centimes || y.attendu), attendu: rond2(y.attendu), empreinte: y.empreinte, rattache: rond2(y.rattache), moyen: y.moyen, lots: y.versements.map((v) => v.lot ?? null), vu: vuDe(y) })),
    ...c
  };
}
function doublons(paiements, toutes, mouvements) {
  const sortie = [];
  const tri = [...toutes.filter((f) => f.cible === "paiement" && f.jour && !f.converti)].sort((a, b) => a.date.localeCompare(b.date) || String(a.paiement.created_at || "").localeCompare(String(b.paiement.created_at || "")) || a.id.localeCompare(b.id));
  const pris = /* @__PURE__ */ new Set();
  tri.forEach((a, i) => {
    if (pris.has(a.id)) return;
    for (const b of tri.slice(i + 1)) {
      if (pris.has(b.id) || b.dossier_id !== a.dossier_id || b.centimes !== a.centimes || b.devise !== a.devise || b.moyen !== a.moyen || ecartJours(a.date, b.date) > 2) continue;
      const prouves = [a, b].filter((f) => f.rattache > 0);
      const comptes = a.comptes || [];
      const possibles = mouvements.filter((m) => m.sens > 0 && comptes.includes(m.compte) && m.libre >= a.centimes && (m.libre === a.centimes || lien(a, m) === "sien") && m.date >= jours(a.date, -DELAI_BANQUE) && m.date <= jours(b.date, DELAI_BANQUE));
      if (prouves.length + possibles.length !== 1) continue;
      const enTrop = prouves[0] === b ? a : b;
      const autre = enTrop === b ? a : b;
      if (!paiements.includes(enTrop)) continue;
      sortie.push([enTrop, autre]);
      pris.add(a.id).add(b.id);
      return;
    }
  });
  return sortie;
}
var gardees = (f, ctx) => ctx.garde && f.e.peut("dossiers.ecrire");
var normal = (f, ctx) => gardees(f, ctx) ? [{ code: "normal", titre: { texte: N_2("Ne plus demander") }, raison: { texte: N_2("C'est en ordre. Le motif se garde et la question ne revient que si la fiche change, ou si vous la redemandez.") } }] : [];
var attendre = (f, ctx) => gardees(f, ctx) ? [{ code: "attendre", titre: { texte: N_2("Pas encore") }, raison: { texte: N_2("La question revient dans {n} jours."), vars: { n: ATTENTE } }, jours: ATTENTE }] : [];
var voirBanque = (f, m) => ({ code: "banque", titre: { texte: N_2("Chercher dans la Banque") }, raison: { texte: N_2("Ouvre les mouvements, pour choisir vous-même.") }, compte_id: (m ? m.compte : f.comptes[0] || {}).id || null });
function doublon(f, autre, ctx) {
  return {
    type: "doublon",
    montant: rond2(f.centimes),
    autre: { fiche_id: autre.id, date: autre.date, montant: rond2(autre.centimes), vu: vuDe(autre), rattache: rond2(autre.rattache) },
    pourquoi: { texte: N_2("{montant} notés deux fois dans ce dossier, le {date} et le {autre}. La banque ne montre qu'un seul versement de ce montant."), vars: { montant: argent(f.centimes, f.devise), date: autre.date, autre: f.date } },
    solutions: [
      ...gardees(f, ctx) ? [{ code: "normal", titre: { texte: N_2("Ce sont deux paiements") }, raison: { texte: N_2("Les deux restent. La question ne revient que si la fiche change.") }, motif: N_2("Deux paiements distincts") }] : [],
      ...f.e.peut("paiements.ecrire") && !f.rattache ? [{ code: "supprimer_paiement", titre: { texte: N_2("Retirer le second") }, raison: { texte: N_2("Le paiement du {date} sort du dossier. L'autre reste."), vars: { date: f.date } } }] : [],
      voirBanque(f)
    ]
  };
}
var recevoir = (f, centimes, date) => {
  const total2 = f.centimes + centimes;
  return total2 < f.attendu ? { commission_recue: rond2(total2), commission_partielle_le: date, commission_recue_moyen: "virement" } : { commission_recue: rond2(total2), commission_recue_le: date, commission_recue_moyen: "virement", commission_partielle_le: null };
};
var valeursRattachement = (lot, m) => lot.flatMap((f) => {
  if (!f.centimes) return [{ cle: f.cle, valeurs: recevoir(f, (f.rattache || 0) + f.manque, m.date) }];
  if (f.moyen || f.cible === "net") return [];
  return [{ cle: f.cle, valeurs: f.cible === "paiement" ? { moyen: "virement" } : { commission_recue_moyen: "virement" } }];
});
function prouve(lot, m, ctx) {
  const f = lot[0];
  const somme5 = lot.reduce((s, y) => s + y.manque, 0);
  const vars = { montant: argent(somme5, f.devise), n: lot.length, date: m.date, nom: (m.contrepartie || {}).nom || "" };
  const rien = !f.centimes;
  const pourquoi = lot.length > 1 ? rien ? { texte: N_2("{montant} de commission attendus pour {n} services, rien n'est noté. Un virement du {date} fait exactement cette somme."), vars } : { texte: N_2("{montant} notés pour {n} services. Un virement du {date} fait exactement cette somme."), vars } : rien ? { texte: N_2("{montant} de commission attendus, rien n'est noté. Un virement du {date} a exactement ce montant."), vars } : { texte: N_2("{montant} notés. Un virement du {date} a exactement ce montant et attend une explication."), vars };
  return {
    type: "mouvement",
    montant: rond2(somme5),
    pourquoi,
    solutions: [
      { code: "rattacher", principal: true, titre: { texte: N_2("C'est ce virement") }, raison: vars.nom ? { texte: N_2("Même montant, au nom de {nom}."), vars } : { texte: N_2("Même montant, depuis un compte déjà reconnu."), vars }, mouvements: [rattachement(m, lot.map((y) => partDe(y)))], valeurs: valeursRattachement(lot, m) },
      voirBanque(f, m),
      ...normal(f, ctx)
    ]
  };
}
function piste(lot, ctx) {
  const p = chercherPiste(lot, ctx);
  if (p) for (const x of p.mouvements) ctx.mouvements.find((m) => m.id === x.mouvement_id).pris = true;
  return p;
}
function chercherPiste(lot, ctx) {
  const f = lot[0];
  if (lot.some((y) => !y.cherchable || !y.ecrit)) return null;
  const somme5 = lot.reduce((s, y) => s + y.manque, 0);
  const proche = (m) => lot.every((y) => m.date >= y.du && m.date <= y.au);
  const large = (m) => lot.every((y) => y.date_service ? m.date >= (y.date_service < y.du ? y.date_service : y.du) && m.date <= jours(y.date_service > y.jour ? y.date_service : y.jour, HORIZON) : proche(m));
  const possibles = ctx.mouvements.filter((m) => !m.pris && m.compte.rapproche && lot.every((y) => peutContenir(y, m, y.comptes)));
  const siens = possibles.filter((m) => lien(f, m) === "sien" && large(m));
  const unique = (liste) => liste.length === 1 ? liste[0] : null;
  const plusProche = (liste) => [...liste].sort((a, b) => ecartJours(a.date, f.jour) - ecartJours(b.date, f.jour) || a.id.localeCompare(b.id))[0];
  const simple = (m, genre) => m && { genre, m, mouvements: [rattachement(m, lot.map((y) => partDe(y)))], valeurs: valeursRattachement(lot, m) };
  const concurrente = (c) => ctx.ouvertes.some((y) => !lot.includes(y) && !ctx.faites.has(y.cle) && y.sens === f.sens && y.manque === c && y.cherchable && y.du <= lot.at(-1).au && y.au >= f.du);
  if (lot.length > 1 && lot.every((y) => y.manque === f.manque && y.centimes)) {
    const pareils = possibles.filter((m) => lien(f, m) !== "non" && m.libre === f.manque && proche(m)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    if (pareils.length === lot.length && !concurrente(f.manque)) return { genre: "pareils", m: pareils[0], mouvements: pareils.map((m, i) => rattachement(m, [partDe(lot[i])])), valeurs: pareils.flatMap((m, i) => valeursRattachement([lot[i]], m)) };
  }
  const exact = siens.filter((m) => m.libre === somme5);
  if (exact.length) return simple(plusProche(exact), "exact");
  if (lot.length === 1 && f.centimes) {
    const paires = siens.flatMap((a, i) => siens.slice(i + 1).filter((b) => a.libre > 0 && b.libre > 0 && a.libre + b.libre === somme5).map((b) => [a, b]));
    if (paires.length === 1) return { genre: "deux", m: paires[0][0], mouvements: paires[0].map((m) => rattachement(m, [partDe(f, m.libre)])), valeurs: [] };
  }
  const court2 = lot.length === 1 && f.sens > 0 ? unique(siens.filter((m) => m.libre > 0 && m.libre < somme5 && somme5 - m.libre <= petitEcart(somme5))) : null;
  if (court2) return { genre: "frais", m: court2, ecart: somme5 - court2.libre, mouvements: [rattachement(court2, [partDe(f, court2.libre)])], valeurs: f.centimes ? valeursRattachement(lot, court2) : [{ cle: f.cle, valeurs: { commission_recue: rond2(f.attendu), commission_recue_le: court2.date, commission_recue_moyen: "virement", commission_partielle_le: null } }] };
  const dedans = siens.filter((m) => m.libre > somme5 && proche(m));
  if (dedans.length) return simple(plusProche(dedans), "dedans");
  const vague = siens.filter((m) => m.libre < somme5 && m.libre + m.vague >= somme5 && proche(m));
  if (vague.length) return simple(plusProche(vague), "vague");
  const anonymes = possibles.filter((m) => proche(m) && lien(f, m) === "inconnu" && m.libre === somme5);
  return anonymes.length === 1 && !siens.length && !concurrente(somme5) ? simple(anonymes[0], "anonyme") : null;
}
function solutionPiste(p, f) {
  const m = p.m;
  const r = p.mouvements[0];
  const vague = m.vagues[0];
  const somme5 = p.mouvements.reduce((s, y) => s + y.parts.reduce((t, z) => t + c24(z.montant), 0), 0);
  const vars = { n: p.mouvements.length, montant: argent(somme5, f.devise), mouvement: argent(m.centimes, f.devise), date: m.date, nom: r.nom || "", reste: argent(Math.max(0, p.genre === "vague" ? m.libre + m.vague - somme5 : m.libre - somme5), f.devise), explication: vague && vague.libelle || "", ecart: argent(p.ecart || 0, f.devise), autre: p.mouvements[1] ? p.mouvements[1].date : "" };
  const raison = {
    exact: N_2("Même montant le {date}, au nom de {nom}. D'autres virements ou services ont aussi ce montant : vérifiez."),
    pareils: N_2("{n} virements de ce montant à ces dates, un pour chacun."),
    deux: N_2("Deux virements du même partenaire, le {date} et le {autre}, font ensemble ce montant."),
    frais: N_2("Un virement de {mouvement} du même partenaire le {date} : il manque {ecart}, des frais ou un arrondi. L'écart se garde avec ce motif."),
    dedans: N_2("Ce virement du {date} vient du même partenaire. {reste} resteraient à expliquer."),
    vague: N_2("Ce virement du {date} vient du même partenaire. Il est expliqué « {explication} » : {montant} en font peut-être partie, {reste} garderaient cette explication."),
    anonyme: r.nom ? N_2("Le seul virement de ce montant à ces dates, au nom de {nom}. Ce nom n'est pas celui du partenaire.") : N_2("Le seul virement de ce montant à ces dates. Le relevé ne dit pas de qui il vient.")
  }[p.genre];
  const titre = p.genre === "pareils" ? N_2("Ce sont ces {n} virements") : p.genre === "deux" ? N_2("Ce sont ces deux virements") : ["dedans", "vague"].includes(p.genre) ? N_2("Une partie du virement de {mouvement}") : N_2("Peut-être le virement du {date}");
  return { code: "rattacher", genre: p.genre, titre: { texte: titre, vars }, raison: { texte: raison, vars }, mouvements: p.mouvements, valeurs: p.valeurs, ecart: p.ecart ? rond2(p.ecart) : null };
}
function question(lot, p, ctx) {
  const f = lot[0];
  const seule = lot.length === 1;
  const somme5 = lot.reduce((s, y) => s + (y.centimes || y.attendu), 0);
  const numeros = [...new Set(lot.flatMap((y) => y.facture ? y.facture.numeros : []))].join(", ");
  const dates = lot.map((y) => y.jour).sort();
  const vars = { montant: argent(somme5, f.devise), n: lot.length, date: dates[0], au: dates.at(-1), banque: argent(f.rattache, f.devise), manque: argent(Math.abs(f.manque), f.devise), numeros, compte: [(f.comptes[0] || {}).banque, (f.comptes[0] || {}).libelle].filter(Boolean)[0] || "" };
  const ecrit = lot.every((y) => y.ecrit);
  const trouve = p ? [solutionPiste(p, f)] : [];
  const banque = voirBanque(f, p && p.m);
  const virement = PAR_VIREMENT.includes(f.moyen);
  if (f.sorte === "attendue") {
    const relancer = { code: "relancer", titre: { texte: N_2("Écrire au partenaire") }, raison: { texte: N_2("Un message prêt à copier, avec les services et les montants.") }, copie: !gardees(f, ctx) };
    return {
      type: "attendue",
      montant: rond2(somme5),
      pourquoi: seule ? { texte: N_2("{montant} de commission attendus pour le service du {date}. Rien n'est noté."), vars } : { texte: N_2("{montant} de commission attendus pour {n} services, du {date} au {au}. Rien n'est noté."), vars },
      solutions: [...trouve, banque, ...ecrit && seule ? [{ code: "recu_especes", titre: { texte: N_2("Reçu en espèces") }, raison: { texte: N_2("La commission se note reçue, sans passer par la banque.") } }] : [], ...attendre(f, ctx), relancer, ...normal(f, ctx)]
    };
  }
  if (f.sorte === "pas_note") {
    const part = ctx.mouvements.filter((m) => m.valides.some((y) => y.cible === f.cible && y.cible_id === f.id)).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!part || !ecrit) return null;
    return { type: "pas_note", montant: rond2(f.rattache), pourquoi: { texte: N_2("{banque} de commission sont en banque, rattachés à ce service, mais rien n'est noté comme reçu."), vars }, solutions: [{ code: "noter", titre: { texte: N_2("Noter la réception") }, raison: { texte: N_2("{banque}, par virement, le {jour}."), vars: { ...vars, jour: part.date } }, valeurs: [{ cle: f.cle, valeurs: recevoir(f, f.rattache, part.date) }] }, ...normal(f, ctx)] };
  }
  if (f.sorte === "montant") {
    const corriger = f.cible === "commission" && ecrit && !f.facture && Math.abs(f.manque) <= petitEcart(f.centimes) ? [{ code: "corriger_montant", titre: { texte: N_2("Noter {banque}, le montant de la banque"), vars }, raison: { texte: N_2("Le reçu noté passe de {montant} à {banque}. L'écart se garde comme des frais."), vars }, valeurs: [{ cle: f.cle, valeurs: { commission_recue: rond2(f.rattache), commission_ecart_motif: "autre", commission_ecart_note: "Frais ou arrondi de la banque" } }] }] : [];
    return { type: "montant", montant: rond2(Math.abs(f.manque)), pourquoi: { texte: N_2("{montant} notés, {banque} en banque : {manque} d'écart."), vars }, solutions: [...trouve, banque, ...corriger, ...normal(f, ctx)] };
  }
  if (f.sorte === "moyen") {
    const poser = ecrit && f.cible !== "net" ? [{ code: "moyen_especes", titre: { texte: N_2("C'était en espèces") }, raison: { texte: N_2("Le moyen de paiement se note, rien d'autre ne change.") } }] : [];
    if (!trouve.length && !poser.length) return null;
    return { type: "moyen", montant: rond2(somme5), pourquoi: seule ? { texte: N_2("{montant} notés le {date} sans moyen de paiement : impossible de savoir s'il faut les chercher en banque."), vars } : { texte: N_2("{montant} notés en {n} fois sans moyen de paiement : impossible de savoir s'il faut les chercher en banque."), vars }, solutions: [...trouve, ...poser, banque, ...normal(f, ctx)] };
  }
  const autrement = ecrit ? [f.cible === "net" ? { code: "paye_especes", titre: { texte: N_2("Payé en espèces") }, raison: { texte: N_2("Le moyen de paiement se corrige, le montant payé ne change pas.") } } : { code: "autrement", titre: { texte: N_2("Reçu autrement") }, raison: { texte: N_2("En espèces ou sur un autre compte : le moyen se corrige, rien d'autre ne change.") } }].filter((s) => s.code !== "paye_especes" || lot.every((y) => y.versements.length === 1)) : [];
  const annuler = !ecrit || f.cible === "paiement" || !seule ? [] : [
    f.cible === "commission" ? { code: "pas_recu", titre: { texte: N_2("Pas encore reçu") }, raison: f.facture ? { texte: N_2("La réception s'annule et la commission redevient attendue. La facture {numeros} est déjà créée : elle se corrige par un avoir dans Fiduciaire."), vars } : { texte: N_2("La réception s'annule et la commission redevient attendue.") }, jours: ATTENTE, prevue: rond2(f.attendu || f.centimes) } : { code: "pas_paye", titre: { texte: N_2("Pas encore payé") }, raison: { texte: N_2("Le paiement s'annule et le service repasse « à payer ».") } }
  ];
  const pourquoi = f.cible === "paiement" && !seule ? { texte: N_2("{montant} notés reçus par virement en {n} paiements, mais aucun mouvement de la banque n'y est rattaché."), vars } : f.converti ? { texte: N_2("{montant} notés reçus le {date} pour un dossier dans une autre devise. Gestion ne sait pas rattacher un virement à un dossier d'une autre devise : vérifiez-le dans la Banque."), vars } : f.sens < 0 ? seule ? { texte: N_2("{montant} notés payés par virement le {date}, mais aucune sortie de la banque n'y est rattachée."), vars } : { texte: N_2("{montant} notés payés par virement pour {n} services, mais aucune sortie de la banque n'y est rattachée."), vars } : !virement ? { texte: N_2("{montant} notés reçus sur {compte} le {date}, mais aucun mouvement de ce compte n'y est rattaché."), vars } : numeros ? seule ? { texte: N_2("{montant} notés reçus par virement le {date} et déjà facturés ({numeros}), mais aucun mouvement de la banque n'y est rattaché."), vars } : { texte: N_2("{montant} notés reçus par virement pour {n} services et déjà facturés, mais aucun mouvement de la banque n'y est rattaché."), vars } : seule ? { texte: N_2("{montant} notés reçus par virement le {date}, mais aucun mouvement de la banque n'y est rattaché."), vars } : { texte: N_2("{montant} notés reçus par virement pour {n} services, mais aucun mouvement de la banque n'y est rattaché."), vars };
  return { type: f.facture && f.cible === "commission" ? "facture_introuvable" : "introuvable", montant: rond2(somme5), pourquoi, solutions: [...trouve, banque, ...autrement, ...annuler, ...normal(f, ctx)] };
}
function partsDisparues(x, { mouvements, mois, garde, repondu, parEntreprise, reprises }) {
  const disparues = new Set(x.disparues || []);
  const sortie = [];
  for (const m of mouvements) for (const p of m.valides) {
    if (!disparues.has(p.id) || moisDe2(m.date) !== mois) continue;
    const e = parEntreprise.get(p.cible_entite_id || m.compte.entite_id);
    const cle = `part:${p.id}`;
    const vue = `${c24(p.montant)}`;
    if (!e || reprises.has(p.id) || repondu(e.id, cle, vue, { cible: "part", date: m.date, montant: Number(p.montant), devise: m.compte.devise, libelle: "" })) continue;
    const vars = { montant: argent(c24(p.montant), m.compte.devise), date: m.date, nom: (m.contrepartie || {}).nom || "" };
    sortie.push({
      id: `${e.id}:${cle}`,
      type: "disparue",
      entite_id: e.id,
      cible: p.cible,
      fiche_id: p.id,
      reservation_id: null,
      dossier_id: null,
      partenaire_id: null,
      date: m.date,
      empreinte: vue,
      devise: m.compte.devise,
      montant: Number(p.montant),
      fiches: [{ cle, cible: "part", fiche_id: p.id, reservation_id: null, dossier_id: null, libelle: "", date: m.date, montant: Number(p.montant), attendu: 0, empreinte: vue, rattache: 0, moyen: "", lots: [], vu: {} }],
      pourquoi: { texte: N_2("{montant} en banque le {date} sont rattachés à un service ou un paiement supprimé depuis."), vars },
      solutions: [
        { code: "banque", titre: { texte: N_2("Choisir une autre fiche") }, raison: { texte: N_2("Ouvre ce mouvement dans la Banque : rouvrez-le, puis expliquez-le.") }, compte_id: m.compte.id, mouvement_id: m.id },
        ...garde && e.peut("dossiers.ecrire") ? [{ code: "normal", titre: { texte: N_2("Laisser ainsi") }, raison: { texte: N_2("Le motif se garde et la question ne revient plus.") } }] : []
      ]
    });
  }
  return sortie;
}
var cleOrpheline = (l) => `facture:${l.reservation_id}`;
var empreinteOrpheline = (l) => String(c24(l.deja_facture));
function facturesOrphelines(x, { mois, garde, repondu, parEntreprise }) {
  return (x.orphelines || []).flatMap((l) => {
    const e = parEntreprise.get(l.entite_id);
    const siennes = (x.factures || []).filter((f) => f.reservation_id === l.reservation_id);
    const vue = empreinteOrpheline(l);
    const quand = siennes.map((f) => String(f.date_facture || "")).sort().pop() || "";
    if (!e || !c24(l.deja_facture) || moisDe2(quand) > mois || repondu(e.id, cleOrpheline(l), vue, { cible: "facture", date: quand.slice(0, 10), montant: Number(l.deja_facture), devise: l.devise || e.devise, libelle: siennes.map((f) => f.numero).join(", ") })) return [];
    const vars = { montant: argent(c24(l.deja_facture), l.devise || e.devise), numeros: siennes.map((f) => f.numero).join(", ") };
    return [{
      id: `${e.id}:${cleOrpheline(l)}`,
      type: "facture_orpheline",
      entite_id: e.id,
      cible: "facture",
      fiche_id: l.reservation_id,
      reservation_id: null,
      dossier_id: null,
      partenaire_id: null,
      date: quand.slice(0, 10),
      empreinte: vue,
      devise: l.devise || e.devise,
      montant: Number(l.deja_facture),
      fiches: [{ cle: cleOrpheline(l), cible: "facture", fiche_id: l.reservation_id, reservation_id: null, dossier_id: null, libelle: l.libelle || "", date: quand.slice(0, 10), montant: Number(l.deja_facture), attendu: 0, empreinte: vue, rattache: 0, moyen: "", lots: [], vu: {} }],
      pourquoi: { texte: N_2("La facture {numeros} de {montant} a été créée pour un dossier supprimé depuis."), vars },
      solutions: [
        ...garde && e.peut("dossiers.ecrire") ? [{ code: "normal", titre: { texte: N_2("Rien à faire") }, raison: { texte: N_2("La facture reste telle quelle et la question ne revient plus.") }, motif: N_2("Rien à faire") }] : [],
        { code: "avoir", titre: { texte: N_2("Voir dans Fiduciaire") }, raison: { texte: N_2("Pour l'annuler par un avoir, si elle n'aurait pas dû exister.") } }
      ]
    }];
  });
}
function valeursSolution(solution, constat, saisie = {}) {
  const pour = (valeurs) => constat.fiches.map((f) => ({ cle: f.cle, valeurs }));
  switch (solution.code) {
    case "rattacher":
    case "noter":
    case "corriger_montant":
      return solution.valeurs || [];
    case "autrement":
      return pour(constat.cible === "paiement" ? { moyen: saisie.moyen } : { commission_recue_moyen: saisie.moyen });
    case "moyen_especes":
      return pour(constat.cible === "paiement" ? { moyen: "especes" } : { commission_recue_moyen: "especes" });
    case "paye_especes":
      return pour({ paye_moyen: "especes" });
    case "recu_especes": {
      const attendu = c24(constat.fiches[0].attendu);
      const partiel = c24(saisie.montant) < attendu && saisie.suite !== "solder";
      if (c24(saisie.montant) !== attendu && !partiel && !saisie.motif_ecart) return null;
      return pour(partiel ? { commission_recue: saisie.montant, commission_partielle_le: saisie.date, commission_recue_moyen: "especes" } : { commission_recue: saisie.montant, commission_recue_le: saisie.date, commission_recue_moyen: "especes", commission_partielle_le: null, ...c24(saisie.montant) === attendu ? {} : { commission_ecart_motif: saisie.motif_ecart, commission_ecart_note: null } });
    }
    case "pas_recu":
      return pour({ commission_prevue: solution.prevue, commission_recue: null, commission_recue_le: null, commission_partielle_le: null, commission_recue_moyen: null, commission_ecart_motif: null, commission_ecart_note: null });
    default:
      return [];
  }
}

// src/gestion/js/comptabilite-lectures.mjs
function regleeSelon(questions) {
  const reponses = new Map((questions && questions.reponses || []).map((r) => [`${r.entite_id}|${r.cle}`, r]));
  const demandees = new Set((questions && questions.constats || []).filter((c) => c.type === "facture_orpheline").map((c) => `${c.entite_id}|${c.fiches[0].cle}`));
  return (l) => sansService(l) && (demandees.has(`${l.entite_id}|${cleOrpheline(l)}`) || (reponses.get(`${l.entite_id}|${cleOrpheline(l)}`) || {}).empreinte === empreinteOrpheline(l));
}
function etapesEntreprise({ a, cx, d, mois, ajd, questions = null, reglee = () => false, contexte, bilan = { plusTard: 0, nonVerifiable: null } }) {
  const illisible = (cle, erreur) => ({ cle, etat: "illisible", n: 0, montants: [], erreur });
  const db = cx.db;
  const devise2 = cx.devise();
  const ecartees = cx.dossiersAnnules();
  const base = { reservations: db.reservations, netDe: cx.netDe, ecartees, mois, devise: devise2, ajd };
  const a_ = (o) => a.onglets.includes(o);
  const etapes = [];
  for (const c of (d.comptes.valeur || []).filter((x) => x.compte.entite_id === a.id)) etapes.push(...etapesCompte({ compte: c.compte, d: c.valeur, mois, ajd }));
  if (cx.moduleActif("reservations")) etapes.push(etapeServices({ ...base, voitNets: cx.voitNets() }));
  if (a_("encaisser") && cx.peut("finances.voir") && !cx.modeTaxi()) etapes.push(etapeClients({ resumes: cx.resumes(), mois, devise: devise2 }));
  if (a_("encaisser") && cx.voitNets() && cx.modeExcursions()) etapes.push(etapeCommissions(base));
  if (a_("du")) {
    const s = d.sortis.get(a.id) || {};
    const carte2 = sortisParNet(s.valeur || []);
    etapes.push(s.erreur ? illisible("du", s.erreur) : etapeDu({ ...base, netDe: (r) => netAvecBanque(cx.netDe(r), carte2) }));
  }
  const g = passagesDe(d, [a.id], contexte).find((x) => x.devise === devise2);
  if (g) {
    const verifiable = g.banque === "lue" && !g.manquants.length && !g.aExpliquer.entrees && !g.aExpliquer.sorties;
    const manque = questions && !questions.erreur ? { n: 0 } : etapeIntrouvables({ passages: [g.commission, g.net], mois, devise: devise2, verifiable });
    if (manque.n) etapes.push(manque);
    if (manque.plusTard) bilan.plusTard += manque.plusTard;
    if (!verifiable && !["sans", "sans_compte"].includes(g.banque)) bilan.nonVerifiable ||= g.banque;
  }
  const sansDate = etapeSansDate({ ...base, resumes: cx.peut("finances.voir") && !cx.modeTaxi() ? cx.resumes() : [], commissions: cx.voitNets() && cx.modeExcursions(), nets: a_("du") });
  if (sansDate.n) etapes.push(sansDate);
  const rel = d.releves.get(a.id);
  if (a_("fiduciaire")) {
    const responsable = cx.peut("fiduciaire.gerer");
    etapes.push(d.preparer.erreur ? illisible("factures", d.preparer.erreur) : etapeFactures({ preparer: (d.preparer.valeur || []).filter((l) => !reglee(l)), id: a.id, mois, devise: devise2, responsable, releves: rel && rel.valeur }));
    const dates = new Map(db.reservations.map((r) => [r.id, r.date_service]));
    if (d.factures.erreur) etapes.push(illisible("envoi", d.factures.erreur));
    else if (d.factures.valeur) etapes.push(etapeEnvoi({ factures: d.factures.valeur, id: a.id, mois, devise: devise2, dateService: (id) => dates.get(id) || null }));
  }
  if (rel) etapes.push(rel.erreur || !rel.valeur ? illisible("releves", rel.erreur) : etapeReleves({ releves: rel.valeur }));
  const sal = d.salaires.get(a.id);
  if (sal) etapes.push(sal.erreur || !sal.valeur ? illisible("salaires", sal.erreur) : etapeSalaires({ ...sal.valeur, mois }));
  return { id: a.id, nom: cx.nom(), devise: devise2, onglets: a.onglets, etapes, reste: resteAFaire(etapes).length, bouge: rel && rel.valeur ? bougeDepuisLEnvoi(rel.valeur) : [] };
}
function passagesDe(d, ids, contexte) {
  const parDevise = /* @__PURE__ */ new Map();
  for (const a of d.acces.filter((x) => ids.includes(x.id))) {
    const cx = contexte(a.id);
    if (!cx.voitNets() || !cx.modeExcursions()) continue;
    const ecartees = cx.dossiersAnnules();
    const services = cx.db.reservations.map((r) => ({ reservation: r, net: cx.netDe(r), annule: r.statut === "annule" || ecartees.has(r.dossier_id) }));
    const g = parDevise.get(cx.devise()) || { devise: cx.devise(), ids: [], services: [] };
    g.ids.push(a.id);
    g.services.push(...services);
    parDevise.set(g.devise, g);
  }
  return [...parDevise.values()].map((g) => {
    const tous = (d.comptes.valeur || []).filter((c) => String(c.compte.devise || "").toUpperCase() === String(g.devise).toUpperCase());
    const comptes = tous.filter((c) => c.valeur && c.valeur.imp);
    const manquants = tous.map((c) => ({ compte: c.compte, pourquoi: c.erreur || !c.valeur ? "illisible" : !c.valeur.imp ? "absent" : importPartiel(c.valeur.imp) ? "partiel" : null })).filter((x) => x.pourquoi);
    const fiches2 = new Set(g.services.map((s) => s.net && s.net.id));
    const parts = comptes.length ? comptes.flatMap((c) => c.valeur.rapprochements.filter((r) => r.statut === "valide" && (fiches2.has(r.cible_id) || r.cible_id && g.ids.includes(r.cible_entite_id)))) : null;
    const lisible = !d.parts.erreur && d.cachees && !d.cachees.has(String(g.devise).toUpperCase());
    const toutes = /* @__PURE__ */ new Map();
    for (const p of d.parts.valeur || []) toutes.set(`${p.cible}:${p.cible_id}`, (toutes.get(`${p.cible}:${p.cible_id}`) || 0) + Math.round(Number(p.montant) * 100));
    const classe = (moyen) => classeMoyen(moyen, g.devise, tous.map((c) => c.compte));
    const restants = comptes.flatMap((c) => c.valeur.mouvements.filter((m) => m.statut === "propose" || m.statut === "a_expliquer"));
    return {
      devise: g.devise,
      ids: g.ids,
      comptes: comptes.map((c) => c.compte),
      // « sans » : pas de Banque pour cette personne, il n'y a rien à comparer ni à réclamer.
      // « droits » : un compte de cette devise peut exister sous une entreprise que la personne ne voit pas. Ni écart ni « introuvable ».
      banque: !d.banque ? "sans" : d.comptes.erreur || d.parts.erreur ? "illisible" : !d.cachees || d.cachees.has(String(g.devise).toUpperCase()) ? "droits" : comptes.length ? "lue" : manquants.some((x) => x.pourquoi === "illisible") ? "illisible" : tous.length ? "absente" : "sans_compte",
      manquants,
      aExpliquer: { entrees: restants.filter((m) => m.montant > 0).length, sorties: restants.filter((m) => m.montant < 0).length },
      commission: duServiceALaBanque({ sens: "commission", mois: d.mois, services: g.services, parts: lisible ? parts : null, toutes, classe }),
      net: duServiceALaBanque({ sens: "net", mois: d.mois, services: g.services, parts: lisible ? parts : null, toutes, classe })
    };
  });
}
var AUCUNE = { constats: [], plusTard: [], bloques: [], repondues: [], garde: false, erreur: null, reponses: null };
async function lireQuestions(d, s, contexte) {
  if (!d.tous.length || typeof s.comptaReponses !== "function") return AUCUNE;
  const tous = d.comptes.valeur || [];
  const org = (tous[0] || { compte: {} }).compte.organisation_id;
  const voisins = [moisVoisin(d.mois, -1), moisVoisin(d.mois, 1), moisVoisin(d.mois, 2)];
  const jour2 = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  try {
    if (d.comptes.erreur || d.parts.erreur) throw new Error(d.comptes.erreur || d.parts.erreur);
    const [comptes, parts, contreparties, disparues, reponses, paiements] = await Promise.all([
      Promise.all(tous.map(async ({ compte, valeur: valeur2 }) => {
        if (!valeur2) return { ...compte, imports: [], mouvements: [], parts: [], rapproche: false, illisible: true };
        const gardes = valeur2.imports.filter((i) => i.statut === "garde");
        const autres = await Promise.all(voisins.filter((m) => gardes.some((i) => i.periode === m)).map((m) => s.banqueMois(compte.id, m, [])));
        const mois = [valeur2, ...autres];
        return { ...compte, imports: gardes, mouvements: mois.flatMap((x) => x.mouvements), parts: mois.flatMap((x) => x.rapprochements.filter((r2) => r2.statut !== "refuse")), rapproche: contexte(compte.entite_id).peut("banque.rapprocher") };
      })),
      org ? s.banquePartsFiches(org) : [],
      org ? s.banqueContreparties(org) : [],
      org ? s.banquePartsDisparues(org) : [],
      s.comptaReponses(d.tous.map((a) => a.id)),
      Promise.all(d.tous.filter((a) => tous.length && contexte(a.id).peut("finances.voir")).map((a) => s.paiementsPeriode({ entiteId: a.id, du: jour2(`${d.mois}-01`, -14), au: jour2(finDe(d.mois), 14) })))
    ]);
    const lues = new Map([...parts, ...comptes.flatMap((c) => c.parts)].map((p) => [p.id, p]));
    const entreprises = d.tous.map((a) => {
      const cx = contexte(a.id);
      return { id: a.id, devise: cx.devise(), reglages: cx.reglages(), reservations: cx.voitNets() ? cx.db.reservations : [], netDe: cx.netDe, ecartees: cx.dossiersAnnules(), partenaires: cx.db.partenaires, peut: cx.peut };
    });
    const complets = paiements.flat().map((p) => {
      const cx = contexte(p.entite_id);
      const dossier = cx.dossierDe(p.dossier_id) || {};
      const client = cx.clientDe(dossier.client_id);
      return { ...p, devise: dossier.devise || "", client: client ? [client.prenom, client.nom].filter(Boolean).join(" ") : "", client_id: dossier.client_id || null };
    });
    const orphelines = (d.preparer.valeur || []).filter(sansService);
    const r = controler({ mois: d.mois, ajd: d.ajd, entreprises, paiements: complets, comptes, parts: [...lues.values()], disparues, contreparties, factures: d.factures.valeur || [], orphelines, reponses, cachees: d.cachees });
    const nom = new Map(comptes.map((c) => [c.id, c]));
    const montrees = (liste) => liste.filter((c) => d.acces.some((a) => a.id === c.entite_id));
    return { constats: montrees(r.constats), plusTard: montrees(r.plusTard), repondues: montrees(r.repondues), bloques: r.bloques.map((b) => ({ ...b, compte: nom.get(b.compte_id) })), garde: reponses !== null, erreur: null, reponses };
  } catch (err) {
    return { ...AUCUNE, erreur: err.message || String(err) };
  }
}

// src/gestion/js/comptabilite-acces.mjs
var ONGLETS = ["banque", "fiduciaire", "releves", "encaisser", "commissions", "du", "salaires"];
function ongletsDe({ permissions = [], reglages = {}, publieSite, options = [], voitTout = false }) {
  const peut = (c) => permissions.includes(c);
  const allume = (m) => moduleAllume(m, { reglages, publieSite, options });
  const fid = allume("fiduciaire") && reglagesFid(reglages).actif;
  const ouvert = {
    banque: peut("banque.voir") && allume("banque"),
    fiduciaire: fid && peut("fiduciaire.preparer"),
    releves: fid && relevesAllumes(reglages) && peutVoirReleves(peut, { voitTout, reglages }),
    encaisser: peut("finances.voir") && !estTaxi(reglages) || peut("partenaires.nets") && fonctionnementDe(reglages) !== "sur_mesure",
    // Toutes les courses de Taxi avec leur commission (07.12.2026) : les commissions sont des nets, donc le droit des nets.
    commissions: peut("partenaires.nets") && estTaxi(reglages),
    du: peut("partenaires.nets") && allume("du"),
    salaires: peut("salaires.voir") && allume("salaires")
  };
  return ONGLETS.filter((o) => ouvert[o]);
}

// src/gestion/js/comptabilite-textes.mjs
var NOMS_ETAPES = {
  import: N_("Relevé bancaire"),
  expliquer: N_("Mouvements expliqués"),
  services: N_("Services complets"),
  sans_date: N_("Montants sans date"),
  introuvables: N_("Retrouvé en banque"),
  clients: N_("Clients"),
  commissions: N_("Commissions"),
  du: N_("Partenaires payés"),
  factures: N_("Factures fiduciaire"),
  envoi: N_("Envoi des factures"),
  releves: N_("Relevés par partenaire"),
  salaires: N_("Salaires")
};
var FAIT = {
  import: N_("Importé"),
  expliquer: N_("Tous expliqués"),
  services: N_("Rien ne manque"),
  clients: N_("Tous à jour"),
  commissions: N_("Toutes reçues"),
  du: N_("Tout est payé"),
  factures: N_("Toutes créées"),
  envoi: N_("Toutes envoyées"),
  releves: N_("Tous envoyés"),
  salaires: N_("Toutes les fiches émises")
};
var RESTE = {
  expliquer: [N_("{n} mouvement à expliquer"), N_("{n} mouvements à expliquer")],
  services: [N_("{n} service à compléter"), N_("{n} services à compléter")],
  sans_date: [N_("{n} montant en attente sans date"), N_("{n} montants en attente sans date")],
  introuvables: [N_("{n} montant noté, introuvable en banque"), N_("{n} montants notés, introuvables en banque")],
  clients: [N_("{n} client à encaisser"), N_("{n} clients à encaisser")],
  commissions: [N_("{n} commission à recevoir"), N_("{n} commissions à recevoir")],
  du: [N_("{n} partenaire à payer"), N_("{n} partenaires à payer")],
  envoi: [N_("{n} facture à envoyer"), N_("{n} factures à envoyer")],
  salaires: [N_("{n} fiche de salaire à émettre"), N_("{n} fiches de salaire à émettre")]
};
var CREER = [N_("{n} facture à créer"), N_("{n} factures à créer")];
var BLOQUEES = [N_("{n} facture bloquée"), N_("{n} factures bloquées")];
var RELEVES = {
  preparer: [N_("{n} relevé à préparer"), N_("{n} relevés à préparer")],
  envoyer: [N_("{n} relevé à envoyer"), N_("{n} relevés à envoyer")],
  modifies: [N_("{n} relevé modifié depuis l'envoi"), N_("{n} relevés modifiés depuis l'envoi")]
};
function texteEtape(e) {
  if (e.etat === "illisible") return tr("Lecture impossible");
  if (e.cle === "import") return e.etat === "fait" ? tr(FAIT.import) : e.partiel ? tr("Importé avant la fin du mois") : e.etat === "attente" ? tr("À importer à la fin du mois") : tr("À importer");
  if (e.cle === "commissions" && e.etat === "attente") return pluriel(e.aVenir, N_("{n} commission à venir"), N_("{n} commissions à venir"));
  if (e.etat !== "a_faire") return tr(FAIT[e.cle]);
  if (e.cle === "factures") return [e.pretes ? pluriel(e.pretes, ...CREER) : "", e.bloquees ? e.pretes ? pluriel(e.bloquees, N_("{n} bloquée"), N_("{n} bloquées")) : pluriel(e.bloquees, ...BLOQUEES) : ""].filter(Boolean).join(", ");
  if (e.cle === "releves") return ["modifies", "envoyer", "preparer"].filter((k) => e[k]).map((k) => pluriel(e[k], ...RELEVES[k])).join(", ");
  return pluriel(e.n, ...RESTE[e.cle]);
}
var MANQUES = {
  prestataire: N_("{n} sans prestataire"),
  prix: N_("{n} sans prix"),
  net: N_("{n} sans prix net")
};
var CAUSES = {
  sans_prestataire: N_("{n} sans prestataire"),
  sans_adresse: N_("{n} sans l'adresse du prestataire"),
  partenaire_change: N_("{n} dont le prestataire a changé"),
  service_supprime: N_("{n} dont le service est supprimé"),
  avoir: N_("{n} à corriger par un avoir"),
  prix_vente_devise: N_("{n} au prix à convertir")
};
var ATTENTES = {
  commission_non_recue: [N_("{n} attend la commission"), N_("{n} attendent la commission")],
  date_reception: N_("{n} sans date de réception"),
  prix_vente: N_("{n} sans prix"),
  client_non_solde: [N_("{n} attend le paiement du client"), N_("{n} attendent le paiement du client")],
  prestataire_non_paye: [N_("{n} attend le paiement du prestataire"), N_("{n} attendent le paiement du prestataire")],
  prestataire_partiel: [N_("{n} avec un prestataire payé en partie"), N_("{n} avec un prestataire payé en partie")],
  marge_nulle: N_("{n} sans marge")
};
var TEXTES_POSTES = {
  commission: {
    prevu: N_("Commissions des services {demois}"),
    pas_encore: N_("Pas encore reçues"),
    ecarts: N_("Reçu différent du prévu"),
    annules: N_("Reçues sur des services annulés"),
    avant: N_("Reçues avant {mois}"),
    apres: N_("Reçues après {mois}"),
    sans_date: N_("Reçues, sans date notée"),
    autres_mois: N_("Reçues en {mois} pour d'autres mois"),
    total: N_("Reçues en {mois}"),
    banque: N_("Retrouvées en banque")
  },
  net: {
    prevu: N_("À payer pour les services {demois}"),
    pas_encore: N_("Pas encore payés"),
    ecarts: N_("Payé différent du prévu"),
    annules: N_("Payés sur des services annulés"),
    avant: N_("Payés avant {mois}"),
    apres: N_("Payés après {mois}"),
    sans_date: N_("Payés, sans date notée"),
    autres_mois: N_("Payés en {mois} pour d'autres mois"),
    total: N_("Payés en {mois}"),
    banque: N_("Retrouvés en banque")
  }
};
var TEXTES_APART = {
  commission: { hors: N_("Reçues hors banque"), sans: N_("Moyen de paiement pas noté"), ailleurs: N_("Passées en banque un autre mois"), plusieurs: N_("Reçues en plusieurs fois, impossible de conclure"), retrouver: N_("À retrouver en banque") },
  net: { hors: N_("Payés hors banque"), sans: N_("Moyen de paiement pas noté"), ailleurs: N_("Passés en banque un autre mois"), plusieurs: N_("Payés en plusieurs fois, impossible de conclure"), retrouver: N_("À retrouver en banque") }
};
var TEXTES_ECARTS = {
  commission: { pas_vu: N_("Noté reçu, pas retrouvé en banque"), pas_note: N_("En banque, pas noté reçu ce mois-ci"), different: N_("Montants différents") },
  net: { pas_vu: N_("Noté payé, pas retrouvé en banque"), pas_note: N_("En banque, pas noté payé ce mois-ci"), different: N_("Montants différents") }
};

// src/gestion/js/agent-argent-questions.mjs
var CODES_QUESTION = ["rattacher", "normal", "attendre"];
var empreinte32 = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36).padStart(7, "0");
};
var refQuestion = (mois, id) => `Q-${String(mois).replace("-", "")}-${empreinte32(String(id))}`;
var empreinteQuestion = (c, s) => empreinte32(JSON.stringify([c.id, c.type, Number(c.montant), c.fiches.map((f) => [f.cle, f.empreinte, Number(f.rattache)]), s.code, (s.mouvements || []).map((m) => [m.mouvement_id, m.vu.map((v) => [v.id, Number(v.montant), Number(v.prendre)]), m.parts.map((p) => [p.cible, p.cible_id, Number(p.montant)])]), valeursSolution(s, c, {}) || []]));
function syntheseQuestion({ c, s, cx, devise: devise2 }) {
  const qui = (f) => {
    const d = f.dossier_id ? cx.dossierDe(f.dossier_id) : null;
    const client = d ? cx.clientDe(d.client_id) : null;
    return { dossier: d && d.ref || "", client: client ? [client.prenom, client.nom].filter(Boolean).join(" ") : "", libelle: String(f.libelle || "").slice(0, 120), date: f.date || "", montant: Number(f.montant) };
  };
  return {
    devise: devise2,
    montant: Number(c.montant),
    cible: c.cible,
    pourquoi: c.pourquoi,
    solution: { titre: s.titre, raison: s.raison || null },
    services: c.fiches.slice(0, 20).map(qui),
    mouvements: (s.mouvements || []).map((m) => ({ date: m.date, montant: m.montant, qui: String(m.nom || "").replace(/\d{5,}/g, "…").slice(0, 80), part: m.parts.reduce((t, p) => Math.round((t + Number(p.montant)) * 100) / 100, 0), reste: Math.round((m.montant - m.apres.filter((p) => p.cible_id || p.libelle).reduce((t, p) => t + Number(p.montant), 0)) * 100) / 100 })),
    noter: (s.valeurs || []).some((v) => v.valeurs && v.valeurs.commission_recue !== void 0),
    jours: s.jours || null
  };
}

// src/gestion/js/dossier-gestes-calc.mjs
var arr2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
function typePaiement({ montant, recu = 0, total: total2 = 0, rembourse = false }) {
  if (rembourse) return "remboursement";
  if (Number(total2) > 0 && arr2(Number(recu) + Number(montant)) >= arr2(total2)) return "solde";
  return "acompte";
}
function paiementEnDouble(paiements, { date, montant }, { jours: jours2 = 3, sauf = null } = {}) {
  const ms = (iso) => Date.UTC(+String(iso).slice(0, 4), +String(iso).slice(5, 7) - 1, +String(iso).slice(8, 10));
  if (!date || !Number(montant)) return null;
  return (paiements || []).find((p) => p.id !== sauf && arr2(p.montant) === arr2(montant) && p.date && Math.abs(ms(p.date) - ms(date)) <= jours2 * 864e5) || null;
}

// src/gestion/js/agent-argent-calc.mjs
var GENRE_ARGENT = "argent";
var nombre7 = (v) => v === null || v === void 0 || v === "" ? null : Number(v);
var somme4 = (l, f) => arrondi(l.reduce((s, x) => s + (Number(f(x)) || 0), 0));
var choisir = (x, cles) => Object.fromEntries(cles.map((k) => [k, (x || {})[k] ?? null]));
var COLONNES2 = MEMES_COLONNES.commission;
var ECRITES = [...COLONNES2, "commission_ecart_motif"];
var { commission_soldee_par_correction: _marque, ...ANNULER } = VALEURS_ANNULATION;
var refus = (erreur, plus = {}) => ({ erreur, ...plus });
var dateValide = (d, ajd) => !/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? "date" : d > ajd ? "date_future" : null;
function parolesRecentes(textes = []) {
  return textes.filter((t) => String(t || "").trim()).slice(-4).filter((t) => String(t).length <= 600 && !/^\s*\[?\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?,? +\d{1,2}[:.]\d{2}[^\n]{0,12}\]? ?(?:- )?[^:\n]{1,40}:/m.test(t)).map((t) => String(t).replace(/^\s*>.*$/gm, " ").replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, " "));
}
var DEVISES = { THB: "thb|bahts?|baths?|bht|฿|บาท", CHF: "chf|sfr|frs?|francs?", EUR: "eur|euros?|€", USD: "usd", GBP: "gbp|livres?|pounds?|£", $: "dollars?|\\$", AUD: "aud", CAD: "cad", SGD: "sgd", MYR: "myr|ringgits?", JPY: "jpy|yens?|¥", CNY: "cny|yuans?", HKD: "hkd", NZD: "nzd", SEK: "sek", NOK: "nok", DKK: "dkk", IDR: "idr", VND: "vnd", INR: "inr" };
var DEVISE = Object.values(DEVISES).join("|");
var codeDevise = (mot) => Object.keys(DEVISES).find((k) => new RegExp(`^(?:${DEVISES[k]})$`, "iu").test(mot)) || null;
var memeDevise2 = (dite, fiche) => !dite || !fiche || dite === fiche || dite === "$" && /^(USD|AUD|CAD|SGD|HKD|NZD)$/.test(fiche);
var COLLEE = [new RegExp(`(\\d)(${DEVISE})(?!\\p{L})`, "giu"), new RegExp(`(?<!\\p{L})(${DEVISE})(?=\\d)`, "giu")];
var APRES = new RegExp(`^(?:[.,]-)?\\s*(${DEVISE})(?!\\p{L})`, "iu");
var AVANT = new RegExp(`(?<!\\p{L})(${DEVISE})\\s*$`, "iu");
var ANNEE_AVANT = /(?:^|[^\p{L}])(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|january|february|march|april|may|june|july|august|september|october|november|december|janv|jan|fev|feb|avr|apr|juil|jul|aug|sept|sep|oct|nov|dec|en|in|of|pour|for|depuis|since|annee|year|ete|hiver|saison|season|fin|debut)\.?\s*$/iu;
var PARLE_D_ARGENT = /(?:^|[^\p{L}])(?:pay\p{L}*|paid|vers\p{L}*|vir\p{L}*|regl\p{L}*|sent|recu\p{L}*|received|encaiss\p{L}*|donn\p{L}*|gave|commissions?|montant|amount|acompte|deposit|solde|balance|c'etait|it was|corrig\p{L}*)(?!\p{L})/iu;
var sansAccents3 = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’‘]/g, "'");
function montantsLus(brut, { sur = false } = {}) {
  const t = COLLEE.reduce((x, r) => x.replace(r, (_, a, b) => typeof b === "string" ? `${a} ${b}` : `${a} `), String(brut || "").replace(/[  ]/g, " ")).replace(/(\d)\.(\d{3})(?![\d.])/g, "$1$2").replace(/(?<![\p{L}\d])(\d+)(?:[.,](\d))? ?k\b/giu, (_, a, b) => String(Number(`${a}.${b || 0}`) * 1e3)).replace(/\+?\d[\d ]{8,}\d/g, " ").replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, " ").replace(/\b\d{1,2}[/.]\d{1,2}(?:[/.](?:\d{4}|\d{2}))\b/g, " ").replace(/\b(le|du|au|the|of|on)\s+\d{1,2}(?:er|st|nd|rd|th)?(?:[/.]\d{1,2})?\b(?!['’ ]\d{3})/gi, " ").replace(/\b\d{1,2}\s*[:h]\s*\d{2}\b/g, " ");
  const out = [];
  let lu = 0;
  for (const m of t.matchAll(/(?<![\p{L}\d\-./])(\d{1,3}(?:[ '’,]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\d\-/]|[.,]\d)(?!\p{L}{4,})/gu)) {
    const n = Number(`${m[1].replace(/\D/g, "")}.${m[2] || 0}`);
    if (!(n > 0)) continue;
    const fin = m.index + m[0].length;
    const avant = t.slice(lu, m.index);
    const devant = AVANT.exec(avant);
    const suit = devant ? null : APRES.exec(t.slice(fin));
    lu = fin + (suit ? suit[0].length : 0);
    const devise2 = devant || suit ? codeDevise((devant || suit)[1]) : null;
    if (!sur && !devise2 && /^20[2-3]\d$/.test(m[1]) && !m[2]) {
      const plat4 = sansAccents3(t);
      const seul = !/[\p{L}\d]/u.test(t.slice(0, m.index) + t.slice(fin));
      if (!seul && (ANNEE_AVANT.test(sansAccents3(t.slice(0, m.index))) || !PARLE_D_ARGENT.test(plat4))) continue;
    }
    out.push({ montant: arrondi(n), devise: devise2 });
  }
  return out;
}
var montantsDits = (textes = []) => new Set(textes.flatMap((t) => montantsLus(t)).map((x) => x.montant));
var devisesDites = (textes = []) => new Map(textes.flatMap((t) => montantsLus(t)).filter((x) => x.devise).map((x) => [x.montant, x.devise]));
function montantPermis(saisi, dits) {
  const s = String(saisi ?? "").trim();
  if (!s) return null;
  const [n] = montantsLus(s, { sur: true });
  return n && dits.has(n.montant) ? n.montant : NaN;
}
var vuCommission = (n) => choisir(n, COLONNES2);
var ficheCommission = (n, valeurs, vu = vuCommission(n)) => ({ cle: `commission:${n.id}`, vu, valeurs });
function defaireCommission(lignes2, banque) {
  if (lignes2.some(({ n }) => n.commission_ecart_note)) return null;
  return {
    ...banque ? { rouvrir: [banque.mouvement_id] } : {},
    compta: { mouvements: [], reponses: [], fiches: lignes2.map(({ n, valeurs }) => ficheCommission(n, { ...choisir(n, ECRITES), commission_ecart_note: null }, { ...vuCommission(n), ...choisir({ ...n, ...valeurs }, COLONNES2) })) }
  };
}
var ligneVide = (r) => ({ id: `@net:${r.id}`, reservation_id: r.id, neuve: true });
function planCommission(c, brut) {
  const lu = c.action === "noter" ? { ...brut, netDe: (r) => brut.netDe(r) || ligneVide(r) } : brut;
  const siens = lu.reservations.filter((r) => c.reservations.includes(r.id));
  if (siens.length !== c.reservations.length || siens.some((r) => !r.paye_sur_place || r.statut === "annule" || lu.ecartees.has(r.dossier_id))) return refus("plus_concerne");
  if (siens.some((r) => !lu.netDe(r))) return refus("a_la_main");
  const avant = somme4(siens, (r) => lu.netDe(r).commission_recue);
  const prevu = somme4(siens, (r) => lu.netDe(r).commission_prevue);
  const sansPrevu = siens.every((r) => nombre7(lu.netDe(r).commission_prevue) === null);
  if (c.action !== "noter") {
    const recues = recuesParPartenaire(siens, lu.netDe, { ecartees: lu.ecartees }).flatMap((p) => p.dossiers);
    if (recues.reduce((s, d) => s + d.reservations.length, 0) !== siens.length) return refus("rien_de_note");
    if (recues.some((d) => d.parCorrection)) return refus("a_la_main");
  }
  const base = (r) => ({ ...ANNULER, ...(c.base || {})[r.id] || {} });
  if (c.action !== "noter" && siens.some((r) => !(c.base || {})[r.id] && lu.netDe(r).commission_partielle_le)) return refus("plusieurs_versements");
  if (c.action === "annuler") {
    const lignes3 = siens.map((r) => ({ r, n: lu.netDe(r), valeurs: base(r) }));
    const reste2 = { recu: somme4(lignes3, (l) => l.valeurs.commission_recue), prevu: somme4(lignes3, (l) => ({ ...l.n, ...l.valeurs }).commission_prevue) };
    return { montant: arrondi(avant - reste2.recu), avant: { recu: avant, prevu }, apres: { ...reste2, reste: Math.max(0, arrondi(reste2.prevu - reste2.recu)) }, geste: { compta: { mouvements: [], reponses: [], fiches: lignes3.map((l) => ficheCommission(l.n, l.valeurs)) } }, defaire: defaireCommission(lignes3, null) };
  }
  const depart = (r) => c.action === "corriger" ? { ...lu.netDe(r), ...base(r) } : lu.netDe(r);
  const recuDepart = somme4(siens, (r) => depart(r).commission_recue);
  const dossiers = aRecevoirParPartenaire(siens, depart, { ecartees: lu.ecartees, ajd: lu.ajd, avecNulles: c.action === "corriger" }).flatMap((p) => p.dossiers);
  if (!dossiers.length || dossiers.reduce((s, d) => s + d.reservations.length, 0) !== siens.length) return refus("deja_note", { recu: avant, le: siens.map((r) => lu.netDe(r).commission_recue_le).filter(Boolean).sort().pop() || null });
  const reste = somme4(dossiers, (d) => d.reste);
  if (dossiers.length > 1 && (dossiers.some((d) => d.sansCommission) || c.montant !== null && arrondi(c.montant) !== reste || c.action === "corriger")) return refus("montant_groupe", { total: reste });
  const errDate = dateValide(c.date, lu.ajd);
  if (errDate) return refus(errDate);
  const montant = c.montant !== null ? arrondi(c.montant) : c.action === "corriger" ? arrondi(avant - recuDepart) : reste;
  if (!(montant > 0)) return refus("montant");
  const nature = dossiers.length === 1 ? natureMontant(dossiers[0], montant) : "egal";
  const suite = nature === "moins" ? c.suite || "plus_tard" : "solder";
  const ecart = nature === "moins" ? suite === "solder" : nature === "plus";
  const ecritures = [];
  for (const d of dossiers) {
    const e = ecrituresEncaissement(d, depart, { montant: dossiers.length === 1 ? montant : d.reste, date: c.date, moyen: c.moyen || null, suite, motif: c.motif, note: "" });
    if (e.erreur && e.erreur !== "motif") return refus(e.erreur);
    ecritures.push(...e.erreur ? [] : e.ecritures);
  }
  const manque = ecart && !c.motif;
  const lignes2 = siens.map((r) => ({ r, n: lu.netDe(r), valeurs: { ...c.action === "corriger" ? base(r) : {}, ...(ecritures.find((e) => e.reservation_id === r.id) || {}).valeurs || {} } }));
  const pareil = (a, b) => String(a ?? "") === String(b ?? "") || nombre7(a) !== null && nombre7(a) === nombre7(b);
  if (c.action === "corriger" && !manque && lignes2.every((l) => Object.entries(l.valeurs).every(([k, v]) => pareil(v, l.n[k])))) return refus("inchange");
  const recuApres = arrondi(recuDepart + montant);
  const libre = nature === "libre";
  const prevuApres = libre ? recuApres : prevu;
  const parts = c.banque ? lignes2.map((l) => ({ cible: "commission", cible_id: l.n.id, montant: arrondi((Number(l.valeurs.commission_recue) || 0) - (Number(depart(l.r).commission_recue) || 0)) })).filter((p) => p.montant > 0) : [];
  return {
    montant,
    nature,
    suite,
    demande: { suite: nature === "moins", motif: ecart },
    manque: manque ? "motif" : null,
    avant: { recu: avant, prevu: sansPrevu ? null : prevu },
    apres: { recu: recuApres, prevu: prevuApres, reste: suite === "plus_tard" ? arrondi(prevuApres - recuApres) : 0, ecart: libre || suite === "plus_tard" ? 0 : arrondi(recuApres - prevu) },
    ...manque ? {} : {
      geste: { actifs: c.reservations, ...lignes2.some((l) => l.n.neuve) ? { nets_creer: lignes2.filter((l) => l.n.neuve).map((l) => ({ id: l.n.id, reservation_id: l.r.id })) } : {}, compta: { mouvements: c.banque ? [{ id: c.banque.mouvement_id, vu: [], parts }] : [], reponses: [], fiches: lignes2.map((l) => ficheCommission(l.n, l.valeurs)) } },
      defaire: defaireCommission(lignes2, c.banque)
    }
  };
}
var vuNet = (l) => ({ prevu: l.prevu, paye: l.paye });
function planNet(c, lu) {
  const siens = lu.reservations.filter((r) => c.reservations.includes(r.id));
  if (siens.length !== c.reservations.length || siens.some((r) => !compteDansDu(r, lu.ecartees))) return refus("plus_concerne");
  const lignes2 = siens.map((r) => ligneAPayer(r, lu.netDe(r)));
  const avant = { paye: somme4(lignes2, (l) => l.paye), prevu: somme4(lignes2, (l) => l.prevu) };
  if (lignes2.some((l) => l.perime)) return refus("perime");
  if (c.action === "noter") {
    if (lignes2.some((l) => l.prevu === null)) return refus("sans_net");
    if (lignes2.some((l) => l.aNoter > 0 || l.question)) {
      if (lignes2.length > 1) return refus("sortie_a_departager");
      const l = lignes2[0];
      if (l.depasse) return refus("trop", { reste: l.reste });
      const sortie = l.question ? l.sortieQuestion : l.sortiBanque;
      const ajoute = !l.question ? l.aNoter : c.sortie === "meme" ? l.ouiNote : c.sortie === "en_plus" ? l.nonNote : null;
      if (ajoute === null || c.sortie === "en_plus" && l.question && !l.nonNote) return refus("sortie_a_departager", { sortie, le: l.question ? l.sortieQuestionLe : l.sortiLe, note: l.paye });
      const meme = l.question && c.sortie === "meme";
      return { montant: sortie, nature: "sortie", sortie: meme ? "meme" : "en_plus", date: (l.question ? l.sortieQuestionLe : l.sortiLe) || lu.ajd, avant, apres: { paye: arrondi(l.paye + ajoute), prevu: avant.prevu, reste: Math.max(0, arrondi(l.prevu - l.paye - ajoute)) }, geste: { trancher: { reservation_id: l.reservation.id, vu: l.paye, meme, rapprochement: l.question ? l.sortieRapprochement : null } }, defaire: null };
    }
    if (lignes2.some((l) => !payable(l))) return refus("deja_note", { paye: avant.paye, le: lignes2.map((l) => l.paye_le).filter(Boolean).sort().pop() || null });
    const reste = somme4(lignes2, (l) => l.reste);
    const montant2 = c.montant === null ? reste : arrondi(c.montant);
    if (lignes2.length > 1 && montant2 !== reste) return refus("montant_groupe", { total: reste });
    const e = erreurPaiement(lignes2, { montant: montant2, date: c.date, note: "" }, lu.ajd);
    if (e) return refus({ futur: "date_future", vide: "montant", nul: "montant" }[e.code] || e.code, { reste });
    const part = (l) => lignes2.length > 1 ? l.reste : montant2;
    const apres = { paye: arrondi(avant.paye + montant2), prevu: avant.prevu, reste: arrondi(reste - montant2) };
    if (c.banque) {
      if (lignes2.some((l) => l.paye > 0)) return refus("a_la_main");
      return { montant: montant2, avant, apres, geste: { net_banque: { mouvement: { id: c.banque.mouvement_id, vu: [], parts: lignes2.map((l) => ({ cible: "net", cible_id: lu.netDe(l.reservation).id, montant: part(l) })) }, nets: lignes2.map((l) => ({ reservation_id: l.reservation.id, vu: l.paye, montant: part(l) })) } }, defaire: { rouvrir: [c.banque.mouvement_id] } };
    }
    return {
      montant: montant2,
      avant,
      apres,
      geste: { nets_payer: { lignes: lignes2.map((l) => ({ reservation_id: l.reservation.id, vu: l.paye, montant: part(l) })), lot: "@carte", date: c.date, moyen: c.moyen || null } },
      defaire: { nets_annuler: lignes2.map((l) => ({ reservation_id: l.reservation.id, vu: arrondi(l.paye + part(l)), lots: ["@carte"] })) }
    };
  }
  if (lignes2.some((l) => !(l.paye > 0))) return refus("rien_de_note");
  const cibles = lignes2.map((l) => {
    const v = l.versements.length ? l.versements : [{ montant: l.paye, date: l.paye_le, moyen: l.moyen, note: l.note, lot: l.lot || null, rapprochement: l.rapproche > 0 }];
    return { l, plusieurs: !c.versement && v.length > 1, v: c.versement ? v.find((x2) => x2.lot === c.versement) : v[0] };
  });
  if (cibles.some((x2) => x2.plusieurs)) return refus("plusieurs_versements");
  if (cibles.some((x2) => !x2.v)) return refus("rien_de_note");
  if (cibles.some((x2) => x2.v.rapprochement)) return refus("prouve_en_banque");
  const verse = somme4(cibles, (x2) => x2.v.montant);
  const annuler = cibles.map((x2) => vuPourAnnuler(x2.l, x2.v.lot || null));
  const noteLibre = cibles.some((x2) => x2.v.note);
  const remettre = (x2, vu) => ({ lignes: [{ reservation_id: x2.l.reservation.id, vu, montant: arrondi(x2.v.montant) }], lot: x2.v.lot || "@ancien", date: x2.v.date, moyen: x2.v.moyen || null });
  const remettable = cibles.length === 1 && !noteLibre && !!cibles[0].v.date;
  if (c.action === "annuler") {
    const paye = arrondi(avant.paye - verse);
    return { montant: verse, date: cibles[0].v.date, moyen: cibles[0].v.moyen || "", avant, apres: { paye, prevu: avant.prevu, reste: Math.max(0, arrondi(avant.prevu - paye)) }, geste: { nets_annuler: annuler }, defaire: remettable ? { nets_payer: remettre(cibles[0], paye) } : null };
  }
  if (cibles.length > 1) return refus("un_a_la_fois");
  const x = cibles[0];
  const montant = c.montant === null ? arrondi(x.v.montant) : arrondi(c.montant);
  const errDate = dateValide(c.date, lu.ajd);
  if (errDate) return refus(errDate);
  if (!(montant > 0)) return refus("montant");
  const sans = arrondi(x.l.paye - x.v.montant);
  if (x.l.prevu === null) return refus("sans_net");
  if (arrondi(sans + montant) > x.l.prevu) return refus("trop", { reste: arrondi(x.l.prevu - sans) });
  if (montant === arrondi(x.v.montant) && c.date === x.v.date && (c.moyen || "") === (x.v.moyen || "")) return refus("inchange");
  return {
    montant,
    avant,
    apres: { paye: arrondi(sans + montant), prevu: avant.prevu, reste: arrondi(x.l.prevu - sans - montant) },
    geste: { nets_annuler: annuler, nets_payer: { lignes: [{ reservation_id: x.l.reservation.id, vu: sans, montant }], lot: "@carte", date: c.date, moyen: c.moyen || null } },
    defaire: remettable ? { nets_annuler: [{ reservation_id: x.l.reservation.id, vu: arrondi(sans + montant), lots: ["@carte"] }], nets_payer: remettre(x, sans) } : null
  };
}
var COLONNES_PAIEMENT = ["date", "montant", "type", "moyen", "origine_montant", "origine_devise"];
var vuPaiement = (p) => choisir(p, MEMES_COLONNES.paiement);
function planPaiement(c, lu) {
  const { dossier: d, resume: r, paiements } = lu;
  if (!d || !r) return refus("plus_concerne");
  const vu = { recu: somme4(paiements, (p2) => p2.montant), nombre: paiements.length, total: arrondi(r.total) };
  const avant = { recu: vu.recu, total: vu.total };
  const apresDe = (recu) => ({ recu, total: vu.total, reste: Math.max(0, arrondi(vu.total - recu)), trop: vu.total > 0 ? Math.max(0, arrondi(recu - vu.total)) : 0 });
  if (c.action === "noter") {
    if (d.annule) return refus("plus_concerne");
    const errDate2 = dateValide(c.date, lu.ajd);
    if (errDate2) return refus(errDate2);
    if (c.montant === null || !(arrondi(c.montant) > 0)) return refus("montant");
    const montant2 = arrondi(c.montant);
    const origine = c.origine && c.origine.montant ? c.origine : null;
    const valeurs2 = { date: c.date, montant: montant2, type: typePaiement({ montant: montant2, recu: vu.recu, total: vu.total }), moyen: c.moyen || "", origine_montant: origine ? origine.montant : null, origine_devise: origine ? origine.devise : "" };
    const accepte = acceptationAuPaiement(d, c.date, false);
    const double2 = paiementEnDouble(paiements, { date: c.date, montant: montant2 });
    const cree = { montant: montant2, date: c.date, moyen: valeurs2.moyen, dossier_id: d.id };
    return {
      montant: montant2,
      type: valeurs2.type,
      double: double2 ? { montant: arrondi(double2.montant), date: double2.date } : null,
      avant,
      apres: apresDe(arrondi(vu.recu + montant2)),
      geste: { paiement: { action: "noter", id: "@carte", dossier_id: d.id, vu, valeurs: valeurs2, accepte }, ...c.banque ? { compta: { mouvements: [{ id: c.banque.mouvement_id, vu: [], parts: [{ cible: "paiement", cible_id: "@carte", montant: montant2 }] }], reponses: [], fiches: [{ cle: "paiement:@carte", vu: cree, rattache: 0 }] } } : {} },
      defaire: { ...c.banque ? { rouvrir: [c.banque.mouvement_id] } : {}, paiement: { action: "retirer", id: "@carte", dossier_id: d.id, vu: cree, accepte } }
    };
  }
  const p = paiements.find((x) => x.id === c.paiement_id);
  if (!p) return refus("rien_de_note");
  if (!(Number(p.montant) > 0) || p.type === "ecart") return refus("a_la_main");
  const sans = arrondi(vu.recu - Number(p.montant));
  if (c.action === "annuler") return { montant: arrondi(p.montant), date: p.date, moyen: p.moyen || "", avant, apres: apresDe(sans), geste: { paiement: { action: "retirer", id: p.id, dossier_id: d.id, vu: vuPaiement(p), ...c.accepte ? { accepte: c.accepte } : {} } }, defaire: p.note ? null : { paiement: { action: "noter", id: p.id, dossier_id: d.id, vu: { recu: sans, nombre: vu.nombre - 1, total: vu.total }, valeurs: choisir(p, COLONNES_PAIEMENT), accepte: c.accepte || null } } };
  const errDate = dateValide(c.date, lu.ajd);
  if (errDate) return refus(errDate);
  const montant = c.montant === null ? arrondi(p.montant) : arrondi(c.montant);
  if (!(montant > 0)) return refus("montant");
  if (p.origine_montant && montant !== arrondi(p.montant)) return refus("a_la_main");
  const valeurs = { date: c.date, montant, moyen: c.moyen || "" };
  if (montant === arrondi(p.montant) && c.date === p.date && valeurs.moyen === (p.moyen || "")) return refus("inchange");
  const double = paiementEnDouble(paiements, { date: c.date, montant }, { sauf: p.id });
  return { montant, type: p.type, double: double ? { montant: arrondi(double.montant), date: double.date } : null, avant, apres: apresDe(arrondi(sans + montant)), geste: { paiement: { action: "corriger", id: p.id, dossier_id: d.id, vu: vuPaiement(p), valeurs } }, defaire: { paiement: { action: "corriger", id: p.id, dossier_id: d.id, vu: { ...vuPaiement(p), ...valeurs }, valeurs: { date: p.date, montant: arrondi(p.montant), moyen: p.moyen || "" } } } };
}
function planArgent(choix, lu) {
  const f = { commission: planCommission, net: planNet, paiement: planPaiement }[choix && choix.sorte];
  return f ? f(choix, lu) : refus("sorte");
}
function ecritureActuelle(choix, lu) {
  if (choix.sorte === "paiement") {
    const p = (lu.paiements || []).find((x) => x.id === choix.paiement_id);
    return p ? { montant: arrondi(p.montant), date: p.date, moyen: p.moyen || "" } : null;
  }
  const r = lu.reservations.find((x) => choix.reservations.includes(x.id));
  const n = r && lu.netDe(r);
  if (!n) return null;
  if (choix.sorte === "commission") return { ...n.commission_recue_le && n.commission_ecart_motif ? { suite: "solder", motif: n.commission_ecart_motif } : {}, montant: Number(n.commission_recue) || 0, date: n.commission_recue_le || n.commission_partielle_le || "", moyen: n.commission_recue_moyen || "" };
  const l = ligneAPayer(r, n);
  const v = l.versements.find((x) => choix.versement && x.lot === choix.versement) || l.versements[l.versements.length - 1];
  return v ? { montant: arrondi(v.montant), date: v.date || "", moyen: v.moyen || "" } : { montant: l.paye, date: l.paye_le || "", moyen: l.moyen || "" };
}
function empreinteArgent(choix, lu) {
  if (choix.sorte === "paiement") {
    const p = (lu.paiements || []).map((x) => [x.id, arrondi(x.montant), x.date, x.moyen || ""]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return JSON.stringify([lu.dossier ? [lu.dossier.id, !!lu.dossier.annule] : null, lu.resume ? [arrondi(lu.resume.total), String(lu.resume.devise || "")] : null, p]);
  }
  return JSON.stringify([...choix.reservations].sort().map((id) => {
    const r = lu.reservations.find((x) => x.id === id);
    const n = r && lu.netDe(r);
    if (!r) return [id, null];
    const fiche = !n ? null : choix.sorte === "commission" ? COLONNES2.map((k) => k.endsWith("prevue") || k.endsWith("recue") ? nombre7(n[k]) : n[k] || null) : [...Object.values(vuNet(ligneAPayer(r, n))), n.paye_le || null, n.paye_moyen || null, Number(n.sorti_banque) || 0];
    return [id, r.dossier_id, r.partenaire_id || null, r.statut === "annule", !!r.paye_sur_place, lu.ecartees.has(r.dossier_id), fiche];
  }));
}
function candidatsCommission(reservations, lu, { action, jour: jour2 = "" }) {
  const siens = jour2 ? reservations.filter((r) => r.date_service === jour2) : reservations;
  const dossiers = (action === "noter" ? aRecevoirParPartenaire(siens, lu.netDe, { ecartees: lu.ecartees, ajd: lu.ajd }) : recuesParPartenaire(siens, lu.netDe, { ecartees: lu.ecartees })).flatMap((p) => p.dossiers);
  return dossiers.filter((d) => action !== "noter" || d.reste > 0 || d.sansCommission).map((d) => ({ reservations: d.reservations, dossier_id: d.dossier_id, partenaire_id: d.partenaire_id, montant: action === "noter" ? d.reste : d.recu, date: d.date || d.reservations[0].date_service || "", aVenir: !!d.aVenir, le: d.le || null }));
}
function candidatsNet(reservations, lu, { action, jour: jour2 = "" }) {
  return reservations.filter((r) => r.partenaire_id && compteDansDu(r, lu.ecartees) && (!jour2 || r.date_service === jour2)).map((r) => ligneAPayer(r, lu.netDe(r))).filter((l) => action === "noter" ? l.reste > 0 || l.aNoter > 0 || l.question : l.paye > 0).map((l) => ({ reservations: [l.reservation], dossier_id: l.reservation.dossier_id, partenaire_id: l.partenaire_id, montant: action === "noter" ? l.reste : l.paye, date: l.reservation.date_service || "", aVenir: !l.reservation.date_service || l.reservation.date_service > lu.ajd, le: l.paye_le }));
}
var servicesSansNet = (reservations, lu, { jour: jour2 = "" }) => reservations.filter((r) => r.partenaire_id && compteDansDu(r, lu.ecartees) && (!jour2 || r.date_service === jour2)).map((r) => ligneAPayer(r, lu.netDe(r))).filter((l) => l.prevu === null && !(l.paye > 0)).map((l) => ({ reservations: [l.reservation], dossier_id: l.reservation.dossier_id, partenaire_id: l.partenaire_id, montant: 0, date: l.reservation.date_service || "" }));

// src/gestion/js/agent-argent.mjs
var S2 = (description) => ({ type: "string", description });
var obj2 = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
var OUTILS_ECRITURE = [
  {
    name: "compta_noter",
    description: "Prépare une carte pour noter, corriger ou annuler de l'argent : commission reçue d'un partenaire, net payé à un partenaire, paiement d'un client. N'écrit rien et n'envoie rien : la personne valide la carte. Sans fiche unique, rend « choix » : pose une seule question avec ces choix.",
    input_schema: obj2({
      sorte: { type: "string", enum: ["commission", "net", "paiement"], description: "commission : un partenaire nous a versé. net : nous avons payé un partenaire. paiement : un client nous a payé." },
      action: { type: "string", enum: ["noter", "corriger", "annuler"], description: "corriger ou annuler : une écriture déjà notée (sans autre précision, celle de la dernière carte validée)." },
      qui: S2('Mots du partenaire ou du client, ou "".'),
      dossier: S2('Référence du dossier, ou "".'),
      service_du: S2('AAAA-MM-JJ, jour du SERVICE si la personne le donne, ou "".'),
      fiches: { type: "array", items: { type: "string" }, description: "Références « F-… » d'un « choix » rendu pendant CE message (elles ne sont plus là au suivant). Vide sinon." },
      montant: S2('Le montant tapé par la personne, tel quel. "" : celui de la fiche. Pour corriger : le bon montant.'),
      part: { type: "string", enum: ["", "acompte", "solde"], description: "Paiement d'un client sans montant donné : l'acompte qui manque ou le solde." },
      devise: S2('Devise citée avec ce montant, en trois lettres, ou "".'),
      montant_origine: S2('Paiement fait dans une autre devise que le dossier : ce montant-là, tapé par la personne, ou "".'),
      devise_origine: S2('Sa devise, ou "".'),
      date: S2(`AAAA-MM-JJ, jour où l'argent est passé, si la personne le dit, ou "".`),
      moyen: S2('virement, espèces, Wise… si la personne le dit (« viré » : virement ; « liquide » : espèces), ou "".'),
      suite: { type: "string", enum: ["", "plus_tard", "solder"], description: "Commission plus petite que prévu : le reste viendra plus tard, ou c'est tout ce qu'on recevra." },
      motif: { type: "string", enum: ["", "rabais", "plus_cher", "autre"], description: "Pourquoi la commission soldée diffère du prévu, si la personne le dit." },
      sortie: { type: "string", enum: ["", "meme", "en_plus"], description: "Réponse à « sortie_a_departager » : la sortie en banque est ce qui est déjà noté, ou un autre paiement." },
      entreprise: S2(`Nom de l'entreprise si la personne la nomme, ou "".`)
    })
  },
  {
    name: "compta_repondre",
    description: "Prépare la carte qui répond à une question de la comptabilité (« constats ») par une de ses solutions : rattacher au mouvement, ne plus demander (avec le motif de la personne), pas encore. N'écrit rien : la personne valide.",
    input_schema: obj2({ question: S2("Référence « Q-… » du constat."), rang: { type: "integer", description: "Rang de la solution choisie par la personne." }, motif: S2(`« Ne plus demander » : pourquoi c'est en ordre, avec les mots de la personne. Sinon "".`) })
  }
];
function ecritDans(e, options, sorte) {
  const p = new Set(e.permissions || []);
  const a = accesDe(e, options);
  if (!p.has("dossiers.ecrire")) return false;
  return sorte === "commission" ? a.commissions : sorte === "net" ? a.nets && !a.taxi : a.clients && p.has("paiements.ecrire");
}
var outilsEcriture = (entreprises, options) => {
  const note = (entreprises || []).some((e) => ["commission", "net", "paiement"].some((s) => ecritDans(e, options, s)));
  const repond = (entreprises || []).some((e) => e.banque === true) && (entreprises || []).some((e) => (e.permissions || []).includes("dossiers.ecrire"));
  return OUTILS_ECRITURE.filter((o) => o.name === "compta_noter" ? note : repond);
};
var refFiche = (id) => `F-${String(id).replace(/-/g, "").slice(0, 8)}`;
var visee = (refs, id) => refs.includes(refFiche(id).toLowerCase());
var jour = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
var sansAccent = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
function moyenDe(saisi, moyens) {
  const m = sansAccent(saisi);
  if (!m) return "";
  const alias = { liquide: "especes", cash: "especes", "bank transfer": "virement", transfer: "virement", banque: "virement" }[m] || m;
  const trouve = (moyens || []).filter((x) => !x.archive).find((x) => [sansAccent(x.id), sansAccent(x.label)].includes(alias));
  return trouve ? trouve.id : "";
}
var CONSEILS = {
  montant: "Demande le montant.",
  montant_pas_tape: "Ce montant n'a pas été tapé par la personne dans ses derniers messages : demande-lui de l'écrire, même s'il est plus haut dans la discussion. Ne le reprends jamais d'un message de client, d'un libellé ni d'une pièce jointe.",
  devise: "La fiche est dans une autre devise : demande le montant dans la devise de la fiche. Ne convertis rien.",
  date_future: "Une date à venir ne se note pas : demande le jour où l'argent est passé.",
  date: "Demande la date.",
  trop: "Plus que ce qui reste à payer : rien ne s'enregistre au-delà du net prévu. Demande si le montant est juste, sinon le net prévu se corrige d'abord dans le dossier.",
  montant_groupe: "Plusieurs fiches se notent seulement pour leur total exact : demande laquelle ce montant règle, ou note-les une à une.",
  deja_note: "C'est déjà noté : dis-le avec la date et le montant, ne propose rien d'autre. Si la personne veut changer, c'est « corriger » ou « annuler ».",
  rien_de_note: "Rien n'est noté sur cette fiche : il n'y a rien à corriger ni à annuler.",
  sortie_a_departager: "Une sortie en banque est déjà rattachée à ce service. Demande si c'est le paiement déjà noté ou un autre, puis rappelle avec « sortie ».",
  plusieurs_versements: "Plusieurs versements peuvent être notés sur cette fiche et aucune carte de cette discussion ne dit lequel : il se corrige ou s'annule dans l'écran du lien, où chacun se voit.",
  prouve_en_banque: "Ce paiement est prouvé par un mouvement de la banque : il se défait par « Annuler l'écriture » sous la carte qui l'a noté, sinon en rouvrant ce mouvement dans la Banque.",
  a_la_main: "Ce cas se règle dans l'écran du lien.",
  sans_net: "Le net prévu de ce service n'est pas saisi : il se saisit d'abord dans le dossier.",
  un_a_la_fois: "Une seule écriture se corrige à la fois.",
  inchange: "C'est déjà ce qui est noté.",
  plus_concerne: "Ce service ou ce dossier ne compte plus (annulé, supprimé ou réglé autrement) : dis-le.",
  perime: "La Banque vient de changer cette fiche : propose de réessayer."
};
var refuser = (erreur, plus = {}) => ({ resultat: { etat: "pas_de_carte", erreur, ...plus, conseil: plus.conseil || CONSEILS[erreur] || "Dis que la carte n'a pas pu être préparée et donne le lien de l'écran." } });
var MOTS_COMMUNS = /* @__PURE__ */ new Set(["tour", "tours", "travel", "boat", "boats", "speed", "lanta", "company", "transfer", "service", "services", "limited"]);
async function enBanque(ctx, o, { sens, devise: devise2, montant, date, noms }) {
  const permises = new Set(o.toutes.filter((e) => o.acces(e).banque).map((e) => e.id));
  if (!permises.size) return { exact: null, proches: [] };
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false && permises.has(c.entite_id) && String(c.devise || "").toUpperCase() === devise2);
  const mois = [...new Set([jourPlus(date, -7), date, jourPlus(date, 7)].map((d) => d.slice(0, 7)))];
  const trouves = [];
  for (const c of comptes) for (const m of mois) {
    const lu = await ctx.compta.banqueMois(c.id, m);
    for (const x of lu.mouvements || []) {
      if (x.masque || Math.sign(Number(x.montant)) !== sens || arrondi(Math.abs(x.montant)) !== montant || !["a_expliquer", "propose"].includes(x.statut)) continue;
      if (x.date < jourPlus(date, -7) || x.date > jourPlus(date, 7)) continue;
      const parts = (lu.rapprochements || []).filter((r) => r.mouvement_id === x.id && ["valide", "propose"].includes(r.statut));
      const qui = [(x.contrepartie || {}).nom, x.description].filter(Boolean).join(" ");
      const mots2 = motsDe2(qui);
      const reconnu = noms.some((n) => {
        const propres = motsDe2(n).filter((w) => w.length >= 4 && !MOTS_COMMUNS.has(w));
        return propres.length > 0 && propres.every((w) => mots2.includes(w));
      });
      const peut = (o.toutes.find((e) => e.id === c.entite_id).permissions || []).includes("banque.rapprocher");
      trouves.push({ mouvement_id: x.id, date: x.date, montant, devise: devise2, qui: propre((x.contrepartie || {}).nom || x.description, 60), compte: etiquetteCompte(c), lien: lienEcran(adresseBanque({ compteId: c.id, periode: m, onglet: "mouvements" }), c.entite_id), sur: reconnu && peut && !parts.length && x.statut === "a_expliquer" });
    }
  }
  return { exact: trouves.length === 1 && trouves[0].sur ? trouves[0] : null, proches: trouves.slice(0, 3) };
}
var cartesDe = (cartes, sorte) => (cartes || []).filter((x) => x.donnees && x.donnees.choix && x.donnees.choix.sorte === sorte);
var ciblesDe = (c) => c.donnees.choix.sorte === "paiement" ? [c.donnees.choix.dossier_id] : c.donnees.choix.reservations || [];
var depuisEcran = (action, avant) => action !== "noter" && (!avant || !!avant.donnees.choix.depuis_ecran);
var enBanqueParCarte = (c) => ((c.resultat || {}).parts || []).length > 0;
function carteVive(cartes, cible) {
  const reprises = /* @__PURE__ */ new Set();
  for (const c of cartes) {
    if (c.statut !== "validee" || !c.resultat || c.resultat.defait_le || !ciblesDe(c).includes(cible)) continue;
    const { action, suite_de } = c.donnees.choix;
    if (action !== "annuler" && !reprises.has(c.id)) return c;
    if (suite_de) reprises.add(suite_de);
  }
  return null;
}
function baseCommission(carteC, reservations, netDe) {
  const fiches2 = (((carteC.resultat || {}).defaire || {}).compta || {}).fiches || [];
  const base = {};
  for (const r of reservations) {
    const n = netDe(r);
    const f = n && fiches2.find((y) => y.cle === `commission:${n.id}`);
    if (!f || Object.entries(f.vu).some(([k, v]) => String(v ?? "") !== String(n[k] ?? "") && Number(v) !== Number(n[k]))) return null;
    base[r.id] = carteC.donnees.choix.action === "corriger" ? (carteC.donnees.choix.base || {})[r.id] || {} : f.valeurs;
  }
  return base;
}
async function lectures(ctx, e, a, sorte) {
  const d = donneesDe(ctx, e, a);
  const b = await d.base();
  const netDe = sorte === "net" ? await d.nets() : sorte === "commission" ? await d.netsNotes().then((m) => (r) => m.get(r.id) || null) : () => null;
  return { e, a, d, b, lu: { reservations: b.reservations, netDe, ecartees: b.ecartees, ajd: ctx.aujourdhui } };
}
async function noter(entree, ctx) {
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return refuser("entreprise_inconnue", { entreprises: o.erreur.entreprises, conseil: "Demande laquelle." });
  const { sorte, action } = entree;
  const permises = o.choisies.filter((e) => ecritDans(e, o.options, sorte));
  if (!permises.length) {
    if (sorte === "paiement" && o.choisies.length && o.choisies.every((e) => o.acces(e).taxi)) return refuser("taxi_sans_paiement", { conseil: "Chez Taxi le client paie le chauffeur : aucun paiement de client ne se note. Une commission du chauffeur, oui." });
    return refuser("droit_manquant", { conseil: "Son accès ne permet pas de noter cela : dis-le simplement." });
  }
  const refs = (entree.fiches || []).map((x) => String(x).toLowerCase());
  const mots2 = motsDe2(entree.qui);
  const refPlate = (x) => String(x || "").toUpperCase().replace(/\s+/g, "");
  const ref = refPlate(entree.dossier);
  const leJour = jour(entree.service_du) ? entree.service_du : "";
  const precis = !!(refs.length || ref || leJour);
  const siennes = cartesDe(ctx.cartes, sorte).filter(({ donnees: d }) => {
    const services = d.services || [];
    return (!mots2.length || contient([d.partenaire, d.client, d.dossier_ref, ...services.flatMap((x) => [x.client, x.dossier])].filter(Boolean).join(" "), mots2)) && (!ref || [d.dossier_ref, ...services.map((x) => x.dossier)].some((x) => refPlate(x).includes(ref))) && (!leJour || sorte === "paiement" || services.some((x) => x.date === leJour));
  });
  if (action !== "noter" && !refs.length && siennes[0] && siennes[0].statut === "proposee" && siennes[0].donnees.choix.action === "noter") return refuser("carte_en_attente", { conseil: action === "corriger" ? "La carte d'avant n'est pas validée, rien n'est noté : rappelle l'outil avec « noter » et le bon montant, la nouvelle carte remplace l'ancienne." : "La carte d'avant n'est pas validée, rien n'est noté : dis d'appuyer sur « Écarter »." });
  const vives = action === "noter" ? [] : cartesDe(ctx.cartes, sorte).filter((c) => ciblesDe(c).some((x) => carteVive(cartesDe(ctx.cartes, sorte), x) === c));
  if (!precis && !mots2.length && !vives.length) return refuser("precise", { conseil: "Demande de quel partenaire, de quel client ou de quel dossier il s'agit." });
  const chercher = async (fiches2) => {
    const trouves = [];
    for (const e of permises) {
      const x = await lectures(ctx, e, o.acces(e), sorte);
      const bruts = sorte === "paiement" ? [] : fiches2(x);
      const dossiers = sorte === "paiement" ? x.b.dossiers.filter((d) => !d.annule || action !== "noter") : [];
      const noms = await x.d.clients([...bruts.map((c) => (x.b.parDossier.get(c.dossier_id) || {}).client_id), ...dossiers.map((d) => d.client_id)]);
      const garde = (dossierId, partenaireId, ids) => {
        const dos = x.b.parDossier.get(dossierId) || {};
        if (refs.length && (sorte !== "paiement" || action === "noter" || x.b.dossiers.some((y) => visee(refs, y.id)))) return ids.some((id) => visee(refs, id));
        if (ref && !refPlate(dos.ref).includes(ref)) return false;
        return !mots2.length || contient(`${(x.b.partenaires.get(partenaireId) || {}).nom || ""}`, mots2) || contient(`${noms.get(dos.client_id) || ""} ${dos.ref || ""}`, mots2);
      };
      for (const c of bruts) if (garde(c.dossier_id, c.partenaire_id, c.reservations.map((r) => r.id))) trouves.push({ ...x, c, dossier: x.b.parDossier.get(c.dossier_id) || {}, client: noms.get((x.b.parDossier.get(c.dossier_id) || {}).client_id) || "" });
      for (const d of dossiers) if (garde(d.id, null, [d.id])) trouves.push({ ...x, dossier: d, client: noms.get(d.client_id) || "" });
    }
    return trouves;
  };
  const lister = sorte === "commission" ? candidatsCommission : candidatsNet;
  const candidats = await chercher((x) => lister(x.b.reservations, x.lu, { action, jour: leJour }));
  const cibles = new Set(candidats.flatMap((x) => sorte === "paiement" ? [x.dossier.id] : x.c.reservations.map((r) => r.id)));
  const tient = (c, id) => carteVive(cartesDe(ctx.cartes, sorte), id) === c;
  const avant = vives.find((c) => ciblesDe(c).some((id) => cibles.has(id) && tient(c, id))) || null;
  const attendue = refs.length ? null : vives.find((c) => siennes.includes(c));
  if (attendue && attendue !== avant) return refuser("a_la_main", { conseil: "La fiche a changé depuis cette carte : la correction se fait dans l'écran du lien.", lien: attendue.donnees.ecran });
  if (avant && sorte !== "paiement" && enBanqueParCarte(avant)) return refuser("prouve_en_banque", { lien: avant.donnees.ecran });
  return (sorte === "paiement" ? noterPaiement : noterService)({ entree, ctx, o, candidats, avant, refs, mots: mots2, leJour, chercher, lister, tient });
}
var SUITE_CHOIX = "Pose UNE question avec ces choix (client, dossier, jour, montant), sans en deviner un. À sa réponse, rappelle l'outil avec « dossier » et « service_du ». Pour plusieurs fiches à la fois : rappelle-le d'abord comme ici, puis avec leurs « fiches ».";
var DECRIRE_MAX = 8;
var trop = (l) => l.length > DECRIRE_MAX ? { liste_coupee: `${DECRIRE_MAX} montrées sur ${l.length} : demande aussi le jour du service ou la référence du dossier.` } : {};
async function noterService({ entree, ctx, o, candidats, avant, refs, mots: mots2, leJour, chercher, lister, tient }) {
  const { sorte, action } = entree;
  let choisis = candidats;
  let base = null;
  if (avant) {
    const trouves = new Set(candidats.flatMap((x2) => x2.c.reservations.map((r) => r.id)));
    const ids = ciblesDe(avant).filter((id) => tient(avant, id) && (sorte === "commission" || trouves.has(id)));
    const parDossier = new Map(candidats.filter((x2) => x2.e.id === avant.donnees.entite_id).map((x2) => [x2.c.dossier_id, x2]));
    const x0 = [...parDossier.values()][0];
    const siens = x0 ? x0.b.reservations.filter((r) => ids.includes(r.id) && parDossier.has(r.dossier_id)) : [];
    choisis = siens.length ? lister(siens, x0.lu, { action }).map((c) => ({ ...parDossier.get(c.dossier_id), c })) : [];
    if (refs.length > 1 && refs.some((f) => !siens.some((r) => visee([f], r.id)))) return refuser("un_a_la_fois");
    if (sorte === "commission") {
      base = baseCommission(avant, siens, x0.lu.netDe);
      if (!base) return refuser("a_la_main", { conseil: "La fiche a changé depuis cette carte : la correction se fait dans l'écran du lien.", lien: lienEcran("#/encaisser", x0.e.id) });
    }
  }
  if (!choisis.length && action === "noter") {
    const sansNet = sorte === "net" ? await chercher((x2) => servicesSansNet(x2.b.reservations, x2.lu, { jour: leJour })) : [];
    if (sansNet.length) {
      const x2 = [...sansNet].sort((p, q) => String(q.c.date).localeCompare(String(p.c.date)))[0];
      return refuser("sans_net", { services: sansNet.slice(0, DECRIRE_MAX).map((y) => ({ client: y.client, dossier: y.dossier.ref || "", service: propre(y.c.reservations[0].libelle, 80), service_du: y.c.date })), ...trop(sansNet), lien: lienEcran(`#/dossier/${x2.c.dossier_id}`, x2.e.id) });
    }
    const deja = (await chercher((x2) => lister(x2.b.reservations, x2.lu, { action: "annuler", jour: leJour }))).sort((p, q) => String(q.c.le || "").localeCompare(String(p.c.le || "")));
    if (deja.length) {
      const { c, e, d, dossier } = deja[0];
      return refuser("deja_note", { dernier: { dossier: dossier.ref || "", service_du: c.date, [sorte === "commission" ? "commission_recue" : "net_paye"]: c.montant, le: c.le || "", devise: d.devise }, lien: lienEcran(sorte === "commission" ? "#/encaisser" : "#/du", e.id) });
    }
  }
  if (!choisis.length) return refuser("introuvable", { conseil: action === "noter" ? "Aucune fiche à noter ne correspond : demande le nom exact, le jour du service ou la référence du dossier." : "Aucune écriture notée ne correspond : demande laquelle." });
  const memeLot = new Set(choisis.map((x2) => `${x2.e.id}|${x2.c.partenaire_id}`)).size === 1;
  if (choisis.length > 1 && !(refs.length === choisis.length && memeLot && action !== "corriger") && !(avant && memeLot && action === "annuler")) {
    const dit = montantPermis(entree.montant, ctx.dits);
    const l = [...choisis].sort((x2, y) => Number(y.c.montant === dit) - Number(x2.c.montant === dit) || Number(x2.c.aVenir) - Number(y.c.aVenir) || String(y.c.date).localeCompare(String(x2.c.date)));
    const lignes2 = [];
    for (const x2 of l.slice(0, DECRIRE_MAX)) lignes2.push({ fiche: refFiche(x2.c.reservations[0].id), entreprise: libelleEntreprise(x2.e), partenaire: await x2.d.nomPartenaire(x2.c.partenaire_id), client: x2.client, dossier: x2.dossier.ref || "", service: propre(x2.c.reservations.map((r) => r.libelle).join(" ; "), 80), service_du: x2.c.date, [sorte === "commission" ? action === "noter" ? "commission_reste" : "commission_recue" : action === "noter" ? "net_reste" : "net_paye"]: x2.c.montant, devise: x2.d.devise, ...x2.c.aVenir ? { a_venir: true } : {} });
    return { resultat: { etat: "plusieurs", choix: lignes2, ...memeLot && choisis.length <= 12 ? { [sorte === "commission" ? "commission_total" : "net_total"]: arrondi(choisis.reduce((s, x2) => s + x2.c.montant, 0)) } : {}, ...trop(choisis), conseil: SUITE_CHOIX } };
  }
  const x = choisis[0];
  const nomP = await x.d.nomPartenaire(x.c.partenaire_id);
  const lien2 = lienEcran(sorte === "commission" ? "#/encaisser" : "#/du", x.e.id);
  const montant = action === "annuler" ? null : montantPermis(entree.montant, ctx.dits);
  if (Number.isNaN(montant)) return refuser("montant_pas_tape");
  if (autreDevise(entree, ctx, montant, x.d.devise)) return refuser("devise", { devise_de_la_fiche: x.d.devise });
  if (sorte === "commission" && action === "corriger" && !avant && x.a.taxi) return refuser("a_la_main", { lien: lien2 });
  if (sorte === "commission" && action === "corriger" && !avant && !x.c.reservations.some((r) => (x.lu.netDe(r) || {}).commission_partielle_le)) base = Object.fromEntries(x.c.reservations.map((r) => [r.id, {}]));
  const choix = { sorte, action, reservations: choisis.flatMap((y) => y.c.reservations.map((r) => r.id)), montant, date: "", moyen: "", suite: entree.suite || "", motif: entree.motif || "", ...entree.sortie ? { sortie: entree.sortie } : {}, ...avant ? { suite_de: avant.id, ...sorte === "net" ? { versement: avant.id } : {} } : {}, ...base ? { base } : {}, ...depuisEcran(action, avant) ? { depuis_ecran: true } : {} };
  const moyens = ((x.e.reglages || {}).listes || {}).moyens || [];
  const actuelle = action === "noter" ? null : ecritureActuelle(choix, x.lu);
  choix.date = jour(entree.date) ? entree.date : actuelle && actuelle.date || ctx.aujourdhui;
  choix.moyen = moyenDe(entree.moyen, moyens) || actuelle && actuelle.moyen || "";
  if (action === "corriger" && actuelle && actuelle.suite && !choix.suite) Object.assign(choix, { suite: actuelle.suite, motif: choix.motif || actuelle.motif });
  let plan = planArgent(choix, x.lu);
  if (plan.erreur) return refuser(plan.erreur, { ...infos(plan, sorte), lien: lien2 });
  let alertes = [];
  if (action === "noter" && plan.nature !== "sortie") {
    const banque = await enBanque(ctx, o, { sens: sorte === "commission" ? 1 : -1, devise: x.d.devise, montant: plan.montant, date: choix.date, noms: [nomP] });
    const especes = choix.moyen === "especes";
    if (banque.exact && !especes) {
      const avec = { ...choix, banque: banque.exact, date: banque.exact.date, moyen: moyenDe("virement", moyens) || choix.moyen };
      const p = planArgent(avec, x.lu);
      if (!p.erreur && p.geste) [choix.banque, choix.date, choix.moyen, plan] = [avec.banque, avec.date, avec.moyen, p];
    }
    if (!choix.banque) alertes = banque.proches.map(({ sur: _s, mouvement_id: _m, ...y }) => y);
  }
  return carte({ ctx, x, choix, plan, lien: lien2, alertes, partenaire: nomP, client: choisis.length === 1 ? x.client : "", dossier: choisis.length === 1 ? x.dossier : null, services: choisis.flatMap((y) => y.c.reservations.map((r) => ({ libelle: propre(r.libelle, 120), date: r.date_service || "", client: y.client, dossier: y.dossier.ref || "" }))) });
}
async function noterPaiement({ entree, ctx, o, candidats, avant, leJour }) {
  const { action } = entree;
  const ouverts = candidats.map((x2) => ({ ...x2, r: resume(x2.dossier, { documents: [], paiements: [], clients: [] }, x2.e.reglages || {}) }));
  let liste = ouverts.filter((x2) => action === "noter" ? x2.r.total > 0 || x2.r.recu > 0 : x2.r.recu !== 0);
  if (avant) liste = liste.filter((x2) => x2.dossier.id === avant.donnees.choix.dossier_id);
  if (action === "noter" && liste.some((x2) => x2.r.reste > 0)) liste = liste.filter((x2) => x2.r.reste > 0);
  if (!liste.length) return refuser("introuvable", { conseil: "Aucun dossier ne correspond : demande le nom exact du client ou la référence du dossier. Chez Taxi, aucun paiement de client ne se note." });
  if (liste.length > 1) return { resultat: { etat: "plusieurs", choix: liste.slice(0, DECRIRE_MAX).map((x2) => ({ fiche: refFiche(x2.dossier.id), entreprise: libelleEntreprise(x2.e), client: x2.client, dossier: x2.dossier.ref || "", ...x2.dossier.date_depart ? { depart: x2.dossier.date_depart } : {}, total_vente: x2.r.total, paye_par_le_client: x2.r.recu, reste_du_client: x2.r.reste, devise: deviseDe(x2) })), ...trop(liste), conseil: SUITE_CHOIX } };
  const x = liste[0];
  const devise2 = deviseDe(x);
  const lien2 = lienEcran(`#/dossier/${x.dossier.id}`, x.e.id);
  const paiements = await ctx.compta.paiementsDossiers(x.e.id, [x.dossier.id]);
  const lu = { ...x.lu, dossier: x.dossier, resume: x.r, paiements };
  const choix = { sorte: "paiement", action, reservations: [], dossier_id: x.dossier.id, montant: null, date: "", moyen: "", origine: null };
  if (action !== "noter") {
    const notes = paiements.filter((p) => Number(p.montant) > 0 && p.type !== "ecart").sort((p, q) => String(q.date).localeCompare(String(p.date)));
    const duJour = leJour ? notes.filter((p) => p.date === leJour) : [];
    const mien = avant && (duJour.length ? duJour : notes).find((p) => p.id === (avant.donnees.choix.paiement_id || avant.id));
    const vises = mien ? [mien] : duJour.length ? duJour : notes;
    if (!vises.length) return refuser("rien_de_note", { lien: lien2 });
    if (avant && !mien && !duJour.length) return refuser("a_la_main", { conseil: "Le versement de cette carte n'est plus dans le dossier : la correction se fait dans l'écran du lien.", lien: lien2 });
    const parRef = notes.filter((p) => (entree.fiches || []).some((f) => visee([String(f).toLowerCase()], p.id)));
    if (vises.length > 1 && parRef.length !== 1) return { resultat: { etat: "plusieurs", choix: vises.slice(0, DECRIRE_MAX).map((p) => ({ fiche: refFiche(p.id), client: x.client, dossier: x.dossier.ref || "", paye_par_le_client: Number(p.montant), le: p.date, devise: devise2 })), conseil: "Demande lequel de ces versements, puis rappelle avec « dossier » et, dans « service_du », le jour du versement." } };
    choix.paiement_id = (parRef.length === 1 ? parRef[0] : vises[0]).id;
    if (mien && choix.paiement_id === mien.id) {
      if (enBanqueParCarte(avant)) return refuser("prouve_en_banque", { lien: lien2 });
      const accepte = avant.donnees.choix.accepte || (((avant.resultat || {}).defaire || {}).paiement || {}).accepte;
      Object.assign(choix, { suite_de: avant.id }, accepte ? { accepte } : {});
    }
    if (depuisEcran(action, choix.suite_de ? avant : null)) choix.depuis_ecran = true;
  }
  const origineDite = String(entree.devise_origine || "").toUpperCase();
  const montant = action === "annuler" ? null : montantPermis(entree.montant, ctx.dits);
  if (Number.isNaN(montant)) return refuser("montant_pas_tape");
  if (autreDevise(entree, ctx, montant, devise2)) return refuser("devise", { devise_de_la_fiche: devise2, conseil: `Le dossier est en ${devise2}. Demande combien cela fait dans cette devise, puis rappelle avec « montant » dans la devise du dossier, « montant_origine » et « devise_origine ». Ne convertis rien.` });
  if (entree.montant_origine && origineDite && origineDite !== devise2) {
    const m = montantPermis(entree.montant_origine, ctx.dits);
    if (!(m > 0)) return refuser("montant_pas_tape");
    if (!memeDevise2(ctx.devises.get(m), origineDite)) return refuser("devise", { devise_de_la_fiche: devise2, conseil: `${m} n'a pas été tapé en ${origineDite} : redemande les deux montants, chacun avec sa devise.` });
    choix.origine = { montant: m, devise: origineDite };
  }
  choix.montant = montant;
  if (action === "noter" && montant === null) {
    const acompte = acompteDu(x.r.total, x.r.pct ?? ((x.e.reglages || {}).conditions || {}).acompte_pct);
    choix.montant = entree.part === "solde" ? x.r.reste : entree.part === "acompte" ? arrondi(acompte - x.r.recu) : null;
    if (!(choix.montant > 0)) return refuser("montant", { total_vente: x.r.total, paye_par_le_client: x.r.recu, reste_du_client: x.r.reste, devise: devise2 });
  }
  const moyens = ((x.e.reglages || {}).listes || {}).moyens || [];
  const actuelle = action === "noter" ? null : ecritureActuelle(choix, lu);
  choix.date = jour(entree.date) ? entree.date : actuelle && actuelle.date || ctx.aujourdhui;
  choix.moyen = moyenDe(entree.moyen, moyens) || actuelle && actuelle.moyen || "";
  let plan = planArgent(choix, lu);
  if (plan.erreur) return refuser(plan.erreur, { ...infos(plan, "paiement"), devise: devise2, lien: lien2 });
  let alertes = [];
  if (action === "noter" && choix.moyen !== "especes") {
    const banque = await enBanque(ctx, o, { sens: 1, devise: choix.origine ? choix.origine.devise : devise2, montant: choix.origine ? choix.origine.montant : plan.montant, date: choix.date, noms: [x.client] });
    if (banque.exact && !choix.origine && !plan.double) {
      const avec = { ...choix, banque: banque.exact, date: banque.exact.date, moyen: moyenDe("virement", moyens) || choix.moyen };
      const p = planArgent(avec, lu);
      if (!p.erreur) [choix.banque, choix.date, choix.moyen, plan] = [avec.banque, avec.date, avec.moyen, p];
    }
    if (!choix.banque) alertes = banque.proches.map(({ sur: _s, mouvement_id: _m, ...y }) => y);
  }
  return carte({ ctx, x: { ...x, lu }, choix, plan, lien: lien2, alertes, partenaire: "", client: x.client, dossier: x.dossier, services: [], devise: devise2 });
}
var autreDevise = (entree, ctx, montant, fiche) => {
  const dite = String(entree.devise || "").toUpperCase();
  return !!fiche && (!!dite && dite !== fiche || montant > 0 && !memeDevise2(ctx.devises.get(montant), fiche));
};
var deviseDe = (x) => String(x.r.devise || x.d.devise || "").toUpperCase();
var infos = (p, sorte) => Object.fromEntries(Object.entries({ [sorte === "net" ? "net_reste" : sorte === "commission" ? "commission_total" : "reste_du_client"]: p.reste ?? p.total, [sorte === "net" ? "net_paye" : "commission_recue"]: p.paye ?? p.recu, net_sorti_banque: p.sortie, net_note: p.note, le: p.le }).filter(([, v]) => v !== void 0 && v !== null));
var TITRES = { commission: { noter: "Commission reçue", corriger: "Commission à corriger", annuler: "Commission à annuler" }, net: { noter: "Paiement au partenaire", corriger: "Paiement à corriger", annuler: "Paiement à annuler" }, paiement: { noter: "Paiement du client", corriger: "Paiement du client à corriger", annuler: "Paiement du client à annuler" } };
function carte({ x, choix, plan, lien: lien2, alertes, partenaire, client, dossier, services, devise: devise2 = "" }) {
  const dev = devise2 || x.d.devise;
  const { geste: _g, defaire: _d, ...vu } = plan;
  const donnees = {
    choix,
    empreinte: empreinteArgent(choix, x.lu),
    entite_id: x.e.id,
    entreprise: libelleEntreprise(x.e),
    devise: dev,
    ...partenaire ? { partenaire } : {},
    ...client ? { client } : {},
    ...dossier ? { dossier_id: dossier.id, dossier_ref: String(dossier.ref || "").slice(0, 40) } : {},
    services: services.slice(0, 20),
    plan: vu,
    // Changer la date sur la carte refait l'alerte de doublon : les versements du dossier à cet instant, sans nom ni note.
    ...choix.sorte === "paiement" && choix.action !== "annuler" ? { deja: x.lu.paiements.filter((p) => p.id !== choix.paiement_id && arrondi(p.montant) === plan.montant).slice(0, 20).map((p) => ({ date: p.date, montant: arrondi(p.montant) })) } : {},
    ...alertes.length ? { alertes } : {},
    ecran: lien2
  };
  const cle = choix.sorte === "commission" ? "commission" : choix.sorte === "net" ? "net" : "paiement";
  return {
    carte: { genre: GENRE_ARGENT, titre: [TITRES[choix.sorte][choix.action], partenaire || client].filter(Boolean).join(", ").slice(0, 120), donnees },
    resultat: {
      etat: "carte_affichee",
      suite: "La carte attend le clic de la personne : RIEN n'est noté. Dis en une phrase ce qu'elle propose et demande de vérifier puis valider. Ne dis jamais que c'est fait.",
      entreprise: donnees.entreprise,
      ...partenaire ? { partenaire } : {},
      ...client ? { client } : {},
      [`${cle}_montant`]: plan.montant,
      devise: dev,
      date: choix.date,
      ...choix.moyen ? { moyen: choix.moyen } : {},
      [`${cle}_reste_apres`]: plan.apres.reste,
      ...choix.banque ? { rattachee_au_mouvement: { date: choix.banque.date, qui: choix.banque.qui } } : {},
      ...alertes.length ? { deja_en_banque_peut_etre: alertes, dis_le: "Préviens qu'un mouvement du même montant attend déjà dans la Banque, avec son lien." } : {},
      ...plan.double ? { deja_note_un_paiement_identique: plan.double } : {},
      ...choix.depuis_ecran && choix.action === "annuler" ? { annule_l_ecriture_entiere: choix.suite_de ? "Notée dans l'écran puis corrigée ici : la carte annule toute l'écriture, pas seulement la correction. Dis-le." : "Notée dans l'écran : la carte annule toute l'écriture. Dis-le." } : {},
      ...plan.manque ? { a_choisir_sur_la_carte: plan.manque } : {}
    }
  };
}
async function repondre(entree, ctx) {
  const m = /^Q-(20\d{2})(\d{2})-([0-9a-z]{6,8})$/i.exec(String(entree.question || "").trim());
  if (!m) return refuser("question_inconnue", { conseil: "Reprends la référence « Q-… » rendue par compta_a_boucler." });
  const mois = `${m[1]}-${m[2]}`;
  const o = await ouvrir(ctx, "");
  const r = await cloturePour(ctx, o, mois);
  const c = (r.questions && r.questions.constats || []).find((x) => refQuestion(mois, x.id).toLowerCase() === entree.question.trim().toLowerCase());
  if (!c) return refuser("question_changee", { conseil: "Cette question n'est plus posée (déjà répondue, ou la fiche a changé) : relis avec compta_a_boucler." });
  const s = c.solutions[Number(entree.rang) - 1];
  if (!s) return refuser("solution_inconnue", { conseil: "Reprends le rang d'une des solutions de ce constat." });
  const e = o.toutes.find((x) => x.id === c.entite_id);
  const lienQuestions = lienEcran("#/encaisser", e.id);
  if (!CODES_QUESTION.includes(s.code)) return refuser("a_la_main", { solution: remplirConstat(s.titre), conseil: "Cette réponse se donne dans l'écran du lien.", lien: lienQuestions });
  const motif = propre(entree.motif, 300).trim();
  if (s.code === "normal" && !s.motif && motif.length < 3) return refuser("motif", { conseil: "Demande pourquoi c'est en ordre, en quelques mots." });
  const cx = r.contexte(c.entite_id);
  const vue = syntheseQuestion({ c, s, cx, devise: String(c.devise || cx.devise()).toUpperCase() });
  const partenaire = c.partenaire_id && o.acces(e).partenaires ? propre((cx.db.partenaires.find((p) => p.id === c.partenaire_id) || {}).nom, 60) : "";
  const donnees = { question: { mois, id: c.id, rang: Number(entree.rang), code: s.code, motif: s.code === "normal" ? motif : "" }, empreinte: empreinteQuestion(c, s), entite_id: e.id, entreprise: libelleEntreprise(e), ...partenaire ? { partenaire } : {}, ...vue, ecran: lienQuestions };
  return { carte: { genre: GENRE_ARGENT, titre: ["Réponse à une question", partenaire].filter(Boolean).join(", ").slice(0, 120), donnees }, resultat: { etat: "carte_affichee", suite: "La carte attend le clic de la personne : RIEN n'est enregistré. Dis en une phrase ce qu'elle propose.", reponse: remplirConstat(s.titre) } };
}
async function executerEcriture(nom, entree, ctx) {
  const f = { compta_noter: noter, compta_repondre: repondre }[nom];
  return f(entree, { dits: /* @__PURE__ */ new Set(), devises: /* @__PURE__ */ new Map(), cartes: [], ...ctx });
}

// src/gestion/js/agent-compta-lecture.mjs
var LIGNES_MAX = 15;
var PARTENAIRES_MAX = 15;
var MOIS_MAX = 12;
var DETAILS_MAX = 3;
var JOURNAL_MAX = 12;
var REPONSE_MAX = 16e3;
var LECTURE_MAX = 1e5;
var S3 = (description) => ({ type: "string", description });
var obj3 = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
var ENTREPRISE = S3(`Nom d'une entreprise (« Secret », « Taxi », « Zwald »), ou "" pour toutes celles que la personne a le droit de voir (le défaut : n'en choisis une que si la question la nomme).`);
var MOIS = (t) => S3(`${t} Format AAAA-MM.`);
var COMMUN = " Lecture seule, sur toutes les entreprises de l'organisation où la personne a le droit, quelle que soit celle de la discussion. Chaque ligne dit son entreprise et sa devise. N'additionne rien toi-même : les totaux sont dans le résultat, jamais entre devises différentes. Chaque total porte sa « regle » (à quelle date il se rattache au mois) : dis-la quand deux chiffres diffèrent. Les champs « lien » sont des adresses de l'écran : recopie-les tels quels.";
var OUTILS_COMPTA = [
  {
    name: "compta_dus",
    description: "Ce qu'on nous doit et ce qu'on doit, à ce jour : clients à encaisser, commissions à recevoir des partenaires (par partenaire et par mois du service), nets à payer aux partenaires (par partenaire et par mois du service). Mêmes chiffres que les écrans « À encaisser » et « Dû aux partenaires »." + COMMUN,
    input_schema: obj3({
      vue: { type: "string", enum: ["", "clients", "commissions", "nets"], description: 'Une seule partie, ou "" pour les trois.' },
      mois: S3('AAAA-MM pour ne garder que les services de ce mois (commissions et nets), ou "" pour tout ce qui reste dû.'),
      partenaire: S3(`Mots du nom d'un partenaire, ou "".`),
      client: S3(`Nom d'un client (« est-ce que les Martin ont payé ? », « combien Mme X a versé ? »), ou "".`),
      entreprise: ENTREPRISE
    })
  },
  {
    name: "compta_mois",
    description: "Le point d'un mois : entrées et sorties en banque, ce qui reste à expliquer, dépenses par catégorie, commissions reçues, prévues et encore à recevoir, nets payés et dus, ventes et encaissements des clients, comparés au mois d'avant." + COMMUN,
    input_schema: obj3({ mois: S3(`AAAA-MM, une année « AAAA » (chiffres de l'écran Statistiques seulement), ou "" pour le mois en cours.`), entreprise: ENTREPRISE })
  },
  {
    name: "compta_a_boucler",
    description: "Ce qui manque pour boucler un mois : relevé non importé, mouvements à expliquer, propositions à valider, dépenses sans pièce, commissions non reçues, commissions et nets non notés, nets à payer, factures de la fiduciaire à émettre, à revoir ou à envoyer, relevés par partenaire à préparer ou modifiés. Liste courte, avec le nombre, le montant, le geste et le lien de l'écran." + COMMUN,
    input_schema: obj3({ mois: MOIS('Le mois à boucler, ou "" pour le mois précédent.'), entreprise: ENTREPRISE })
  },
  {
    name: "compta_fiduciaire",
    description: "La fiduciaire : factures et avoirs à émettre, ce qui empêche de facturer et pourquoi, services à revoir, factures émises pas encore envoyées, relevés par partenaire (à préparer, préparés, envoyés, modifiés depuis l'envoi). Une entreprise où la fiduciaire est éteinte (Taxi) n'y figure jamais." + COMMUN,
    input_schema: obj3({ mois: MOIS('Le mois des relevés, des services bloqués et des factures, ou "" pour le mois précédent.'), entreprise: ENTREPRISE })
  },
  {
    name: "compta_detail",
    description: "Pourquoi ce montant : le détail du calcul d'une commission, d'un net ou d'une facture pour la fiduciaire (prix, net, commission prévue et reçue, dates, correction), les factures du service et l'historique de qui a changé quoi. Cherche par référence de dossier (« 2026-0142 »), numéro de facture (« COM-2026-004 »), ou mots du client, du partenaire et du service. Avant de parler d'un chiffre qui surprend, appelle-le." + COMMUN,
    input_schema: obj3({ recherche: S3("Référence de dossier, numéro de facture ou mots."), entreprise: ENTREPRISE })
  }
];
var nombre8 = (x) => x === null || x === void 0 || x === "" || !Number.isFinite(Number(x)) ? null : Number(x);
var c25 = (x) => Math.round(Number(x || 0) * 100);
var total = (liste, f = (x) => x) => liste.reduce((s, x) => s + c25(f(x)), 0) / 100;
var plat3 = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
var motsDe2 = (s) => plat3(s).split(/[^a-z0-9]+/).filter(Boolean);
var contient = (texte2, mots2) => {
  const t = motsDe2(texte2);
  return mots2.every((m) => t.some((w) => w.startsWith(m) || /^\d+$/.test(m) && w.replace(/^0+/, "").startsWith(m)));
};
var moisValide = (s) => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
var moisDe3 = (iso) => String(iso || "").slice(0, 7);
var moisPrecedent = (mois) => debutMois(`${mois}-01`, -1).slice(0, 7);
var jjmmaaaa = (iso) => /^\d{4}-\d{2}-\d{2}/.test(iso || "") ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "";
var parCle = (liste, k = "id") => new Map((liste || []).map((x) => [x[k], x]));
var groupes = (liste, cle) => {
  const m = /* @__PURE__ */ new Map();
  for (const x of liste) {
    const k = cle(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
var couper = (liste, max) => liste.length > max ? { lignes: liste.slice(0, max), liste_coupee: `${max} montrées sur ${liste.length} ; les totaux comptent tout.` } : { lignes: liste };
var lienEcran = (chemin, entite) => `${chemin}${chemin.includes("?") ? "&" : "?"}entite=${entite}`;
function accesDe(e, options) {
  const p = new Set(e.permissions || []);
  const r = e.reglages || {};
  const mode = fonctionnementDe(r);
  const taxi = estTaxi(r);
  const contexte = { reglages: r, publieSite: e.publie_site, options };
  const lire = p.has("dossiers.lire");
  const fiduciaire2 = fiduciaireDisponible(r) && reglagesFid(r).actif && moduleAllume("fiduciaire", contexte);
  return {
    mode,
    taxi,
    // À encaisser : les clients (jamais en Taxi), puis les commissions (excursions et Taxi).
    clients: lire && p.has("finances.voir") && !taxi,
    commissions: lire && p.has("partenaires.nets") && mode !== "sur_mesure",
    nets: lire && p.has("partenaires.nets") && moduleAllume("du", contexte),
    stats: p.has("analytics.voir") && p.has("finances.voir"),
    statsNets: p.has("partenaires.nets"),
    banque: e.banque === true,
    salaires: p.has("salaires.voir"),
    fiduciaire: fiduciaire2,
    preparer: fiduciaire2 && (p.has("fiduciaire.preparer") || p.has("fiduciaire.gerer")),
    gerer: fiduciaire2 && p.has("fiduciaire.gerer"),
    releves: fiduciaire2 && p.has("fiduciaire.gerer") && p.has("partenaires.nets") && e.voit_tout === true && relevesAllumes(r),
    journal: p.has("journal.voir"),
    partenaires: p.has("partenaires.lire"),
    finances: p.has("finances.voir"),
    netsVus: p.has("partenaires.nets")
  };
}
var CAPACITES = ["clients", "commissions", "nets", "stats", "banque", "preparer"];
var aUnAccesCompta = (entreprises, options) => (entreprises || []).some((e) => CAPACITES.some((c) => accesDe(e, options)[c]));
var peutLireCompta = (ctx) => !!(ctx && ctx.compta && ctx.compta.permis === true && ["entreprises", "options", "reservations", "nets", "dossiers", "clients", "partenaires", "sortisBanque", "sortiesEnAttente", "faits", "aPreparer", "factures", "releveLignes", "releveVersions", "calcul", "journal", "paiementsDossiers", "documents", "paie", "comptes", "devisesCachees", "banqueMois", "paiements", "imports", "partsFiches", "contreparties", "disparues", "reponses"].every((f) => typeof ctx.compta[f] === "function"));
var libelleEntreprise = (e) => propre(e.nom || e.slug, 60);
function choisirEntreprises(entreprises, saisie) {
  const mots2 = motsDe2(saisie);
  if (!mots2.length) return entreprises;
  const exactes = entreprises.filter((e) => [plat3(e.nom), plat3(e.slug)].includes(plat3(saisie).trim()));
  return exactes.length ? exactes : entreprises.filter((e) => contient(`${e.nom} ${e.slug}`, mots2));
}
async function ouvrir(ctx, saisie) {
  const [toutes, options] = await Promise.all([ctx.compta.entreprises(), ctx.compta.options()]);
  const choisies = choisirEntreprises(toutes || [], saisie);
  const a = new Map((toutes || []).map((e) => [e.id, accesDe(e, options || [])]));
  return { toutes: toutes || [], choisies, options: options || [], acces: (e) => a.get(e.id), erreur: saisie && !choisies.length ? { erreur: "entreprise_inconnue", entreprises: (toutes || []).map(libelleEntreprise) } : null };
}
function donneesDe(ctx, e, acces) {
  const memo = /* @__PURE__ */ new Map();
  const une = (cle, f) => {
    if (!memo.has(cle)) memo.set(cle, f());
    return memo.get(cle);
  };
  const base = () => une("base", async () => {
    const [reservations, dossiers, partenaires] = await Promise.all([ctx.compta.reservations(e.id), ctx.compta.dossiers(e.id), acces.partenaires ? ctx.compta.partenaires(e.id) : []]);
    return { reservations, dossiers, parDossier: parCle(dossiers), ecartees: new Set(dossiers.filter((d) => d.annule).map((d) => d.id)), partenaires: parCle(partenaires) };
  });
  const netsNotes = () => une("netsNotes", async () => acces.netsVus ? parCle(await ctx.compta.nets(e.id), "reservation_id") : /* @__PURE__ */ new Map());
  return {
    entite: e.id,
    base,
    netsNotes,
    // La ligne privée d'un service, complétée de ce que la banque a sorti pour elle, comme l'écran du dû.
    nets: () => une("nets", async () => {
      if (!acces.netsVus) return () => null;
      const [par, sortis, enAttente] = await Promise.all([netsNotes(), ctx.compta.sortisBanque(e.id), ctx.compta.sortiesEnAttente(e.id)]).catch((err) => {
        throw Object.assign(err, { lectureDuDu: true });
      });
      const carte2 = sortisParNet(sortis);
      const attentes = enAttente ? attentesParNet(enAttente) : null;
      return (r) => netAvecBanque(par.get(r.id) || null, carte2, attentes);
    }),
    clients: async (ids) => {
      const lus = await ctx.compta.clients(e.id, [...new Set(ids.filter(Boolean))]);
      return new Map(lus.map((c) => [c.id, propre([c.prenom, c.nom].filter(Boolean).join(" "), 60)]));
    },
    nomPartenaire: async (id) => {
      const b = await base();
      if (!acces.partenaires) return "partenaire (son accès ne montre pas les noms)";
      return propre((b.partenaires.get(id) || {}).nom, 60) || "Sans partenaire";
    },
    devise: String((e.reglages || {}).devise || "").toUpperCase()
  };
}
var REGLE_CLIENTS = "à ce jour : dossiers acceptés ou avec acompte où il reste à régler chez nous (écran « À encaisser »), sans découpage par mois";
var REGLE_COMMISSIONS = "services payés sur place pas encore soldés (écran « À encaisser »), rattachés au mois du service";
var REGLE_NETS = "services réglés chez nous, net prévu moins payé ou sorti en banque (écran « Dû aux partenaires »), rattachés au mois du service";
async function dusClients(ctx, e, d, { mois = "" } = {}) {
  const b = await d.base();
  const db = { documents: [], paiements: [], clients: [] };
  const resumes = b.dossiers.map((x) => resume(x, db, e.reglages || {}));
  const dus2 = resumes.filter((r) => (r.statut === "accepte" || r.statut === "acompte") && r.reste > 0 && (!mois || moisDe3(r.dossier.date_depart) === mois)).sort((x, y) => String(x.dossier.date_depart || "9999").localeCompare(String(y.dossier.date_depart || "9999")) || y.reste - x.reste);
  const rembourser = resumes.filter((r) => aRendreAuClient(r) > 0);
  const parDevise = groupes(dus2, (r) => String(r.devise || d.devise).toUpperCase());
  const noms = await d.clients([...dus2.slice(0, LIGNES_MAX), ...rembourser.slice(0, LIGNES_MAX)].map((r) => r.dossier.client_id));
  const ligne = (r, montant) => ({ client: noms.get(r.dossier.client_id) || "", dossier: r.dossier.ref || "", ...r.dossier.date_depart ? { depart: r.dossier.date_depart } : {}, ...montant, devise: String(r.devise || d.devise).toUpperCase(), lien: lienEcran(`#/dossier/${r.dossier.id}`, e.id) });
  return {
    regle: mois ? `à ce jour, dossiers qui partent en ${mois} où il reste à régler chez nous` : REGLE_CLIENTS,
    totaux: [...parDevise].map(([devise2, l]) => ({ devise: devise2, reste: total(l, (r) => r.reste), dossiers: l.length })),
    lignes: dus2.slice(0, LIGNES_MAX).map((r) => ligne(r, { reste: r.reste })),
    ...dus2.length > LIGNES_MAX ? { liste_coupee: `${LIGNES_MAX} dossiers montrés sur ${dus2.length} ; les totaux comptent tout.` } : {},
    ...rembourser.length ? { a_rembourser_aux_clients: rembourser.slice(0, LIGNES_MAX).map((r) => ligne(r, { a_rembourser: aRendreAuClient(r) })) } : {},
    lien: lienEcran("#/encaisser", e.id)
  };
}
async function filtrePartenaire(d, mots2) {
  if (!mots2.length) return () => true;
  const b = await d.base();
  return (id) => contient((b.partenaires.get(id) || {}).nom || "", mots2);
}
async function dusCommissions(ctx, e, d, { mois = "", mots: mots2 = [] } = {}) {
  const [b, netDe] = await Promise.all([d.base(), d.nets()]);
  const garde = await filtrePartenaire(d, mots2);
  const ajd = ctx.aujourdhui;
  const services = b.reservations.filter((r) => (!mois || moisDe3(r.date_service) === mois) && garde(r.partenaire_id));
  const parPartenaire = aRecevoirParPartenaire(services, netDe, { ecartees: b.ecartees, ajd }).filter((p) => p.reste > 0 || p.dossiers.some((x) => x.sansCommission));
  const lignes2 = [];
  for (const p of parPartenaire.slice(0, PARTENAIRES_MAX)) {
    const siens = services.filter((r) => (r.partenaire_id || null) === (p.partenaire_id || null));
    const parMois = [...groupes(siens, (r) => moisDe3(r.date_service) || "sans date")].map(([m, l]) => ({ mois: m, reste: sommeRestes(aRecevoirParPartenaire(l, netDe, { ecartees: b.ecartees, ajd })) })).filter((x) => x.reste > 0).sort((x, y) => x.mois.localeCompare(y.mois));
    lignes2.push({
      partenaire: await d.nomPartenaire(p.partenaire_id),
      reste: p.reste,
      devise: d.devise,
      dossiers: p.dossiers.length,
      ...parMois.length ? { par_mois: parMois.slice(-MOIS_MAX) } : {},
      ...p.dossiers.some((x) => x.aVenir) ? { dont_services_pas_encore_passes: sommeRestes(p.dossiers.filter((x) => x.aVenir)) } : {},
      ...p.dossiers.some((x) => x.partielLe) ? { versement_partiel_deja_recu: true } : {}
    });
  }
  const sansCommission = parPartenaire.reduce((n, p) => n + p.dossiers.reduce((m, x) => m + x.sansCommission, 0), 0);
  return {
    regle: REGLE_COMMISSIONS,
    commission_total: sommeRestes(parPartenaire),
    devise: d.devise,
    par_partenaire: lignes2,
    ...parPartenaire.length > PARTENAIRES_MAX ? { liste_coupee: `${PARTENAIRES_MAX} partenaires montrés sur ${parPartenaire.length} ; le total compte tout.` } : {},
    ...sansCommission ? { services_sans_commission_notee: sansCommission } : {},
    lien: lienEcran("#/encaisser", e.id)
  };
}
async function dusNets(ctx, e, d, { mois = "", mots: mots2 = [] } = {}) {
  const [b, netDe] = await Promise.all([d.base(), d.nets()]);
  const garde = await filtrePartenaire(d, mots2);
  const services = b.reservations.filter((r) => (!mois || moisDe3(r.date_service) === mois) && garde(r.partenaire_id));
  const tableau = duParPartenaire(services, netDe, b.ecartees);
  const dus2 = tableau.filter((g) => g.reste > 0);
  const parPartenaire = [...groupes(dus2, (g) => g.partenaire_id || "")].map(([id, l]) => ({ id, reste: total(l, (g) => g.reste), par_mois: l.map((g) => ({ mois: g.mois === "sans-date" ? "sans date" : g.mois, reste: g.reste })).sort((x, y) => x.mois.localeCompare(y.mois)) })).sort((x, y) => y.reste - x.reste);
  const lignes2 = [];
  for (const p of parPartenaire.slice(0, PARTENAIRES_MAX)) {
    lignes2.push({ partenaire: await d.nomPartenaire(p.id || null), net_reste: p.reste, devise: d.devise, net_par_mois: p.par_mois.slice(-MOIS_MAX).map((x) => ({ mois: x.mois, net_reste: x.reste })) });
  }
  const resteDe = (l) => total(duParPartenaire(l, netDe, b.ecartees), (g) => g.reste);
  const passes = resteDe(services.filter((r) => r.date_service && r.date_service < ctx.aujourdhui));
  const aVenir = resteDe(services.filter((r) => !r.date_service || r.date_service >= ctx.aujourdhui));
  const trop2 = total(tableau, (g) => g.trop);
  const payeSansNet = total(tableau, (g) => g.payeSansNet);
  const sorti = total(tableau, (g) => g.sorti_banque);
  const sansNet = tableau.reduce((n, g) => n + g.sansNet, 0);
  return {
    regle: REGLE_NETS,
    net_total_reste: total(tableau, (g) => g.reste),
    net_reste_services_passes: passes,
    net_reste_services_a_venir: aVenir,
    net_total_prevu: total(tableau, (g) => g.net_prevu),
    net_total_paye: total(tableau, (g) => g.net_paye),
    devise: d.devise,
    par_partenaire: lignes2,
    ...parPartenaire.length > PARTENAIRES_MAX ? { liste_coupee: `${PARTENAIRES_MAX} partenaires montrés sur ${parPartenaire.length} ; les totaux comptent tout.` } : {},
    ...trop2 ? { net_paye_en_trop: trop2 } : {},
    ...payeSansNet ? { net_paye_sans_net_prevu: payeSansNet } : {},
    ...sorti ? { net_sorti_en_banque_pas_note_ici: sorti } : {},
    ...sansNet ? { services_sans_net: sansNet } : {},
    lien: lienEcran("#/du", e.id)
  };
}
var ETATS = Object.freeze(["trouve", "zero_verifie", "introuvable", "plusieurs", "pas_verifiable", "a_regler"]);
async function partenairesNommes(ctx, o, mots2) {
  const noms = /* @__PURE__ */ new Map();
  let visible = false;
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!a.partenaires) continue;
    visible = true;
    for (const p of await ctx.compta.partenaires(e.id)) if (p.nom) noms.set(plat3(p.nom), propre(p.nom, 60));
  }
  const tous = [...noms.values()];
  const trouves = tous.filter((n) => contient(n, mots2));
  const debuts = mots2.map((m) => m.slice(0, 3));
  const proches = trouves.length ? [] : tous.filter((n) => motsDe2(n).some((w) => debuts.some((d) => w.startsWith(d)))).slice(0, 6);
  return { visible, trouves, proches };
}
var PAYER_MOIS = 3;
var MOTS_COMMUNS2 = /* @__PURE__ */ new Set(["tour", "tours", "travel", "boat", "boats", "speed", "lanta", "company", "transfer", "exemple", "service", "services"]);
async function sortiesAVerifier(ctx, o, cibles) {
  const permises = new Map(o.toutes.filter((e) => o.acces(e).banque).map((e) => [e.id, e]));
  if (!permises.size) return { etat: "pas_verifiable", pourquoi: "non vérifiable avec vos droits : la Banque n'est pas visible", sorties: [] };
  const cachees = await ctx.compta.devisesCachees().catch(() => null);
  const entiere = !!cachees && ![...cachees].length;
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false && permises.has(c.entite_id));
  const courant = moisDe3(ctx.aujourdhui);
  const debut = cibles.map((c) => c.depuis || courant).sort()[0];
  const nb2 = Math.max(PAYER_MOIS, (Number(courant.slice(0, 4)) - Number(debut.slice(0, 4))) * 12 + Number(courant.slice(5)) - Number(debut.slice(5)) + 1);
  const periodes = [...Array(Math.min(nb2, MOIS_MAX)).keys()].map((i) => debutMois(`${courant}-01`, -i).slice(0, 7));
  const sorties = [];
  const manquants = [];
  const derniers = [];
  for (const c of comptes) {
    const imports = (await ctx.compta.imports(c.id)).filter((i) => !i.statut || i.statut === "garde");
    const dernier2 = imports.map((i) => i.periode).sort().pop();
    derniers.push({ compte: etiquetteCompte(c), dernier_releve_importe: dernier2 || "aucun" });
    for (const m of periodes) {
      const imp = imports.find((i) => i.periode === m);
      if (!imp || importPartiel(imp)) manquants.push({ compte: etiquetteCompte(c), mois: m, ...imp ? { importe_avant_la_fin_du_mois: true } : {} });
      if (!imp) continue;
      const lu = await ctx.compta.banqueMois(c.id, m);
      for (const x of lu.mouvements || []) {
        if (!(Number(x.montant) < 0) || !["a_expliquer", "propose"].includes(x.statut)) continue;
        const devise2 = String(c.devise || "").toUpperCase();
        const qui = [(x.contrepartie || {}).nom, x.description].filter(Boolean).join(" ");
        const texte2 = plat3(qui);
        const raisons = [];
        for (const cible of cibles) {
          const distinctifs = motsDe2(cible.nom).filter((w) => w.length >= 4 && !MOTS_COMMUNS2.has(w));
          if (distinctifs.some((w) => texte2.includes(w))) raisons.push(`au nom de ${cible.nom}`);
          if (cible.devise === devise2 && cible.montants.some((v) => c25(v) === c25(Math.abs(x.montant)))) raisons.push(`du même montant qu'un dû à ${cible.nom}`);
        }
        if (raisons.length) sorties.push({ date: x.date, montant: Math.abs(Number(x.montant)), devise: devise2, compte: etiquetteCompte(c), ...qui ? { qui: propre(qui, 80) } : {}, ref: refMouvement(x.id), pourquoi: [...new Set(raisons)], lien: lienEcran(adresseBanque({ compteId: c.id, periode: m, onglet: "mouvements" }), c.entite_id) });
      }
    }
  }
  const etat = sorties.length ? "trouve" : nb2 > MOIS_MAX || !entiere || manquants.length || !comptes.length ? "pas_verifiable" : "zero_verifie";
  return {
    etat,
    sorties: sorties.slice(0, 10),
    ...derniers.length ? { banque_lue_jusqu_a: derniers.slice(0, 8) } : {},
    ...sorties.length > 10 ? { liste_coupee: `10 sorties montrées sur ${sorties.length}.` } : {},
    ...manquants.length ? { releves_non_importes: manquants.slice(0, 12) } : {},
    ...!entiere ? { pourquoi: "non vérifiable avec vos droits : tous les comptes ne sont pas visibles" } : !comptes.length ? { pourquoi: "aucun compte bancaire suivi" } : {}
  };
}
var SERVICES_MAX = 25;
async function servicesDus(ctx, d, { mois, mots: mots2 }) {
  const [b, netDe] = await Promise.all([d.base(), d.nets()]);
  const garde = await filtrePartenaire(d, mots2);
  const services = b.reservations.filter((r) => (!mois || moisDe3(r.date_service) === mois) && garde(r.partenaire_id) && r.statut !== "annule" && !b.ecartees.has(r.dossier_id));
  const commissions = aRecevoirParPartenaire(services, netDe, { ecartees: b.ecartees, ajd: ctx.aujourdhui }).flatMap((p) => p.dossiers.map((x) => ({ ...x, partenaire_id: p.partenaire_id }))).filter((x) => x.reste > 0 || x.sansCommission);
  const nets = detailDu(services.filter((r) => !r.paye_sur_place), netDe).filter((l) => Number(l.reste) > 0);
  const noms = await d.clients([...commissions.map((x) => (b.parDossier.get(x.dossier_id) || {}).client_id), ...nets.map((l) => (b.parDossier.get(l.reservation.dossier_id) || {}).client_id)]);
  const ligne = async (dossierId, partenaireId, date, plus) => {
    const dos = b.parDossier.get(dossierId) || {};
    return { partenaire: await d.nomPartenaire(partenaireId), dossier: dos.ref || "", client: noms.get(dos.client_id) || "", ...date ? { date_service: date } : {}, ...plus, devise: d.devise, lien: lienEcran(`#/dossier/${dossierId}`, d.entite) };
  };
  const c = [];
  for (const x of commissions.slice(0, SERVICES_MAX)) c.push(await ligne(x.dossier_id, x.partenaire_id, x.date, { commission_reste: x.reste, ...x.aVenir ? { a_venir: true } : {}, ...x.dejaRecu ? { commission_deja_recue: x.dejaRecu } : {} }));
  const n = [];
  for (const l of nets.slice(0, SERVICES_MAX)) n.push(await ligne(l.reservation.dossier_id, l.reservation.partenaire_id, l.reservation.date_service, { net_reste: Number(l.reste), ...!l.reservation.date_service || l.reservation.date_service >= ctx.aujourdhui ? { a_venir: true } : {} }));
  const coupe = (l) => l.length > SERVICES_MAX ? { liste_coupee: `${SERVICES_MAX} services montrés sur ${l.length} ; les totaux comptent tout.` } : {};
  return { commissions: { lignes: c, ...coupe(commissions) }, nets: { lignes: n, ...coupe(nets) }, montants: nets.map((l) => Number(l.reste)) };
}
async function dossiersDuClient(ctx, o, mots2) {
  const out = [];
  const noms = /* @__PURE__ */ new Set();
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!a.clients) continue;
    const d = donneesDe(ctx, e, a);
    const b = await d.base();
    const clients = await d.clients(b.dossiers.map((x) => x.client_id));
    const siens = b.dossiers.filter((x) => contient(clients.get(x.client_id) || "", mots2));
    if (!siens.length) continue;
    const paiements = await ctx.compta.paiementsDossiers(e.id, siens.map((x) => x.id));
    for (const x of siens) {
      const r = resume(x, { documents: [], paiements: [], clients: [] }, e.reglages || {});
      const devise2 = String(r.devise || d.devise).toUpperCase();
      noms.add(clients.get(x.client_id));
      out.push({
        entreprise: libelleEntreprise(e),
        client: clients.get(x.client_id),
        dossier: x.ref || "",
        ...x.date_depart ? { depart: x.date_depart } : {},
        total_vente: r.total,
        paye_par_le_client: r.recu,
        reste_du_client: r.reste,
        devise: devise2,
        statut: r.statut,
        ...x.annule ? { annule: true } : {},
        versements: paiements.filter((p) => p.dossier_id === x.id).sort((p, q) => String(p.date).localeCompare(String(q.date))).slice(-12).map((p) => ({ date: p.date, montant: Number(p.montant), ...p.moyen ? { moyen: propre(p.moyen, 30) } : {} })),
        lien: lienEcran(`#/dossier/${x.id}`, e.id)
      });
    }
  }
  return { lignes: out, noms: [...noms] };
}
async function dus(entree, ctx) {
  if (entree.mois && !moisValide(entree.mois)) return { resultat: { etat: "introuvable", erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: { etat: "introuvable", ...o.erreur } };
  const motsClient = motsDe2(entree.client);
  if (motsClient.length) {
    if (!o.choisies.some((e) => o.acces(e).clients)) return { resultat: { etat: "pas_verifiable", pourquoi: "non vérifiable avec vos droits : les paiements des clients ne sont pas visibles" } };
    const c = await dossiersDuClient(ctx, o, motsClient);
    if (!c.lignes.length) return { resultat: { etat: "introuvable", conseil: "Aucun client visible ne porte ce nom : ne dis pas qu'il a payé ni qu'il ne doit rien, demande le nom exact ou la référence du dossier." } };
    return { resultat: { etat: c.noms.length > 1 ? "plusieurs" : c.lignes.some((l) => l.reste_du_client > 0) ? "trouve" : "zero_verifie", au: ctx.aujourdhui, ...c.noms.length > 1 ? { clients_trouves: c.noms.slice(0, 10) } : {}, dossiers: c.lignes.slice(0, 20), ...c.lignes.length > 20 ? { liste_coupee: `20 dossiers montrés sur ${c.lignes.length}.` } : {} } };
  }
  const mots2 = motsDe2(entree.partenaire);
  const vue = entree.vue || "";
  let noms = null;
  if (mots2.length) {
    noms = await partenairesNommes(ctx, o, mots2);
    if (!noms.visible) return { resultat: { etat: "pas_verifiable", pourquoi: "non vérifiable avec vos droits : les noms des partenaires ne sont pas visibles" } };
    if (!noms.trouves.length) return { resultat: { etat: "introuvable", erreur: "partenaire_inconnu", proches: noms.proches, conseil: "Aucun partenaire visible ne porte ce nom : ne dis jamais qu'on ne lui doit rien. Demande lequel." } };
  }
  const out = [];
  const cache = [];
  const cibles = /* @__PURE__ */ new Map();
  const aDepartager = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const d = donneesDe(ctx, e, a);
    const bloc2 = { entreprise: libelleEntreprise(e), devise: d.devise };
    if ((!vue || vue === "clients") && a.clients && !mots2.length) {
      bloc2.clients_nous_doivent = await dusClients(ctx, e, d, { mois: entree.mois });
    }
    if ((!vue || vue === "commissions") && a.commissions) {
      const c = await dusCommissions(ctx, e, d, { mois: entree.mois, mots: mots2 });
      if (!mots2.length || c.commission_total || c.services_sans_commission_notee) bloc2.commissions_a_recevoir = c;
    }
    if ((!vue || vue === "nets") && a.nets) {
      const n = await dusNets(ctx, e, d, { mois: entree.mois, mots: mots2 });
      if (!mots2.length || n.net_total_prevu || n.net_total_paye || n.services_sans_net) {
        bloc2.nets_a_payer = n;
        const [base, netDe] = await Promise.all([d.base(), d.nets()]);
        const garde = await filtrePartenaire(d, mots2);
        const siens = base.reservations.filter((r) => (!entree.mois || moisDe3(r.date_service) === entree.mois) && garde(r.partenaire_id) && r.statut !== "annule" && !r.paye_sur_place && !base.ecartees.has(r.dossier_id));
        for (const l of detailDu(siens, netDe).filter((x) => Number(x.reste) > 0)) {
          const nom = await d.nomPartenaire(l.reservation.partenaire_id);
          const k = `${nom}|${d.devise}`;
          const cible = cibles.get(k) || { nom, devise: d.devise, montants: [0], depuis: "" };
          cible.montants[0] = total([cible.montants[0], l.reste]);
          cible.montants.push(Number(l.reste));
          const m = moisDe3(l.reservation.date_service);
          if (m && (!cible.depuis || m < cible.depuis)) cible.depuis = m;
          cibles.set(k, cible);
          if (!payable(l)) aDepartager.push({ entreprise: libelleEntreprise(e), partenaire: nom, dossier: (base.parDossier.get(l.reservation.dossier_id) || {}).ref || "", net_reste: Number(l.reste), devise: d.devise, lien: lienEcran("#/du", e.id) });
        }
      }
    }
    if (mots2.length && (a.commissions || a.nets)) {
      const sv = await servicesDus(ctx, d, { mois: entree.mois, mots: mots2 });
      if (sv.commissions.lignes.length) bloc2.services_commissions = sv.commissions;
      if (sv.nets.lignes.length) bloc2.services_nets = sv.nets;
    }
    if (Object.keys(bloc2).length > 2) out.push(bloc2);
    const manque = [!a.clients && !a.finances && !a.taxi ? "clients" : "", !a.netsVus && a.mode !== "sur_mesure" ? "commissions et nets" : ""].filter(Boolean);
    if (manque.length) cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: manque });
  }
  const plusieurs = !!noms && noms.trouves.length > 1;
  const totaux3 = /* @__PURE__ */ new Map();
  const noter2 = (devise2, cle, montant) => {
    const t = totaux3.get(devise2) || { devise: devise2 };
    t[cle] = total([t[cle] || 0, montant]);
    totaux3.set(devise2, t);
  };
  if (!plusieurs) for (const b of out) {
    for (const t of (b.clients_nous_doivent || {}).totaux || []) noter2(t.devise, "clients_nous_doivent", t.reste);
    if (b.commissions_a_recevoir) noter2(b.devise, "commission_a_recevoir", b.commissions_a_recevoir.commission_total);
    if (b.nets_a_payer) noter2(b.devise, "net_a_payer", b.nets_a_payer.net_total_reste);
  }
  if (plusieurs) {
    for (const b of out) for (const k of ["nets_a_payer", "commissions_a_recevoir"]) if (b[k]) {
      delete b[k].commission_total;
      delete b[k].net_total_reste;
      delete b[k].net_total_prevu;
      delete b[k].net_total_paye;
      delete b[k].net_reste_services_passes;
      delete b[k].net_reste_services_a_venir;
    }
  }
  const verif = cibles.size && (!vue || vue === "nets") ? await sortiesAVerifier(ctx, o, [...cibles.values()]) : null;
  const avant = verif ? verif.etat === "trouve" ? { a_verifier_avant_de_payer: verif, conseil_paiement: "Commence par ces sorties : elles ont peut-être déjà payé. Ne conseille PAS de payer, fais-les expliquer d'abord." } : verif.etat === "pas_verifiable" ? { a_verifier_avant_de_payer: verif, conseil_paiement: "La banque n'a pas pu être vérifiée : dis-le avant de parler de payer, ne conseille pas de payer." } : { sorties_verifiees: verif } : {};
  const rien = !out.length || [...totaux3.values()].every((t) => !t.clients_nous_doivent && !t.commission_a_recevoir && !t.net_a_payer);
  const etat = plusieurs ? "plusieurs" : !out.length && cache.length ? "pas_verifiable" : rien ? cache.length ? "pas_verifiable" : "zero_verifie" : "trouve";
  const enAttente = aDepartager.length ? { a_departager_avant_de_payer: aDepartager.slice(0, 10), conseil_paiement: "Une sortie en banque est déjà rattachée à ces services et attend une réponse dans « Dû aux partenaires » : ne conseille PAS de payer avant." } : {};
  return { resultat: { ...avant, ...enAttente, etat, ...noms ? { partenaires_trouves: noms.trouves } : {}, au: ctx.aujourdhui, ...entree.mois ? { mois_des_services: entree.mois } : {}, entreprises: out, ...plusieurs ? {} : { totaux_par_devise: [...totaux3.values()] }, ...cache.length ? { acces_limite: cache } : {}, ...out.length ? {} : { conseil: "Rien de visible pour son accès : dis-le simplement, sans rien deviner." } } };
}
var etiquetteCompte = (c) => {
  const fin = String(c.numero || "").replace(/\D/g, "").slice(-4);
  return `${propre(c.libelle || c.banque || "Compte", 40)}${fin ? ` …${fin}` : ""}`;
};
async function banqueDe(ctx, o, mois) {
  const permises = new Map(o.toutes.filter((e) => o.acces(e).banque).map((e) => [e.id, e]));
  if (!permises.size) return [];
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false && permises.has(c.entite_id) && o.choisies.some((e) => e.id === c.entite_id));
  const out = [];
  for (const c of comptes) {
    const e = permises.get(c.entite_id);
    const m = await ctx.compta.banqueMois(c.id, mois);
    const base = { entreprise: libelleEntreprise(e), compte: etiquetteCompte(c), devise: String(c.devise || "").toUpperCase(), releve_importe: !!m.imp, lien: lienEcran(adresseBanque({ compteId: c.id, periode: mois, onglet: "mouvements" }), e.id) };
    if (!m.imp) {
      const sans = (m.depenses || []).length ? syntheseMois(m) : null;
      out.push({ ...base, entite: e.id, ...sans && sans.categories.length ? { depenses_par_categorie: sans.categories.map((x) => ({ categorie: propre(x.libelle, 60), montant: x.total, ...x.especes ? { dont_especes: x.especes } : {} })), depenses_sans_piece: sans.categories.reduce((n, x) => n + x.sans_piece, 0), depenses_regle: "sans relevé importé : les virements ne sont pas comptés" } : {} });
      continue;
    }
    const s = syntheseMois(m);
    const proposes = (m.mouvements || []).filter((x) => x.statut === "propose").length;
    const sansPiece = s.categories.reduce((n, x) => n + x.sans_piece, 0);
    out.push({
      ...base,
      entite: e.id,
      solde_debut: s.solde_debut,
      solde_fin: s.solde_fin,
      entrees: s.entrees,
      sorties: s.sorties,
      reste_a_expliquer: { mouvements: s.restant, montant: s.montant_restant },
      dont_propositions_a_valider: proposes,
      explique_par_nature: Object.entries(s.parType).map(([k, v]) => ({ nature: TYPES_PART[k] || k, montant: v })),
      depenses_par_categorie: s.categories.map((x) => ({ categorie: propre(x.libelle, 60), montant: x.total, ...x.especes ? { dont_especes: x.especes } : {} })),
      depenses_sans_piece: sansPiece
    });
  }
  return out;
}
var sansEntite = ({ entite: _e, ...x }) => x;
function periodeDuMois(mois, aujourdhui) {
  const du = `${mois}-01`;
  const au = moisDe3(aujourdhui) === mois ? aujourdhui : finDeMois(du);
  return { du, au, comparaison: periodeComparee(du, au, "prec"), en_cours: moisDe3(aujourdhui) === mois, a_venir: du > aujourdhui };
}
var MESURES_MOIS = [
  ["revenu", "revenu", "encaissé chez nous, moins les nets payés, plus les commissions reçues (écran Statistiques) ; ni les dépenses ni les salaires ne sont enlevés"],
  ["marge", "marge_des_services", "services de la période d'après leur date : vente moins net, ou commission attendue (écran Statistiques)"],
  ["marge_inconnue", "services_a_marge_inconnue", "prix de vente des services dont le net ou la commission n'est pas saisi : leur marge n'est pas comptée"],
  ["vendu", "ventes", "date de la facture, sinon de l'acceptation ou du devis (écran Statistiques)"],
  ["encaisse", "encaisse_des_clients", "date du paiement du client"],
  ["commission_recue", "commission_recue", "commissions soldées, comptées en entier à la date du solde ; un versement partiel n'y est pas encore"],
  ["commission_prevue", "commission_prevue_des_services", "date du service"],
  ["net_paye", "net_paye", "nets comptés en entier à la date du dernier paiement"]
];
async function statsDe(ctx, e, periode) {
  const faits = await ctx.compta.faits(e.id, periode.comparaison[0], periode.au, ctx.aujourdhui);
  const entreprise = faits.devise_defaut || (e.reglages || {}).devise || "";
  const tous = { ...faits, devise_defaut: entreprise, ...Object.fromEntries(["dossiers", "paiements", "reservations"].map((k) => [k, (faits[k] || []).map((x) => x.devise ? x : { ...x, devise: entreprise })])) };
  const brutes = new Set(["dossiers", "paiements", "reservations"].flatMap((k) => tous[k].map((x) => x.devise)));
  if (brutes.size && entreprise) brutes.add(entreprise);
  const out = [];
  for (const brute of brutes) {
    const ctxS = { du: periode.du, au: periode.au, jour: ctx.aujourdhui, devise: brute };
    const bloc2 = { devise: String(brute || "").toUpperCase() };
    let quelque = false;
    for (const [mesure, cle, regle] of MESURES_MOIS) {
      if (!faits.nets && /commission|net|marge|revenu/.test(mesure)) continue;
      const actuel = valeur(mesure, tous, ctxS);
      const avant = valeur(mesure, tous, { ...ctxS, du: periode.comparaison[0], au: periode.comparaison[1] });
      const v = variation(actuel.montant, avant.montant);
      if (actuel.nombre || avant.nombre) quelque = true;
      bloc2[cle] = { montant: actuel.montant, periode_comparee: avant.montant, ecart: v.delta, ...v.pct === null ? {} : { ecart_pct: v.pct }, regle };
    }
    if (quelque) out.push(bloc2);
  }
  return out;
}
async function partielsPasComptes(d, periode) {
  const notes = await d.netsNotes();
  const l = [...notes.values()].filter((n) => !n.commission_recue_le && n.commission_partielle_le >= periode.du && n.commission_partielle_le <= periode.au && Number(n.commission_recue) > 0);
  return l.length ? { montant: total(l, (n) => n.commission_recue), devise: d.devise, services: l.length } : null;
}
async function pointDeLAnnee(annee, entree, ctx) {
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: { etat: "introuvable", ...o.erreur } };
  const du = `${annee}-01-01`;
  if (du > ctx.aujourdhui) return { resultat: { etat: "introuvable", erreur: "mois_a_venir" } };
  const au = ctx.aujourdhui.startsWith(annee) ? ctx.aujourdhui : `${annee}-12-31`;
  const periode = { du, au, comparaison: periodeComparee(du, au, "an") };
  const entreprises = [];
  const cache = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!a.stats) {
      cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: ["chiffres des Statistiques"] });
      continue;
    }
    const d = donneesDe(ctx, e, a);
    const chiffres2 = await statsDe(ctx, e, periode);
    const partiels = a.netsVus ? await partielsPasComptes(d, periode) : null;
    if (chiffres2.length) entreprises.push({ entreprise: libelleEntreprise(e), chiffres: chiffres2, ...partiels ? { commissions_recues_en_partie_pas_dans_ces_chiffres: partiels } : {}, lien: lienEcran("#/analyses", e.id) });
  }
  return { resultat: { etat: entreprises.length ? "trouve" : cache.length ? "pas_verifiable" : "zero_verifie", annee, periode: `du ${jjmmaaaa(du)} au ${jjmmaaaa(au)}`, comparee_a: `du ${jjmmaaaa(periode.comparaison[0])} au ${jjmmaaaa(periode.comparaison[1])}`, entreprises, ...cache.length ? { acces_limite: cache } : {} } };
}
async function pointDuMois(entree, ctx) {
  const mois = entree.mois || moisDe3(ctx.aujourdhui);
  if (/^20\d{2}$/.test(mois)) return pointDeLAnnee(mois, entree, ctx);
  if (!moisValide(mois)) return { resultat: { etat: "introuvable", erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM, une année AAAA." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  const periode = periodeDuMois(mois, ctx.aujourdhui);
  if (periode.a_venir) return { resultat: { erreur: "mois_a_venir", conseil: `Le mois ${mois} n'a pas commencé : pour ce qui est attendu, utilise compta_dus avec ce mois.` } };
  const avant = moisPrecedent(mois);
  const [banque, banqueAvant] = await Promise.all([banqueDe(ctx, o, mois), banqueDe(ctx, o, avant)]);
  const entreprises = [];
  const cache = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const d = donneesDe(ctx, e, a);
    const bloc2 = { entreprise: libelleEntreprise(e), devise: d.devise };
    if (a.stats) {
      const s = await statsDe(ctx, e, periode);
      if (s.length) {
        bloc2.chiffres = s;
        bloc2.lien_statistiques = lienEcran("#/analyses", e.id);
        const partiels = a.netsVus ? await partielsPasComptes(d, periode) : null;
        if (partiels) bloc2.commissions_recues_en_partie_pas_dans_ces_chiffres = partiels;
      }
    }
    if (a.commissions) {
      const c = await dusCommissions(ctx, e, d, { mois });
      if (c.commission_total || c.services_sans_commission_notee) bloc2.commission_encore_a_recevoir_sur_les_services_du_mois = { commission_reste: c.commission_total, regle: c.regle, lien: c.lien, ...c.services_sans_commission_notee ? { services_sans_commission_notee: c.services_sans_commission_notee } : {} };
    }
    if (a.nets) {
      const n = await dusNets(ctx, e, d, { mois });
      if (n.net_total_prevu || n.net_total_paye || n.services_sans_net) bloc2.net_encore_a_payer_sur_les_services_du_mois = { net_reste: n.net_total_reste, net_prevu: n.net_total_prevu, net_paye: n.net_total_paye, regle: n.regle, lien: n.lien, ...n.services_sans_net ? { services_sans_net: n.services_sans_net } : {} };
    }
    if (Object.keys(bloc2).length > 2) entreprises.push(bloc2);
    if (!a.stats || !a.netsVus && a.mode !== "sur_mesure") cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: [!a.stats ? "ventes et encaissements" : "", !a.netsVus && a.mode !== "sur_mesure" ? "commissions et nets" : ""].filter(Boolean) });
  }
  const comptes = banque.map((c) => {
    const p = banqueAvant.find((x) => x.entite === c.entite && x.compte === c.compte);
    return sansEntite({ ...c, ...p && p.releve_importe ? { mois_precedent_entier: { entrees: p.entrees, sorties: p.sorties, mouvements_a_expliquer: p.reste_a_expliquer.mouvements } } : { mois_precedent_entier: "relevé non importé" } });
  });
  const questions = await partieConstats(ctx, o, mois);
  const sansReleve = comptes.filter((c) => !c.releve_importe).map((c) => c.compte);
  return {
    resultat: {
      etat: !entreprises.length && !comptes.length ? cache.length ? "pas_verifiable" : "zero_verifie" : sansReleve.length || cache.length ? "pas_verifiable" : "trouve",
      ...sansReleve.length ? { releves_non_importes: sansReleve.map((compte) => ({ compte, mois })) } : {},
      ...questions,
      mois,
      periode: `du ${jjmmaaaa(periode.du)} au ${jjmmaaaa(periode.au)}${periode.en_cours ? " (mois en cours)" : ""}`,
      comparee_a: `du ${jjmmaaaa(periode.comparaison[0])} au ${jjmmaaaa(periode.comparaison[1])}`,
      ...comptes.length ? { banque: { regle: "date du mouvement sur le relevé ; un compte rangé sous une entreprise peut recevoir ou payer pour une autre", comptes } } : {},
      entreprises,
      ...cache.length ? { acces_limite: cache } : {},
      ...entreprises.length || comptes.length ? {} : { conseil: "Aucune donnée visible pour ce mois avec son accès : dis-le simplement." }
    }
  };
}
var CONSTATS_MAX = 8;
var jourPlus = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
var essayer = async (f) => {
  try {
    return { valeur: await f(), erreur: null };
  } catch (err) {
    return { valeur: null, erreur: String(err && err.message || err).slice(0, 120) };
  }
};
async function ongletsEt(ctx, o, e) {
  const a = o.acces(e);
  const onglets = ongletsDe({ permissions: e.permissions || [], reglages: e.reglages || {}, publieSite: e.publie_site, options: o.options, voitTout: e.voit_tout === true }).filter((x) => x !== "banque");
  if (a.banque) onglets.unshift("banque");
  return onglets;
}
async function contexteDe2(ctx, o, e) {
  const a = o.acces(e);
  const d = donneesDe(ctx, e, a);
  const b = await d.base();
  const notes = await d.netsNotes();
  const perms = new Set(e.permissions || []);
  const reglages = e.reglages || {};
  const contexte = { reglages, publieSite: e.publie_site, options: o.options };
  const ids = [...new Set(b.dossiers.map((x) => x.client_id).filter(Boolean))];
  const clients = new Map((a.finances ? await ctx.compta.clients(e.id, ids) : []).map((c) => [c.id, c]));
  const premier = /* @__PURE__ */ new Map();
  for (const r of b.reservations) if (r.date_service && r.statut !== "annule" && (!premier.has(r.dossier_id) || r.date_service < premier.get(r.dossier_id))) premier.set(r.dossier_id, r.date_service);
  const resumes = () => b.dossiers.map((x) => ({ ...resume(x, { documents: [], paiements: [], clients: [] }, reglages), depart: x.date_depart || premier.get(x.id) || null }));
  return {
    id: e.id,
    nom: () => libelleEntreprise(e),
    db: { reservations: b.reservations, partenaires: [...b.partenaires.values()] },
    devise: () => d.devise,
    reglages: () => reglages,
    netDe: (r) => notes.get(r.id) || null,
    dossiersAnnules: () => b.ecartees,
    dossierDe: (id) => b.parDossier.get(id) || null,
    clientDe: (id) => clients.get(id) || null,
    moduleActif: (n) => moduleAllume(n, contexte),
    peut: (c) => perms.has(c),
    voitNets: () => perms.has("partenaires.nets"),
    modeTaxi: () => estTaxi(reglages),
    modeExcursions: () => fonctionnementDe(reglages) !== "sur_mesure",
    resumes
  };
}
var MOIS_DE_CLOTURE = /* @__PURE__ */ new WeakMap();
async function cloturePour(ctx, o, mois) {
  let parMois = MOIS_DE_CLOTURE.get(o);
  if (!parMois) MOIS_DE_CLOTURE.set(o, parMois = /* @__PURE__ */ new Map());
  if (parMois.has(mois)) return parMois.get(mois);
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false);
  const tous = await Promise.all(o.toutes.map(async (e) => ({ id: e.id, onglets: await ongletsEt(ctx, o, e) })));
  const contextes = new Map(await Promise.all(o.toutes.map(async (e) => [e.id, await contexteDe2(ctx, o, e)])));
  const contexte = (id) => contextes.get(id);
  const avec = (onglet) => tous.filter((x) => x.onglets.includes(onglet));
  const parEntreprise = async (liste, f) => new Map(await Promise.all(liste.map(async (x) => [x.id, await essayer(() => f(x.id))])));
  const banque = avec("banque").length > 0;
  const lisibles = comptes.filter((c) => o.toutes.some((e) => e.id === c.entite_id && o.acces(e).banque));
  const [lus, parts, cachees, preparer, factures, releves, salaires, sortis] = await Promise.all([
    banque ? essayer(async () => Promise.all(lisibles.map(async (compte) => ({ compte, ...await essayer(() => ctx.compta.banqueMois(compte.id, mois)) })))) : { valeur: [] },
    banque ? essayer(() => ctx.compta.partsFiches()) : { valeur: [] },
    // Sans droit Banque, rien n'est vérifiable (comme l'écran, R477-04).
    banque ? essayer(() => ctx.compta.devisesCachees()) : { valeur: null },
    avec("fiduciaire").length ? essayer(() => ctx.compta.aPreparer()) : { valeur: [] },
    avec("fiduciaire").length ? essayer(async () => (await Promise.all(avec("fiduciaire").map((x) => ctx.compta.factures(x.id)))).flatMap((l) => l || [])) : { valeur: [] },
    parEntreprise(avec("releves"), async (id) => {
      const [lignes2, versions] = await Promise.all([ctx.compta.releveLignes(id, mois), ctx.compta.releveVersions(id, mois)]);
      return versions === null ? null : relevesDuMois(lignes2, versions);
    }),
    parEntreprise(avec("salaires"), (id) => ctx.compta.paie(id)),
    parEntreprise(avec("du"), (id) => ctx.compta.sortisBanque(id))
  ]);
  const devises = cachees.valeur ? new Set([...cachees.valeur].map((x) => String(x).toUpperCase())) : null;
  const d = { mois, ajd: ctx.aujourdhui, acces: tous, tous, banque, comptes: lus, parts: parts.erreur ? parts : { ...parts, erreur: cachees.erreur || null }, cachees: devises, preparer, factures, releves, salaires, sortis };
  const lecteurs = {
    banqueMois: (id, m) => ctx.compta.banqueMois(id, m),
    banquePartsFiches: () => ctx.compta.partsFiches(),
    banqueContreparties: () => ctx.compta.contreparties(),
    banquePartsDisparues: () => ctx.compta.disparues(),
    comptaReponses: (ids) => ctx.compta.reponses(ids),
    paiementsPeriode: ({ entiteId, du, au }) => ctx.compta.paiements(entiteId, du, au)
  };
  const questions = banque ? await lireQuestions(d, lecteurs, contexte) : null;
  const reglee = regleeSelon(questions);
  const bilan = { plusTard: 0, nonVerifiable: null };
  const entreprises = new Map(tous.map((x) => [x.id, etapesEntreprise({ a: x, cx: contexte(x.id), d, mois, ajd: ctx.aujourdhui, questions, reglee, contexte, bilan })]));
  const r = { d, comptes, tous, contexte, entreprises, questions, bilan, tousLesComptes: banque && !!devises && devises.size === 0 };
  parMois.set(mois, r);
  return r;
}
var VERIFIE = {
  introuvable: N_("les relevés importés couvrent la date et aucun mouvement n'est rattaché à cette fiche"),
  facture_introuvable: N_("les relevés importés couvrent la date, aucun mouvement n'est rattaché à cette fiche et une facture existe déjà"),
  montant: N_("la somme rattachée en banque diffère du montant noté"),
  attendue: N_("rien n'est noté sur la fiche et les relevés importés couvrent la période"),
  mouvement: N_("rien n'est noté sur la fiche et les relevés importés couvrent la période"),
  pas_note: N_("la banque montre de l'argent rattaché à ce service et rien n'est noté sur la fiche"),
  moyen: N_("aucun moyen de paiement n'est noté sur la fiche"),
  doublon: N_("deux saisies identiques dans le dossier"),
  disparue: N_("le mouvement est rattaché à un service ou un paiement supprimé"),
  facture_orpheline: N_("la facture existe et son dossier a été supprimé")
};
function remplirConstat(t) {
  const valeurDe = (v) => {
    if (v && typeof v === "object" && "montant" in v) return formatMontant(v.montant, String(v.devise || "").toUpperCase());
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""))) return jjmmaaaa(v);
    return propre(String(v ?? ""), 120);
  };
  const vars = Object.fromEntries(Object.entries(t && t.vars || {}).map(([k, v]) => [k, valeurDe(v)]));
  return t && t.texte ? tr(t.texte, vars) : "";
}
var lienMouvement = (m) => lienEcran(adresseBanque({ compteId: m.compte_id, periode: m.periode, onglet: "mouvements" }), m.compte_entite_id);
async function unConstat(ctx, o, r, c) {
  const e = o.toutes.find((x) => x.id === c.entite_id);
  const a = o.acces(e);
  const cx = r.contexte(c.entite_id);
  const dossiers = [...new Set((c.fiches || []).map((f) => (cx.dossierDe(f.dossier_id) || {}).ref).filter(Boolean))];
  const partenaire = c.partenaire_id && a.partenaires ? propre((cx.db.partenaires.find((p) => p.id === c.partenaire_id) || {}).nom, 60) : "";
  const lienDe = (s) => s.code === "rattacher" && (s.mouvements || []).length ? lienMouvement(s.mouvements[0]) : "";
  const preuve = (c.solutions || []).some((s) => s.principal);
  const piste2 = (c.solutions || []).some((s) => s.code === "rattacher");
  const premier = (c.solutions || []).map(lienDe).find(Boolean);
  return {
    ref: refQuestion(r.d.mois, c.id),
    entreprise: libelleEntreprise(e),
    montant: c.montant,
    devise: String(c.devise || cx.devise()).toUpperCase(),
    ...dossiers.length ? { dossier: dossiers.slice(0, 5).join(", ") } : {},
    ...partenaire ? { partenaire } : {},
    constat: remplirConstat(c.pourquoi),
    verifie: VERIFIE[c.type] ? tr(VERIFIE[c.type]) : "",
    ...preuve ? { suppose: tr("rien : la preuve est complète, il reste à la valider") } : piste2 ? { suppose: tr("que le mouvement proposé est bien celui de cette fiche : possible, pas prouvé") } : {},
    solutions: (c.solutions || []).slice(0, 5).map((s, i) => ({ rang: i + 1, proposition: remplirConstat(s.titre), ...s.raison ? { raison: remplirConstat(s.raison) } : {}, ...s.principal ? { preuve_complete: true } : {}, ...lienDe(s) ? { lien: lienDe(s) } : {} })),
    lien: premier || ((c.fiches || [])[0] && c.fiches[0].dossier_id ? lienEcran(`#/dossier/${c.fiches[0].dossier_id}`, c.entite_id) : lienEcran("#/encaisser", c.entite_id))
  };
}
function nonVerifiables(r, o) {
  const q = r.questions;
  if (!o.toutes.some((e) => o.acces(e).banque)) return [tr("Non vérifiable avec vos droits.")];
  if (!q || q.erreur) return ["La recherche des montants introuvables en banque a échoué : rien n'est affirmé."];
  const out = (q.bloques || []).map((b) => b.droits ? tr("Non vérifiable avec vos droits : un compte en {devise} peut être rangé sous une entreprise que vous ne voyez pas.", { devise: b.devise }) : `${b.compte ? etiquetteCompte(b.compte) : "Un compte"} : relevé pas importé, pas lu ou incomplet, rien n'est affirmé à son sujet.`);
  if (!r.d.cachees && !out.length) out.push(tr("Non vérifiable avec vos droits."));
  return [...new Set(out)];
}
async function constatsDuMois(ctx, o, mois) {
  const r = await cloturePour(ctx, o, mois);
  const visees = new Set(o.choisies.map((e) => e.id));
  const bruts = (r.questions && r.questions.constats || []).filter((c) => visees.has(c.entite_id));
  const liste = [];
  for (const c of bruts.slice(0, CONSTATS_MAX)) liste.push(await unConstat(ctx, o, r, c));
  return { liste, bruts, non_verifiable: nonVerifiables(r, o), plus_tard: (r.questions && r.questions.plusTard || []).filter((l) => visees.has(l.entite_id)).length };
}
async function partieConstats(ctx, o, mois) {
  const r = await constatsDuMois(ctx, o, mois);
  return {
    ...r.liste.length ? { constats: r.liste, total_constats: r.bruts.length, comment_en_parler: "Réponds d'abord à la question posée. Ces constats ne viennent ensuite que si elle demande où en est le mois, si c'est bon ou ce qui manque : un seul, ce qui est vérifié, ce qui est supposé, les solutions dans l'ordre, puis UNE question courte. Rien n'est fait." } : {},
    ...r.non_verifiable.length ? { controles_banque_non_faits: r.non_verifiable } : {},
    ...r.plus_tard ? { montants_a_verifier_plus_tard: r.plus_tard } : {}
  };
}
async function questionsLiees(lignes2, ctx) {
  const o = await ouvrir(ctx, "");
  const refs = new Set(lignes2.map((l) => l.ref));
  const mois = [...new Set(lignes2.flatMap((l) => l.date ? [moisDe3(l.date), moisPrecedent(moisDe3(l.date))] : []))].slice(0, 3);
  const liees = [];
  const vus = /* @__PURE__ */ new Set();
  for (const m of mois) {
    const r = await constatsDuMois(ctx, o, m);
    for (let i = 0; i < r.liste.length; i++) {
      const c = r.bruts[i];
      if (!vus.has(c.id) && (c.solutions || []).some((x) => (x.mouvements || []).some((y) => refs.has(refMouvement(y.mouvement_id))))) {
        vus.add(c.id);
        liees.push(r.liste[i]);
      }
    }
  }
  return { liste: liees.slice(0, 3) };
}
var manqueTexte = (codes, net = null, devise2 = "", reste = null) => {
  const r = reste ?? (net ? resteNet(net.net_prevu, net.net_paye) : 0);
  return (codes || []).map((c) => texteManque(c, r > 0 ? formatMontant(r, devise2) : null, netAZero(net)));
};
var queFaireARevoir = (codes) => {
  const m = codes || [];
  if (m.length === 1 && m[0] === "client_non_solde") return "Déjà facturé et le client n'a pas tout payé dans ce dossier : pas d'avoir pour l'instant. Encaisser le reste, l'écran dira ensuite s'il faut un complément ou un avoir.";
  if (m.some((x) => x === "prestataire_partiel" || x === "prestataire_non_paye")) return "Déjà facturé mais le prestataire n'est pas noté payé en entier : noter le paiement ou corriger le net prévu dans le dossier. L'écran dira ensuite s'il faut un complément ou un avoir.";
  return "Déjà facturé mais le calcul ne dit plus ce qui revient à l'agence : corriger la réservation ou ses montants, un avoir se proposera ensuite.";
};
var ETATS_RELEVE = { a_preparer: "à préparer", prepare: "préparé, pas envoyé", perime: "préparé mais les données ont changé : à préparer de nouveau", envoye: "envoyé", modifie: "modifié depuis l'envoi", sans_partenaire: "services sans prestataire" };
async function fiduciaireDe(ctx, e, a, d, mois, rows) {
  const dev = d.devise;
  const siennes = rows.filter((r) => r.entite_id === e.id);
  const emettre = siennes.filter((r) => r.type);
  const revoir = siennes.filter((r) => r.a_revoir && !r.type);
  const notes = await d.netsNotes();
  const ligne = (r) => ({
    service: propre(r.libelle, 160),
    ...r.type ? { a_emettre: r.type === "avoir" ? "avoir" : "facture", montant: Number(r.montant), devise: String(r.devise || dev).toUpperCase() } : { montant_deja_facture: Number(r.deja_facture), devise: String(r.devise || dev).toUpperCase() },
    a: propre(r.destinataire_nom, 60),
    ...r.date_service ? { date_service: r.date_service } : {},
    ...r.date_cible ? { recu_le: r.date_cible } : {},
    ...(r.manque || []).length ? { pourquoi: manqueTexte(r.manque, notes.get(r.reservation_id) || null, String(r.devise || dev).toUpperCase()) } : {},
    ...r.a_revoir && !r.type ? { que_faire: queFaireARevoir(r.manque) } : {}
  });
  const sommeType = (type) => [...groupes(emettre.filter((r) => r.type === type), (r) => String(r.devise || dev).toUpperCase())].map(([devise2, l]) => ({ devise: devise2, nombre: l.length, montant: total(l, (r) => r.montant) }));
  const bloc2 = {
    a_emettre: {
      regle: "à ce jour, tous mois confondus (écran « Fiduciaire ») : dès qu'une commission est reçue, ou qu'un service chez nous est payé par le client et au partenaire",
      factures: sommeType("facture"),
      avoirs: sommeType("avoir"),
      ...couper(emettre.map(ligne), LIGNES_MAX),
      lien: lienEcran("#/fiduciaire", e.id)
    },
    ...revoir.length ? { a_revoir: couper(revoir.map(ligne), LIGNES_MAX) } : {}
  };
  const factures = await ctx.compta.factures(e.id);
  if (factures) {
    const duMois = factures.filter((f) => moisDe3(f.date_facture) === mois);
    const pasEnvoyees = factures.filter((f) => !f.envoyee_le);
    const somme5 = (l) => [...groupes(l, (f) => String(f.devise || dev).toUpperCase())].map(([devise2, x]) => ({ devise: devise2, nombre: x.length, montant: total(x, (f) => f.montant) }));
    bloc2.factures_emises_dans_le_mois = { regle: "date de la facture (un service d'un mois peut être facturé un autre mois)", totaux: somme5(duMois) };
    bloc2.factures_pas_encore_envoyees = { totaux: somme5(pasEnvoyees), ...couper(pasEnvoyees.map((f) => ({ numero: f.numero, montant: Number(f.montant), devise: String(f.devise || dev).toUpperCase(), date: f.date_facture, a: propre((f.destinataire || {}).nom, 60) })), LIGNES_MAX) };
  }
  if (!a.releves) bloc2.releves_eteints = "relevés par partenaire éteints ou non visibles : les services pas encore facturables ne sont pas listés";
  if (a.releves) {
    const [lignes2, versions] = await Promise.all([ctx.compta.releveLignes(e.id, mois), ctx.compta.releveVersions(e.id, mois)]);
    if (versions !== null) {
      const releves = relevesDuMois(lignes2, versions);
      bloc2.releves_par_partenaire = {
        regle: "services du mois d'après leur date (écran « Relevés par partenaire »)",
        ...couper(
          releves.map((r) => ({
            partenaire: propre(r.nom, 60) || "Sans prestataire",
            etat: ETATS_RELEVE[r.etat.code] || r.etat.code,
            services: r.totaux.services,
            commission_recue: r.totaux.entrees,
            net_paye: r.totaux.sorties,
            net_solde_du_releve: r.totaux.solde,
            ...r.totaux.reste_commission ? { commission_pas_encore_recue: r.totaux.reste_commission } : {},
            ...r.totaux.reste_net ? { net_pas_encore_paye: r.totaux.reste_net } : {},
            ...r.etat.envoyee ? { envoye_le: String(r.etat.envoyee.envoye_le).slice(0, 10) } : {},
            ...r.etat.changements && r.etat.changements.length ? { changements_depuis: r.etat.changements.length } : {},
            devise: dev,
            lien: lienEcran(`#/fiduciaire/releves/${mois}${/^[0-9a-f-]{36}$/i.test(r.cle) ? `/${r.cle}` : ""}`, e.id)
          })),
          LIGNES_MAX
        )
      };
      const bloques = releves.flatMap((r) => r.lignes.filter((l) => l.origine === "service" && l.manque && l.manque.length && !l.annule).map((l) => ({ service: propre(l.libelle, 100), dossier: l.dossier, partenaire: propre(r.nom, 60), ...l.date_service ? { date_service: l.date_service } : {}, pourquoi: manqueTexte(l.manque, l, dev, l.reste_net) })));
      const parRaison = [...groupes(releves.flatMap((r) => r.lignes.filter((l) => l.origine === "service" && !l.annule).flatMap((l) => l.manque || [])), (x) => x)].map(([code, l]) => ({ raison: texteManque(code), services: l.length }));
      bloc2.pas_encore_facturable = { regle: "services du mois (date du service) dont le calcul de la facture manque de quelque chose", par_raison: parRaison, ...couper(bloques, LIGNES_MAX) };
    }
  }
  return bloc2;
}
async function fiduciaire(entree, ctx) {
  const mois = entree.mois || moisPrecedent(moisDe3(ctx.aujourdhui));
  if (!moisValide(mois)) return { resultat: { erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  const concernees = o.choisies.filter((e) => o.acces(e).preparer);
  const eteintes = o.choisies.filter((e) => !o.acces(e).fiduciaire).map(libelleEntreprise);
  const cachees = o.choisies.filter((e) => o.acces(e).fiduciaire && !o.acces(e).preparer).map(libelleEntreprise);
  if (!concernees.length) return { resultat: { mois, entreprises: [], fiduciaire_eteinte: eteintes, conseil: "Aucune entreprise où la fiduciaire est allumée et visible pour son accès : dis-le simplement." } };
  const rows = await ctx.compta.aPreparer();
  const entreprises = [];
  for (const e of concernees) {
    const a = o.acces(e);
    entreprises.push({ entreprise: libelleEntreprise(e), ...await fiduciaireDe(ctx, e, a, donneesDe(ctx, e, a), mois, rows) });
  }
  return { resultat: { mois, entreprises, ...eteintes.length ? { fiduciaire_eteinte: eteintes } : {}, ...cachees.length ? { non_visible: cachees.map((e) => `${e} : non vérifiable avec vos droits`) } : {} } };
}
var ONGLET_ETAPE = { clients: "#/encaisser", commissions: "#/encaisser", du: "#/du", factures: "#/fiduciaire", envoi: "#/fiduciaire" };
function lienEtape(x, e, mois) {
  if (x.compte) return lienEcran(adresseBanque({ compteId: x.compte.id, periode: mois, onglet: "mouvements" }), e.id);
  if (x.cle === "releves") return lienEcran(`#/fiduciaire/releves/${mois}`, e.id);
  if (x.cle === "services" || x.cle === "sans_date") {
    const l = (x.lignes || [])[0] || {};
    const dossier = l.reservation ? l.reservation.dossier_id : l.dossier && l.dossier.id;
    return dossier ? lienEcran(`#/dossier/${dossier}`, e.id) : "";
  }
  return ONGLET_ETAPE[x.cle] ? lienEcran(ONGLET_ETAPE[x.cle], e.id) : "";
}
var parDeviseMontants = (montants) => [...groupes((montants || []).filter((m) => Number(m.montant)), (m) => String(m.devise || "").toUpperCase())].map(([devise2, l]) => ({ devise: devise2, montant: total(l, (m) => m.montant) }));
async function aBoucler(entree, ctx) {
  const mois = entree.mois || moisPrecedent(moisDe3(ctx.aujourdhui));
  if (!moisValide(mois)) return { resultat: { etat: "introuvable", erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: { etat: "introuvable", ...o.erreur } };
  if (`${mois}-01` > ctx.aujourdhui) return { resultat: { etat: "introuvable", erreur: "mois_a_venir", conseil: "Ce mois n'a pas commencé." } };
  const vue = await cloturePour(ctx, o, mois);
  const tousLesComptes = vue.tousLesComptes;
  const banque = await banqueDe(ctx, o, mois);
  const entreprises = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const cx = vue.contexte(e.id);
    const liste = vue.entreprises.get(e.id);
    const onglets = liste.onglets;
    const preparer = vue.d.preparer.valeur || [];
    const resumes = cx.resumes;
    const revoir = preparer.filter((r) => r.entite_id === e.id && r.a_revoir && !r.type && (!r.date_service || r.date_service <= finDeMois(`${mois}-01`)));
    const montrees = utiles(liste.etapes);
    const ligne = (x) => ({ quoi: tr(NOMS_ETAPES[x.cle]), dit: texteEtape(x), ...x.compte ? { compte: etiquetteCompte(x.compte) } : {}, ...parDeviseMontants(x.montants).length ? { montants: parDeviseMontants(x.montants) } : {}, ...x.avant ? { dont_des_mois_avant: x.avant } : {}, ...lienEtape(x, e, mois) ? { lien: lienEtape(x, e, mois) } : {} });
    const aRegler = resteAFaire(montrees).filter((x) => x.etat === "a_faire").map(ligne);
    const nonVerifiable = montrees.filter((x) => x.etat === "illisible").map((x) => `${tr(NOMS_ETAPES[x.cle])} : lecture impossible`);
    if (!a.netsVus && a.mode !== "sur_mesure") nonVerifiable.push("commissions et partenaires : non vérifiable avec vos droits");
    if (!a.finances && !a.taxi) nonVerifiable.push("clients : non vérifiable avec vos droits");
    if (!a.banque) nonVerifiable.push("banque : non vérifiable avec vos droits");
    const sansPiece = banque.filter((c) => c.entite === e.id).reduce((n, c) => n + (c.depenses_sans_piece || 0), 0);
    const rembourser = a.finances ? resumes().filter((r) => aRendreAuClient(r) > 0) : [];
    const aSavoir = [
      ...sansPiece ? [{ quoi: "Dépenses sans pièce", nombre: sansPiece }] : [],
      ...revoir.length ? [{ quoi: "Services déjà facturés à revoir", nombre: revoir.length, cas: [...new Set(revoir.map((r) => queFaireARevoir(r.manque)))], lien: lienEcran("#/fiduciaire", e.id) }] : [],
      ...rembourser.length ? [{ quoi: "Remboursements à faire aux clients", nombre: rembourser.length, montants: parDeviseMontants(rembourser.map((r) => ({ montant: aRendreAuClient(r), devise: r.devise }))), lien: lienEcran("#/encaisser", e.id) }] : [],
      ...liste.bouge.slice(0, 5).map((x) => ({ quoi: `Relevé de ${propre(x.nom, 60)} modifié depuis son envoi` }))
    ];
    if (!montrees.length && !nonVerifiable.length && !aSavoir.length && !onglets.length) continue;
    entreprises.push({
      entreprise: libelleEntreprise(e),
      reste: aRegler.length,
      a_regler: aRegler,
      verifie: montrees.filter((x) => x.etat === "fait").map((x) => tr(NOMS_ETAPES[x.cle])),
      ...montrees.some((x) => x.etat === "attente") ? { en_attente_de_la_fin_du_mois: montrees.filter((x) => x.etat === "attente").map(ligne) } : {},
      ...nonVerifiable.length ? { non_verifiable: nonVerifiable } : {},
      ...aSavoir.length ? { a_savoir: aSavoir } : {}
    });
  }
  const questions = await partieConstats(ctx, o, mois);
  const reste = entreprises.reduce((n, x) => n + x.reste, 0);
  const trous = entreprises.some((x) => x.non_verifiable) || !tousLesComptes || !entreprises.length;
  const termine = finDeMois(`${mois}-01`) < ctx.aujourdhui;
  return {
    resultat: {
      etat: reste ? "a_regler" : trous || !termine ? "pas_verifiable" : "zero_verifie",
      mois,
      mois_termine: termine,
      points_a_regler: reste,
      regle: "la même liste que l'écran Comptabilité : ce qui attend jusqu'à la fin du mois, mois d'avant compris",
      entreprises,
      ...!tousLesComptes ? { banque_partielle: "non vérifiable avec vos droits : tous les comptes ne sont pas visibles" } : {},
      ...questions
    }
  };
}
var CHAMPS_JOURNAL = {
  net_prevu: "net_prevu",
  net_paye: "net_paye",
  paye_le: "net_paye_le",
  commission_prevue: "commission_prevue",
  commission_recue: "commission_recue",
  commission_recue_le: "commission_recue_le",
  commission_partielle_le: "commission_partielle_le",
  commission_ecart_motif: "motif_ecart",
  commission_corrigee_motif: "motif_correction",
  montant_vente: "prix_de_vente",
  paye_sur_place: "paye_sur_place",
  statut: "statut",
  date_service: "date_service",
  montant: "montant",
  date: "date"
};
function ligneJournal(l, qui) {
  const changes = [];
  for (const [k, v] of Object.entries(l.details && typeof l.details === "object" ? l.details : {})) {
    const nom = CHAMPS_JOURNAL[k];
    if (!nom) continue;
    const valeurDe = (x) => x === null || x === void 0 ? null : typeof x === "number" || typeof x === "boolean" ? x : /^[\d.\-: T+]{1,32}$/.test(String(x)) || /^[a-z_]{1,24}$/.test(String(x)) ? String(x) : "(texte)";
    if (v && typeof v === "object" && ("avant" in v || "apres" in v)) changes.push({ champ: nom, avant: valeurDe(v.avant), apres: valeurDe(v.apres) });
    else changes.push({ champ: nom, avant: null, apres: "modifié" });
  }
  return { le: String(l.created_at || "").slice(0, 16).replace("T", " "), qui: propre(qui || "automatique", 40), geste: l.action === "insert" ? "créé" : l.action === "delete" ? "supprimé" : "modifié", changements: changes };
}
async function detail(entree, ctx) {
  const saisie = String(entree.recherche || "").trim().slice(0, 100);
  if (saisie.length < 2) return { resultat: { erreur: "precise", conseil: "Donne une référence de dossier, un numéro de facture ou le nom du client, du partenaire ou du service." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  const mots2 = motsDe2(saisie);
  const trouves = [];
  const numeroCite = /\b(?:COM|CN|INV)-\d{4}-\d+\b/.exec(saisie.toUpperCase());
  const brute = numeroCite ? numeroCite[0] : saisie.toUpperCase().replace(/\s+/g, "");
  const memeRef = (x) => String(x || "").toUpperCase().replace(/\s+/g, "") === brute;
  const deFacture = /^(COM|CN)-\d{4}-\d+$/.test(brute);
  const deClient = /^INV-\d{4}-\d+$/.test(brute);
  const reference = /\b\d{4}-\d{3,5}\b/.exec(brute);
  const lus = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!(a.commissions || a.nets || a.preparer || a.clients)) continue;
    const d = donneesDe(ctx, e, a);
    const b = await d.base();
    const factures = a.preparer ? await ctx.compta.factures(e.id) || [] : [];
    const documents = a.clients && /^[A-Z]{2,6}-\d{4}-\d+$/.test(brute) && !deFacture ? await ctx.compta.documents(e.id, b.dossiers.map((x) => x.id)) : [];
    lus.push({ e, a, d, b, factures, documents });
  }
  const exacts = lus.map((x) => {
    const parFacture = new Set(x.factures.filter((f) => memeRef(f.numero)).map((f) => f.reservation_id));
    const parDocument = new Set(x.documents.filter((f) => memeRef(f.numero)).map((f) => f.dossier_id));
    const dossiers = /* @__PURE__ */ new Set([...x.b.dossiers.filter((y) => memeRef(y.ref)).map((y) => y.id), ...parDocument]);
    return { ...x, parFacture, dossiers };
  });
  const exact = exacts.some((x) => x.parFacture.size || x.dossiers.size);
  if (!exact && deClient && numeroCite) return { resultat: { etat: "introuvable", erreur: "facture_inconnue", conseil: "Aucune facture visible ne porte ce numéro : dis-le, ne montre aucun autre dossier à la place." } };
  if (!exact && deFacture) return { resultat: { etat: "introuvable", erreur: "facture_inconnue", conseil: "Aucune facture de la fiduciaire visible ne porte ce numéro : dis-le, ne montre aucun autre dossier à la place." } };
  const dossiersTrouves = [];
  let approche = false;
  for (const x of exacts) {
    const { e, a, d, b, factures } = x;
    let candidats = [];
    let siens = [];
    if (exact) {
      candidats = b.reservations.filter((r) => x.parFacture.has(r.id) || x.dossiers.has(r.dossier_id));
      siens = b.dossiers.filter((y) => x.dossiers.has(y.id));
    } else if (reference) {
      siens = b.dossiers.filter((y) => String(y.ref || "").includes(reference[0]));
      candidats = b.reservations.filter((r) => siens.some((y) => y.id === r.dossier_id));
      if (siens.length) approche = true;
    } else {
      const noms = await d.clients(b.dossiers.map((y) => y.client_id));
      candidats = b.reservations.filter((r) => {
        const dos = b.parDossier.get(r.dossier_id) || {};
        return contient(`${dos.ref || ""} ${noms.get(dos.client_id) || ""} ${(b.partenaires.get(r.partenaire_id) || {}).nom || ""} ${r.libelle || ""}`, mots2);
      });
      siens = b.dossiers.filter((y) => contient(`${y.ref || ""} ${noms.get(y.client_id) || ""}`, mots2));
    }
    for (const r of candidats) trouves.push({ e, a, d, b, r, factures: factures.filter((f) => f.reservation_id === r.id) });
    if (a.clients) for (const y of siens) dossiersTrouves.push({ e, a, d, y });
  }
  if (!trouves.length && !dossiersTrouves.length) return { resultat: { etat: "introuvable", erreur: "introuvable", conseil: "Aucun dossier ni service visible ne correspond : demande la référence du dossier, le numéro de la facture ou le nom du client." } };
  trouves.sort((x, y) => String(y.r.date_service || "").localeCompare(String(x.r.date_service || "")));
  const blocs = [];
  for (const { e, d, y } of dossiersTrouves.slice(0, DETAILS_MAX)) {
    const [paiements, documents, noms] = await Promise.all([ctx.compta.paiementsDossiers(e.id, [y.id]), ctx.compta.documents(e.id, [y.id]), d.clients([y.client_id])]);
    const r = resume(y, { documents: [], paiements: [], clients: [] }, e.reglages || {});
    blocs.push({ entreprise: libelleEntreprise(e), dossier: y.ref || "", client: noms.get(y.client_id) || "", total_vente: r.total, paye_par_le_client: r.recu, reste_du_client: r.reste, devise: String(r.devise || d.devise).toUpperCase(), statut: r.statut, ...y.annule ? { annule: true } : {}, versements: paiements.sort((p, q) => String(p.date).localeCompare(String(q.date))).slice(-12).map((p) => ({ date: p.date, montant: Number(p.montant), ...p.moyen ? { moyen: propre(p.moyen, 30) } : {} })), documents: documents.slice(0, 10).map((x) => ({ numero: x.numero || "", type: x.type, date: x.date_emission, ...x.envoye_le ? { envoye_le: x.envoye_le } : {} })), lien: lienEcran(`#/dossier/${y.id}`, e.id) });
  }
  const services = [];
  for (const t of trouves.slice(0, DETAILS_MAX)) {
    const { e, a, d, b, r, factures } = t;
    const netDe = await d.nets();
    const n = netDe(r);
    const dos = b.parDossier.get(r.dossier_id) || {};
    const noms = await d.clients([dos.client_id]);
    const s = {
      entreprise: libelleEntreprise(e),
      devise: d.devise,
      dossier: dos.ref || "",
      client: noms.get(dos.client_id) || "",
      service: propre(r.libelle, 120),
      ...r.date_service ? { date_service: r.date_service } : {},
      ...a.partenaires ? { partenaire: await d.nomPartenaire(r.partenaire_id) } : {},
      paye: r.paye_sur_place ? "sur place au prestataire (il nous reverse une commission)" : "chez nous (nous payons un net au prestataire)",
      ...r.statut === "annule" || dos.annule ? { annule: true } : {},
      ...a.finances || a.netsVus ? { prix_de_vente: nombre8(r.montant_vente) } : {},
      lien: lienEcran(`#/dossier/${r.dossier_id}`, e.id)
    };
    if (a.netsVus && n) {
      Object.assign(s, r.paye_sur_place ? { commission_prevue: nombre8(n.commission_prevue), commission_recue: nombre8(n.commission_recue), commission_recue_le: n.commission_recue_le || null, ...n.commission_partielle_le ? { commission_versement_partiel_le: n.commission_partielle_le } : {}, ...dateCommission(n) ? { commission_datee_du: dateCommission(n), regle_de_la_date: "la facture prend la plus tardive du solde et du dernier versement partiel" } : {} } : { net_prevu: nombre8(n.net_prevu), net_paye: nombre8(n.net_paye), net_paye_le: n.paye_le || null });
      const c = derniereCorrection(n);
      if (c) s.commission_correction = { le: c.le, commission_avant: c.avant, commission_apres: c.apres, motif: c.motif, ...c.note ? { note: propre(c.note, 160) } : {}, ...c.modifieeDepuis ? { commission_modifiee_depuis: c.actuelle } : {} };
      if (Array.isArray(n.paye_versements) && n.paye_versements.length > 1) s.net_versements = n.paye_versements.slice(0, 10).map((v) => ({ date: v.date || null, net_montant: nombre8(v.montant) }));
    }
    if (a.gerer && a.netsVus) {
      const c = await ctx.compta.calcul(r.id);
      if (c) {
        const attend = r.paye_sur_place && commissionNulle(n) && !nombre8(c.deja_facture) ? (c.manque || []).filter((x) => x !== "commission_non_recue") : c.manque || [];
        s.calcul_de_la_facture = {
          cas: c.cas === "sur_place" ? "commission reçue du prestataire" : "marge : prix de vente (moins la remise) moins net payé",
          montant_qui_revient_a_l_agence: nombre8(c.cible),
          deja_facture: nombre8(c.deja_facture),
          ...nombre8(c.remise) ? { remise_au_client: nombre8(c.remise) } : {},
          ...c.date ? { date_de_la_facture: c.date } : {},
          ...c.ecart ? { commission_ecart_avec_le_prevu: nombre8(c.ecart) } : {},
          ...attend.length ? { ce_qui_manque: manqueTexte(attend, c, d.devise) } : {},
          ...c.a_revoir ? { a_revoir: true, que_faire: queFaireARevoir(c.manque) } : {}
        };
      }
    } else if (a.preparer && a.netsVus && r.paye_sur_place) {
      const deja = total(factures, (f) => f.montant);
      const cible = cibleAgence({ statut: r.statut, paye_sur_place: true, montant_vente: r.montant_vente, dossier_annule: !!dos.annule }, n, null, deja);
      s.calcul_de_la_facture = { montant_qui_revient_a_l_agence: cible.cible, deja_facture: deja, a_emettre: aEmettre(cible, deja).montant, ...cible.date ? { date_de_la_facture: cible.date } : {}, ...cible.manque.length ? { ce_qui_manque: manqueTexte(cible.manque) } : {} };
    }
    if (factures.length) s.factures_pour_la_fiduciaire = factures.slice(0, 10).map((f) => ({ numero: f.numero, type: f.type, montant: Number(f.montant), devise: String(f.devise || d.devise).toUpperCase(), date: f.date_facture, envoyee_le: f.envoyee_le ? String(f.envoyee_le).slice(0, 10) : null }));
    if (a.journal) {
      const lignes2 = await ctx.compta.journal(e.id, [r.id], JOURNAL_MAX);
      if (lignes2.length) s.historique = lignes2.map((l) => ligneJournal(l, l.auteur));
    } else s.historique = "son accès ne montre pas le journal";
    services.push(s);
  }
  return { resultat: { etat: approche || new Set(dossiersTrouves.map((x) => x.y.id)).size > 1 ? "plusieurs" : "trouve", ...approche ? { recherche_approchee: "aucune référence exacte : ce qui suit ne fait que contenir ces chiffres, dis-le" } : {}, ...blocs.length ? { dossiers: blocs } : {}, services, ...trouves.length > DETAILS_MAX ? { liste_coupee: `${DETAILS_MAX} services montrés sur ${trouves.length} : précise avec la référence du dossier.` } : {}, ...dossiersTrouves.length > DETAILS_MAX ? { dossiers_coupes: `${DETAILS_MAX} dossiers montrés sur ${dossiersTrouves.length}.` } : {} } };
}
var GARDEES = /* @__PURE__ */ new Set(["entreprises", "comptes", "acces_limite", "fiduciaire_eteinte", "totaux", "totaux_par_devise", "factures", "avoirs", "montants", "constats", "partenaires_trouves", "non_verifiable", "releves_non_importes", "sorties", "controles_banque_non_faits"]);
function borner(resultat, max = REPONSE_MAX) {
  const listes = (v, porteur, cle, profondeur, out) => {
    if (Array.isArray(v)) {
      if (v.length > 1 && porteur && !GARDEES.has(cle)) out.push({ liste: v, porteur, profondeur });
      v.forEach((x) => listes(x, null, "", profondeur + 1, out));
    } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) listes(x, v, k, profondeur + 1, out);
    return out;
  };
  for (let tours = 0; JSON.stringify(resultat).length > max && tours < 2e3; tours++) {
    const l = listes(resultat, null, "", 0, []).sort((a, b) => b.profondeur - a.profondeur || JSON.stringify(b.liste).length - JSON.stringify(a.liste).length);
    if (!l.length) break;
    const { liste, porteur } = l[0];
    liste.length = Math.max(1, Math.floor(liste.length * 0.6));
    porteur.liste_coupee = "Liste raccourcie ici ; les totaux comptent tout. Précise l'entreprise, le mois ou le partenaire pour le détail.";
  }
  if (JSON.stringify(resultat).length > max) return { etat: "pas_verifiable", erreur: "resultat_trop_long", conseil: "Trop de lignes pour les montrer d'un coup, même raccourcies : demande une entreprise, un mois ou un partenaire, et dis que rien n'a été montré." };
  return resultat;
}
function etatDe(x) {
  if (x.erreur) return x.erreur === "outil_non_permis" ? "pas_verifiable" : "introuvable";
  if (!x.entreprises || !x.entreprises.length) return "pas_verifiable";
  const quelque = x.entreprises.some((e) => e.a_emettre && (e.a_emettre.factures.length || e.a_emettre.avoirs.length) || e.a_revoir || ((e.factures_pas_encore_envoyees || {}).totaux || []).length || ((e.pas_encore_facturable || {}).par_raison || []).length);
  const trous = x.entreprises.some((e) => e.releves_eteints || e.non_visible) || (x.non_visible || []).length;
  return quelque ? "trouve" : trous ? "pas_verifiable" : "zero_verifie";
}
async function executerCompta(nom, entree, ctx) {
  const ecriture = NOMS_OUTILS_ECRITURE.includes(nom);
  if (!(ecriture || NOMS_OUTILS_COMPTA.includes(nom)) || !peutLireCompta(ctx)) return { resultat: { erreur: "outil_non_permis" } };
  const f = { compta_dus: dus, compta_mois: pointDuMois, compta_a_boucler: aBoucler, compta_fiduciaire: fiduciaire, compta_detail: detail }[nom];
  let r;
  try {
    if (ecriture) return await executerEcriture(nom, entree, { compta: ctx.compta, aujourdhui: ctx.aujourdhui, dits: montantsDits(parolesRecentes(ctx.textes || [])), devises: devisesDites(parolesRecentes(ctx.textes || [])), cartes: ctx.cartes || [] });
    r = await f(entree, { compta: ctx.compta, aujourdhui: ctx.aujourdhui });
  } catch (err) {
    if (!err || !err.lectureDuDu) throw err;
    return { resultat: { etat: "pas_verifiable", erreur: "lecture_du_du_en_panne", conseil: "Ce qui est dû n'a pas pu être lu en entier (les sorties de la banque) : aucun chiffre, dis que ce n'est pas vérifiable et ne conseille PAS de payer. Propose de réessayer." } };
  }
  const x = r.resultat;
  const resultat = x.etat ? x : { etat: etatDe(x), ...x };
  return { resultat: borner(resultat) };
}
export {
  CONSTATS_MAX,
  DETAILS_MAX,
  ETATS,
  JOURNAL_MAX,
  LECTURE_MAX,
  LIGNES_MAX,
  MOIS_MAX,
  NOMS_OUTILS_COMPTA,
  NOMS_OUTILS_ECRITURE,
  OUTILS_COMPTA,
  OUTILS_ECRITURE,
  PARTENAIRES_MAX,
  REPONSE_MAX,
  aUnAccesCompta,
  accesDe,
  borner,
  cloturePour,
  contient,
  donneesDe,
  dusClients,
  dusCommissions,
  dusNets,
  etiquetteCompte,
  executerCompta,
  jourPlus,
  libelleEntreprise,
  lienEcran,
  ligneJournal,
  motsDe2 as motsDe,
  outilsEcriture,
  ouvrir,
  paiementsCandidats,
  periodeDuMois,
  peutLireCompta,
  questionsLiees,
  remplirConstat
};
