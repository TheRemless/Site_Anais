import { h } from "../ui.mjs";

// Styles des listes et écrans secondaires (refonte, lot Listes) : chargés à la demande par l'écran qui en a besoin,
// jamais par la feuille du premier écran (budget de l'ouverture).
export function chargerListesCss() {
  if (document.querySelector(`link[data-feuille="listes"]`)) return;
  document.head.append(h("link", { rel: "stylesheet", "data-feuille": "listes", href: new URL("css/listes.css", document.baseURI || "http://localhost/gestion/").href }));
}
