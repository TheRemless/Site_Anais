// Fonction « retours » (refonte, lot Signaler, 06.12.2026) : le signalement d'un défaut de l'outil, de la personne à Jérémy.
// L'outil l'appelle avec la session de la personne connectée. Actions :
//   questions  { entite_id, texte, contexte, langue } : deux ou trois questions courtes (Haiku 5.5) qui ne servent qu'à préciser ;
//   resume     { entite_id, texte, reponses, contexte, langue } : le résumé relu par la personne avant l'envoi ;
//   noms       { retour_id } : le compte plateforme de l'éditeur seul (peut_voir_retours, migration 275). Les noms de l'entreprise du retour (clients, hôtels, prestataires, équipe), pour
//              nettoyer et surligner le texte public côté outil. Rien d'autre n'en sort.
//   ticket     { retour_id, titre, corps } : le compte plateforme de l'éditeur seul (peut_voir_retours, en base). Ouvre un ticket public sur le dépôt avec le seul texte
//              qu'il a relu, contrôlé comme celui des demandes d'amélioration ; l'image, le contexte et les mots bruts ne sortent jamais.
// Un retour doit toujours pouvoir partir : toute erreur de « questions » et de « resume » (plafond du mois, limite du jour, option éteinte,
// crédit épuisé, modèle en panne, sortie hors schéma) laisse l'outil envoyer le retour sans questions ni résumé.
// Le coût se compte dans le plafond de l'Assistant (quota IA de l'organisation, assistant_journal) ; le journal ne garde ni le texte ni la réponse.
// Le texte envoyé au modèle est celui de la personne et des codes de contexte : jamais d'image, jamais le titre d'une fenêtre.
import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { depasseLimiteDuJour, libererQuota, lireQuota, limiteRetenue, refusQuota, reserverQuota } from "../_socle/quota.js";
import { organisationDuCompte, verifierOptions } from "../_socle/options.js";
import { dateBangkok, debutJourBangkok, detailErreurApi } from "../assistant/calc.js";
import { estCreditEpuise, estSurcharge } from "../assistant/budget.js";
import { DEPOT, LIMITE_JOUR_DEFAUT } from "../ameliorations/calc.js";
import {
  DELAI_MODELE_MS, FAMILLE_QUOTA, LABEL, LIMITE_JOUR, MODELE, USAGE, USAGE_REPLI,
  NOMS_MAX, controlerTicket, corpsIssueRetour, invite, listerNoms, lireReponse, ligneJournalRetours, parametresAppel, titreIssue, usageRefuse, validerDemande, validerQuestions, validerResume,
} from "./calc.js";

// Origines de l'outil : le même secret que les fonctions « assistant » et « banque » (aucune adresse en dur ; sans réglage, aucune origine n'est admise).
const ORIGINES = (Deno.env.get("ASSISTANT_ORIGINES") || "").split(",").map((x) => x.trim()).filter(Boolean);
const MAX_OCTETS = 20_000;

function entetes(req: Request) {
  const origine = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINES.includes(origine) ? origine : ORIGINES[0] || "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
    "Content-Type": "application/json",
  };
}

// Lecture page par page (1 000 lignes au plus par réponse) jusqu'à `plafond` lignes ; `requete` refait la requête, triée.
async function toutLire(requete: () => any, plafond = 20000): Promise<{ data: any[]; error: any }> {
  const data: any[] = [];
  for (let de = 0; de < plafond; de += 1000) {
    const r = await requete().range(de, Math.min(de + 999, plafond - 1));
    if (r.error) return { data, error: r.error };
    data.push(...(r.data || []));
    if ((r.data || []).length < 1000) break;
  }
  return { data, error: null };
}
const absente = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || e.code === "PGRST204");

