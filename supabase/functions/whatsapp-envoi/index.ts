// Fonction « whatsapp-envoi » : envoie depuis Gestion la réponse à un client WhatsApp (usage secondaire : Nani répond surtout depuis l'app).
// Appelée par l'outil avec la session de la personne (verify_jwt = true). La conversation se lit avec cette session : seul un administrateur
// de Secret ou de Taxi la voit (RLS, migration 58). L'envoi passe par Telnyx (TELNYX_API_KEY), dans la fenêtre de 24 h de Meta seulement.
// Le message est rangé dans la conversation AVANT l'appel à Telnyx (origine « gestion », statut « envoi », migration 64), puis complété avec
// l'id Telnyx (« envoye ») : un délai dépassé ne fait plus disparaître un message parti. La proposition passe « traitee ».
// Sans réponse sûre, le message reste « envoi » : l'écran demande de vérifier dans WhatsApp après 30 secondes (whatsapp_confirmer_envoi),
// la reprise de la fonction « whatsapp » le passe en échec visible après 5 minutes. Les statuts de Telnyx (remis, lu, échec) arrivent
// ensuite sur la fonction « whatsapp » (webhook_url de l'envoi).
// Voucher en image (21.11.2026) : une demande en multipart (conversation_id, reservation_id, legende, fichier) part dans la conversation du
// client par voucher.js, avec les mêmes garde-fous (session, whatsapp_peut_ecrire, fenêtre, contenuInterne, verrou, résultat incertain)
// et en plus la coexistence et la fenêtre relues chez Telnyx. Même fonction que le texte : mêmes secrets, mêmes origines, un seul déploiement.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { lireEnvoi, corpsTelnyx, lireReponseTelnyx, lireEnvoiVoucher, imageAcceptee, controleEnvoi, refusEnvoi, entitesControlees, IMAGE_MAX_OCTETS, CORPS_MAX_OCTETS, lireEnvoiPiece, pieceAcceptee, PIECE_MAX_OCTETS, CORPS_PIECE_MAX_OCTETS, LECTURE_PIECE_MS } from "./calc.js";
import { envoyerVoucherImage } from "./voucher.js";
import { envoyerPiece } from "./piece.js";
import { tousLesPrix } from "../_socle/prix.js";
import { fenetreOuverte, servicesDeProposition } from "../whatsapp/proposer.js";
import { dossierPourControle, netsPourControle } from "../agent/outils.js";
import { contactApporteur, fichesDuContact, nomsABloquer, nomsContactsTypes } from "../agent/apporteur.js";
import { apprendreEnFond } from "../agent/apprendre-whatsapp.js";
import { organisationDuCompte, verifierOptions } from "../_socle/options.js";
import { entitesDuNumero, expediteurDe, repliEnvironnement } from "../whatsapp/comptes.js";

// Lot L10 : l'expéditeur est le compte WhatsApp de l'organisation de la conversation (numéro, profil de messagerie) ; le repli
// d'environnement ne vaut que pour l'organisation de repli (./whatsapp/comptes.js).
const REPLI = repliEnvironnement("00000000-0000-0000-0000-00000000a000");

const ORIGINES = (Deno.env.get("ASSISTANT_ORIGINES") || "https://gestion.zwaldtravelplanner.com").split(",").map((x) => x.trim());
function entetes(req: Request) {
  const origine = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINES.includes(origine) ? origine : ORIGINES[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
    "Content-Type": "application/json",
  };
}

// Option « whatsapp » (lot L8, migration 162), lue avec la session : avant la conversation, le corps d'un fichier et tout appel à Telnyx.
async function verrouWhatsApp(sb: any, userId: string) {
  const org = await organisationDuCompte(sb, userId);
  if (!org.ok) return { ok: false, statut: 500, corps: { erreur: "base" } };
  return await verifierOptions(sb, { organisationId: org.organisation }, ["whatsapp"]);
}

