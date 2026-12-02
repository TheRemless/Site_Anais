// La langue d'un voucher et ses formats (V3, 02.12.2026) : logique pure, sans DOM, testée dans tests/gestion-vouchers-langue.test.js.
// Un voucher, une Booking confirmation, son message et son image sortent dans la langue du client. La langue vient, dans cet ordre :
//   1. du choix posé sur la réservation (`details.langue_voucher`, écran d'envoi du voucher) ;
//   2. de ce qui a été envoyé : un voucher déjà parti garde sa langue (`voucher_fige.valeurs.langue`) ; un voucher parti avant le lot est anglais ;
//   3. du choix posé sur une autre réservation du même dossier (le dossier la force pour toutes ses réservations) ;
//   4. de la langue par défaut de l'entreprise (`voucher.langue`, anglais tant que personne ne la règle).
// Ni la fiche client ni le pays du dossier ne la décident : ni l'un ni l'autre ne dit la langue lue (un client suisse ou belge peut la préférer
// en anglais) et la lire à leur place changerait les vouchers de Zwald.
import { motsDe } from "./voucher-mots.mjs";
import { heureBooking, nombreLangue, remplir } from "./voucher-formats.mjs";
export { heureBooking, nombreLangue };
// Une heure saisie au format HH:MM (comme message-voucher-calc.mjs, heureNette).
export const heureEstNette = (h) => /^\s*\d{1,2}:\d{2}(?::\d{2})?\s*$/.test(String(h ?? ""));
import { siegesLus } from "./sieges-calc.mjs";
import { LANGUES_VOUCHER, LANGUE_PAR_DEFAUT, estLangueVoucher } from "./textes-voucher.mjs";

const valide = (code) => (estLangueVoucher(code) ? code : null);

// ---- Quelle langue ----------------------------------------------------------------------------------------------------------------
export const langueChoisie = (r) => valide(r && r.details && r.details.langue_voucher);
export const langueEnvoyee = (r) => {
  const f = r && r.details && r.details.voucher_fige;
  if (!f) return null;
  return valide(f.valeurs && f.valeurs.langue) || LANGUE_PAR_DEFAUT;
};
export const langueParDefaut = (regl) => valide(regl && regl.voucher && regl.voucher.langue) || LANGUE_PAR_DEFAUT;
// `voisines` : les autres réservations du dossier, dans l'ordre de création.
export function langueDuVoucher({ reservation, voisines = [], regl = null } = {}) {
  return langueChoisie(reservation) || langueEnvoyee(reservation) || (voisines.map(langueChoisie).find(Boolean) || null) || langueParDefaut(regl);
}
// D'où vient la langue (pour le dire à l'écran d'envoi) : « choisie », « envoyee », « dossier », « defaut ».
export function origineLangue({ reservation, voisines = [], regl = null } = {}) {
  if (langueChoisie(reservation)) return "choisie";
  if (langueEnvoyee(reservation)) return "envoyee";
  if (voisines.some(langueChoisie)) return "dossier";
  return "defaut";
}
// Le nom d'une langue au milieu d'une phrase de l'écran (« en anglais », « in French ») : jamais « en english » (R447-21). `ecran` : la langue de l'interface.
const NOMS_EN_PHRASE = { fr: { en: "anglais", fr: "français" }, en: { en: "English", fr: "French" } };
export const nomDansPhrase = (code, ecran = "fr") => (NOMS_EN_PHRASE[ecran] || NOMS_EN_PHRASE.en)[code] || nomLangue(code);
export const nomLangue = (code) => (LANGUES_VOUCHER.find((l) => l.code === code) || {}).nom || code;