// Les noms de l'entreprise du retour, dans l'ordre où la liste sera coupée : l'auteur, l'équipe, les prestataires, les clients (prénom, nom, nom
// complet), leurs hôtels. Un nom lu dans un champ ou une table que la base n'a pas encore ne compte pas ; toute autre erreur rend null.
async function nomsDeLEntreprise(admin: any, retour: { entite_id: string; organisation_id: string; auteur: string }): Promise<string[] | null> {
  const lire = async (table: string, colonnes: string, filtre: [string, string], ordre: string) => {
    const r = await toutLire(() => admin.from(table).select(colonnes).eq(filtre[0], filtre[1]).order(ordre));
    return r.error ? (absente(r.error) ? { data: [] as any[], error: null } : r) : r;
  };
  const [equipe, partenaires, hotelsLieux] = await Promise.all([
    lire("profils", "nom, email", ["organisation_id", retour.organisation_id], "user_id"),
    lire("partenaires", "nom, nom_thai", ["entite_id", retour.entite_id], "id"),
    lire("hotels_lieux", "nom", ["entite_id", retour.entite_id], "id"),
  ]);
  // La colonne « hotel » des clients n'existe pas partout : sans elle, la lecture se refait sans.
  let clients = await toutLire(() => admin.from("clients").select("prenom, nom, hotel").eq("entite_id", retour.entite_id).order("id"));
  if (clients.error && absente(clients.error)) clients = await toutLire(() => admin.from("clients").select("prenom, nom").eq("entite_id", retour.entite_id).order("id"));
  if (equipe.error || partenaires.error || hotelsLieux.error || clients.error) return null;
  const texte = (x: unknown) => String(x ?? "").trim();
  return [
    retour.auteur,
    ...equipe.data.flatMap((p: { nom?: string; email?: string }) => [texte(p.nom), texte(p.email).split("@")[0]]),
    ...partenaires.data.flatMap((p: { nom?: string; nom_thai?: string }) => [texte(p.nom), texte(p.nom_thai)]),
    ...clients.data.flatMap((c: { prenom?: string; nom?: string; hotel?: string }) => [texte(c.prenom), texte(c.nom), `${texte(c.prenom)} ${texte(c.nom)}`.trim()]),
    ...clients.data.map((c: { hotel?: string }) => texte(c.hotel)),
    ...hotelsLieux.data.map((h: { nom?: string }) => texte(h.nom)),
  ].filter(Boolean);
}

