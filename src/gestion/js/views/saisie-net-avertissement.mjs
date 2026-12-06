// Saisie rapide d'un net, D15 : le net saisi dépasse le prix de vente du service ? Une phrase sous le champ, jamais un blocage. Chargé à la demande par saisie-net.mjs.
import { reglages } from "../etat.mjs";
import { h } from "../ui.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { netAuDessus } from "../avertissements-saisie-calc.mjs";
import { noeudAvertissements } from "./avertissements-saisie.mjs";

// `zone` : le bloc du champ ; `entree` : le champ du net total ; `r` : la réservation (son prix de vente, dans la devise de l'entreprise comme le net).
export function avertir(zone, entree, r) {
  let avert = zone.querySelector(".saisie-avert");
  if (!avert) zone.append((avert = h("div", { class: "saisie-avert" })));
  const m = lireMontant(entree.value);
  const devise = reglages().devise;
  const a = !m.erreur && netAuDessus({ net: m.valeur, qte: 1, unite: Number(r.montant_vente) }, { deviseVente: devise, deviseNet: devise });
  avert.replaceChildren(...[a ? noeudAvertissements([{ code: "net_superieur", ...a }], { devise }) : null].filter(Boolean));
}
