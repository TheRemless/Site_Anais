// Module « Salaires » (01.12.2026, migrations 211 et 212) : logique pure de l'écran et de la démonstration, testée par
// tests/gestion-salaires.test.js. La fiche ne porte que le net versé : aucun calcul de brut, d'impôt ni de cotisation.
// Les textes imprimés sur la fiche sont en anglais (décision de Jérémy du 01.12.2026) et réglables par entreprise (reglages.salaires).
import { N_ } from "./i18n.mjs";

export const MOYENS = [
  { code: "virement", libelle: N_("Virement bancaire"), imprime: "Bank transfer" },
  { code: "especes", libelle: N_("Espèces"), imprime: "Cash" },
  { code: "cheque", libelle: N_("Chèque"), imprime: "Cheque" },
  { code: "autre", libelle: N_("Autre moyen"), imprime: "Other" },
];
export const moyenDe = (code) => MOYENS.find((m) => m.code === code) || MOYENS[3];

export const AFFICHAGES_COMPTE = [
  { code: "masque", libelle: N_("Masqué (4 derniers chiffres)") },
  { code: "complet", libelle: N_("En entier") },
  { code: "non", libelle: N_("Pas imprimé") },
];

// Les libellés fixes imprimés sur la fiche, en anglais comme les textes de départ ci-dessous.
export const IMPRIME = Object.freeze({
  brouillon: "Draft", annulee: "CANCELLED", numero: "Ref.", emission: "Issue date", annulee_le: "Cancelled on", remplace: "Replaces",
  salarie: "EMPLOYEE", matricule: "Employee ID", poste: "Position", entree: "Employed since",
  bandeau: "Salary, {mois}", montant: "AMOUNT", ligne_net: "Net salary for {mois}", barre_net: "NET SALARY PAID",
  ligne_frais: "Bank transfer fee, borne by the employer (not part of the salary)", total: "TOTAL PAID OUT BY THE EMPLOYER",
  confirmation: "CONFIRMATION", prepare: "Prepared by", approuve: "Approved by", recu: "Received by the employee", date: "Date:",
  paiement: "PAYMENT DETAILS", date_paiement: "Payment date", moyen: "Method", reference: "Reference",
  banque_titre: "PAID TO", banque: "Bank", compte: "Account", titulaire: "Account holder",
  licence: "Licence", numero_fiscal: "Tax ID", securite_sociale: "Social security no.",
});

// Textes de départ de la fiche. Ils disent ce que le document est, et ce qu'il n'est pas (recherche du 01.12.2026).
export const MODELE_DEFAUT = Object.freeze({
  titre: "Salary Payment Record",
  attestation: "The employer has paid the employee the net salary amount stated below for the pay period shown.",
  mention: "This document records only the amount paid to the employee. It is not a detailed payslip or a withholding tax certificate, and it is not evidence that income tax or social security contributions have been filed or paid.",
  prepare_par: "",
  signataire: "",
  fonction_signataire: "",
  libelle_numero_fiscal: "Tax ID",
  libelle_securite_sociale: "Social security no.",
  libelle_licence: "",
  signature_salarie: true,
  afficher_compte: "masque",
});
export const BORNES_MODELE = { titre: 120, attestation: 600, mention: 600, prepare_par: 120, signataire: 120, fonction_signataire: 120, libelle_numero_fiscal: 120, libelle_securite_sociale: 120, libelle_licence: 120 };
export const BORNES_EMPLOYE = { nom: 120, adresse: 400, numero_fiscal: 40, numero_securite_sociale: 40, matricule: 40, poste: 120, banque: 120, compte: 60, titulaire: 120 };
export const BORNES_FICHE = { reference: 120, note: 400, motif: 300 };
export const PREFIXE_DEFAUT = "PAY";
export const prefixeValide = (p) => /^[A-Za-z0-9/-]{1,12}$/.test(p);

const texte = (v) => String(v ?? "").trim();

