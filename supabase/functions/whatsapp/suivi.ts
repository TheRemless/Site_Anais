// Boîte WhatsApp, suivi (migration 62), lancé en tâche de fond par index.ts après chaque nouveau message :
//   - message du client : signal de paiement (sans IA), puis résumé de la conversation si besoin ;
//   - réponse de Nani depuis l'app : tâche pour une promesse (« je vous confirme demain »), puis résumé si besoin.
// Claude Haiku, sans réflexion, dans les plafonds de l'assistant (journal, usage « whatsapp »). Ne lève jamais ; chaque échec va dans la console.
import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { dateBangkok } from "../assistant/calc.js";
import { contexteTri, iaOuverte, journalEnCours } from "./reponse.ts";
import { libererQuota, quotaWhatsapp } from "../_socle/quota.js";
import { essaisAppelCourt, prenomTri } from "./proposer.js";
import { RESUME_ATTENTE_MS, descriptionAgence, lirePromesse, lireResume, parametresPromesse, parametresResume, peutEtrePromesse, resumeAFaire, sansColonneConversation, signalPaiement, tachePromesse } from "./suivi.js";
import { avecAutomatique, sansAutomatiques } from "./automatique.js";
import { dateOrganisation } from "../assistant/calc.js";
import { contexteDe, lireContexte } from "../_socle/contexte.js";

const absente = (e: { code?: string } | null) => !!e && (e.code === "42703" || e.code === "PGRST204");

async function lire(db: SupabaseClient, conversationId: string) {
  const { data: conv } = await db.from("whatsapp_conversations").select("*").eq("id", conversationId).maybeSingle();
  if (!conv || !("resume_le" in conv)) return null; // migration 62 absente : rien à faire
  // Ligne « non transmis » (migration 100) : jamais lue par l'IA.
  // Ni le message automatique de nuit (migration 132) : il n'entre pas dans le résumé et n'est jamais « le dernier message ».
  const { data: msgs } = await avecAutomatique((cols) => db.from("whatsapp_messages").select(cols).eq("conversation_id", conversationId).neq("type", "non_transmis").order("envoye_le", { ascending: false }).limit(60), "id, sens, type, texte, medias, envoye_le, supprime_le");
  return { conv, messages: [...sansAutomatiques(msgs)].reverse() };
}

export async function suiviApresMessage(db: SupabaseClient, conversationId: string, messageId: string) {
  const debut = Date.now();
  try {
    let lu = await lire(db, conversationId);
    if (!lu) return;
    const message = lu.messages.find((m) => m.id === messageId);
    // Sans IA, toujours : le signal de paiement.
    if (message && message.sens === "entrant") await paiement(db, lu.conv, message);
    // Avant tout appel à Claude, les mêmes garde-fous que la réponse préparée : contact réglé sur « jamais » (Contact personnel), conversation
    // à trier, agent éteint dans l'entreprise. Rien ne part alors chez Anthropic. Partenaire, chauffeur, hôtel et apporteur sont suivis
    // comme un client (migration 69) : ni leur type ni le numéro d'une fiche partenaire ne coupent le résumé ou la promesse.
    if (!(await iaPermise(db, lu.conv))) return;
    const cle = Deno.env.get("ANTHROPIC_API_KEY");
    if (!cle) return;
    const anthropic = new Anthropic({ apiKey: cle });
    // Une promesse en panne n'empêche pas le résumé.
    if (message && message.sens === "sortant" && peutEtrePromesse(message.texte))
      await promesse(db, anthropic, lu.conv, message, debut).catch((err) => console.error("whatsapp : promesse", String((err as Error)?.message || err).slice(0, 200)));
    // Le résumé attend la fin d'une rafale : seulement si ce message est toujours le dernier après l'attente.
    await new Promise((ok) => setTimeout(ok, RESUME_ATTENTE_MS));
    lu = await lire(db, conversationId);
    if (lu && resumeAFaire(lu.conv, lu.messages, messageId)) await resumer(db, anthropic, lu.conv, lu.messages, debut);
  } catch (err) {
    console.error("whatsapp : suivi", String((err as Error)?.message || err).slice(0, 200));
  }
}

// Lot L5 : qui écrit (le prénom de l'équipe de l'entreprise de la conversation, sinon du numéro) et ce qu'est l'agence, lus dans les réglages.
async function voixSuivi(db: SupabaseClient, conv: Record<string, any>) {
  const { entreprises } = await contexteTri(db, conv as any);
  const ici = [...entreprises.filter((e) => e.id === conv.entite_id), ...entreprises.filter((e) => e.id !== conv.entite_id)];
  return { qui: prenomTri(ici), agence: descriptionAgence(ici) };
}
async function iaPermise(db: SupabaseClient, conv: Record<string, any>) {
  if (conv.reponses === "jamais" || !conv.entite_id) return false;
  // Réception suspendue ou assistant éteint dans l'entreprise de la conversation : rien chez Anthropic (audit sécurité n° 1).
  return await iaOuverte(db, conv as any);
}

