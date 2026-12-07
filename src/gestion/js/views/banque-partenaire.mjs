// Où payer un partenaire (audit du 07.12.2026) : titulaire, banque et compte avec « Copier » sur chaque ligne, sur sa fiche et en tête de la
// fenêtre du paiement. Réservé à qui voit les prix nets : les appelants ne passent rien sans ce droit.
import { h } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { boutonCopier } from "./copier.mjs";

const LIBELLES = [["titulaire", N_("Titulaire")], ["banque", N_("Banque")], ["compte", N_("Compte")], ["autre", N_("Autre")]];

// Les lignes remplies, dans l'ordre du virement ; une clé importée que l'écran ne connaît pas garde son nom.
export function lignesBanque(banque) {
  const b = banque || {};
  const autres = Object.keys(b).filter((k) => !LIBELLES.some(([c]) => c === k)).map((k) => [k, k.charAt(0).toUpperCase() + k.slice(1)]);
  return [...LIBELLES, ...autres]
    .map(([k, libelle]) => [libelle, String((typeof b[k] === "object" && b[k] ? JSON.stringify(b[k]) : b[k]) ?? "").trim()])
    .filter(([, valeur]) => valeur);
}

export function blocBanque(prive) {
  const lignes = lignesBanque(prive && prive.banque);
  if (!lignes.length) return null;
  return h("dl", { class: "banque-copie" }, lignes.map(([libelle, valeur]) => h("div", null, h("dt", null, tr(libelle)), h("dd", null, valeur), boutonCopier(valeur, tr(libelle)))));
}
