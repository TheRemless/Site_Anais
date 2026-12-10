// Logique pure de Gestion Zwald : montants, références, statuts, échéances.
// Aucune dépendance au navigateur pour pouvoir la tester avec node --test.

import { moisLong, tr, N_ } from "./i18n.mjs";
import { contexteHistorique } from "./defauts-organisation.mjs";
import { nombreDuContexte, montantDuContexte, dateDuContexte, jourMoisDuContexte } from "./pays.mjs";

export const STATUTS = {
  brouillon: N_("Brouillon"),
  devis_envoye: N_("Devis envoyé"),
  accepte: N_("Accepté, paiement attendu"),
  acompte: N_("Acompte reçu"),
  solde: N_("Soldé"),
  sur_place: N_("Tout sur place"),
  annule: N_("Annulé"),
  sans_suite: N_("Sans suite"),
};
// Les clés restent en français dans STATUTS (exports, tests) ; l'écran affiche cette version traduite.
export const libelleStatut = (code) => tr(STATUTS[code]);

const ACCENTS = /[̀-ͯ]/g;
const sansAccents = (s) => (s || "").normalize("NFD").replace(ACCENTS, "").trim();
const estNombre = (v) => v !== null && v !== undefined && v !== "" && !Number.isNaN(Number(v));

// Écriture décimale exacte d'un nombre : « 7.5 » devient { v: 75n, e: 1 } (75 × 10^-1).
function decimal(x) {
  const s = String(Number(x));
  if (!Number.isFinite(Number(x)) || /e/i.test(s)) return null;
  const neg = s.startsWith("-");
  const [entier, frac = ""] = s.replace("-", "").split(".");
  return { v: BigInt(entier + frac) * (neg ? -1n : 1n), e: frac.length };
}

// a × b ÷ diviseur arrondi au centime, demi supérieur, sans l'erreur des flottants : 8,2 × 7,5 ÷ 100 = 0,615 donne 0,62
// (a * b en flottant donne 61,49999… et arrondit à 0,61, alors que la base, en numeric exact, donne 0,62).
export function produitArrondi(a, b, diviseur = 1) {
  const A = decimal(a);
  const B = decimal(b);
  if (!A || !B) return arrondi((Number(a) * Number(b)) / diviseur);
  const num = A.v * B.v * 100n;
  const den = 10n ** BigInt(A.e + B.e) * BigInt(diviseur);
  const absolu = num < 0n ? -num : num;
  const q = (2n * absolu + den) / (2n * den);
  return Number(num < 0n ? -q : q) / 100;
}

// Arrondi au centime, demi supérieur, comme `round(numeric, 2)` de la base : 8,325 donne 8,33 et 1,005 donne 1,01.
// On passe par l'écriture décimale (« 8.325e2 ») plutôt que par x * 100, qui donne 832,4999… et arrondit à 8,32.
export function arrondi(n) {
  const x = Number(n) || 0;
  const s = String(Math.abs(x));
  const centimes = s.includes("e") ? Math.round(Math.abs(x) * 100) : Math.round(Number(`${s}e2`));
  return (Math.sign(x) * centimes) / 100;
}

// Lot L7 : un seul format de nombre, celui de la locale de l'organisation (defauts-organisation.mjs), posé à chaque changement d'entreprise
// (etat.mjs, comme la devise). Avant ce réglage (tests, premier rendu), le contexte d'avant la migration 157 : le format des documents de
// Zwald, « 1'234.50 », que tests/gestion-l7-formats.test.js compare à l'ancien calcul sur mille montants.
let contexteFormat = contexteHistorique();
export function reglerFormat(ctx) {
  contexteFormat = ctx || contexteHistorique();
}
// Valeur absolue arrondie au centime (le signe est écrit par formatMontant), entière sans décimales, sinon deux décimales.
export function formatNombre(n) {
  return nombreDuContexte(Math.abs(arrondi(n)), contexteFormat);
}
// Un montant dans le texte d'un message, selon la langue du texte et non celle de l'organisation : « 2,700.5 » en anglais, « 2 700,5 » en
// français. Un seul endroit pour les messages de voucher, de devis, de réponse et de commission (lot L7, AR-13).
const NOMBRE_TEXTE = { en: new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }), fr: new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }) };
export const nombreTexte = (n, langue = "en") => (langue === "fr" ? NOMBRE_TEXTE.fr.format(n).replace(/[\u00a0\u202f]/g, " ") : NOMBRE_TEXTE.en.format(n));

