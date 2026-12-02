// Règles d'une ligne dont le menu et les cartes de service ont besoin à l'ouverture. À part (02.12.2026) : chacune entraînait son module entier
// (les sorties du site et du carnet, l'écran du partenaire chauffeur) dans le premier écran. Leurs modules d'origine les réexportent.

// Demandes du site à traiter (badge du menu, demandes-site-calc.mjs).
export const aTraiter = (demandes) => demandes.filter((d) => d.statut === "nouvelle");

// La commission prévue est celle du partenaire tant qu'elle égale le montant qu'il a saisi (migration 115, courses-partenaire-calc.mjs). Sert
// aussi aux écrans de l'équipe.
export function commissionDuPartenaire(n) {
  return !!n && n.commission_prevue !== null && n.commission_prevue !== undefined && n.commission_partenaire !== null && n.commission_partenaire !== undefined && Number(n.commission_prevue) === Number(n.commission_partenaire);
}

// Les groupes de chiffres changent d'un pays à l'autre (« +33 6 39 98 00 02 », « +44 7700 900123 ») : on ne montre à part que l'indicatif,
// plutôt que de couper faux.
export function numeroAffiche(e164) {
  const m = /^\+(1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})(\d+)$/.exec(e164 || "");
  if (!m) return e164 || "";
  return `+${m[1]} ${m[2]}`;
}
