// Règles pures du choix avec recherche (liste-cherchable.mjs) : quelles listes le reçoivent, comment on cherche, quoi montrer.
// Aucune dépendance au navigateur.

// À partir de ce nombre de vrais choix, une liste déroulante oblige à faire défiler : elle reçoit la recherche.
export const SEUIL_RECHERCHE = 9;
// Au-delà, on ne dessine que les premiers et on demande de taper : un téléphone reste fluide avec des milliers de choix.
export const PLAFOND_AFFICHES = 100;
export const RECENTS_GARDES = 5;
// Les récents ne se proposent que sur une liste assez longue pour que ça fasse gagner du temps.
export const SEUIL_RECENTS = 15;

export const normaliser = (t) =>
  String(t || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export const aRechercher = (options, seuil = SEUIL_RECHERCHE) => options.filter((o) => o.valeur !== "").length >= seuil;

// `options` : [{ valeur, texte, groupe, detail, mots, inactif }]. Chaque mot tapé doit se retrouver dans le texte, le groupe ou les mots en plus.
// Les choix dont le texte commence par la saisie passent devant, à groupe égal l'ordre de la liste reste.
export function filtrerOptions(options, saisie) {
  const q = normaliser(saisie);
  if (!q) return options;
  const mots = q.split(" ");
  const trouves = options.filter((o) => {
    const t = normaliser(`${o.texte} ${o.groupe || ""} ${o.detail || ""} ${o.mots || ""}`);
    return mots.every((m) => t.includes(m));
  });
  const debut = (o) => (normaliser(o.texte).startsWith(q) ? 0 : 1);
  return trouves.map((o, i) => [o, i]).sort((a, b) => debut(a[0]) - debut(b[0]) || a[1] - b[1]).map(([o]) => o);
}

// Ce qui s'affiche : les derniers choix d'abord (sans saisie, sur une longue liste), puis la liste, coupée au plafond.
export function aAfficher(options, saisie, recents = []) {
  const trouves = filtrerOptions(options, saisie);
  const enTete = !normaliser(saisie) && options.length >= SEUIL_RECENTS ? recents.map((v) => options.find((o) => o.valeur === v && v !== "" && !o.inactif)).filter(Boolean).slice(0, RECENTS_GARDES) : [];
  return { recents: enTete, options: trouves.slice(0, PLAFOND_AFFICHES), caches: Math.max(0, trouves.length - PLAFOND_AFFICHES), trouves: trouves.length };
}

export const ajouterRecent = (recents, valeur) => (valeur === "" ? recents : [valeur, ...recents.filter((v) => v !== valeur)].slice(0, RECENTS_GARDES));
