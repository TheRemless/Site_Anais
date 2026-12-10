// État du contrat d'un partenaire (refonte D15, 06.12.2026) : la règle de la fiche partenaire (views/partenaires.mjs, etatContrat) et de
// l'avertissement de « Nouveau dossier » (avertissements-saisie-calc.mjs). Une seule définition. Fichier à part : le calcul des partenaires
// (partenaires-calc.mjs) sert aussi au premier écran, qui n'a pas à porter ce code.
// `ajd` : le jour (AAAA-MM-JJ). fini : la date de fin est passée ; bientot : elle tombe dans les trente jours ; attention : « À surveiller » posé à la main.
export const ajouterJoursIso = (iso, n) => {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + n * 86400000);
  return d.toISOString().slice(0, 10);
};
export function etatContratCalc(p, ajd) {
  const c = (p && p.contrat) || {};
  const fin = c.fin || null;
  const fini = !!fin && fin < ajd;
  const bientot = !!fin && !fini && fin <= ajouterJoursIso(ajd, 30);
  return { fin, fini, bientot, code: fini ? "fini" : bientot || c.etat === "attention" ? "attention" : "ok" };
}
