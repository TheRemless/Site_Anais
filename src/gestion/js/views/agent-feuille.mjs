// La feuille de style des cartes d'annulation, de météo et de rappels (css/assistant.css) : posée une fois, à la première de ces cartes, comme css/banque.css.
import { h } from "../ui.mjs";

const CSS = "css/assistant.css";
export function poserFeuille() {
  if (typeof document === "undefined" || document.querySelector('link[data-feuille="assistant"]')) return;
  document.head.append(h("link", { rel: "stylesheet", "data-feuille": "assistant", href: new URL(CSS, document.baseURI).href }));
}
