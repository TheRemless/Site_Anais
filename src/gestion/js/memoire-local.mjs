// La mémoire de l'assistant en démonstration (?demo, store-local.mjs) : mêmes données et mêmes règles que la migration 186 (droits, refus,
// bornes, doublons, Oublier pendant 24 heures, journal). Tout reste dans le navigateur. Testé par tests/gestion-memoire.test.js.
import { HABITUDES_CARACTERES, HABITUDES_MAX, SOUVENIRS_CLIENT_CARACTERES, SOUVENIRS_CLIENT_MAX, cleSouvenir, longueur, propre, raisonRefus } from "./agent-memoire.mjs";

const JOUR_MS = 24 * 3600 * 1000;
const refus = (raison) => new Error(`memoire_refusee:${raison}`);
const interdit = () => new Error("memoire_non_permise");
const estAdmin = (perms) => perms.includes("reglages.ecrire");
const estAssistant = (perms) => perms.includes("dossiers.ecrire") && perms.includes("partenaires.lire");

// `data` : les tables de la démo (agent_memoire, agent_memoire_journal, clients) ; `permsDe(entiteId)` : les droits de la personne ;
// `userId` ; `uid()` ; `maintenant()` : date ISO.
export function memoireLocale({ data, permsDe, userId, uid, maintenant = () => new Date().toISOString() }) {
  data.agent_memoire = data.agent_memoire || [];
  data.agent_memoire_journal = data.agent_memoire_journal || [];
  const noter = (m, action, avant = null, apres = null) => data.agent_memoire_journal.push({ id: uid(), memoire_id: m.id, entite_id: m.entite_id, client_id: m.client_id, action, avant, apres, user_id: userId(), le: maintenant() });
  function controler(entiteId, clientId, texte, sauf = null) {
    const r = raisonRefus(texte, { client: !!clientId });
    if (r) throw refus(r);
    if (clientId && !(data.clients || []).some((c) => c.id === clientId && c.entite_id === entiteId)) throw new Error("memoire_client_autre_entreprise");
    const memes = data.agent_memoire.filter((m) => m.entite_id === entiteId && (m.client_id || null) === (clientId || null) && m.id !== sauf);
    const doublon = memes.find((m) => cleSouvenir(m.texte) === cleSouvenir(texte));
    if (doublon) return doublon;
    if (!sauf && memes.length >= (clientId ? SOUVENIRS_CLIENT_MAX : HABITUDES_MAX)) throw refus("plein");
    if (memes.reduce((n, m) => n + longueur(m.texte), 0) + longueur(propre(texte)) > (clientId ? SOUVENIRS_CLIENT_CARACTERES : HABITUDES_CARACTERES)) throw refus("plein");
    return null;
  }
  function inserer(entiteId, texte, clientId, source, conversationId = null) {
    const doublon = controler(entiteId, clientId, texte);
    if (doublon) return { id: doublon.id, texte: doublon.texte, deja: true };
    const t = maintenant();
    const m = { id: uid(), entite_id: entiteId, client_id: clientId || null, texte: propre(texte), source, conversation_id: conversationId, user_id: userId(), cree_le: t, modifie_le: t };
    data.agent_memoire.push(m);
    noter(m, "ajout", null, m.texte);
    return { id: m.id, texte: m.texte, deja: false };
  }
  const nomClient = (id) => {
    const c = (data.clients || []).find((x) => x.id === id);
    return c ? [c.prenom, c.nom].filter(Boolean).join(" ") : "";
  };
  return {
    lister(entiteId) {
      if (!estAdmin(permsDe(entiteId))) return [];
      return structuredClone(data.agent_memoire.filter((m) => m.entite_id === entiteId).map((m) => ({ ...m, client_nom: m.client_id ? nomClient(m.client_id) : "" }))).sort((a, b) => String(b.cree_le).localeCompare(String(a.cree_le)));
    },
    // L'outil retenir de l'Assistant (démo) : les droits de l'Assistant.
    retenir(entiteId, texte, clientId = null, conversationId = null) {
      if (!estAssistant(permsDe(entiteId))) throw interdit();
      return inserer(entiteId, texte, clientId, "assistant", conversationId);
    },
    ajouter(entiteId, texte, clientId = null) {
      if (!estAdmin(permsDe(entiteId))) throw interdit();
      return inserer(entiteId, texte, clientId, "ecran");
    },
    modifier(id, texte) {
      const m = data.agent_memoire.find((x) => x.id === id);
      if (!m || !estAdmin(permsDe(m.entite_id))) throw interdit();
      if (controler(m.entite_id, m.client_id, texte, m.id)) throw refus("doublon");
      const avant = m.texte;
      m.texte = propre(texte);
      m.modifie_le = maintenant();
      if (avant !== m.texte) noter(m, "modification", avant, m.texte);
      return { id: m.id, texte: m.texte };
    },
    supprimer(id, action = "suppression") {
      const m = data.agent_memoire.find((x) => x.id === id);
      // Un id inconnu : le même refus qu'hors de ses droits (R385-13), comme la base.
      if (!m) throw interdit();
      const perms = permsDe(m.entite_id);
      const auteur = m.user_id === userId() && m.source === "assistant" && Date.parse(maintenant()) - Date.parse(m.cree_le) < JOUR_MS && perms.includes("dossiers.ecrire");
      if (!(estAdmin(perms) || (action === "oubli" && auteur))) throw interdit();
      data.agent_memoire = data.agent_memoire.filter((x) => x.id !== id);
      // « Oublier » oublie vraiment (R385-07) : le texte part aussi des lignes du journal de ce souvenir, comme en base.
      if (action === "oubli") for (const j of data.agent_memoire_journal) if (j.memoire_id === id) (j.avant = null), (j.apres = null);
      noter(m, action, action === "oubli" ? null : m.texte, null);
      return true;
    },
    oublier(id) {
      return this.supprimer(id, "oubli");
    },
    // Une fiche client supprimée emporte ses souvenirs et leur journal, comme la base (on delete cascade).
    clientSupprime(clientId) {
      data.agent_memoire = data.agent_memoire.filter((m) => m.client_id !== clientId);
      data.agent_memoire_journal = data.agent_memoire_journal.filter((j) => j.client_id !== clientId);
    },
  };
}