// Réglages du module pour l'entreprise ouverte. `modele` : les textes tels qu'ils s'imprimeront. Un texte vidé reste vide, sauf le titre.
export function reglagesSalaires(reglages) {
  const s = (reglages && reglages.salaires) || {};
  const m = {};
  for (const [cle, defaut] of Object.entries(MODELE_DEFAUT)) m[cle] = typeof s[cle] === typeof defaut ? s[cle] : defaut;
  if (!texte(m.titre)) m.titre = MODELE_DEFAUT.titre;
  if (!AFFICHAGES_COMPTE.some((a) => a.code === m.afficher_compte)) m.afficher_compte = "masque";
  const devise = texte(s.devise).toUpperCase() || texte(reglages && reglages.devise).toUpperCase();
  return {
    modele: m,
    prefixe: texte(s.prefixe) || PREFIXE_DEFAUT,
    devise: /^[A-Z]{3}$/.test(devise) ? devise : "",
    employeur_nom: texte(s.employeur_nom),
    employeur_adresse: texte(s.employeur_adresse),
  };
}

// L'employeur tel que la base le copie sur la fiche (paie_emettre, migration 212) : les deux doivent rester identiques.
export function employeurDe(reglages) {
  const e = (reglages && reglages.emetteur) || {};
  const s = (reglages && reglages.salaires) || {};
  return {
    nom: texte(s.employeur_nom) || texte(e.nom),
    adresse: texte(s.employeur_adresse) || texte(e.adresse),
    telephone: texte(e.telephone),
    numero_fiscal: texte(e.numero_fiscal),
    licence: texte(e.licence),
    licence_libelle: texte(e.licence_libelle_en) || texte(e.licence_libelle),
  };
}

export const CHAMPS_SALARIE = ["nom", "adresse", "numero_fiscal", "numero_securite_sociale", "matricule", "poste", "date_entree", "banque", "compte", "titulaire"];
export const salarieFige = (s) => Object.fromEntries(CHAMPS_SALARIE.map((c) => [c, s[c] ?? (c === "date_entree" ? null : "")]));

// Ce qui manque pour une fiche complète. Rien n'empêche d'émettre (sauf le nom de l'employeur) : la personne le voit avant.
export function mentionsManquantes(employeur, salarie) {
  const m = [];
  if (!texte(employeur.nom)) m.push({ qui: "employeur", champ: "nom", libelle: N_("le nom de la société") });
  if (!texte(employeur.adresse)) m.push({ qui: "employeur", champ: "adresse", libelle: N_("l'adresse de la société") });
  if (!texte(employeur.numero_fiscal)) m.push({ qui: "employeur", champ: "numero_fiscal", libelle: N_("le numéro fiscal de la société") });
  if (!texte(employeur.licence)) m.push({ qui: "employeur", champ: "licence", libelle: N_("le numéro de licence") });
  if (salarie) {
    if (!texte(salarie.adresse)) m.push({ qui: "salarie", champ: "adresse", libelle: N_("l'adresse du salarié") });
    if (!texte(salarie.numero_fiscal)) m.push({ qui: "salarie", champ: "numero_fiscal", libelle: N_("le numéro fiscal du salarié") });
  }
  return m;
}

// Les quatre derniers caractères significatifs d'un numéro de compte ; un numéro trop court est entièrement masqué.
export function compteImprime(compte, affichage) {
  const c = texte(compte);
  if (!c || affichage === "non") return "";
  if (affichage === "complet") return c;
  const nets = c.replace(/[^A-Za-z0-9]/g, "");
  return nets.length > 4 ? `•••• ${nets.slice(-4)}` : "••••";
}

