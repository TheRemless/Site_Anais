// Reprendre une réponse interrompue (29.11.2026, « Assistant fluide ») : la fonction s'est arrêtée (panne, délai, crédit) après avoir gardé
// le message de la personne, sans réponse. « Relancer » repart de l'historique gardé, sans écrire une seconde fois le message : rien n'est
// en double, ni dans le fil ni dans ce qui part chez Claude. Logique pure, testée par tests/gestion-agent-envois.test.js.
import { textesParLangue } from "../_socle/notifier.js";

// La demande est-elle une reprise ? Seulement dans une conversation existante, sans texte, sans fichier, sans conversation WhatsApp jointe
// (une reprise ne lit rien de neuf). Rend { reprise: false } pour une demande ordinaire, { reprise: true } ou { erreur }.
export function lireReprise(demande) {
  if (!demande || demande.reprendre !== true) return { reprise: false };
  const texte = typeof demande.texte === "string" ? demande.texte.trim() : "";
  const fichiers = Array.isArray(demande.fichiers) && demande.fichiers.length > 0;
  if (!demande.conversation_id || texte || fichiers || demande.whatsapp_conversation_id) return { erreur: "message_invalide" };
  return { reprise: true };
}

// Le dernier message gardé attend-il sa réponse ? Un message de la personne (texte, fichiers, résultats d'outils) ou un appel d'outil resté
// sans résultat. Une réponse déjà finie ne se reprend pas (« rien_a_reprendre ») : relancer deux fois ne refait pas deux réponses.
export function attendReponse(dernier) {
  if (!dernier) return false;
  const blocs = Array.isArray(dernier.contenu) ? dernier.contenu : [];
  if (dernier.role === "user") return true;
  return dernier.role === "assistant" && blocs.some((b) => b && b.type === "tool_use");
}

// L'identifiant d'envoi tiré par l'écran (migration 141) : un message renvoyé (« Pas de connexion » alors que la requête était arrivée,
// double appui ailleurs) n'est gardé qu'une fois. Seulement un uuid, et jamais pour une reprise (elle n'écrit pas de message).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function lireEnvoi(demande) {
  if (!demande || demande.reprendre === true) return null;
  return typeof demande.envoi_id === "string" && UUID.test(demande.envoi_id) ? demande.envoi_id.toLowerCase() : null;
}
// Le refus « deja_recu » de prendre_agent_conversation_envoi : rien n'est écrit, l'écran suit la conversation (la réponse est en cours ou
// gardée). Rend null pour toute autre réponse (lue par lirePrise).
export function dejaRecu(r, conversationId) {
  const d = r && r.data && typeof r.data === "object" ? r.data : null;
  return d && d.ok === false && d.raison === "deja_recu" ? { corps: { erreur: "deja_recu", conversation_id: conversationId }, status: 409 } : null;
}

// Le résultat d'une réponse finie pour le point de passage des notifications (migration 143) : ok, arret (la personne l'a arrêtée),
// trop_long (limite de durée), echec (tout le reste : refus, coupure, crédit, panne). Jamais un texte libre.
export function resultatFin(statut) {
  if (statut === "ok" || statut === "arret" || statut === "trop_long") return statut;
  return "echec";
}

// La langue de l'écran de la personne (AS-11) : en anglais, l'agent lui répond en anglais, cartes et titres compris. Les messages au client
// suivent leur règle (langue du client). Seulement « en » : le français est la langue des consignes, rien à ajouter.
export function ligneLangue(langue) {
  return langue === "en" ? "\nLangue de l'écran de la personne : anglais. Réponds dans la langue de son dernier message (français, anglais ou autre), en anglais seulement si ce message n'a pas de langue claire. Titres des cartes compris ; un message au client garde sa règle de langue." : "";
}

// Les données de la notification de fin de réponse pour notifier() du socle (PR 382) : textes en français et en anglais, sans rien de la
// conversation (ni titre, ni client, ni message), le lien vers la conversation, l'entreprise et le résultat.
// Les textes passent par textesParLangue du socle (lot L16, R421-04) : une personne en thaï reçoit l'anglais, pas le français que la base
// prendrait faute de texte « th ».
export function donneesFin({ conversationId, entiteId, resultat }) {
  const ok = resultat === "ok";
  return {
    textes: textesParLangue({
      fr: { titre: ok ? "Réponse de l'assistant prête" : "Réponse de l'assistant interrompue", corps: ok ? "Ouvrez la conversation pour la lire." : "Ouvrez la conversation pour la relancer." },
      en: { titre: ok ? "Assistant reply ready" : "Assistant reply interrupted", corps: ok ? "Open the conversation to read it." : "Open the conversation to restart it." },
    }),
    lien: `#/agent/${conversationId}`,
    entite: entiteId,
    resultat,
  };
}
