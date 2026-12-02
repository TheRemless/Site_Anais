// Fonction « whatsapp-envoi », photo ou document joint depuis le champ de saisie de la boîte (WA-01, médias, 29.11.2026).
// Appelée par index.ts pour une demande multipart à l'adresse « ?piece=1 » (champs conversation_id, envoi_id, legende, montants_confirmes,
// fichier), une fois la session vérifiée et le corps lu (16 Mo au plus, 60 s au plus). Dépendances passées par l'appelant : la logique se
// teste sous Node (tests/gestion-whatsapp-piece.test.js) sans réseau ni base.
//
// Mêmes garde-fous que le texte et le voucher, du moins cher au plus cher, tout refus AVANT le dépôt du fichier :
//   1. conversation lue avec la session, whatsapp_peut_ecrire ; seule l'organisation servie par la fonction « whatsapp » (sa purge) ;
//   2. fenêtre de 24 h vue par la base ;
//   3. légende contrôlée comme un texte (contenuInterne : nets, commissions, noms de partenaires et de contacts typés) ; net d'un autre
//      service à confirmer ;
//   4. coexistence du numéro et fenêtre relues chez Telnyx ;
//   5. verrou par l'identifiant d'envoi, d'un seul tenant (whatsapp_ranger_envoi, migrations 135 et 136 : brouillon vidé dans la même
//      transaction). Un même identifiant ne range qu'un message.
// Puis : fichier déposé dans le bucket privé temporaire « whatsapp-sortant », URL signée de 15 minutes (seule voie documentée par Telnyx :
// un lien public qu'il télécharge), appel à Telnyx, message complété. Effacement du fichier : refus sûr tout de suite, sinon au statut
// « remis », « lu » ou « échec », au plus tard par la purge après une heure (comme le voucher).
import { fenetreOuverte } from "../whatsapp/proposer.js";
import { lireReponseTelnyx, corpsTelnyxImage, corpsTelnyxDocument, lienAvecVersion, cheminSortant, cheminSortantValide, mediaPiece, refusEnvoi, BUCKET_SORTANT } from "./calc.js";
import { coexistenceEtFenetre } from "./voucher.js";

