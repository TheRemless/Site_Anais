// La disposition réglée par l'agence (reglages.ecrans) et, par-dessus, par la personne sur son appareil : menu, barre du bas, blocs d'Aujourd'hui,
// noms des statuts. Ce fichier est lu par la coque et l'accueil (premier écran) : listes et formulaires ont leurs propres fichiers, à la demande.
// Sans réglage, chaque fonction rend exactement ce que l'outil montrait avant.
import { libelleStatut } from "./calc.mjs";

let entreprise = {};
let cle = "";
let perso = null;
const memoire = new Map(); // stockage refusé : le choix personnel tient tant que l'outil reste ouvert
const objet = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});

export function reglerEcrans(conf, userId = "", entiteId = "") {
  entreprise = objet(conf);
  const k = `gestion-ecrans|${userId}|${entiteId}`;
  if (k !== cle) (cle = k), (perso = null);
}
export function lirePerso() {
  if (perso) return perso;
  try {
    perso = objet(JSON.parse(localStorage.getItem(cle) || "null"));
  } catch {
    perso = objet(memoire.get(cle));
  }
  return perso;
}
// Rend faux quand le navigateur refuse de garder le choix (navigation privée) : l'écran le dit au lieu de faire semblant.
export function ecrirePerso(valeur) {
  perso = objet(valeur);
  memoire.set(cle, perso);
  try {
    if (Object.keys(perso).length) localStorage.setItem(cle, JSON.stringify(perso));
    else localStorage.removeItem(cle);
    return true;
  } catch {
    return false;
  }
}
export const lireEntreprise = () => entreprise;

// Une section entière : celle de la personne remplace celle de l'entreprise (menu, barre, accueil).
export const section = (nom) => lirePerso()[nom] ?? entreprise[nom] ?? null;
export const signatureEcrans = () => JSON.stringify([section("menu"), section("barre")]);

// ---- Menu et barre du bas ------------------------------------------------------------------------------------------------------------
// Ces deux entrées ne se masquent pas : sans elles on ne revient ni à sa journée ni aux réglages qui défont le reste.
export const ENTREES_FIXES = ["tableau", "reglages"];
export const nomEcran = (c, defaut) => (((section("menu") || {}).noms || {})[c] || "").trim() || defaut;

// `base` : le menu de départ, partagerMenu(…) → { principales, reglages, autres: [{ titre, items }] }.
export function disposerMenu(base, conf = section("menu")) {
  const { haut, plus, masques } = objet(conf);
  if (!haut && !plus && !masques) return base;
  const caches = new Set((masques || []).filter((c) => !ENTREES_FIXES.includes(c)));
  const deBase = [...base.principales, ...base.autres.flatMap((g) => g.items)];
  const par = new Map(deBase.map((e) => [e.cle, e]));
  const choisies = (l) => [...new Set(l || [])].map((c) => par.get(c)).filter(Boolean);
  const enHaut = choisies(haut);
  const enPlus = choisies(plus).filter((e) => !enHaut.includes(e));
  // Un écran apparu depuis (module allumé) garde sa place de départ.
  const places = new Set([...enHaut, ...enPlus]);
  for (const e of deBase) if (!places.has(e)) (base.principales.includes(e) ? enHaut : enPlus).push(e);
  const vus = (l) => l.filter((e) => !caches.has(e.cle));
  return { regle: true, principales: vus(enHaut), reglages: base.reglages, autres: vus(enPlus).length ? [{ titre: "", items: vus(enPlus) }] : [] };
}
export const cleMasquee = (c, conf = section("menu")) => !ENTREES_FIXES.includes(c) && (objet(conf).masques || []).includes(c);

// Barre du bas : `defaut` = ongletsBarre(…) ; le réglage choisit les places 1, 2 et 4 (« Dire » au centre et « Plus » à la fin ne bougent pas).
export function disposerBarre(defaut, disponible, conf = section("barre")) {
  if (!Array.isArray(conf)) return defaut;
  const places = [defaut[0], defaut[1], defaut[3]];
  const prises = new Set();
  const choix = places.map((d, i) => {
    let c = conf[i] ?? d;
    if (c && !disponible(c)) c = d;
    if (!c || prises.has(c)) return null;
    prises.add(c);
    return c;
  });
  return [choix[0], choix[1], defaut[2], choix[2], defaut[4]].filter(Boolean);
}

// ---- Aujourd'hui ---------------------------------------------------------------------------------------------------------------------
export const BLOCS_COTE = ["prepare", "demandes", "afaire", "locations"];
export const BLOCS_PIED = ["boucler", "encaisse", "aencaisser"];
export const blocVisible = (b, conf = section("accueil")) => !(objet(conf).masques || []).includes(b);
export function ordreBlocs(conf = section("accueil")) {
  const choisis = (objet(conf).ordre || []).filter((b) => BLOCS_COTE.includes(b));
  return [...new Set([...choisis, ...BLOCS_COTE])];
}
export const ongletDepart = (conf = section("accueil")) => (objet(conf).depart === "afaire" ? "afaire" : "jour");

// ---- Statuts : seuls les noms changent, jamais leur sens. Ils valent pour toute l'entreprise. -----------------------------------------
export const statutRenomme = (famille, code) => String(objet(objet(entreprise.statuts)[famille])[code] || "").trim();
export const nomStatutDossier = (code) => statutRenomme("dossier", code) || libelleStatut(code);
