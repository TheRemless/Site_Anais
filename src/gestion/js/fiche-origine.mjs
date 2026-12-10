// D'où vient une fiche dossier (refonte fidèle à la maquette D, 07.12.2026) : l'écran d'une liste pose, à chaque affichage, son nom (texte
// français marqué N_, traduit à la lecture), son adresse et l'ordre de ses dossiers. La fiche en tire « ‹ Aujourd'hui » et ses flèches
// précédent / suivant. Gardé pour l'onglet seulement (sessionStorage) : un nouvel onglet repart de Dossiers.
const CLE = "gestion-fiche-origine";

export function poserOrigine({ libelle, href, ids = [] }) {
  try {
    sessionStorage.setItem(CLE, JSON.stringify({ libelle, href, ids: [...new Set(ids.filter(Boolean))] }));
  } catch {
    /* stockage plein ou refusé : la fiche retombe sur Dossiers */
  }
}

export function lireOrigine() {
  try {
    const o = JSON.parse(sessionStorage.getItem(CLE) || "null");
    return o && typeof o.href === "string" && /^#\//.test(o.href) && Array.isArray(o.ids) ? o : null;
  } catch {
    return null;
  }
}

// Précédent et suivant d'un dossier dans la liste d'origine ; null hors de la liste.
export function voisins(origine, id) {
  if (!origine) return null;
  const i = origine.ids.indexOf(id);
  return i < 0 ? null : { precedent: origine.ids[i - 1] || null, suivant: origine.ids[i + 1] || null, rang: i + 1, total: origine.ids.length };
}

// La provenance retenue pour une fiche, dans l'ordre : ce que son entrée d'historique sait déjà (`memo`), ce que les flèches précédent et
// suivant lui passent (`heritee`), enfin la dernière liste affichée quand elle est bien l'écran d'avant (`verifiee`). Une liste qui ne
// contient pas le dossier ne vaut rien.
export function origineRetenue({ memo = null, heritee = null, verifiee = null, id = "" } = {}) {
  return [memo, heritee, verifiee].find((o) => o && typeof o.href === "string" && Array.isArray(o.ids) && o.ids.includes(id)) || null;
}

// Rang de l'entrée d'historique à rejoindre pour revenir à `href`, en sautant les entrées du même écran que l'entrée courante (une fenêtre
// fermée en laisse une) ; null quand l'écran d'avant n'est pas celui-là. `pile` : les « #/… » des entrées.
export function rangDeRetour(pile, index, href) {
  const ecran = (a) => String(a || "").split("?")[0];
  let i = index - 1;
  while (i >= 0 && ecran(pile[i]) === ecran(pile[index])) i--;
  return i >= 0 && ecran(pile[i]) === ecran(href) ? i : null;
}
