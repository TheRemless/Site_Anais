// L'aller-retour entre l'écran Comptabilité et une fiche. L'écran garde son adresse ; une fiche ouverte pour UN geste (« paiement=1 », « modifier=prix ») y ramène
// toute seule une fois le geste enregistré. Ouverte pour être lue, elle reste ouverte et le lien « Comptabilité » ramène.
import { naviguer } from "./etat.mjs";

export const CLE_ADRESSE_COMPTA = "gestion-compta-adresse";
export function adresseDeRetour() {
  try {
    return sessionStorage.getItem(CLE_ADRESSE_COMPTA) || "#/comptabilite";
  } catch {
    return "#/comptabilite";
  }
}
export function revenirALaCompta() {
  if (!/[?&]retour=compta(&|$)/.test(location.hash) || !/[?&](paiement|modifier)=/.test(location.hash)) return false;
  naviguer(adresseDeRetour());
  return true;
}
