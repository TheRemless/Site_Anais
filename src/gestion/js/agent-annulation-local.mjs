// Démonstration : agent_annulation (migration 270) sur les données du navigateur, mêmes contrôles, mêmes refus. L'annulation elle-même est celle de la fiche
// (services_annuler, annulation_defaire et annulation_prevenue de la migration 267, copiées dans store-local-fiche.mjs) : la carte n'ajoute que sa propre note.
// Sans autre import que cette constante : la démonstration se charge à la demande, elle n'entraîne aucun calcul des écrans avec elle (budget de vitesse).
import { FENETRE_DEFAIRE_MIN as DELAI_DEFAIRE_MIN } from "./agent-defaire-calc.mjs";

const invalide = () => new Error("Réponse invalide");

const lignes = (data, c) => data.reservations.filter((r) => r.dossier_id === c.donnees.dossier_id && (c.donnees.reservation_ids || []).includes(r.id)).map((r) => ({ id: r.id, statut: r.statut, updated_at: r.updated_at }));
// `store` : le magasin de démonstration (les trois gestes de la fiche en sont des méthodes).
export async function agentAnnulationLocal(data, { carte: c, utilisateur, sauve, store }, p_geste) {
  if (!c || c.genre !== "annulation") return { ok: false, raison: "introuvable" };
  if (!p_geste) {
    if (c.statut !== "validee" || !c.resultat) return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
    if (c.resultat.defait_le) return { ok: true, deja: true, defait: true, resultat: structuredClone(c.resultat), reservations: lignes(data, c) };
    const annulationId = c.resultat.defaire && c.resultat.defaire.annulation_id;
    if (!annulationId) return { ok: false, raison: "ecran" };
    if (c.resultat.message_ouvert_le) return { ok: false, raison: "message", resultat: structuredClone(c.resultat) };
    if (Date.parse(c.resultat.fait_le) < Date.now() - DELAI_DEFAIRE_MIN * 60000) return { ok: false, raison: "delai", resultat: structuredClone(c.resultat) };
    const v = await store.annulationDefaire(annulationId);
    if (!v.ok) return { ok: false, raison: v.raison === "prevenu" ? "message" : v.quoi === "paiement" ? "paiement" : v.raison || "ecran", resultat: structuredClone(c.resultat) };
    c.resultat = { ...c.resultat, defait_le: new Date().toISOString(), defait_par: utilisateur.user_id };
    sauve();
    return { ok: true, defait: true, resultat: structuredClone(c.resultat), reservations: lignes(data, c), lignes: v.lignes };
  }
  if (c.statut === "validee" && c.resultat) return { ok: true, deja: true, resultat: structuredClone(c.resultat), reservations: lignes(data, c) };
  if (c.statut !== "proposee") return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
  if (!c.prise_le || c.prise_par !== utilisateur.user_id) return { ok: false, raison: c.prise_le ? "reprise" : "libre", par: c.prise_par || null };
  const d = c.donnees || {};
  if (!d.dossier_id || !Array.isArray(d.reservation_ids) || !Array.isArray(p_geste.services)) throw invalide();
  if (p_geste.services.some((x) => !d.reservation_ids.includes(x.id))) throw invalide();
  const motif = String(p_geste.motif || "").trim().slice(0, 300) || "Annulé depuis l'Assistant";
  const v = await store.servicesAnnuler({ dossierId: d.dossier_id, services: p_geste.services, motif, documents: p_geste.documents || [], annulerDossier: false });
  if (!v.ok) return { ...v, ok: false };
  const maintenant = new Date().toISOString();
  Object.assign(c, {
    statut: "validee",
    decide_le: maintenant,
    decide_par: utilisateur.user_id,
    resultat: { fait_le: maintenant, fait_par: utilisateur.user_id, dossier_id: d.dossier_id, services: p_geste.services.map((x) => x.id), annulation_id: v.annulation.id, dossier_annule: !!v.annulation.dossier_annule, defaire: { annulation_id: v.annulation.id } },
  });
  sauve();
  return { ok: true, resultat: structuredClone(c.resultat), reservations: lignes(data, c), lignes: v.lignes, annulation: v.annulation };
}
export async function agentAnnulationMessageLocal(data, { carte: c, sauve, store }) {
  if (!c || c.genre !== "annulation" || c.statut !== "validee" || !c.resultat) return { ok: false, raison: "introuvable" };
  if (c.resultat.message_ouvert_le) return { ok: true, deja: true, resultat: structuredClone(c.resultat) };
  if (c.resultat.defaire && c.resultat.defaire.annulation_id) await store.annulationPrevenue(c.resultat.defaire.annulation_id);
  c.resultat = { ...c.resultat, message_ouvert_le: new Date().toISOString() };
  sauve();
  return { ok: true, resultat: structuredClone(c.resultat) };
}

// ---- Défaire une carte hors argent (migration 271) ---------------------------------------------------------------------------------------------
const CLES_DEFAIRE = ["type", "reservation_id", "champ", "avant", "valeur", "version", "dossiers"];
const UUID = /^[0-9a-f-]{36}$/;
export async function agentNoterDefaireLocal({ carte: c, utilisateur, sauve }, defaire) {
  if (!c || !["modification", "dossier"].includes(c.genre)) return { ok: false, raison: "introuvable" };
  if (c.statut !== "validee") return { ok: false, raison: "decidee", statut: c.statut };
  if (c.resultat) return { ok: true, deja: true, resultat: structuredClone(c.resultat) };
  if (c.decide_par && c.decide_par !== utilisateur.user_id) return { ok: false, raison: "autre" };
  if (!defaire || typeof defaire !== "object" || Array.isArray(defaire) || JSON.stringify(defaire).length > 20000 || Object.keys(defaire).some((k) => !CLES_DEFAIRE.includes(k)) || defaire.type !== c.genre) throw invalide();
  if (c.genre === "modification") {
    if (!UUID.test(String(defaire.reservation_id || "")) || !defaire.champ || !("avant" in defaire) || !("valeur" in defaire) || defaire.reservation_id !== (c.donnees || {}).reservation_id) throw invalide();
  } else if (!Array.isArray(defaire.dossiers) || defaire.dossiers.length < 1 || defaire.dossiers.length > 4 || defaire.dossiers.some((x) => !x || !UUID.test(String(x.id || "")))) throw invalide();
  c.resultat = { fait_le: c.decide_le || new Date().toISOString(), fait_par: utilisateur.user_id, defaire: structuredClone(defaire) };
  sauve();
  return { ok: true, resultat: structuredClone(c.resultat) };
}
export async function agentMarquerDefaitLocal({ carte: c, sauve }) {
  if (!c || !["modification", "dossier"].includes(c.genre) || !c.resultat) return { ok: false, raison: "introuvable" };
  if (c.resultat.defait_le) return { ok: true, deja: true, resultat: structuredClone(c.resultat) };
  if (!c.resultat.defaire) return { ok: false, raison: "ecran" };
  if (Date.parse(c.resultat.fait_le) < Date.now() - DELAI_DEFAIRE_MIN * 60000) return { ok: false, raison: "delai" };
  c.resultat = { ...c.resultat, defait_le: new Date().toISOString() };
  sauve();
  return { ok: true, resultat: structuredClone(c.resultat) };
}
