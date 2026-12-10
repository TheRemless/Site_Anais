// « Votre saisie précédente a été reprise », en tête d'un écran dont le brouillon vient d'être rendu (mêmes mots que les fenêtres).
import { h } from "../ui.mjs";
import { tr } from "../i18n.mjs";

export function noteBrouillon(repartir) {
  return h("p", { class: "brouillon-note", role: "status" }, tr("Votre saisie précédente a été reprise."), h("button", { class: "lien", type: "button", onclick: repartir }, tr("Repartir de zéro")));
}
