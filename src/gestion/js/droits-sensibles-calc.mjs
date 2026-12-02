// Droits sensibles (migration 256) : ceux dont le gain alerte l'administration. La liste de départ est celle de permissions_sensibles() en base
// (tests/gestion-droits-sensibles.test.js compare les deux) ; l'éditeur la règle dans Administration (plateforme_reglages.droits_sensibles).
import { PERMISSIONS, TOUTES_PERMISSIONS } from "./defauts.mjs";

export const DEPART = Object.freeze({
  personne: Object.freeze(["reglages.ecrire", "exports.faire", "journal.voir", "partenaires.nets", "fiduciaire.gerer", "whatsapp.lire", "whatsapp.repondre", "whatsapp.regler", "banque.voir", "banque.rapprocher", "banque.regler", "salaires.voir", "salaires.gerer"]),
  role: Object.freeze(["finances.voir", "paiements.ecrire", "fiduciaire.preparer"]),
});
const codes = (l) => (Array.isArray(l) ? l.filter((c) => TOUTES_PERMISSIONS.includes(c)) : []);

// La liste en vigueur : celle de l'éditeur, sinon celle de départ. « personne » l'emporte sur « role » (il l'inclut).
export function listeEnVigueur(valeur) {
  const v = valeur && Array.isArray(valeur.personne) && Array.isArray(valeur.role) ? valeur : DEPART;
  const personne = codes(v.personne);
  return { personne, role: codes(v.role).filter((c) => !personne.includes(c)) };
}
// Le choix d'un droit : « » (aucune alerte), « role » (un rôle le gagne), « personne » (un rôle le gagne ou une personne le reçoit).
export const choixDe = (liste, code) => (liste.personne.includes(code) ? "personne" : liste.role.includes(code) ? "role" : "");
// Ce qui s'enregistre : {} quand le choix est la liste de départ, pour suivre ses évolutions.
export function aEnregistrer(choix) {
  const de = (x) => TOUTES_PERMISSIONS.filter((c) => choix[c] === x);
  const v = { personne: de("personne"), role: de("role") };
  const pareil = (a, b) => [...a].sort().join() === [...b].sort().join();
  return pareil(v.personne, DEPART.personne) && pareil(v.role, DEPART.role) ? {} : v;
}
export const parGroupe = () => {
  const l = PERMISSIONS.filter((p) => TOUTES_PERMISSIONS.includes(p.code));
  return [...new Set(l.map((p) => p.groupe))].map((g) => ({ groupe: g, droits: l.filter((p) => p.groupe === g) }));
};
