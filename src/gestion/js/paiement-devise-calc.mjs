// Un paiement reçu dans une autre devise (refonte de la fiche, geste D10). Rien n'est prérempli : la personne dit ce que le client a payé (devise et montant
// d'origine) ET ce que cela compte dans la devise du dossier (l'équivalent, au taux du jour de la banque). Les deux sont obligatoires, sinon un montant d'origine
// resté seul passait pour le montant du dossier, ou l'inverse. Aucun accès au navigateur : tout se vérifie avec node --test.
import { lireMontant } from "./montant-calc.mjs";

// Rend { erreur, detail, origine, montant } :
//   erreur « devise » : un montant d'origine sans devise ; « meme_devise » : la devise d'origine est celle du dossier (ce n'est pas une autre devise) ;
//   « origine » : le montant d'origine manque ou ne se lit pas ; « equivalent » : l'équivalent manque ou ne se lit pas (autre devise) ; « montant » : montant ordinaire illisible.
//   `detail` : la raison de lireMontant (vide, ambigu, decimales…), pour la phrase sous le champ.
export function devisePaiement({ devise = "", origine = "", montant = "", devisePrincipale = "" } = {}) {
  const autre = String(devise || "").trim();
  const texteOrigine = String(origine ?? "").trim();
  const m = lireMontant(montant);
  if (!autre && !texteOrigine) return m.valeur > 0 ? { erreur: null, origine: null, montant: m.valeur } : { erreur: "montant", detail: m.erreur || "nul", origine: null, montant: null };
  if (!autre) return { erreur: "devise", origine: null, montant: null };
  if (devisePrincipale && autre === devisePrincipale) return { erreur: "meme_devise", origine: null, montant: null };
  const o = lireMontant(origine);
  if (!(o.valeur > 0)) return { erreur: "origine", detail: o.erreur || "nul", origine: null, montant: null };
  if (!(m.valeur > 0)) return { erreur: "equivalent", detail: m.erreur || "nul", origine: o.valeur, montant: null };
  return { erreur: null, origine: o.valeur, montant: m.valeur };
}
