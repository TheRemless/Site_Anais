// Réglages des documents d'une entreprise (lot L7, migration 190) : ce que le code déduisait du modèle métier ou écrivait pour Zwald
// devient un réglage lu ici, une fois. Logique pure, sans DOM, testée dans tests/gestion-l7-documents.test.js.
//
//   documents.langue        « fr » ou « en » : langue des mentions écrites par l'outil sur un document laissé en « langue principale »
//                           (« pay on arrival », « Complimentary », libellé de licence) et de l'aperçu des réglages (MR-06, MR-07) ;
//   documents.civilite      true : la civilité du client s'imprime devant son nom ;
//   voucher.pickup_environ  true : l'heure d'un ramassage partagé s'imprime « around 08:00 » avec la phrase sur le chauffeur (PR 383) ;
//   voucher.booking_direct  true : un transfert payé au chauffeur sans partenaire sort en « Booking confirmation » (le taxi indépendant) ;
//   voucher.booking_image   image de fond de cette Booking confirmation (vide : aucune) ;
//   voucher.booking_couleurs « apparence » : la Booking confirmation prend les couleurs de Réglages > Apparence (MR-05) ;
//   voucher.whatsapp_responsable  le WhatsApp de la personne responsable qui reçoit les vouchers (ancienne clé `whatsapp_anais`) ;
//   partenaires.seuil_marge marge en dessous de laquelle la liste des tarifs la montre en orange (AR-10).
//
// Une entreprise neuve reçoit ces clés de son modèle (modeles-metier.mjs), selon la langue de l'organisation. La migration 190 les écrit
// pour les entreprises existantes avec la valeur que le code en déduisait. Tant qu'une entreprise n'a pas le bloc `documents` (démo locale
// d'avant le lot, base pas encore reprise), le repli ci-dessous rend exactement ce que le code rendait : il se retire avec l'ancien écran.
import { modeleDuFonctionnement, MODELE_DEFAUT } from "./modeles-metier.mjs";
import { conditionsDocument } from "./defauts.mjs";

// Le modèle « transferts » : sa Booking confirmation a toujours l'heure ferme (voucher.pickup_environ ne s'y applique pas).
const MODELE_TRANSFERTS = "transfers";
const modeleDe = (r) => modeleDuFonctionnement(r && r.fonctionnement).id;
const bloc = (r, cle) => (r && r[cle] && typeof r[cle] === "object" ? r[cle] : {});
// Réglages d'avant la migration 190 : pas de bloc `documents`.
export const avant190 = (r) => !(r && r.documents && typeof r.documents === "object");

// Ce que le code d'avant le lot déduisait du modèle métier (et la migration 190 écrit) : une seule fonction, retirée avec l'ancien écran.
export function repli190(r) {
  // Comme la migration 190 : tout ce qui n'est pas du sur mesure. Chez une entreprise de transferts, booking_direct et pickup_environ sont
  // sans effet (estBookingSecret et pickupEnviron l'écartent) : le rendu est celui d'avant, où seules les excursions les avaient.
  const horsSurMesure = modeleDe(r) !== MODELE_DEFAUT;
  return {
    documents: { langue: horsSurMesure ? "en" : "fr", civilite: !horsSurMesure },
    voucher: { pickup_environ: horsSurMesure, booking_direct: horsSurMesure, booking_image: horsSurMesure ? IMAGE_BOOKING_HISTORIQUE : "" },
  };
}
// L'habillage de la Booking confirmation des transferts sans partenaire, tel qu'il s'imprimait. Une entreprise neuve n'en a pas.
const IMAGE_BOOKING_HISTORIQUE = "assets/secret-lignes.png";

const lu = (r, cle, sous) => {
  const v = bloc(r, cle)[sous];
  return v === undefined || v === null ? repli190(r)[cle][sous] : v;
};

