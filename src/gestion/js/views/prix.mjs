// Un prix affiché et le droit de voir les nets : deux lignes que presque tous les écrans utilisent. À part (02.12.2026) : elles entraînaient
// l'écran Partenaires entier (et la lecture des brochures) dans le premier écran. partenaires.mjs les réexporte.
import { peut } from "../etat.mjs";
import { formatMontant } from "../calc.mjs";

export const prix = (n) => (n === null || n === undefined || n === "" ? "—" : formatMontant(n));
export const voitNets = () => peut("partenaires.nets");
