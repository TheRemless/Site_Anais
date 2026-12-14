// Champs propres à l'agence (constat AU-07, migration 187) : règles pures, les mêmes que la base. Aucune dépendance au navigateur.
// Une définition : { id, objet: client|dossier|reservation, cle, libelle, type, choix, ordre, obligatoire, sur_documents, masque_le }.
// Les valeurs vivent dans la colonne `champs` (objet jsonb) de la fiche client, du dossier ou de la réservation.
import { N_ } from "./i18n.mjs";

export const OBJETS_CHAMPS = [
  ["client", N_("Fiche client")],
  ["dossier", N_("Dossier")],
  ["reservation", N_("Réservation")],
];
export const TYPES_CHAMPS = [
  ["texte", N_("Texte")],
  ["nombre", N_("Nombre")],
  ["date", N_("Date")],
  ["oui_non", N_("Oui ou non")],
  ["liste", N_("Liste de choix")],
];
// Plafonds tenus aussi par la base (controler_champ_definition).
export const PLAFOND_ACTIFS = 20;
export const PLAFOND_TOTAL = 40;
export const PLAFOND_CHOIX = 50;
export const LONGUEUR_TEXTE = 500;
export const LONGUEUR_LIBELLE = 60;
export const LONGUEUR_CHOIX = 80;

const sansAccents = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "");

// « N° de passeport » → « no_de_passeport », unique parmi les clés déjà prises (masquées comprises) : « regime_2 » au besoin.
export function cleDepuisLibelle(libelle, prises = []) {
  let base = sansAccents(libelle).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36);
  if (!/^[a-z]/.test(base)) base = `champ_${base}`.replace(/_+$/, "");
  base = base.slice(0, 36) || "champ";
  const pris = new Set(prises);
  if (!pris.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!pris.has(`${base}_${i}`)) return `${base}_${i}`;
  return `${base}_${Date.now() % 1000}`;
}

export const actives = (defs = [], objet) => defs.filter((d) => d.objet === objet && !d.masque_le).sort((a, b) => (a.ordre || 0) - (b.ordre || 0) || String(a.libelle).localeCompare(String(b.libelle)));
export const masquees = (defs = [], objet) => defs.filter((d) => d.objet === objet && d.masque_le);

// Erreur d'une valeur typée pour sa définition (null si bonne), comme erreur_champ() en base. Une valeur nulle est « vide » et passe.
export function erreurValeur(def, v) {
  if (v === null || v === undefined) return null;
  switch (def.type) {
    case "texte":
      if (typeof v !== "string") return "texte attendu";
      return v.length > LONGUEUR_TEXTE ? "texte de plus de 500 caractères" : null;
    case "nombre":
      if (typeof v !== "number" || !Number.isFinite(v)) return "nombre attendu";
      return Math.abs(v) >= 1e12 ? "nombre trop grand" : null;
    case "date": {
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return "date attendue (AAAA-MM-JJ)";
      const d = new Date(`${v}T00:00:00Z`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return "date impossible";
      const an = d.getUTCFullYear();
      return an < 1900 || an > 2200 ? "date impossible" : null;
    }
    case "oui_non":
      return typeof v === "boolean" ? null : "oui ou non attendu";
    case "liste":
      return typeof v === "string" && (def.choix || []).includes(v) ? null : "valeur absente de la liste";
    default:
      return "type inconnu";
  }
}

export const champRempli = (v) => v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "");

// Les champs obligatoires actifs encore vides : « à compléter » sur la fiche (une fiche créée par WhatsApp ou l'Assistant n'en a pas).
export const aCompleter = (defs, objet, champs = {}) => actives(defs, objet).filter((d) => d.obligatoire && !champRempli((champs || {})[d.cle]));

// Saisie d'un formulaire (texte du contrôle, ou case cochée) → valeur typée. Rend { valeur } ou { erreur }.
export function valeurDepuisSaisie(def, brut) {
  if (def.type === "oui_non") {
    if (brut === "" || brut === null || brut === undefined) return { valeur: null };
    return { valeur: brut === true || brut === "oui" };
  }
  const t = String(brut ?? "").trim();
  if (t === "") return { valeur: null };
  if (def.type === "nombre") {
    const n = lireNombreSimple(t);
    return n === null ? { erreur: "nombre attendu" } : { valeur: n };
  }
  if (def.type === "date") {
    const e = erreurValeur(def, t);
    return e ? { erreur: e } : { valeur: t };
  }
  const e = erreurValeur(def, t);
  return e ? { erreur: e } : { valeur: t };
}

