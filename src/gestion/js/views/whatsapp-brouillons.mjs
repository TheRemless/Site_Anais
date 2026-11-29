// Brouillons de l'écran WhatsApp partagés entre les appareils de la personne (migration 136, complément du 29.11.2026).
// La source affichée reste locale (brouillonsLibres pour le message libre, la Map des réponses préparées retouchées) : ce module en garde une
// copie dans whatsapp_brouillons et y reprend ce qui a été écrit ailleurs. Règles (whatsapp-brouillons-calc.mjs) : enregistrement environ
// 800 ms après la dernière frappe, tout de suite si la page se cache, se ferme ou qu'on quitte la conversation ; une version d'un autre appareil
// ne remplace jamais un champ qui a le focus ou où l'on a tapé depuis moins de 5 s ; l'envoi vide la base dans sa transaction.
// Base sans la migration 136 (whatsappBrouillons rend null) : rien ne part, les brouillons restent dans l'onglet comme avant.
import { cleBrouillon, lireCle, reconcilier, enregistreurBrouillons } from "../whatsapp-brouillons-calc.mjs";

// store : whatsappBrouillons, whatsappGarderBrouillon, ecouterBrouillonsWhatsApp. libres : brouillonsLibres. brouillons : Map proposition → texte.
// champ(conversationId) : { zone, mode, propId, appliquer() } du champ de cette conversation s'il existe. envoiDe(conversationId) : l'identifiant
// d'envoi du message libre, s'il en a un.
export function synchroBrouillons({ store, libres, brouillons, champ = () => null, propositionOuverte = () => true }) {
  const etats = new Map(); // cle → { base, sale }
  const frappes = new Map(); // conversation → instant de la dernière frappe
  let actif = false;
  let arreterEcoute = null;
  const etatDe = (cle) => etats.get(cle) || { base: null, sale: false };
  const texteLocal = ({ conversation_id, proposition_id }) => (proposition_id ? brouillons.get(proposition_id) || "" : libres.texte(conversation_id));
  const ecrireLocal = ({ conversation_id, proposition_id }, texte) => {
    if (proposition_id) {
      if (texte) brouillons.set(proposition_id, texte);
      else brouillons.delete(proposition_id);
    } else libres.garder(conversation_id, texte);
  };
  const enreg = enregistreurBrouillons({
    ecrire: (cle, v) => store.whatsappGarderBrouillon(v),
    surEcrit: (cle, v, r) => {
      if (r.refuse === "plus_recent") return perdu(cle, v, r);
      // Ce qui est parti est encore ce qui est affiché : propre. Sinon une frappe plus récente est déjà en attente.
      const encore = texteLocal(lireCle(cle)) === v.texte;
      etats.set(cle, { base: r.efface ? null : r.maj_le || etatDe(cle).base, sale: !encore });
    },
    surEchec: () => {
      // Hors connexion ou refus : la valeur reste en attente ; le retour en ligne la renvoie.
    },
  });
  // R371-13 : le message libre porte son identifiant d'envoi dès la première version écrite en base (le même tant que le texte ne change
  // pas). Un autre onglet qui reçoit ce texte reprend cet identifiant : envoyé des deux côtés, il ne part qu'une fois.
  const envoiPartage = (conversationId, propositionId, texte) => (propositionId || !String(texte || "").trim() ? null : libres.envoiPour(conversationId, texte));
  const sousLesDoigts = (conversationId) => {
    const s = champ(conversationId);
    return !!s && typeof document !== "undefined" && document.activeElement === s.zone;
  };
  // R371-10 : la base a gardé une version tapée après celle-ci sur un autre appareil (cet appareil revient d'une frappe hors connexion).
  // Le plus récent reste en base et vient dans le champ s'il est libre ; le texte de cet appareil n'est pas perdu : le champ le propose
  // (« Remettre le texte de cet appareil »). Sous les doigts, rien ne bouge : la frappe suivante, plus récente, passera.
  // Le texte a changé depuis l'envoi refusé : la frappe plus récente attend son tour, le champ reste « sale » (revue de code du 29.11 : sinon
  // une relecture arrivée avant elle la remplaçait par la version de l'autre appareil).
  function perdu(cle, v, r) {
    const ref = lireCle(cle);
    const encore = texteLocal(ref) === v.texte;
    etats.set(cle, { base: r.maj_le || null, sale: !encore });
    if (!encore || sousLesDoigts(ref.conversation_id)) return;
    ecrireLocal(ref, r.texte || "");
    if (!ref.proposition_id) libres.adopter(ref.conversation_id, r.texte || "", r.envoi_id);
    const s = champ(ref.conversation_id);
    if (s && (ref.proposition_id ? s.mode === "preparee" && s.propId === ref.proposition_id : s.mode === "libre")) {
      s.appliquer(r.texte || "");
      if (s.proposerTexte) s.proposerTexte(v.texte);
    }
  }
  // L'heure de la dernière frappe dans cette conversation (celle du texte qui part), ou maintenant.
  const heureFrappe = (conversationId) => new Date(frappes.get(conversationId) || Date.now()).toISOString();

  // Les versions du serveur : appliquées là où le champ est libre, poussées là où le local gagne.
  function recevoir(lignes) {
    const vues = new Map(lignes.map((b) => [cleBrouillon(b.conversation_id, b.proposition_id), b]));
    const cles = new Set([...vues.keys(), ...etats.keys()]);
    for (const cle of cles) {
      const ref = lireCle(cle);
      if (ref.proposition_id && !propositionOuverte(ref.proposition_id)) continue;
      const serveur = vues.get(cle) || null;
      const local = { texte: texteLocal(ref), ...etatDe(cle) };
      const d = reconcilier({ local, serveur, focus: sousLesDoigts(ref.conversation_id), derniereFrappe: frappes.get(ref.conversation_id) || 0 });
      if (d.action === "prendre") {
        ecrireLocal(ref, d.texte);
        if (!ref.proposition_id && serveur) libres.adopter(ref.conversation_id, d.texte, serveur.envoi_id);
        etats.set(cle, { base: d.base, sale: false });
        const s = champ(ref.conversation_id);
        // Seulement si le champ montre ce brouillon-là (le message libre, ou cette réponse préparée).
        if (s && (ref.proposition_id ? s.mode === "preparee" && s.propId === ref.proposition_id : s.mode === "libre")) s.appliquer(d.texte);
      } else if (d.action === "pousser") enreg.noter(cle, { ...ref, texte: local.texte, envoi_id: envoiPartage(ref.conversation_id, ref.proposition_id, local.texte), frappe_le: heureFrappe(ref.conversation_id) });
      else if (d.base !== undefined) etats.set(cle, { base: d.base, sale: false });
      // Même texte des deux côtés : l'identifiant d'envoi de la base est repris (deux onglets, un seul envoi).
      if (d.action === "garder" && serveur && !ref.proposition_id && serveur.texte === local.texte) libres.adopter(ref.conversation_id, local.texte, serveur.envoi_id);
    }
  }
  async function relire() {
    if (!actif) return;
    let lignes;
    try {
      lignes = await store.whatsappBrouillons();
    } catch {
      return; // lecture en échec : rien n'est effacé sur un doute
    }
    if (lignes === null) return void (actif = false);
    recevoir(lignes);
  }
  const toutDeSuite = () => void enreg.toutDeSuite();
  const surVisibilite = () => (document.visibilityState === "hidden" ? toutDeSuite() : relire());

  return {
    // Une fois par session de la personne : lecture des brouillons, écoute en direct, enregistrement quand la page se cache.
    async demarrer() {
      if (actif || !store.whatsappBrouillons || !store.whatsappGarderBrouillon) return;
      actif = true;
      await relire();
      if (!actif) return;
      if (store.ecouterBrouillonsWhatsApp) {
        let attente = null;
        arreterEcoute = store.ecouterBrouillonsWhatsApp(() => {
          clearTimeout(attente);
          attente = setTimeout(relire, 150);
        });
      }
      if (typeof document !== "undefined") document.addEventListener("visibilitychange", surVisibilite);
      if (typeof window !== "undefined") (window.addEventListener("pagehide", toutDeSuite), window.addEventListener("online", toutDeSuite));
    },
    arreter() {
      actif = false;
      if (arreterEcoute) arreterEcoute();
      arreterEcoute = null;
      etats.clear();
      frappes.clear();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", surVisibilite);
      if (typeof window !== "undefined") (window.removeEventListener("pagehide", toutDeSuite), window.removeEventListener("online", toutDeSuite));
    },
    // Le champ a changé sous les doigts : la copie partagée suit, en différé.
    frappe(conversationId, propositionId, texte) {
      frappes.set(conversationId, Date.now());
      if (!actif) return;
      const cle = cleBrouillon(conversationId, propositionId);
      etats.set(cle, { ...etatDe(cle), sale: true });
      enreg.noter(cle, { conversation_id: conversationId, proposition_id: propositionId || null, texte, envoi_id: envoiPartage(conversationId, propositionId, texte), frappe_le: heureFrappe(conversationId) });
    },
    // On quitte la conversation : ce qui attend part maintenant.
    quitter: (conversationId) => (actif ? enreg.toutDeSuite(`${conversationId}:`) : Promise.resolve()),
    // Juste avant l'envoi : plus rien ne doit réécrire le brouillon de ce qui part après la transaction qui le vide. Ce qui attend pour lui est
    // oublié, ce qui est en route est attendu (1,5 s au plus). Le brouillon de l'autre champ (message libre ou réponse préparée) n'est pas
    // touché : la base ne l'efface plus (R371-11).
    async avantEnvoi(conversationId, propositionId = null) {
      const cle = cleBrouillon(conversationId, propositionId);
      const enRoute = enreg.annuler(cle);
      await Promise.race([enRoute, new Promise((ok) => setTimeout(ok, 1500))]);
      etats.set(cle, { base: null, sale: false });
    },
    // Rien n'est parti (refus sûr, « Pas parti ») et le texte revient dans le champ : il redevient un brouillon partagé.
    rendu(conversationId, propositionId, texte) {
      if (!actif || !texte) return;
      const cle = cleBrouillon(conversationId, propositionId);
      etats.set(cle, { base: null, sale: true });
      enreg.noter(cle, { conversation_id: conversationId, proposition_id: propositionId || null, texte, envoi_id: envoiPartage(conversationId, propositionId, texte), frappe_le: new Date().toISOString() });
    },
    relire,
    actif: () => actif,
  };
}
