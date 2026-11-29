// D10 (vague 2 du 29.11.2026) : une phrase d'explication se lit en clair la première fois, puis devient une infobulle (icone « i », titre et
// nom accessible, atteignable au clavier). « Première fois » : la première visite où elle apparaît ; pendant cette visite elle reste en clair
// (un redessin ne la fait pas changer sous les yeux). Les alertes (montants, contenu interne) ne passent jamais par ici.
import { h, icone } from "../ui.mjs";

const CLE = "gestion-explique:";
const vuesCetteVisite = new Set();
const lireVu = (cle) => {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(CLE + cle) === "1";
  } catch {
    return false;
  }
};
// Rend vrai si la phrase doit s'écrire en clair (et note qu'elle a été vue).
export function enClair(cle) {
  if (vuesCetteVisite.has(cle)) return true;
  if (lireVu(cle)) return false;
  vuesCetteVisite.add(cle);
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(CLE + cle, "1");
  } catch {
    // stockage refusé : la phrase reste en clair à chaque visite
  }
  return true;
}
export function explication(cle, texte, { classe = "aide", balise = "span" } = {}) {
  if (enClair(cle)) return h(balise, { class: `${classe} explication` }, texte);
  return h("span", { class: "explication-info", tabindex: "0", role: "note", title: texte, "aria-label": texte }, icone("info", 16));
}