Deno.serve(async (req) => {
  const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: entetes(req) });
  if (req.method === "OPTIONS") return new Response("ok", { headers: entetes(req) });
  if (req.method !== "POST") return json({ erreur: "methode" }, 405);
  const autorisation = req.headers.get("authorization") || "";
  if (!/^Bearer .+/.test(autorisation)) return json({ erreur: "non_connecte" }, 401);
  if ((req.headers.get("content-type") || "").startsWith("multipart/form-data")) {
    // Photo ou document joint depuis le champ de saisie (WA-01, médias) : « ?piece=1 ». Sinon le voucher, comme avant.
    if (new URL(req.url).searchParams.get("piece") === "1") return json(...(await piece(req, autorisation)));
    return json(...(await voucher(req, autorisation)));
  }
  const demande = lireEnvoi(await req.json().catch(() => null));
  if ("erreur" in demande) return json({ erreur: demande.erreur }, 400);

  const URL_SB = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: autorisation } }, auth: { persistSession: false } });
  const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: qui } = await sb.auth.getUser();
  if (!qui?.user) return json({ erreur: "non_connecte" }, 401);
  const verrou = await verrouWhatsApp(sb, qui.user.id);
  if (!verrou.ok) return json(verrou.corps, verrou.statut);
  // R400-08 : témoin de version (migration 233) : la base n'accepte le numéro d'une nouvelle agence qu'avec cette fonction-ci en ligne.
  admin.rpc("whatsapp_temoin", { p_fonction: "whatsapp-envoi", p_version: "L10" }).then(() => {}, () => {});

  // Lue avec la session : une conversation que la personne ne peut pas lire n'existe pas pour elle.
  // type_contact et partenaire_id (migration 68) : une réponse à un apporteur peut porter son propre nom. Sans les colonnes, la lecture d'avant.
  // dossier_id : le dossier relié, dont les nets bloquent (contenuInterne).
  let lue: any = await sb.from("whatsapp_conversations").select("id, organisation_id, telephone, entite_id, dossier_id, reponses, type_contact, partenaire_id").eq("id", demande.conversation_id).maybeSingle();
  if (lue.error && lue.error.code === "42703") lue = await sb.from("whatsapp_conversations").select("id, organisation_id, telephone, entite_id, dossier_id").eq("id", demande.conversation_id).maybeSingle();
  const { data: conv, error } = lue;
  if (error) return json({ erreur: "base" }, 500);
  if (!conv) return json({ erreur: "droit_manquant" }, 403);
  // La conversation est de l'organisation de l'appelant (vérifié côté serveur, en plus de la RLS) : jamais d'envoi au nom d'une autre agence.
  if (!verrou.organisation || conv.organisation_id !== verrou.organisation) return json({ erreur: "droit_manquant" }, 403);
  // Lire ne suffit pas (migration 63 : WhatsApp commun en lecture) : envoyer demande d'être administrateur de l'entreprise de la conversation.
  const peut = await sb.rpc("whatsapp_peut_ecrire", { p_conversation: conv.id });
  // Toute erreur ferme (audit sécurité n° 7) : la migration 63 est en production, le repli « fonction absente » ne sert plus.
  if (peut.error || peut.data !== true) return json({ erreur: "droit_manquant" }, 403);
  const { data: msgs, error: errM } = await sb.from("whatsapp_messages").select("sens, envoye_le").eq("conversation_id", conv.id).eq("sens", "entrant").order("envoye_le", { ascending: false }).limit(1);
  // Une lecture en échec n'est pas une fenêtre fermée (audit M4).
  if (errM) return json({ erreur: "base" }, 500);
  if (!fenetreOuverte(msgs || [])) return json({ erreur: "fenetre_fermee" }, 409);
  // Garde-fou de la PR 278, aussi côté serveur : jamais un net, une commission ni un nom de partenaire vers le client, même si l'écran a été
  // contourné. Lu avec la clé de service dans Secret et Taxi ensemble pour une conversation de l'une, de l'autre ou à trier. Un montant égal au net d'un
  // autre service du catalogue : 409 « montant_a_confirmer », la personne confirme et l'écran renvoie la même liste (refusEnvoi).
  const refus = refusEnvoi(await contenuInterne(admin, conv, demande.texte, { sb, propositionId: demande.proposition_id }), demande.montants_confirmes);
  if (refus) return json(refus.corps, refus.status);
  const cle = Deno.env.get("TELNYX_API_KEY");
  if (!cle) return json({ erreur: "non_configure" }, 503);
  const de = await expediteurDe(admin, conv.organisation_id, REPLI);
  if (!de.ok) return json({ erreur: de.erreur }, de.erreur === "base" ? 500 : 503);

  // Verrou contre le double envoi (double tap, nouvel essai après un délai, réponse perdue puis renvoi) :
  //  - identifiant d'envoi (migration 135, WA-01) : un message déjà rangé avec cet identifiant ne repart pas, la réponse redonne son id
  //    (« deja_recu ») ; la vérification finale est faite sous verrou par whatsapp_ranger_envoi, dans la transaction du rangement ;
  //  - avec une proposition, elle passe de « a_faire » à « envoi » en une écriture ; si elle n'est plus à faire, rien ne part ;
  //  - sans identifiant ni proposition (point du soir, « Proposer une excursion ») ou base sans la migration 135 : le même texte envoyé
  //    depuis Gestion dans la dernière minute ne repart pas, comme avant.
  let avecEnvoiId = !!demande.envoi_id;
  if (avecEnvoiId) {
    const { data: connu, error: errC } = await admin.from("whatsapp_messages").select("id").eq("conversation_id", conv.id).eq("envoi_id", demande.envoi_id).limit(1);
    if (errC && errC.code === "42703") avecEnvoiId = false;
    else if (errC) return json({ erreur: "base" }, 500);
    else if (connu && connu.length) return json({ erreur: "deja_recu", message_id: connu[0].id }, 409);
  }
  if (demande.proposition_id) {
    const { data: pris, error: errP } = await admin.from("whatsapp_propositions").update({ statut: "envoi" }).eq("id", demande.proposition_id).eq("conversation_id", conv.id).eq("statut", "a_faire").select("id");
    if (errP) return json({ erreur: "base" }, 500);
    if (!pris || !pris.length) return json({ erreur: "deja_traitee" }, 409);
  } else if (!avecEnvoiId) {
    const { data: recent } = await admin.from("whatsapp_messages").select("id").eq("conversation_id", conv.id).eq("origine", "gestion").eq("texte", demande.texte).gte("envoye_le", new Date(Date.now() - 60_000).toISOString()).limit(1);
    if (recent && recent.length) return json({ erreur: "deja_traitee" }, 409);
  }
  // En cas d'échec sûr (rien n'est parti), la proposition redevient « a_faire ».
  const relacher = () => (demande.proposition_id ? admin.from("whatsapp_propositions").update({ statut: "a_faire" }).eq("id", demande.proposition_id).eq("statut", "envoi") : Promise.resolve());

  // 1. Le message est rangé avant l'appel (audit I1) : s'il ne peut pas l'être, rien ne part.
  const aRanger = { sens: "sortant", origine: "gestion", type: "text", texte: demande.texte, medias: [], envoye_le: new Date().toISOString(), statut_envoi: "envoi" };
  // Avec la migration 136, le brouillon de ce qui part (message libre ou cette réponse préparée, R371-11) est vidé dans la même transaction
  // (tous les appareils de la personne).
  // Base sans la 136 : la version à quatre arguments (135), le brouillon est alors vidé par l'écran seul.
  let rangement = avecEnvoiId
    ? await admin.rpc("whatsapp_ranger_envoi", { org: conv.organisation_id, tel: conv.telephone, m: aRanger, envoi: demande.envoi_id, auteur: qui.user.id, proposition: demande.proposition_id || null })
    : await admin.rpc("whatsapp_ranger", { org: conv.organisation_id, tel: conv.telephone, nom_profil: null, m: aRanger });
  if (avecEnvoiId && rangement.error && ["PGRST202", "42883"].includes(rangement.error.code || ""))
    rangement = await admin.rpc("whatsapp_ranger_envoi", { org: conv.organisation_id, tel: conv.telephone, m: aRanger, envoi: demande.envoi_id });
  const { data: range, error: errR } = rangement;
  const messageId: string | null = range?.message_id || null;
  // Course entre deux demandes du même message : la seconde a attendu le verrou et trouvé la première. Rien ne part une seconde fois.
  if (!errR && range?.deja_recu) {
    await relacher();
    return json({ erreur: "deja_recu", message_id: messageId }, 409);
  }
  if (errR || !messageId) {
    await relacher();
    console.error("whatsapp-envoi : message non rangé, rien n'est parti", errR?.message || "sans id");
    return json({ erreur: "base" }, 500);
  }
  // Refus sûr de Telnyx : le message sort du fil (rien n'est parti) et la proposition redevient à faire.
  const retirer = async () => {
    const { error } = await admin.rpc("whatsapp_retirer_envoi", { p_message: messageId });
    if (error) console.error("whatsapp-envoi : envoi refusé mais message non retiré", error.message);
    await relacher();
  };

  // 2. L'appel. webhook_url : les statuts de ce message (envoyé, remis, lu, échec) reviennent à la fonction « whatsapp ».
  let rep: Response;
  try {
    rep = await fetch("https://api.telnyx.com/v2/messages/whatsapp", {
      method: "POST",
      headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify(corpsTelnyx({ de: de.numero, vers: conv.telephone, texte: demande.texte, profil: de.profil || undefined, webhook: `${URL_SB}/functions/v1/whatsapp` })),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // Délai dépassé ou coupure : Telnyx a peut-être envoyé. Le message reste « envoi » dans le fil et la proposition « envoi » : après
    // 30 secondes, l'écran propose « C'est parti » ou « Pas parti » ; après 5 minutes, il passe en échec visible.
    return json({ erreur: "verifier_whatsapp", message_id: messageId }, 504);
  }
  const lu = lireReponseTelnyx(rep.status, await rep.json().catch(() => null));
  if (!lu.ok) {
    // Un 5xx de Telnyx, ou un 2xx illisible, ne prouve pas que rien n'est parti : même doute qu'un délai dépassé.
    if (lu.statut >= 500 || (lu.statut >= 200 && lu.statut < 300)) return json({ erreur: "verifier_whatsapp", message_id: messageId }, 504);
    await retirer();
    console.error("whatsapp-envoi : refus Telnyx", lu.statut, lu.code);
    return json({ erreur: "telnyx_refuse", code: lu.code }, 502);
  }

  // 3. Parti : le message est complété avec l'id Telnyx (les statuts s'y accrochent). Deux essais ; sinon il reste « envoi » et Nani confirme.
  const maintenant = new Date().toISOString();
  let complete = false;
  for (let i = 0; i < 2 && !complete; i++) {
    const { data: maj, error } = await admin.from("whatsapp_messages").update({ telnyx_id: lu.id, statut_envoi: "envoye", statut_le: maintenant }).eq("id", messageId).in("statut_envoi", ["envoi", "echec"]).select("id");
    if (error) {
      console.error("whatsapp-envoi : message parti, id Telnyx non noté", error.message);
      continue;
    }
    complete = true;
    // Plus de ligne à compléter : retiré entre-temps par « Pas parti » (appel très lent). Il est pourtant parti : on le range de nouveau.
    if (!maj || !maj.length) {
      const deNouveau = { telnyx_id: lu.id, sens: "sortant", origine: "gestion", type: "text", texte: demande.texte, medias: [], envoye_le: maintenant, statut_envoi: "envoye" };
      const { error: errN } = avecEnvoiId
        ? await admin.rpc("whatsapp_ranger_envoi", { org: conv.organisation_id, tel: conv.telephone, m: deNouveau, envoi: demande.envoi_id })
        : await admin.rpc("whatsapp_ranger", { org: conv.organisation_id, tel: conv.telephone, nom_profil: null, m: deNouveau });
      if (errN) console.error("whatsapp-envoi : message parti mais non rangé de nouveau", errN.message);
    }
  }
  // Envoi d'une proposition seulement (relecture de la PR 317) : toutes les propositions ouvertes de la conversation sont soldées, comme pour
  // une réponse depuis l'app, et l'écart avec la proposition devient un apprentissage de l'Assistant, en fond (agent/apprendre-whatsapp.js).
  // Un message du point du soir ou de « Proposer une excursion » est un modèle : il ne répond pas à la question du client, qui reste
  // « à faire », et n'apprend rien.
  if (demande.proposition_id) {
    const { error: errP2 } = await admin.from("whatsapp_propositions").update({ statut: "traitee", traitee_le: maintenant, traitee_par: qui.user.id, traitee_par_quoi: "gestion" }).eq("conversation_id", conv.id).in("statut", ["a_faire", "en_cours", "envoi"]);
    if (errP2) console.error("whatsapp-envoi : propositions non soldées", errP2.message);
    apprendreEnFond(admin, conv.id, messageId, { auteur: qui.user.id });
  }
  return json({ ok: true, message_id: messageId, complet: complete, ...(avecEnvoiId ? { envoi_id: demande.envoi_id } : {}) });
});

