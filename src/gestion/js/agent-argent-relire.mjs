// Une question de la comptabilité relue au clic d'une carte de l'Assistant : les mêmes lectures et la même préparation que l'écran Comptabilité.
// À part : la carte d'argent ne charge ce code que pour une question.
import { accesDeLaPersonne } from "./comptabilite-personne.mjs";
import { chargerMois, chargerQuestions } from "./comptabilite-donnees.mjs";
import { preparer } from "./controles-compta-actions.mjs";

export { preparer };
export const questionsDuMois = async (mois, ajd) => chargerQuestions(await chargerMois({ acces: accesDeLaPersonne(), mois, ajd }));
