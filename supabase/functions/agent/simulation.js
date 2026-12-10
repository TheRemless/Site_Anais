// Le simulateur posé dans le contexte d'un échange (ctx.simuler) par la fonction « agent » et par le banc d'essai. outils.js ne l'importe pas :
// les fonctions de la boîte WhatsApp, qui embarquent outils.js, ne portent pas les calculs des écrans (comme les outils comptables).
import { simulerCarte } from "./simulation-ecran.js";

// `charger(table)` : la lecture de l'échange (toutes entreprises en espace unifié) ; `reglagesDe(id)` : les réglages bruts d'une entreprise.
export const simulateurDe = ({ charger, reglagesDe, entiteId, aujourdhui = "" }) => async (carte) => {
  const [prestations, trajets, partenaires] = await Promise.all([charger("prestations"), charger("trajets"), charger("partenaires")]);
  return simulerCarte(carte, { catalogue: { prestations, trajets, partenaires }, reglagesDe, entiteId, aujourdhui });
};
