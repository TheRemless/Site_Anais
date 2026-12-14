// Types de partenaires réglés par l'agence (14.12.2026) : la liste que l'entreprise crée, renomme et ordonne. Elle vit dans ses réglages
// (partenaires.types) et la fiche partenaire garde la clé du type dans `groupe`. La zone (Krabi, Koh Samui…) est à part, dans le contact.
// Aucune dépendance au navigateur.
import { N_, tr } from "./i18n.mjs";

export const CLE_AUTRE = "autre";
// La liste de départ, celle d'avant : une entreprise qui n'a rien réglé ne voit aucune différence.
export const TYPES_DEPART = [
  { cle: "mer", depart: N_("Bateaux et excursions en mer") },
  { cle: "activite", depart: N_("Activités et expériences") },
  { cle: "location", depart: N_("Locations") },
  { cle: "transport", depart: N_("Transferts et taxis"), route: true },
  { cle: CLE_AUTRE, depart: N_("Autres") },
];
const CLE = /^(mer|activite|location|transport|autre|t_[a-z0-9]{4,12})$/;
export const LONGUEUR_NOM_TYPE = 60;
export const PLAFOND_TYPES = 60;
// La mention que lisent déjà le voucher et la feuille du jour pour reconnaître un partenaire de la route.
export const CATEGORIE_ROUTE = "Land transfers and taxis";

const departDe = (cle) => TYPES_DEPART.find((t) => t.cle === cle);
const normaliser = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function typesPartenaires(reglages) {
  const enregistres = ((reglages || {}).partenaires || {}).types;
  const vus = new Set();
  const liste = (Array.isArray(enregistres) ? enregistres : [])
    .filter((t) => t && CLE.test(t.cle) && !vus.has(t.cle) && vus.add(t.cle))
    .map((t) => ({ cle: t.cle, nom: String(t.nom || "").trim(), route: !!t.route }));
  const out = liste.length ? liste : TYPES_DEPART.map((t) => ({ cle: t.cle, nom: "", route: !!t.route }));
  if (!out.some((t) => t.cle === CLE_AUTRE)) out.push({ cle: CLE_AUTRE, nom: "", route: false });
  return out;
}

// Le nom donné par l'agence, sinon celui de départ dans la langue de la personne.
export const nomType = (t) => (t && t.nom) || (t && departDe(t.cle) ? tr(departDe(t.cle).depart) : "");
export const typeDuPartenaire = (p, types) => types.find((t) => t.cle === (p || {}).groupe) || types.find((t) => t.cle === CLE_AUTRE);

// Des fiches importées avaient une ville à la place du groupe (« Koh Samui ») : elle se lit comme leur zone tant que la fiche n'est pas
// réenregistrée, et l'enregistrement la range dans la zone au lieu de la perdre.
export const zoneDe = (p) => String(((p || {}).contact || {}).zone || "").trim() || (p && p.groupe && !CLE.test(p.groupe) ? String(p.groupe).trim() : "");

export function zonesDe(partenaires = []) {
  const par = new Map();
  for (const p of partenaires) {
    const z = zoneDe(p);
    if (z && !par.has(normaliser(z))) par.set(normaliser(z), z);
  }
  return [...par.values()].sort((a, b) => a.localeCompare(b));
}
export const memeZone = (p, zone) => normaliser(zoneDe(p)) === normaliser(zone);

export function nouvelleCleType(types, hasard = Math.random) {
  for (;;) {
    const cle = `t_${hasard().toString(36).slice(2, 8).padEnd(6, "0")}`;
    if (!types.some((t) => t.cle === cle)) return cle;
  }
}

// Ce qui empêche d'enregistrer la liste (texte français, à traduire à l'affichage).
export function erreurTypes(types) {
  if (types.length > PLAFOND_TYPES) return N_("Soixante types au plus.");
  if (types.some((t) => !departDe(t.cle) && !t.nom)) return N_("Un type n'a pas de nom.");
  if (types.some((t) => t.nom.length > LONGUEUR_NOM_TYPE)) return N_("Un nom de type fait au plus 60 caractères.");
  const noms = types.map((t) => normaliser(nomType(t)));
  if (new Set(noms).size !== noms.length) return N_("Deux types portent le même nom.");
  return null;
}

// La mention technique d'une fiche ne change QUE quand son type passe de « route » à « pas route » ou l'inverse. Une fiche qu'on réenregistre
// sans changer de type n'est jamais touchée. Ce que la mention remplace est gardé (contact.categorie_avant) et revient si on fait marche arrière.
// Rend { categorie, contact } à écrire, ou null.
export function suiviCategorie(partenaire, typeAvant, typeApres) {
  const avant = !!(typeAvant && typeAvant.route);
  const apres = !!(typeApres && typeApres.route);
  if (avant === apres) return null;
  const c = String((partenaire || {}).categorie || "");
  const contact = (partenaire || {}).contact || {};
  if (apres) return /transfert|transfer|minivan/i.test(c) ? null : { categorie: CATEGORIE_ROUTE, contact: c ? { ...contact, categorie_avant: c } : contact };
  if (c !== CATEGORIE_ROUTE) return null;
  const { categorie_avant: ancienne = "", ...reste } = contact;
  return { categorie: ancienne, contact: reste };
}
