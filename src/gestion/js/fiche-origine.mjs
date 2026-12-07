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