// Voucher en image : session d'abord, puis le corps lu en flux (6 Mo au plus), puis voucher.js. Rend [corps, statut].
// Revue de sécurité de la PR 304 : aucune lecture du corps sans session valide ; toute exception avant le rangement rend « base » en JSON
// (voucher.js prend lui-même celles d'après le rangement).
async function voucher(req: Request, autorisation: string): Promise<[unknown, number]> {
  try {
    if (Number(req.headers.get("content-length") || 0) > CORPS_MAX_OCTETS) return [{ erreur: "image_trop_grosse" }, 413];
    const URL_SB = Deno.env.get("SUPABASE_URL")!;
    const sb = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: autorisation } }, auth: { persistSession: false } });
    const { data: qui } = await sb.auth.getUser();
    if (!qui?.user) {
      await req.body?.cancel();
      return [{ erreur: "non_connecte" }, 401];
    }
    const verrou = await verrouWhatsApp(sb, qui.user.id);
    if (!verrou.ok) {
      await req.body?.cancel();
      return [verrou.corps, verrou.statut];
    }
    const brut = await lireBorne(req, CORPS_MAX_OCTETS);
    if (!brut) return [{ erreur: "image_trop_grosse" }, 413];
    const form = await new Response(brut, { headers: { "content-type": req.headers.get("content-type") || "" } }).formData().catch(() => null);
    if (!form) return [{ erreur: "demande_invalide" }, 400];
    const champ = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : undefined);
    const demande = lireEnvoiVoucher({ conversation_id: champ("conversation_id"), reservation_id: champ("reservation_id"), essai_id: champ("essai_id"), legende: champ("legende"), numero_confirme: champ("numero_confirme"), montants_confirmes: champ("montants_confirmes") });
    if ("erreur" in demande) return [{ erreur: demande.erreur }, 400];
    const fichier = form.get("fichier");
    if (!(fichier instanceof File)) return [{ erreur: "image_invalide" }, 400];
    if (fichier.size > IMAGE_MAX_OCTETS) return [{ erreur: "image_trop_grosse" }, 413];
    const octets = new Uint8Array(await fichier.arrayBuffer());
    const image = imageAcceptee(octets);
    if (!("ok" in image)) return [{ erreur: image.erreur }, 400];

    const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const r = await envoyerVoucherImage(
      {
        sb, admin, fetch, cle: Deno.env.get("TELNYX_API_KEY") || "", webhook: `${URL_SB}/functions/v1/whatsapp`, contenuInterne,
        // Lot L10 : l'organisation de l'appelant (la conversation doit en être) et l'expéditeur du compte de la conversation.
        organisationAppelant: verrou.organisation, expediteur: (org: string) => expediteurDe(admin, org, REPLI),
        uuid: () => crypto.randomUUID(), maintenant: () => Date.now(), journal: console.error,
      },
      { ...demande, octets, mime: image.mime, nom: String(fichier.name || "voucher.png").replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 120) }
    );
    return [r.corps, r.status];
  } catch (err) {
    console.error("whatsapp-envoi : voucher, erreur avant le rangement, rien n'est parti", String((err as Error)?.message || err).slice(0, 200));
    return [{ erreur: "base" }, 500];
  }
}

