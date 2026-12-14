import { N_ } from "./i18n.mjs";

// Les comptes connus (banque_contreparties, migration 203) : la même reconnaissance que les règles du code (rapprocher.js), par le numéro
// de compte et la banque, sinon par le nom lu sur la ligne.
const enMajuscules = (x) => String(x ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
export function contrepartieConnue(m, connues = []) {
  const cp = (m && m.contrepartie) || {};
  const compte = String(cp.compte || "").replace(/\D/g, "");
  if (compte) return connues.find((k) => k.compte === compte && (!k.banque || !cp.banque || k.banque === cp.banque)) || null;
  return cp.nom ? connues.find((k) => !k.compte && enMajuscules(k.nom_cle) === enMajuscules(cp.nom)) || null : null;
}
export const nomConnu = (k) => (k ? [k.clients && k.clients.prenom, k.clients && k.clients.nom].filter(Boolean).join(" ") || (k.partenaires && k.partenaires.nom) || k.libelle || k.nom || k.nom_cle || "" : "");
export const GENRES_CONNUS = { client: N_("Client"), partenaire: N_("Partenaire"), associe: N_("Associée"), personne: N_("Personne"), fournisseur: N_("Fournisseur"), fiduciaire: N_("Fiduciaire"), interne: N_("Compte de l'entreprise"), autre: N_("Autre") };
