// D8 (vague 2 de l'Assistant, 29.11.2026) : le menu « … » d'une conversation s'ouvre sous son bouton à partir de 900 px (souris), en feuille
// sur téléphone et tablette tactile. Même comportement et même style (.wa-menu-ancre) que le menu de l'écran WhatsApp (views/whatsapp.mjs,
// menuAncre, non exporté) : Échap ou un clic ailleurs le ferme et rend le focus au bouton, flèches haut et bas d'une entrée à l'autre.
// À réunir dans ui.mjs quand les deux PR seront fusionnées.
import { h } from "../ui.mjs";

export const menuAncrePossible = () => typeof matchMedia === "function" && matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine)").matches;
export function menuAncre(bouton, titre, contenu) {
  const entrees = [...contenu.querySelectorAll("button, a")];
  for (const e of entrees) e.setAttribute("role", "menuitem");
  const boite = h("div", { class: "wa-menu-ancre", role: "menu", "aria-label": titre }, ...entrees);
  const r = bouton.getBoundingClientRect();
  boite.style.top = `${Math.round(r.bottom + 6)}px`;
  boite.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
  bouton.setAttribute("aria-expanded", "true");
  const fermer = (rendreFocus = true) => {
    if (!boite.isConnected) return;
    boite.remove();
    bouton.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", dehors, true);
    document.removeEventListener("keydown", touche, true);
    if (rendreFocus && bouton.isConnected) bouton.focus({ preventScroll: true });
  };
  const dehors = (e) => !boite.contains(e.target) && e.target !== bouton && !bouton.contains(e.target) && fermer(false);
  const touche = (e) => {
    if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), fermer());
    if (e.key === "Tab") return void fermer(false);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const i = entrees.indexOf(document.activeElement);
      const j = (i + (e.key === "ArrowDown" ? 1 : entrees.length - 1)) % entrees.length;
      entrees[j < 0 ? 0 : j].focus();
    }
  };
  document.body.append(boite);
  // Gardé dans la fenêtre : un menu trop bas remonte au-dessus du bouton.
  const haut = boite.getBoundingClientRect();
  if (haut.bottom > window.innerHeight - 8) boite.style.top = `${Math.max(8, Math.round(r.top - haut.height - 6))}px`;
  document.addEventListener("pointerdown", dehors, true);
  document.addEventListener("keydown", touche, true);
  if (entrees[0]) entrees[0].focus({ preventScroll: true });
  return () => fermer();
}
