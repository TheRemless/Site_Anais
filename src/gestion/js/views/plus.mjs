// Longues listes : on dessine la première tranche, le reste vient à la demande. L'écran reste vif avec des milliers de lignes.
import { h } from "../ui.mjs";
import { tr } from "../i18n.mjs";

export const TRANCHE = 100;
export const boutonPlus = (restants, plus) => (restants > 0 ? h("p", { class: "lst-plus" }, h("button", { class: "secondaire", type: "button", onclick: plus }, tr("Afficher plus ({x} restants)", { x: restants }))) : null);
