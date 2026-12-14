// Les variables que l'agence insère dans ses vouchers et ses messages (14.12.2026) : ses champs propres (fiche client, dossier, réservation)
// et ses coordonnées. Une variable de champ vide disparaît du texte. Logique pure, testée dans tests/gestion-atelier.test.js.
//   {champ_<clé>} : champ de la réservation ; {dossier_<clé>} : champ du dossier ; {fiche_<clé>} : champ de la fiche client.
import { N_ } from "./i18n.mjs";

export const PREFIXES_CHAMPS = { reservation: "champ", dossier: "dossier", client: "fiche" };
export const RE_VARIABLE_CHAMP = /^(champ|dossier|fiche)_/;

const MOIS = { fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"], en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] };
// La valeur d'un champ telle qu'un client la lit, dans la langue du message ou du voucher.
export function valeurLisible(v, langue = "en") {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? (langue === "fr" ? "Oui" : "Yes") : langue === "fr" ? "Non" : "No";
  const t = String(v).trim();
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (d) return `${Number(d[3])} ${(MOIS[langue] || MOIS.en)[Number(d[2]) - 1]} ${d[1]}`;
  return t;
}
export function variablesChamps({ reservation = null, dossier = null, client = null, langue = "en" } = {}) {
  const sortie = {};
  for (const [objet, ligne] of [["reservation", reservation], ["dossier", dossier], ["client", client]]) {
    for (const [cle, v] of Object.entries((ligne && ligne.champs) || {})) sortie[`${PREFIXES_CHAMPS[objet]}_${cle}`] = valeurLisible(v, langue);
  }
  return sortie;
}
export const variableDuChamp = (def) => `${PREFIXES_CHAMPS[def.objet]}_${def.cle}`;

// Les coordonnées de l'entreprise, lues comme le voucher les imprime : le bloc Vouchers des réglages, sinon l'onglet Entreprise.
export function variablesEntreprise(reglages, nomDeSecours = "") {
  const e = (reglages && reglages.emetteur) || {};
  const v = (reglages && reglages.voucher) || {};
  return {
    entreprise: v.nom || e.nom || nomDeSecours || "",
    telephone: e.telephone || "",
    whatsapp: v.whatsapp || e.telephone || "",
    email: v.email || ((e.contact || "").match(/[\w.+-]+@[\w.-]+\.\w+/) || [""])[0],
    adresse: (v.adresse || e.adresse || "").split("\n").map((l) => l.trim()).filter(Boolean).join(", "),
    licence: v.licence || e.licence || "",
    lien_avis: (e.lien_avis || "").trim(),
  };
}

export const coordonnees = (reglages) => {
  const { email, adresse, whatsapp } = variablesEntreprise(reglages);
  return { email, adresse, whatsapp };
};

// ---- Les usages de messages créés par l'agence ------------------------------------------------------------------------------------------
// `reglages.usages_messages` : [{ cle: "u_…", libelle }]. Un usage à elle range ses messages ; ils se choisissent à la main, au client.
const RE_USAGE = /^u_[a-z0-9]{4,12}$/;
export const LONGUEUR_USAGE = 60;
export const PLAFOND_USAGES = 30;
export function usagesPerso(reglages) {
  const vus = new Set();
  return (Array.isArray((reglages || {}).usages_messages) ? reglages.usages_messages : [])
    .filter((u) => u && RE_USAGE.test(u.cle) && String(u.libelle || "").trim() && !vus.has(u.cle) && vus.add(u.cle))
    .map((u) => ({ cle: u.cle, libelle: String(u.libelle).trim() }));
}
export function nouvelleCleUsage(usages, hasard = Math.random) {
  for (;;) {
    const cle = `u_${hasard().toString(36).slice(2, 8).padEnd(6, "0")}`;
    if (!usages.some((u) => u.cle === cle)) return cle;
  }
}
const nomNet = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
// L'erreur d'un nom d'usage (null s'il est bon). `pris` : les noms déjà là, les usages livrés compris.
export function erreurUsage(libelle, pris = []) {
  const t = String(libelle || "").trim();
  if (!t) return N_("Donnez un nom à cet usage.");
  if (t.length > LONGUEUR_USAGE) return N_("Un nom d'usage fait au plus 60 caractères.");
  if (pris.some((p) => nomNet(p) === nomNet(t))) return N_("Un usage porte déjà ce nom.");
  return null;
}

// ---- Les boutons de variables ----------------------------------------------------------------------------------------------------------
export const NOMS = {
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
  courses: N_("Liste des courses"),
};
const CLIENT = ["prenom", "client"];
const SERVICE = ["prestation", "date", "heure", "a_heure", "hotel", "dropoff", "personnes", "prix", "reference", "partenaire", "contact"];
const AGENCE = ["entreprise", "telephone", "whatsapp", "email", "adresse", "lien_avis"];
const FACTURE = ["bonjour", "prenom", "client", "numero", "total", "entreprise"];
const PAR_USAGE = {
  voucher: [...CLIENT, "pickup", "jour", "paiement", "prestation", "date", "heure", "reference", "entreprise", "ENTREPRISE", "telephone", "whatsapp", "email"],
  reponse: ["bonjour", ...CLIENT, "services", "total", "entreprise", "telephone"],
  envoi_facture: FACTURE, objet_facture: FACTURE, renvoi_facture: FACTURE, objet_renvoi_facture: FACTURE, envoi_devis: FACTURE, objet_devis: FACTURE,
  relance_solde: ["bonjour", ...CLIENT, "reste", "reference", "echeance", "moyens", "signature"],
  commission: ["contact", "date", "prestation", "client", "prix", "entreprise"],
  commissions: ["contact", "courses", "entreprise"],
  report_meteo: [...CLIENT, "prestation", "le_date", "raison", "remboursement", "reference", "entreprise"],
  annulation_meteo: [...CLIENT, "prestation", "le_date", "raison", "remboursement", "reference", "entreprise"],
};
// Les champs de l'agence ont leur place dans les messages remplis d'après une réservation ou un dossier.
const AVEC_CHAMPS = (usage) => !usage || !(usage in PAR_USAGE) || usage === "voucher";
export const variablesDeLUsage = (usage) => PAR_USAGE[usage] || [...CLIENT, ...SERVICE, ...AGENCE];
// Pour un texte de voucher.
export const VARIABLES_VOUCHER = ["client", "prenom", "date", "heure", "lieu", "depose", "personnes", "prestation", "partenaire", "prix", "reference", "entreprise", "whatsapp", "email", "adresse", "licence"];

// Groupes de boutons : [{ nom, variables: [[clé, libellé, déjà traduit ?]] }].
export function boutonsVariables(cles, defs = [], { champs = true } = {}) {
  const groupe = (nom, liste) => ({ nom, variables: liste.filter((k) => cles.includes(k)).map((k) => ({ cle: k, nom: NOMS[k] || k })) });
  const connus = [
    groupe(N_("Client"), ["bonjour", "prenom", "client"]),
    groupe(N_("Réservation"), [...SERVICE, "lieu", "depose", "numero", "services", "total", "pickup", "jour", "paiement", "reste", "echeance", "moyens", "le_date", "raison", "remboursement", "courses"]),
    groupe(N_("Entreprise"), [...AGENCE, "ENTREPRISE", "licence", "signature"]),
  ];
  const vivants = champs ? defs.filter((d) => !d.masque_le) : [];
  return [...connus, { nom: N_("Vos champs"), variables: vivants.map((d) => ({ cle: variableDuChamp(d), nom: d.libelle, libre: true })) }].filter((g) => g.variables.length);
}
export const boutonsDeLUsage = (usage, defs) => boutonsVariables(variablesDeLUsage(usage), defs, { champs: AVEC_CHAMPS(usage) });

// Ce que chaque usage remplit VRAIMENT quand le message part (l'éditeur refuse le reste, qui partirait tel quel). Sans entrée : les variables
// d'une réservation. `automatisme` : ce qu'une règle de « Mes automatismes » remplit. Les champs de l'agence : seulement là où une réservation est lue.
const GENERAL = [...CLIENT, ...SERVICE, ...AGENCE];
const METEO = [...GENERAL, "le_date", "raison", "remboursement"];
const SANS_CHAMPS = {
  envoi_facture: FACTURE, objet_facture: FACTURE, renvoi_facture: FACTURE, objet_renvoi_facture: FACTURE, envoi_devis: FACTURE, objet_devis: FACTURE,
  reponse: PAR_USAGE.reponse,
  commissions: PAR_USAGE.commissions,
  relance_solde: [...PAR_USAGE.relance_solde, "entreprise", "telephone"],
};
const AVEC = { voucher: [...GENERAL, "pickup", "jour", "paiement", "ENTREPRISE"], report_meteo: METEO, annulation_meteo: METEO, automatisme: [...GENERAL, "bonjour", "reste", "services"] };
// `defs` : les champs de l'agence ; null quand ils n'ont pas pu être lus (leurs variables ne sont alors pas jugées).
export function variablesNonRemplies(texte, usage = "", defs = []) {
  const ferme = SANS_CHAMPS[usage];
  const inconnues = variablesInconnues(texte, ferme || AVEC[usage] || GENERAL, ferme ? [] : defs || []);
  return ferme || defs !== null ? inconnues : inconnues.filter((k) => !/^(champ|dossier|fiche)_/.test(k));
}
// Variables d'un texte que rien ne remplira : faute de frappe, champ supprimé, variable d'un autre usage.
export function variablesInconnues(texte, cles, defs = []) {
  const bonnes = new Set([...cles, ...defs.filter((d) => !d.masque_le).map(variableDuChamp)]);
  return [...new Set([...String(texte || "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].filter((k) => !bonnes.has(k));
}
