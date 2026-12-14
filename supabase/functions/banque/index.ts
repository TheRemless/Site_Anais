// Fonction « banque » (module Banque, 01.12.2026) : l'outil l'appelle avec la session de la personne connectée.
// Actions :
//   mot_de_passe  pose le mot de passe des fichiers d'un compte (droit « banque.regler ») : chiffré ici (secret.js), jamais renvoyé ;
//   lire          lit un relevé (Excel ou PDF) et rend l'aperçu et les contrôles, sans rien écrire (« banque.rapprocher » et
//                 « salaires.voir » : le relevé montre les salaires, et un fichier fabriqué ferait deviner qui en reçoit un) ;
//   importer      mêmes droits que « lire » ; lit, contrôle, puis enregistre l'import et ses mouvements si aucun contrôle ne bloque ; pose les propositions des
//                 règles du code (frais, comptes connus). Les alertes doivent être confirmées ; un mois déjà importé se remplace sur demande ;
//   rapprocher    demande à Claude des propositions et des questions pour les mouvements encore à expliquer d'un import.
// Les droits se vérifient avec la session (banque_peut, les mêmes fonctions que les tables). Les écritures passent par la clé de service,
// après ces vérifications : le navigateur n'envoie jamais un montant, seulement le fichier. Les contrôles sont faits par le code (releve.js).
// Le journal de l'assistant note chaque appel à Claude (jetons, coût), jamais son contenu. Rien du relevé n'est journalisé.
// Quota (lot L9, migration 231) : l'IA de la Banque puise dans le quota IA de l'organisation, comme l'Assistant. controlerBudget() garde
// la limite d'appels par personne et par jour, puis réserve la place de l'appel (reserverQuota, famille « banque », option « banque ») ;
// la ligne du journal écrite après l'appel rend la réservation.
import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { lireContexteEntite, jourLocal } from "../_socle/contexte.js";
import { debutMois } from "../assistant/budget.js";
import { depasseLimiteDuJour, libererQuota, refusQuota, reserverQuota } from "../_socle/quota.js";
import { ErreurXls, lireXls } from "./xls.js";
import { ErreurReleve, bloquants, controlerReleve, empreinteMouvement, lireReleve, moisPrecedent, repriseAttendue, resumeReleve, masquerCompte } from "./releve.js";
import { MODELE, MAX_MOUVEMENTS_IA, cleRefus, dejaRapproche, resteDesMouvements, couplesValides, serviceActif, ligneJournal, lireReponse, parametresAppel, preparerCandidats, promptRapprochement, reglesDuCode, validerRapprochement } from "./rapprocher.js";
import { choisirSouvenirs } from "../agent/memoire.js";
import { grilleDepuisPdf, parametresPdf } from "./pdf.js";
import { ErreurPdf, estProtege, ouvrirPdf, versBase64 } from "./pdf-ouvrir.js";
import { chiffrerMotDePasse, cleDepuis, dechiffrerMotDePasse, motDePasseValide, sceller } from "./secret.js";

const ACTIONS = ["mot_de_passe", "lire", "importer", "rapprocher"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OCTETS = 8 * 1024 * 1024;
const LIMITE_JOUR = 30;
// Origines de l'outil : le même secret que la fonction « assistant » (aucune adresse en dur ; sans réglage, aucune origine n'est admise).
const ORIGINES = (Deno.env.get("ASSISTANT_ORIGINES") || "").split(",").map((x) => x.trim()).filter(Boolean);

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

const depuisBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const versMontant = (c: number | null) => (c === null ? null : c / 100);
// Lecture PostgREST page par page (1000 lignes au plus par réponse) jusqu'à `plafond` lignes : `requete` refait la requête, triée (relecture R407-10).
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
const chiffresDe = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "string" || typeof v === "number") return String(v).replace(/\D/g, "");
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).map(chiffresDe).filter((x) => x.length >= 6).join(" ");
  return "";
};

