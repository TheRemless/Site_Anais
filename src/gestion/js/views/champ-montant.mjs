// Les champs de montant (06.12.2026). Jamais type="number" : il lisait « 1.800 » comme 1,8, et la virgule selon la langue de l'appareil.
// Un champ texte avec le clavier des décimales, lu par lireMontant (montant-calc.mjs) ; le montant compris s'écrit dessous pendant la
// frappe, ou la raison quand il ne se lit pas.
import { h, erreurChamp } from "../ui.mjs";
import { montantEnDevise, formatNombre, arrondi } from "../calc.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { tr, N_ } from "../i18n.mjs";

// Un champ vide n'a pas de phrase ici : chaque écran dit lui-même ce qu'il attend.
const REFUS = {
  negatif: N_("Le montant ne peut pas être négatif."),
  illisible: N_("Des chiffres seulement, sans lettre ni symbole."),
  ambigu: N_("Montant ambigu : écrivez 1800 ou 1800.50."),
  decimales: N_("Deux décimales au plus."),
  trop_grand: N_("Montant trop grand."),
};
export const refusMontant = (code) => tr(REFUS[code] || REFUS.illisible);

// Un nombre passé en valeur est arrondi au centime : « 33.333 » prérempli se relirait trente-trois mille.
export const entreeMontant = (attrs) => h("input", { type: "text", inputmode: "decimal", autocomplete: "off", enterkeyhint: "done", ...attrs, ...(typeof attrs.value === "number" ? { value: String(arrondi(attrs.value)) } : {}) });

// Pose sous `entree`, déjà placée dans son bloc, le montant compris. `devise` : un code, ou une fonction qui le donne.
// Rend la fonction à appeler quand le code pose lui-même une valeur ou change la devise.
export function montrerCompris(entree, devise = "") {
  const p = h("p", { class: "aide montant-compris", "aria-live": "polite" });
  const maj = () => {
    const t = String(entree.value).trim();
    // Rien tant que la frappe n'est pas finie sur un séparateur (« 12, », « 1' »).
    p.hidden = !t || /[.,'’]$/.test(t);
    if (p.hidden) return void (p.textContent = "");
    const lu = lireMontant(t);
    const code = typeof devise === "function" ? devise() : devise;
    p.classList.toggle("refus", !!lu.erreur);
    p.textContent = lu.erreur ? refusMontant(lu.erreur) : tr("Compris : {montant}", { montant: code ? montantEnDevise(lu.valeur, code) : formatNombre(lu.valeur) });
  };
  entree.addEventListener("input", () => {
    if (entree.getAttribute("aria-invalid")) erreurChamp(entree, null);
    maj();
  });
  entree.addEventListener("valeur-posee", maj);
  entree.after(p);
  maj();
  return maj;
}

// Le refus à l'envoi : une seule phrase sous le champ (celle de la frappe se retire), et le champ prend le focus.
export function refuserMontant(entree, message) {
  const p = entree.nextElementSibling;
  if (p?.classList.contains("montant-compris")) p.hidden = true;
  erreurChamp(entree, message);
  entree.focus();
}
