// Porte d'entrée de l'écran vers le contexte de l'organisation (lot L4) : fuseau, pays, indicatif, locale, devise, langue, options.
// Lit organisation() d'etat.mjs sans le modifier ; la logique pure et les défauts sont dans defauts-organisation.mjs (copie identique côté
// fonctions : supabase/functions/_socle/contexte.js). Les écrans demandent ici le jour local, l'heure locale et les formats, au lieu
// d'appeler Intl avec un fuseau ou une locale écrits à la main.
import { organisation } from "./etat.mjs";
import * as P from "./defauts-organisation.mjs";
import { reglerIndicatifPartenaires } from "./partenaires-calc.mjs";

// Calculé une fois par ligne d'organisation : l'état remplace la ligne à chaque chargement ou modification, le cache suit.
let derniere;
let courant = P.contexteDe(null);
export function contexteOrg() {
  const o = organisation();
  if (o !== derniere) {
    derniere = o;
    courant = P.contexteDe(o);
  }
  return courant;
}

export const jourLocal = (d) => P.jourLocal(contexteOrg(), d);
export const heureLocale = (d) => P.heureLocale(contexteOrg(), d);
export const heureMinuteLocale = (d) => P.heureMinuteLocale(contexteOrg(), d);
export const debutJourLocal = (d) => P.debutJourLocal(contexteOrg(), d);
export const formatMontant = (n, devise) => P.formatMontant(n, devise, contexteOrg());
export const formatNombre = (n) => P.formatNombre(n, contexteOrg());
export const formatDate = (v, o) => P.formatDate(v, contexteOrg(), o);
export const formatHeure = (v, o) => P.formatHeure(v, contexteOrg(), o);
export const optionActive = (cle) => P.optionActive(contexteOrg(), cle);
export const numeroLocal = (chiffres) => P.numeroLocal(chiffres, contexteOrg());

// Les numéros de partenaires écrits sans indicatif (« 081… ») prennent celui de l'organisation : partenaires-calc.mjs reste pur et
// demande le contexte par cette fonction.
reglerIndicatifPartenaires(() => contexteOrg());