// La devise est celle de l'entreprise active, posée une fois à son changement.
let devise = "CHF";
export function setDevise(code) {
  devise = code || "CHF";
}

// `code` permet d'afficher un montant dans la devise propre à un document.
// Sans le droit « finances », les montants ne s'affichent pas : tirets à la place des chiffres.
let masquer = false;
export function setMasquerMontants(oui) {
  masquer = !!oui;
}

export function formatMontant(n, code) {
  if (masquer) return "—";
  const v = arrondi(n);
  return `${v < 0 ? "- " : ""}${montantEnDevise(v, code || devise, { centimes: false })}`;
}
// Le montant et sa devise dans le format de l'organisation, sans signe et sans masquage (un voucher imprime son prix à qui a le droit de
// l'imprimer). Lot V0 : la place de la devise suit la locale, « 3 200 € » en France, « CHF 1'234.50 » chez qui l'écrivait déjà ainsi.
// C'est celui des documents (facture, voucher, Booking confirmation) : toujours les centimes. Un écran passe par formatMontant.
export const montantEnDevise = (n, code, options) => montantDuContexte(Math.abs(arrondi(n)), code, contexteFormat, { centimes: true, ...options });
// Le même, avec le signe et le masquage de formatMontant : les lignes et les totaux d'une facture.
export const montantDeDocument = (n, code) => (masquer ? "—" : `${arrondi(n) < 0 ? "- " : ""}${montantEnDevise(n, code || devise)}`);
export const formatSuisse = () => /-CH$/.test(contexteFormat.locale);

export const devisePar = () => devise;

// Somme de montants en plusieurs devises : « CHF 550 · THB 1'200 ».
export function formatSommes(paires, defaut) {
  const sommes = new Map();
  for (const { montant, devise: d } of paires) {
    const code = d || defaut || devise;
    sommes.set(code, arrondi((sommes.get(code) || 0) + (Number(montant) || 0)));
  }
  if (!sommes.size) return formatMontant(0, defaut);
  return [...sommes].map(([code, v]) => formatMontant(v, code)).join(" · ");
}

// La date dans le format de l'organisation (lot V0) : « 02/12/2026 » en France et en Suisse romande, « 02.12.2026 » en Allemagne, « 12/02/2026 » aux États-Unis.
export const formatDate = (iso) => dateDuContexte(iso, contexteFormat);
export const formatJourMois = (iso) => jourMoisDuContexte(iso, contexteFormat);