// ---- Dates et heures ---------------------------------------------------------------------------------------------------------------
export function suffixeOrdinal(n, langue = "en") {
  const s = motsDe(langue).suffixes;
  if (s.exact[n] !== undefined) return s.exact[n];
  const d = n % 100;
  if (s.sauf.includes(d)) return s.defaut;
  return s.fin[n % 10] ?? s.defaut;
}
// « 10 December 2026 », « 10 décembre 2026 » : ISO sur ses dix premiers signes.
export function dateLongue(iso, langue = "en") {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return "";
  return remplir(motsDe(langue).date, { j: Number(m[3]), sfx: suffixeOrdinal(Number(m[3]), langue), mois: motsDe(langue).mois[Number(m[2]) - 1], a: m[1] });
}
// La date de la Booking confirmation en morceaux, pour mettre le suffixe en exposant : « December 10 » + « th » + « 2026 » (anglais),
// « 1 » + « er » + « décembre 2026 » (français). `suffixe` vide : pas d'exposant.
export function dateBooking(iso, langue = "en") {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return null;
  const mots = motsDe(langue);
  const jour = Number(m[3]);
  const suffixe = suffixeOrdinal(jour, langue);
  const [avant, apres] = mots.dateOrdinale.split("{sfx}");
  const vars = { j: String(jour), mois: mots.mois[Number(m[2]) - 1], a: m[1] };
  return { mois: vars.mois, jour: vars.j, suffixe, annee: m[1], avant: remplir(avant, vars), apres: remplir(apres ?? "", vars) };
}
export const dateBookingTexte = (iso, langue = "en") => {
  const d = dateBooking(iso, langue);
  return d ? `${d.avant}${d.suffixe}${d.apres}` : "";
};

// ---- Personnes, sièges, bagages ----------------------------------------------------------------------------------------------------
const compte = (n, formes) => `${n} ${n > 1 ? formes[1] : formes[0]}`;
const entier = (n) => Math.max(0, Math.floor(Number(n) || 0));
// « 1 child seat, 1 baby seat », « 2 child seats », « no child seat needed » ; vide sans rien de dit.
export function siegesTexte(s, langue = "en") {
  if (!s) return "";
  const m = motsDe(langue).sieges;
  const n = (k, formes) => (k ? compte(k, formes) : "");
  const liste = [n(entier(s.enfant), m.enfant), n(entier(s.bebe), m.bebe)].filter(Boolean).join(m.liaison);
  return liste || (s.aucun ? m.aucun : "");
}
// Les sièges d'un voucher (` (1 child seat, 1 baby seat)`), `x` : les `details` de la réservation ou un nombre de sièges enfant.
export function siegesVoucher(x, langue = "en") {
  const t = siegesTexte(x && typeof x === "object" ? siegesLus(x) : { enfant: entier(x) }, langue);
  return t ? ` (${t})` : "";
}
const OUI = /^(oui|yes|y|x|true)$/i;
// « 3 pieces » / « 3 bagages », « Yes » / « Oui », le texte saisi sinon ; vide sans bagages (la ligne ne s'imprime pas).
export function bagagesLigne(bagages = "", langue = "en") {
  const sac = String(bagages ?? "").trim();
  if (!sac || /^(0|no|non|none|aucun|-|—)$/i.test(sac)) return "";
  const b = motsDe(langue).bagages;
  if (/^\d+$/.test(sac)) return remplir(b.seul, { n: Number(sac), unite: Number(sac) > 1 ? b.unite[1] : b.unite[0] });
  return OUI.test(sac) ? b.ouiSeul : sac;
}
// « 2 adults, 1 child, 1 baby (1 child seat, 1 baby seat) + 3 pieces of luggage ».
export function passagersTexte(personnes = {}, bagages = "", sieges = 0, langue = "en") {
  const p = motsDe(langue).personnes;
  const a = entier(personnes.adultes);
  const e = entier(personnes.enfants);
  const b = entier(personnes.bebes);
  const liste = [a ? compte(a, p.adulte) : "", e ? compte(e, p.enfant) : "", b ? compte(b, p.bebe) : ""].filter(Boolean).join(p.liaison);
  const siege = siegesTexte(sieges && typeof sieges === "object" ? sieges : { enfant: entier(sieges) }, langue);
  const gens = liste && siege ? remplir(p.siege, { liste, sieges: siege }) : liste || siege;
  const sac = String(bagages || "").trim();
  const mb = motsDe(langue).bagages;
  const bag = !sac || sac === "0" ? "" : /^\d+$/.test(sac) ? remplir(mb.avecPersonnes, { n: sac, unite: Number(sac) > 1 ? mb.unite[1] : mb.unite[0] }) : OUI.test(sac) ? mb.oui : sac;
  return [gens, bag].filter(Boolean).join(mb.liaison);
}

