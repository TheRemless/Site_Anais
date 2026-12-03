// Réponses WhatsApp préparées en 24 heures : par conversation, et par organisation (R431-09). Avant, le second compte prenait toutes les
// agences ensemble : une agence très active fermait « Préparer une réponse » et le tri chez les autres.
// La limite d'une organisation se règle par l'éditeur (quotas_organisation.wa_reponses_jour, migration 254) ; vide, ou avant la migration :
// LIMITE_BOITE_JOUR. Une lecture impossible ferme, jamais l'inverse.
import { limiteRetenue, lireQuota } from "../_socle/quota.js";
import { LIMITE_BOITE_JOUR, LIMITE_CONVERSATION_JOUR } from "./proposer.js";

export async function sousLimitesReponses(db, conv, { parConversation = LIMITE_CONVERSATION_JOUR, parOrganisation = LIMITE_BOITE_JOUR, maintenant = Date.now() } = {}) {
  if (!conv || !conv.organisation_id) return false;
  const depuis = new Date(maintenant - 24 * 3600 * 1000).toISOString();
  const colonnes = "id, whatsapp_conversations!inner(organisation_id)";
  const compte = { count: "exact", head: true };
  const [parConv, parOrg, quota] = await Promise.all([
    db.from("whatsapp_propositions").select(colonnes, compte).eq("whatsapp_conversations.organisation_id", conv.organisation_id).eq("conversation_id", conv.id).gte("cree_le", depuis),
    db.from("whatsapp_propositions").select(colonnes, compte).eq("whatsapp_conversations.organisation_id", conv.organisation_id).gte("cree_le", depuis),
    lireQuota(db, conv.organisation_id),
  ]);
  if (parConv.error || parOrg.error || !quota.ok) return false;
  return (parConv.count || 0) < parConversation && (parOrg.count || 0) < limiteRetenue(quota.q, "wa_reponses_jour", parOrganisation, {});
}
