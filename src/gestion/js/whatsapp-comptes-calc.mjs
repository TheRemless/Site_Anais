// Entreprises servies par le numéro WhatsApp de l'organisation (lot L10, whatsapp_compte_entites, migration 233) et leurs étiquettes à
// l'écran. Décision de Jérémy du 01.12.2026 : le nom court (posé par l'éditeur) ne s'affiche que si le numéro sert plusieurs entreprises ;
// une seule entreprise : ni étiquette ni filtre d'entreprise. Nom court vide : le nom de l'entreprise. Logique pure
// (tests/gestion-whatsapp-comptes-ecran.test.js).

// `entites` : les entreprises lues (id, nom, ordre) ; `liens` : les lignes de whatsapp_compte_entites (entite_id, libelle). Dans l'ordre des
// entreprises, puis par id (même ordre que entitesDuNumero côté fonctions).
export function entreprisesDuNumero(entites = [], liens = []) {
  const parId = new Map((liens || []).filter((l) => l && l.entite_id).map((l) => [l.entite_id, l]));
  return (entites || [])
    .filter((e) => e && parId.has(e.id))
    // `cle` : la clé de l'entreprise dans les données de la boîte (tri, étapes, filtres, classe de la pastille) = son slug ; une démo peut la
    // donner autrement (lien.cle).
    .map((e) => ({ id: e.id, nom: e.nom || "", ordre: e.ordre ?? 0, cle: String(parId.get(e.id).cle || e.slug || ""), libelle: String(parId.get(e.id).libelle || "").trim() || e.nom || "" }))
    .sort((a, b) => a.ordre - b.ordre || String(a.id).localeCompare(String(b.id)));
}

// Les étiquettes à montrer : aucune pour un numéro d'une seule entreprise.
export const etiquettesAffichees = (liste = []) => ((liste || []).length > 1 ? liste.map((e) => ({ id: e.id, libelle: e.libelle })) : []);

// Les filtres d'entreprise de la boîte, générés depuis le numéro (aucun pour une seule entreprise).
export const filtresEntreprises = (liste = []) => etiquettesAffichees(liste).map((e) => ({ valeur: `entite:${e.id}`, libelle: e.libelle, entite_id: e.id }));

// L'étiquette d'une conversation rangée : le nom court de son entreprise si le numéro en sert plusieurs, sinon rien.
export function etiquetteDe(liste = [], entiteId = null) {
  if (!entiteId) return null;
  return etiquettesAffichees(liste).find((e) => e.id === entiteId)?.libelle || null;
}