// Pièce jointe du champ de saisie : session d'abord, puis le corps lu en flux (16 Mo et 60 s au plus : une lecture trop lente s'arrête avant
// tout rangement, rien n'est parti), puis piece.js. Rend [corps, statut]. Même règle que le voucher : aucune lecture sans session valide.
async function piece(req: Request, autorisation: string): Promise<[unknown, number]> {
  try {
    if (Number(req.headers.get("content-length") || 0) > CORPS_PIECE_MAX_OCTETS) return [{ erreur: "fichier_trop_gros" }, 413];
    const URL_SB = Deno.env.get("SUPABASE_URL")!;
    const sb = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: autorisation } }, auth: { persistSession: false } });
    const { data: qui } = await sb.auth.getUser();
    if (!qui?.user) {
      await req.body?.cancel();
      return [{ erreur: "non_connecte" }, 401];
    }
    const verrou = await verrouWhatsApp(sb, qui.user.id);
    if (!verrou.ok) {
      await req.body?.cancel();
      return [verrou.corps, verrou.statut];
    }
    const brut = await lireBorne(req, CORPS_PIECE_MAX_OCTETS, LECTURE_PIECE_MS);
    if (brut === "lent") return [{ erreur: "trop_lent" }, 408];
    if (!brut) return [{ erreur: "fichier_trop_gros" }, 413];
    const form = await new Response(brut, { headers: { "content-type": req.headers.get("content-type") || "" } }).formData().catch(() => null);
    if (!form) return [{ erreur: "demande_invalide" }, 400];
    const champ = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : undefined);
    const demande = lireEnvoiPiece({ conversation_id: champ("conversation_id"), envoi_id: champ("envoi_id"), legende: champ("legende"), montants_confirmes: champ("montants_confirmes") });
    if ("erreur" in demande) return [{ erreur: demande.erreur }, 400];
    const fichier = form.get("fichier");
    if (!(fichier instanceof File)) return [{ erreur: "fichier_invalide" }, 400];
    if (fichier.size > PIECE_MAX_OCTETS) return [{ erreur: "fichier_trop_gros" }, 413];
    const octets = new Uint8Array(await fichier.arrayBuffer());
    const lu = pieceAcceptee(octets, String(fichier.name || ""));
    if (!("ok" in lu)) return [{ erreur: lu.erreur }, 400];
    const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const r = await envoyerPiece(
      {
        sb, admin, fetch, cle: Deno.env.get("TELNYX_API_KEY") || "", webhook: `${URL_SB}/functions/v1/whatsapp`, contenuInterne,
        // Lot L10 : l'organisation de l'appelant (la conversation doit en être) et l'expéditeur du compte de la conversation.
        organisationAppelant: verrou.organisation, expediteur: (org: string) => expediteurDe(admin, org, REPLI),
        uuid: () => crypto.randomUUID(), maintenant: () => Date.now(), journal: console.error, auteur: qui.user.id,
      },
      { ...demande, octets, piece: lu }
    );
    return [r.corps, r.status];
  } catch (err) {
    console.error("whatsapp-envoi : pièce, erreur avant le rangement, rien n'est parti", String((err as Error)?.message || err).slice(0, 200));
    return [{ erreur: "base" }, 500];
  }
}

