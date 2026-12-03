// Écran Comptabilité : les entreprises de l'organisation ouverte où la personne connectée a un droit comptable, dans l'ordre du menu, quelle que soit
// l'entreprise active. À part : le menu en a besoin à chaque affichage, le reste de l'écran se charge à son ouverture.
import { etat, entitesAccessibles, permissionsDe, voitToutDans, optionsOrganisation, organisationActiveId } from "./etat.mjs";
import { accesComptables } from "./comptabilite-acces.mjs";

export function accesDeLaPersonne() {
  const org = organisationActiveId();
  return accesComptables(entitesAccessibles().filter((e) => !org || !e.organisation_id || e.organisation_id === org).map((e) => ({ id: e.id, permissions: permissionsDe(e.id), reglages: etat.brut.reglages[e.id] || {}, publieSite: e.publie_site, options: optionsOrganisation(), voitTout: voitToutDans(e.id) })));
}

// Le nombre de questions vu la dernière fois que le mois à clôturer a été calculé, pour la pastille du menu : rien n'est lu au démarrage.
const CLE_QUESTIONS = "gestion-compta-questions";
const qui = () => `${etat.session && etat.session.id}|${organisationActiveId()}`;
export function questionsConnues() {
  try {
    const v = JSON.parse(localStorage.getItem(CLE_QUESTIONS) || "null");
    return v && v.qui === qui() ? Number(v.n) || 0 : 0;
  } catch {
    return 0;
  }
}
export function retenirQuestions(n) {
  try {
    localStorage.setItem(CLE_QUESTIONS, JSON.stringify({ qui: qui(), n }));
  } catch {
    // stockage refusé : pas de pastille
  }
}
