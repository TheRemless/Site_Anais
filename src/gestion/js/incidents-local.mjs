// Les problèmes de l'Assistant dans la démonstration : les mêmes règles que la migration 290 (un incident par discussion à moins de 2 heures,
// carte validée puis contestée, copie sans net ni commission, états, éditeur seul), sur les données du navigateur. Rien ne quitte la page.
import { masquerNumeros, filtrerCarte, ETATS_MODIFIABLES, PR_VALIDE } from "./incidents-calc.mjs";

const DEUX_HEURES = 2 * 3600 * 1000;
const UN_JOUR = 24 * 3600 * 1000;
const RANG = ["ecartee", "desaccord", "outil", "validee_contestee"];
const liste = (data) => (data.assistant_incidents ||= []);

export function noterIncidentLocal(data, { conversationId, userId, source, message = "", constat = "", carteId = null, maintenant = Date.now() }) {
  const conv = (data.agent_conversations || []).find((c) => c.id === conversationId);
  if (!conv) return { ok: false, erreur: "conversation_refusee" };
  const cartes = (data.agent_cartes || []).filter((c) => c.conversation_id === conversationId);
  // La carte contestée est la dernière proposée avant ce que la personne vient d'écrire, comme la base.
  const dernierDit = (data.agent_messages || []).filter((m) => m.conversation_id === conversationId && m.role === "user" && !(Array.isArray(m.contenu) && m.contenu.some((b) => b.type === "tool_result"))).map((m) => m.cree_le || "").sort().pop() || new Date(maintenant).toISOString();
  const carte = carteId ? cartes.find((c) => c.id === carteId) || null : [...cartes].filter((c) => maintenant - Date.parse(c.cree_le) < 7 * UN_JOUR && c.cree_le <= dernierDit).sort((a, b) => String(b.cree_le).localeCompare(String(a.cree_le)))[0] || null;
  if (source === "desaccord" && !carte) return { ok: false, erreur: "sans_carte" };
  const vraie = source !== "ecartee" && carte && carte.statut === "validee" ? "validee_contestee" : source;
  const iso = new Date(maintenant).toISOString();
  const dit = masquerNumeros(message).slice(0, 2000);
  const note = masquerNumeros(constat).slice(0, 1200);
  const signal = { source: vraie, le: iso, user_id: userId, carte_id: carte ? carte.id : null, carte_statut: carte ? carte.statut : null, message: dit, constat: note };
  const l = liste(data);
  const ouvert = l.filter((x) => x.conversation_id === conversationId && ["nouveau", "analyse"].includes(x.etat) && maintenant - Date.parse(x.maj_le) < DEUX_HEURES).sort((a, b) => String(b.maj_le).localeCompare(String(a.maj_le)))[0];
  if (ouvert) {
    if (ouvert.signaux.length < 30) ouvert.signaux.push(signal);
    // La source la plus parlante l'emporte, comme la base.
    if (RANG.indexOf(vraie) > RANG.indexOf(ouvert.source)) ouvert.source = vraie;
    if (!ouvert.message) ouvert.message = dit;
    if (note) ouvert.constat = note;
    if (!ouvert.carte_id && carte) ouvert.carte_id = carte.id;
    if (carte) {
      const i = ouvert.cartes.findIndex((x) => x.id === carte.id);
      if (i >= 0) ouvert.cartes[i] = filtrerCarte(carte);
      else if (ouvert.cartes.length < 5) ouvert.cartes.push(filtrerCarte(carte));
    }
    ouvert.maj_le = iso;
    return { ok: true, id: ouvert.id };
  }
  if (l.filter((x) => x.user_id === userId && maintenant - Date.parse(x.cree_le) < UN_JOUR).length >= 40) return { ok: false, erreur: "trop_d_incidents" };
  const auteur = (data.profils || []).find((p) => p.user_id === userId);
  const entite = (data.entites || []).find((e) => e.id === conv.entite_id);
  const ligne = {
    id: crypto.randomUUID(), entite_id: conv.entite_id, conversation_id: conversationId, carte_id: carte ? carte.id : null, user_id: userId,
    auteur: String((auteur && auteur.nom) || "").split(/\s+/)[0] || "", entreprise: (entite && entite.nom) || "", source: vraie,
    message: dit, constat: note, cartes: carte ? [filtrerCarte(carte)] : [], signaux: [signal], etat: "nouveau", cause: "", pr: "", cas: "",
    cree_le: iso, maj_le: iso, analyse_le: null, corrige_le: null, verifie_le: null,
  };
  l.push(ligne);
  return { ok: true, id: ligne.id };
}

// `editeur` : peut_voir_retours() ; sinon seulement les incidents des discussions lisibles. Une discussion supprimée emporte les siens.
export function incidentsLocaux(data, { editeur, lisible }) {
  const convs = new Map((data.agent_conversations || []).map((c) => [c.id, c]));
  return structuredClone(liste(data).filter((x) => convs.has(x.conversation_id) && (editeur || lisible(convs.get(x.conversation_id))))).sort((a, b) => String(b.cree_le).localeCompare(String(a.cree_le)));
}

export function noterEtatLocal(data, id, { etat = null, cause = null, pr = null }, { editeur }) {
  if (!editeur) return { erreur: "droit" };
  if (etat === "verifie") return { ok: false, erreur: "verifie_par_le_banc" };
  if (etat !== null && !ETATS_MODIFIABLES.includes(etat)) return { ok: false, erreur: "etat_invalide" };
  if (cause !== null && cause.length > 2000) return { ok: false, erreur: "cause_trop_longue" };
  if (pr !== null && pr.trim() && !PR_VALIDE.test(pr.trim())) return { ok: false, erreur: "pr_invalide" };
  const x = liste(data).find((y) => y.id === id);
  if (!x) return { ok: false, erreur: "introuvable" };
  const iso = new Date().toISOString();
  if (cause !== null) x.cause = cause.trim();
  if (pr !== null) x.pr = pr.trim();
  if (etat !== null) {
    x.etat = etat;
    x.verifie_le = null;
    if (etat === "analyse") x.analyse_le = iso;
    if (etat === "corrige") x.corrige_le = iso;
    if (etat === "nouveau" || etat === "analyse") (x.corrige_le = null), (x.maj_le = iso);
  }
  return { ok: true };
}

export function supprimerIncidentLocal(data, id, { editeur }) {
  if (!editeur) return { erreur: "droit" };
  const avant = liste(data).length;
  data.assistant_incidents = liste(data).filter((x) => x.id !== id);
  return avant === data.assistant_incidents.length ? { ok: false, erreur: "introuvable" } : { ok: true };
}
