// Fonction « agent » : l'assistant de l'onglet « Assistant », avec qui on discute et qui s'appuie sur des outils (catalogue, horaires, hôtels,
// temps de route, planning, clients, dossiers) pour planifier et proposer. L'outil l'appelle avec la session de la personne : toutes les
// lectures et écritures passent par les règles RLS, comme dans l'outil. Seul le journal (compte et coût) s'écrit avec la clé de service.
//
// Ce qui part chez Anthropic : les messages de la personne avec leurs pièces jointes (fichiers.js) et ce que les outils rendent (tarifs de vente, horaires, lieux, clients et
// dossiers de l'entreprise), et, sur demande, la comptabilité et la banque. Les nets, marges, commissions et noms de prestataires ne sont
// rendus qu'avec le droit correspondant (outils.js) et n'entrent jamais dans une réponse au client. Rien n'est écrit dans
// les dossiers : les propositions sont des cartes que la personne valide dans l'écran.
//
// Espace unifié Secret et Taxi (unifie.js, migration 63) : quand la conversation est rangée chez Secret ou Taxi et que la personne a aussi
// « partenaires.lire » et « dossiers.ecrire » dans l'autre, le catalogue, les clients et les dossiers se lisent dans les deux entreprises,
// toujours avec sa session (la RLS limite ce qu'elle voit). La conversation reste sous l'entreprise active. ZTP n'y entre jamais.
//
// Boîte WhatsApp (whatsapp-lecture.js, migration 67) : dans l'Assistant de Secret ou de Taxi, pour qui administre cette entreprise
// (whatsapp_admin, lu avec sa session), trois outils de lecture : chercher_conversations, lire_conversation, a_faire_whatsapp. Les
// conversations et les messages se lisent avec `sb` : la RLS de la migration 63 décide, jamais avec la clé de service. Seul un contact réglé
// « jamais » (Contact personnel) n'est ni cherché ni lu. Partenaire et apporteur se lisent comme un client (demande de
// Jérémy du 21.11.2026, migration 69 : plus d'exclusion par type ni par numéro de fiche partenaire). Ce qui part alors chez Anthropic : le
// nom de profil et le client relié (prénom, nom, référence), la référence du dossier relié, le texte des messages lus et des extraits
// trouvés (numéros, comptes et IBAN masqués sur le texte entier, avant toute coupe ; un prix écrit par le client, ou un net et une
// commission écrits par un partenaire, peuvent y figurer), le type et la légende des médias, le titre des promesses échues, le libellé et
// la date des trajets en bateau et le solde dû (prix de vente moins reçu). Jamais un numéro de téléphone, un fichier, ni un net, une
// commission ou une fiche partenaire lus dans les tables. Ces résultats ne repartent pas au message suivant (retirerLecturesWhatsApp).
//
// Apporteur d'affaires (apporteur.js, PR D, migration 68) : quand la conversation de l'Assistant est liée à une conversation WhatsApp dont le
// contact est de type « apporteur », l'agent reçoit une consigne (un dossier par client, au nom du client, jamais d'accord ni de commission)
// et une référence de fiche. Le type, la fiche reliée et la fiche « apporteur » de l'autre entreprise (même numéro) se lisent
// avec la session de la personne, jamais partenaires_prives. Ce qui part en plus chez Anthropic : cette consigne, la référence « A-… » et
// les noms d'entreprise (Secret, Taxi) où la fiche manque ; jamais le nom ni le numéro de la fiche.
//
// Vouchers (vouchers.js, 21.11.2026) : dans Secret ou Taxi, pour qui lit les réservations de l'entreprise active (jamais « vouchers.seul »),
// l'outil trouver_vouchers lit avec `sb` les réservations visées (référence, date, heure, lieu, libellé, statut), leurs dossiers et leurs
// clients. Ce qui part chez Anthropic : la référence, la date, l'heure, le service (sans nom de prestataire), le prénom et le nom du client,
// le dossier et ce qui manque au voucher. Jamais un prix, un net, une commission ni un prestataire. L'image du voucher se fait dans le
// navigateur ; l'envoi demande le clic de la personne.
//
// Banque (banque-lecture.js, 02.12.2026, décision de Jérémy : « Oui, lecture seule ») : pour qui a « banque.voir » (banque_peut, vérifié avec sa
// session) dans l'entreprise active, quatre outils de lecture des relevés : banque_mouvements, banque_mouvement, banque_fiches_possibles,
// banque_nets_sortis. Tout se lit avec `sb`, jamais avec la clé de service : les fonctions de l'écran (banque_mouvements_import,
// banque_rapprochements_import, banque_nets_sortis, migrations 213 et 217) rendent le montant sans le détail pour une ligne de salaire sans
// « salaires.voir ». AUCUNE écriture : ni insert, ni update, ni appel de banque_valider, banque_refuser, banque_classer, banque_ignorer,
// banque_rouvrir (un test lit ce bloc). Le droit de chaque entreprise est relu à chaque appel d'outil. Ce qui part chez Anthropic : la date,
// le montant, le sens, le statut, le nom de la contrepartie et la description du relevé (numéros de compte, de carte, d'IBAN et de chèque
// masqués), les parts, leur raison, et pour une fiche le dossier, le client, le partenaire, le service et ses montants de net ou de
// commission selon les droits. Ces résultats ne repartent pas au message suivant (retirerLecturesBanque).
//
// Comptabilité (compta-lecture.js, 03.12.2026) : cinq outils de lecture (ce qu'on nous doit et ce qu'on doit, le point d'un mois, ce qui
// manque pour le boucler, la fiduciaire, le détail d'un montant) sur TOUTES les entreprises de l'organisation où la personne a le droit,
// quelle que soit celle de la discussion, ZTP comprise (ENTREPRISES_UNIFIEES ne sert pas ici). Les droits de chaque entreprise sont relus à
// chaque appel, tout se lit avec `sb` (compta-source.js), rien n'est écrit, et les calculs sont ceux des écrans. Ce qui part chez Anthropic :
// les montants, dates, références de dossier, noms de clients et de partenaires que l'écran correspondant montre à cette personne, les
// libellés (numéros masqués), les motifs d'une correction et, du journal, les montants, dates et statuts seulement. Banque et comptabilité
// ne sont proposées que si la discussion peut être réservée (migration des discussions réservées) et jamais dans une discussion liée à
// WhatsApp (un message de client y est lu : il ne doit pas pouvoir demander des chiffres).
//
// Cartes d'argent (agent-argent.mjs, dans compta-lecture.js, 04.12.2026) : compta_noter et compta_repondre, seulement pour qui a les droits d'écriture et si
// la migration 263 est là. La fonction lit comme ci-dessus et garde une carte ; l'argent s'écrit au clic, depuis l'écran, par agent_argent avec la session
// de la personne. Le montant vient de la fiche ou des derniers messages que la personne a tapés, jamais du modèle ni d'un message de client.
//
// Réponse en flux NDJSON (une ligne JSON par événement) : { t: "conversation" | "etape" | "texte" | "planning" | "vouchers" | "carte" | "fin" | "erreur" }.
import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { estEditriceLue, lireOrganisationEditrice } from "./editrice.js";
import { lireReprise, attendReponse, lireEnvoi, dejaRecu, resultatFin, ligneLangue, donneesFin } from "./reprise.js";
import { SANS_AMELIORATION, AMELIORATION_PAR_SIGNALER } from "./editrice.js";
import { LIMITE_JOUR_DEFAUT, LONGUEUR_MAX, MODELE_DEFAUT, blocApprentissages, consignes, contexteDuJour, controlerAcces, completerOrphelins, sansReflexionPassee, debutValide, historique, ligneJournal, signe, titreDepuis, coutEchange } from "./prompt.js";
import { lireApprentissages } from "./apprentissages.js";
import { blocMemoireEntreprise, ecranMontreSouvenir, memoireAllumee, souvenirsPourClient } from "./memoire.js";
import { lireMemoire, retenirAvec, souvenirsAvec } from "./memoire-lecture.js";
import { ajouterNoms, choisirLigne, clesHotelPossibles, memoDepuis, motifNom, motifTelephone, netsPourControle, peutTrouverVouchers, prefixeRef, refDe, retenirLectures, sansAccents, dossierPourControle, clientConfirme, clientPourPrixDeNani, clientProbable, prixClientValides, MESSAGES_PRIX_CLIENT, tempsSimule, lieuxMapsPourCtx, telephoneDeConversation } from "./outils.js";
import { tourner } from "./boucle.js";
import { simulateurDe } from "./simulation.js";
import { MODELE_RELECTURE_DEFAUT } from "./relecture.js";
import { creerLireTable, lireProcedures } from "./lecture-source.js";
import { ENTREPRISES_UNIFIEES, modeUnifie, permissionsOutils, unifieAllume } from "./unifie.js";
import { contenuSansLecturesBanque, retirerLecturesBanque } from "./banque-lecture.js";
import { OUTILS_COMPTA, aUnAccesCompta, executerCompta, outilsEcriture, paiementsCandidats, questionsLiees } from "./compta-lecture.js";
import { questionOuverte, raccourciDe } from "./raccourcis.js";
import { carteRappels, jourSuivant } from "./groupes.js";
import { creerSourceCompta } from "./compta-source.js";
import { creerSourceBanque } from "./banque-source.js";
import { CONTACTS_INTERNES, CONTACTS_NOMMES, MARQUE_PROMESSE, borneJour, dateBangkok as jourBangkok, retirerConversationsJointes, retirerLecturesWhatsApp, whatsappPermis } from "./whatsapp-lecture.js";
import { NOMINATIM_BASE, ORGANISATIONS_OSRM, ORS_BASE, ORS_GEOCODE, ORS_ITINERAIRE, OSRM_BASE, USER_AGENT, cheminOsrm, cleItineraire, cleZone, corpsItineraire, delaiAvant, lireGeocode, lireItineraire, lireNominatim, lireOsrm, parametresGeocode, parametresNominatim, situerLieu, VALIDITE_JOURS, VALIDITE_GOOGLE_JOURS, GOOGLE_PLACES, GOOGLE_ROUTES, CHAMPS_PLACES, CHAMPS_ROUTES, corpsPlaces, corpsRoutes, lirePlaces, lireRoutes } from "./temps.js";
import { lireEstimation, parametresEstimation } from "./estimation.js";
import { estCreditEpuise, estSurcharge, etatBudget } from "../assistant/budget.js";
import { alerteAPropos, depasseLimiteDuJour, libererQuota, limiteRetenue, lireQuota, refusQuota, reserverQuota } from "../_socle/quota.js";
import { desaccordClair } from "./incidents.js";
import { blocApporteur, contactApporteur, infoApporteur, nomsABloquer } from "./apporteur.js";
import { dernierPrixAccepte, discussionPleine, resumeReport } from "./discussion-pleine.js";
import { MESSAGES_MAX as MESSAGES_MAX_WA, MODES_DEMANDE as MODES_WA, QUESTION_MAX as QUESTION_MAX_WA, cartesRefuseesAutreEntreprise, conversationDansEntreprise, mediasAJoindre, texteDepuisWhatsApp, titreWhatsApp } from "./whatsapp.js";
import { decisionItineraire, ligneItineraire } from "./itineraire.js";
import { blocFichier, fichiersRetenus, historiquePourClaude, contenuPourClaude, titreFichiers, verifierPieces } from "./fichiers.js";
import { fonctionAbsente, ligneAuteur, lirePrise, prenomProfil, proprietaireSuite } from "./equipe.js";
import { dateOrganisation, debutJourOrganisation, jourSemaine, lieuCourt, reglagesAssistant } from "../assistant/calc.js";
import { lireContexteEntite } from "../_socle/contexte.js";
import { verifierOptions } from "../_socle/options.js";
import { lieuxDuCatalogue, lireSituer, nomPourRecherche, parametresSituer, promptSituer, validerSituer } from "../assistant/itineraire.js";
import { avecAutomatique } from "../whatsapp/automatique.js";
import { paysOrganisation } from "../whatsapp/pays.ts";
import { marcheDe } from "../whatsapp/type-contact.js";
import { accordApporteurDefaut, prenomWhatsApp, prenomsDe } from "./reglages-agent.js";

const ORIGINES = (Deno.env.get("ASSISTANT_ORIGINES") || "https://gestion.zwaldtravelplanner.com").split(",").map((x) => x.trim());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Une référence de dossier pour un filtre ilike de PostgREST, qui prend « * » pour « % » (revue de la PR 295) : une référence avec un joker
// (« * », « % », « _ ») ou une barre oblique inverse n'est pas cherchée, la comparaison reste exacte (casse ignorée). 2 à 30 caractères.
const refSansJoker = (v: unknown) => {
  const t = String(v || "").trim();
  return t.length >= 2 && t.length <= 30 && !/[*%_\\,()]/.test(t) ? t : "";
};
const CONSERVATION_JOURS = Number(Deno.env.get("AGENT_CONSERVATION_JOURS")) || 90;

function entetes(req: Request, type = "application/json") {
  const origine = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINES.includes(origine) ? origine : ORIGINES[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
    "Content-Type": type,
  };
}

