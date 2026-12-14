// Le simulateur posé dans le contexte d'un échange (ctx.simuler) par la fonction « agent » et par le banc d'essai. outils.js ne l'importe pas :
// les fonctions de la boîte WhatsApp, qui embarquent outils.js, ne portent pas les calculs des écrans (comme les outils comptables).
import { simulerCarte } from "./simulation-ecran.js";

// Les périodes et les paliers d'un tarif, lus en colonnes, reprennent leur place dans `details` comme à l'écran. Sans eux, la ligne est rendue
// telle quelle.
const avecDetails = (p) => (!p || p.details || !(p.saisons || p.paliers) ? p : { ...p, details: { saisons: p.saisons, paliers: p.paliers, ...(p.enfant !== null && p.enfant !== undefined && p.enfant !== "" ? { enfant: Number(p.enfant) } : {}) } });

// `charger(table)` : la lecture de l'échange (toutes entreprises en espace unifié) ; `reglagesDe(id)` : les réglages bruts d'une entreprise.
export const simulateurDe = ({ charger, reglagesDe, entiteId }) => async (carte) => {
  const [prestations, trajets, partenaires] = await Promise.all([charger("prestations"), charger("trajets"), charger("partenaires")]);
  return simulerCarte(carte, { catalogue: { prestations: prestations.map(avecDetails), trajets, partenaires }, reglagesDe, entiteId });
};