async function paiement(db: SupabaseClient, conv: Record<string, any>, message: Record<string, any>) {
  let solde: number | null = null;
  if (conv.dossier_id) {
    const { data } = await db.from("dossiers_resume").select("total, recu").eq("dossier_id", conv.dossier_id).maybeSingle();
    if (data) solde = Number(data.total || 0) - Number(data.recu || 0);
  }
  const s = signalPaiement(conv, message, { solde });
  if (!s) return;
  const { error } = await db.from("whatsapp_conversations").update({ paiement_signale: s }).eq("id", conv.id);
  if (error && !absente(error)) console.error("whatsapp : signal de paiement", error.message);
}

async function promesse(db: SupabaseClient, anthropic: Anthropic, conv: Record<string, any>, message: Record<string, any>, debut: number) {
  // Le jour de la promesse dans le fuseau de l'organisation (lot L4). Illisible : le repli historique, comme avant le lot.
  const ajd = dateOrganisation(await lireContexte(db, conv.organisation_id).catch(() => contexteDe(null)));
  // Une tâche par conversation et par jour ; seulement dans une conversation rangée (la tâche appartient à une entreprise). Le jour est
  // réservé avant l'appel à Claude, en une écriture : deux messages rapprochés ne créent jamais deux tâches.
  if (!conv.entite_id || conv.promesse_le === ajd) return;
  // Lu avant de réserver : une lecture qui lève ne laisse ni place ni jour pris (R431-07).
  const { qui } = await voixSuivi(db, conv);
  const place = await quotaWhatsapp(db, conv);
  if (!place) return;
  const avant = conv.promesse_le ?? null;
  let jourPris = false;
  let tachePosee = false;
  const appels: { usage: Record<string, unknown>; modele: string }[] = [];
  const j = journalEnCours(db, appels, conv.organisation_id);
  // Bloc de sortie : appel abandonné, réponse sans promesse, journal ou tâche refusés par la base. La place part si aucune ligne du journal ne
  // l'a rendue, le jour aussi tant qu'aucune tâche n'est posée (sans cela, la prochaine promesse du jour était ignorée).
  try {
    const { data: reserve } = await db.from("whatsapp_conversations").update({ promesse_le: ajd }).eq("id", conv.id).or(`promesse_le.is.null,promesse_le.neq.${ajd}`).select("id");
    if (!reserve || !reserve.length) return;
    jourPris = true;
    // deno-lint-ignore no-explicit-any
    const r = await anthropic.messages.create(parametresPromesse(message.texte, ajd, { qui }) as any, essaisAppelCourt(debut));
    appels.push({ usage: r.usage as unknown as Record<string, unknown>, modele: r.model });
    await j.noter(conv.entite_id, "promesse");
    const p = lirePromesse(r, ajd);
    if (!p) return;
    const client = conv.client_id ? (await db.from("clients").select("prenom").eq("id", conv.client_id).maybeSingle()).data : null;
    const tache = tachePromesse({ conv, quoi: p.quoi, echeance: p.echeance, prenom: client?.prenom || "" });
    let { error } = await db.from("taches").insert(tache);
    // Migration 67 pas encore passée : la tâche s'écrit sans le lien vers la conversation (rapprochée comme avant par l'Assistant).
    if (error && sansColonneConversation(error)) {
      const { whatsapp_conversation_id: _c, ...sansLien } = tache as Record<string, unknown>;
      ({ error } = await db.from("taches").insert(sansLien));
    }
    if (error) return console.error("whatsapp : tâche de promesse", error.message);
    tachePosee = true;
  } finally {
    try {
      if (jourPris && !tachePosee) await db.from("whatsapp_conversations").update({ promesse_le: avant }).eq("id", conv.id).eq("promesse_le", ajd);
    } finally {
      if (!j.inseree) await libererQuota(db, place);
    }
  }
}

async function resumer(db: SupabaseClient, anthropic: Anthropic, conv: Record<string, any>, messages: Record<string, any>[], debut: number) {
  const voix = await voixSuivi(db, conv);
  const place = await quotaWhatsapp(db, conv);
  if (!place) return;
  const depart = new Date().toISOString();
  const appels: { usage: Record<string, unknown>; modele: string }[] = [];
  const j = journalEnCours(db, appels, conv.organisation_id);
  let resume: string | null = null;
  let arret: string | null = null;
  try {
    // deno-lint-ignore no-explicit-any
    const r = await anthropic.messages.create(parametresResume(messages, voix) as any, essaisAppelCourt(debut));
    appels.push({ usage: r.usage as unknown as Record<string, unknown>, modele: r.model });
    await j.noter(conv.entite_id, "resume");
    resume = lireResume(r);
    arret = r.stop_reason;
  } finally {
    if (!j.inseree) await libererQuota(db, place);
  }
  if (!resume) return console.error("whatsapp : résumé vide", arret);
  // Écrit seulement si aucun résumé plus récent n'est arrivé entre-temps (un traitement plus lent ne remplace pas un résumé plus complet).
  const { error } = await db.from("whatsapp_conversations").update({ resume, resume_le: depart }).eq("id", conv.id).or(`resume_le.is.null,resume_le.lt.${depart}`);
  if (error && !absente(error)) console.error("whatsapp : résumé non gardé", error.message);
}