// ---- Durée, vol --------------------------------------------------------------------------------------------------------------------
// « about 3 hours », « environ 1,5 heure » : `heures` est le nombre déjà lu par lireDuree (trajet-calc.mjs), ou null.
export function dureeCourse(heures, langue = "en") {
  if (!heures) return "";
  const d = motsDe(langue).duree;
  const singulier = heures >= d.singulier[0] && heures <= d.singulier[1];
  return remplir(d.format, { n: String(heures).replace(".", d.virgule), unite: singulier ? d.unite[0] : d.unite[1] });
}
const PORT = /\b(pier|port|ferry|jetty|harbou?r)\b|ท่าเรือ/i;
const AEROPORT = /airport|aéroport|aeroport|สนามบิน/i;
// Le numéro de vol ou de bateau rejoint le lieu qui est un aéroport ou un port (« Krabi Airport, flight FD3217 »), sinon la prise en charge.
// `deja(lieu, vol)` : le numéro est déjà écrit dans ce lieu (volDejaDans, taxi-calc.mjs).
export function lieuxAvecVol(pickup = "", dropoff = "", vol = "", langue = "en", deja = () => false) {
  const v = String(vol || "").trim();
  if (!v) return { pickup, dropoff };
  if (deja(pickup, v) || deja(dropoff, v)) return { pickup, dropoff };
  const mots = motsDe(langue).lieuVol;
  const avec = (lieu) => {
    const mot = PORT.test(lieu) && !AEROPORT.test(lieu) ? mots.bateau : mots.vol;
    return [String(lieu || "").trim(), `${mot} ${v}`].filter(Boolean).join(", ");
  };
  const ici = (lieu) => AEROPORT.test(lieu) || PORT.test(lieu);
  if (!ici(pickup) && ici(dropoff)) return { pickup, dropoff: avec(dropoff) };
  return { pickup: avec(pickup), dropoff };
}

