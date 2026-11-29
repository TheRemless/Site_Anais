// Reprendre une réponse interrompue (29.11.2026, « Assistant fluide ») : la fonction s'est arrêtée (panne, délai, crédit) après avoir gardé
// le message de la personne, sans réponse. « Relancer » repart de l'historique gardé, sans écrire une seconde fois le message : rien n'est
// en double, ni dans le fil ni dans ce qui part chez Claude. Logique pure, testée par tests/gestion-agent-envois.test.js.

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