export function aujourdhui(d = new Date()) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const j = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${j}`;
}

const enMs = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

export function joursEntre(debutIso, finIso) {
  return Math.round((enMs(finIso) - enMs(debutIso)) / 86400000);
}

// Dernier jour du mois de la date donnée (« 2026-11-01 » donne « 2026-11-30 »).
export function finDuMois(iso) {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function ajouterJours(iso, n) {
  const d = new Date(enMs(iso) + n * 86400000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

// Montant d'une ligne hors remise en pourcentage.
// Prix d'une ligne tel qu'il est écrit, qu'il soit encaissé par nous ou payé au prestataire.
// Une ligne « Offert » compte 0 (décision 8 du 17.11.2026) ; une ligne sans prix compte 0 aussi, mais bloque l'envoi d'une facture (documents-calc.mjs).
export function montantLigne(l) {
  if (!l || l.kind === "texte" || l.offert) return 0;
  if (estNombre(l.unite) && estNombre(l.qte)) return produitArrondi(l.unite, l.qte);
  return estNombre(l.montant) ? arrondi(l.montant) : 0;
}

// Ce que la ligne ajoute au total à régler : rien quand le client la paie directement au prestataire (`paye_sur_place`).
export function montantBrut(l) {
  return l && l.paye_sur_place ? 0 : montantLigne(l);
}

// Somme des prix payés directement aux prestataires, hors du total à régler.
export function montantSurPlace(contenu) {
  return arrondi(((contenu && contenu.lignes) || []).filter((l) => l.paye_sur_place && l.kind !== "remise" && l.kind !== "texte").reduce((s, l) => s + montantLigne(l), 0));
}

// Un document qui part chez le client sans date d'envoi : le devis n'est jamais relancé, la facture reste « pas encore marquée envoyée ».
export const aMarquerEnvoye = (doc) => !!doc && ["devis", "facture", "facture_locale"].includes(doc.type) && !doc.envoye_le;

// Un paiement reçu sur un dossier jamais accepté l'accepte : sans cela un dossier soldé comptait encore en « devis en attente ». Renvoie la date à poser, ou null.
export const acceptationAuPaiement = (dossier, datePaiement, rembourse) => (!rembourse && datePaiement && dossier && !dossier.accepte_le && !dossier.annule ? datePaiement : null);

// De l'argent est reçu mais aucune facture n'existe : à signaler sur la fiche du dossier.
export const payeSansFacture = (r) => !!r && !r.annule && Number(r.recu) > 0 && !(r.documents || []).some((d) => d.type === "facture" || d.type === "facture_locale");

// Mode de règlement d'un service : « sur_place » quand le client paie le prestataire (qui reverse ensuite une commission), sinon « nous ».
// Une réservation et une ligne de document portent le même drapeau `paye_sur_place` : facture, voucher, écran À encaisser disent la même chose.
export const SUR_PLACE = "sur_place";
export const CHEZ_NOUS = "nous";
export const modeReglement = (x) => (x && x.paye_sur_place ? SUR_PLACE : CHEZ_NOUS);

// Les remises sont saisies en positif et comptées en négatif.
export function totaux(contenu, recu = 0) {
  const lignes = (contenu && contenu.lignes) || [];
  const sousTotal = arrondi(lignes.filter((l) => l.kind !== "remise").reduce((s, l) => s + montantBrut(l), 0));
  const montants = lignes.map((l) => {
    if (l.kind !== "remise") return montantBrut(l);
    if (estNombre(l.pct)) return -produitArrondi(sousTotal, l.pct, 100);
    return -montantBrut(l);
  });
  const remises = arrondi(lignes.reduce((s, l, i) => (l.kind === "remise" ? s + montants[i] : s), 0));
  const net = arrondi(sousTotal + remises);
  const r = arrondi(recu);
  // Le reste imprimé ne devient jamais négatif (migration 131) : un reçu au-delà du dû chez nous paie les services sur place (leurs vouchers).
  // Un avoir (ses lignes sont négatives, rien n'est reçu) garde son montant. Des remises plus grandes que les lignes, elles, restent bornées à zéro.
  return { sousTotal, remises, net, recu: r, reste: sousTotal < 0 && r === 0 ? net : arrondi(Math.max(0, net - r)), montants };
}

export function afficherSousTotal(contenu, recu = 0) {
  const lignes = (contenu && contenu.lignes) || [];
  return lignes.some((l) => l.kind === "remise") || arrondi(recu) > 0;
}

// Une remise « 1 jour tous les 14 jours de voyage » : quantité = jours entiers de 14.
export function remiseJours(qteJours) {
  return Math.floor((Number(qteJours) || 0) / 14);
}

// Lignes d'équivalent indicatif d'un document. L'ancien format (eur et thb) est converti.
export function lignesEquivalents(eq, taux) {
  if (!eq) return [];
  if (Array.isArray(eq.lignes)) return eq.lignes;
  return [
    { code: "EUR", taux: eq.eur ?? (taux && taux.eur) },
    { code: "THB", taux: eq.thb ?? (taux && taux.thb) },
  ];
}

export function equivalents(total, lignes) {
  return (lignes || []).filter((l) => l.code && Number(l.taux) > 0).map((l) => ({ code: l.code, montant: Math.round(total * Number(l.taux)) }));
}

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MOIS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// « DU 2 AU 12 DÉCEMBRE 2026 » pour le bandeau du document, « 2 TO 12 DECEMBER 2026 » pour un document en anglais (`langue` = "en").
export function periodeTexte(debut, fin, langue = "") {
  if (!debut) return "";
  const en = langue === "en";
  const M = en ? MOIS_EN : MOIS;
  const [a1, m1, j1] = debut.split("-").map(Number);
  if (!fin) return `${M[m1 - 1]} ${a1}`.toUpperCase();
  const [a2, m2, j2] = fin.split("-").map(Number);
  const de = en ? "" : "DU ";
  const a = en ? " TO " : " AU ";
  if (a1 === a2 && m1 === m2) return `${de}${j1}${a}${j2} ${M[m2 - 1]} ${a2}`.toUpperCase();
  if (a1 === a2) return `${de}${j1} ${M[m1 - 1]}${a}${j2} ${M[m2 - 1]} ${a2}`.toUpperCase();
  return `${de}${j1} ${M[m1 - 1]} ${a1}${a}${j2} ${M[m2 - 1]} ${a2}`.toUpperCase();
}

// Mois dans la langue de l'interface (le bandeau d'un document suit la langue du document, voir periodeTexte).
export function nomMois(iso) {
  return moisLong(iso);
}

export function initiales(prenom, nom) {
  const p = sansAccents(prenom).charAt(0);
  const n = sansAccents(nom).split(/\s+/)[0].charAt(0);
  return (p + n).toUpperCase();
}

export function genererRef(prenom, nom, dateIso, pays) {
  return `${initiales(prenom, nom)}${dateIso.replaceAll("-", "")} ${pays}`.trim();
}

// Séquence annuelle d'après les références que la personne voit : début commun (« ST-2026- ») et plus grand numéro déjà pris.
export function sequenceRef({ numerotation, dateIso, refsExistantes }) {
  const prefixe = ((numerotation && numerotation.prefixe) || "").trim();
  const annee = Number(dateIso.slice(0, 4));
  const debut = `${prefixe ? prefixe + "-" : ""}${annee}-`;
  const pris = refsExistantes.filter((r) => r.startsWith(debut)).map((r) => parseInt(r.slice(debut.length), 10)).filter(Number.isFinite);
  return { debut, annee, dernier: pris.length ? Math.max(...pris) : 0 };
}
export const refDepuisNumero = (numerotation, debut, n) => `${debut}${String(n).padStart(Number(numerotation && numerotation.chiffres) || 4, "0")}`;

// Référence d'un nouveau dossier : initiales, date et pays, ou séquence annuelle (ST-2026-0001).
// En séquence, ce numéro n'est qu'une proposition : à la création, la base attribue le numéro définitif (voir numeroSuivant).
export function nouvelleRef({ numerotation, prenom, nom, dateIso, pays, refsExistantes }) {
  const existe = (r) => refsExistantes.includes(r);
  if (numerotation && numerotation.mode === "sequence") {
    const s = sequenceRef({ numerotation, dateIso, refsExistantes });
    return refDepuisNumero(numerotation, s.debut, s.dernier + 1);
  }
  const base = genererRef(prenom, nom, dateIso, pays);
  if (!existe(base)) return base;
  const [code, ...reste] = base.split(" ");
  for (const l of "bcdefghij") if (!existe(`${code}${l} ${reste.join(" ")}`.trim())) return `${code}${l} ${reste.join(" ")}`.trim();
  return base;
}

// Un document en anglais (Secret, Taxi) donne un PDF « Invoice » ou « Quote », pas « Facture » ni « Devis ».
// Le numéro est celui imprimé sur le document (numéro affiché, sinon la référence du dossier) : le même dans le PDF, le message et le nom du fichier.
export function nomFichier(type, doc, dossier, client) {
  const nom = sansAccents(client && client.nom).split(/\s+/)[0] || "client";
  const en = !!(doc && doc.contenu && doc.contenu.langue === "en");
  const t = type === "facture_locale" ? "Facture locale" : type === "facture" ? (en ? "Invoice" : "Facture") : en ? "Quote" : "Devis";
  const numero = ((doc && doc.contenu && doc.contenu.numero) || "").trim() || dossier.ref;
  return `${t} ${numero} - ${nom}`;
}

export function sommePaiements(paiements) {
  return arrondi((paiements || []).reduce((s, p) => s + (Number(p.montant) || 0), 0));
}

const dernier = (docs, type) =>
  (docs || [])
    .filter((d) => d.type === type)
    .sort((a, b) => (a.date_emission + a.created_at > b.date_emission + b.created_at ? 1 : -1))
    .pop();

// Le montant du dossier est celui de la facture si elle existe, sinon celui du devis.
export function totalDossier(documents) {
  const doc = dernier(documents, "facture") || dernier(documents, "devis");
  return doc ? totaux(doc.contenu).net : 0;
}

// L'acompte % d'un dossier : celui figé à l'envoi de son devis (colonne `acompte_pct` du dossier, ou copie figée dans le document), sinon
// celui des réglages du jour. Changer l'acompte dans les Réglages ne fait plus redevenir « paiement attendu » un acompte déjà reçu.
const pctConnu = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
export function acomptePct(dossier, documents, reglages) {
  if (dossier && pctConnu(dossier.acompte_pct)) return Number(dossier.acompte_pct);
  const figes = (documents || []).filter((d) => d && d.contenu && d.contenu.fige && pctConnu(d.contenu.fige.acompte_pct));
  const doc = figes.find((d) => d.type === "devis") || figes.find((d) => d.type === "facture");
  if (doc) return Number(doc.contenu.fige.acompte_pct);
  return Number(reglages && reglages.conditions && reglages.conditions.acompte_pct) || 0;
}

// Jours avant de relancer un devis sans réponse : vide = 7 jours, 0 = jamais.
export function joursRelance(conditions) {
  const v = conditions && conditions.relance_jours;
  if (v === null || v === undefined || String(v).trim() === "") return 7;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 7;
}

export function acompteDu(total, pct) {
  return arrondi((total * (Number(pct) || 0)) / 100);
}

export function echeanceAcompte(dossier, reglages) {
  if (!dossier.accepte_le) return null;
  return ajouterJours(dossier.accepte_le, Number(reglages.conditions.delai_jours) || 0);
}

// Échéance du solde. Les conditions disent « à la réception du carnet de voyage » : une fois le carnet envoyé, le solde est dû ce jour-là.
// Tant qu'il n'est pas noté comme envoyé, l'ancienne règle reste : le solde est relevé 30 jours avant le départ, ou le nombre de jours
// réglé dans Réglages ZTP (conditions.solde_jours, lot D du 17.11.2026). Vide ou illisible : 30 jours.
export const JOURS_SOLDE_AVANT_DEPART = 30;
export function joursSolde(conditions) {
  const v = conditions && conditions.solde_jours;
  if (v === null || v === undefined || String(v).trim() === "") return JOURS_SOLDE_AVANT_DEPART;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : JOURS_SOLDE_AVANT_DEPART;
}
// La plus proche des deux dates (décision du 06.12.2026, D21) : l'envoi du carnet ou le départ moins le délai des conditions. Un carnet daté à venir ne
// repousse donc pas une échéance déjà fixée par le départ ; un carnet envoyé plus tôt l'avance.
export function echeanceSolde(dossier, reglages = null) {
  const depart = dossier.date_depart ? ajouterJours(dossier.date_depart, -joursSolde(reglages && reglages.conditions)) : null;
  const carnet = dossier.carnet_envoye_le || null;
  if (carnet && (!depart || carnet <= depart)) return { date: carnet, source: "carnet" };
  if (depart) return { date: depart, source: "depart" };
  return null;
}

// Statut à partir de faits déjà connus : c'est ce qui permet de l'afficher sans charger les documents du dossier.
export function statutDepuis({ annule, total, recu, accepteLe, devisEnvoyeLe, pct, surPlace = 0, sansSuite = false }) {
  if (annule) return "annule";
  // Devis classé sans suite : seulement tant que rien n'est accepté ni payé (sinon le dossier vit, la marque est ignorée).
  if (sansSuite && !accepteLe && !(recu > 0)) return "sans_suite";
  if (total > 0 && recu >= total) return "solde";
  // Tous les services sont payés au prestataire : une fois le devis accepté, il n'y a rien à encaisser (jamais « paiement attendu »).
  if (!(total > 0) && surPlace > 0 && accepteLe) return "sur_place";
  const acompte = acompteDu(total, pct);
  if (acompte > 0 && recu >= acompte) return "acompte";
  if (accepteLe) return "accepte";
  if (devisEnvoyeLe) return "devis_envoye";
  return "brouillon";
}

export function statutDossier({ dossier, documents, paiements, reglages }) {
  const devis = dernier(documents, "devis");
  const doc = dernier(documents, "facture") || devis;
  return statutDepuis({ annule: dossier.annule, total: totalDossier(documents), recu: sommePaiements(paiements), accepteLe: dossier.accepte_le, devisEnvoyeLe: devis && devis.envoye_le, pct: acomptePct(dossier, documents, reglages), surPlace: doc ? montantSurPlace(doc.contenu) : 0, sansSuite: !!dossier.sans_suite_le });
}

// Résumé d'un dossier pour les listes et le tableau de bord. Quand ses documents et paiements ne sont pas chargés
// (cas courant avec la vraie base), on s'appuie sur le résumé tenu à jour par la base (total, encaissé, devise).
export function resume(dossier, db, reglages) {
  const documents = db.documents.filter((d) => d.dossier_id === dossier.id);
  const paiements = db.paiements.filter((p) => p.dossier_id === dossier.id);
  const charge = documents.length > 0 || paiements.length > 0;
  const devis = dernier(documents, "devis");
  const doc = dernier(documents, "facture") || devis;
  const total = charge ? totalDossier(documents) : Number(dossier.total) || 0;
  const recu = charge ? sommePaiements(paiements) : Number(dossier.recu) || 0;
  // Prix des services payés directement aux prestataires (hors total) : sans documents chargés, la base le tient à jour (migration 19).
  const surPlace = charge ? (doc ? montantSurPlace(doc.contenu) : 0) : Number(dossier.sur_place) || 0;
  const devisEnvoyeLe = charge ? (devis && devis.envoye_le) || null : dossier.devis_envoye_le || null;
  const pct = acomptePct(dossier, documents, reglages);
  return {
    dossier,
    client: db.clients.find((c) => c.id === dossier.client_id) || null,
    documents,
    paiements,
    // Devise du dossier : celle de son dernier document, sinon celle de l'entreprise.
    devise: (doc && doc.contenu.devise) || (!charge && dossier.devise) || reglages.devise || null,
    total,
    recu,
    // Jamais négatif (migration 131) : ce qui dépasse le dû chez nous paie les services sur place, ou se dit en alerte (à rembourser, trop-perçu).
    reste: arrondi(Math.max(0, total - recu)),
    surPlace,
    devisEnvoyeLe,
    pct,
    statut: statutDepuis({ annule: dossier.annule, total, recu, accepteLe: dossier.accepte_le, devisEnvoyeLe, pct, surPlace, sansSuite: !!dossier.sans_suite_le }),
  };
}

// Ce qui demande une action, du plus urgent au moins urgent.
// `options.fiche` : les gestes de la refonte de la fiche (06.12.2026). « a_rembourser » : un dossier annulé dont la base dit qu'il reste de l'argent à rendre (le montant
// gardé avec « Garder le reste » en est déjà retiré, migration 266) ; « facture_a_renvoyer » : une facture partie puis modifiée (`options.facturesARenvoyer` : les
// factures concernées, fournies par l'écran qui a chargé les documents). Éteint par défaut : l'écran qui n'affiche pas ces deux phrases ne les reçoit pas.
export function aFaire(resumes, today, reglages, options = {}) {
  const relance = joursRelance(reglages.conditions);
  const avantDepart = joursSolde(reglages.conditions);
  const items = [];
  for (const r of resumes) {
    const d = r.dossier;
    // Argent à rendre : un dossier payé au-delà de son total. (Un dossier annulé avec un acompte conservé reste hors de la liste : on ne
    // peut pas distinguer l'acompte gardé d'un remboursement oublié, la fiche du dossier le rappelle.)
    // Ce que la personne a décidé de garder (« Garder le reste », migration 266) n'est plus à rendre.
    const garde = Number(d.garde) || 0;
    if (r.statut !== "annule" && r.total > 0 && arrondi(r.recu - r.total - garde) > 0) items.push({ type: "trop_percu", resume: r, jours: 0 });
    if (options.fiche && r.statut === "annule" && Number(d.a_rembourser) > 0) items.push({ type: "a_rembourser", resume: r, jours: 0 });
    if (r.statut === "accepte" && acompteDu(r.total, r.pct ?? reglages.conditions.acompte_pct) > 0) {
      const ech = echeanceAcompte(d, reglages);
      if (ech && ech < today) items.push({ type: "acompte_retard", resume: r, jours: joursEntre(ech, today) });
    }
    if (r.statut === "devis_envoye") {
      const depuis = r.devisEnvoyeLe ? joursEntre(r.devisEnvoyeLe, today) : 0;
      if (r.devisEnvoyeLe && relance > 0 && depuis >= relance) items.push({ type: "devis_relance", resume: r, jours: depuis });
    }
    if (r.statut === "acompte" && r.reste > 0) {
      // Carnet envoyé (date passée ou du jour) : le solde est dû depuis cet envoi. Une date à venir ne fait pas taire l'ancienne règle.
      if (d.carnet_envoye_le && d.carnet_envoye_le <= today) items.push({ type: "solde_du", resume: r, jours: joursEntre(d.carnet_envoye_le, today) });
      else if (d.date_depart) {
        const avant = joursEntre(today, d.date_depart);
        if (avant >= 0 && avant <= avantDepart) items.push({ type: "solde_proche", resume: r, jours: avant });
      }
    }
  }
  if (options.fiche) {
    for (const doc of options.facturesARenvoyer || []) {
      const r = resumes.find((x) => x.dossier.id === doc.dossier_id);
      if (r && r.statut !== "sans_suite") items.push({ type: "facture_a_renvoyer", resume: r, document: doc, jours: 0 });
    }
  }
  const ordre = { trop_percu: 0, a_rembourser: 0, facture_a_renvoyer: 1, acompte_retard: 1, solde_du: 1, solde_proche: 2, devis_relance: 3 };
  return items.sort((a, b) => ordre[a.type] - ordre[b.type] || b.jours - a.jours);
}

// Taux pour passer d'une devise à une autre d'après les taux des réglages (exprimés par rapport à la devise de l'entreprise).
// Renvoie null si l'une des deux devises n'a pas de taux : la personne le saisit alors à la main.
export function tauxVers(reglages, de, vers) {
  const base = reglages.devise;
  const taux = (code) => (code === base ? 1 : Number(reglages.taux[String(code).toLowerCase()]) || null);
  const a = taux(de);
  const b = taux(vers);
  return a && b ? Math.round((b / a) * 1000000) / 1000000 : null;
}

// Copie d'un document convertie dans une autre devise : tous les montants sont multipliés par le taux.
// En bahts les montants sont arrondis à l'unité, comme sur les factures locales.
export function convertirContenu(contenu, taux, devise) {
  const conv = (v) => (v == null ? v : devise === "THB" ? Math.round(Number(v) * taux) : produitArrondi(v, taux));
  const c = structuredClone(contenu);
  c.lignes = c.lignes.map((l) => ({ ...l, montant: conv(l.montant), unite: conv(l.unite) }));
  c.devise = devise;
  c.montant_recu = null;
  delete c.libelle_recu;
  c.equivalents = { ...(c.equivalents || {}), actif: false };
  return c;
}

// Démonstration de l'Assistant (agent-demo.mjs, store-local.mjs) : le numéro de vol tapé après « vol » ou « flight » (« vol FD 3217 »,
// « flight TG-225 »), code en majuscules pour ne pas lire « at 8 ». Rendu sans espace, comme la fonction (agent/outils.js, numeroVol).
export function numeroVolTape(texte) {
  const m = /\b(?:[Vv]ol|[Ff]light)\s+(?:n[°o]\.?\s*)?([A-Z]{2,3}|[A-Z]\d|\d[A-Z])[ -]?(\d{1,4})([A-Z]?)\b/.exec(String(texte || ""));
  return m ? `${m[1]}${m[2]}${m[3]}` : "";
}

// Une commission notée à 0, sans rien de reçu : ni à recevoir ni à demander (08.12.2026). Une case vide n'est pas 0 : le montant reste à saisir.
export const commissionNulle = (n) => !!n && n.commission_prevue !== null && n.commission_prevue !== undefined && n.commission_prevue !== "" && Number(n.commission_prevue) === 0 && !Number(n.commission_recue);