// Le seuil d'alerte ou le plafond du mois passé, ou le crédit d'Anthropic épuisé : la fonction « rappels » prévient les administratrices
// (notification, une fois par alerte). Appelée avec la clé de service ; une panne ne gêne pas l'échange.
// Lancée en tâche de fond : la réponse n'attend pas, et le runtime garde la fonction en vie jusqu'à la fin de l'appel (EdgeRuntime.waitUntil).
function alerterEnFond(corps: Record<string, unknown>) {
  return enFond(alerterBudget(corps));
}
// Une tâche que le runtime garde en vie jusqu'à sa fin, même si le navigateur est parti (EdgeRuntime.waitUntil). Utilisée aussi pour
// l'échange avec Claude (29.11.2026) : l'iPhone qui passe dans une autre app, l'onglet fermé ou le réseau coupé coupent le flux vers
// l'écran, jamais la réponse ; elle va au bout, est gardée en base et se relit au retour.
function enFond<T>(tache: Promise<T>): Promise<T> {
  try {
    (globalThis as unknown as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil(tache);
  } catch {
    // Hors de Supabase (essais) : la promesse suit son cours.
  }
  return tache;
}
async function alerterBudget(corps: Record<string, unknown>) {
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/rappels`, { method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" }, body: JSON.stringify({ type: "budget", ...corps }), signal: AbortSignal.timeout(8000) });
  } catch (err) {
    console.error("agent : alerte du budget", err instanceof Error ? err.message.slice(0, 120) : "");
  }
}

// Les colonnes lues d'une conversation WhatsApp, de la plus récente migration à la plus ancienne (repli sur l'erreur 42703).
// Migration 110 (#319) : la source du type, les décisions du tri et les repères, pour reconnaître un partenaire probable (prixDeVentePermis).
const COLONNES_WA = [
  "id, telephone, nom, entite_id, client_id, dossier_id, reponses, type_contact, partenaire_id, nom_source, tri, avancee, type_source, type_avis, type_signaux",
  "id, telephone, nom, entite_id, client_id, dossier_id, reponses, type_contact, partenaire_id, nom_source, tri, avancee",
  "id, telephone, nom, entite_id, client_id, dossier_id, reponses, type_contact, partenaire_id, nom_source",
  "id, telephone, nom, entite_id, client_id, dossier_id, reponses, type_contact, partenaire_id",
  "id, telephone, nom, entite_id, client_id, dossier_id, reponses",
];

// Toute sortie rend la conversation prise pour la réponse (relecture de la PR 366, point 4) : une exception avant le début du flux passe par
// ce filet, qui rend le verrou et répond 500 ; une fois le flux lancé, l'échange le rend lui-même (finally).
Deno.serve(async (req) => {
  const sortie = { liberer: async () => {}, nettoyer: async () => {} };
  try {
    return await traiter(req, sortie);
  } catch (err) {
    // Une conversation créée pour cette demande et restée sans message ne reste pas orpheline dans la liste (relecture n° 2 de la PR 366).
    await sortie.nettoyer().catch(() => {});
    await sortie.liberer().catch(() => {});
    console.error("agent : erreur", err instanceof Error ? err.message.replace(/\s+/g, " ").slice(0, 300) : "inconnue");
    return new Response(JSON.stringify({ erreur: "base" }), { status: 500, headers: entetes(req) });
  }
});

async function traiter(req: Request, sortie: { liberer: () => Promise<void>; nettoyer: () => Promise<void> }): Promise<Response> {
  const debutRequete = Date.now();
  const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: entetes(req) });
  if (req.method === "OPTIONS") return new Response("ok", { headers: entetes(req) });
  if (req.method !== "POST") return json({ erreur: "methode" }, 405);
  const autorisation = req.headers.get("authorization") || "";
  if (!/^Bearer .+/.test(autorisation)) return json({ erreur: "non_connecte" }, 401);
  const demande = await req.json().catch(() => null);
  if (!demande || typeof demande !== "object") return json({ erreur: "demande_invalide" }, 400);
  const entiteId = demande.entite_id;
  if (typeof entiteId !== "string" || !UUID.test(entiteId)) return json({ erreur: "entreprise_invalide" }, 400);
  let message = typeof demande.texte === "string" ? demande.texte.trim() : "";
  // Les messages du client d'une conversation WhatsApp jointe, tels que la base les garde (sauts de ligne compris) : le message joint à l'agent est neutralisé sur une seule ligne, où le bloc
  // d'une page du carnet ne se reconnaît plus (page-carnet.js).
  let textesPage: string[] = [];
  // « Créer le dossier » ou « Mettre à jour le dossier » depuis l'écran WhatsApp (agent/whatsapp.js) : le message et les pièces jointes sont
  // construits ici, plus bas, depuis la conversation WhatsApp lue avec la session de la personne.
  const waMode = MODES_WA.includes(demande.whatsapp_mode) ? demande.whatsapp_mode : "creer";
  // Une demande dans une conversation de l'Assistant déjà liée (PR 297, point 4) : l'échange frais est joint, la liaison est contrôlée
  // plus bas (conversation de la personne, liée à cette conversation WhatsApp). Une seule discussion par conversation WhatsApp (règle de
  // Jérémy du 22.11.2026) : créer et mettre à jour le dossier passent aussi dans la conversation déjà liée.
  const waBrut = typeof demande.whatsapp_conversation_id === "string" && UUID.test(demande.whatsapp_conversation_id) ? demande.whatsapp_conversation_id : null;
  const waSuite = !!waBrut && !!demande.conversation_id;
  const waId = waBrut && (!demande.conversation_id || waSuite) ? waBrut : null;
  // « Demander à l'assistant » (PR B) : la question tapée par la personne est obligatoire ; la conversation est jointe comme pour un dossier.
  const waQuestion = waId && waMode === "question" ? message : "";
  if (waId && waMode === "question" && (!waQuestion || waQuestion.length > QUESTION_MAX_WA)) return json({ erreur: "message_invalide" }, 400);
  // Un message peut n'être que des pièces jointes (photos, captures, PDF). Contrôlées une seule fois : ici pour une nouvelle conversation
  // (rien n'est encore gardé), plus bas avec ce que garde déjà une conversation existante.
  const avecFichiers = Array.isArray(demande.fichiers) && demande.fichiers.length > 0;
  // « Relancer » une réponse interrompue (reprise.js) : sans texte ni fichier, dans une conversation existante ; le message déjà gardé repart.
  const lueReprise = lireReprise(demande);
  if (lueReprise.erreur) return json({ erreur: lueReprise.erreur }, 400);
  const reprise = !!lueReprise.reprise;
  const envoiId = lireEnvoi(demande);
  // « Chercher » et « Arrêter » (AS-06, AS-05) n'ont ni texte ni fichier : traités plus bas, avant tout le reste, sans message à contrôler.
  const demandeCourte = typeof demande.chercher === "string" || demande.arreter === true;
  if (((!message && !avecFichiers && !reprise) || message.length > LONGUEUR_MAX) && !waId && !demandeCourte) return json({ erreur: "message_invalide" }, 400);
  const conversationId = demande.conversation_id && UUID.test(demande.conversation_id) ? demande.conversation_id : null;
  let controle = conversationId || demandeCourte ? null : verifierPieces(demande.fichiers);
  if (controle && !controle.ok) return json({ erreur: controle.erreur }, 400);

  const URL_SB = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: autorisation } }, auth: { persistSession: false } });
  const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // Jour de l'organisation de l'entreprise (lot L4) : échanges du jour et « aujourd'hui » lu par l'agent. Lu en même temps que la session.
  const contexteJourLu = lireContexteEntite(admin, entiteId).then((c) => ({ c, erreur: null }), (err) => {
    console.error("agent : contexte de l'organisation", String((err as Error)?.message || err).slice(0, 200));
    return { c: null, erreur: String((err as Error)?.message || err) };
  });
  const { data: qui, error: errQui } = await sb.auth.getUser();
  if (errQui || !qui?.user) return json({ erreur: "non_connecte" }, 401);
  const userId = qui.user.id;
  // Option « assistant » (lot L8, migration 162), lue avec la session : avant toute lecture de contenu, tout plafond et tout appel à Claude.
  const optionAssistant = await verifierOptions(sb, { entiteId }, ["assistant"]);
  if (!optionAssistant.ok) return json(optionAssistant.corps, optionAssistant.statut);

  // Chercher dans les messages et les cartes (AS-06, migration 145) : lu avec la session (RLS), rien d'autre, aucun plafond, aucun appel à
  // Claude. Les textes visibles seulement (chercher_agent), jamais un résultat d'outil.
  if (typeof demande.chercher === "string") {
    const q = demande.chercher.trim().slice(0, 80);
    const r = q.length >= 2 ? await sb.rpc("chercher_agent", { p_entite: entiteId, p_q: q }) : { data: [], error: null };
    const lignes = r.error ? { t: "resultats", erreur: "indisponible", resultats: [] } : { t: "resultats", resultats: (r.data || []).slice(0, 60) };
    return new Response(`${JSON.stringify(lignes)}\n${JSON.stringify({ t: "fin", statut: "recherche" })}\n`, { headers: { ...entetes(req, "application/x-ndjson; charset=utf-8"), "Cache-Control": "no-store" } });
  }
  // « Arrêter » (AS-05, migration 144) : la personne pose un arrêt sur sa réponse en cours ; la réponse, qui tourne en tâche de fond, le lit
  // et s'arrête. Rien d'autre n'est lu ni écrit, aucun plafond ne s'applique.
  if (demande.arreter === true) {
    const conv = typeof demande.conversation_id === "string" && UUID.test(demande.conversation_id) ? demande.conversation_id : null;
    if (!conv) return json({ erreur: "demande_invalide" }, 400);
    const r = await sb.rpc("arreter_agent_reponse", { p_conversation: conv });
    const corps = r.error ? { ok: false, raison: "indisponible" } : r.data || { ok: false };
    return new Response(`${JSON.stringify({ t: "arret", ...corps })}\n${JSON.stringify({ t: "fin", statut: "arret_demande" })}\n`, { headers: { ...entetes(req, "application/x-ndjson; charset=utf-8"), "Cache-Control": "no-store" } });
  }

  const [regl, perms, echanges, quotaLu, ent, editriceLue, numeroLu] = await Promise.all([
    sb.from("reglages").select("valeur").eq("entite_id", entiteId).maybeSingle(),
    sb.rpc("permissions_dans", { e: entiteId }),
    contexteJourLu.then(({ c, erreur }) => (c ? admin.from("assistant_journal").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("usage", "agent").gte("cree_le", debutJourOrganisation(c)) : { count: null, error: { message: `contexte : ${erreur}` } })),
    // Le quota IA de l'organisation (lot L9, migration 231) : limite du jour par personne, plafond et dépense du mois.
    lireQuota(admin, optionAssistant.organisation),
    sb.from("entites").select("nom, organisation_id, slug").eq("id", entiteId).maybeSingle(),
    // L'organisation éditrice (editrice.js, AS-01) : une lecture, organisation_editrice() de la 156 (R372-12).
    lireOrganisationEditrice(admin),
    // Lot L10 : l'entreprise active est-elle servie par le numéro WhatsApp (whatsapp_compte_entites, avec la session) ? Lu une fois ici.
    sb.from("whatsapp_compte_entites").select("entite_id").eq("entite_id", entiteId).limit(1)
  ]);
  const duNumeroActif = !numeroLu.error && (numeroLu.data || []).length > 0;
  if (regl.error || perms.error || echanges.error || !quotaLu.ok) return json({ erreur: "base" }, 500);
  if (ent.error) console.error("agent : entreprise", ent.error.message);
  const reglages = regl.data ? regl.data.valeur : null;
  // Sans la migration 231 (retour arrière), le mois se contrôle à la réservation (repli de _socle/quota.js).
  const quota = quotaLu.q;
  const acces = controlerAcces({
    entiteId,
    permissions: perms.data || [],
    reglages,
    echangesDuJour: echanges.count || 0,
    limiteJour: limiteRetenue(quota, "agent_limite_jour", LIMITE_JOUR_DEFAUT),
  });
  if (!acces.ok) return json({ erreur: acces.erreur, ...(acces.manque ? { manque: acces.manque } : {}), ...(acces.limite ? { limite: acces.limite } : {}) }, acces.statut);
  // Le mois déjà épuisé (ou aucun quota réglé) : refus avant toute écriture ; l'alerte part (une fois par mois) si aucun échange ne l'a envoyée.
  if (quota && (!quota.regle || Number(quota.cout) >= Number(quota.plafond))) {
    if (quota.regle && alerteAPropos(optionAssistant.organisation)) alerterEnFond({});
    const refus = refusQuota({ ...quota, raison: quota.regle ? "quota_atteint" : "quota_non_regle" });
    return json(refus.corps, refus.statut);
  }
  const cle = Deno.env.get("ANTHROPIC_API_KEY");
  if (!cle) return json({ erreur: "non_configure" }, 503);
  // Espace unifié : l'autre entreprise (Secret ou Taxi) de la même organisation, ses droits et ses réglages, lus avec la session. Éteint
  // sans le secret AGENT_UNIFIE=1 ; une lecture refusée, des droits manquants ou l'agent éteint dans l'autre entreprise laissent
  // l'Assistant tel qu'avant, limité à l'entreprise active.
  // Pays de l'organisation (organisations.pays, migrations 157 et 158 ; relecture R377-02) : borne du géocodage et langue locale dite dans les
  // consignes. Vide ou illisible : neutre, jamais la Thaïlande par défaut.
  const paysOrg = await paysOrganisation(sb as any, ent.data?.organisation_id);
  // Les prénoms de l'équipe de l'organisation (responsable et prénom WhatsApp de chaque entreprise) : bloqués dans une réponse au client.
  // Remplace « Anaïs » et « Nani » écrits en dur (R377-05). Lus avec la session (RLS : les entreprises que la personne peut lire) ; lecture
  // en échec : les prénoms des réglages déjà lus.
  const prenomsOrg: string[] = await (async () => {
    if (!ent.data?.organisation_id) return [];
    const e = await sb.from("entites").select("id").eq("organisation_id", ent.data.organisation_id);
    if (e.error || !e.data || !e.data.length) return [];
    const rg = await sb.from("reglages").select("valeur").in("entite_id", e.data.map((x: { id: string }) => x.id));
    if (rg.error) console.error("agent : prénoms de l'équipe", rg.error.message);
    return rg.error ? [] : prenomsDe((rg.data || []).map((x: { valeur: unknown }) => x.valeur));
  })();
  let unifie: { entites: { id: string; slug: string; nom: string }[]; permissionsPar: Record<string, string[]> } | null = null;
  let reglagesAutre: Record<string, unknown> | null = null;
  const interrupteur = Deno.env.get("AGENT_UNIFIE") || "";
  if (unifieAllume(interrupteur) && ent.data && ENTREPRISES_UNIFIEES.includes(ent.data.slug) && ent.data.organisation_id) {
    const autres = await sb.from("entites").select("id, slug, nom, organisation_id").eq("organisation_id", ent.data.organisation_id).in("slug", ENTREPRISES_UNIFIEES).neq("id", entiteId);
    const autre = autres.error ? null : (autres.data || []).find((x) => x.slug !== ent.data!.slug) || null;
    if (autre) {
      const [pa, ra] = await Promise.all([sb.rpc("permissions_dans", { e: autre.id }), sb.from("reglages").select("valeur").eq("entite_id", autre.id).maybeSingle()]);
      const valeurAutre = !ra.error && ra.data ? ra.data.valeur : null;
      if (!pa.error) unifie = modeUnifie({ active: { id: entiteId, ...ent.data }, autre, permissions: perms.data || [], permissionsAutre: pa.data || [], reglagesAutre: valeurAutre, interrupteur });
      if (unifie) reglagesAutre = valeurAutre;
    }
  }
  const idsEntites = unifie ? unifie.entites.map((e) => e.id) : [entiteId];
  // Le filtre d'entreprise d'une lecture : les deux entreprises en mode unifié, sinon l'entreprise active comme avant.
  const dans = (q: any, colonne = "entite_id") => (unifie ? q.in(colonne, idsEntites) : q.eq(colonne, entiteId));
  let waDossier: string | null = null;
  let waConv: { nom: string | null; telephone: string } | null = null;
  // La conversation WhatsApp liée (celle de la demande, ou celle d'une conversation de l'Assistant déjà liée), pour l'apporteur (PR D).
  let waLiee: Record<string, any> | null = null;
  // La conversation WhatsApp jointe ou liée telle que la personne la lit, même sans droit d'écrire (revue de sécurité de la PR 299) : son
  // réglage (Contact personnel : l'échange joint plus tôt ne repart plus), son type et son nom (contrôle de la réponse au client).
  let waLue: Record<string, any> | null = null;
  // La conversation WhatsApp liée à la discussion est rangée dans une autre entreprise que celle de l'Assistant (outils.js, proposer).
  let conversationAutreEntreprise = false;
  // Les colonnes des migrations 70 (source du nom) et 68 (type du contact, fiche reliée) ; sans elles, la lecture d'avant (le contact n'est
  // pas typé, son nom est lu comme un nom de profil).
  // Puis le tri et les faits des étapes (migration 105) : sans eux, le contact n'est jamais un client probable. Chaque repli garde ce que la
  // migration d'avant a ajouté (relecture de la PR 318 : nom_source n'est jamais perdu avec la migration 105).
  const lireWa = async (id: string) => {
    let r: any = null;
    for (const cols of COLONNES_WA) {
      r = await sb.from("whatsapp_conversations").select(cols).eq("id", id).maybeSingle();
      if (!(r.error && r.error.code === "42703")) break;
    }
    return r;
  };
  // La personne n'administre pas l'entreprise de la conversation (whatsapp_peut_ecrire, migration 63) : la question passe en lecture seule,
  // sans liaison ni carte ; créer ou mettre à jour un dossier est refusé.
  let waEcrit = false;
  if (waId) {
    // Après les contrôles d'accès (agent allumé, droits, limites) : rien n'est lu ni téléchargé pour une demande refusée.
    // Lue avec la session : une conversation WhatsApp que la personne ne peut pas lire n'existe pas pour elle. Elle est rangée dans
    // l'entreprise de l'Assistant, ou encore à trier (lot 2 du 20.11.2026 : on crée le dossier sans ranger d'abord, la conversation se range
    // à la validation). Une conversation à trier n'entre que dans l'Assistant de Secret ou de Taxi, jamais dans celui d'une autre entreprise.
    const wc: any = await lireWa(waId);
    if (wc.error) return json({ erreur: "base" }, 500);
    if (!wc.data) return json({ erreur: "whatsapp_introuvable" }, 404);
    // Contact personnel (migration 60) : rien de lui ne part chez Anthropic, dans aucun mode. Refusé avant de lire un seul message.
    if (wc.data.reponses === "jamais") return json({ erreur: "contact_personnel" }, 403);
    if (waSuite) {
      const lie = await sb.from("agent_conversations").select("id, entite_id, whatsapp_conversation_id, statut").eq("id", demande.conversation_id).maybeSingle();
      if (lie.error) return json({ erreur: "base" }, 500);
      // Une discussion archivée ne se rouvre pas (relecture de la PR 318), comme à l'écran (conversationLiee).
      if (!lie.data || lie.data.entite_id !== entiteId || lie.data.whatsapp_conversation_id !== waId || lie.data.statut === "archivee") return json({ erreur: "conversation_introuvable" }, 404);
    }
    const peut = await sb.rpc("whatsapp_peut_ecrire", { p_conversation: waId });
    if (peut.error) console.error("agent : whatsapp_peut_ecrire", peut.error.message);
    waEcrit = !peut.error && peut.data === true;
    if (!waEcrit && waMode !== "question") return json({ erreur: "whatsapp_lecture_seule" }, 403);
    if (wc.data.entite_id !== entiteId) {
      const ent = wc.data.entite_id === null ? await sb.from("entites").select("slug").eq("id", entiteId).maybeSingle() : null;
      if (!ent || ent.error || !ent.data || !["secret", "taxi"].includes(ent.data.slug)) return json({ erreur: "whatsapp_introuvable" }, 404);
    }
    // Ligne « non transmis » (migration 100) : jamais envoyée à l'Assistant.
    // automatique (migration 132) : le message de nuit est marqué comme tel, jamais présenté comme une réponse de Nani.
    const wm = await avecAutomatique((cols) => sb.from("whatsapp_messages").select(cols).eq("conversation_id", waId).neq("type", "non_transmis").order("envoye_le", { ascending: false }).limit(MESSAGES_MAX_WA), "sens, texte, medias, envoye_le, modifie_le, supprime_le");
    if (wm.error) return json({ erreur: "base" }, 500);
    const messagesWa = wm.data || [];
    textesPage = messagesWa.filter((m: { sens?: string; texte?: string; supprime_le?: string | null }) => m.sens === "entrant" && !m.supprime_le && typeof m.texte === "string" && m.texte.trim()).sort((a: { envoye_le?: string }, b: { envoye_le?: string }) => String(a.envoye_le || "").localeCompare(String(b.envoye_le || ""))).map((m: { texte: string }) => m.texte);
    // Seulement les pièces cochées par la personne dans l'écran (rien par défaut) : une capture de virement ou de compte ne part jamais
    // d'office chez Anthropic. Téléchargées avec la session (politique du stockage « whatsapp ») ; chaque fichier est contrôlé seul.
    const fichiers: { nom: string; media_type: string; data: string }[] = [];
    let ecartes = 0;
    for (const f of mediasAJoindre(messagesWa, { choisis: demande.whatsapp_pieces })) {
      const { data: blob, error } = await sb.storage.from("whatsapp").download(f.chemin);
      if (error || !blob) {
        ecartes++;
        continue;
      }
      const octets = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < octets.length; i += 0x8000) bin += String.fromCharCode(...octets.subarray(i, i + 0x8000));
      const piece = { nom: f.nom, media_type: f.media_type, data: btoa(bin) };
      if (verifierPieces([...fichiers, piece]).ok) fichiers.push(piece);
      else ecartes++;
    }
    const dossierWa = (waMode === "maj" || waMode === "question") && wc.data.dossier_id ? (await sb.from("dossiers").select("id, ref").eq("id", wc.data.dossier_id).eq("entite_id", entiteId).maybeSingle()).data : null;
    if (waMode === "maj" && !dossierWa) return json({ erreur: "dossier_introuvable" }, 404);
    demande.fichiers = fichiers;
    // La fiche client reliée (26.11.2026), lue avec la session et dans l'entreprise de l'Assistant : son nom est dit à l'agent avec le numéro.
    // Filtrée côté serveur sur l'entreprise de l'Assistant, comme dossierWa (relecture de la PR 355).
    const clientWa = wc.data.client_id && UUID.test(wc.data.client_id) ? (await sb.from("clients").select("prenom, nom").eq("id", wc.data.client_id).eq("entite_id", entiteId).maybeSingle()).data : null;
    message = texteDepuisWhatsApp({ mode: waMode, conv: wc.data, messages: messagesWa, dossier: dossierWa, client: clientWa, joints: fichiers.length, ecartes, max: LONGUEUR_MAX, apporteur: waEcrit && contactApporteur(wc.data), question: waQuestion, lectureSeule: !waEcrit });
    // Dans une conversation existante, les pièces se contrôlent plus bas avec celles qu'elle garde déjà (nombre et taille).
    controle = conversationId ? null : verifierPieces(demande.fichiers);
    waDossier = dossierWa ? dossierWa.id : null;
    waConv = wc.data;
    waLue = wc.data;
    // En lecture seule, aucune carte : l'apporteur ne sert pas.
    if (waEcrit) waLiee = wc.data;
  }

  // La conversation : nouvelle, ou une des miennes, ou (migration 133) une de l'équipe pour l'administration de l'entreprise (RLS : une
  // conversation d'une autre personne n'est pas lisible pour les autres rôles). Elle reste à sa propriétaire (user_id) ; les messages portent
  // leur auteur réel (posé par la base), le journal et la limite du jour comptent la personne qui écrit.
  let conv: { id: string; titre: string; dossier_id: string | null; cree_le?: string; whatsapp_conversation_id?: string | null; user_id?: string } | null = null;
  if (conversationId) {
    // whatsapp_conversation_id : la migration 67 ; sans elle, la lecture d'avant.
    const COL_CONV_AGENT = "id, titre, dossier_id, entite_id, cree_le, user_id";
    let c: any = await sb.from("agent_conversations").select(`${COL_CONV_AGENT}, whatsapp_conversation_id`).eq("id", conversationId).maybeSingle();
    if (c.error && c.error.code === "42703") c = await sb.from("agent_conversations").select(COL_CONV_AGENT).eq("id", conversationId).maybeSingle();
    if (c.error) return json({ erreur: "base" }, 500);
    if (!c.data || c.data.entite_id !== entiteId) return json({ erreur: "conversation_introuvable" }, 404);
    conv = c.data;
    // Une conversation déjà liée (message suivant, sans échange joint) : son contact WhatsApp relu avec la session. Illisible : rien.
    // Revue de la PR 298 : jamais quand la demande porte déjà une conversation WhatsApp (lecture seule comprise), et seulement si la personne
    // écrit encore dans cette conversation (whatsapp_peut_ecrire) ; sinon ni consigne apporteur, ni exemption.
    const lieeId = c.data.whatsapp_conversation_id;
    if (!waLiee && !waId && typeof lieeId === "string" && UUID.test(lieeId)) {
      const [w, peutLiee] = await Promise.all([lireWa(lieeId), sb.rpc("whatsapp_peut_ecrire", { p_conversation: lieeId })]);
      if (w.error) console.error("agent : conversation WhatsApp liée", w.error.message);
      if (peutLiee.error) console.error("agent : whatsapp_peut_ecrire (conversation liée)", peutLiee.error.message);
      // Relue même hors de l'entreprise : un contact passé « jamais » retire l'échange joint de l'historique (revue 299, point 9).
      if (!w.error) waLue = w.data || null;
      // Relecture de la PR 355 : elle ne sert à écrire (numéro sur la carte, consigne apporteur) que dans l'entreprise de l'Assistant, ou à
      // trier chez Secret et Taxi, comme la conversation jointe.
      // Lot L10 : l'Assistant est-il celui d'une entreprise du numéro (lu une fois en tête, duNumeroActif) ?
      const dansEntreprise = !!w.data && conversationDansEntreprise(w.data, entiteId, duNumeroActif);
      if (!w.error && dansEntreprise && !peutLiee.error && peutLiee.data === true) waLiee = w.data;
      // Rangée ailleurs depuis : ni consigne apporteur ni numéro ici, et aucune carte de dossier (contre-relecture de la PR 355).
      // En espace unifié, un client rangé dans l'autre entreprise de la paire ne bloque rien (cartesRefuseesAutreEntreprise).
      if (!w.error && w.data && !dansEntreprise) conversationAutreEntreprise = cartesRefuseesAutreEntreprise(w.data, { entitesUnifiees: unifie ? unifie.entites.map((e) => e.id) : [] });
    }
  } else {
    // Un renvoi d'un message déjà gardé (migration 141) : la conversation existe déjà, aucune seconde conversation n'est créée.
    if (envoiId) {
      const connu = await sb.rpc("agent_envoi_connu", { p_envoi: envoiId });
      if (!connu.error && typeof connu.data === "string" && UUID.test(connu.data)) return json({ erreur: "deja_recu", conversation_id: connu.data }, 409);
    }
    const dossierId = waDossier || (typeof demande.dossier_id === "string" && UUID.test(demande.dossier_id) ? demande.dossier_id : null);
    const titre = waId ? titreWhatsApp(waConv) : titreDepuis(message || titreFichiers(controle?.fichiers || []));
    // En lecture seule, la conversation de l'Assistant n'est pas liée : rien ne pourrait s'écrire sur la conversation WhatsApp.
    // L'identifiant d'envoi posé sur la conversation (migration 141, R372-05) : un renvoi arrivé avant que le message soit gardé bute sur
    // l'index unique (23505) et suit la conversation déjà créée. Sans la colonne : comme avant.
    const ligneConv = { entite_id: entiteId, titre, dossier_id: dossierId, ...(waId && waEcrit ? { whatsapp_conversation_id: waId } : {}) };
    let c = await sb.from("agent_conversations").insert({ ...ligneConv, ...(envoiId ? { envoi_id: envoiId } : {}) }).select("id, titre, dossier_id, cree_le").single();
    if (c.error && envoiId && c.error.code === "23505") {
      const connu = await sb.rpc("agent_envoi_connu", { p_envoi: envoiId });
      return json({ erreur: "deja_recu", ...(!connu.error && typeof connu.data === "string" ? { conversation_id: connu.data } : {}) }, 409);
    }
    if (c.error && envoiId && (c.error.code === "42703" || c.error.code === "PGRST204")) c = await sb.from("agent_conversations").insert(ligneConv).select("id, titre, dossier_id, cree_le").single();
    if (c.error) return json({ erreur: c.error.code === "42P01" ? "migration_manquante" : "base" }, 500);
    conv = c.data;
    const neuve = c.data.id;
    sortie.nettoyer = async () => {
      const n = await sb.from("agent_messages").select("id", { count: "exact", head: true }).eq("conversation_id", neuve);
      if (!n.error && !n.count) await sb.from("agent_conversations").delete().eq("id", neuve);
    };
  }
  // Une seule réponse à la fois (migration 133) : la conversation est prise en base (verrou lu avec « for update ») avant toute écriture, et
  // rendue à la fin de l'échange ou à son refus. Une seconde demande, de la même personne ou d'une autre, reçoit « conversation_occupee » et
  // le nom de qui l'occupe ; rien n'est écrit. Une prise de plus de 3 minutes (fonction arrêtée) se reprend. Sans la migration : comme avant.
  let verrou: { id: string; jeton: string } | null = null;
  // Avec un identifiant d'envoi (migration 141) : la prise refuse aussi, sous le même « for update », un message déjà gardé (deja_recu).
  // Sans la migration 141 : la prise de la migration 133.
  let brute = envoiId ? await sb.rpc("prendre_agent_conversation_envoi", { p_conversation: conv!.id, p_envoi: envoiId }) : null;
  if (!brute || fonctionAbsente(brute.error)) brute = await sb.rpc("prendre_agent_conversation", { p_conversation: conv!.id });
  const deja = dejaRecu(brute, conv!.id);
  if (deja) return json(deja.corps, deja.status);
  const prise: { jeton?: string; libre?: boolean; refus?: { corps: Record<string, unknown>; status: number } } = lirePrise(brute);
  if (prise.refus) {
    // Une conversation neuve ne peut pas être occupée ; un refus la retire, comme les autres refus.
    if (!conversationId) await sb.from("agent_conversations").delete().eq("id", conv!.id);
    return json(prise.refus.corps, prise.refus.status);
  }
  if (prise.jeton) verrou = { id: conv!.id, jeton: prise.jeton };
  const liberer = async () => {
    if (!verrou) return;
    const v = verrou;
    verrou = null;
    const r = await sb.rpc("rendre_agent_conversation", { p_conversation: v.id, p_jeton: v.jeton });
    if (r.error) console.error("agent : rendre la conversation", r.error.message);
  };
  sortie.liberer = liberer;
  const repondre = async (corps: Record<string, unknown>, status: number) => {
    await liberer();
    return json(corps, status);
  };
  // Qui écrit (point 12) : une autre personne que la propriétaire. Les deux prénoms, lus avec la clé de service ; illisibles, rien n'est dit.
  let quiEcrit = "";
  // Les prénoms des personnes qui ont repris la conversation et de la propriétaire (relecture n° 3 de la PR 366) : seulement quand quelqu'un
  // d'autre que la propriétaire écrit maintenant ou a écrit dans cette conversation (agent_messages.auteur_id). Vide sinon : le contrôle du
  // changement d'auteur ne joue pas (outils.js, mentionReprise).
  let prenomsReprise: string[] = [];
  if (conv!.user_id) {
    const repreneurs = new Set<string>(conv!.user_id !== userId ? [userId] : []);
    if (conversationId) {
      const a = await sb.from("agent_messages").select("auteur_id").eq("conversation_id", conv!.id).not("auteur_id", "is", null).neq("auteur_id", conv!.user_id).limit(200);
      if (!a.error) for (const x of a.data || []) if (x.auteur_id) repreneurs.add(String(x.auteur_id));
    }
    if (repreneurs.size) {
      const pr = await admin.from("profils").select("user_id, nom, email").in("user_id", [...repreneurs, conv!.user_id]);
      if (pr.error) console.error("agent : profils", pr.error.message);
      const par = new Map<string, Record<string, unknown>>((pr.error ? [] : pr.data || []).map((x: Record<string, unknown>) => [String(x.user_id), x] as [string, Record<string, unknown>]));
      prenomsReprise = [...[...repreneurs].map((u) => prenomProfil(par.get(u))), prenomProfil(par.get(conv!.user_id))].filter(Boolean);
      if (conv!.user_id !== userId) quiEcrit = ligneAuteur({ auteur: prenomProfil(par.get(userId)), proprietaire: prenomProfil(par.get(conv!.user_id)) });
    }
  }
  // Une discussion liée qui se remplit (relecture de la PR 318, discussion-pleine.js) : 20 pièces ou 30 Mo, ou un historique qui perdrait son
  // début. Elle est archivée et une nouvelle, liée à la même conversation WhatsApp, la remplace, ouverte par un court résumé (client,
  // dossiers, dernier prix de vente accepté). Dès que la personne lit encore cette conversation WhatsApp (waLue), même sans le droit d'y
  // écrire (relecture finale de la PR 318) : une lecture seule obtient aussi une discussion neuve, jamais « conversation_pleine ». La nouvelle
  // garde le lien de l'ancienne (la base l'accepte pour qui lit la conversation, agent_whatsapp_lisible, migration 67) ; sans droit
  // d'écrire, elle reste sans carte, comme l'ancienne.
  let remplace: string | null = null;
  if (conversationId && conv && conv.whatsapp_conversation_id && waLue && waLue.id === conv.whatsapp_conversation_id) {
    const [nb, fx] = await Promise.all([
      sb.from("agent_messages").select("id", { count: "exact", head: true }).eq("conversation_id", conv.id),
      sb.from("agent_fichiers").select("taille").eq("conversation_id", conv.id).limit(100),
    ]);
    const gardes = fx.error ? [] : fx.data || [];
    const plein = nb.error ? "" : discussionPleine({ messages: nb.count || 0, fichiers: { nombre: gardes.length, taille: gardes.reduce((s: number, f: any) => s + (Number(f.taille) || 0), 0) }, nouveaux: Array.isArray(demande.fichiers) ? demande.fichiers : [] });
    if (plein) {
      const idsDossiers = [...new Set([waLue.dossier_id, conv.dossier_id].filter((x) => typeof x === "string" && UUID.test(x)))];
      const [cl, ds, ct] = await Promise.all([
        waLue.client_id ? sb.from("clients").select("prenom, nom").eq("id", waLue.client_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
        idsDossiers.length ? sb.from("dossiers").select("ref").in("id", idsDossiers) : Promise.resolve({ data: [], error: null }),
        sb.from("agent_cartes").select("genre, statut, donnees, cree_le, decide_le").eq("conversation_id", conv.id).eq("statut", "validee").order("cree_le", { ascending: false }).limit(20),
      ]);
      const ancien = conv;
      // Migration 133 : archivée et remplacée dans une seule transaction, le verrou passe sur la nouvelle (même propriétaire).
      const rp: any = verrou ? await sb.rpc("remplacer_agent_conversation", { p_ancienne: ancien.id, p_jeton: verrou.jeton }) : null;
      if (rp && !rp.error) {
        if (!rp.data || rp.data.ok !== true) return repondre({ erreur: "base" }, 500);
        verrou = { id: rp.data.id, jeton: rp.data.jeton };
        remplace = ancien.id;
        // Une exception avant le flux (relecture n° 3) : le remplacement s'annule. La nouvelle, restée vide, est supprimée (son lien WhatsApp
        // avec) et l'ancienne redevient la discussion ouverte de la conversation WhatsApp.
        const nouvelle = rp.data.id;
        sortie.nettoyer = async () => {
          const n = await sb.from("agent_messages").select("id", { count: "exact", head: true }).eq("conversation_id", nouvelle);
          if (n.error || n.count) return;
          await sb.from("agent_conversations").delete().eq("id", nouvelle);
          await sb.from("agent_conversations").update({ statut: "ouverte" }).eq("id", ancien.id);
        };
        conv = { id: rp.data.id, titre: rp.data.titre, dossier_id: rp.data.dossier_id, cree_le: rp.data.cree_le, user_id: rp.data.user_id, whatsapp_conversation_id: ancien.whatsapp_conversation_id };
      } else {
        if (rp && rp.error && !fonctionAbsente(rp.error)) return repondre({ erreur: "base" }, 500);
        // Sans la migration 133 : comme avant, en deux écritures.
        const arch = await sb.from("agent_conversations").update({ statut: "archivee" }).eq("id", ancien.id);
        if (arch.error) return repondre({ erreur: "base" }, 500);
        // La suite garde la propriétaire de l'ancienne quand l'administration écrit pour elle (migration 133).
        const neuve = await sb.from("agent_conversations").insert({ entite_id: entiteId, titre: ancien.titre, dossier_id: ancien.dossier_id, whatsapp_conversation_id: ancien.whatsapp_conversation_id, ...proprietaireSuite(ancien, userId) }).select("id, titre, dossier_id, cree_le, user_id").single();
        if (neuve.error) {
          await sb.from("agent_conversations").update({ statut: "ouverte" }).eq("id", ancien.id);
          return repondre({ erreur: "base" }, 500);
        }
        remplace = ancien.id;
        conv = { ...neuve.data, whatsapp_conversation_id: ancien.whatsapp_conversation_id };
      }
      const resume = resumeReport({ client: cl.error ? null : cl.data, dossiers: ds.error ? [] : ds.data || [], prix: ct.error ? null : dernierPrixAccepte(ct.data || []), raison: plein });
      message = message ? `${resume}\n\n${message}` : resume;
    }
  }
  // Apporteur d'affaires (apporteur.js) : la fiche reliée et, en espace unifié, la fiche « apporteur » de l'autre entreprise, lues avec la
  // session (RLS : celles que la personne voit). Une lecture refusée laisse l'apporteur sans fiche : les dossiers se créent sans apporteur.
  let apporteur: Record<string, any> | null = null;
  if (contactApporteur(waLiee)) {
    const entitesApp = unifie ? unifie.entites : [{ id: entiteId, slug: ent.data?.slug || "", nom: ent.data?.nom || "" }];
    const COL_FICHE = "id, nom, categorie, entite_id, actif, contact";
    const [rel, cand] = await Promise.all([
      waLiee!.partenaire_id ? sb.from("partenaires").select(COL_FICHE).eq("id", waLiee!.partenaire_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      sb.from("partenaires").select(COL_FICHE).eq("categorie", "apporteur").in("entite_id", entitesApp.map((e) => e.id)).limit(200),
    ]);
    if (rel.error) console.error("agent : fiche de l'apporteur", rel.error.message);
    if (cand.error) console.error("agent : fiches apporteur", cand.error.message);
    apporteur = infoApporteur({ conv: waLiee, reliee: rel.error ? null : rel.data, candidats: cand.error ? [] : cand.data || [], entites: entitesApp });
  }
  const anciens = await sb.from("agent_messages").select("role, contenu").eq("conversation_id", conv!.id).order("id", { ascending: false }).limit(400);
  if (anciens.error) return repondre({ erreur: "base" }, 500);
  // Les pièces jointes de la conversation (migration 55) : leurs métadonnées, puis les données de celles qui partent à cet appel. Sans la
  // table (migration pas encore passée), une conversation sans fichier marche comme avant ; un envoi de fichier est refusé.
  // Un refus après la création d'une nouvelle conversation la retire : pas de conversation vide dans la liste.
  const abandonner = async (corps: Record<string, unknown>, status: number) => {
    if (!conversationId || remplace) await sb.from("agent_conversations").delete().eq("id", conv!.id);
    // La discussion pleine remplacée redevient celle de la conversation WhatsApp : rien n'a été fait dans la nouvelle.
    if (remplace) await sb.from("agent_conversations").update({ statut: "ouverte" }).eq("id", remplace);
    return repondre(corps, status);
  };
  // « Réessayer » (AS-05, migration 144) : sous la prise de cette réponse (jeton), la dernière réponse est retirée et ses cartes proposées
  // écartées, puis la réponse se refait comme une reprise. Tout refus d'avant (plafond, accès, conversation prise ailleurs) n'a rien retiré
  // (relecture de la PR 372, R372-03). Jamais dans une discussion pleine remplacée.
  if (reprise && demande.reessayer === true) {
    if (remplace || !verrou) return abandonner({ erreur: "rien_a_reessayer" }, 409);
    const r = await sb.rpc("reessayer_agent_reponse", { p_conversation: conv!.id, p_jeton: verrou.jeton });
    if (r.error) return repondre({ erreur: fonctionAbsente(r.error) ? "migration_manquante" : "base" }, fonctionAbsente(r.error) ? 503 : 500);
    if (!r.data || r.data.ok !== true) return repondre({ erreur: (r.data && r.data.raison) || "base" }, 409);
    // L'historique relu après le retrait (la lecture d'avant contenait encore l'ancienne réponse).
    const relu = await sb.from("agent_messages").select("role, contenu").eq("conversation_id", conv!.id).order("id", { ascending: false }).limit(400);
    if (relu.error) return repondre({ erreur: "base" }, 500);
    anciens.data = relu.data;
  }
  // Une reprise ne vaut que si le dernier message gardé attend encore sa réponse : relancer deux fois ne refait pas deux réponses. Jamais
  // dans une discussion pleine remplacée à l'instant (sa nouvelle discussion n'a rien à reprendre) : abandonner rouvre l'ancienne.
  if (reprise && (remplace || !attendReponse((anciens.data || [])[0]))) return abandonner({ erreur: "rien_a_reprendre" }, 409);
  const meta = await sb.from("agent_fichiers").select("id, nom, media_type, taille, cree_le").eq("conversation_id", conv!.id).order("cree_le", { ascending: true }).limit(100);
  if (meta.error && (avecFichiers || meta.error.code !== "42P01")) return abandonner({ erreur: meta.error.code === "42P01" ? "migration_manquante" : "base" }, 500);
  const fichiersConv: { id: string; nom: string; media_type: string; taille: number; cree_le?: string }[] = meta.data || [];
  if (!controle) controle = verifierPieces(demande.fichiers, { nombre: fichiersConv.length, taille: fichiersConv.reduce((s, f) => s + (Number(f.taille) || 0), 0) });
  if (!controle.ok) return abandonner({ erreur: controle.erreur }, 400);
  const recus = (controle.fichiers || []) as { nom: string; media_type: string; data: string; taille: number }[];
  let blocsNouveaux: Record<string, unknown>[] = [];
  let nouveaux: { id: string; conversation_id: string; nom: string; media_type: string; taille: number; data: string }[] = [];
  if (recus.length) {
    // Identifiants posés ici : chaque fichier reçu garde le sien sans dépendre de l'ordre des lignes rendues par la base.
    nouveaux = recus.map((f) => ({ id: crypto.randomUUID(), conversation_id: conv!.id, nom: f.nom, media_type: f.media_type, taille: f.taille, data: f.data }));
    const ins = await sb.from("agent_fichiers").insert(nouveaux).select("id, cree_le");
    // La base tient aussi les limites de la conversation (migration 55) : son refus se dit comme celui de la fonction.
    if (ins.error && /conversation_pleine/.test(ins.error.message)) return abandonner({ erreur: "conversation_pleine" }, 400);
    if (ins.error || !ins.data || ins.data.length !== nouveaux.length) return abandonner({ erreur: "base" }, 500);
    fichiersConv.push(...nouveaux.map(({ data: _d, ...m }) => m));
    blocsNouveaux = nouveaux.map(blocFichier);
  }
  const retenus = fichiersRetenus(fichiersConv);
  const donnees = new Map<string, { media_type: string; data: string }>();
  for (const f of nouveaux) if (retenus.has(f.id)) donnees.set(f.id, { media_type: f.media_type, data: f.data });
  const aLire = [...retenus].filter((id) => !donnees.has(id));
  if (aLire.length) {
    const d = await sb.from("agent_fichiers").select("id, media_type, data").in("id", aLire);
    if (d.error) return repondre({ erreur: "base" }, 500);
    for (const f of d.data || []) donnees.set(f.id, { media_type: f.media_type, data: f.data });
  }
  // Conservation : mes conversations sans message depuis 90 jours partent (sans attendre, une erreur ne bloque rien).
  sb.rpc("purger_agent_conversations", { jours: CONSERVATION_JOURS }).then(() => {}, () => {});
  sb.rpc("purger_google_agent").then(() => {}, () => {});
  sb.rpc("purger_agent_fichiers", { jours: 30 }).then(() => {}, () => {});

  // ---- Données lues à la demande des outils, une fois par échange, avec la session de la personne -----------------------------------
  const cache = new Map<string, Promise<unknown[]>>();
  const paginer = async (table: string, colonnes: string, filtre: (q: any) => any) => {
    const lignes: unknown[] = [];
    for (let de = 0; de < 20000; de += 1000) {
      const { data, error } = await filtre(sb.from(table).select(colonnes)).range(de, de + 999);
      if (error) return error.code === "42P01" ? [] : Promise.reject(new Error(`${table} : ${error.message}`));
      lignes.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return lignes;
  };
  const droitsNets = (perms.data || []).includes("partenaires.lire") && (perms.data || []).includes("partenaires.nets");
  // Le droit nets dans l'entreprise d'un dossier : en mode unifié, les droits de la personne dans CETTE entreprise.
  const netsDans = (id: string) => {
    if (!unifie) return droitsNets;
    const p = unifie.permissionsPar[id] || [];
    return p.includes("partenaires.lire") && p.includes("partenaires.nets");
  };
  const NETS_RES_AVANT_57 = "reservation_id, net_prevu, net_paye, paye_le, commission_prevue, commission_recue, commission_recue_le";
  const PRESTATIONS_AVANT_130 = "id, famille, groupe, libelle, libelle_en, prix_vente, unite, sur_place, actif, partenaire_id, entite_id";
  const COLONNES: Record<string, string> = {
    // entite_id : l'entreprise de chaque ligne, pour l'espace unifié (outils.js : entreprise du service, droits de la ligne). Les outils
    // ne le renvoient jamais tel quel.
    // option_de (migration 130) : les services qu'une option complète. Sans la migration, repli sur les colonnes d'avant (PRESTATIONS_AVANT_130).
    // capacite, formule, parc : trois clés de details seulement (le reste, long, ne part pas) ; elles distinguent deux lignes de même libellé.
    prestations: "id, famille, groupe, libelle, libelle_en, prix_vente, unite, sur_place, actif, partenaire_id, entite_id, option_de, capacite:details->>capacite, formule:details->>formule, parc:details->>parc",
    trajets: "id, de, vers, mode, depart, arrivee, duree, prix_adulte, prix_enfant, bebe, periode, fenetres, actif, partenaire_id, entite_id",
    // regles : le mode de règlement du partenaire (« sur place » ou chez nous), lu par les outils, jamais renvoyé tel quel.
    // taxi_defaut : le chauffeur d'une course de Taxi, comme l'écran (la simulation des cartes).
    partenaires: "id, nom, actif, regles, entite_id, categorie, taxi_defaut",
    // Les nets et la règle de commission : vides pour qui n'a pas le droit « partenaires.nets » (RLS), et les outils ne les lisent qu'avec ce
    // droit (outils.js, voitNets). Avec lui, ils partent chez Claude (décision de Jérémy du 20.11.2026), jamais vers un client.
    prestations_nets: "prestation_id, net, net_enfant",
    trajets_nets: "trajet_id, net_adulte, net_enfant",
    partenaires_prives: "partenaire_id, commission_regle, commissions",
    hotels_lieux: "cle, nom, lieu, zone, localite, source_url, certitude, verifie, entite_id",
    temps_trajets: "de, vers, mode, duree_min, ferry, marge_min, source, source_date, a_verifier",
    liaisons_ferry: "nom, cote_ile, port_ile, port_continent, port_ile_coord, port_continent_coord, duree_min, a_verifier",
    dossiers: "id, ref, client_id, date_depart, date_retour, annule, entite_id, notes",
    // `vol` : seulement le numéro de vol de la réservation (details->>vol), pas le reste de `details`.
    reservations: "id, dossier_id, prestation_id, trajet_id, libelle, date_service, heure_pickup, lieu_pickup, personnes, statut, montant_vente, partenaire_id, paye_sur_place, entite_id, vol:details->>vol, prix_origine:details->>prix_origine, drop_off:details->>drop_off, type_trajet:details->>type_trajet, sieges:details->>sieges, sieges_bebe:details->>sieges_bebe, sans_siege:details->>sans_siege, bagages:details->>bagages, remarques_voucher:details->>remarques, modele_voucher:details->>modele_voucher",
    // Le net et la commission d'un service (migrations 11, 18 et 57). Sans la migration 57, repli sur les colonnes d'avant (NETS_RES_AVANT_57).
    reservations_nets: "reservation_id, net_prevu, net_paye, paye_le, commission_prevue, commission_recue, commission_recue_le, commission_recue_moyen, commission_partielle_le, commission_ecart_motif, commission_ecart_note",
  };
  const charger = (nom: string): Promise<unknown[]> => {
    // En mode unifié, les deux entreprises (catalogue, partenaires, nets, hôtels, temps de trajet, ferries) : la RLS ne rend que ce que la
    // personne peut lire, les nets seulement avec le droit.
    if (!cache.has(nom)) {
      const lu = paginer(nom, COLONNES[nom], (q) => dans(q));
      // Migration 130 pas encore appliquée : le catalogue se relit sans option_de (aucune option, comme avant).
      cache.set(nom, nom === "prestations" ? lu.catch((err) => (/option_de/.test(String(err && err.message)) ? paginer(nom, PRESTATIONS_AVANT_130, (q) => dans(q)) : Promise.reject(err))) : lu);
    }
    return cache.get(nom)!;
  };
  const lire = async (requete: any, table: string) => {
    const { data, error } = await requete;
    if (error) throw new Error(`${table} : ${error.message}`);
    return (data || []) as Record<string, any>[];
  };

  // Clients, dossiers, réservations, hôtels : cherchés dans la base (quelques lignes), jamais chargés entiers (20.11.2026, pensé pour des
  // milliers de dossiers). Les outils refont le tri fin (accents, mots, téléphone) sur ces candidats.
  const COL_CLIENT = "id, prenom, nom, telephone, entite_id, adresse";
  // Les fiches d'une autre entreprise (ZTP en mode unifié, toute autre sinon) : gardées seulement si elles ont un dossier ici.
  const horsEntites = (q: any) => (unifie ? q.not("entite_id", "in", `(${idsEntites.join(",")})`) : q.neq("entite_id", entiteId));
  // Une ligne par sa référence courte (« D-1a2b3c4d ») : les huit premiers caractères de l'identifiant, lus comme un intervalle d'uuid.
  const parRef = async (table: string, ref: string) => {
    const p = prefixeRef(ref);
    if (!p) return [];
    return lire(dans(sb.from(table).select(COLONNES[table])).gte("id", `${p}-0000-0000-0000-000000000000`).lte("id", `${p}-ffff-ffff-ffff-ffffffffffff`).limit(5), table);
  };
  // Une fiche par sa référence, y compris celle d'une entreprise qui partage ses clients (corrections.js) : les droits de la base décident.
  const clientParRef = async (ref: string) => {
    const p = prefixeRef(ref);
    if (!p) return [];
    const entre = (q: any) => q.gte("id", `${p}-0000-0000-0000-000000000000`).lte("id", `${p}-ffff-ffff-ffff-ffffffffffff`).limit(5);
    const ici = await lire(entre(sb.from("clients").select(COL_CLIENT).in("entite_id", idsEntites)), "clients");
    return ici.length ? ici : lire(entre(sb.from("clients").select(COL_CLIENT).not("entite_id", "in", `(${idsEntites.join(",")})`)), "clients");
  };
  const chercherClients = async (recherche: string) => {
    const mots = sansAccents(recherche).trim().split(/\s+/).filter((m) => m.length >= 2).slice(0, 5);
    const chiffres = String(recherche || "").replace(/\D/g, "");
    if (!mots.length && chiffres.length < 6) return [[], []];
    const parNom = (q: any) => mots.reduce((r, m) => r.or(`prenom.ilike.${motifNom(m)},nom.ilike.${motifNom(m)}`), q);
    const [propres, autres, parTel, parDossier] = await Promise.all([
      mots.length ? lire(parNom(dans(sb.from("clients").select(COL_CLIENT))).limit(100), "clients") : [],
      // Les clients partagés d'une autre entreprise qui ont un dossier ici (jointure sur la clé du partage, migration 46). Sans cette clé,
      // repli : les clients des autres entreprises, gardés plus bas seulement s'ils ont un dossier ici.
      mots.length
        ? lire(parNom(dans(horsEntites(sb.from("clients").select(`${COL_CLIENT}, dossiers!dossiers_client_fkey!inner(entite_id)`)), "dossiers.entite_id")).limit(100), "clients").catch(() =>
            lire(parNom(horsEntites(sb.from("clients").select(COL_CLIENT))).limit(100), "clients")
          )
        : [],
      chiffres.length >= 6 ? lire(sb.from("clients").select(COL_CLIENT).ilike("telephone", motifTelephone(chiffres)).limit(50), "clients") : [],
      mots.length ? lire(dans(sb.from("dossiers").select(COLONNES.dossiers)).or(mots.map((m) => `ref.ilike.${motifNom(m)}`).join(",")).limit(50), "dossiers") : [],
    ]);
    const clients = new Map<string, Record<string, any>>();
    for (const c of [...propres, ...autres, ...parTel]) clients.set(c.id, c);
    const manquants = [...new Set(parDossier.map((d) => d.client_id))].filter((id) => id && !clients.has(id));
    if (manquants.length) for (const c of await lire(sb.from("clients").select(COL_CLIENT).in("id", manquants.slice(0, 50)), "clients")) clients.set(c.id, c);
    const ids = [...clients.keys()].slice(0, 250);
    // Par lots de 100 identifiants : une adresse trop longue serait refusée.
    const dossiers: Record<string, any>[] = [];
    for (let i = 0; i < ids.length; i += 100) dossiers.push(...(await lire(dans(sb.from("dossiers").select(COLONNES.dossiers)).in("client_id", ids.slice(i, i + 100)).limit(500), "dossiers")));
    const ici = new Set(dossiers.map((d) => d.client_id));
    return [[...clients.values()].filter((c) => idsEntites.includes(c.entite_id) || ici.has(c.id)), dossiers];
  };
  // Un dossier par sa référence courte ou son numéro (« 2026-0142 »), avec son client et ses services.
  const dossierPour = async (ref: string) => {
    let dossiers = await parRef("dossiers", ref);
    const t = String(ref || "").trim();
    const sur = refSansJoker(t);
    if (!dossiers.length && sur) dossiers = await lire(dans(sb.from("dossiers").select(COLONNES.dossiers)).ilike("ref", sur).limit(5), "dossiers");
    // Un numéro peut exister dans les deux entreprises (mode unifié) : celle de la conversation d'abord ; s'il en reste plusieurs, l'outil
    // reçoit les candidats seuls et demande lequel (outils.js, plusieurs_dossiers).
    const d = choisirLigne(dossiers, unifie).ligne;
    if (!d) return [dossiers, [], [], []];
    const [clients, reservations] = await Promise.all([
      d.client_id ? lire(sb.from("clients").select(COL_CLIENT).eq("id", d.client_id), "clients") : [],
      lire(sb.from("reservations").select(COLONNES.reservations).eq("entite_id", d.entite_id).eq("dossier_id", d.id).limit(200), "reservations"),
    ]);
    // Les nets et commissions des services : seulement avec le droit « partenaires.nets » dans l'entreprise du dossier (la base les refuse
    // aussi sans lui).
    const ids = reservations.map((r) => r.id);
    let nets: Record<string, any>[] = [];
    if (ids.length && netsDans(d.entite_id)) {
      const q = (colonnes: string) => sb.from("reservations_nets").select(colonnes).eq("entite_id", d.entite_id).in("reservation_id", ids.slice(0, 200));
      const r = await q(COLONNES.reservations_nets);
      // 42703 : colonne absente (migration 57 pas encore passée) : les colonnes d'avant suffisent.
      nets = r.error && r.error.code === "42703" ? await lire(q(NETS_RES_AVANT_57), "reservations_nets") : await lire(r, "reservations_nets");
    }
    return [dossiers, clients, reservations, nets];
  };
  // Les hôtels connus dont le nom figure dans ces lieux (clés possibles, lues par la table), gardés pour l'échange.
  const hotelsVus = new Map<string, Record<string, any> | null>();
  const hotelsPour = async (lieux: string[]) => {
    const cles = [...new Set(lieux.flatMap((l) => clesHotelPossibles(l)))];
    const aLire = cles.filter((c) => !hotelsVus.has(c));
    for (let i = 0; i < aLire.length; i += 100) {
      const lot = aLire.slice(i, i + 100);
      const lignes = await lire(dans(sb.from("hotels_lieux").select(COLONNES.hotels_lieux)).in("cle", lot), "hotels_lieux");
      // Le même hôtel connu des deux entreprises (mode unifié) : la ligne de l'entreprise active d'abord.
      for (const c of lot) hotelsVus.set(c, lignes.find((h) => h.cle === c && h.entite_id === entiteId) || lignes.find((h) => h.cle === c) || null);
    }
    return cles.map((c) => hotelsVus.get(c)).filter(Boolean) as Record<string, any>[];
  };
  // ---- Vouchers (trouver_vouchers, vouchers.js, 21.11.2026), lus avec la session de la personne -----------------------------------
  // Dans Secret ou Taxi seulement (fonctionnement des réglages), pour qui lit les réservations de l'entreprise active ; outils.js contrôle les
  // droits de chaque entreprise (dossiers.lire, jamais « vouchers.seul »). Les colonnes lues : ni montant, ni partenaire, ni net. Rien n'est
  // écrit ; l'écran fait l'image dans le navigateur et n'envoie rien sans le clic de la personne.
  // Comme l'écran (completerReglages) : sans fonctionnement réglé, « sur_mesure », donc pas de voucher.
  const fonctionnementDe = (r: Record<string, unknown> | null) => (r && typeof r.fonctionnement === "string" ? r.fonctionnement : "sur_mesure");
  const entitesVoucher = [{ id: entiteId, fonctionnement: fonctionnementDe(reglages) }, ...(unifie ? unifie.entites.filter((e) => e.id !== entiteId).map((e) => ({ id: e.id, fonctionnement: fonctionnementDe(reglagesAutre) })) : [])];
  // De `details`, seulement le modèle choisi (« aucun » : pas de voucher) et le lieu de dépose (retiré du service, jamais envoyé).
  const COL_RES_VOUCHER = "id, dossier_id, prestation_id, trajet_id, libelle, date_service, heure_pickup, lieu_pickup, statut, entite_id, modele_voucher:details->>modele_voucher, drop_off:details->>drop_off";
  const COL_DOS_VOUCHER = "id, ref, client_id, annule, entite_id";
  const COL_CLI_VOUCHER = "id, prenom, nom, entite_id";
  // Une ligne par sa référence courte (D-…, R-…, C-…), avec ces colonnes seulement.
  const parRefVoucher = (table: string, ref: string, colonnes: string, filtre: (q: any) => any = (q) => dans(q)) => {
    const p = prefixeRef(ref);
    if (!p) return Promise.resolve([] as Record<string, any>[]);
    return lire(filtre(sb.from(table).select(colonnes)).gte("id", `${p}-0000-0000-0000-000000000000`).lte("id", `${p}-ffff-ffff-ffff-ffffffffffff`).limit(5), table);
  };
  // Par lots de 100 identifiants (une adresse trop longue serait refusée). Une lecture qui atteint sa limite le note (`limite`) : le résultat
  // dit alors « tronque » (revue de sécurité de la PR 303).
  // `lu` : l'état d'une recherche (une par appel d'outil, même quand deux appels tournent ensemble).
  const parLots = async (lu: { limite: boolean }, table: string, colonnes: string, colonne: string, ids: string[], plus: (q: any) => any = (q) => q, max = 500) => {
    const tous = [...new Set(ids.filter(Boolean))];
    if (tous.length > max) lu.limite = true;
    const uniques = tous.slice(0, max);
    const out: Record<string, any>[] = [];
    for (let i = 0; i < uniques.length; i += 100) {
      const lot = await lire(plus(sb.from(table).select(colonnes).in(colonne, uniques.slice(i, i + 100))).limit(1000), table);
      if (lot.length >= 1000) lu.limite = true;
      out.push(...lot);
    }
    return out;
  };
  const vouchers = {
    permis: true,
    entites: entitesVoucher,
    // Les compagnies (non partenaires) des réglages de l'autre entreprise, retirées du service comme celles de l'entreprise active.
    compagniesAutre: unifie && reglagesAutre && Array.isArray(reglagesAutre.compagnies) ? reglagesAutre.compagnies : [],
    // Les candidats d'une recherche ; l'outil refait tout le tri (droits par entreprise, date, heure, mots du nom, annulés).
    candidats: async (c: { client: string; dossier: string; date: string; entites: string[] }) => {
      const ids = (c.entites || []).filter((x) => idsEntites.includes(x));
      const lu = { limite: false };
      if (!ids.length) return { reservations: [], dossiers: [], clients: [] };
      const ici = (q: any, colonne = "entite_id") => q.in(colonne, ids);
      const parDate = (q: any) => (c.date ? q.eq("date_service", c.date) : q);
      let dossiersVises: Record<string, any>[] | null = null;
      let reservations: Record<string, any>[] = [];
      if (c.dossier) {
        let ds = await parRefVoucher("dossiers", c.dossier, COL_DOS_VOUCHER, ici);
        const sur = refSansJoker(c.dossier);
        if (!ds.length && sur) ds = await lire(ici(sb.from("dossiers").select(COL_DOS_VOUCHER)).ilike("ref", sur).limit(5), "dossiers");
        dossiersVises = ds;
      }
      if (c.client && !dossiersVises) {
        const p = /^([RDC])-[0-9a-f]{8}$/i.exec(c.client.trim());
        const genre = p ? p[1].toUpperCase() : "";
        if (genre === "R") reservations = await parRefVoucher("reservations", c.client, COL_RES_VOUCHER, ici);
        else if (genre === "D") dossiersVises = await parRefVoucher("dossiers", c.client, COL_DOS_VOUCHER, ici);
        else if (genre === "C") {
          // Une fiche partagée d'une autre entreprise se lit aussi (la RLS décide) ; ses dossiers, seulement ceux de Secret ou de Taxi.
          const cs = await parRefVoucher("clients", c.client, COL_CLI_VOUCHER, (q) => q);
          dossiersVises = await parLots(lu, "dossiers", COL_DOS_VOUCHER, "client_id", cs.map((x) => x.id), ici);
        } else {
          const [cs, ds] = (await chercherClients(c.client)) as [Record<string, any>[], Record<string, any>[]];
          if (cs.length >= 250 || ds.length >= 500) lu.limite = true;
          dossiersVises = ds.filter((d) => ids.includes(d.entite_id));
        }
      }
      if (dossiersVises) reservations = await parLots(lu, "reservations", COL_RES_VOUCHER, "dossier_id", dossiersVises.map((d) => d.id), (q) => parDate(ici(q)).neq("statut", "annule"), 250);
      else if (!c.client && c.date) {
        reservations = await lire(ici(sb.from("reservations").select(COL_RES_VOUCHER)).eq("date_service", c.date).neq("statut", "annule").order("heure_pickup", { ascending: true }).limit(300), "reservations");
        if (reservations.length >= 300) lu.limite = true;
      }
      const dossiers = await parLots(lu, "dossiers", COL_DOS_VOUCHER, "id", reservations.map((r) => r.dossier_id));
      const clients = await parLots(lu, "clients", COL_CLI_VOUCHER, "id", dossiers.map((d) => d.client_id));
      // La famille des services (frais et options n'ont pas de voucher) ; illisible, l'écran fait le tri seul.
      const prestations = await parLots(lu, "prestations", "id, famille, unite, groupe, libelle, libelle_en", "id", reservations.map((r) => r.prestation_id)).catch(() => []);
      return { reservations, dossiers, clients, prestations, limite: lu.limite };
    },
  };
  // ---- Avis météo (proposer_avis_meteo, groupes.js, 06.12.2026), lu avec la session de la personne ---------------------------------------
  // Les services d'UN jour : une requête bornée à la date et aux entreprises demandées (jamais une table entière), puis leurs dossiers, clients,
  // prestations et trajets par lots. Colonnes : ni montant, ni partenaire, ni net. Le téléphone du client ne sert qu'à savoir s'il a un numéro
  // (jamais renvoyé). Les partenaires ne sont pas lus : un partenaire ne dit jamais seul qu'un service part en bateau (groupes.js).
  const COL_RES_JOUR = "id, dossier_id, prestation_id, trajet_id, libelle, date_service, heure_pickup, statut, entite_id, modele_voucher:details->>modele_voucher";
  const servicesDuJour = async (date: string, entites: string[]) => {
    const ids = (entites || []).filter((x) => idsEntites.includes(x));
    if (!ids.length || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return { reservations: [], dossiers: [], clients: [], prestations: [], trajets: [], partenaires: [], limite: false };
    const lu = { limite: false };
    const reservations = await lire(sb.from("reservations").select(COL_RES_JOUR).in("entite_id", ids).eq("date_service", date).neq("statut", "annule").order("heure_pickup", { ascending: true }).limit(300), "reservations");
    if (reservations.length >= 300) lu.limite = true;
    const dossiers = await parLots(lu, "dossiers", "id, ref, client_id, annule, entite_id", "id", reservations.map((r) => r.dossier_id));
    const [clients, prestations, trajets] = await Promise.all([
      parLots(lu, "clients", "id, prenom, nom, telephone, entite_id", "id", dossiers.map((d) => d.client_id)),
      parLots(lu, "prestations", "id, famille, groupe", "id", reservations.map((r) => r.prestation_id)),
      parLots(lu, "trajets", "id, mode", "id", reservations.map((r) => r.trajet_id)),
    ]);
    return { reservations, dossiers, clients, prestations, trajets, partenaires: [], limite: lu.limite };
  };
  // ---- Boîte WhatsApp (PR A, migration 67), lue avec la session de la personne -----------------------------------------------------
  // Permise seulement dans l'Assistant de Secret ou de Taxi et pour qui administre CETTE entreprise (whatsapp_admin de l'entreprise active,
  // migration 58 : « reglages.ecrire » et toute l'entreprise). Une erreur (migration absente, droits) laisse l'Assistant sans ces outils.
  let whatsapp: Record<string, unknown> | null = null;
  const orgWa = ent.data?.organisation_id || null;
  if (ent.data && ENTREPRISES_UNIFIEES.includes(ent.data.slug) && orgWa) {
    const adminWa = await sb.rpc("whatsapp_admin", { e: entiteId });
    if (adminWa.error) console.error("agent : whatsapp_admin", adminWa.error.message);
    // Lot L10 : l'entreprise active est-elle servie par le numéro (lu une fois en tête) ? Lecture en échec : non.
    if (!adminWa.error && whatsappPermis({ admin: adminWa.data === true, duNumero: duNumeroActif })) {
      const entitesWa = (await lire(sb.from("entites").select("id, slug").eq("organisation_id", orgWa).in("slug", ENTREPRISES_UNIFIEES), "entites")) as { id: string; slug: string }[];
      const idsWa = entitesWa.map((e) => e.id);
      const COL_CONV = "id, created_at, organisation_id, telephone, nom, entite_id, client_id, dossier_id, dernier_message_le, dernier_sens, non_lus, reponses, tri, paiement_signale, promesse_le";
      // Colonnes des migrations 70 (source du nom), 68 (type du contact) et 65 (aperçu, attente) : sans elles, l'outil lit ce qui existe (le
      // nom se lit comme un nom de profil, le type reste vide, l'attente se lit au sens du dernier message).
      const NIVEAUX_CONV = [`${COL_CONV}, dernier_texte, dernier_type, attend_depuis, type_contact, partenaire_id, nom_source`, `${COL_CONV}, dernier_texte, dernier_type, attend_depuis, type_contact, partenaire_id`, `${COL_CONV}, dernier_texte, dernier_type, attend_depuis`];
      let niveauConv = 0;
      const conversations = async (filtre: (q: any) => any) => {
        const q = (cols: string) => filtre(sb.from("whatsapp_conversations").select(cols).eq("organisation_id", orgWa)).order("dernier_message_le", { ascending: false, nullsFirst: false });
        while (niveauConv < NIVEAUX_CONV.length) {
          const r = await q(NIVEAUX_CONV[niveauConv]);
          if (!r.error) return (r.data || []) as Record<string, any>[];
          if (r.error.code !== "42703") throw new Error(`whatsapp_conversations : ${r.error.message}`);
          niveauConv++;
        }
        return lire(q(COL_CONV), "whatsapp_conversations");
      };
      // Par lots de 100 identifiants (une adresse trop longue serait refusée).
      const parIds = async (table: string, colonnes: string, colonne: string, ids: string[], plus: (q: any) => any = (q) => q) => {
        const uniques = [...new Set(ids.filter(Boolean))].slice(0, 500);
        const out: Record<string, any>[] = [];
        for (let i = 0; i < uniques.length; i += 100) out.push(...(await lire(plus(sb.from(table).select(colonnes).in(colonne, uniques.slice(i, i + 100))).limit(1000), table)));
        return out;
      };
      const autour = async (convs: Record<string, any>[]) => {
        const [clients, dossiers] = await Promise.all([
          parIds("clients", "id, prenom, nom", "id", convs.map((c) => c.client_id)),
          parIds("dossiers", "id, ref, annule, entite_id", "id", convs.map((c) => c.dossier_id)),
        ]);
        return { clients, dossiers, entites: entitesWa };
      };
      const intervalle = (p: string) => [`${p.slice(0, 8)}-0000-0000-0000-000000000000`, `${p.slice(0, 8)}-ffff-ffff-ffff-ffffffffffff`];
      const rechercher = async (q: string, mot: string | null) => {
        const r = await sb.rpc("whatsapp_rechercher", { q, lim: 50 });
        if (r.error) {
          console.error("agent : whatsapp_rechercher", r.error.message);
          return [];
        }
        return ((r.data || []) as Record<string, any>[]).map((t) => (mot ? { ...t, mot } : t));
      };
      whatsapp = {
        permis: true,
        duNumero: true,
        slug: ent.data.slug,
        // Qui répond sur le numéro (assistant_voix.prenom_whatsapp, sinon le responsable ; Zwald : « Nani », migration 158).
        qui: prenomWhatsApp(reglages) || "l'équipe",
        // Contacts typés (migration 68) : « nouveau client envoyé par un apporteur » dans a_faire_whatsapp.
        typeContact: (c: Record<string, any>) => (c && typeof c.type_contact === "string" ? c.type_contact : null),
        // Les conversations candidates : la base filtre ce qui est simple (client, dossier, non-lus, période), l'outil refait tout le tri.
        candidats: async (e: Record<string, any>) => {
          const texte = String(e.texte || "").trim().slice(0, 100);
          const mots = sansAccents(texte).split(/\s+/).filter((m) => m.length >= 2).slice(0, 5);
          // Toute la recherche, puis chaque mot seul si elle en a plusieurs (« Tom ferry » : « Tom » dans le nom, « ferry » dans un message).
          const trouves: Record<string, any>[] = texte.length >= 2 ? (await Promise.all([rechercher(texte, null), ...(mots.length > 1 ? mots.map((m) => rechercher(m, m)) : [])])).flat() : [];
          const pc = prefixeRef(e.client);
          const clientId = !pc && UUID.test(String(e.client || "")) ? String(e.client) : "";
          const pd = prefixeRef(e.dossier);
          let dossiersRef: string[] | null = null;
          if (!pd && String(e.dossier || "").trim()) {
            const ref = refSansJoker(e.dossier);
            dossiersRef = ref ? (await lire(sb.from("dossiers").select("id").in("entite_id", idsWa).ilike("ref", ref).limit(20), "dossiers")).map((d) => d.id) : [];
          }
          if (dossiersRef && !dossiersRef.length) return { conversations: [], trouves, ...(await autour([])) };
          const filtres = (q: any) => {
            q = q.neq("reponses", "jamais");
            if (pc) q = q.gte("client_id", intervalle(pc)[0]).lte("client_id", intervalle(pc)[1]);
            if (clientId) q = q.eq("client_id", clientId);
            if (pd) q = q.gte("dossier_id", intervalle(pd)[0]).lte("dossier_id", intervalle(pd)[1]);
            if (dossiersRef) q = q.in("dossier_id", dossiersRef);
            if (e.non_lus) q = q.gt("non_lus", 0);
            if (typeof e.du === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.du)) q = q.gte("dernier_message_le", `${e.du}T00:00:00+07:00`);
            if (typeof e.au === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.au)) q = q.lte("created_at", `${e.au}T23:59:59.999+07:00`);
            return q;
          };
          let convs: Record<string, any>[] = [];
          if (texte.length < 2) convs = await conversations((q) => filtres(q).limit(200));
          else {
            const chiffres = texte.replace(/\D/g, "");
            // Un des mots dans le prénom ou le nom d'un client (l'outil vérifie ensuite que chaque mot est couvert).
            const parNom = mots.length ? await lire(sb.from("clients").select("id").in("entite_id", idsWa).or(mots.map((m) => `prenom.ilike.${motifNom(m)},nom.ilike.${motifNom(m)}`).join(",")).limit(100), "clients") : [];
            const ids = [...new Set(trouves.map((t) => t.conversation_id).filter((x) => UUID.test(String(x))))].slice(0, 100);
            const conds = [
              ...mots.map((m) => `nom.ilike.${motifNom(m)}`),
              ...(chiffres.length >= 6 ? [`telephone.ilike.${motifTelephone(chiffres)}`] : []),
              ...(ids.length ? [`id.in.(${ids.join(",")})`] : []),
              ...(parNom.length ? [`client_id.in.(${parNom.map((c) => c.id).join(",")})`] : []),
            ];
            if (conds.length) convs = await conversations((q) => filtres(q).or(conds.join(",")).limit(200));
          }
          return { conversations: convs, trouves, ...(await autour(convs)) };
        },
        // Une conversation et ses messages. Un contact « jamais » : ses messages ne sont pas même lus.
        // « depuis » : les premiers à partir de ce jour (ordre croissant) ; sinon les derniers, avant « avant » s'il est donné. Les messages
        // restant de part et d'autre sont comptés par la base (count exact).
        conversation: async (id: string, { depuis = "", avant = "", derniers = 40 }: { depuis?: string; avant?: string; derniers?: number } = {}) => {
          if (!UUID.test(String(id || ""))) return { conversation: null };
          const convs = await conversations((q) => q.eq("id", id).limit(1));
          const conv = convs[0] || null;
          if (!conv || conv.reponses === "jamais") return { conversation: conv, messages: [] };
          const n = Math.min(200, Math.max(1, Number(derniers) || 40));
          // Ligne « non transmis » (migration 100) : jamais lue par l'Assistant.
          const base = (cols: string, opts?: any) => sb.from("whatsapp_messages").select(cols, opts).eq("conversation_id", id).is("supprime_le", null).neq("type", "non_transmis");
          // automatique (migration 132) : le message de nuit est rendu marqué comme tel (whatsapp-lecture.js).
          const requete = (cols: string) => {
            let q = base(cols);
            if (depuis) q = q.gte("envoye_le", borneJour(depuis));
            else if (avant) q = q.lt("envoye_le", borneJour(avant));
            return q.order("envoye_le", { ascending: !!depuis }).limit(n);
          };
          const messages = await lire(avecAutomatique(requete, "id, conversation_id, sens, type, texte, medias, envoye_le, modifie_le, supprime_le"), "whatsapp_messages");
          let compte: { avant: number; apres: number } | null = null;
          if (messages.length) {
            const dates = messages.map((m) => String(m.envoye_le)).sort();
            const [a, b] = await Promise.all([
              base("id", { count: "exact", head: true }).lt("envoye_le", dates[0]),
              base("id", { count: "exact", head: true }).gt("envoye_le", dates[dates.length - 1]),
            ]);
            if (!a.error && !b.error) compte = { avant: a.count || 0, apres: b.count || 0 };
          }
          return { conversation: conv, messages, ...(compte ? { compte } : {}), ...(await autour([conv])) };
        },
        // Ce qui attend : conversations à suivre, promesses échues, paiements et ferrys des dossiers reliés.
        aFaire: async () => {
          const convs = await conversations((q) => q.limit(300));
          const suivies = convs.filter((c) => c.reponses !== "jamais");
          const dossierIds = suivies.map((c) => c.dossier_id).filter(Boolean);
          // La colonne whatsapp_conversation_id (migration 67) ; sans elle, le rapprochement d'avant.
          const tachesDe = async (cols: string) => sb.from("taches").select(cols).in("entite_id", idsWa).eq("fait", false).eq("description", MARQUE_PROMESSE).lt("echeance", jourBangkok(Date.now())).limit(100);
          const lireTaches = async () => {
            const r = await tachesDe("id, entite_id, dossier_id, titre, description, echeance, fait, created_at, whatsapp_conversation_id");
            if (!r.error) return (r.data || []) as Record<string, any>[];
            if (r.error.code !== "42703") throw new Error(`taches : ${r.error.message}`);
            return lire(tachesDe("id, entite_id, dossier_id, titre, description, echeance, fait, created_at"), "taches");
          };
          const [taches, resumes, paiements, reservations, entour] = await Promise.all([
            lireTaches(),
            parIds("dossiers_resume", "dossier_id, total, recu, devise", "dossier_id", dossierIds),
            parIds("paiements", "dossier_id, created_at", "dossier_id", dossierIds),
            parIds("reservations", "id, dossier_id, libelle, statut, date_service, trajet_id, prestation_id", "dossier_id", dossierIds, (q) => q.neq("statut", "annule")),
            autour(suivies),
          ]);
          const [trajets, prestations] = await Promise.all([
            parIds("trajets", "id, mode", "id", reservations.map((r) => r.trajet_id)),
            parIds("prestations", "id, famille", "id", reservations.map((r) => r.prestation_id)),
          ]);
          return { conversations: convs, taches, resumes, paiements, reservations, trajets, prestations, ...entour };
        },
      };
    }
  }

  // Lieux et itinéraires calculés plus vieux que six mois : relus comme absents, donc recalculés (et réécrits par-dessus).
  const valideDepuis = new Date(Date.now() - VALIDITE_JOURS * 86_400_000).toISOString();
  // Ce qui vient de Google ne se garde que 30 jours (conditions de Google Maps Platform).
  const valideGoogle = new Date(Date.now() - VALIDITE_GOOGLE_JOURS * 86_400_000).toISOString();
  const lieuValide = `origine.eq.saisie,and(origine.eq.google,maj_le.gte."${valideGoogle}"),and(origine.in.(ors,nominatim),maj_le.gte."${valideDepuis}")`;
  const trajetValide = `and(moteur.eq.google,maj_le.gte."${valideGoogle}"),and(moteur.in.(ors,osrm),maj_le.gte."${valideDepuis}")`;

  const anthropic = new Anthropic({ apiKey: cle, timeout: 60_000, maxRetries: 1 });
  const appels: { usage: Record<string, unknown>; modele: string }[] = [];

  // Durées de route : OpenStreetMap d'abord (Jérémy, 19.11.2026), par openrouteservice si la clé ORS_API_KEY est posée, sinon, pour
  // l'organisation de Koh Lanta seulement, par le serveur public OSRM et Nominatim (Jérémy, 20.11.2026 ; AGENT_OSRM=0 le coupe). Résultats
  // gardés en base (lieux_geo, trajets_ors), une requête par seconde au plus par serveur. Puis la table de l'entreprise (lue par les outils).
  // Rien d'un client ne part : seulement le nom d'un lieu (recherche) ou des coordonnées (itinéraire). Temps simulés si AGENT_TRAJETS_SIMULES=1.
  const cleOrs = Deno.env.get("ORS_API_KEY");
  const simules = Deno.env.get("AGENT_TRAJETS_SIMULES") === "1";
  const orsUrl = Deno.env.get("ORS_URL") || ORS_BASE;
  const osrmPermis = ORGANISATIONS_OSRM.includes(ent.data?.organisation_id || "") && Deno.env.get("AGENT_OSRM") !== "0";
  // Google Maps passe devant dès que sa clé est posée (Jérémy, 20.11.2026) : OpenStreetMap ne situe qu'un hôtel sur deux et refuse Supabase.
  const cleGoogle = Deno.env.get("GOOGLE_MAPS_API_KEY");
  const moteur: "google" | "ors" | "osrm" | null = cleGoogle ? "google" : cleOrs ? "ors" : osrmPermis ? "osrm" : null;
  const hoteGoogle = (h: string) => h === "places.googleapis.com" || h === "routes.googleapis.com";
  const derniers = new Map<string, number>();
  // Les pannes des serveurs d'OpenStreetMap (serveur et code, rien d'un client) : rendues avec l'erreur de l'outil, gardées dans l'historique.
  const notes: string[] = [];
  // Un serveur qui nous a refusés (403, 429) n'est plus appelé pendant l'échange.
  const refuses = new Set<string>();
  const appel = async (url: string, init: RequestInit = {}) => {
    const hote = new URL(url).host;
    if (refuses.has(hote)) return null;
    const attente = delaiAvant(derniers, hote, Date.now());
    if (attente) await new Promise((ok) => setTimeout(ok, attente));
    const entetes = hoteGoogle(hote) && cleGoogle ? { "X-Goog-Api-Key": cleGoogle, "Content-Type": "application/json" } : moteur === "ors" && hote === new URL(orsUrl).host ? { Authorization: cleOrs!, "Content-Type": "application/json" } : { "User-Agent": USER_AGENT, Accept: "application/json" };
    try {
      const rep = await fetch(url, { ...init, headers: { ...entetes, ...(init.headers || {}) }, signal: AbortSignal.timeout(10_000) });
      if (!rep.ok) {
        notes.push(`${hote} ${rep.status}`);
        if (rep.status === 403 || rep.status === 429) refuses.add(hote);
        console.error("agent : itinéraire", hote, rep.status);
        return null;
      }
      return await rep.json();
    } catch (err) {
      notes.push(`${hote} ${err instanceof Error ? err.name : "erreur"}`);
      return null;
    }
  };
  // Google Places si sa clé est posée, sinon openrouteservice, sinon Nominatim.
  // Chaque écriture essayée (nom, plage de l'hôtel) se lit d'abord dans les lieux connus de l'entreprise : Nominatim et Photon refusent les
  // serveurs de Supabase (403, 20.11.2026), les lieux habituels (plages, ports, aéroports, hôpitaux) sont relevés depuis un poste et posés
  // en base (scripts/lieux-geo).
  const chercher = async (v: string) => {
    const k = cleZone(v);
    if (k) {
      const connu = await sb.from("lieux_geo").select("lon, lat, label").eq("entite_id", entiteId).eq("cle", k).or(lieuValide).maybeSingle();
      if (connu.data) return { lon: Number(connu.data.lon), lat: Number(connu.data.lat), label: connu.data.label };
    }
    if (moteur === "google") return lirePlaces(await appel(GOOGLE_PLACES, { method: "POST", headers: { "X-Goog-FieldMask": CHAMPS_PLACES }, body: JSON.stringify(corpsPlaces(v)) }), v);
    if (moteur === "ors") return lireGeocode(await appel(`${orsUrl}${ORS_GEOCODE}?${parametresGeocode(v, { pays: paysOrg })}`, { method: "GET" }));
    // Photon n'est plus appelé : refusé à Supabase et faux une fois sur trois sur les lieux réels (20.11.2026).
    return lireNominatim(await appel(`${NOMINATIM_BASE}/search?${parametresNominatim(v, { pays: paysOrg })}`));
  };
  const geo = new Map<string, { lon: number; lat: number; label: string } | null>();
  const situer = async (lieu: string) => {
    const k = cleZone(lieu);
    if (geo.has(k)) return geo.get(k)!;
    let g: { lon: number; lat: number; label: string } | null = null;
    const connu = await sb.from("lieux_geo").select("lon, lat, label").eq("entite_id", entiteId).eq("cle", k).or(lieuValide).maybeSingle();
    if (connu.data) g = { lon: Number(connu.data.lon), lat: Number(connu.data.lat), label: connu.data.label };
    else {
      // Plusieurs écritures du même lieu (nom thaï, nom latin), puis, pour un hôtel absent d'OpenStreetMap, sa plage trouvée par le web.
      g = await situerLieu(lieu, {
        chercher,
        hotels: (await hotelsPour([lieu])) as { cle: string; zone: string; lieu: string }[],
        situerHotel: async (nom: string) => {
          const r = await situerWeb([nom]);
          return r && r[0] ? r[0] : null;
        },
      });
      if (g) await sb.from("lieux_geo").upsert({ entite_id: entiteId, cle: k, nom: lieu.slice(0, 160), lon: g.lon, lat: g.lat, label: g.label, origine: moteur === "google" ? "google" : moteur === "ors" ? "ors" : "nominatim", a_verifier: true }, { onConflict: "entite_id,cle" });
    }
    geo.set(k, g);
    return g;
  };
  const ors = moteur
    ? async (de: string, vers: string, coords: { de?: { lat: number; lon: number }; vers?: { lat: number; lon: number } } | null = null) => {
        try {
          // Les coordonnées d'un port données dans la table passent avant la recherche ; deux recherches l'une après l'autre (cadence).
          const a = coords && coords.de ? { ...coords.de, label: de } : await situer(de);
          const b = coords && coords.vers ? { ...coords.vers, label: vers } : await situer(vers);
          if (!a || !b) return null;
          // Gardé par position, dans le sens du trajet ; les libellés rendus sont ceux de cette demande.
          const cle = cleItineraire(a, b);
          const cache = await sb.from("trajets_ors").select("duree_min, distance_km, ferry, moteur").eq("entite_id", entiteId).eq("cle", cle).or(trajetValide).maybeSingle();
          if (cache.data) return { ...cache.data, de_trouve: a.label, vers_trouve: b.label };
          const r = moteur === "google" ? lireRoutes(await appel(GOOGLE_ROUTES, { method: "POST", headers: { "X-Goog-FieldMask": CHAMPS_ROUTES }, body: JSON.stringify(corpsRoutes(a, b)) })) : moteur === "ors" ? lireItineraire(await appel(`${orsUrl}${ORS_ITINERAIRE}`, { method: "POST", body: JSON.stringify(corpsItineraire(a, b)) })) : lireOsrm(await appel(`${OSRM_BASE}${cheminOsrm(a, b)}`));
          if (!r) return null;
          const ligne = { ...r, de_trouve: a.label, vers_trouve: b.label, moteur };
          await sb.from("trajets_ors").upsert({ entite_id: entiteId, cle, ...ligne }, { onConflict: "entite_id,cle" });
          return ligne;
        } catch (err) {
          console.error("agent : itinéraire", err instanceof Error ? err.message.slice(0, 120) : "");
          return null;
        }
      }
    : null;

  // Les recherches web des outils : « timeout » ne borne que chaque essai, et le SDK suit sans maximum l'attente demandée par l'API
  // (retry-after). Le signal les arrête à la limite au mur de l'échange : l'outil rend alors une panne, et l'échange se termine normalement.
  const borneOutil = () => ({ signal: AbortSignal.timeout(Math.max(1, debut + (Number(Deno.env.get("AGENT_LIMITE_MUR_MS")) || 135_000) - Date.now())) });

  // Dernier recours : une durée trouvée par la recherche web (Haiku, sources contrôlées), toujours marquée estimation.
  const estimerWeb = async (de: string, vers: string) => {
    const p = parametresEstimation(de, vers);
    const m = await anthropic.beta.messages.create(p as Anthropic.Beta.MessageCreateParamsNonStreaming, borneOutil());
    appels.push({ usage: m.usage as unknown as Record<string, unknown>, modele: m.model });
    return lireEstimation(m);
  };

  // Situer des hôtels inconnus : l'usage « situer » de l'assistant (Haiku, recherche web, sources contrôlées), puis gardés dans hotels_lieux.
  const situerWeb = async (noms: string[]) => {
    const hotels = noms.map(nomPourRecherche).filter(Boolean);
    const [trajets, partenaires] = await Promise.all([charger("trajets"), charger("partenaires")]);
    const lieux = lieuxDuCatalogue({ trajets, partenaires });
    // Sans trajet au catalogue (Taxi), la recherche rend quand même la plage et la localité de l'hôtel.
    if (!hotels.length) return null;
    const ra = reglagesAssistant(reglages);
    const p = parametresSituer(promptSituer({ hotels, lieux, lieu: ra.lieu }), hotels.length);
    let m = await anthropic.beta.messages.create(p as Anthropic.Beta.MessageCreateParamsNonStreaming, borneOutil());
    appels.push({ usage: m.usage as unknown as Record<string, unknown>, modele: m.model });
    let lu = lireSituer(m);
    if (!lu.ok && lu.statut === "pause") {
      const avant = lu.sources || [];
      m = await anthropic.beta.messages.create({ ...p, messages: [...(p.messages as unknown[]), { role: "assistant", content: m.content }] } as Anthropic.Beta.MessageCreateParamsNonStreaming, borneOutil());
      appels.push({ usage: m.usage as unknown as Record<string, unknown>, modele: m.model });
      lu = lireSituer(m);
      lu.sources = [...avant, ...(lu.sources || [])];
    }
    if (!lu.ok) return null;
    const v = validerSituer(lu.valeur, { hotels, lieux, sources: lu.sources || [] });
    for (const h of v.hotels) {
      if (!h.source) continue;
      const cle = h.nom.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      await sb.from("hotels_lieux").upsert({ entite_id: entiteId, cle, nom: h.nom.slice(0, 120), lieu: h.lieu, zone: h.zone, localite: h.localite, source_url: h.source.url.slice(0, 500), source_titre: (h.source.titre || "").slice(0, 160), certitude: h.certitude, verifie: false }, { onConflict: "entite_id,cle" });
    }
    return v.hotels;
  };

  const ra = reglagesAssistant(reglages);
  const aujourdhui = dateOrganisation((await contexteJourLu).c);
  let dossierRelie = null;
  if (conv!.dossier_id) {
    const d = await sb.from("dossiers").select("id, ref").eq("id", conv!.dossier_id).maybeSingle();
    if (d.data) dossierRelie = { ref_courte: refDe("D", d.data.id), reference: d.data.ref };
  }
  // Les noms de partenaires bloqués dans une réponse. Tous, y compris l'apporteur, pour une réponse au client. Conversation liée à un
  // apporteur : une réponse marquée « destinataire apporteur » (outils.js, proposer_reponse) lui est adressée, ses propres fiches
  // (apporteur.js) sortent alors de la liste ; tout autre partenaire reste bloqué.
  const partenairesLus = (await charger("partenaires")) as { id: string; nom: string }[];
  const prestataires = nomsABloquer(partenairesLus);
  const prestatairesVersApporteur = apporteur ? nomsABloquer(partenairesLus, new Set((apporteur.fiches as { id: string }[]).map((f) => f.id))) : null;
  // En mode unifié, les droits tenus dans l'une des deux entreprises règlent les consignes (les champs internes, eux, ne sortent que pour
  // les lignes de l'entreprise où la personne a le droit : outils.js).
  const droits: string[] = unifie ? permissionsOutils(unifie) : perms.data || [];
  const entreprisesUnifiees = unifie ? { entreprises: unifie.entites.map((e) => ({ nom: e.nom, slug: e.slug, reglages: e.id === entiteId ? reglages : reglagesAutre })) } : null;
  // Un contact WhatsApp apporteur (PR D) : sa consigne s'ajoute à chaque échange de la conversation liée.
  // trouver_vouchers proposé ou non : les mêmes droits que l'exécution (outils.js, peutTrouverVouchers).
  const avecVouchers = peutTrouverVouchers({ permissions: perms.data || [], ...(unifie ? { entites: unifie.entites, permissionsPar: unifie.permissionsPar } : {}), vouchers });
  // ---- Banque et comptabilité (banque-lecture.js, compta-lecture.js) : LECTURE SEULE, avec la session de la personne ----------------
  // Sur toutes les entreprises de l'organisation où la personne a le droit, pas seulement l'entreprise active. Rien n'est écrit : aucun
  // insert, update ni appel d'une fonction de geste (banque-source.js et compta-source.js, qu'un test lit). Les droits sont relus à chaque
  // appel d'outil ; une lecture qui échoue donne une panne, jamais un repli.
  // La discussion doit pouvoir être réservée à qui tient les mêmes droits (colonne droits_requis) : sans elle, aucun de ces outils.
  // Une discussion liée à WhatsApp n'en a aucun.
  const orgArgent = ent.data?.organisation_id || null;
  let banque: Record<string, unknown> | null = null;
  let compta: Record<string, unknown> | null = null;
  let droitsStricts: (() => Promise<unknown>) | null = null;
  let argentLu = false;
  let ecritArgent = false;
  const lieeWhatsApp = !!(waId || waLiee || waLue || conv!.whatsapp_conversation_id);
  if (orgArgent && !lieeWhatsApp) {
    const reservable = await sb.from("agent_conversations").select("droits_requis").eq("entite_id", entiteId).eq("id", conv!.id).maybeSingle();
    if (!reservable.error) {
      argentLu = ((reservable.data as { droits_requis?: string[] } | null)?.droits_requis || []).length > 0;
      const sourceB = creerSourceBanque({ sb, organisation: orgArgent, candidats: paiementsCandidats });
      droitsStricts = sourceB.droitsStricts;
      const droitsB = await sourceB.droits().catch(() => ({}));
      if (Object.values(droitsB as Record<string, string[]>).some((l) => l.includes("banque.voir"))) banque = sourceB;
      const sourceC = creerSourceCompta({ sb, organisation: orgArgent, banque: sourceB, conversation: conv!.id, entite: entiteId });
      // Les cartes d'argent (compta_noter, compta_repondre) seulement avec les droits d'écriture, et la colonne « resultat » (migration 263) :
      // sans elle, la base refuserait la carte. Elles n'écrivent rien ici : l'écran écrit au clic, avec la session de la personne.
      const ecrit = await sourceC.cartes().then(() => true, () => false);
      let outilsArgent: unknown[] = [];
      const acces = await Promise.all([sourceC.entreprises(), sourceC.options()]).then(([entreprises, options]) => {
        if (ecrit) outilsArgent = outilsEcriture(entreprises, options);
        return aUnAccesCompta(entreprises, options);
      }, (err) => {
        console.error("agent : accès comptable", String((err as Error)?.message || err).slice(0, 200));
        return false;
      });
      ecritArgent = acces && outilsArgent.length > 0;
      if (acces) compta = { ...sourceC, outils: [...OUTILS_COMPTA, ...outilsArgent], executer: executerCompta, lies: (lignes: unknown[], c: { compta: unknown; aujourdhui: string }) => questionsLiees(lignes, { compta: c.compta, aujourdhui: c.aujourdhui }) };
    }
  }
  // Ce qui a servi à répondre est noté sur la discussion avant que le résultat parte chez Claude (reserver_agent_conversation).
  const reserver = async (liste: string[]) => {
    const r = await sb.rpc("reserver_agent_conversation", { p_conversation: conv!.id, p_droits: liste });
    if (r.error) console.error("agent : réserver la discussion", r.error.message);
    return !r.error && r.data === true;
  };
  // Calcul d'itinéraire seulement sur demande (itineraire.js, 22.11.2026) : décidé sur le message de cet échange et les textes déjà gardés de
  // la personne. Le modèle le lit dans le contexte ; l'exécution ne refuse qu'un pickup recalculé (outils.js, executer, bloquerRecalcul).
  // anciens.data va du plus récent au plus ancien : remis dans l'ordre, les deux derniers sont les plus récents.
  const textesGardes = ([...(anciens.data || [])].reverse() as { role: string; contenu: unknown }[]).filter((l) => l.role === "user" && Array.isArray(l.contenu)).flatMap((l) => (l.contenu as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text || ""));
  const itineraire = decisionItineraire({ texte: message, precedents: textesGardes, modeWa: waId ? waMode : "" });
  const contexte = contexteDuJour({ aujourdhui, jour: jourSemaine(aujourdhui), lieuCourt: lieuCourt(ra.lieu), dossier: dossierRelie, itineraire: ligneItineraire(itineraire) }) + (quiEcrit ? `\n${quiEcrit}` : "");
  // L'historique tel qu'il est gardé (blocs « fichier »), puis tel qu'il part chez Claude (images et documents).
  // Les lectures de la boîte WhatsApp des messages précédents ne repartent pas (whatsapp-lecture.js, retirerLecturesWhatsApp) : l'agent
  // relit avec l'outil, sous les règles du moment (un contact passé en « jamais » n'est plus renvoyé).
  // Revue de sécurité de la PR 299 : la conversation WhatsApp liée est passée « Contact personnel » depuis : l'échange joint plus tôt
  // (bloc <conversation>) est retiré, comme les lectures de la boîte (retirerConversationsJointes).
  const gardesBruts = completerOrphelins(historique(debutValide([...(anciens.data || [])].reverse())));
  // Banque (banque-lecture.js) : ce que l'Assistant a lu des relevés lors d'un message précédent ne repart pas, il relit avec l'outil.
  const gardes = retirerLecturesBanque(waLue && waLue.reponses === "jamais" ? retirerConversationsJointes(gardesBruts) : gardesBruts);
  // La réflexion des tours terminés ne repart pas (prompt.js, sansReflexionPassee) : sinon la réécriture ci-dessus casse sa signature (400).
  const messages = sansReflexionPassee(historiquePourClaude(retirerLecturesWhatsApp(gardes), donnees));
  // Les corrections de l'équipe dans cette entreprise, d'avant l'ouverture de la conversation (le bloc reste le même d'un message à l'autre,
  // donc en cache). Sans la migration 54 ou en cas d'erreur : rien, l'agent marche comme avant.
  const premierTexte = (() => {
    const m = (gardes as { role: string; content: unknown }[]).find((x) => x.role === "user" && Array.isArray(x.content) && x.content.some((b: { type: string }) => b.type === "text"));
    return m ? (m.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text || "").join(" ") : message;
  })();
  // En mode unifié : 60 de l'entreprise active ; de l'autre, seulement les réponses au client (20), chaque ligne marquée de son entreprise.
  const autreEnt = unifie ? unifie.entites.find((e) => e.id !== entiteId) || null : null;
  // Les nets du catalogue (lus plus bas aussi pour le contrôle de la réponse) écartent d'abord toute correction dont un montant leur est
  // égal (agent/apprentissages.js, lireApprentissages) : les lignes se lisent avec la session (RLS), les nets avec la clé de service.
  const lusNets = await netsPourControle(admin, idsEntites);
  const lus = await lireApprentissages(sb, { dbNets: admin, active: { id: entiteId, nom: ent.data?.nom || "" }, autre: autreEnt, jusqua: conv!.cree_le || new Date().toISOString(), nets: lusNets, qui: ra.responsable || "" });
  // Mémoire de l'entreprise (migration 186) : les habitudes de l'entreprise active, relues avec la session (memoire_pour_assistant vérifie
  // les droits) et sans montant égal à un net, juste avant les règles de la plateforme. Aucune habitude, ou la migration pas encore
  // passée : rien, le prompt d'avant au caractère près.
  // Interrupteur de l'entreprise (assistant_voix.memoire, R385-14) : éteint, rien n'est relu ni retenu.
  const memoireOn = memoireAllumee(reglages);
  const memoireLue = memoireOn ? await lireMemoire(sb, { entites: [entiteId], nets: lusNets }) : { habitudes: [], parClient: new Map(), erreur: false };
  const memoire = blocMemoireEntreprise(memoireLue.habitudes.filter((l) => l.entite_id === entiteId), { qui: ra.responsable || "l'équipe" });
  const systemeBase = consignes({ banque: !!banque, compta: !!compta, ecritArgent, entreprise: ent.data?.nom || "", reglages, simulation: true, lieu: ra.lieu, prenomEquipe: ra.responsable, partenaires: droits.includes("partenaires.lire"), nets: droits.includes("partenaires.lire") && droits.includes("partenaires.nets"), unifie: entreprisesUnifiees, groupes: droits.includes("dossiers.ecrire"), vouchers: avecVouchers, whatsapp: !!whatsapp, langueLocale: marcheDe(paysOrg).langue, memoire });
  const systeme = systemeBase + blocApporteur(apporteur, { qui: ra.responsable || "l'équipe", unifie: !!unifie, accordDefaut: accordApporteurDefaut(reglages) });
  const lignesAppris = lus.lignes;
  // Chez Secret et Taxi, les réponses corrigées perdent leur signature avant de servir d'exemple (prompt.js, blocApprentissages).
  const appris = lus.erreur ? "" : blocApprentissages(lignesAppris, { qui: ra.responsable, premierMessage: premierTexte, signatures: signe(reglages) ? null : [ent.data?.nom || "", ...(unifie ? unifie.entites.map((e) => e.nom) : [])].filter(Boolean) });
  // Le contrôle de la réponse au client (revue de sécurité de la PR 299). Une conversation jointe ou liée de partenaire, de chauffeur ou
  // d'hôtel : ses montants deviennent internes (memoDepuis, conversationInterne). Le texte joint n'est jamais « tapé » par la personne. Celle
  // d'un client : les montants écrits par Nani y sont des prix de vente (conversationClient, 21.11.2026), jamais ceux du client. Un client
  // sans fiche que le tri range parmi les demandes de client compte aussi (clientProbable, 22.11.2026), ses prix marqués à vérifier.
  const typeLu = waLue && typeof waLue.type_contact === "string" ? waLue.type_contact : "";
  // Les entreprises où le dossier peut naître (l'active, les deux en espace unifié) : leurs étapes client comptent (clientProbable).
  const slugsDossier = unifie ? unifie.entites.map((e) => e.slug) : [ent.data?.slug || ""];
  // Les liens Google Maps du message (tapé, ou conversation WhatsApp jointe) : remplacés par l'établissement qu'ils désignent (maps.js, hôtes de
  // Google seulement, 3 secondes, trois liens au plus). Le modèle écrit le nom dans la carte, jamais le lien ; un lien illisible reste marqué.
  const lieuxMaps = lieuxMapsPourCtx();
  const maps = message ? await lieuxMaps(message) : { texte: message, lieux: [] };
  message = maps.texte;
  const memo = memoDepuis([...messages, { role: "user", content: message ? [{ type: "text", text: message }] : [] }], { argentLu, signer: signe(reglages), prestataires, entreprise: ent.data?.nom || "", entreprises: unifie ? unifie.entites.filter((e) => e.id !== entiteId).map((e) => e.nom) : [], prenoms: [...new Set([ra.responsable, ...prenomsDe([reglages, reglagesAutre]), ...prenomsOrg, ...prenomsReprise].filter(Boolean))], conversationInterne: CONTACTS_INTERNES.includes(typeLu), conversationClient: clientPourPrixDeNani(waLue, slugsDossier), clientProbable: !clientConfirme(waLue) && clientProbable(waLue, slugsDossier), conversationLiee: waLue ? waLue.id : null, textesPage });
  // Relecture n° 2 de la PR 366 : « reprend la conversation de Nani » et les tournures qui citent ces prénoms bloquent la réponse au client.
  (memo as Record<string, unknown>).reprise = prenomsReprise.length ? [...new Set([...prenomsReprise, ra.responsable, ...prenomsDe([reglages, reglagesAutre]), ...prenomsOrg].filter(Boolean))] : [];
  if (prestatairesVersApporteur) (memo as Record<string, unknown>).prestatairesApporteur = prestatairesVersApporteur;
  // L'apporteur lié : son propre nom reste permis vers lui (PR 298). Tout autre nom lu ou joint est bloqué dans les deux listes.
  (memo as Record<string, unknown>).contactLie = apporteur && waLiee ? waLiee.id : null;
  if (CONTACTS_NOMMES.includes(typeLu) && waLue && waLue.nom) ajouterNoms(memo, [{ conversation: waLue.id, nom: String(waLue.nom) }]);
  // Revue de sécurité de la PR 300 : une conversation reliée à une fiche partenaire sans type nommé (nom saisi par l'équipe, migration 70)
  // garde son nom bloqué vers un client, comme un contact typé.
  if (!CONTACTS_NOMMES.includes(typeLu) && waLue && waLue.partenaire_id && waLue.nom) ajouterNoms(memo, [{ conversation: waLue.id, nom: String(waLue.nom) }]);
  // Les lectures de la boîte des échanges précédents (montants internes et noms lus), avant leur retrait pour Claude.
  retenirLectures(gardes, memo);
  // Le prix du client non corrigé par Nani (revue de la PR 307) : calculé ici, à chaque échange, sur les 60 derniers messages de la
  // conversation WhatsApp liée, lus en base avec la session, dans l'ordre d'envoi. Jamais du bloc joint ni de lire_conversation : une
  // correction faite ensuite dans WhatsApp retire le prix au prochain échange. Une lecture en échec ne valide rien.
  // Le message automatique de nuit (migration 132) ne valide aucun prix : il n'est pas de Nani (montantsClientValides l'écarte).
  if (waLue && clientConfirme(waLue)) {
    const lusWa = await avecAutomatique((cols) => sb.from("whatsapp_messages").select(cols).eq("conversation_id", waLue.id).neq("type", "non_transmis").order("envoye_le", { ascending: false }).order("id", { ascending: false }).limit(MESSAGES_PRIX_CLIENT), "id, sens, origine, type, texte, medias, envoye_le, modifie_le, supprime_le");
    if (!lusWa.error) memo.clientValides = prixClientValides([...(lusWa.data || [])].reverse(), waLue);
  }
  // Les nets du catalogue de l'entreprise (des deux en espace unifié), chacun avec son service, lus avec la clé de service comme la boîte
  // (whatsapp/reponse.ts) : seulement pour le contrôle de la réponse. Ceux des services de la demande en cours (rendus par un outil de la
  // conversation, ou du dossier relié) bloquent (montant_interne) ; ceux des autres services avertissent (montant_egal_net, faux blocage du
  // 21.11.2026). Ils ne vont que dans memo.nets : ni dans les consignes, ni dans les messages, ni dans un résultat d'outil, ni dans le flux
  // vers l'écran (un test le vérifie). Un net égal à un prix de vente rendu par un outil reste permis.
  memo.nets = lusNets.nets;
  (memo as Record<string, unknown>).lieuxMaps = maps.lieux;
  // Nets illisibles : la réponse au client ne se copie pas (controle_impossible, outils.js).
  memo.controleImpossible = lusNets.erreur;
  // Le dossier relié : ses services (leurs nets bloquent), ses nets, marges et commissions (bloquent aussi).
  // Le dossier de la conversation de l'Assistant et celui de la conversation WhatsApp liée (revue de sécurité de la PR 306).
  const relie = await dossierPourControle(admin, conv!.dossier_id, idsEntites);
  const relieWa = waLue && waLue.dossier_id && waLue.dossier_id !== conv!.dossier_id ? await dossierPourControle(admin, waLue.dossier_id, idsEntites) : null;
  memo.servicesEnCours = new Set([...relie.services, ...(relieWa?.services ?? [])]);
  for (const n of [...relie.internes, ...(relieWa?.internes ?? [])]) memo.internes.add(n);
  // Ses prix de vente : seuls, avec ceux des services rendus, à lever un montant interne (outils.js, proposer_reponse).
  memo.ventesDossier = [...relie.ventes, ...(relieWa?.ventes ?? [])];
  // Les pièces jointes que l'agent peut citer (proposer_import_brochure) et les droits de la personne (l'import demande « partenaires.ecrire »
  // et « partenaires.prix »).
  // historique, entreprise : pour les cartes « reglage » et « amelioration » (ameliorer.js). L'historique est le tableau que l'échange
  // complète en place : une pièce jointe ou un nom de client vus plus tôt dans la conversation y sont.
  // Espace unifié : entites et permissionsPar (unifie.js). ctx.permissions reste celles de l'entreprise active (import de brochure, réglages).
  // La conversation WhatsApp liée où la personne écrit (waLiee) et dont le contact n'est pas un apporteur : son numéro complet va sur la carte
  // « dossier » (whatsapp.js, telephoneDeCarte), jamais une forme raccourcie par le modèle (26.11.2026).
  // Seulement un contact de client (telephoneDeConversation, relecture de la PR 355) : ni partenaire, ni apporteur, ni contact personnel.
  const telephoneWa = waLiee && !contactApporteur(waLiee) ? telephoneDeConversation(waLiee) : "";
  // Hors de l'organisation éditrice, pas de demande d'amélioration de l'outil (issue publique chez l'éditeur) : boucle.js la retire.
  if (!editriceLue.ok) console.error("agent : organisation éditrice", editriceLue.erreur);
  const editrice = estEditriceLue(ent.data?.organisation_id || null, editriceLue);
  // AS-11 : la langue de l'écran de la personne (envoyée par l'écran) ; les messages au client gardent leur propre règle. AS-01 : hors
  // organisation éditrice, les consignes (prompt.js, lot L5) parlent encore des demandes d'amélioration : une ligne dit qu'il n'y en a pas.
  const contexteEcran = contexte + ligneLangue(demande.langue) + (editrice ? AMELIORATION_PAR_SIGNALER : SANS_AMELIORATION);
  // Les problèmes de l'Assistant (migration 290, incidents.js) : notés avec la session de la personne. Sans la migration : rien, et
  // l'outil le dit. Jamais bloquant.
  const noterProbleme = async ({ source, message: dit, constat }: { source: string; message: string; constat: string }) => {
    const r = await sb.rpc("noter_incident_assistant", { p_conversation: conv!.id, p_source: source, p_message: String(dit || "").slice(0, 2000), p_constat: String(constat || "").slice(0, 1200) });
    if (r.error && !/noter_incident_assistant|PGRST202|42883/.test(`${r.error.code} ${r.error.message}`)) console.error("agent : problème non noté", r.error.message);
    return r.error ? null : r.data;
  };
  // Les procédures de l'entreprise (lot C, procedures.js), lues avec la session ; null tant que la migration 310 n'est pas passée.
  const procedures = await lireProcedures(sb, idsEntites);
  const ctx = { itineraire, editrice, historique: messages, entreprise: ent.data?.nom || "", lecture: true, lieeWhatsApp, lireTable: creerLireTable(sb), ...(procedures ? { procedures } : {}), fichiers: fichiersConv.map((f) => ({ id: f.id, nom: f.nom, media_type: f.media_type })), permissions: perms.data || [], ...(unifie ? { entites: unifie.entites, permissionsPar: unifie.permissionsPar } : {}), charger, chercherClients, dossierPour, parRef, hotelsPour, clientParRef, ...(whatsapp ? { whatsapp } : {}), ...(banque ? { banque } : {}), ...(compta ? { compta } : {}), ...(banque || compta ? { reserver, droitsStricts: () => droitsStricts!() } : {}), ...(apporteur ? { apporteur } : {}), servicesDuJour, entiteId, vouchers, aujourdhui, reglages, ors, simule: simules ? tempsSimule : null, estimerWeb, situerWeb, notes, moteur, lieuxMaps, maintenant: () => Date.now(), ...(telephoneWa ? { telephoneWa } : {}), ...(conversationAutreEntreprise ? { conversationAutreEntreprise } : {}), demandePersonne: typeof demande.texte === "string" ? demande.texte.slice(0, LONGUEUR_MAX) : "", ...(memoireOn && ecranMontreSouvenir(demande) ? { retenir: retenirAvec(sb, { entiteId, entites: idsEntites, conversationId: conv!.id, nets: lusNets }) } : {}), ...(memoireOn ? { souvenirsClients: souvenirsAvec(sb, { entites: idsEntites, nets: lusNets, choisir: souvenirsPourClient }) } : {}), noterProbleme };
  const modele = Deno.env.get("AGENT_MODELE") || MODELE_DEFAUT;
  // Avant de répondre (10.12.2026) : ce que chaque carte créera (simulation.js, les calculs de l'écran) et les contrôles (controles.js).
  Object.assign(ctx, { controles: true, simuler: simulateurDe({ charger, reglagesDe: (id: string) => (id === entiteId ? reglages : reglagesAutre), entiteId }) });
  // La relecture d'une carte par un second modèle (relecture.js) ; « aucun » l'éteint.
  const modeleRelecture = Deno.env.get("AGENT_MODELE_RELECTURE") || MODELE_RELECTURE_DEFAUT;

  const debut = Date.now();
  const flux = new TransformStream<Uint8Array, Uint8Array>();
  const ecrivain = flux.writable.getWriter();
  const enc = new TextEncoder();
  // Jamais attendu (29.11.2026) : un navigateur encore connecté qui ne lit plus (iPhone en veille, onglet gelé) ne bloque plus l'échange sur
  // la contre-pression du flux ; les morceaux attendent dans la file, ou se perdent si l'écran est parti. L'échange, lui, va au bout.
  const envoyer = (ev: Record<string, unknown>) => {
    if (ev.t === "etape") noterEtape(String(ev.outil || ""));
    ecrivain.write(enc.encode(`${JSON.stringify(ev)}\n`)).catch(() => {});
    return Promise.resolve();
  };
  // L'étape en cours notée en base (migration 140, noter_agent_etape) : un écran qui revient, un autre onglet ou l'autre appareil la voient
  // (« Je calcule les horaires de la course… ») ; la prise de la conversation se renouvelle à chaque étape, une longue réponse ne la perd
  // pas au bout de 3 minutes. Sans la migration, rien ne change. Une écriture à la fois, la dernière étape gagne.
  let etapeEnVol: Promise<unknown> | null = null;
  let etapeSuivante: string | null = null;
  const noterEtape = (outil: string) => {
    if (!verrou) return;
    etapeSuivante = outil;
    if (etapeEnVol) return;
    const ecrire = async () => {
      while (etapeSuivante !== null && verrou) {
        const e = etapeSuivante;
        etapeSuivante = null;
        const r = await sb.rpc("noter_agent_etape", { p_conversation: verrou.id, p_jeton: verrou.jeton, p_etape: e.slice(0, 60) });
        if (r.error && !/noter_agent_etape|PGRST202|42883/.test(`${r.error.code} ${r.error.message}`)) console.error("agent : étape", r.error.message);
      }
      etapeEnVol = null;
    };
    etapeEnVol = ecrire();
  };

  // Ajoute un message à l'historique et à la base (avec la session de la personne). Un échec d'écriture arrête l'échange : sans historique
  // complet, la conversation ne pourrait pas reprendre.
  // `pourClaude` : ce qui part à l'appel quand il diffère de ce qui est gardé (les blocs « fichier » deviennent des images et des documents).
  // `envoi` : l'identifiant d'envoi du message de la personne (migration 141, unique par conversation) ; sans la colonne, gardé sans lui.
  const garder = async (role: "user" | "assistant", contenu: unknown, pourClaude: unknown = contenu, envoi: string | null = null) => {
    messages.push({ role, content: pourClaude });
    // Banque (banque-lecture.js) : la base ne garde pas le résultat brut d'un outil de la Banque (le fil se relit par l'équipe, sans purge).
    if (role === "user") contenu = contenuSansLecturesBanque(contenu, messages);
    let { error } = await sb.from("agent_messages").insert({ conversation_id: conv!.id, role, contenu, ...(envoi ? { envoi_id: envoi } : {}) });
    if (error && envoi && /envoi_id/.test(error.message || "") && /column|schema cache/i.test(error.message || "")) ({ error } = await sb.from("agent_messages").insert({ conversation_id: conv!.id, role, contenu }));
    if (error) throw new Error(`message non enregistré : ${error.message}`);
  };

  // Fin de la réponse : un seul point de passage, appelé une fois, quel que soit le chemin (fin, panne, limite de durée, arrêt demandé).
  // 1. La pastille de la personne (migration 143), avec la clé de service : personne ne l'écrit depuis l'écran (R372-04).
  // 2. La notification du socle (PR 382, migration 177) : notifier(), type assistant.reponse_terminee, la personne de la session pour cible,
  //    une clé unique par réponse. Sans le socle (fonction absente) : rien, sans erreur. Jamais de push depuis ici : le socle décide.
  let statutFin = "echec";
  let finSignalee = false;
  const absente = (e: { code?: string; message?: string } | null | undefined) => !!e && (e.code === "PGRST202" || e.code === "42883" || /Could not find the function|does not exist/i.test(e.message || ""));
  const signalerFin = (resultat: string) => {
    if (finSignalee || !conv) return Promise.resolve();
    finSignalee = true;
    const r = resultatFin(resultat);
    const pastille = Promise.resolve(admin.rpc("assistant_signaler_fin", { p_conversation: conv.id, p_user: userId, p_resultat: r })).then(
      (x: { error?: { code?: string; message?: string } | null }) => void (x && x.error && !absente(x.error) && console.error("agent : pastille de fin", x.error.message)),
      () => {}
    );
    const org = ent.data?.organisation_id || null;
    const avis = org
      ? Promise.resolve(admin.rpc("notifier", { p_org: org, p_type: "assistant.reponse_terminee", p_cible: { personnes: [userId] }, p_donnees: donneesFin({ conversationId: conv.id, entiteId, resultat: r }), p_cle_unique: `assistant.reponse_terminee:${conv.id}:${debutRequete}` })).then(
          (x: { error?: { code?: string; message?: string } | null }) => void (x && x.error && !absente(x.error) && console.error("agent : notification de fin", x.error.message)),
          () => {}
        )
      : Promise.resolve();
    return Promise.all([pastille, avis]);
  };
  // La ligne du journal rend la place du quota. Tant qu'elle n'est pas écrite (panne avant, base qui la refuse), la place est rendue à la
  // sortie : jamais en plus d'une ligne écrite, qui rendrait alors la place d'un autre échange de la personne.
  let journalEcrit = false;
  const echange = async () => {
    let statut = "ok";
    let dernierTexte = "";
    let motifErreur = "";
    try {
      await envoyer({ t: "conversation", id: conv!.id, titre: conv!.titre, dossier_id: conv!.dossier_id, ...(waId && waEcrit ? { whatsapp_conversation_id: waId } : {}), ...(remplace ? { remplace, whatsapp_conversation_id: conv!.whatsapp_conversation_id } : {}) });
      const contenuPersonne = [...blocsNouveaux, ...(message ? [{ type: "text", text: message }] : [])];
      // Une reprise repart de l'historique gardé : le message de la personne y est déjà (reprise.js).
      if (!reprise) await garder("user", contenuPersonne, contenuPourClaude(contenuPersonne, donnees), envoiId);
      // Un désaccord clair dans une discussion qui a une carte : noté avant que le modèle réponde, la carte contestée est encore la dernière.
      if (!reprise && conversationId && desaccordClair(demande.texte)) await noterProbleme({ source: "desaccord", message: demande.texte, constat: "" });
      noterEtape("reflechir");
      const garderCarte = async (carte: { genre: string; titre: string; donnees: unknown; avertissements?: string[] }) => {
        const c = await sb.from("agent_cartes").insert({ conversation_id: conv!.id, genre: carte.genre, titre: carte.titre, donnees: carte.donnees, avertissements: carte.avertissements || [] }).select("id, genre, titre, donnees, avertissements, statut, cree_le").single();
        return c.error ? null : c.data;
      };
      // Couper proprement avant la limite de la fonction (150 s en offre gratuite, 400 s en payante) : 135 s par défaut, réglable.
      const limiteMur = Number(Deno.env.get("AGENT_LIMITE_MUR_MS")) || 135_000;
      // L'arrêt demandé (migration 144) : lu au plus toutes les 1,5 s, sur le jeton de cette réponse.
      let arretLu = 0;
      let arretDemande = false;
      const arret = async () => {
        if (arretDemande || !verrou || Date.now() - arretLu < 1500) return arretDemande;
        arretLu = Date.now();
        const a = await sb.from("agent_arrets").select("jeton").eq("jeton", verrou.jeton).maybeSingle();
        arretDemande = !a.error && !!a.data;
        return arretDemande;
      };
      // « Qui part demain ? » (refonte du 06.12.2026, tâche 5) : une demande de quelques mots que l'Assistant n'a rien à comprendre ni à calculer. Pas d'appel au
      // modèle (ni attente, ni coût) : la carte « rappels » dit la date, l'écran montre le Point du soir de ce jour-là et y mène. Seulement un message tapé, sans
      // pièce jointe, sans conversation WhatsApp jointe, hors reprise, pour qui peut écrire des dossiers (comme les outils de groupe), et seulement si l'Assistant n'attend pas une réponse à sa dernière question ; le reste va au modèle.
      const raccourci = !reprise && !waId && !blocsNouveaux.length && droits.includes("dossiers.ecrire") && !questionOuverte(messages.slice(0, -1)) ? raccourciDe(message) : null;
      if (raccourci) {
        const phrase = demande.langue === "en" ? "Here is who leaves tomorrow. The Evening check sends the reminders." : "Voici ce qui part demain. Le Point du soir envoie les rappels.";
        await envoyer({ t: "texte", delta: phrase });
        await garder("assistant", [{ type: "text", text: phrase }]);
        const c = await garderCarte(carteRappels({ titre: demande.langue === "en" ? "Tomorrow's departures" : "Départs de demain", date: jourSuivant(aujourdhui) }));
        if (c) {
          await envoyer({ t: "carte", carte: c });
          dernierTexte = phrase;
        } else {
          statut = "erreur";
          await envoyer({ t: "erreur", erreur: "indisponible" });
        }
      } else {
        // La relecture compte dans le plafond du mois : plus rien à dépenser, pas de relecture (la carte part quand même).
        const peutPayer = (faits: { usage: Record<string, unknown>; modele: string }[]) => !etatBudget({ cout: (Number(place.cout) || 0) + coutEchange(faits), plafond: Number(place.plafond), seuil: Number(place.seuil) || undefined }).atteint;
        const relecture = modeleRelecture === "aucun" ? null : { modele: modeleRelecture, peutPayer };
        const r = await tourner({ anthropic, modele, systeme, appris, contexte: contexteEcran, messages, ctx, memo, garder, garderCarte, envoyer, appels, debut, arret, limiteMur, relecture });
        statut = r.statut;
        dernierTexte = r.dernierTexte;
      }
    } catch (err) {
      // Crédit d'Anthropic épuisé (HTTP 402, « billing_error ») : un message clair à l'écran et une alerte aux administratrices.
      if (estCreditEpuise(err)) statut = "credit_epuise";
      else if (err instanceof Anthropic.RateLimitError || estSurcharge(err)) statut = "occupe";
      else if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) statut = "cle_refusee";
      else if (err instanceof Anthropic.APIError) statut = "erreur_api";
      else statut = "erreur";
      // Le motif d'un refus d'Anthropic (« tools.3.input_schema: … ») : aucune donnée de client, seulement la forme de la requête. Il va à
      // l'écran et au journal (statut « erreur_api_400 »), pour qu'une panne se diagnostique sans lire les journaux de la fonction.
      const code = err instanceof Anthropic.APIError && err.status ? `_${err.status}` : "";
      if (statut === "erreur_api") statut = `erreur_api${code}`;
      const detail = err instanceof Error ? err.message.replace(/\s+/g, " ").slice(0, 300) : "";
      console.error("agent :", statut, detail);
      if (statut.startsWith("erreur")) motifErreur = detail;
      await envoyer({ t: "erreur", erreur: statut === "credit_epuise" ? "credit_epuise" : statut === "occupe" ? "occupe" : statut === "cle_refusee" ? "non_configure" : "indisponible", ...(statut.startsWith("erreur") && detail ? { detail } : {}) });
    }
    // Après une panne, l'aperçu de la conversation dit son motif (le prochain échange réussi le remplace).
    await sb.from("agent_conversations").update({ maj_le: new Date().toISOString(), apercu: (motifErreur ? `Erreur : ${motifErreur}` : dernierTexte || message).replace(/\s+/g, " ").slice(0, 200) }).eq("id", conv!.id);
    // La conversation est rendue (migration 133) : l'autre écran, prévenu en temps réel, peut y écrire.
    await liberer();
    statutFin = statut;
    await signalerFin(statutFin);
    const ligne = ligneJournal({ userId, entiteId, statut, appels, dureeMs: Date.now() - debut });
    const { error: errJ } = await admin.from("assistant_journal").insert(ligne);
    if (errJ) {
      console.error("journal de l'agent non écrit :", errJ.message);
      await libererQuota(admin, place.reservation);
    } else journalEcrit = true;
    // Seuil d'alerte passé avec cet échange (ou crédit épuisé) : la fonction « rappels » prévient, une fois par alerte, en tâche de fond.
    if (statut === "credit_epuise") alerterEnFond({ credit_epuise: true });
    else if (etatBudget({ cout: (Number(place.cout) || 0) + (Number(ligne.cout_estime_usd) || 0), plafond: Number(place.plafond), seuil: Number(place.seuil) || undefined }).alerte && alerteAPropos(optionAssistant.organisation)) alerterEnFond({});
    // Le coût et le modèle ne partent à l'écran que dans une organisation qui voit ses dollars (lot L9).
    await envoyer({ t: "fin", statut, ...(place.dollars === true ? { cout_usd: ligne.cout_estime_usd, modele: ligne.modele } : {}) });
  };
  // La limite de durée de la fonction atteinte (150 s en offre gratuite, 400 s en payante : docs Supabase « Limits ») : le runtime prévient
  // par « beforeunload » avant d'arrêter. La conversation est rendue et l'aperçu dit l'échec : jamais une conversation « occupée » sans fin,
  // et l'écran propose « Relancer » (le message est gardé).
  // Le contrôle du quota juste avant le premier appel au modèle (lot L9) : une place réservée, rendue par la ligne du journal de l'échange.
  // Refusée (au bord du plafond, autant d'échanges passent que la place restante contient d'estimations, puis plus aucun) : la conversation
  // est rendue, rien n'est journalisé.
  const place = await reserverQuota(admin, { org: optionAssistant.organisation, famille: "agent", userId });
  if (!place.ok) {
    if (place.raison === "quota_atteint" && alerteAPropos(optionAssistant.organisation)) alerterEnFond({});
    const refus = refusQuota(place);
    return repondre(refus.corps, refus.statut);
  }
  // R399-02 : ses échanges en cours comptent dans sa limite du jour (deux onglets lancés ensemble ne la dépassent pas).
  if (depasseLimiteDuJour(place, echanges.count, limiteRetenue(quota, "agent_limite_jour", LIMITE_JOUR_DEFAUT))) {
    await libererQuota(admin, place.reservation);
    return repondre({ erreur: "limite_du_jour", limite: limiteRetenue(quota, "agent_limite_jour", LIMITE_JOUR_DEFAUT) }, 429);
  }
  const surArret = () => {
    if (!verrou) return;
    // R372-06 : l'appel arrêté par la limite compte aussi dans le journal (et le plafond du mois).
    const ligneArret = ligneJournal({ userId, entiteId, statut: "trop_long", appels, dureeMs: Date.now() - debut });
    enFond(Promise.all([sb.from("agent_conversations").update({ maj_le: new Date().toISOString(), apercu: "Erreur : réponse arrêtée par la limite de durée, à relancer." }).eq("id", conv!.id), liberer(), signalerFin("trop_long"), admin.from("assistant_journal").insert(ligneArret).then((r: { error: unknown }) => (r.error ? libererQuota(admin, place.reservation) : void (journalEcrit = true)))]).catch(() => {}));
  };
  try {
    globalThis.addEventListener("beforeunload", surArret);
  } catch {
    // Hors de Supabase (essais) : rien à écouter.
  }
  // Le verrou est rendu quoi qu'il arrive à la fin de l'échange (point 4), et le flux se ferme. L'échange tourne en tâche de fond gardée en vie
  // par le runtime (enFond) : un écran parti ne l'arrête pas.
  enFond((async () => {
    try {
      await echange();
    } catch (err) {
      console.error("agent : fin d'échange", err instanceof Error ? err.message.replace(/\s+/g, " ").slice(0, 300) : "inconnue");
      await signalerFin("echec");
      if (!journalEcrit) await libererQuota(admin, place.reservation).catch(() => {});
    } finally {
      if (etapeEnVol) await etapeEnVol.catch(() => {});
      await liberer().catch(() => {});
      try {
        globalThis.removeEventListener("beforeunload", surArret);
      } catch {
        // rien à retirer
      }
      // Pas attendu : un navigateur connecté qui ne lit plus (veille) garderait la tâche de fond en vie jusqu'à la limite de la fonction.
      ecrivain.close().catch(() => {});
    }
  })());

  return new Response(flux.readable, { headers: { ...entetes(req, "application/x-ndjson; charset=utf-8"), "Cache-Control": "no-store" } });
}