Deno.serve(async (req) => {
  const h = entetes(req);
  const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: h });
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return json({ erreur: "methode" }, 405);
  const autorisation = req.headers.get("authorization") || "";
  if (!/^Bearer .+/.test(autorisation)) return json({ erreur: "non_connecte" }, 401);
  if (Number(req.headers.get("content-length") || 0) > MAX_OCTETS) return json({ erreur: "trop_gros" }, 413);
  const brut = await req.json().catch(() => null);
  const demande = validerDemande(brut);
  if (!demande.ok) return json({ erreur: demande.erreur }, demande.statut);

  const URL_SB = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: autorisation } }, auth: { persistSession: false } });
  const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: qui, error: errQui } = await sb.auth.getUser();
  if (errQui || !qui?.user) return json({ erreur: "non_connecte" }, 401);
  const userId = qui.user.id;
  const manquante = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || e.code === "42883");

  // ---- Ticket et noms : le compte plateforme seul ------------------------------------------------------------------------------------------------
  if (demande.action === "ticket" || demande.action === "noms") {
    const voit = await sb.rpc("peut_voir_retours");
    if (voit.error) return json({ erreur: manquante(voit.error) ? "migration_manquante" : "base" }, 500);
    if (voit.data !== true) return json({ erreur: "reserve_editeur" }, 403);
    const lu = await sb.from("retours").select("id, entite_id, organisation_id, auteur, ticket_numero").eq("id", demande.retourId).maybeSingle();
    if (lu.error) return json({ erreur: manquante(lu.error) ? "migration_manquante" : "base" }, 500);
    const retour = lu.data as { id: string; entite_id: string; organisation_id: string; auteur: string; ticket_numero: number | null } | null;
    if (!retour) return json({ erreur: "retour_introuvable" }, 404);

    // Tous les noms de l'entreprise du retour (clé de service, filtrée par entreprise) : clients, leurs hôtels, prestataires, équipe, auteur.
    // Une lecture qui échoue arrête tout : sans la liste complète, rien ne se publie ni ne se surligne.
    const sources = await nomsDeLEntreprise(admin, retour);
    if (!sources) return json({ erreur: "base" }, 500);
    if (demande.action === "noms") return json({ noms: listerNoms(sources, { max: NOMS_MAX }) });

    const orgCompte = await organisationDuCompte(sb, userId);
    if (!orgCompte.ok) return json({ erreur: "base" }, 500);
    const organisation = orgCompte.organisation;
    const [jour, jourRetours, quotaLu] = await Promise.all([
      organisation
        ? admin.from("ameliorations").select("id, entites!inner(organisation_id)", { count: "exact", head: true }).eq("entites.organisation_id", organisation).gte("cree_le", debutJourBangkok())
        : Promise.resolve({ count: 0, error: null }),
      admin.from("retours").select("id", { count: "exact", head: true }).not("organisation_id", "is", null).not("ticket_numero", "is", null).gte("maj_le", debutJourBangkok()),
      lireQuota(admin, organisation),
    ]);
    if (jour.error || jourRetours.error || !quotaLu.ok) return json({ erreur: manquante(jour.error) || manquante(jourRetours.error) ? "migration_manquante" : "base" }, 500);
    const controle = controlerTicket({
      voit: true,
      retour,
      titre: demande.titre,
      corps: demande.corps,
      // Les demandes d'amélioration et les tickets de retours partagent la même limite du jour.
      demandesDuJour: (jour.count || 0) + (jourRetours.count || 0),
      limiteJour: limiteRetenue(quotaLu.q, "ameliorations_limite_jour", LIMITE_JOUR_DEFAUT),
      noms: listerNoms(sources),
    });
    if (!controle.ok) return json({ erreur: controle.erreur, ...(controle.motifs ? { motifs: controle.motifs } : {}), ...(controle.limite ? { limite: controle.limite } : {}) }, controle.statut);
    const jeton = Deno.env.get("GITHUB_ISSUES_TOKEN");
    if (!jeton) return json({ erreur: "non_configure" }, 503);

    let issue: { number: number; html_url: string } | null = null;
    try {
      const rep = await fetch(`https://api.github.com/repos/${DEPOT}/issues`, { // code-en-dur: l'API du dépôt public, comme la fonction « ameliorations »
        method: "POST",
        headers: { Authorization: `Bearer ${jeton}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "gestion-retours", "Content-Type": "application/json" }, // code-en-dur: en-têtes de l'API du dépôt public
        body: JSON.stringify({ title: titreIssue(controle.titre), body: corpsIssueRetour({ id: retour.id, texte: controle.texte, date: dateBangkok() }), labels: [LABEL] }),
        signal: AbortSignal.timeout(15_000),
      });
      if (rep.ok) issue = await rep.json();
      else console.error("retours : dépôt", rep.status);
    } catch (err) {
      console.error("retours : dépôt", err instanceof Error ? err.name : "erreur");
    }
    if (!issue) return json({ erreur: "depot" }, 502);
    // Le numéro est noté sur le retour (clé de service seule) : deux essais. Sans lui, l'issue existe mais le retour ne le sait pas : la réponse
    // est un 200 qui porte le ticket ET l'erreur, pour que l'éditeur lise le numéro et ne rouvre pas une seconde issue.
    let note = await admin.rpc("retour_ticket", { p_id: retour.id, p_numero: issue.number, p_url: issue.html_url });
    if (note.error) note = await admin.rpc("retour_ticket", { p_id: retour.id, p_numero: issue.number, p_url: issue.html_url });
    if (note.error) {
      console.error("retours : ticket non noté", String(note.error.code || ""));
      return json({ erreur: "ticket_non_note", ticket: { numero: issue.number, url: issue.html_url } });
    }
    return json({ ticket: { numero: issue.number, url: issue.html_url } });
  }

  // ---- Questions et résumé --------------------------------------------------------------------------------------------------------
  const cle = Deno.env.get("ANTHROPIC_API_KEY");
  if (!cle) return json({ erreur: "non_configure" }, 503);
  // L'option « assistant » de l'entreprise (lue avec la session : une entreprise hors de ses accès n'existe pas pour elle).
  const verrou = await verifierOptions(sb, { entiteId: demande.entiteId }, ["assistant"]);
  if (!verrou.ok) return json(verrou.corps?.erreur === "option_inactive" ? { erreur: "agent_eteint" } : verrou.corps, verrou.statut);
  const membre = await sb.rpc("est_membre", { e: demande.entiteId });
  if (membre.error) return json({ erreur: "base" }, 500);
  if (membre.data !== true) return json({ erreur: "droit_manquant" }, 403);

  // La limite d'appels par personne et par jour, puis le quota IA de l'organisation (même plafond que l'Assistant). La place n'est réservée
  // qu'une fois la limite du jour passée, pour qu'un refus ne laisse aucune réservation.
  const jours = await admin.from("assistant_journal").select("id", { count: "exact", head: true }).eq("organisation_id", verrou.organisation).eq("user_id", userId).in("usage", [USAGE, USAGE_REPLI]).eq("modele", MODELE).gte("cree_le", debutJourBangkok());
  if (jours.error) return json({ erreur: "base" }, 500);
  if ((jours.count || 0) >= LIMITE_JOUR) return json({ erreur: "limite_du_jour", limite: LIMITE_JOUR }, 429);
  const place = await reserverQuota(admin, { org: verrou.organisation, famille: FAMILLE_QUOTA, userId, usage: USAGE });
  if (!place.ok) {
    const refus = refusQuota(place);
    return json(refus.corps.erreur === "option_inactive" ? { erreur: "agent_eteint" } : refus.corps, refus.statut);
  }
  if (depasseLimiteDuJour(place, jours.count, LIMITE_JOUR)) {
    await libererQuota(admin, place.reservation);
    return json({ erreur: "limite_du_jour", limite: LIMITE_JOUR }, 429);
  }

  // Une surcharge ou une limite de débit se rappelle deux fois ; le signal borne le tout (rappels et attente demandée compris) au même délai
  // qu'avant : l'écran n'attend pas plus longtemps.
  // Le dernier statut reçu : coupé pendant l'attente d'un rappel, un 429 ou un 529 reste « très demandé » (R431-21).
  let recu = 0;
  const anthropic = new Anthropic({ apiKey: cle, timeout: DELAI_MODELE_MS, maxRetries: 2, fetch: async (u: string | URL | Request, o?: RequestInit) => { const r = await fetch(u, o); recu = r.status; return r; } });
  const parametres = parametresAppel(demande.action, invite(demande));
  const borne = AbortSignal.timeout(DELAI_MODELE_MS);
  const debut = Date.now();
  let message: Anthropic.Beta.BetaMessage | null = null;
  let statut = "ok";
  let reponse: Record<string, unknown> = { erreur: "indisponible" };
  let code = 502;
  try {
    message = await anthropic.beta.messages.create(parametres as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming, { signal: borne });
    const lu = lireReponse(message);
    const valide = lu.ok ? (demande.action === "resume" ? validerResume(lu.valeur) : validerQuestions(lu.valeur)) : lu;
    if (!valide.ok) statut = String((valide as { statut?: string }).statut || "invalide");
    else {
      reponse = demande.action === "resume" ? { resume: (valide as { resume: unknown }).resume } : { questions: (valide as { questions: unknown }).questions };
      code = 200;
    }
  } catch (err) {
    // Du plus précis au plus général, comme la fonction « assistant » : le client envoie le retour sans aide dans tous les cas.
    if (estCreditEpuise(err)) {
      statut = "credit_epuise";
      reponse = { erreur: "credit_epuise" };
      code = 503;
    } else if (borne.aborted && recu !== 429 && recu !== 529) {
      statut = "delai";
    } else if (borne.aborted || err instanceof Anthropic.RateLimitError || estSurcharge(err)) {
      statut = "occupe";
      reponse = { erreur: "occupe" };
      code = 429;
    } else if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      statut = "cle_refusee";
      reponse = { erreur: "non_configure" };
      code = 503;
    } else if (err instanceof Anthropic.APIError) {
      const detail = detailErreurApi(err);
      statut = detail && detail.statut ? `erreur_api_${detail.statut}` : "erreur_api";
    } else statut = err instanceof Error && err.name === "AbortError" ? "delai" : "erreur";
    console.error("retours :", statut, err instanceof Error ? err.name : "erreur", (err as { status?: number } | null)?.status || "");
  } finally {
    // Le journal rend la réservation du quota. Sous « retours » tant que la contrainte l'accepte, sinon sous « rediger » (même famille).
    const ligne = ligneJournalRetours({ userId, entiteId: demande.entiteId, statut, message, dureeMs: Date.now() - debut });
    let ecrit = await admin.from("assistant_journal").insert({ ...ligne, entite_id: demande.entiteId });
    if (ecrit.error && usageRefuse(ecrit.error)) ecrit = await admin.from("assistant_journal").insert({ ...ligne, entite_id: demande.entiteId, usage: USAGE_REPLI });
    if (ecrit.error) {
      console.error("retours : journal non écrit", String(ecrit.error.code || ""));
      await libererQuota(admin, place.reservation);
    }
  }
  return json(reponse, code);
});