export const langueDocuments = (r) => (["fr", "en"].includes(bloc(r, "documents").langue) ? bloc(r, "documents").langue : repli190(r).documents.langue);
// La langue des mentions d'un document : la sienne s'il en a une, sinon celle de l'entreprise.
export const langueDuDocument = (contenu, r) => (contenu && ["fr", "en"].includes(contenu.langue) ? contenu.langue : langueDocuments(r));
export const civiliteImprimee = (r) => lu(r, "documents", "civilite") !== false;
// Le numéro fiscal de l'entreprise imprimé sous l'adresse des devis, factures et avoirs (V-02) : réglage `documents.numero_fiscal`, coché
// chez une entreprise neuve. Sans la clé (entreprise d'avant le lot V0, dont le numéro ne servait qu'aux fiches de salaire), rien ne s'imprime
// tant que la case n'est pas cochée. Un document envoyé garde ce qui était imprimé le jour de son envoi : sa copie figée le dit seule.
export const LIBELLE_FISCAL = { fr: "Numéro fiscal", en: "Tax number" };
export function numeroFiscalImprime(reglages, contenu = null, enClient = false) {
  const e = (reglages && reglages.emetteur) || {};
  const numero = String(e.numero_fiscal || "").trim();
  if (!numero || !((contenu && contenu.fige) || bloc(reglages, "documents").numero_fiscal === true)) return "";
  const fr = String(e.numero_fiscal_libelle || "").trim();
  const en = String(e.numero_fiscal_libelle_en || "").trim();
  return `${enClient ? en || fr || LIBELLE_FISCAL.en : fr || LIBELLE_FISCAL.fr}: ${numero}`;
}
export const pickupEnviron = (r) => modeleDe(r) !== MODELE_TRANSFERTS && lu(r, "voucher", "pickup_environ") === true;
export const bookingDirect = (r) => lu(r, "voucher", "booking_direct") === true;
export const imageBookingDirect = (r) => String(lu(r, "voucher", "booking_image") || "");
// Les variables de couleur de la Booking confirmation (feuille de style : --vt-bleu, --vt-cle, --vt-or…). null : celles de la feuille.
export function couleursBooking(r) {
  if (bloc(r, "voucher").booking_couleurs !== "apparence") return null;
  const a = bloc(r, "apparence");
  const fonce = couleurValide(a.couleur) || "#2f4858";
  const clair = couleurValide(a.couleur_clair) || fonce;
  return `--vt-bleu: ${fonce}; --vt-cle: ${fonce}; --vt-or: ${clair}; --vt-or-clair: #ffffff; --vt-bleu-pale: #ffffff`;
}
const couleurValide = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || "").trim()) ? String(c).trim() : "");

// Le WhatsApp de la personne responsable. La migration 190 ne recopie pas l'ancienne clé : elle est lue d'abord tant qu'elle est remplie
// (l'ancien écran n'écrit qu'elle), le nouvel écran écrit les deux (relecture R394-04 et R394-05).
export const whatsappResponsable = (r) => String(bloc(r, "voucher").whatsapp_anais || bloc(r, "voucher").whatsapp_responsable || "").trim();

// ---- Fiduciaire (migration 191) -------------------------------------------------------------------------------------------------
// L'écran et les factures pour la fiduciaire : réglage fiduciaire.disponible ; sans réglage, la règle d'avant (tout sauf le sur mesure).
export function fiduciaireDisponible(r) {
  const f = bloc(r, "fiduciaire");
  return typeof f.disponible === "boolean" ? f.disponible : modeleDe(r) !== MODELE_DEFAUT;
}
// fiduciaire.actif sans réglage : comme fiduciaire_reglages de la base (migration 36), allumée seulement chez une agence d'excursions.
export const fiduciaireActifRepli = (r) => modeleDe(r) === "tour_agency";

export const SEUIL_MARGE_DEFAUT = 12;
export function seuilMarge(r) {
  const v = bloc(r, "partenaires").seuil_marge;
  return v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? SEUIL_MARGE_DEFAUT : Number(v);
}

// La devise d'un voucher, d'une booking ou de leur message : celle du dossier, de l'entreprise, puis de l'organisation. Jamais une devise
// écrite dans le code : sans aucune, le montant s'imprime seul.
export const deviseDe = (...sources) => sources.map((x) => String(x || "").trim()).find(Boolean) || "";

// ---- AU-08 : contraste des couleurs de l'apparence ---------------------------------------------------------------------------------
// Rapport de contraste WCAG 2 entre deux couleurs « #rrggbb » (1 à 21). null si une couleur est illisible.
const luminance = (hex) => {
  const c = couleurValide(hex);
  if (!c) return null;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function rapportContraste(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  return Math.round(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)) * 100) / 100;
}
export const CONTRASTE_MINIMUM = 4.5;
// Les couleurs de l'apparence qui portent du texte blanc sur les documents (bandeau des colonnes, barres de total) et dont le contraste
// est sous 4,5 pour 1 : un avertissement dans l'aperçu, jamais un blocage.
export function contrastesFaibles(apparence) {
  const a = apparence || {};
  return [["couleur", a.couleur], ["couleur_clair", a.couleur_clair]]
    .map(([cle, couleur]) => ({ cle, couleur, ratio: rapportContraste(couleur, "#ffffff") }))
    .filter((x) => x.ratio !== null && x.ratio < CONTRASTE_MINIMUM);
}

// ---- MR-06 : conditions de paiement sans version anglaise ----------------------------------------------------------------------------
// Vrai quand un document en anglais imprimerait le texte de la langue principale (corps ou clôture non vides et sans version anglaise),
// chez une entreprise dont la langue des documents n'est pas l'anglais. Un texte vide ne s'imprime pas : aucune alerte.
export function conditionsSansAnglais(r, contenu) {
  if (!contenu || contenu.langue !== "en" || langueDocuments(r) === "en") return false;
  const principale = conditionsDocument(r, contenu, false);
  const anglaise = conditionsDocument(r, contenu, true);
  const imprimeTel = (k) => String(principale[k] || "").trim() !== "" && anglaise[k] === principale[k];
  return anglaise.manqueEn && (imprimeTel("corps") || imprimeTel("cloture"));
}