// ---- Ce que le catalogue n'a que dans une langue ---------------------------------------------------------------------------------
// Frais de parc d'un catalogue écrit en français ou en anglais, mis en français pour le voucher (même lecture que texteParcEn, operations-calc.mjs).
export function texteParcFr(texte) {
  let s = String(texte || "").replace(/\s*\n\s*/g, " ").trim();
  s = s.replace(/^(?:Selon destination|Depending on destination)\s*\(([^)]*)\)\s*/i, "$1, selon la destination");
  s = s.replace(/(\d+)\s*฿\s*à\s*(\d+)\s*฿/g, "$1 à $2 ฿").replace(/(\d+)\s+to\s+(\d+)/gi, "$1 à $2");
  s = s.replace(/^(?:Not included|Non inclus|Pas inclus)\b(?:\s*\([^)]*\))?(?:\s*,?\s*(?:paid separately|payé à part))?\s*[.,:;]?\s*/i, "");
  s = s.replace(/\(\s*([\d\s/฿]+?)\s*(?:thaï|Thai)\s*\)/gi, "(ressortissants thaïlandais $1)");
  s = s.replace(/\(\s*(?:Thaï|Thai)\s*:\s*/gi, "(ressortissants thaïlandais ");
  s = s.replace(/(?:Enfant thaï|Thai child)\s*:\s*/gi, "enfant thaïlandais ");
  s = s.replace(/(?:Adulte étranger|Foreign adult)\s*:\s*/gi, "adulte ").replace(/(?:Enfant étranger|Foreign child)\s*:\s*/gi, "enfant ").replace(/\b(?:Enfant|Child)\s*:\s*/gi, "enfant ");
  s = s.replace(/\/\s*(?:adulte étranger|foreign adult|adulte|adult)/gi, "par adulte").replace(/\/\s*(?:enfant|child)/gi, "par enfant");
  // Le signe de la monnaie du catalogue reste tel qu'il est écrit : aucun code de devise écrit en dur.
  s = s.replace(/\s*\|\s*/g, ", ").replace(/,?\s*(?:À régler en espèces sur place|To be paid in cash on site)/i, " ; à régler en espèces sur place");
  s = s.replace(/\s+/g, " ").replace(/\s+,/g, ",").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
  s = s.charAt(0).toUpperCase() + s.slice(1);
  s = s.replace(/[\s.,;:]+$/, "");
  // Aucune mention de paiement ajoutée : le texte du catalogue est imprimé tel quel (un fait de la prestation ne se déduit pas).
  return s;
}
// Frais de parc dans la langue du voucher : le français remet en forme le texte du catalogue (texteParcFr) ; une autre langue l'imprime tel qu'il est
// écrit, espaces nettoyés, sans rien traduire.
export const texteParc = (texte, langue) => (langue === "fr" ? texteParcFr(texte) : String(texte || "").replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim());
// Horaires du catalogue (« 09h00 - 16h00 (Journée) ») : l'heure normalisée, la parenthèse telle que le catalogue l'écrit ; rien pour des jours d'ouverture.
export function horairesBruts(horaires) {
  const premiere = String(horaires || "").split("\n")[0].trim();
  const m = premiere.match(/^(\d{1,2})[h:](\d{0,2})\s*(?:-|–|>|→)\s*(\d{1,2})[h:](\d{0,2})\s*(\(.*\))?$/);
  if (!m) return "";
  const hh = (h, mn) => `${h.padStart(2, "0")}:${(mn || "00").padEnd(2, "0")}`;
  return `${hh(m[1], m[2])} - ${hh(m[3], m[4])}${m[5] ? ` ${m[5]}` : ""}`;
}
// Durée du catalogue : la première ligne telle qu'elle est écrite.
export const dureeBrute = (duree) => String(duree || "").split("\n")[0].trim();
// Bateau du catalogue (« Speedboat Privé\nRattana Pier ») : la première ligne telle qu'elle est écrite, le quai sur la ligne qui le dit.
export function bateauBrut(bateau) {
  const lignes = String(bateau || "").split("\n").map((l) => l.trim()).filter(Boolean);
  return { bateau: lignes[0] || "", quai: lignes.slice(1).find((l) => /pier|quai|jetty|embarcad/i.test(l)) || "" };
}

// Le nom du fichier image (« Voucher INV-2026-001-1 - Jane.png », « Confirmation de réservation … »), dans la langue du voucher.
export function nomFichierLangue(numero, nom, booking, t) {
  const prenomOuNom = String(nom || "").trim().split(/\s+/)[0] || "client";
  return `${t(booking ? "fichier_booking" : "fichier_voucher")} ${numero} - ${prenomOuNom}`.replace(/[\\/:*?"<>|]/g, "").trim() + ".png";
}

// Les rôles d'un service à quad (« 1 driver + 1 passenger », ou « 1 conducteur + 1 passager » saisi ainsi) dans la langue du voucher.
export function rolesTexte(texte, langue = "en") {
  const r = motsDe(langue).roles;
  return String(texte || "")
    .replace(/(\d+)\s+(?:drivers?|conducteurs?)/gi, (_, n) => `${n} ${Number(n) > 1 ? r.driver[1] : r.driver[0]}`)
    .replace(/(\d+)\s+(?:passengers?|passagers?)/gi, (_, n) => `${n} ${Number(n) > 1 ? r.passenger[1] : r.passenger[0]}`);
}
// Les heures d'un horaire écrit dans le catalogue (« 08:00 - 15:30 (departure 09:00) ») dans la langue du voucher.
export const heuresDansTexte = (texte, langue = "en") => String(texte || "").replace(/\b(\d{1,2}):(\d{2})\b/g, (m) => heureBooking(m, langue));

// Les clés dont le texte figé à l'envoi n'est plus celui d'aujourd'hui (V3) : sert au bouton « Renvoyer avec les textes à jour ».
export const clesDifferentes = (figes, actuels) => Object.keys(figes || {}).filter((k) => k in (actuels || {}) && typeof figes[k] === "string" && figes[k] !== actuels[k]);