// « 12,5 », « 1 200 », « 1'200.50 » → nombre. Une seule virgule ou un seul point décimal.
export function lireNombreSimple(t) {
  const s = String(t).replace(/[\s  ']/g, "");
  if (!/^-?\d+([.,]\d+)?$/.test(s)) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// Le texte d'une valeur pour la fiche, la recherche et le compte rendu. `oui`/`non` et la date sont donnés par l'appelant (langue).
export function texteValeur(def, v, { oui = "oui", non = "non", date = (x) => x, nombre = (x) => String(x) } = {}) {
  if (!champRempli(v)) return "";
  if (def.type === "oui_non") return v ? oui : non;
  if (def.type === "date") return date(v);
  if (def.type === "nombre") return nombre(v);
  return String(v);
}

// Texte cherchable d'une fiche : les valeurs de ses champs actifs (les champs masqués ne se cherchent plus).
export const texteRecherche = (defs, objet, champs = {}) => actives(defs, objet).map((d) => texteValeur(d, (champs || {})[d.cle])).filter(Boolean).join(" ");

// Objet `champs` à écrire depuis un formulaire : les valeurs saisies des champs actifs, celles des champs masqués reprises telles quelles
// (la base refuse de les changer ou de les retirer), les clés inconnues gardées aussi. Rend null si rien ne change.
export function champsAEcrire(avant = {}, saisies = {}, defs, objet) {
  const sortie = { ...(avant || {}) };
  for (const d of actives(defs, objet)) {
    if (!(d.cle in saisies)) continue;
    const v = saisies[d.cle];
    if (champRempli(v)) sortie[d.cle] = v;
    else delete sortie[d.cle];
  }
  return JSON.stringify(trier(sortie)) === JSON.stringify(trier(avant || {})) ? null : sortie;
}
const trier = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

// Les valeurs à reporter sur une copie : champs actifs, valeurs encore admises. S'il manque alors un champ obligatoire, rien n'est reporté
// (la base accepte une fiche sans aucun champ, « à compléter », pas une fiche à moitié).
export function champsACopier(defs = [], objet, champs = {}) {
  const sortie = {};
  for (const d of actives(defs, objet)) {
    const v = (champs || {})[d.cle];
    if (champRempli(v) && !erreurValeur(d, v)) sortie[d.cle] = v;
  }
  return Object.keys(sortie).length && !aCompleter(defs, objet, sortie).length ? sortie : null;
}

// Contrôle d'une définition avant l'écriture, comme controler_champ_definition() : rend la liste des erreurs (vide si bonne).
export function erreursDefinition(def, existantes = [], { creation = !def.id } = {}) {
  const e = [];
  const libelle = String(def.libelle || "").trim();
  if (!libelle) e.push(N_("Donnez un libellé au champ."));
  else if (libelle.length > LONGUEUR_LIBELLE) e.push(N_("60 caractères au plus pour le libellé."));
  if (!TYPES_CHAMPS.some(([t]) => t === def.type)) e.push(N_("Choisissez le type du champ."));
  const choix = def.choix || [];
  if (def.type === "liste") {
    if (!choix.length) e.push(N_("Une liste a au moins un choix."));
    if (choix.length > PLAFOND_CHOIX) e.push(N_("50 choix au plus."));
    if (choix.some((c) => !c || c.length > LONGUEUR_CHOIX || c !== c.trim())) e.push(N_("Chaque choix fait de 1 à 80 caractères."));
    if (new Set(choix.map((c) => c.toLowerCase())).size !== choix.length) e.push(N_("Deux choix de la liste sont identiques."));
  }
  const memes = existantes.filter((x) => x.objet === def.objet && x.id !== def.id);
  if (creation || (def.masque_le === null && existantes.find((x) => x.id === def.id && x.masque_le))) {
    if (memes.filter((x) => !x.masque_le).length >= PLAFOND_ACTIFS) e.push(N_("Vingt champs actifs au plus sur une même fiche."));
  }
  if (creation && memes.length >= PLAFOND_TOTAL) e.push(N_("Quarante champs au plus sur une même fiche, masqués compris : effacez un champ masqué."));
  return e;
}

// Les choix saisis un par ligne : espaces retirés, lignes vides ignorées.
export const choixDepuisTexte = (t) => String(t || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

// Ordre après un déplacement d'un cran vers le haut (-1) ou le bas (+1) : rend [{ id, ordre }] à écrire.
export function deplacerChamp(defs, objet, id, sens) {
  const liste = actives(defs, objet);
  const i = liste.findIndex((d) => d.id === id);
  const j = i + sens;
  if (i < 0 || j < 0 || j >= liste.length) return [];
  const nouvel = [...liste];
  [nouvel[i], nouvel[j]] = [nouvel[j], nouvel[i]];
  return nouvel.map((d, k) => ({ id: d.id, ordre: (k + 1) * 10 })).filter((x) => liste.find((d) => d.id === x.id).ordre !== x.ordre);
}

// ---- Démonstration : ce que fait la base, sur les données du navigateur --------------------------------------------------------
// Contrôle des valeurs écrites depuis un formulaire (controler_champs). Rend l'erreur ou null.
export function erreurChampsEcrits(defs, objet, avant = {}, apres = {}, { creation = false } = {}) {
  const tous = defs.filter((d) => d.objet === objet);
  for (const [k, v] of Object.entries(apres || {})) {
    if (JSON.stringify((avant || {})[k]) === JSON.stringify(v)) continue;
    const d = tous.find((x) => x.cle === k);
    if (!d) return `Champ inconnu « ${k} » pour cette fiche.`;
    if (d.masque_le) return `Le champ « ${d.libelle} » est supprimé : restaurez-le pour modifier sa valeur.`;
    const e = erreurValeur(d, v);
    if (e) return `Champ « ${d.libelle} » : ${e}.`;
  }
  for (const k of Object.keys(avant || {})) if (!(k in (apres || {})) && tous.some((d) => d.cle === k && d.masque_le)) return "La valeur d'un champ supprimé reste gardée : elle ne s'efface pas ici.";
  if (!creation || Object.keys(apres || {}).length) for (const d of aCompleter(defs, objet, apres)) return `Champ obligatoire : « ${d.libelle} ».`;
  return null;
}
