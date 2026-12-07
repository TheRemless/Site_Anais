// Éditeur de document, D15 : les avertissements de saisie (date passée, net au-dessus du prix, contrat échu) sous la ligne d'un service, sans rien bloquer.
// Chargé à la demande par views/editeur.mjs, qui ne porte rien de ce code. Les calculs sont dans avertissements-saisie-calc.mjs ; le contrat ne se dit qu'une
// fois par partenaire, sur sa première ligne, d'où le calcul sur toutes les lignes du document.
import { peut, modeTaxi, partenaireDe } from "../etat.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { avertissementsLignes } from "../avertissements-saisie-calc.mjs";
import { noeudAvertissements } from "./avertissements-saisie.mjs";

// `liste` : l'élément qui porte les cartes de lignes ; chaque service y a une zone `[data-avert]`. `devise` : celle du document (prix et nets comparés dans la même).
export function poserAverts(liste, lignes, devise) {
  const taxi = modeTaxi();
  const avert = avertissementsLignes(lignes, { ajd: jourLocal(), partenaireDe, voitNets: peut("partenaires.nets"), taxi, deviseVente: devise, deviseNet: devise });
  for (const zone of liste.querySelectorAll("[data-avert]")) zone.replaceChildren(...[noeudAvertissements(avert.get(zone.getAttribute("data-avert")), { taxi, devise })].filter(Boolean));
}
