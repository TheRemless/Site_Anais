import { h } from "../ui.mjs";

// La feuille de style de la fiche (css/fiche.css) : posée par l'écran qui s'en sert, pas par index.html (le premier écran ne la porte pas). Rend une promesse :
// la fiche attend qu'elle soit là (ou 1,5 s au plus) pour ne pas se dessiner une fois sans style.
export function feuilleFiche() {
  if (typeof document === "undefined") return Promise.resolve();
  const deja = document.getElementById("feuille-fiche");
  if (deja) return deja._prete || Promise.resolve();
  let href;
  try {
    href = new URL("css/fiche.css", document.baseURI).href;
  } catch {
    return Promise.resolve(); // page sans adresse de base (essai hors navigateur) : rien à poser
  }
  const lien = h("link", { id: "feuille-fiche", rel: "stylesheet", href });
  lien._prete = new Promise((fin) => {
    lien.addEventListener("load", () => fin(), { once: true });
    lien.addEventListener("error", () => fin(), { once: true });
    setTimeout(fin, 1500);
  });
  document.head.append(lien);
  return lien._prete;
}