// Lit un corps sans jamais garder plus de `max` octets en mémoire (un Content-Length peut manquer ou mentir). null si c'est plus gros.
// `delai` (ms) : au-delà, la lecture s'arrête et rend « lent ».
async function lireBorne(req: Request, max: number, delai = 0): Promise<Uint8Array | null | "lent"> {
  const lecteur = req.body?.getReader();
  if (!lecteur) return new Uint8Array();
  const morceaux: Uint8Array[] = [];
  let total = 0;
  const fin = delai ? Date.now() + delai : 0;
  for (;;) {
    let lu;
    if (fin) {
      const reste = fin - Date.now();
      let minuteur = 0;
      lu = await Promise.race([lecteur.read(), new Promise<null>((ok) => (minuteur = setTimeout(() => ok(null), Math.max(0, reste))))]);
      clearTimeout(minuteur);
      if (!lu) {
        await lecteur.cancel().catch(() => {});
        return "lent";
      }
    } else lu = await lecteur.read();
    const { done, value } = lu;
    if (done) break;
    total += value.length;
    if (total > max) {
      await lecteur.cancel();
      return null;
    }
    morceaux.push(value);
  }
  const tout = new Uint8Array(total);
  let i = 0;
  for (const m of morceaux) (tout.set(m, i), (i += m.length));
  return tout;
}