// La phrase de démonstration qui fait retenir (« Retiens : … », « Souviens-toi que … », « Remember: … ») : le souvenir, ou "".
export function souvenirDemande(texte) {
  const m = /^\s*(?:retiens|souviens-toi|note pour la suite|remember)\s*(?:que|that)?\s*[:,]?\s*(.+)$/is.exec(String(texte || ""));
  return m ? propre(m[1]) : "";
}

// Les souvenirs posés dans une démo neuve (fictifs) : trois habitudes de l'entreprise et deux souvenirs d'un client.
export function souvenirsDemo({ entiteId, clientId = null, uid, maintenant = new Date() }) {
  const t = (jours) => new Date(maintenant.getTime() - jours * JOUR_MS).toISOString();
  const ligne = (texte, jours, client = null, source = "ecran") => ({ id: uid(), entite_id: entiteId, client_id: client, texte, source, conversation_id: null, user_id: null, cree_le: t(jours), modifie_le: t(jours) });
  return [
    ligne("On travaille toujours avec le même bateau pour la sortie aux îles.", 30),
    ligne("Pickup à 8 h pour l'excursion du matin, 7 h 30 pour les hôtels du nord.", 21, null, "assistant"),
    ligne("L'hôtel du bout de la plage : le chauffeur attend à l'entrée principale, pas à la réception.", 9, null, "assistant"),
    ...(clientId ? [ligne("Revient chaque année en décembre.", 14, clientId), ligne("Famille avec bébé : toujours un siège bébé dans la voiture.", 3, clientId, "assistant")] : []),
  ];
}
