// Où un paiement de ce moyen se verrait en banque. Une seule règle pour le passage à la banque et pour les questions de la comptabilité. Calcul pur.
export const PAR_VIREMENT = ["virement", "@banque"];
const plat = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const compteWise = (c) => /\bwise\b/i.test(`${c.banque || ""} ${c.libelle || ""}`);
// Un virement : les comptes bancaires. Un autre moyen (Wise, une banque nommée) : seulement un compte suivi qui porte ce nom. Espèces, carte, « autre » : aucun,
// on ne cherche pas. Sans moyen noté : les comptes bancaires, pour proposer, jamais pour accuser.
export function comptesDuMoyen(moyen, devise, comptes) {
  const memes = (comptes || []).filter((c) => c.actif !== false && plat(c.devise) === plat(devise));
  if (!moyen || PAR_VIREMENT.includes(moyen)) return memes.filter((c) => !compteWise(c));
  return ["especes", "autre"].includes(moyen) ? [] : memes.filter((c) => plat(`${c.banque || ""} ${c.libelle || ""}`).split(/[^a-z0-9]+/).includes(plat(moyen)));
}
// « banque » : à retrouver sur un relevé ; « hors » : ne passera jamais par la banque ; « sans » : personne n'a dit comment l'argent est arrivé.
export const classeMoyen = (moyen, devise, comptes) => (!moyen ? "sans" : PAR_VIREMENT.includes(moyen) || comptesDuMoyen(moyen, devise, comptes).length ? "banque" : "hors");