// Ce que le texte contient de bloquant ou d'à confirmer (controleEnvoi, calc.js) : { a_retirer, a_confirmer }.
//   - bloquent : le net d'un service du dossier relié à la conversation, les nets, marges et commissions de ce dossier, les noms de
//     partenaires ; un montant égal à un prix de vente du catalogue ou du dossier ne bloque pas ;
//   - à confirmer : un montant égal au net d'un autre service du catalogue (faux blocage du 21.11.2026 : « 10,000 THB » pour deux minivans,
//     égal au net d'une prestation sans rapport).
// Les services de la proposition envoyée (références gardées par la préparation, servicesDeProposition) bloquent aussi, même sans dossier
// relié (revue de sécurité de la PR 306). Sans dossier ni proposition, chaque net du catalogue est à confirmer (« net du catalogue »).
// Nets illisibles : controle_impossible, rien ne part. Sans le droit de voir les nets (permissions_dans, session de la personne) dans
// chaque entreprise contrôlée, le 409 ne dit pas la valeur. Le contact est un apporteur : ses
// propres fiches sortent de la liste des noms (agent/apporteur.js, fichesDuContact), la réponse lui est adressée ; tout autre nom reste
// bloqué. Revue de sécurité de la PR 299 : aussi les noms des conversations typées de l'organisation (partenaire, chauffeur, hôtel,
// apporteur), sauf celui de l'apporteur à qui l'on répond. Chaque nom se compare aussi sans « co, ltd, company, tour, travel »
// (partenairesCites, agent/outils.js).
// deno-lint-ignore no-explicit-any
async function contenuInterne(admin: any, conv: { id?: string; organisation_id: string; entite_id: string | null; dossier_id?: string | null; telephone?: string; reponses?: string; type_contact?: string | null; partenaire_id?: string | null }, texte: string, { sb = null, propositionId = null }: { sb?: any; propositionId?: string | null } = {}) {
  const ferme = { a_retirer: ["nom_prestataire:lecture_impossible"], a_confirmer: [] as number[] };
  // Conversation de Secret, de Taxi ou à trier : le texte est contrôlé dans Secret et Taxi ensemble (entitesControlees, revue de la PR 310 :
  // un net de Secret tapé dans une conversation Taxi partait sans contrôle). Sans cette liste, rien n'est contrôlable : on ferme (revue de
  // sécurité de la PR 304).
  const { data: paire, error: errE } = await entitesDuNumero(admin, conv.organisation_id);
  if (errE) return ferme;
  const ids: string[] = entitesControlees(conv, paire || []);
  if (!ids.length) return { a_retirer: [], a_confirmer: [] };
  const [lusNets, relie, pr, tr, pa, prop, droits] = await Promise.all([
    netsPourControle(admin, ids),
    dossierPourControle(admin, conv.dossier_id || null, ids),
    admin.from("prestations").select("prix_vente, enfant:details->>enfant, saisons:details->saisons, paliers:details->paliers").in("entite_id", ids).limit(5000),
    admin.from("trajets").select("prix_adulte, prix_enfant").in("entite_id", ids).limit(5000),
    admin.from("partenaires").select("id, nom, categorie, contact").in("entite_id", ids).limit(2000),
    propositionId && conv.id ? admin.from("whatsapp_propositions").select("avertissements").eq("id", propositionId).eq("conversation_id", conv.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    Promise.all(ids.map((e) => (sb ? sb.rpc("permissions_dans", { e }) : Promise.resolve({ data: [], error: null })))),
  ]);
  const refs = servicesDeProposition(prop.data ? prop.data.avertissements : []);
  // deno-lint-ignore no-explicit-any
  const masquer = droits.some((d: any) => d.error || !Array.isArray(d.data) || !d.data.includes("partenaires.lire") || !d.data.includes("partenaires.nets"));
  // Revue de la PR 298 : sans les fiches partenaires, aucun nom ne peut être contrôlé. On ferme : rien ne part. Même chose sans les noms
  // des conversations typées (revue de la PR 299).
  if (pa.error) return ferme;
  const types = await nomsContactsTypes(admin, conv.organisation_id, { sauf: contactApporteur(conv) ? (conv as { id?: string }).id || null : null });
  if (types.erreur) return ferme;
  const nombres = (lignes: Record<string, unknown>[] | null, cles: string[]) => new Set((lignes || []).flatMap((l) => cles.map((k) => Number(l[k]))).filter((n) => Number.isFinite(n) && n > 0));
  // Les prix des périodes et des paliers sont aussi des prix de vente.
  const ventes = new Set([...(pr.data || []).flatMap((l: Record<string, unknown>) => tousLesPrix(l)), ...nombres(tr.data, ["prix_adulte", "prix_enfant"])]);
  const prestataires = [...new Set([...nomsABloquer(pa.data || [], fichesDuContact(conv, pa.data || [])), ...types.noms])];
  return controleEnvoi(texte, { nets: lusNets.nets, refs, servicesEnCours: relie.services, internes: relie.internes, ventes, ventesDossier: relie.ventes, prestataires, masquer, controleImpossible: lusNets.erreur || !!prop.error });
}
