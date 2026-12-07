// Les champs de montant (06.12.2026). Jamais type="number" : il lisait « 1.800 » comme 1,8, et la virgule selon la langue de l'appareil.
// Un champ texte avec le clavier des décimales, lu par lireMontant (montant-calc.mjs) ; le montant compris s'écrit dessous pendant la
// frappe, ou la raison quand il ne se lit pas.
import { h, erreurChamp, entreeMontant } from "../ui.mjs";
import { montantEnDevise, formatNombre } from "../calc.mjs";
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
// À l'envoi : un texte qui finit sur un séparateur est une frappe inachevée, pas un montant ambigu.
export const refusSaisie = (texte, code) => (/[.,'’]$/.test(String(texte).trim()) ? tr(N_("Montant incomplet : retirez le séparateur final.")) : refusMontant(code));

export { entreeMontant };

// Pose sous `entree`, déjà placée dans son bloc, le montant compris. `devise` : un code, ou une fonction qui le donne. `lire` : lireMontant
// (montant-calc.mjs), donné par l'appelant : ce module est chargé à la demande par le premier écran et ne doit pas dépendre d'un module partagé
// (le regroupement des fichiers de départ en ajouterait un).
// Rend la fonction à appeler quand le code pose lui-même une valeur ou change la devise.
export function montrerCompris(entree, devise, lire) {
  const p = h("p", { class: "aide montant-compris", "aria-live": "polite" });
  const maj = () => {
    const t = String(entree.value).trim();
    const lu = t ? lire(t, { signe: entree.hasAttribute("data-signe") }) : {};
    // Rien tant que la frappe n'est pas finie : sur un séparateur (« 12, », « 1' »), sur le seul signe, ou au milieu d'un groupe de milliers
    // (« 1 8 » avant « 1 800 »).
    p.hidden = !t || /[.,'’]$|^[-−–]$/.test(t) || (lu.erreur === "ambigu" && /[\s'’]\d{1,2}$/.test(t));
    if (p.hidden) return void (p.textContent = "");
    const code = typeof devise === "function" ? devise() : devise;
    p.classList.toggle("refus", !!lu.erreur);
    p.textContent = lu.erreur ? refusMontant(lu.erreur) : tr("Compris : {montant}", { montant: `${lu.valeur < 0 ? "- " : ""}${code ? montantEnDevise(lu.valeur, code) : formatNombre(lu.valeur)}` });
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

// À l'envoi : la valeur, null pour un champ vide, undefined quand il ne se lit pas (la raison alors sous le champ, qui prend le focus).
// `lire` : lireMontant (montant-calc.mjs), donné par l'appelant, comme pour montrerCompris.
export function montantDuChamp(entree, lire) {
  const lu = lire(entree.value);
  if (!lu.erreur) return lu.valeur;
  if (lu.erreur === "vide") return null;
  refuserMontant(entree, refusSaisie(entree.value, lu.erreur));
}
