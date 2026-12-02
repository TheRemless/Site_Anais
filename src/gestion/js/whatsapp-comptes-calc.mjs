import { N_ } from "./i18n.mjs";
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

// Qui a quel droit WhatsApp (Réglages, lecture seule), comme whatsapp_peut en base (migration 146) : la permission dans une entreprise du
// numéro, ou un rôle « tous droits » de portée « toute » ; l'administratrice générale (super_admin) a les trois. Rend
// [{ user_id, nom, droits: ["lire", "repondre", "regler"] }] trié par nom, sans les personnes sans droit ni les comptes inactifs.
export const DROITS_WHATSAPP = Object.freeze([["whatsapp.lire", "lire"], ["whatsapp.repondre", "repondre"], ["whatsapp.regler", "regler"]]);
export function droitsWhatsAppParPersonne({ entites = [], membres = [], roles = [], profils = [], organisation = null } = {}) {
  const duNumero = new Set((entites || []).map((e) => e.id));
  const roleDe = new Map((roles || []).map((r) => [r.id, r]));
  const out = [];
  for (const p of profils || []) {
    if (!p || p.actif === false || (organisation && p.organisation_id && p.organisation_id !== organisation)) continue;
    const droits = new Set();
    if (p.super_admin) DROITS_WHATSAPP.forEach(([, d]) => droits.add(d));
    for (const m of membres || []) {
      if (m.user_id !== p.user_id || !duNumero.has(m.entite_id)) continue;
      const r = roleDe.get(m.role_id);
      if (!r) continue;
      for (const [perm, d] of DROITS_WHATSAPP) if ((r.tous_droits && r.portee === "toute") || (r.permissions || []).includes(perm)) droits.add(d);
    }
    if (droits.size) out.push({ user_id: p.user_id, nom: String(p.nom || p.email || "").trim(), droits: DROITS_WHATSAPP.map(([, d]) => d).filter((d) => droits.has(d)) });
  }
  return out.sort((a, b) => a.nom.localeCompare(b.nom));
}

// L'état du compte WhatsApp (whatsapp_comptes.statut) pour l'écran : clé et libellé français (traduit par l'écran).
export const ETATS_COMPTE = Object.freeze({ a_connecter: N_("À connecter"), lien_envoye: N_("Lien de connexion envoyé"), en_synchro: N_("Synchronisation en cours"), actif: N_("En service"), erreur: N_("En erreur"), retire: N_("Retiré") });
export const etatDuCompte = (c) => (c && ETATS_COMPTE[c.statut] ? { cle: c.statut, libelle: ETATS_COMPTE[c.statut] } : { cle: "a_connecter", libelle: ETATS_COMPTE.a_connecter });