// ctx : { sb, admin, fetch, cle, webhook, organisationAppelant, expediteur(org), contenuInterne, uuid(), maintenant(), journal(), auteur }
// demande : { conversation_id, envoi_id, legende, montants_confirmes, octets, piece: pieceAcceptee(...) }
export async function envoyerPiece(ctx, demande) {
  const rep = (status, corps) => ({ status, corps });
  const journal = ctx.journal || (() => {});
  const { sb, admin, piece } = { ...ctx, piece: demande.piece };

  // 1. La conversation, lue avec la session, et le droit d'y écrire.
  const lue = await sb.from("whatsapp_conversations").select("id, organisation_id, telephone, entite_id, dossier_id, reponses, type_contact, partenaire_id").eq("id", demande.conversation_id).maybeSingle();
  if (lue.error) return rep(500, { erreur: "base" });
  const conv = lue.data;
  if (!conv) return rep(403, { erreur: "droit_manquant" });
  const peut = await sb.rpc("whatsapp_peut_ecrire", { p_conversation: conv.id });
  if (peut.error || peut.data !== true) return rep(403, { erreur: "droit_manquant" });
  // L'organisation de l'appelant, vérifiée côté serveur (lot L10) : jamais d'envoi au nom d'une autre agence.
  if (!ctx.organisationAppelant || conv.organisation_id !== ctx.organisationAppelant) return rep(403, { erreur: "droit_manquant" });

  // 2. Fenêtre de 24 h vue par la base. Une lecture en échec n'est pas une fenêtre fermée.
  const msgs = await sb.from("whatsapp_messages").select("sens, envoye_le").eq("conversation_id", conv.id).eq("sens", "entrant").order("envoye_le", { ascending: false }).limit(1);
  if (msgs.error) return rep(500, { erreur: "base" });
  if (!fenetreOuverte(msgs.data || [], ctx.maintenant())) return rep(409, { erreur: "fenetre_fermee" });

  // 3. La légende passe le même contrôle que le texte.
  if (demande.legende) {
    const refus = refusEnvoi(await ctx.contenuInterne(admin, conv, demande.legende, { sb }), demande.montants_confirmes || []);
    if (refus) return rep(refus.status, refus.corps);
  }

  // Déjà rangé avec cet identifiant (double appui, renvoi après une réponse perdue) : rien ne repart.
  const connu = await admin.from("whatsapp_messages").select("id").eq("conversation_id", conv.id).eq("envoi_id", demande.envoi_id).limit(1);
  if (connu.error) return rep(500, { erreur: "base" });
  if (connu.data && connu.data.length) return rep(409, { erreur: "deja_recu", message_id: connu.data[0].id });

  // 4. Configuration, coexistence et fenêtre chez Telnyx.
  if (!ctx.cle) return rep(503, { erreur: "non_configure" });
  // L'expéditeur : numéro et profil de messagerie du compte de cette organisation (lot L10, whatsapp/comptes.js).
  const de = await ctx.expediteur(conv.organisation_id);
  if (!de.ok) return rep(de.erreur === "base" ? 500 : 503, { erreur: de.erreur });
  const numero = de.numero;
  const telnyx = await coexistenceEtFenetre(ctx, numero, conv.telephone);
  if (telnyx.refus) return rep(409, telnyx.refus);

  // 5. Verrou et rangement d'un seul tenant, avant tout dépôt.
  const chemin = cheminSortant(conv.organisation_id, ctx.uuid(), piece.mime, ctx.maintenant());
  if (!cheminSortantValide(chemin, conv.organisation_id)) return rep(500, { erreur: "base" });
  const media = mediaPiece({ piece, taille: demande.octets.length, chemin });
  const m = { sens: "sortant", origine: "gestion", type: piece.genre, texte: demande.legende || null, medias: [media], envoye_le: new Date(ctx.maintenant()).toISOString(), statut_envoi: "envoi" };
  let range = await admin.rpc("whatsapp_ranger_envoi", { org: conv.organisation_id, tel: conv.telephone, m, envoi: demande.envoi_id, auteur: ctx.auteur || null });
  if (range.error && ["PGRST202", "42883"].includes(range.error.code || "")) range = await admin.rpc("whatsapp_ranger_envoi", { org: conv.organisation_id, tel: conv.telephone, m, envoi: demande.envoi_id });
  if (range.error) {
    journal("whatsapp-envoi : pièce non rangée, rien n'est parti", range.error.message);
    return rep(500, { erreur: "base" });
  }
  const messageId = (range.data && range.data.message_id) || null;
  if (range.data && range.data.deja_recu) return rep(409, { erreur: "deja_recu", message_id: messageId });
  if (!messageId) return rep(500, { erreur: "base" });

  const stockage = admin.storage.from(BUCKET_SORTANT);
  const effacer = async () => {
    const { error } = await stockage.remove([chemin]);
    if (error) journal("whatsapp-envoi : fichier temporaire non effacé, la purge s'en charge", error.message);
  };
  const retirer = async () => {
    const { error } = await admin.rpc("whatsapp_retirer_envoi", { p_message: messageId });
    if (error) journal("whatsapp-envoi : pièce refusée mais message non retiré", error.message);
    await effacer();
  };
  let lien;
  try {
    const depot = await stockage.upload(chemin, demande.octets, { contentType: piece.mime, upsert: false, cacheControl: "0" });
    if (depot.error) {
      journal("whatsapp-envoi : pièce non déposée, rien n'est parti", depot.error.message);
      await retirer();
      return rep(500, { erreur: "base" });
    }
    const signe = await stockage.createSignedUrl(chemin, 15 * 60);
    if (signe.error || !signe.data || !signe.data.signedUrl) {
      await retirer();
      return rep(500, { erreur: "base" });
    }
    lien = lienAvecVersion(signe.data.signedUrl, ctx.maintenant());
  } catch (err) {
    journal("whatsapp-envoi : erreur avant l'appel, rien n'est parti", String((err && err.message) || err));
    await retirer().catch(() => {});
    return rep(500, { erreur: "base" });
  }

  const corps =
    piece.genre === "image"
      ? corpsTelnyxImage({ de: numero, vers: conv.telephone, lien, legende: demande.legende, profil: de.profil || undefined, webhook: ctx.webhook })
      : corpsTelnyxDocument({ de: numero, vers: conv.telephone, lien, nom: piece.nom, legende: demande.legende, profil: de.profil || undefined, webhook: ctx.webhook });
  let reponse;
  try {
    reponse = await ctx.fetch("https://api.telnyx.com/v2/messages/whatsapp", { method: "POST", headers: { Authorization: `Bearer ${ctx.cle}`, "Content-Type": "application/json" }, body: JSON.stringify(corps), redirect: "error", signal: AbortSignal.timeout(15_000) });
  } catch {
    // Délai dépassé : Telnyx a peut-être envoyé. Le message reste « envoi », le fichier reste lisible pour Telnyx ; la purge l'efface.
    return rep(504, { erreur: "verifier_whatsapp", message_id: messageId });
  }
  const lu = lireReponseTelnyx(reponse.status, await reponse.json().catch(() => null));
  if (!lu.ok) {
    if (lu.statut >= 500 || (lu.statut >= 200 && lu.statut < 300)) return rep(504, { erreur: "verifier_whatsapp", message_id: messageId });
    await retirer();
    journal("whatsapp-envoi : pièce refusée par Telnyx", lu.statut, lu.code);
    return rep(502, { erreur: "telnyx_refuse", code: lu.code });
  }
  const maintenant = new Date(ctx.maintenant()).toISOString();
  let complet = false;
  try {
    for (let i = 0; i < 2 && !complet; i++) {
      const { data: maj, error } = await admin.from("whatsapp_messages").update({ telnyx_id: lu.id, statut_envoi: "envoye", statut_le: maintenant }).eq("id", messageId).in("statut_envoi", ["envoi", "echec"]).select("id");
      if (error) {
        journal("whatsapp-envoi : pièce partie, id Telnyx non noté", error.message);
        continue;
      }
      complet = true;
      // Retiré entre-temps par « Pas parti » (appel très lent) : il est pourtant parti, on le range de nouveau.
      if (!maj || !maj.length) {
        const { error: errN } = await admin.rpc("whatsapp_ranger_envoi", { org: conv.organisation_id, tel: conv.telephone, m: { ...m, telnyx_id: lu.id, envoye_le: maintenant, statut_envoi: "envoye" }, envoi: demande.envoi_id });
        if (errN) journal("whatsapp-envoi : pièce partie mais non rangée de nouveau", errN.message);
      }
    }
  } catch (err) {
    journal("whatsapp-envoi : pièce partie, suite en erreur", String((err && err.message) || err));
  }
  return rep(200, { ok: true, message_id: messageId, complet, envoi_id: demande.envoi_id });
}