Deno.serve(async (req) => {
  const h = entetes(req);
  const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: h });
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return json({ erreur: "methode" }, 405);
  const autorisation = req.headers.get("authorization") || "";
  if (!/^Bearer .+/.test(autorisation)) return json({ erreur: "non_connecte" }, 401);
  const longueur = Number(req.headers.get("content-length") || 0);
  if (longueur > MAX_OCTETS * 1.4 + 4096) return json({ erreur: "trop_gros" }, 413);
  const demande = await req.json().catch(() => null);
  if (!demande || typeof demande !== "object") return json({ erreur: "demande_invalide" }, 400);
  const { action, compte_id: compteId } = demande as Record<string, any>;
  if (!ACTIONS.includes(action)) return json({ erreur: "action_inconnue" }, 400);
  if (typeof compteId !== "string" || !UUID.test(compteId)) return json({ erreur: "compte_invalide" }, 400);

  const URL_SB = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: autorisation } }, auth: { persistSession: false } });
  const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: qui, error: errQui } = await sb.auth.getUser();
  if (errQui || !qui?.user) return json({ erreur: "non_connecte" }, 401);
  const userId = qui.user.id;

  // Le compte, lu avec la session : sans « banque.voir » (ou sans l'option), il n'existe pas pour cette personne.
  const lu = await sb.from("banque_comptes").select("id, organisation_id, entite_id, format, numero, devise, actif").eq("id", compteId).maybeSingle();
  if (lu.error) return json({ erreur: lu.error.code === "42P01" ? "migration_manquante" : "base" }, 500);
  if (!lu.data) return json({ erreur: "compte_introuvable" }, 404);
  const compte = lu.data;
  const droit = action === "mot_de_passe" ? "banque.regler" : "banque.rapprocher";
  const peut = await sb.rpc("banque_peut", { e: compte.entite_id, p: droit });
  if (peut.error) return json({ erreur: "base" }, 500);
  if (peut.data !== true) return json({ erreur: "droit", manque: droit }, 403);
  if (action === "lire" || action === "importer") {
    const salaires = await sb.rpc("a_permission", { e: compte.entite_id, code: "salaires.voir" });
    if (salaires.error) return json({ erreur: "base" }, 500);
    if (salaires.data !== true) return json({ erreur: "droit", manque: "salaires.voir" }, 403);
  }

  // ---- Mot de passe des fichiers ----------------------------------------------------------------------------------------------------
  if (action === "mot_de_passe") {
    const mdp = demande.mot_de_passe;
    if (mdp === null) {
      const del = await admin.from("banque_comptes_secrets").delete().eq("compte_id", compte.id).eq("organisation_id", compte.organisation_id);
      if (del.error) return json({ erreur: "base" }, 500);
      await admin.from("banque_comptes").update({ mot_de_passe_pose_le: null }).eq("id", compte.id).eq("organisation_id", compte.organisation_id);
      return json({ ok: true, pose: false });
    }
    if (!motDePasseValide(mdp)) return json({ erreur: "mot_de_passe_invalide" }, 400);
    let chiffre: string;
    try {
      chiffre = await chiffrerMotDePasse(await cleDepuis(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")), compte.id, mdp);
    } catch {
      return json({ erreur: "non_configure" }, 503);
    }
    const up = await admin.from("banque_comptes_secrets").upsert({ compte_id: compte.id, organisation_id: compte.organisation_id, chiffre, pose_le: new Date().toISOString(), pose_par: userId });
    if (up.error) return json({ erreur: "base" }, 500);
    await admin.from("banque_comptes").update({ mot_de_passe_pose_le: new Date().toISOString() }).eq("id", compte.id).eq("organisation_id", compte.organisation_id);
    return json({ ok: true, pose: true });
  }

  let ctx;
  try {
    ctx = await lireContexteEntite(admin, compte.entite_id);
  } catch {
    return json({ erreur: "base" }, 500);
  }
  const anthropicCle = Deno.env.get("ANTHROPIC_API_KEY");

  // La limite d'appels par personne et par jour (banque_budget, migration 205), puis le quota IA de l'organisation (lot L9) : la place
  // n'est réservée qu'une fois la limite du jour passée, pour qu'un refus ne laisse aucune réservation.
  async function controlerBudget(): Promise<Response | null> {
    const lu = await admin.rpc("banque_budget", { p_user: userId, p_debut: debutMois() });
    if (lu.error) return json({ erreur: "base" }, 500);
    if ((Number(lu.data && lu.data.appels_jour) || 0) >= LIMITE_JOUR) return json({ erreur: "limite_jour", limite: LIMITE_JOUR }, 429);
    const place = await reserverQuota(admin, { org: compte.organisation_id, famille: "banque", userId });
    if (!place.ok) {
      const refus = refusQuota(place);
      return json(refus.corps, refus.statut);
    }
    if (depasseLimiteDuJour(place, lu.data && lu.data.appels_jour, LIMITE_JOUR)) {
      await libererQuota(admin, place.reservation);
      return json({ erreur: "limite_jour", limite: LIMITE_JOUR }, 429);
    }
    return null;
  }

  async function appelerClaude(usage: "banque" | "banque_pdf", parametres: Record<string, unknown>) {
    const anthropic = new Anthropic({ apiKey: anthropicCle!, timeout: 140_000, maxRetries: 0 });
    const debut = Date.now();
    let message: any = null;
    let statut = "ok";
    try {
      const flux = anthropic.beta.messages.stream(parametres as any);
      message = await flux.finalMessage();
      const l = lireReponse(message);
      if (!l.ok) statut = l.statut;
      return { message, lu: l };
    } catch (err) {
      statut = "erreur_api";
      console.error("banque : appel à Claude", (err as any)?.status || "", String((err as any)?.message || "").slice(0, 200));
      return { message: null, lu: { ok: false, statut } };
    } finally {
      await admin.from("assistant_journal").insert(ligneJournal({ userId, entiteId: compte.entite_id, usage, statut, message, dureeMs: Date.now() - debut, modeleDemande: MODELE }));
    }
  }

  // ---- Lecture d'un fichier -------------------------------------------------------------------------------------------------------
  async function lireFichier() {
    const nom = String(demande.fichier_nom || "").slice(0, 200);
    if (typeof demande.fichier !== "string" || !demande.fichier) return { erreur: "fichier_absent", statut: 400 };
    let octets: Uint8Array;
    try {
      octets = depuisBase64(demande.fichier);
    } catch {
      return { erreur: "fichier_illisible", statut: 400 };
    }
    if (octets.length > MAX_OCTETS) return { erreur: "trop_gros", statut: 413 };
    const empreinte = hex(await crypto.subtle.digest("SHA-256", octets));
    const estPdf = octets[0] === 0x25 && octets[1] === 0x50 && octets[2] === 0x44 && octets[3] === 0x46;
    let lignes: string[][];
    let source: "xls" | "pdf";
    let lecturePdf: { grille: string[][]; sceau: string } | null = null;
    // Le mot de passe des fichiers du compte, s'il est posé : le même pour l'export Excel et le PDF.
    const motDePasse = async (): Promise<{ mdp?: string; illisible?: boolean }> => {
      const s = await admin.from("banque_comptes_secrets").select("chiffre").eq("compte_id", compte.id).eq("organisation_id", compte.organisation_id).maybeSingle();
      if (!s.data) return {};
      try {
        return { mdp: await dechiffrerMotDePasse(await cleDepuis(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")), compte.id, s.data.chiffre) };
      } catch {
        return { illisible: true };
      }
    };
    if (estPdf) {
      // La lecture faite à l'aperçu revient scellée (HMAC sur l'empreinte du fichier et la grille) : l'import enregistre exactement ce
      // qui a été montré, sans second appel à Claude. Un sceau absent ou faux : nouvelle lecture.
      const recue = demande.lecture_pdf;
      const cleSceau = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (recue && Array.isArray(recue.grille) && typeof recue.sceau === "string" && cleSceau && (await sceller(cleSceau, `${empreinte}|${JSON.stringify(recue.grille)}`)) === recue.sceau) {
        lignes = recue.grille.map((l: unknown[]) => (Array.isArray(l) ? l.map((c) => String(c ?? "")) : []));
      } else {
        if (!anthropicCle) return { erreur: "non_configure", statut: 503 };
        // Un PDF protégé s'ouvre avant tout : un mot de passe refusé ne réserve rien sur le quota. Un PDF libre ne dépend pas du mot de
        // passe enregistré ; un secret illisible n'empêche pas d'ouvrir un PDF dont seuls les droits sont verrouillés.
        const secret: { mdp?: string; illisible?: boolean } = estProtege(octets) ? await motDePasse() : {};
        let ouvert: Uint8Array;
        try {
          ouvert = await ouvrirPdf(octets, secret.mdp);
        } catch (e) {
          if (!(e instanceof ErreurPdf)) throw e;
          if (secret.illisible && e.code === "mot_de_passe_manquant") return { erreur: "secret_illisible", statut: 500 };
          return { erreur: e.code, statut: 400 };
        }
        const donnees = ouvert === octets ? demande.fichier : versBase64(ouvert);
        const refus = await controlerBudget();
        if (refus) return { reponse: refus };
        const { lu } = await appelerClaude("banque_pdf", parametresPdf(donnees, MODELE));
        if (!lu.ok) return { erreur: `pdf_${lu.statut}`, statut: 502 };
        lignes = grilleDepuisPdf(lu.valeur);
      }
      if (cleSceau) lecturePdf = { grille: lignes, sceau: await sceller(cleSceau, `${empreinte}|${JSON.stringify(lignes)}`) };
      source = "pdf";
    } else {
      const { mdp, illisible } = await motDePasse();
      if (illisible) return { erreur: "secret_illisible", statut: 500 };
      try {
        lignes = (await lireXls(octets, mdp)).lignes;
      } catch (e) {
        if (e instanceof ErreurXls) return { erreur: e.code === "mot_de_passe" && !mdp ? "mot_de_passe_manquant" : e.code, statut: 400 };
        throw e;
      }
      source = "xls";
    }
    let releve;
    try {
      releve = lireReleve(lignes, { format: compte.format });
    } catch (e) {
      if (e instanceof ErreurReleve) return { erreur: `releve_${e.code}`, statut: 400 };
      throw e;
    }
    // Le contexte des contrôles : imports gardés du compte (même mois, mois d'avant) et empreintes déjà en base.
    const [meme, avant, connus] = await Promise.all([
      admin.from("banque_imports").select("id, importe_le").eq("organisation_id", compte.organisation_id).eq("compte_id", compte.id).eq("periode", releve.periode).eq("statut", "garde").maybeSingle(),
      admin.from("banque_imports").select("periode, solde_fin").eq("organisation_id", compte.organisation_id).eq("compte_id", compte.id).eq("periode", moisPrecedent(releve.periode)).eq("statut", "garde").maybeSingle(),
      // Seulement les jours du fichier (une empreinte commence par la date), page par page.
      toutLire(() => admin.from("banque_mouvements").select("id, empreinte, banque_imports!inner(statut, periode)").eq("organisation_id", compte.organisation_id).eq("compte_id", compte.id).eq("banque_imports.statut", "garde").neq("banque_imports.periode", releve.periode).in("date", [...new Set(releve.mouvements.map((m: any) => m.date))]).order("id")),
    ]);
    if (meme.error || avant.error || connus.error) return { erreur: "base", statut: 500 };
    // Le même mois déjà importé : combien de lignes traitées seront gardées par le remplacement, combien ne sont pas dans ce fichier.
    let dejaImporte: any = meme.data;
    const ancienId: string | undefined = (meme.data as any)?.id;
    if (ancienId) {
      const [anciennes, validees] = await Promise.all([
        toutLire(() => admin.from("banque_mouvements").select("id, empreinte, date, heure, code, description, montant, solde, statut, note, contrepartie").eq("organisation_id", compte.organisation_id).eq("import_id", ancienId).order("id")),
        toutLire(() => admin.from("banque_rapprochements").select("id, mouvement_id, banque_mouvements!inner(import_id)").eq("organisation_id", compte.organisation_id).eq("statut", "valide").eq("banque_mouvements.import_id", ancienId).order("id")),
      ]);
      if (anciennes.error || validees.error) return { erreur: "base", statut: 500 };
      const faites = new Set([...anciennes.data.filter((m: any) => m.statut === "rapproche" || m.statut === "ignore" || m.note).map((m: any) => m.id), ...validees.data.map((r: any) => r.mouvement_id)]);
      // Sans la migration 360 (pas encore jouée, ou retirée), le remplacement retire les rapprochements : l'écran doit le dire.
      const sonde = await admin.rpc("banque_lignes_reprises", { p_ancien: ancienId, p_nouveau: ancienId });
      dejaImporte = { ...(meme.data as any), reprise: !sonde.error, ...repriseAttendue(anciennes.data, faites, releve.mouvements) };
    }
    const controles = controlerReleve(releve, {
      compte: { numero: compte.numero, devise: compte.devise },
      precedent: avant.data ? { periode: avant.data.periode, solde_fin: Math.round(Number(avant.data.solde_fin) * 100) } : null,
      dejaImporte,
      connues: new Set((connus.data || []).map((x: any) => x.empreinte)),
      aujourdhui: jourLocal(ctx),
    });
    return { releve, controles, source, empreinte, nom, dejaImporte: meme.data, lecturePdf };
  }

  // Aperçu rendu à l'écran : montants en unités, comptes masqués.
  const apercu = (r: any) => ({
    periode: r.releve.periode,
    source: r.source,
    compte: { numero: masquerCompte(r.releve.compte.numero), devise: r.releve.compte.devise, type: r.releve.compte.type },
    resume: Object.fromEntries(Object.entries(resumeReleve(r.releve)).map(([k, v]) => [k, k.startsWith("montant") || k.startsWith("solde") ? versMontant(v as number) : v])),
    controles: r.controles,
    mouvements: r.releve.mouvements.map((m: any) => ({ rang: m.rang, date: m.date, heure: m.heure, code: m.code, description: m.description.replace(/\d{8,}/g, (x: string) => `…${x.slice(-4)}`), montant: m.montant / 100, solde: m.solde / 100, frais_de: m.frais_de || null })),
  });

  if (action === "lire" || action === "importer") {
    const r: any = await lireFichier();
    if (r.reponse) return r.reponse;
    if (r.erreur) return json({ erreur: r.erreur }, r.statut);
    if (action === "lire") return json({ ok: true, ...apercu(r), ...(r.lecturePdf ? { lecture_pdf: r.lecturePdf } : {}) });

    // Importer : aucun bloquant (le réimport du même mois se lève par « remplacer »), alertes confirmées.
    const remplacer = demande.remplacer === true;
    const bloque = bloquants(r.controles).filter((c: any) => !(c.code === "reimport" && remplacer));
    if (bloque.length) return json({ erreur: "controles", ...apercu(r) }, 409);
    const alertes = r.controles.filter((c: any) => c.etat === "alerte");
    if (alertes.length && demande.confirmer_alertes !== true) return json({ erreur: "alertes_a_confirmer", ...apercu(r) }, 409);
    const rel = r.releve;
    const res = resumeReleve(rel);
    // Remplacement : le nouveau relevé est écrit d'abord, mis à l'écart (« annule ») tant que l'ancien est gardé ; l'ancien n'est annulé
    // qu'une fois les mouvements du nouveau enregistrés. Un échec en route laisse l'ancien relevé intact.
    const remplace = !!(r.dejaImporte && remplacer);
    const imp = await admin.from("banque_imports").insert({
      importe_par: userId, organisation_id: compte.organisation_id, entite_id: compte.entite_id, compte_id: compte.id, periode: rel.periode, source: r.source,
      fichier: r.nom, empreinte: r.empreinte, demande_le: rel.demande_le, solde_debut: rel.solde_debut / 100, solde_fin: rel.solde_fin / 100,
      entrees: res.entrees, montant_entrees: res.montant_entrees / 100, sorties: res.sorties, montant_sorties: res.montant_sorties / 100,
      controles: r.controles, alertes_confirmees: alertes.length > 0, statut: remplace ? "annule" : "garde",
    }).select("id").single();
    if (imp.error) return json({ erreur: imp.error.code === "23505" ? "deja_importe" : "base" }, imp.error.code === "23505" ? 409 : 500);
    const retirerNouveau = () => admin.from("banque_imports").delete().eq("id", imp.data.id).eq("organisation_id", compte.organisation_id);
    const ids = new Map(rel.mouvements.map((m: any) => [m.rang, crypto.randomUUID()]));
    const lignes = rel.mouvements.map((m: any) => ({
      id: ids.get(m.rang), import_id: imp.data.id, compte_id: compte.id, organisation_id: compte.organisation_id, entite_id: compte.entite_id, rang: m.rang,
      date: m.date, heure: m.heure, code: m.code, description: m.description.slice(0, 300), cheque: m.cheque, montant: m.montant / 100, taxe: m.taxe / 100,
      solde: m.solde / 100, canal: m.canal, contrepartie: m.contrepartie, empreinte: empreinteMouvement(m).slice(0, 600), frais_de: m.frais_de ? ids.get(m.frais_de) : null,
    }));
    // Les frais citent leur virement : les virements d'abord.
    const ins = await admin.from("banque_mouvements").insert(lignes.filter((l: any) => !l.frais_de).map((l: any) => ({ ...l, organisation_id: compte.organisation_id })));
    const ins2 = ins.error ? ins : await admin.from("banque_mouvements").insert(lignes.filter((l: any) => l.frais_de).map((l: any) => ({ ...l, organisation_id: compte.organisation_id })));
    if (ins.error || ins2.error) {
      await retirerNouveau();
      return json({ erreur: "base" }, 500);
    }
    if (remplace) {
      // Une seule transaction (relecture R407-09) : l'ancien annulé avec ses dépenses créées, le nouveau gardé, l'ancien marqué remplacé.
      const an = await sb.rpc("banque_import_remplacer", { p_ancien: r.dejaImporte.id, p_nouveau: imp.data.id });
      if (an.error) {
        await retirerNouveau();
        // Migration 255 : l'ancien relevé concerne un service dont la personne ne voit pas les prix nets. Rien n'a été écrit.
        if (an.error.code === "42501") return json({ erreur: /prix nets/.test(an.error.message || "") ? "nets_invisibles" : "droit" }, 403);
        // Un collègue validait ou annulait ce relevé au même instant (R465-D01) : la base a tout annulé, la personne recommence.
        if (["40P01", "40001"].includes(an.error.code)) return json({ erreur: "occupe" }, 409);
        return json({ erreur: "base" }, 500);
      }
    }
    const regles = await proposer(imp.data.id, false);
    return json({ ok: true, import_id: imp.data.id, ...apercu(r), propositions: regles.propositions });
  }

  // ---- Rapprochement --------------------------------------------------------------------------------------------------------------
  // Sans « salaires.voir », la session ne lit ni les lignes de salaire ni les personnes payées en salaire (migration 213) : elles ne sont
  // ni proposées ni envoyées à l'IA.
  // Charge ce qu'il faut (avec la session : la personne ne voit que ce qu'elle a le droit de voir), pose les règles du code et, avec
  // avecIa, demande le reste à Claude. Écrit les propositions et les questions (clé de service).
  async function proposer(importId: string, avecIa: boolean): Promise<any> {
    const imp = await sb.from("banque_imports").select("id, periode, statut").eq("organisation_id", compte.organisation_id).eq("id", importId).eq("compte_id", compte.id).maybeSingle();
    if (imp.error || !imp.data) return { erreur: "import_introuvable", statut: 404 };
    if (imp.data.statut !== "garde") return { erreur: "import_annule", statut: 409 };
    const periode = imp.data.periode;
    const debut = new Date(Date.parse(`${periode}-01T00:00:00Z`) - 45 * 86400000).toISOString().slice(0, 10);
    const fin = new Date(Date.parse(`${periode}-01T00:00:00Z`) + 46 * 86400000).toISOString().slice(0, 10);
    const ents = await sb.from("entites").select("id, nom").eq("organisation_id", compte.organisation_id);
    if (ents.error) return { erreur: "base", statut: 500 };
    const idsEntites = (ents.data || []).map((e: any) => e.id);
    const [mv, pai, nets, connues, cats, prives, reps, deja, refusees, regl, resumes] = await Promise.all([
      sb.from("banque_mouvements").select("id, rang, date, heure, code, description, montant, contrepartie, frais_de").eq("organisation_id", compte.organisation_id).eq("import_id", importId).eq("statut", "a_expliquer").order("rang"),
      toutLire(() => sb.from("paiements").select("id, entite_id, dossier_id, date, montant, moyen, dossiers(ref, client_id, clients(prenom, nom))").in("entite_id", idsEntites).gte("date", debut).lte("date", fin).gt("montant", 0).order("id"), 2000),
      toutLire(() => sb.from("reservations_nets").select("id, entite_id, net_prevu, net_paye, paye_le, commission_prevue, commission_recue, commission_recue_le, reservations!inner(statut, date_service, libelle, partenaire_id, partenaires(nom), dossiers(ref, annule))").in("entite_id", idsEntites).gte("reservations.date_service", debut).lte("reservations.date_service", fin).order("id"), 3000),
      sb.from("banque_contreparties").select("banque, compte, nom_cle, nom, genre, client_id, partenaire_id, categorie, libelle").eq("organisation_id", compte.organisation_id),
      sb.from("banque_categories").select("cle, libelle").eq("organisation_id", compte.organisation_id).eq("actif", true).order("ordre"),
      sb.from("partenaires_prives").select("partenaire_id, entite_id, banque, partenaires(nom)").in("entite_id", idsEntites),
      sb.from("banque_questions").select("question, reponse").eq("statut", "repondue").eq("organisation_id", compte.organisation_id).order("repondu_le", { ascending: false }).limit(40),
      // Clé de service : les montants déjà validés, et ceux proposés qui attendent encore la personne, comptent aussi pour les lignes masquées à cette personne (salaires, migration 213).
      toutLire(() => admin.from("banque_rapprochements").select("id, mouvement_id, lot, cible, cible_id, montant, statut, banque_mouvements(montant)").in("statut", ["valide", "propose"]).eq("organisation_id", compte.organisation_id).order("id"), 50000),
      // Ce que la personne a déjà refusé pour ce relevé : ni les règles ni l'IA ne le proposent de nouveau.
      sb.from("banque_rapprochements").select("mouvement_id, cible, cible_id, categorie, banque_mouvements!inner(import_id)").eq("organisation_id", compte.organisation_id).eq("statut", "refuse").eq("banque_mouvements.import_id", importId),
      // Les devises (clé de service : un code à trois lettres, jamais montré) : celle de l'entreprise, et celle du dossier pour un paiement. Une
      // fiche dans une autre devise que le compte n'est ni proposée ni envoyée à l'IA ; la base la refuserait (migration 217).
      admin.from("reglages").select("entite_id, devise:valeur->>devise, memoire:valeur->assistant_voix->>memoire").in("entite_id", idsEntites),
      toutLire(() => admin.from("dossiers_resume").select("dossier_id, devise").in("entite_id", idsEntites).not("devise", "is", null).order("dossier_id"), 50000),
    ]);
    const erreurs = [mv, pai, connues, cats, deja, refusees, regl, resumes].find((x) => x.error);
    if (erreurs) return { erreur: "base", statut: 500 };
    const devEnt = new Map((regl.data || []).map((x: any) => [x.entite_id, x.devise || ""]));
    const devDossier = new Map((resumes.data || []).map((x: any) => [x.dossier_id, x.devise || ""]));
    const nomEnt = new Map((ents.data || []).map((e: any) => [e.id, e.nom]));
    // Par sorte et fiche : un net et une commission partagent l'identifiant de reservations_nets (relecture R407-04).
    const dejaMap = dejaRapproche(deja.data || []);
    // Sans le droit des nets dans une entreprise, ses nets ne se lisent pas (RLS) : la liste est simplement plus courte.
    const tousNets = nets.error ? [] : nets.data || [];
    const lesNets = tousNets.filter((n: any) => serviceActif(n.reservations));
    const annulees = tousNets.filter((n: any) => !serviceActif(n.reservations)).flatMap((n: any) => [`net:${n.id}`, `commission:${n.id}`]);
    const candidats = preparerCandidats({
      devise: compte.devise,
      paiements: (pai.data || []).map((p: any) => ({ devise: devDossier.get(p.dossier_id) || devEnt.get(p.entite_id) || "", id: p.id, entite_id: p.entite_id, entreprise: nomEnt.get(p.entite_id) || "", date: p.date, montant: p.montant, moyen: p.moyen, dossier: p.dossiers?.ref || "", client: [p.dossiers?.clients?.prenom, p.dossiers?.clients?.nom].filter(Boolean).join(" "), client_id: p.dossiers?.client_id || null })),
      nets: lesNets.filter((n: any) => n.net_paye || n.net_prevu).map((n: any) => ({ devise: devEnt.get(n.entite_id) || "", id: n.id, entite_id: n.entite_id, entreprise: nomEnt.get(n.entite_id) || "", partenaire: n.reservations?.partenaires?.nom || "", partenaire_id: n.reservations?.partenaire_id || null, prestation: n.reservations?.libelle || "", dossier: n.reservations?.dossiers?.ref || "", date_service: n.reservations?.date_service || "", net_prevu: n.net_prevu, net_paye: n.net_paye, paye_le: n.paye_le })),
      commissions: lesNets.filter((n: any) => n.commission_recue || n.commission_prevue).map((n: any) => ({ devise: devEnt.get(n.entite_id) || "", id: n.id, entite_id: n.entite_id, entreprise: nomEnt.get(n.entite_id) || "", partenaire: n.reservations?.partenaires?.nom || "", partenaire_id: n.reservations?.partenaire_id || null, prestation: n.reservations?.libelle || "", dossier: n.reservations?.dossiers?.ref || "", date_service: n.reservations?.date_service || "", commission_prevue: n.commission_prevue, commission_recue: n.commission_recue, commission_recue_le: n.commission_recue_le })),
      deja: dejaMap,
      annulees,
    });
    const comptesPartenaires = (prives.error ? [] : prives.data || []).map((p: any) => ({ partenaire_id: p.partenaire_id, partenaire: p.partenaires?.nom || "", chiffres: chiffresDe(p.banque) })).filter((p: any) => p.chiffres);
    const mouvements = resteDesMouvements((mv.data || []).map((m: any) => ({ ...m, montant: Number(m.montant) })), deja.data || []);
    const dejaRefusees = new Set((refusees.data || []).map((x: any) => cleRefus(x.mouvement_id, x.cible, x.cible_id || x.categorie)));
    // Ni refusé, ni déjà validé en partie sur le même mouvement : l'écran bloquerait la proposition et l'IA ne recevrait plus le virement.
    const interdits = new Set([...dejaRefusees, ...couplesValides(deja.data || [])]);
    const { propositions, restants, utilise } = reglesDuCode({ mouvements, candidats, connues: connues.data || [], comptesPartenaires, categories: cats.data || [], refusees: interdits });
    let ia: any = { propositions: [], questions: [], ecartes: [] };
    let statutIa = "sans_ia";
    if (avecIa && restants.length) {
      const refus = await controlerBudget();
      if (refus) return { reponse: refus };
      const aEnvoyer = restants.slice(0, MAX_MOUVEMENTS_IA).map((m: any, i: number) => ({ ...m, ref: `M${i + 1}` }));
      // Ce que l'équipe a expliqué à l'Assistant sert aussi ici. Lu avec la session (la base vérifie les droits) ; sans eux ou sans la table, rien.
      // Une mémoire éteinte pour une entreprise n'est pas relue ici non plus.
      const eteintes = new Set((regl.data || []).filter((x: any) => x.memoire === "false").map((x: any) => x.entite_id));
      const memo = await sb.rpc("memoire_pour_assistant", { p_entites: idsEntites.filter((id: string) => !eteintes.has(id)), p_clients: [], p_habitudes: true }).then((r: any) => r, () => ({ error: true }));
      const souvenirs = memo.error ? [] : choisirSouvenirs((memo.data || []).filter((x: any) => !x.client_id));
      const prompt = promptRapprochement({ mouvements: aEnvoyer, candidats, connues: connues.data || [], comptesPartenaires, categories: cats.data || [], reponses: reps.data || [], souvenirs, devise: compte.devise, periode, refusees: dejaRefusees });
      const { lu } = await appelerClaude("banque", parametresAppel(prompt));
      statutIa = lu.ok ? "ok" : lu.statut;
      if (lu.ok) ia = validerRapprochement(lu.valeur, { mouvements: aEnvoyer, candidats, categories: cats.data || [], utilise, refusees: interdits });
    }
    // Écriture : un lot par proposition, puis le statut « propose » sur les mouvements concernés.
    const lignes: any[] = [];
    for (const p of [...propositions, ...ia.propositions]) {
      const lot = crypto.randomUUID();
      for (const part of p.parts) lignes.push({ organisation_id: compte.organisation_id, entite_id: compte.entite_id, mouvement_id: p.mouvement_id, lot, cible: part.type, cible_id: part.cible_id || null, cible_entite_id: part.cible_entite_id || null, montant: part.montant, categorie: part.categorie || "", libelle: (part.libelle || "").slice(0, 200), apprendre: p.apprendre || {}, origine: p.origine, confiance: p.confiance, raison: (p.raison || "").slice(0, 500) });
    }
    if (lignes.length) {
      const ins = await admin.from("banque_rapprochements").insert(lignes.map((l) => ({ ...l, organisation_id: compte.organisation_id })));
      if (ins.error) return { erreur: "base", statut: 500 };
      await admin.from("banque_mouvements").update({ statut: "propose" }).eq("organisation_id", compte.organisation_id).in("id", [...new Set(lignes.map((l) => l.mouvement_id))]).eq("statut", "a_expliquer");
    }
    // Une nouvelle réponse de l'IA remplace ses questions ouvertes, même quand elle n'en pose plus (un compte appris entre-temps ne
    // reste pas « inconnu » dans une ancienne question, défaut du 01.12.2026). Seules celles dont toutes les lignes lui ont été envoyées.
    if (statutIa === "ok") {
      const envoyes = new Set(restants.slice(0, MAX_MOUVEMENTS_IA).map((m: any) => m.id));
      // Les questions sur une ligne masquée à cette personne (salaires, migration 213) restent ouvertes pour qui les voit.
      const [masques, ouvertes] = await Promise.all([
        sb.rpc("banque_masques_liste"),
        admin.from("banque_questions").select("id, mouvements").eq("organisation_id", compte.organisation_id).eq("import_id", importId).eq("statut", "ouverte"),
      ]);
      if (masques.error || ouvertes.error) return { erreur: "base", statut: 500 };
      const cachees = new Set((masques.data || []) as string[]);
      const aFermer = (ouvertes.data || []).filter((q: any) => !q.mouvements.some((m: string) => cachees.has(m)) && q.mouvements.every((m: string) => envoyes.has(m))).map((q: any) => q.id);
      if (aFermer.length) {
        const fermees = await admin.from("banque_questions").update({ statut: "close" }).eq("organisation_id", compte.organisation_id).in("id", aFermer);
        if (fermees.error) return { erreur: "base", statut: 500 };
      }
      const q = !ia.questions.length ? { error: null } : await admin.from("banque_questions").insert(ia.questions.map((q: any) => ({ organisation_id: compte.organisation_id, entite_id: compte.entite_id, import_id: importId, mouvements: q.mouvements, question: q.question, choix: q.choix })));
      if (q.error) return { erreur: "base", statut: 500 };
    }
    return { ok: true, propositions: lignes.length, regles: propositions.length, ia: ia.propositions.length, questions: ia.questions.length, ecartes: ia.ecartes.length, restants: restants.length, statut_ia: statutIa };
  }

  if (action === "rapprocher") {
    if (typeof demande.import_id !== "string" || !UUID.test(demande.import_id)) return json({ erreur: "import_invalide" }, 400);
    if (!anthropicCle) return json({ erreur: "non_configure" }, 503);
    const r = await proposer(demande.import_id, true);
    if (r.reponse) return r.reponse;
    if (r.erreur) return json({ erreur: r.erreur }, r.statut);
    await admin.from("banque_imports").update({ rapproche_le: new Date().toISOString() }).eq("id", demande.import_id).eq("organisation_id", compte.organisation_id);
    return json(r);
  }
  return json({ erreur: "action_inconnue" }, 400);
});
