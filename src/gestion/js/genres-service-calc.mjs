// Genres de service créés par l'agence (14.12.2026) : « Cours de cuisine », « Plongée », « Location de scooter »… Chaque genre dit comment il se
// comporte (la famille de base, qui décide du voucher et de l'argent), son unité de prix, et les champs de l'agence à demander à la réservation.
// Ils vivent dans les réglages de l'entreprise (genres_service) ; un tarif et une réservation en gardent la clé dans details.genre.
// Aucune dépendance au navigateur.
import { N_ } from "./i18n.mjs";

const CLE = /^g_[a-z0-9]{4,12}$/;
export const FAMILLES_DE_BASE = ["excursion", "activite", "location", "transfert", "frais", "autre"];
export const LONGUEUR_NOM_GENRE = 60;
export const PLAFOND_GENRES = 60;
// Le modèle de voucher qu'un genre peut imposer (les mêmes que operations-calc.mjs, MODELES_VOUCHER et SANS_VOUCHER : un test les compare).
export const MODELES_GENRE = ["billet", "bateau", "transfert", "activite", "location", "aucun"];

const normaliser = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const cles = (l) => [...new Set((Array.isArray(l) ? l : []).filter((c) => typeof c === "string" && c))];
const rempli = (v) => v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "");

// La liste gardée, genres supprimés compris (marqués `supprime`) : ils retiennent leurs champs. Pour proposer un genre : genresProposes().
export function genresService(reglages) {
  const vus = new Set();
  return (Array.isArray((reglages || {}).genres_service) ? reglages.genres_service : [])
    .filter((g) => g && CLE.test(g.cle) && String(g.nom || "").trim() && !vus.has(g.cle) && vus.add(g.cle))
    .map((g) => {
      const champs = cles(g.champs);
      return { cle: g.cle, nom: String(g.nom).trim(), base: FAMILLES_DE_BASE.includes(g.base) ? g.base : "autre", unite: String(g.unite ?? "pp"), champs, requis: cles(g.requis).filter((c) => champs.includes(c)), ...(MODELES_GENRE.includes(g.modele) ? { modele: g.modele } : {}), ...(g.supprime ? { supprime: true } : {}) };
    });
}

export const genresProposes = (genres) => genres.filter((g) => !g.supprime);
// Les genres supprimés, moins les champs repris par un genre vivant ou libérés ; un genre supprimé qui ne retient plus rien disparaît.
export function retenusParLesSupprimes(supprimes, vivants, liberes = []) {
  const pris = new Set([...vivants.flatMap((g) => g.champs), ...liberes]);
  return supprimes.map((g) => ({ ...g, champs: g.champs.filter((c) => !pris.has(c)), requis: g.requis.filter((c) => !pris.has(c)) })).filter((g) => g.champs.length);
}

export function nouvelleCleGenre(genres, hasard = Math.random) {
  for (;;) {
    const cle = `g_${hasard().toString(36).slice(2, 8).padEnd(6, "0")}`;
    if (!genres.some((g) => g.cle === cle)) return cle;
  }
}

export function erreurGenres(genres) {
  if (genres.length > PLAFOND_GENRES) return N_("Soixante genres de service au plus.");
  if (genres.some((g) => !g.nom.trim())) return N_("Un genre de service n'a pas de nom.");
  if (genres.some((g) => g.nom.length > LONGUEUR_NOM_GENRE)) return N_("Un nom de genre fait au plus 60 caractères.");
  const noms = genres.map((g) => normaliser(g.nom));
  if (new Set(noms).size !== noms.length) return N_("Deux genres portent le même nom.");
  return null;
}

// Le genre d'un service : celui choisi sur la réservation, sinon celui de son tarif. « aucun » dit qu'on l'a retiré exprès.
export function genreDeService(genres, reservation, prestation) {
  const choisi = (((reservation || {}).details) || {}).genre;
  const cle = choisi || (((prestation || {}).details) || {}).genre || "";
  return genres.find((g) => g.cle === cle && !g.supprime) || null;
}

// Un champ rattaché à un genre ne se montre que pour lui ; un champ rattaché à aucun genre reste demandé partout, comme avant.
// Une valeur déjà saisie ne se cache jamais.
export const champVisible = (def, genres, genre, valeur) => rempli(valeur) || !!def.obligatoire || !genres.some((g) => g.champs.includes(def.cle)) || !!(genre && genre.champs.includes(def.cle));
export const champRequis = (def, genre) => !!def.obligatoire || !!(genre && genre.requis.includes(def.cle));
export const manquantsDuGenre = (defs, genres, genre, champs = {}) => defs.filter((d) => champVisible(d, genres, genre, champs[d.cle]) && champRequis(d, genre) && !rempli(champs[d.cle]));

// Ce qui s'imprime sur le voucher : « Libellé: valeur », une ligne par champ coché « imprimé sur le voucher ». Gardé dans la réservation
// (details.champs_voucher) : le voucher se dessine sans relire les champs, et son empreinte voit le changement.
export function texteChampsVoucher(defs, genres, genre, champs = {}, formater) {
  return defs
    .filter((d) => d.sur_documents && rempli(champs[d.cle]) && champVisible(d, genres, genre, champs[d.cle]))
    .map((d) => `${String(d.libelle).replace(/\s*[:\n]+\s*/g, " ").trim()}: ${String(formater(d, champs[d.cle])).replace(/\s*\n+\s*/g, " ").trim()}`)
    .join("\n");
}
export const lignesChampsVoucher = (texte) =>
  String(texte || "")
    .split("\n")
    .map((l) => {
      const i = l.indexOf(": ");
      return i > 0 ? [l.slice(0, i), l.slice(i + 2)] : null;
    })
    .filter(Boolean);