// Un montant tapé : « 12 430 », « 12430,50 », « 12,430.00 ». Rend null s'il n'est pas un nombre positif ou nul à deux décimales au plus.
export function montantSaisi(v) {
  let t = String(v ?? "").replace(/[\s  ']/g, "");
  if (!t) return null;
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) t = t.replace(/,/g, "");
  // « 12.430,25 » ou « 1.234.567 » : des milliers. « 10.555 » seul est ambigu : refusé.
  else if (/^\d{1,3}((\.\d{3})+,\d{1,2}|(\.\d{3}){2,})$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(",", ".");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

// Montant imprimé, toujours en anglais et à deux décimales : « THB 12,430.00 ».
export const montantImprime = (montant, devise) => `${devise} ${Number(montant).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const MOIS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const dateImprimee = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${Number(m[3])} ${MOIS_EN[Number(m[2]) - 1]} ${m[1]}` : "";
};
export const moisImprime = (iso) => {
  const m = /^(\d{4})-(\d{2})/.exec(String(iso || ""));
  return m ? `${MOIS_EN[Number(m[2]) - 1]} ${m[1]}` : "";
};

const dateValide = (iso) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Paramètres de #/salaires/nouveau (contrat avec le module Banque) :
//   ?mouvement=<uuid>&date=<AAAA-MM-JJ>&montant=<n>[&frais=<n>][&devise=<AAA>][&remplace=<uuid>]
// Un paramètre illisible est ignoré et noté dans `ignores` : l'écran le dit, jamais de valeur devinée.
export function lireParametres(hash) {
  const q = new URLSearchParams(String(hash || "").split("?")[1] || "");
  const r = { mouvement: null, date: null, montant: null, frais: null, devise: null, remplace: null, ignores: [] };
  const lire = (cle, valider) => {
    if (!q.has(cle)) return;
    const v = valider(q.get(cle));
    if (v === null) r.ignores.push(cle);
    else r[cle] = v;
  };
  const uuid = (v) => (UUID.test(v) ? v.toLowerCase() : null);
  // Un relevé écrit parfois la sortie d'argent en négatif : le signe ne change pas le montant versé.
  const montant = (v) => {
    const n = montantSaisi(String(v).replace(/^-/, ""));
    return n !== null && n > 0 ? n : null;
  };
  lire("mouvement", uuid);
  lire("remplace", uuid);
  lire("date", (v) => (dateValide(v) ? v : null));
  lire("montant", montant);
  lire("frais", (v) => montantSaisi(String(v).replace(/^-/, "")));
  // La devise du compte bancaire de la ligne (module Banque, défaut du 01.12.2026).
  lire("devise", (v) => (/^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : null));
  return r;
}

export const premierDuMois = (iso) => `${String(iso).slice(0, 7)}-01`;
export const moisSuivant = (iso) => {
  const [a, m] = String(iso).split("-").map(Number);
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, "0")}-01`;
};

export const MESSAGES_REFUS = {
  droit: N_("Votre rôle ne permet pas de gérer les salaires de cette entreprise."),
  saisie: N_("Une valeur saisie n'est pas lisible. Vérifiez le formulaire."),
  salarie: N_("Choisissez un salarié de cette entreprise."),
  date: N_("La date de paiement ne peut pas être dans le futur."),
  periode: N_("La période ne peut pas dépasser le mois prochain."),
  montant: N_("Indiquez un montant net positif, avec deux décimales au plus."),
  frais: N_("Les frais de virement ne peuvent pas être négatifs."),
  devise: N_("La devise s'écrit en trois lettres, par exemple EUR."),
  moyen: N_("Choisissez un moyen de paiement."),
  trop_long: N_("Un texte est trop long."),
  employeur: N_("Le nom de la société employeur manque : complétez les réglages des salaires."),
  prefixe: N_("Le préfixe des numéros n'accepte que des lettres, des chiffres, « - » et « / » (12 au plus)."),
  remplace: N_("La fiche à remplacer doit d'abord être annulée."),
  deja_remplacee: N_("Cette fiche annulée a déjà une remplaçante."),
  mouvement: N_("Cette ligne du relevé n'est pas une sortie d'un compte de l'organisation."),
  mouvement_pris: N_("Cette ligne du relevé a déjà sa fiche : {numero}."),
  mouvement_ailleurs: N_("Cette ligne du relevé a déjà sa fiche dans une autre entreprise."),
  figee: N_("Une fiche émise ne se modifie pas : annulez-la, puis émettez-en une nouvelle."),
  deja_annulee: N_("Cette fiche est déjà annulée."),
  deja_emise: N_("La fiche {numero} a été émise avant votre correction : ouvrez-la, annulez-la si besoin, puis refaites-en une."),
  motif: N_("Écrivez le motif de l'annulation (3 caractères au moins)."),
  utilise: N_("Ce salarié a des fiches de salaire : décochez « En activité » au lieu de le supprimer."),
  absente: N_("Le module Salaires attend une mise à jour de la base (migrations 211 et 212)."),
};

// { code, detail } d'une erreur de la base ou de la démonstration, ou null.
export function refusDe(err) {
  const m = /paie_refus:(\w+)/.exec(String((err && err.message) || ""));
  if (m && MESSAGES_REFUS[m[1]]) return { code: m[1], detail: (err && (err.details || err.detail)) || "" };
  if (/paie_fiches_employe_id_fkey/.test(String((err && err.message) || ""))) return { code: "utilise", detail: "" };
  return null;
}

// Contrôle d'une saisie avant l'envoi : { champ: message source } (vide si tout va bien). Les mêmes bornes que la base.
export function controlerFiche(f, { aujourdhui }) {
  const e = {};
  if (!f.employe_id) e.employe_id = MESSAGES_REFUS.salarie;
  if (!dateValide(f.date_paiement) || f.date_paiement > aujourdhui) e.date_paiement = MESSAGES_REFUS.date;
  if (!dateValide(f.periode) || f.periode > moisSuivant(aujourdhui)) e.periode = MESSAGES_REFUS.periode;
  const net = montantSaisi(f.net);
  if (net === null || net <= 0) e.net = MESSAGES_REFUS.montant;
  if (texte(f.frais) && montantSaisi(f.frais) === null) e.frais = MESSAGES_REFUS.frais;
  if (!/^[A-Z]{3}$/.test(texte(f.devise).toUpperCase())) e.devise = MESSAGES_REFUS.devise;
  return e;
}

// La fiche telle qu'elle sera émise, pour l'aperçu : mêmes champs que la base, sans numéro.
export function fichePrevue({ saisie, salarie, reglages, aujourdhui }) {
  const r = reglagesSalaires(reglages);
  return {
    numero: "",
    emise_le: aujourdhui,
    periode: saisie.periode,
    date_paiement: saisie.date_paiement,
    net: montantSaisi(saisie.net) || 0,
    frais: montantSaisi(saisie.frais) || 0,
    devise: texte(saisie.devise).toUpperCase(),
    moyen: saisie.moyen,
    reference: texte(saisie.reference),
    note: texte(saisie.note),
    employeur: employeurDe(reglages),
    salarie: salarie ? salarieFige(salarie) : salarieFige({}),
    modele: r.modele,
    statut: "apercu",
  };
}

// Fiches actives du même salarié pour le même mois : l'écran prévient avant d'en émettre une de plus.
export const fichesDuMois = (fiches, employeId, periode) => fiches.filter((f) => f.statut === "emise" && f.employe_id === employeId && f.periode === periode);

// Liste filtrée puis groupée par mois (le plus récent d'abord), avec le total net par devise des fiches actives. Les frais n'y sont pas.
export function grouperParMois(fiches, { employeId = "", annee = "", annulees = true } = {}) {
  const gardees = fiches.filter((f) => (!employeId || f.employe_id === employeId) && (!annee || f.periode.startsWith(annee)) && (annulees || f.statut === "emise"));
  const mois = new Map();
  for (const f of gardees) {
    if (!mois.has(f.periode)) mois.set(f.periode, []);
    mois.get(f.periode).push(f);
  }
  return [...mois.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([periode, liste]) => {
      const totaux = {};
      for (const f of liste) if (f.statut === "emise") totaux[f.devise] = Math.round(((totaux[f.devise] || 0) + Number(f.net)) * 100) / 100;
      return { periode, fiches: liste.sort((a, b) => b.date_paiement.localeCompare(a.date_paiement) || b.numero.localeCompare(a.numero)), totaux };
    });
}

export const nomFichierFiche = (f) => `${f.numero}_${String(f.salarie.nom || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "salary"}.pdf`.replace(/\//g, "-");
