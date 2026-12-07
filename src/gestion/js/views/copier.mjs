// « Copier » : un numéro, un e-mail ou un compte part dans le presse-papiers, sans le sélectionner à la main.
import { h, icone, toast } from "../ui.mjs";
import { tr } from "../i18n.mjs";

export async function copier(texte) {
  try {
    await navigator.clipboard.writeText(texte);
    toast(tr("Copié."));
    return true;
  } catch {
    toast(tr("Copie impossible dans ce navigateur."), true);
    return false;
  }
}
export const boutonCopier = (texte, quoi) => h("button", { class: "bouton-icone lien bouton-copier", type: "button", "aria-label": tr("Copier : {quoi}", { quoi }), title: tr("Copier"), onclick: () => copier(texte) }, icone("copier"));
