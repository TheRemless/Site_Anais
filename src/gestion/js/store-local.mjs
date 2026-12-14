// Stockage de démonstration : tout reste dans le navigateur (localStorage), rien n'est envoyé.
// Il reproduit les droits de la vraie base : l'utilisateur de démo ne reçoit que ce que son rôle lui montre.
import { refusDevise, deviseDuDossier } from "./devise-paiements-calc.mjs";
import { commissionPrevue } from "./operations-calc.mjs";
import { methodesFiche } from "./store-local-fiche.mjs";
import { contexteDe, jourLocal as jourLocalDe } from "./defauts-organisation.mjs";
import { ecrituresPaiement, ecrituresAnnulation, ecrituresReponseSortie } from "./paiements-partenaire-calc.mjs";
import { aujourdhui, ajouterJours, totalDossier, sommePaiements, montantSurPlace, numeroVolTape } from "./calc.mjs";
import { uid, completerReglages } from "./defauts.mjs";
import { nettoyerSaisie } from "./essai-calc.mjs";
import { HEURES_LIEN } from "./compte-calc.mjs";
import { permissionsDans, voitTout } from "./droits.mjs";
import { voitEquipe, reponseEnCours } from "./agent-equipe-calc.mjs";
import { analyserLocal, faitsLocal } from "./analyses.mjs";
import { tr, langueActive } from "./i18n.mjs";
import { aPreparerLocal, emettreLocal, envoyerLocal, calculLocal, annulerLocal, facturesVisibles, venteConvertieLocale } from "./fiduciaire-local.mjs";
import { releveLignesLocales, relevesListe as relevesListeLocal, preparerReleveLocal, envoyerRelevesLocal, retirerEnvoiLocal, noterTelechargementLocal } from "./releves-local.mjs";
import { calculerNets, suiviDeclencheur, lignesOptionChangees, suivreNetsReservation, suivreNetsDocument } from "./nets-base-local.mjs";
import { imputationDossier } from "./operations-calc.mjs";
import { accesLocal, coursesLocales, saisieLocale } from "./courses-partenaire-calc.mjs";
import { corrigerLocal } from "./encaisser-calc.mjs";
import { demandesDemo, bandeauxDemo, demandesWhatsAppDemo } from "./demo-site.mjs";
import { donneesDemoAgence, ORG_AGENCE } from "./demo-agence.mjs";
import { avecNomsLies } from "./partage-clients-calc.mjs";
import { journalAssistantDemo } from "./demo-assistant.mjs";
import { memoireLocale, souvenirDemande, souvenirsDemo } from "./memoire-local.mjs";
import { procedureDemandee, proceduresDemo, proceduresLocales } from "./procedures-local.mjs";
import { salairesLocaux, salairesDemo } from "./salaires-local.mjs";
import { effacementLocal } from "./effacement-local.mjs";
import { memoireAllumee } from "./agent-memoire.mjs";
import { whatsappDemo, conversationJade, numeroDemo } from "./demo-whatsapp.mjs";
import { conversationPhotos, imagePhotoDemo } from "./demo-photos.mjs";
// Vocal de la démonstration (WA-23) : deux secondes de son fabriquées en WAV, sans fichier ni réseau.
let vocalDemoUrl = null;
function vocalDemo() {
  if (vocalDemoUrl) return vocalDemoUrl;
  const taux = 8000;
  const n = taux * 2;
  const octets = new Uint8Array(44 + n);
  const vue = new DataView(octets.buffer);
  const ecrire = (i, t) => [...t].forEach((c, k) => (octets[i + k] = c.charCodeAt(0)));
  ecrire(0, "RIFF");
  vue.setUint32(4, 36 + n, true);
  ecrire(8, "WAVEfmt ");
  vue.setUint32(16, 16, true);
  vue.setUint16(20, 1, true);
  vue.setUint16(22, 1, true);
  vue.setUint32(24, taux, true);
  vue.setUint32(28, taux, true);
  vue.setUint16(32, 1, true);
  vue.setUint16(34, 8, true);
  ecrire(36, "data");
  vue.setUint32(40, n, true);
  for (let i = 0; i < n; i++) octets[44 + i] = 128 + Math.round(40 * Math.sin((2 * Math.PI * 330 * i) / taux) * Math.min(1, (n - i) / 800, i / 800));
  let binaire = "";
  for (const o of octets) binaire += String.fromCharCode(o);
  vocalDemoUrl = `data:audio/wav;base64,${btoa(binaire)}`;
  return vocalDemoUrl;
}
import { conversationPret } from "./demo-pret.mjs";
import { conversationTypeDeduit } from "./demo-type-contact.mjs";
import { etapeManuelleLocale, faitsDemo } from "./demo-etapes.mjs";
import { marqueUnifiee, partageReciproque, partageClientsPermisUnifie, doublonsLocaux, peutFusionnerPaire } from "./espace-unifie-calc.mjs";
import { lecteurWhatsApp, apercuDepuisMessages, nettoyerNom } from "./whatsapp-calc.mjs";
import { avantCurseur, ordreMessages } from "./whatsapp-direct-calc.mjs";
import { estApporteur, estTypeStocke } from "./apporteurs-calc.mjs";
import { lireReglageNuit } from "./whatsapp-nuit-calc.mjs";
import { refusLienDemande, refusDelier, liaisonApresDemande, conversationsDuNumero, telephonesDuDossier } from "./demandes-whatsapp-calc.mjs";
import { refusRouvrir } from "./demandes-site-suite-calc.mjs";
// Import de tableurs et champs propres (29.11.2026) : les règles de la base, rejouées sur les données de la démo.
import { importerLocal, annulerLocal as annulerImportLocal, droitImport } from "./import-calc.mjs";
import { comptaRepondreLocal, partDisparue } from "./compta-local.mjs";
import { methodesBanque, TABLES_BANQUE } from "./banque-local.mjs";
import { methodesCorrections } from "./store-local-corrections.mjs";
import { banqueDemo } from "./banque-demo.mjs";
import { contenuSansLecturesBanque, droitsAReserver } from "./agent-banque-lecture.mjs";
// Les outils d'argent de la démonstration, importés avec elle : un import à la demande de plus découpait le code du démarrage en morceaux
// (budget « fichiers annoncés »). Ce fichier n'est chargé qu'en mode démonstration.
import { questionBanque, sourceBanqueDemo, repondreBanqueDemo } from "./agent-banque-demo.mjs";
import { questionCompta, sourceComptaDemo, repondreComptaDemo } from "./agent-compta-demo.mjs";
import { repondreArgentDemo } from "./agent-argent-demo.mjs";
import { agentArgentLocal } from "./agent-argent-local.mjs";
import { agentAnnulationLocal, agentAnnulationMessageLocal, agentNoterDefaireLocal, agentMarquerDefaitLocal } from "./agent-annulation-local.mjs";
import { agentCorrectionLocal, agentFusionLocal } from "./agent-corrections-local.mjs";
import { questionsDemo } from "./demo-questions.mjs";
import { erreursDefinition } from "./champs-calc.mjs";
import { desaccordClair } from "./agent-incidents.mjs";
import { noterIncidentLocal, incidentsLocaux, noterEtatLocal, supprimerIncidentLocal } from "./incidents-local.mjs";

// v13 (lot D, 17.11.2026) : rôle Administrateur calculé (tous_droits), droit « partenaires.prix », historique des réglages.
// /gestion/?demo=agence (19.11.2026) : la démo des prospects, une agence fictive sans rien de Koh Lanta (demo-agence.mjs), gardée à part.
const AGENCE = typeof location !== "undefined" && new URLSearchParams(location.search).get("demo") === "agence";
const CLE = AGENCE ? "gestion-demo-agence-v2" : "gestion-zwald-demo-v13";
const CLE_UTILISATEUR = AGENCE ? "gestion-demo-agence-utilisateur" : "gestion-zwald-demo-utilisateur";
// La démo d'Anaïs (lot L3) n'est chargée qu'en ?demo : la démo des prospects ne télécharge rien de Zwald.
const { donneesDemo, repriseZwald } = AGENCE ? { donneesDemo: null, repriseZwald: null } : await import("./demo-anais.mjs");
// Tables dont chaque modification pose une nouvelle version (comme le déclencheur tenir_a_jour de la base).
const VERSIONNEES = ["clients", "documents", "reservations", "partenaires", "prestations", "dossiers", "paiements", "taches", "demandes_site", "bandeaux_site", "whatsapp_conversations"];
// Boîte WhatsApp (migrations 58 et 59) : la démo des prospects n'en a pas, comme une agence qui n'a pas relié son numéro.
const TABLES_WHATSAPP_DEMO = ["whatsapp_conversations", "whatsapp_messages", "whatsapp_propositions", "whatsapp_reglages", "whatsapp_compte_entites", "whatsapp_comptes"];
const TABLES = ["clients", "dossiers", "documents", "paiements", "catalogue", "taches", "partenaires", "partenaires_prives", "prestations", "prestations_nets", "trajets", "trajets_nets", "reservations", "reservations_nets", "demandes_site", "bandeaux_site"];
const PARTENAIRES_PUBLIC = ["partenaires", "prestations", "trajets"];
const PARTENAIRES_NETS = ["partenaires_prives", "prestations_nets", "trajets_nets", "reservations_nets"];
const LIMITE_DEMO = 1.5 * 1024 * 1024;
const ORG_DEMO = "demo-organisation";

export function creer() {
  let data;
  // Entreprises du numéro de la démo (lot L10, comme whatsapp_compte_entites) : leur clé dans les données de la boîte, sinon null.
  const marqueLocale = (e) => {
    const l = e && ((data && data.whatsapp_compte_entites) || []).find((x) => x.entite_id === e.id);
    return l ? l.cle || e.slug || null : null;
  };
  let utilisateur;
  const charge = () => {
    try {
      data = JSON.parse(localStorage.getItem(CLE));
    } catch {
      data = null;
    }
    // Une démo neuve est gardée tout de suite : un second onglet de ce navigateur ouvre la même (sinon il en créerait une autre, aux autres identifiants).
    const neuve = !data;
    if (!data) data = AGENCE ? donneesDemoAgence(aujourdhui(), ajouterJours) : donneesDemo(aujourdhui(), ajouterJours);
    // Demandes et bandeau du site : posés aussi dans une démo déjà enregistrée dans ce navigateur (créée avant la migration 30).
    if (!data.demandes_site) data.demandes_site = demandesDemo({ entites: data.entites, ajd: aujourdhui(), ajouterJours, uid });
    if (!data.bandeaux_site) data.bandeaux_site = bandeauxDemo({ entites: data.entites, ajd: aujourdhui(), uid });
    for (const t of TABLES) data[t] = data[t] || [];
    data.fiduciaire_factures = data.fiduciaire_factures || [];
    data.fiduciaire_releves = data.fiduciaire_releves || [];
    // Prix du site (migration 330) : Excursions et Taxi de la démo publient leurs prix sur un site imaginaire, jamais l'agence des prospects.
    if (!AGENCE) for (const e of data.entites) if (e.prix_du_site === undefined && ["excursions", "taxi"].includes(e.slug)) e.prix_du_site = true;
    // Partenaire chauffeur (migration 115) : posé aussi dans une démo déjà enregistrée, sur le premier partenaire d'une entreprise en mode taxi.
    if (!data.partenaires_acces) {
      data.partenaires_acces = [];
      const taxi = data.entites.find((e) => (data.reglages[e.id] || {}).fonctionnement === "taxi");
      const p = taxi && data.partenaires.find((x) => x.entite_id === taxi.id);
      if (p && !AGENCE) {
        const profil = { user_id: uid(), email: "chauffeur@demo.local", nom: "Partenaire chauffeur démo (ses courses)", super_admin: false, actif: true };
        data.profils.push(profil);
        data.partenaires_acces.push({ user_id: profil.user_id, partenaire_id: p.id, created_at: aujourdhui() });
      }
    }
    // Hôtels situés (migration 48), comme la base : une ligne par hôtel et par entreprise.
    data.hotels_lieux = data.hotels_lieux || [];
    // Conversations de l'agent (migration 52), comme la base : à la personne qui les ouvre.
    data.agent_conversations = data.agent_conversations || [];
    data.agent_messages = data.agent_messages || [];
    data.agent_cartes = data.agent_cartes || [];
    // Pièces jointes (migration 55) : en démonstration, seulement leur nom et leur type (le navigateur ne garde pas les fichiers).
    data.agent_fichiers = data.agent_fichiers || [];
    data.ameliorations = data.ameliorations || [];
    data.temps_trajets = data.temps_trajets || [];
    data.liaisons_ferry = data.liaisons_ferry || [];
    // Corbeille des documents et compteurs de numéros, comme la base (migration 34). L'acompte figé du dossier existe comme colonne.
    data.corbeille_documents = data.corbeille_documents || [];
    data.compteurs_ref = data.compteurs_ref || {};
    // Historique des réglages (migration 38), comme la base : la version remplacée à chaque enregistrement, 60 au plus par entreprise.
    data.reglages_historique = data.reglages_historique || [];
    for (const d of data.dossiers || []) if (!("acompte_pct" in d)) d.acompte_pct = null;
    // Nets de démo d'avant le calcul par la base (17.11.2026, D2) : ils comptent comme calculés, pour suivre un enfant ajouté ou un tarif changé.
    for (const n of data.reservations_nets) {
      if (!("net_prevu_auto" in n)) n.net_prevu_auto = n.net_prevu ?? null;
      if (!("commission_prevue_auto" in n)) n.commission_prevue_auto = n.commission_prevue ?? null;
    }
    // Organisations (migration 42) et éditeur du logiciel (migration 45) : posés aussi dans une démo déjà enregistrée dans ce navigateur.
    if (!data.organisations) data.organisations = [{ id: ORG_DEMO, nom: "Organisation démo", fuseau: "Asia/Bangkok", langue: "en", statut: "actif", options: [], created_at: aujourdhui() }];
    // Contexte d'organisation (migration 157) : les colonnes existent dans la démo comme en base. L'organisation de démo garde la Thaïlande,
    // l'indicatif +66 et le format suisse (sa reprise) ; l'agence neutre et les organisations créées en démo n'ont rien (défaut neutre).
    for (const o of data.organisations) if (!("pays" in o)) Object.assign(o, o.id === ORG_DEMO && !AGENCE ? { pays: "TH", indicatif: "+66", locale: "fr-CH", devise: null } : { pays: null, indicatif: null, locale: null, devise: null });
    for (const e of data.entites) if (!e.organisation_id) e.organisation_id = ORG_DEMO;
    // Reprise de la migration 171 (lot L3), comme en base : les entreprises de l'organisation de démo gardent les valeurs d'avant le lot,
    // aussi dans une démo déjà enregistrée dans ce navigateur. Une entreprise créée pour un autre client n'est pas touchée.
    // Une seule fois, comme la migration : une entreprise créée ensuite dans la démo part des valeurs neutres.
    if (repriseZwald && !data.reprise_l3) {
      for (const e of data.entites) if (e.organisation_id === ORG_DEMO && data.reglages[e.id]) data.reglages[e.id] = repriseZwald(data.reglages[e.id]);
      data.reprise_l3 = 1;
    }
    for (const p of data.profils) if (!("organisation_id" in p)) p.organisation_id = ORG_DEMO;
    // L'éditeur a son compte dans l'organisation de démo (comme Jérémy chez Zwald) : elle n'est pas un de ses clients.
    // La démo des prospects n'a pas de compte d'éditeur : elle montre l'outil d'une agence, pas l'écran de Jérémy.
    if (!AGENCE && !data.profils.some((p) => p.plateforme)) data.profils.push({ user_id: uid(), email: "editeur@demo.local", nom: "Éditeur du logiciel", super_admin: false, plateforme: true, actif: true, organisation_id: ORG_DEMO, langue: null });
    for (const p of data.profils) if (p.plateforme && !p.organisation_id) p.organisation_id = ORG_DEMO;
    // Options payantes (lot L8, migration 162), posées une fois aussi dans une démo déjà enregistrée : l'organisation de démo a tout (comme
    // Zwald), l'agence des prospects garde ce qu'elle montrait (l'Assistant, pas WhatsApp). L'éditeur de la démo les change ensuite.
    if (data.options_l8 !== true) {
      for (const o of data.organisations) if (o.id === ORG_DEMO || o.id === ORG_AGENCE) o.options = o.id === ORG_AGENCE ? ["assistant"] : ["ameliorations", "assistant", "whatsapp"];
      data.options_l8 = true;
    }
    data.options_journal = data.options_journal || [];
    // Module Banque (migrations 200 à 206) : l'organisation de démo reçoit l'option, un compte et le relevé inventé du mois d'avant.
    for (const t of TABLES_BANQUE) data[t] = data[t] || [];
    if (data.banque_200 !== true) {
      const org = data.organisations.find((o) => o.id === ORG_DEMO);
      if (org && !AGENCE) {
        org.options = [...new Set([...(org.options || []), "banque"])].sort();
        const e = data.entites.find((x) => x.organisation_id === ORG_DEMO && (data.reglages[x.id] || {}).fonctionnement === "excursions") || data.entites.find((x) => x.organisation_id === ORG_DEMO);
        if (e) {
          const ajd = aujourdhui();
          const [a, m] = ajd.split("-").map(Number);
          const periode = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
          Object.assign(data, banqueDemo({ data, organisationId: ORG_DEMO, entiteId: e.id, devise: (data.reglages[e.id] || {}).devise || "EUR", periode, uid, maintenant: new Date().toISOString() }));
        }
      }
      data.banque_200 = true;
    }
    // Comptabilité : la clôture d'un mois de la démo va jusqu'aux relevés par partenaire, allumés chez l'entreprise d'excursions.
    const sansCompta = data.demo_comptabilite !== 1;
    if (sansCompta) {
      for (const e of data.entites) {
        const r = data.reglages[e.id];
        if (e.organisation_id === ORG_DEMO && r && r.fonctionnement === "excursions" && (r.fiduciaire || {}).releves === undefined) r.fiduciaire = { ...(r.fiduciaire || {}), releves: true };
      }
      data.demo_comptabilite = 1;
    }
    // Questions de la comptabilité (migration 261) : la table des réponses, et trois cas inventés dans le mois du relevé.
    data.comptabilite_reponses = data.comptabilite_reponses || [];
    const sansQuestions = data.demo_questions !== 1;
    if (sansQuestions) {
      questionsDemo(data, { uid, maintenant: new Date().toISOString() });
      data.demo_questions = 1;
    }
    data.plateforme_reglages = data.plateforme_reglages || {};
    if (!data.plateforme_reglages.application) data.plateforme_reglages.application = { origine: ORG_DEMO }; // migration 243 ; la démo des prospects est une autre agence
    // Dernière connexion (auth.users.last_sign_in_at) : l'équipe de démo travaille déjà ; un client neuf n'a encore personne de connecté.
    for (const p of data.profils) if (!("connecte_le" in p)) p.connecte_le = p.organisation_id === ORG_DEMO ? aujourdhui() : null;
    // Fiches clients partagées (migration 46) : l'agence (voyages sur mesure) partage ses clients avec les entreprises d'excursions et de taxi
    // de la même organisation, comme ZTP avec Secret et Taxi chez Zwald. Posé aussi dans une démo déjà enregistrée dans ce navigateur.
    if (!data.partages_clients) {
      const f = (e) => ((data.reglages || {})[e.id] || {}).fonctionnement;
      data.partages_clients = data.entites.filter((s) => !["excursions", "taxi"].includes(f(s))).flatMap((s) => data.entites.filter((c) => c.id !== s.id && c.organisation_id === s.organisation_id && ["excursions", "taxi"].includes(f(c))).map((c) => ({ source_id: s.id, cible_id: c.id, organisation_id: s.organisation_id })));
    }
    let choisi = null;
    try {
      choisi = localStorage.getItem(CLE_UTILISATEUR);
    } catch {
      // stockage refusé : on reste sur l'administratrice de démo
    }
    utilisateur = data.profils.find((p) => p.user_id === choisi) || data.profils.find((p) => p.super_admin);
    // Boîte WhatsApp : posée aussi dans une démo déjà enregistrée dans ce navigateur (créée avant la migration 58).
    // Gardée tout de suite : les identifiants des conversations restent les mêmes d'un rechargement à l'autre (adresse « ?c=… »).
    const sansWhatsApp = !data.whatsapp_conversations;
    if (sansWhatsApp && AGENCE) Object.assign(data, Object.fromEntries(TABLES_WHATSAPP_DEMO.map((t) => [t, []])));
    else if (sansWhatsApp) {
      // Suivi (migrations 61 et 62) : un dossier d'excursions non soldé avec son client.
      const secret = data.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
      const nonSolde = (d) => {
        const total = totalDossier(data.documents.filter((x) => x.dossier_id === d.id));
        return total > 0 && sommePaiements(data.paiements.filter((x) => x.dossier_id === d.id)) < total;
      };
      const dossier = secret ? data.dossiers.find((d) => d.entite_id === secret.id && !d.annule && d.client_id && nonSolde(d)) : null;
      const suivi = dossier ? { dossier, client: data.clients.find((x) => x.id === dossier.client_id) || null, ajd: aujourdhui(), ajouterJours } : null;
      const { taches: tachesWa = [], ...wa } = whatsappDemo({ entites: data.entites, clients: data.clients, dossiers: data.dossiers, uid, organisation: ORG_DEMO, suivi });
      Object.assign(data, wa);
      data.taches = [...(data.taches || []).filter((t) => !String(t.titre || "").startsWith("WhatsApp, ")), ...tachesWa];
    }
    // Numéro de la démo (lot L10) : une démo enregistrée avant le lot a ses conversations mais aucun numéro ; sans lui, la boîte et le
    // menu WhatsApp disparaissent (mise en ligne du 02.12.2026). Posé une fois, comme les conversations.
    const sansNumero = !AGENCE && !sansWhatsApp && !data.whatsapp_comptes;
    if (sansNumero) Object.assign(data, numeroDemo({ entites: data.entites, uid, organisation: ORG_DEMO }));
    for (const t of TABLES_WHATSAPP_DEMO) data[t] = data[t] || [];
    // Jade, travel planner (PR A du 21.11.2026) : ajoutée une fois aussi à une démo déjà enregistrée.
    const sansJade = !AGENCE && !data.demo_jade;
    if (sansJade) {
      data.demo_jade = 1;
      const secretJ = data.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
      if (secretJ && !data.whatsapp_conversations.some((c) => c.telephone === "+447700900955")) {
        const j = conversationJade({ secret: secretJ, uid, organisation: ORG_DEMO });
        data.whatsapp_conversations.push(...j.whatsapp_conversations);
        data.whatsapp_messages.push(...j.whatsapp_messages);
      }
    }
    // Photos (23.11.2026) : une conversation de 18 photos dessinées, posée une fois, aussi dans une démo déjà enregistrée.
    const sansPhotos = !AGENCE && !data.demo_photos;
    if (sansPhotos) {
      data.demo_photos = 1;
      const secretP = data.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
      if (secretP) {
        const p = conversationPhotos({ secret: secretP, uid, organisation: ORG_DEMO });
        data.whatsapp_conversations.push(...p.whatsapp_conversations);
        data.whatsapp_messages.push(...p.whatsapp_messages);
      }
    }
    // Prêt à réserver (migration 85) : une conversation de taxi prête, posée une fois, aussi dans une démo déjà enregistrée.
    if (!AGENCE && !data.demo_pret) {
      data.demo_pret = 1;
      const taxiP = data.entites.find((e) => e.slug === "taxi");
      if (taxiP) {
        const p = conversationPret({ taxi: taxiP, uid, organisation: ORG_DEMO });
        data.whatsapp_conversations.push(...p.whatsapp_conversations);
        data.whatsapp_messages.push(...p.whatsapp_messages);
      }
    }
    // Type du contact déduit (migration 110) : un bateau reconnu comme partenaire par le sens de l'échange, posé une fois.
    if (!AGENCE && !data.demo_type_contact) {
      data.demo_type_contact = 1;
      const secretT = data.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
      if (secretT) {
        const p = conversationTypeDeduit({ secret: secretT, uid, organisation: ORG_DEMO });
        data.whatsapp_conversations.push(...p.whatsapp_conversations);
        data.whatsapp_messages.push(...p.whatsapp_messages);
      }
    }
    // Étapes des clients (migration 105) : les faits que la fonction tirerait des messages, posés une fois pour les conversations de clients.
    // Version 2 (relecture du 22.11.2026 : faits par entreprise) : reposés aussi sur une démo qui avait la version 1.
    if (!AGENCE && data.demo_etapes !== 2) {
      data.demo_etapes = 2;
      const marque = (id) => { const e = data.entites.find((x) => x.id === id); return e && (e.slug === "taxi" ? "taxi" : e.slug === "excursions" || e.slug === "secret" ? "secret" : null); };
      for (const c of data.whatsapp_conversations) if (c.reponses !== "jamais" && !["partenaire", "apporteur"].includes(c.type_contact) && !c.partenaire_id) c.avancee = faitsDemo(c, data.whatsapp_messages, marque(c.entite_id));
    }
    // Espace unifié Secret et Taxi (migration 63) : fiches partagées dans les deux sens, deux dossiers liés, une fiche en double et une
    // conversation de l'Assistant dans chaque entreprise. Posé une fois, aussi dans une démo déjà enregistrée.
    const sansUnifie = !AGENCE && !data.demo_unifie;
    if (sansUnifie) semerUnifie();
    // Assistant, vague 2 (audit produit AS-03) : posé une fois, aussi dans une démo déjà enregistrée.
    if (!AGENCE && !data.demo_assistant_v2) (semerAssistantV2(), (data.demo_assistant_v2 = true));
    // Apporteurs d'affaires (migration 68) : posés une fois, aussi dans une démo déjà enregistrée.
    const sansApporteurs = !AGENCE && !data.demo_apporteurs;
    if (sansApporteurs) semerApporteurs();
    // Demandes du site reliées à WhatsApp (migration 72) : posées une fois, aussi dans une démo déjà enregistrée.
    const sansDemandesWa = !AGENCE && !data.demo_demandes_wa;
    if (sansDemandesWa) {
      data.demo_demandes_wa = 1;
      data.demandes_site.push(...demandesWhatsAppDemo({ entites: data.entites, conversations: data.whatsapp_conversations, dossiers: data.dossiers, clients: data.clients, reservations: data.reservations, ajd: aujourdhui(), ajouterJours, uid }));
    }
    // Mémoire de l'assistant (migration 186) : trois habitudes et deux souvenirs d'un client fictifs par entreprise, posés une fois, dans
    // les deux démos (version 2 : chaque entreprise, pas seulement les excursions).
    const sansMemoire = data.demo_memoire !== 2;
    if (sansMemoire) {
      data.demo_memoire = 2;
      const deja = new Set((data.agent_memoire || []).map((m) => m.entite_id));
      for (const entM of data.entites.filter((e) => !deja.has(e.id))) {
        const clientM = (data.clients || []).find((c) => c.entite_id === entM.id);
        data.agent_memoire = [...(data.agent_memoire || []), ...souvenirsDemo({ entiteId: entM.id, clientId: clientM ? clientM.id : null, uid })];
      }
    }
    // Procédures de l'assistant (migration 310) : trois exemples fictifs par entreprise, posés une fois.
    const sansProcedures = data.demo_procedures !== 1;
    if (sansProcedures) {
      data.demo_procedures = 1;
      const deja = new Set((data.agent_procedures || []).map((p) => p.entite_id));
      for (const entP of data.entites.filter((e) => !deja.has(e.id))) data.agent_procedures = [...(data.agent_procedures || []), ...proceduresDemo({ entiteId: entP.id, uid })];
    }
    // Salaires : la démonstration d'agence allume le module sur sa première entreprise, avec des salariés et des fiches inventés.
    const sansSalaires = AGENCE && !data.demo_salaires;
    if (sansSalaires) {
      data.demo_salaires = 1;
      const entP = data.entites[0];
      const r = entP && data.reglages[entP.id];
      if (r) {
        r.modules = { ...(r.modules || {}), salaires: true };
        r.emetteur = { ...(r.emetteur || {}), numero_fiscal: "0 0000 00000 00 0" };
        Object.assign(data, salairesDemo({ entiteId: entP.id, organisationId: entP.organisation_id || null, devise: r.devise, uid, aujourdhui: aujourdhui(), reglages: r }));
      }
    }
    if (neuve || sansWhatsApp || sansNumero || sansUnifie || sansJade || sansApporteurs || sansDemandesWa || sansPhotos || sansMemoire || sansSalaires || sansCompta || sansQuestions || sansProcedures) sauve();
  };
  // Le partage réciproque Secret et Taxi (migration 63) : posé par la base pour l'organisation de Zwald seulement. La démonstration le pose à la
  // première carte mixte, comme une organisation qui l'a coché dans ses réglages ; l'outil le relit aussitôt.
  function partageReciproqueDemo(a, b) {
    data.partages_clients = data.partages_clients || [];
    let pose = false;
    for (const [s, c] of [[a.id, b.id], [b.id, a.id]]) if (!data.partages_clients.some((p) => p.source_id === s && p.cible_id === c)) (data.partages_clients.push({ source_id: s, cible_id: c, organisation_id: a.organisation_id }), (pose = true));
    return pose;
  }
  // La conversation semée de l'Assistant n'est plus vide, et l'Assistant est allumé dans les entreprises de la démo (la personne peut
  // l'éteindre dans Réglages). Échange inventé, aucun vrai client.
  function semerAssistantV2() {
    data.agent_messages = data.agent_messages || [];
    for (const e of data.entites) if (data.reglages && data.reglages[e.id]) data.reglages[e.id].agent_ia = true;
    const c = (data.agent_conversations || []).find((x) => x.titre === "Transfert aéroport de Krabi" && !data.agent_messages.some((m) => m.conversation_id === x.id));
    if (!c) return;
    const le = c.cree_le || new Date().toISOString();
    const suivant = () => data.agent_messages.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0) + 1;
    data.agent_messages.push({ id: suivant(), conversation_id: c.id, role: "user", contenu: [{ type: "text", text: "Transfert samedi pour 2 personnes de Hotel Sunset, Klong Dao à Krabi Airport, vol intérieur à 18:00." }], cree_le: le, auteur_id: c.user_id });
    data.agent_messages.push({ id: suivant(), conversation_id: c.id, role: "assistant", contenu: [{ type: "text", text: "Vol intérieur à 18:00 : arrivée à l'aéroport à 16:00 au plus tard. Avec la route et le ferry, pickup vers 13:15 à Hotel Sunset, Klong Dao. Le prix reste à fixer par vous. Dites-moi les bagages et je prépare le dossier." }], cree_le: le, auteur_id: c.user_id });
  }
  function semerUnifie() {
    data.demo_unifie = 1;
    const secret = data.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
    const taxi = data.entites.find((e) => e.slug === "taxi");
    if (!secret || !taxi) return;
    // Deux dossiers liés de la même demande : un dossier d'excursions et une course de Taxi, sur la même fiche.
    const dExc = data.dossiers.find((d) => d.entite_id === secret.id && !d.annule && d.client_id && !d.dossier_lie_id);
    const dTaxi = data.dossiers.find((d) => d.entite_id === taxi.id && !d.annule && !d.dossier_lie_id);
    if (dExc && dTaxi) Object.assign(dTaxi, { client_id: dExc.client_id }), (dTaxi.dossier_lie_id = dExc.id), (dExc.dossier_lie_id = dTaxi.id);
    // Une fiche en double : le même client noté une seconde fois chez Taxi (même téléphone, même nom).
    const autre = data.clients.find((c) => c.entite_id === secret.id && c.telephone && (!dExc || c.id !== dExc.client_id));
    if (autre) data.clients.push({ ...structuredClone(autre), id: uid(), entite_id: taxi.id, created_at: aujourdhui(), notes: "" });
    // Une conversation de l'Assistant chez Taxi, pour la liste des deux entreprises.
    const admin = data.profils.find((p) => p.super_admin);
    data.agent_conversations = data.agent_conversations || [];
    if (admin) data.agent_conversations.push({ id: uid(), entite_id: taxi.id, user_id: admin.user_id, titre: "Transfert aéroport de Krabi", apercu: "Course pour 2 personnes, pickup à calculer.", dossier_id: null, statut: "ouverte", cree_le: new Date(Date.now() - 3600000).toISOString(), maj_le: new Date(Date.now() - 3600000).toISOString(), demo_etat: {} });
  }
  // ---- Apporteurs d'affaires (migration 68) ------------------------------------------------------------------------------------------
  // Jade, travel planner, envoie des clients à Nani chez Secret, sans aucun accord : sa fiche (sans rémunération),
  // les deux derniers dossiers facturés de Secret envoyés par elle, et sa conversation WhatsApp typée « apporteur », reliée à la fiche.
  // Numéro pris dans la plage réservée à la fiction (+44 7700 900…).
  function semerApporteurs() {
    data.demo_apporteurs = 1;
    const secret = data.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
    if (!secret) return;
    const maintenant = new Date().toISOString();
    const jade = { id: uid(), created_at: maintenant, updated_at: maintenant, entite_id: secret.id, nom: "Jade", nom_thai: "", categorie: "apporteur", groupe: "autre", role: "Travel planner", contact: { personne: "Jade", telephones: [{ numero: "+44 7700 900955", libelle: "", whatsapp: true }] }, regles: {}, contrat: {}, notes: "Envoie ses clients sur WhatsApp pour des activités. Aucun accord entre nous.", ordre: data.partenaires.length + 1, actif: true, payer_avant_veille: false, payer_avant_veille_sauf: "", checkin_passeport: "", tarif_zone: false, taxi_defaut: false };
    data.partenaires.push(jade);
    const facture = (d) => data.documents.filter((x) => x.dossier_id === d.id && x.type === "facture").map((x) => x.date_emission).sort().pop() || "";
    const envoyes = data.dossiers.filter((d) => d.entite_id === secret.id && !d.annule && facture(d)).sort((a, b) => facture(b).localeCompare(facture(a))).slice(0, 2);
    for (const d of envoyes) d.apporteur_id = jade.id;
    data.whatsapp_conversations = data.whatsapp_conversations || [];
    data.whatsapp_messages = data.whatsapp_messages || [];
    const il_y_a = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
    // La conversation de Jade vient de demo-whatsapp.mjs (conversationJade, PR 295) : elle est typée et reliée, sans doublon.
    const existante = data.whatsapp_conversations.find((c) => c.telephone === "+447700900955");
    if (existante) return void Object.assign(existante, { type_contact: "apporteur", partenaire_id: jade.id, entite_id: secret.id });
    const conv = { id: uid(), created_at: il_y_a(60 * 24 * 5), updated_at: il_y_a(40), organisation_id: ORG_DEMO, telephone: "+447700900955", nom: "Jade", entite_id: secret.id, entite_source: "manuel", client_id: null, dossier_id: null, dernier_message_le: null, dernier_sens: null, non_lus: 1, reponses: "auto", tri: {}, type_contact: "apporteur", partenaire_id: jade.id };
    const prenoms = envoyes.map((d) => (data.clients.find((c) => c.id === d.client_id) || {}).prenom).filter(Boolean);
    const messages = [
      [60 * 26, "entrant", `Hi Nani! ${prenoms[0] || "My clients"} loved the island tour, thank you so much 🙏`],
      [60 * 25, "sortant", "So happy to hear that! Send them our love 😊"],
      [42, "entrant", "I have a couple arriving on Friday, staying in Klong Dao. Could you send me what you have for a snorkelling day?"],
    ].map(([minutes, sens, texte]) => ({ id: uid(), conversation_id: conv.id, sens, origine: sens === "entrant" ? "client" : "app", type: "text", texte, medias: [], envoye_le: il_y_a(minutes), recu_le: il_y_a(minutes), modifie_le: null, supprime_le: null }));
    Object.assign(conv, { dernier_message_le: messages[2].envoye_le, dernier_sens: "entrant" }, apercuDepuisMessages(messages));
    data.whatsapp_conversations.push(conv);
    data.whatsapp_messages.push(...messages);
  }
  // Comme le déclencheur controler_apporteur_dossier (migration 68) : une fiche « apporteur » de la même entreprise, chez Secret ou Taxi.
  const garderApporteurDossier = (table, avant, apres) => {
    if (table !== "dossiers" || !apres.apporteur_id) return;
    if (avant && avant.apporteur_id === apres.apporteur_id && avant.entite_id === apres.entite_id) return;
    const p = data.partenaires.find((x) => x.id === apres.apporteur_id);
    const fonctionnement = ((data.reglages || {})[apres.entite_id] || {}).fonctionnement;
    if (!p || p.entite_id !== apres.entite_id || !estApporteur(p) || !["excursions", "taxi"].includes(fonctionnement)) throw new Error(tr("Apporteur introuvable dans cette entreprise."));
  };
  // Comme whatsapp_type_coherent (migration 68) : un type connu, la fiche reliée dans l'entreprise de la conversation. Le type ne touche
  // jamais aux réponses (typer ne rouvre pas l'IA) : l'écran envoie les deux ensemble.
  const garderContact = (ligne, patch) => {
    if ("type_contact" in patch && patch.type_contact !== null && !estTypeStocke(patch.type_contact)) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
    const pid = "partenaire_id" in patch ? patch.partenaire_id : ligne.partenaire_id;
    if (!pid) return;
    const entite = "entite_id" in patch ? patch.entite_id : ligne.entite_id;
    if (data.partenaires.some((p) => p.id === pid && p.entite_id === entite)) return;
    if ("partenaire_id" in patch && patch.partenaire_id !== ligne.partenaire_id) throw new Error(tr("Fiche partenaire introuvable dans l'entreprise de la conversation."));
    patch.partenaire_id = null;
  };

  const sauve = () => {
    try {
      localStorage.setItem(CLE, JSON.stringify(data));
      localStorage.setItem(CLE_UTILISATEUR, utilisateur.user_id);
    } catch {
      // stockage refusé (navigation privée) : la démo reste utilisable jusqu'au rechargement
    }
  };
  charge();
  const ecouteurs = new Set();
  // Canal WhatsApp de la démonstration (bouchon de mesure) : son rappel, son état, et qui prévenir de cet état.
  let canalDemo = null;

  // Résumé d'un dossier, comme le tient la base : seul le droit « montants » donne accès aux chiffres.
  const avecResume = (d, finances) => {
    const docs = data.documents.filter((x) => x.dossier_id === d.id);
    const devis = docs.filter((x) => x.type === "devis").sort((a, b) => (a.date_emission + a.created_at < b.date_emission + b.created_at ? -1 : 1)).pop();
    const base = { ...d, devis_envoye_le: (devis && devis.envoye_le) || null, a_facture: docs.some((x) => x.type === "facture") };
    if (!finances) return base;
    const doc = docs.filter((x) => x.type === "facture").pop() || devis;
    // Comme la migration 281 : le dernier devis, la dernière facture ne sont pas encore partis.
    const facture = docs.filter((x) => x.type === "facture").sort((a, b) => (a.date_emission + a.created_at < b.date_emission + b.created_at ? -1 : 1)).pop();
    const aEnvoyer = { devis_a_envoyer: !!devis && !devis.envoye_le, facture_a_envoyer: !!facture && !facture.envoye_le };
    const total = totalDossier(docs);
    const recu = sommePaiements(data.paiements.filter((p) => p.dossier_id === d.id));
    // Comme recalculer_dossier (migration 131) : la part du reçu imputée à chaque service payé sur place, et ce qui dépasse.
    const imp = imputationDossier({ total, recu, reservations: data.reservations.filter((x) => x.dossier_id === d.id), annule: !!d.annule, garde: Number(((data.dossiers_gardes || []).find((g) => g.dossier_id === d.id) || {}).montant) || 0 });
    return { ...base, total, devise: (doc && doc.contenu.devise) || null, recu, sur_place: doc ? montantSurPlace(doc.contenu) : 0, parts: imp.parts, a_rembourser: imp.a_rembourser, trop_percu: imp.trop_percu, garde: Number(((data.dossiers_gardes || []).find((g) => g.dossier_id === d.id) || {}).montant) || 0, ...aEnvoyer };
  };
  const dossiersVisibles = () => {
    const ctx = contexte();
    const ids = new Set(accessibles());
    const visible = (d) => voitTout(ctx, d.entite_id) || d.responsable_id === utilisateur.user_id || d.cree_par === utilisateur.user_id;
    return data.dossiers.filter((d) => ids.has(d.entite_id) && permissionsDans(ctx, d.entite_id).includes("dossiers.lire") && visible(d));
  };
  const droit = (entiteId, code) => permissionsDans(contexte(), entiteId).includes(code);
  const resumeDe = (d) => avecResume(d, true);
  // Même périmètre que les dossiers : « toute » voit tout, « mes dossiers » les dossiers créés ou dont la personne est responsable.
  const voit = (entiteId, dossierId) => voitTout(contexte(), entiteId) || data.dossiers.some((d) => d.id === dossierId && (d.cree_par === utilisateur.user_id || d.responsable_id === utilisateur.user_id));
  const voitFiche = (x) => {
    const [genre, id] = x.cle.split(":");
    if (genre === "facture") return droit(x.entite_id, "fiduciaire.gerer") && data.fiduciaire_factures.some((y) => y.reservation_id === id && y.entite_id === x.entite_id);
    if (genre === "part") return data.banque_rapprochements.some((y) => y.id === id && (y.cible_entite_id || y.entite_id) === x.entite_id && droit(y.entite_id, "banque.voir"));
    const fiche = (genre === "paiement" ? data.paiements : data.reservations_nets).find((y) => y.id === id && y.entite_id === x.entite_id);
    return !!fiche && droit(x.entite_id, genre === "paiement" ? "finances.voir" : "partenaires.nets");
  };
  const contexteReleves = () => ({ droit, voitTout: (entiteId) => voitTout(contexte(), entiteId), resumeDe, utilisateurId: utilisateur.user_id, aujourdhui: aujourdhui(), maintenant: new Date().toISOString() });
  const financesDe = (entiteId) => permissionsDans(contexte(), entiteId).includes("finances.voir");
  // Boîte WhatsApp, comme whatsapp_admin et whatsapp_lit (migration 58) : un administrateur de Secret ou de Taxi lit les conversations de son
  // entreprise ; une conversation à trier se lit par un administrateur de l'une des deux.
  // Lot D (migration 146) : par permission, comme whatsapp_peut. adminWhatsApp garde son sens d'avant en base (répondre).
  const peutWhatsApp = (entiteId, droit) => {
    const e = data.entites.find((x) => x.id === entiteId);
    return !!e && accessibles().includes(entiteId) && lecteurWhatsApp({ entite: e, superAdmin: false, permissions: permissionsDans(contexte(), entiteId), droit, duNumero: !!marqueLocale(e) });
  };
  const adminWhatsApp = (entiteId) => peutWhatsApp(entiteId, "whatsapp.repondre");
  // Migration 63 : la boîte est commune en LECTURE (un administrateur de Secret ou de Taxi lit toutes les conversations de l'organisation) ;
  // les écritures demandent toujours d'administrer l'entreprise de la conversation (whatsapp_ecrit).
  const unDesDeux = (droit) => data.entites.some((e) => e.organisation_id === monOrg() && marqueLocale(e) && peutWhatsApp(e.id, droit));
  const adminUneDesDeux = () => unDesDeux("whatsapp.repondre");
  const litWhatsApp = (entiteId) => (!entiteId || (data.entites.find((e) => e.id === entiteId) || {}).organisation_id === monOrg()) && unDesDeux("whatsapp.lire");
  const ecritWhatsApp = (entiteId) => (entiteId ? adminWhatsApp(entiteId) : adminUneDesDeux());
  const conversationLue = (id) => data.whatsapp_conversations.find((c) => c.id === id && c.organisation_id === monOrg() && litWhatsApp(c.entite_id)) || null;
  // L'Assistant lit la boîte (PR A, agent-whatsapp-lecture.mjs) : les mêmes lignes que la base rendrait à la fonction « agent » avec la
  // session de la personne. Seulement dans l'Assistant de Secret ou de Taxi et pour qui administre CETTE entreprise (whatsapp_admin) ;
  // sinon null. Seuls les contacts personnels (reponses = 'jamais') sont écartés, comme la fonction (migration 69 : partenaire, chauffeur,
  // hôtel et apporteur se lisent comme un client).
  const sourceWhatsApp = async (entiteId) => {
    const active = data.entites.find((e) => e.id === entiteId);
    if (!active || !marqueLocale(active) || !adminWhatsApp(entiteId)) return null;
    const entitesWa = data.entites.filter((e) => e.organisation_id === monOrg() && marqueLocale(e)).map((e) => ({ id: e.id, slug: marqueLocale(e) }));
    const visibles = () => data.whatsapp_conversations.filter((c) => c.organisation_id === monOrg() && litWhatsApp(c.entite_id));
    const autour = (convs) => ({
      clients: structuredClone(data.clients.filter((c) => convs.some((v) => v.client_id === c.id))),
      dossiers: structuredClone(data.dossiers.filter((d) => convs.some((v) => v.dossier_id === d.id))),
      entites: entitesWa,
    });
    return {
      permis: true,
      duNumero: true,
      slug: marqueLocale(active),
      qui: "Nani",
      candidats: async (e) => {
        const { rechercheDemo } = await import("./agent-whatsapp-demo.mjs");
        const { sansAccents } = await import("./agent-whatsapp-lecture.mjs");
        const convs = visibles().filter((c) => c.reponses !== "jamais");
        const ids = new Set(convs.map((c) => c.id));
        const messages = data.whatsapp_messages.filter((m) => ids.has(m.conversation_id));
        // Comme la fonction : toute la recherche, puis chaque mot seul (« Tom ferry »).
        const mots = sansAccents(String(e.texte || "")).split(/\s+/).filter((m) => m.length >= 2).slice(0, 5);
        const trouves = [...rechercheDemo(e.texte, convs, messages), ...(mots.length > 1 ? mots.flatMap((m) => rechercheDemo(m, convs, messages).map((t) => ({ ...t, mot: m }))) : [])];
        return { conversations: structuredClone(convs), trouves, ...autour(convs) };
      },
      conversation: async (id) => {
        const c = conversationLue(id);
        if (!c || c.reponses === "jamais") return { conversation: c ? structuredClone(c) : null, messages: [] };
        // L'outil choisit la fenêtre (depuis, avant, derniers) et compte le reste sur ces messages.
        return { conversation: structuredClone(c), messages: structuredClone(data.whatsapp_messages.filter((m) => m.conversation_id === id && !m.supprime_le)), ...autour([c]) };
      },
      aFaire: async () => {
        const { MARQUE_PROMESSE } = await import("./agent-whatsapp-lecture.mjs");
        const convs = visibles();
        const ids = new Set(convs.filter((c) => c.reponses !== "jamais" && c.dossier_id).map((c) => c.dossier_id));
        const lisibles = new Set(dossiersVisibles().map((d) => d.id));
        const reservations = data.reservations.filter((r) => ids.has(r.dossier_id) && r.statut !== "annule");
        return {
          conversations: structuredClone(convs),
          taches: structuredClone((data.taches || []).filter((t) => entitesWa.some((x) => x.id === t.entite_id) && !t.fait && t.description === MARQUE_PROMESSE)),
          paiements: structuredClone(data.paiements.filter((p) => ids.has(p.dossier_id))),
          // dossiers_resume : seulement avec « finances.voir », comme la base.
          resumes: data.dossiers.filter((d) => ids.has(d.id) && lisibles.has(d.id) && financesDe(d.entite_id)).map((d) => {
            const r = avecResume(d, true);
            return { dossier_id: d.id, total: r.total, recu: r.recu, devise: r.devise };
          }),
          reservations: structuredClone(reservations),
          trajets: structuredClone(data.trajets.filter((t) => reservations.some((r) => r.trajet_id === t.id))),
          prestations: structuredClone(data.prestations.filter((p) => reservations.some((r) => r.prestation_id === p.id))),
          ...autour(convs.filter((c) => c.reponses !== "jamais")),
        };
      },
    };
  };
  // Comme lit_demandes_site (migration 30) : un rôle qui voit tous les dossiers de l'entreprise, jamais l'écran « Nouveau voucher » seul.
  const demandeLue = (id) => data.demandes_site.find((d) => d.id === id && accessibles().includes(d.entite_id) && droit(d.entite_id, "dossiers.lire") && voitTout(contexte(), d.entite_id) && !droit(d.entite_id, "vouchers.seul")) || null;
  // Comme le déclencheur une_fois (migration 72) : la clé « relie » ne s'écrit que par demandeSiteRelier ; une demande traitée ne change plus
  // de statut, de dossier (sauf s'il n'existe plus) ni de décision « final ».
  const garderDemande = (table, ligne, patch) => {
    if (table !== "demandes_site") return;
    const refus = () => {
      throw new Error(tr("Cette demande a déjà été traitée."));
    };
    const dec = (x) => JSON.stringify(((x || {}).relie) ?? null);
    const fin = (x) => JSON.stringify(((x || {}).final) ?? null);
    if ("decision" in patch && dec(patch.decision) !== dec(ligne.decision)) refus();
    if (ligne.statut === "nouvelle") return;
    if ("statut" in patch && patch.statut !== ligne.statut) refus();
    if ("dossier_id" in patch && patch.dossier_id !== ligne.dossier_id && !(patch.dossier_id === null && !data.dossiers.some((x) => x.id === ligne.dossier_id))) refus();
    if ("decision" in patch && fin(patch.decision) !== fin(ligne.decision)) refus();
  };
  const conversationEcrite = (id) => data.whatsapp_conversations.find((c) => c.id === id && c.organisation_id === monOrg() && ecritWhatsApp(c.entite_id)) || null;
  // Comme whatsapp_reclasser (migration 59) : les non-lus ne remontent jamais, un changement d'entreprise est « manuel » et retire le client et le
  // dossier d'une autre entreprise, puis cherche le client par le numéro dans la nouvelle.
  const garderWhatsApp = (table, ligne, patch) => {
    if (table === "whatsapp_propositions") {
      if (ligne.statut !== "a_faire" || !["traitee", "ignoree"].includes(patch.statut) || !conversationEcrite(ligne.conversation_id) || (ligne.entite_id && !adminWhatsApp(ligne.entite_id))) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
      Object.assign(patch, { traitee_le: new Date().toISOString(), traitee_par: utilisateur.user_id, traitee_par_quoi: "outil" });
      // Comme le déclencheur de la migration 136 : une proposition qui n'est plus à faire emporte ses brouillons.
      data.whatsapp_brouillons = (data.whatsapp_brouillons || []).filter((b) => b.proposition_id !== ligne.id);
      return;
    }
    if (table !== "whatsapp_conversations") return;
    if (!conversationEcrite(ligne.id)) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
    for (const k of Object.keys(patch)) if (!["entite_id", "client_id", "dossier_id", "non_lus", "reponses", "paiement_signale", "type_contact", "partenaire_id", "nom", "pret_retire_le", "etape_manuelle", "ia_coupee", "type_source"].includes(k)) delete patch[k];
    // Nom saisi à la main (migration 70, whatsapp_nom_manuel) : dès que « nom » est écrit, même à l'identique, il est nettoyé et devient
    // manuel (60 caractères, sans caractère invisible) ; vide après nettoyage, plus de nom ni de source.
    if ("nom" in patch) {
      const nom = nettoyerNom(patch.nom);
      Object.assign(patch, { nom, nom_source: nom ? "manuel" : null });
    }
    // Signal de paiement (migration 62) : depuis l'outil, seulement remis à vide (« Ignorer »).
    if ("paiement_signale" in patch && patch.paiement_signale !== null) delete patch.paiement_signale;
    // Prêt à réserver (migration 85, whatsapp_pret_outil) : le retrait est daté à l'heure du moment, vide il est annulé.
    if ("pret_retire_le" in patch && patch.pret_retire_le !== null) patch.pret_retire_le = new Date().toISOString();
    // Étape choisie par Nani (migration 105, whatsapp_etape_outil) : clés et étapes contrôlées, heure du moment, un choix inchangé garde la sienne.
    if ("etape_manuelle" in patch) patch.etape_manuelle = etapeManuelleLocale(ligne.etape_manuelle, patch.etape_manuelle);
    if ("ia_coupee" in patch) patch.ia_coupee = patch.ia_coupee === true;
    // Qui a posé le type (migrations 110 et 234, whatsapp_type_source) : un type changé depuis l'outil devient celui de l'équipe (« equipe ») ;
    // elle confirme un type déduit, jamais l'inverse. La valeur d'avant la 234 (écran pas encore rechargé) est rangée « equipe » aussi.
    if ("type_contact" in patch && patch.type_contact !== (ligne.type_contact ?? null)) patch.type_source = "equipe";
    else if ("type_source" in patch) patch.type_source = patch.type_source && patch.type_source !== "deduit" && ligne.type_contact ? "equipe" : ligne.type_source ?? null;
    // Interrupteur par contact (migration 60) : « auto » ou « jamais », rien d'autre.
    if ("reponses" in patch && !["auto", "jamais"].includes(patch.reponses)) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
    if ("non_lus" in patch && !(patch.non_lus <= ligne.non_lus)) patch.non_lus = ligne.non_lus;
    const apres = { ...ligne, ...patch };
    if ("entite_id" in patch && patch.entite_id !== ligne.entite_id) {
      if (apres.entite_id && !adminWhatsApp(apres.entite_id)) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
      patch.entite_source = "manuel";
    }
    // Comme whatsapp_reclasser (migration 85) : un client appartient à Secret et à Taxi, sa fiche et son dossier peuvent être de l'une ou de
    // l'autre (que la personne administre), même dans une conversation à trier ; ailleurs, seulement de l'entreprise de la conversation.
    const commun = (!apres.type_contact || apres.type_contact === "client") && !apres.partenaire_id && apres.reponses !== "jamais";
    const entiteOk = (id) => (commun ? !!id && (id === apres.entite_id || adminWhatsApp(id)) : id === apres.entite_id);
    const client = apres.client_id ? data.clients.find((c) => c.id === apres.client_id && entiteOk(c.entite_id)) : null;
    if (apres.client_id && !client) patch.client_id = null;
    const dossierOk = apres.dossier_id && data.dossiers.some((d) => d.id === apres.dossier_id && entiteOk(d.entite_id) && (!client || d.client_id === client.id));
    if (apres.dossier_id && !dossierOk) patch.dossier_id = null;
    // Comme la base (migration 59) : les propositions encore ouvertes, préparées pour une autre entreprise, sont remplacées.
    if (patch.entite_source === "manuel") for (const p of data.whatsapp_propositions) if (p.conversation_id === ligne.id && ["a_faire", "en_cours"].includes(p.statut) && p.entite_id !== apres.entite_id) p.statut = "remplacee";
    if (patch.entite_source === "manuel" && apres.entite_id && !client) {
      const n = (t) => String(t || "").replace(/\D/g, "");
      const tel = n(ligne.telephone);
      const trouve = data.clients.find((c) => c.entite_id === apres.entite_id && n(c.telephone).length >= 9 && (n(c.telephone) === tel || n(c.telephone).slice(-9) === tel.slice(-9)));
      patch.client_id = trouve ? trouve.id : null;
      const d = trouve ? data.dossiers.find((x) => x.client_id === trouve.id && x.entite_id === apres.entite_id && !x.annule) : null;
      patch.dossier_id = patch.dossier_id || (d ? d.id : null);
    }
    garderContact(ligne, patch);
  };

  const contexte = () => ({ profil: utilisateur, membres: data.membres, roles: data.roles });
  // La mémoire de l'assistant (migration 186) : mêmes règles que la base (memoire-local.mjs).
  const memoire = () => memoireLocale({ data, permsDe: (e) => permissionsDans(contexte(), e), userId: () => utilisateur.user_id, uid });
  // Les procédures de l'assistant (migration 310) : mêmes règles que la base (procedures-local.mjs).
  const procedures = () => proceduresLocales({ data, permsDe: (e) => permissionsDans(contexte(), e), userId: () => utilisateur.user_id, uid });
  // Salaires (migrations 211 et 212) : mêmes règles que la base (salaires-local.mjs).
  const salaires = () => salairesLocaux({ data, permsDe: (e) => permissionsDans(contexte(), e), reglagesDe: (e) => data.reglages[e], organisationDe: (e) => (data.entites.find((x) => x.id === e) || {}).organisation_id || null, userId: () => utilisateur.user_id, uid, aujourdhui: () => aujourdhui() });
  // Effacement, conservation et départ (migrations 248 et 249) : mêmes refus que la base (effacement-local.mjs).
  const effacement = () => effacementLocal({ data, utilisateur: () => utilisateur, organisation: () => monOrg(), editrice: AGENCE ? null : ORG_DEMO, resumeDe, aujourdhui, uid, langue: langueActive });
  // Une conversation de l'Assistant lisible, comme la base (migration 133, agent_ma_conversation) : la mienne, ou celle de l'équipe pour
  // l'administration de son entreprise, toujours dans une entreprise où j'écris des dossiers.
  const priseRecente = (c) => !!c.prise_le && Date.now() - Date.parse(c.prise_le) < 2 * 60 * 1000;
  const carteVisible = (id) => {
    const c = data.agent_cartes.find((x) => x.id === id);
    return c && data.agent_conversations.some((v) => v.id === c.conversation_id && convAgentVisible(v)) ? c : null;
  };
  // Les outils d'argent de la démonstration : la comptabilité d'abord, la Banque pour un mouvement précis.
  async function argentDemo(store, entiteId, texte, perms, conv = null) {
    const ajd = aujourdhui();
    const optionBanque = optionDemo("banque");
    const permissions = (id) => permissionsDans(contexte(), id);
    const banqueDans = (id) => optionBanque && permissions(id).includes("banque.voir");
    // « J'ai payé… », « … m'a viré 600 », « non, c'était 500 » : les vrais outils des cartes d'argent (agent-argent.mjs), sur la démonstration.
    if (conv) {
      const source = await sourceComptaDemo({ store, data, organisation: monOrg(), permissions, voitTout: (id) => voitTout(contexte(), id), banque: banqueDans, options: (data.organisations.find((o) => o.id === monOrg()) || {}).options || [] });
      const textes = data.agent_messages.filter((x) => x.conversation_id === conv.id && x.role === "user" && Array.isArray(x.contenu)).flatMap((x) => x.contenu.filter((b) => b.type === "text").map((b) => b.text));
      const cartes = data.agent_cartes.filter((c) => c.conversation_id === conv.id && c.genre === "argent" && c.statut !== "ecartee").reverse();
      const lue = source && (await repondreArgentDemo(texte, source, ajd, { textes, cartes: structuredClone(cartes), memoire: (conv.demo_argent = conv.demo_argent || {}) }));
      if (lue) return { ...lue, droits: await droitsDemo(lue.appel.name) };
    }
    // Une question sur un virement ou un mouvement précis est de la Banque ; le reste, de la comptabilité.
    const precise = /\bentr[ée]e de \d|\bM-[0-9a-f]{8}\b|\b(?:virement|mouvement|transfer|transaction)\b|net[s]? (?:sorti|pay[ée] alors|non pay)/i.test(texte);
    if (!precise && questionCompta(texte, ajd)) {
      const source = await sourceComptaDemo({ store, data, organisation: monOrg(), permissions, voitTout: (id) => voitTout(contexte(), id), banque: banqueDans, options: (data.organisations.find((o) => o.id === monOrg()) || {}).options || [] });
      if (source) {
        const lue = await repondreComptaDemo(texte, source, ajd);
        // Le constat dit : « pas encore » ou « c'est ce virement » y répondra.
        if (conv && lue) conv.demo_argent = { ...(conv.demo_argent || {}), constat: ((lue.resultat || {}).constats || [])[0] || null };
        return lue && { ...lue, droits: await droitsDemo(lue.appel.name) };
      }
    }
    if (!questionBanque(texte)) return null;
    const source = data.entites.some((x) => x.organisation_id === monOrg() && banqueDans(x.id)) ? sourceBanqueDemo({ data, organisation: monOrg(), permissions, optionPrise: optionBanque, mois: (c, p) => store.banqueMois(c, p) }) : null;
    const lue = source ? await repondreBanqueDemo(texte, source, ajd, perms.includes("banque.voir") ? perms : [...perms, "banque.voir"]) : null;
    if (!lue) return null;
    return { ...lue, droits: await droitsDemo(lue.appel.name) };
  }
  // La réservation de la discussion, par outil, comme la fonction (banque-lecture.js, droitsAReserver).
  async function droitsDemo(nom) {
    return droitsAReserver(nom, data.entites.filter((x) => x.organisation_id === monOrg()).map((x) => ({ id: x.id, permissions: permissionsDans(contexte(), x.id), voit_tout: voitTout(contexte(), x.id) })));
  }
  const convAgentVisible = (c) => {
    if (!c) return false;
    const p = permissionsDans(contexte(), c.entite_id);
    // Discussions réservées (comme la migration 262) : qui parle d'argent ne se relit que par qui tient les mêmes droits. « portee » : la
    // propriétaire de la discussion, ou qui voit toute l'entreprise.
    const tenus = (c.droits_requis || []).every((d) => {
      const [e, code] = d.split(":");
      if (code === "voit_tout") return voitTout(contexte(), e);
      if (code === "portee") return voitTout(contexte(), e) || c.user_id === utilisateur.user_id;
      return permissionsDans(contexte(), e).includes(code);
    });
    return tenus && p.includes("dossiers.ecrire") && (c.user_id === utilisateur.user_id || voitEquipe(p, voitTout(contexte(), c.entite_id)));
  };
  // La carte mixte de la démonstration : seulement quand la personne travaille dans les deux entreprises (comme modeUnifie) et que la demande
  // cite une excursion en bateau et un transfert.
  function carteMixteDemo(entiteId, texte) {
    const ent = data.entites.find((x) => x.id === entiteId);
    const autre = data.entites.find((x) => x.id !== entiteId && marqueUnifiee(x) && marqueUnifiee(x) !== marqueUnifiee(ent));
    if (!marqueUnifiee(ent) || !autre || !["partenaires.lire", "dossiers.ecrire"].every((d) => droit(entiteId, d) && droit(autre.id, d))) return null;
    if (!/(4 islands|four islands|koh rok|phi phi|îles)/i.test(texte) || !/(airport|aéroport|aeroport|transfer|transfert|taxi)/i.test(texte)) return null;
    const secret = marqueUnifiee(ent) === "secret" ? ent : autre;
    const taxi = secret === ent ? autre : ent;
    const exc = data.prestations.find((p) => p.entite_id === secret.id && /4 islands/i.test(p.libelle)) || data.prestations.find((p) => p.entite_id === secret.id);
    const course = data.prestations.find((p) => p.entite_id === taxi.id && /airport/i.test(p.libelle)) || data.prestations.find((p) => p.entite_id === taxi.id);
    if (!exc || !course) return null;
    const j = (n) => ajouterJours(aujourdhui(), n);
    const service = (p, ent2, date, extra = {}) => ({ texte: p ? p.libelle : "", offre: p ? { genre: "prestation", id: p.id } : null, libelle: p ? p.libelle : "", date, heure_pickup: "", lieu_pickup: "Lanta Sand Resort", de: "", vers: "", adultes: 2, enfants: 0, prix: p ? Number(p.prix_vente) * (p.unite === "pp" ? 2 : 1) : null, origine_prix: p ? "catalogue" : "a_fixer", remarque: "", entite_id: ent2 ? ent2.id : null, entreprise: ent2 ? marqueUnifiee(ent2) : "", avertissements: ent2 ? [] : ["entreprise_a_choisir"], ...extra });
    // Le numéro de vol tapé dans la demande (agent-demo.mjs, numeroVolTape) : sur la course vers l'aéroport, comme le vrai assistant.
    const services = [service(course, taxi, j(2), { vol: numeroVolTape(texte) }), service(exc, secret, j(3)), service(null, null, j(4), { texte: "Sunset dinner boat pickup", libelle: "Sunset dinner boat pickup", prix: 1500, origine_prix: "saisi" })];
    if (partageReciproqueDemo(secret, taxi)) setTimeout(() => ecouteurs.forEach((f) => f()), 0);
    return { genre: "dossier", titre: "Séjour de Clara : excursion et transfert", donnees: { client: { nom: "Clara Martin", telephone: "+447700900966", hotel: "Lanta Sand Resort", langue: "en" }, adultes: 2, enfants: 0, bebes: 0, services, entreprises: ["secret", "taxi"] }, avertissements: ["entreprise_a_choisir"] };
  }
  // Les lignes que la fonction lirait pour trouver_vouchers (agent-vouchers.mjs) : Secret ou Taxi, avec les droits de l'écran Réservations
  // (dossiers.lire, jamais « vouchers.seul »), les dossiers visibles seulement ; l'autre entreprise en espace unifié (droits de l'agent et agent
  // allumé chez elle). null si l'outil n'existe pas ici (ZTP, Mook dans Taxi).
  async function sourceVouchers(entiteId) {
    const { vouchersPermis } = await import("./agent-vouchers.mjs");
    const ent = data.entites.find((x) => x.id === entiteId);
    const permis = (id) => vouchersPermis({ fonctionnement: ((data.reglages || {})[id] || {}).fonctionnement, permissions: permissionsDans(contexte(), id) });
    if (!ent || !accessibles().includes(entiteId) || !permis(entiteId)) return null;
    const autre = marqueUnifiee(ent) ? data.entites.find((x) => x.id !== entiteId && marqueUnifiee(x) && marqueUnifiee(x) !== marqueUnifiee(ent) && accessibles().includes(x.id) && ((data.reglages || {})[x.id] || {}).agent_ia === true && ["partenaires.lire", "dossiers.ecrire"].every((d) => droit(x.id, d))) : null;
    const ids = [entiteId, ...(autre && permis(autre.id) ? [autre.id] : [])];
    const dossiers = dossiersVisibles().filter((d) => ids.includes(d.entite_id));
    const visibles = new Set(dossiers.map((d) => d.id));
    const libelle = (id) => ({ secret: "Secret", taxi: "Taxi" })[marqueUnifiee(data.entites.find((x) => x.id === id))] || "";
    return {
      reservations: structuredClone(data.reservations.filter((r) => ids.includes(r.entite_id) && visibles.has(r.dossier_id))),
      dossiers: structuredClone(dossiers),
      clients: structuredClone(data.clients.filter((c) => dossiers.some((d) => d.client_id === c.id))),
      prestations: data.prestations.filter((p) => ids.includes(p.entite_id)).map(({ id, famille, unite, groupe, libelle, libelle_en }) => ({ id, famille, unite, groupe, libelle, libelle_en })),
      permises: new Set(ids),
      marque: (id) => (autre && libelle(id) ? { entreprise: libelle(id) } : {}),
      // Partenaires et compagnies des réglages (non partenaires), comme la fonction.
      noms: [...data.partenaires.filter((p) => ids.includes(p.entite_id)).map((p) => p.nom), ...ids.flatMap((id) => ((data.reglages || {})[id] || {}).compagnies || [])],
    };
  }
  // Les cartes d'un apporteur (agent-whatsapp-demo.mjs) : l'espace unifié comme carteMixteDemo (la personne travaille dans les deux).
  async function cartesApporteurDemoIci(entiteId, wc) {
    const ent = data.entites.find((x) => x.id === entiteId);
    if (!ent) return null;
    const autre = data.entites.find((x) => x.id !== entiteId && marqueUnifiee(x) && marqueUnifiee(x) !== marqueUnifiee(ent));
    const unifie = !!marqueUnifiee(ent) && !!autre && ["partenaires.lire", "dossiers.ecrire"].every((d) => droit(entiteId, d) && droit(autre.id, d));
    const secret = unifie ? (marqueUnifiee(ent) === "secret" ? ent : autre) : null;
    const taxi = unifie ? (secret === ent ? autre : ent) : null;
    const { cartesApporteurDemo } = await import("./agent-whatsapp-demo.mjs");
    return cartesApporteurDemo({ conv: wc, active: ent, secret, taxi, partenaires: data.partenaires, prestations: data.prestations, aujourdhui: aujourdhui() });
  }
  // Comme la base (migration 42) : l'administrateur ne voit que les entreprises de son organisation, l'éditeur du logiciel aucune.
  const monOrg = () => utilisateur.organisation_id || null;
  // Comme option_active() (migration 162) : l'option de l'organisation de la personne connectée.
  const optionDemo = (cle) => ((data.organisations.find((o) => o.id === monOrg()) || {}).options || []).includes(cle);
  const accessibles = () =>
    utilisateur.super_admin
      ? data.entites.filter((e) => monOrg() && e.organisation_id === monOrg()).map((e) => e.id)
      : data.membres.filter((m) => m.user_id === utilisateur.user_id && (data.entites.find((e) => e.id === m.entite_id) || {}).organisation_id === monOrg()).map((m) => m.entite_id);
  // Comme organisation_neuve (migration 45) : active, personne de connecté, aucune fiche client.
  const organisationNeuve = (org) =>
    data.organisations.some((o) => o.id === org && o.statut === "actif") &&
    !data.profils.some((p) => p.organisation_id === org && p.connecte_le) &&
    !data.clients.some((c) => (data.entites.find((e) => e.id === c.entite_id) || {}).organisation_id === org);
  const nomDe = (id) => (data.profils.find((p) => p.user_id === id) || {}).nom || null;

  // Comme controler_client_dossier (migration 46) : un dossier ne prend la fiche d'une autre entreprise que si elle la partage avec la sienne,
  // et seulement pour l'administration qui lit cette fiche. Un dossier déjà relié garde son client.
  const garderClientDossier = (table, avant, apres) => {
    if (table !== "dossiers" || !apres.client_id) return;
    if (avant && avant.client_id === apres.client_id && avant.entite_id === apres.entite_id) return;
    const c = data.clients.find((x) => x.id === apres.client_id);
    if (!c || c.entite_id === apres.entite_id) return;
    if (!(data.partages_clients || []).some((p) => p.source_id === c.entite_id && p.cible_id === apres.entite_id)) throw new Error(tr("Ce client appartient à une autre entreprise qui ne partage pas ses clients avec celle-ci."));
    const ctx = contexte();
    // Comme partage_clients_permis (migration 63) : entre Secret et Taxi, le partage réciproque suffit à qui lit tous les clients de la source.
    const ea = data.entites.find((e) => e.id === c.entite_id);
    const eb = data.entites.find((e) => e.id === apres.entite_id);
    const reciproque = !!marqueUnifiee(ea) && !!marqueUnifiee(eb) && marqueUnifiee(ea) !== marqueUnifiee(eb) && partageReciproque(data.partages_clients || [], c.entite_id, apres.entite_id);
    const permis = partageClientsPermisUnifie({ superAdmin: !!utilisateur.super_admin, permissionsSource: permissionsDans(ctx, c.entite_id), permissionsCible: permissionsDans(ctx, apres.entite_id), voitToutSource: voitTout(ctx, c.entite_id), reciproque });
    if (!permis) throw new Error(tr("Seule l'administration utilise les clients d'une autre entreprise."));
  };
  // Comme garder_entite_client (migration 46) : une fiche utilisée par des dossiers ne change pas d'entreprise.
  const garderEntiteClient = (table, avant, apres) => {
    if (table === "clients" && avant && apres.entite_id && apres.entite_id !== avant.entite_id && data.dossiers.some((d) => d.client_id === avant.id)) throw new Error(tr("Ce client a des dossiers : il ne change pas d'entreprise."));
  };

  // Comme publie_sur_le_site (migration 40) : un bandeau du site ne s'écrit qu'avec « Modifier les réglages ».
  const garderBandeau = (table, entiteId) => {
    if (table === "bandeaux_site" && !(droit(entiteId, "dossiers.ecrire") && droit(entiteId, "reglages.ecrire"))) throw new Error(tr("Le bandeau du site est réservé aux personnes qui ont le droit « Modifier les réglages de l'entreprise »."));
  };

  // Comme le déclencheur de la migration 285 : la devise d'un dossier encaissé ne change plus, quel que soit le geste sur ses documents.
  const garderDeviseDossier = (dossierId, apres) => {
    const avant = data.documents.filter((d) => d.dossier_id === dossierId);
    const d = data.dossiers.find((x) => x.id === dossierId);
    if (!d) return;
    const refus = refusDevise({ documentsAvant: avant, documentsApres: apres(avant), paiements: data.paiements.filter((p) => p.dossier_id === dossierId), deviseEntreprise: (data.reglages[d.entite_id] || {}).devise || "CHF" });
    if (refus) throw new Error(`devise_paiements:${refus.avant}`);
  };

  // Comme commissions_sur_vente et le déclencheur suivre_devise (migration 285) : les commissions calculées d'après la vente se retirent quand
  // le dossier passe en devise étrangère et reviennent (vides seulement) quand il revient dans celle de l'entreprise.
  const deviseEtrangereDe = (dossierId) => {
    const d = data.dossiers.find((x) => x.id === dossierId);
    const entreprise = d ? (data.reglages[d.entite_id] || {}).devise || "" : "";
    return !!entreprise && deviseDuDossier(data.documents.filter((x) => x.dossier_id === dossierId), entreprise) !== entreprise;
  };
  const suivreDevise = (dossierId, avant) => {
    const etranger = deviseEtrangereDe(dossierId);
    if (etranger === avant) return;
    for (const r of data.reservations.filter((x) => x.dossier_id === dossierId && x.paye_sur_place)) {
      const regle = ((data.partenaires_prives || []).find((x) => x.partenaire_id === r.partenaire_id && x.entite_id === r.entite_id) || {}).commission_regle;
      const n = data.reservations_nets.find((x) => x.reservation_id === r.id);
      if (!n || !regle || !["pourcent_vente", "vente_moins_net"].includes(regle.type) || n.commission_recue_le || (n.commission_recue ?? null) !== null) continue;
      if (etranger) {
        if ((n.commission_prevue ?? null) !== null && Number(n.commission_prevue) === Number(n.commission_prevue_auto)) n.commission_prevue = n.commission_prevue_auto = null;
      } else if ((n.commission_prevue ?? null) === null && r.statut !== "annule") {
        const p = r.personnes || {};
        const c = commissionPrevue(regle, { vente: r.montant_vente ?? null, net: n.net_prevu ?? null, adultes: Number(p.adultes) || 0, enfants: Number(p.enfants) || 0 });
        if (c !== null) n.commission_prevue = n.commission_prevue_auto = c;
      }
    }
  };

  // Comme le déclencheur garder_prix_vente (migration 38) : sans le droit « partenaires.prix », un prix de vente ne change pas et un tarif ou un
  // trajet créé naît sans prix.
  const garderPrix = (table, avant, apres) => {
    if (!["prestations", "trajets"].includes(table) || droit(apres.entite_id, "partenaires.prix")) return;
    const n = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
    const enfant = (x) => n(((x && x.details) || {}).enfant);
    // Les prix des périodes et des paliers sont des prix de vente (migration 350).
    const variantes = (x) => ["saisons", "paliers"].map((k) => ((x && x.details) || {})[k] ?? null);
    const prix = table === "prestations" ? (x) => [n(x.prix_vente), enfant(x), ...variantes(x), x.unite || ""] : (x) => [n(x.prix_adulte), n(x.prix_enfant)];
    const change = avant ? JSON.stringify(prix(avant)) !== JSON.stringify(prix(apres)) : prix(apres).slice(0, table === "prestations" ? 4 : 2).some((v) => v !== null);
    if (change) throw new Error(tr("Le prix de vente est réservé aux personnes qui ont le droit « Modifier les prix de vente ». Laissez le prix tel quel, ou demandez à l'administratrice."));
  };

  // Comme le déclencheur remplir_nets (migration 32) : après l'écriture d'une réservation de Secret, le net et la commission prévus suivent le tarif,
  // les personnes et les lignes de facture, sans jamais écraser une valeur saisie à la main (contrôle du 17.11.2026, D2).
  const remplirNets = (r, avant) => {
    // Les nets écrits sur les lignes d'abord (migration 350) : un net qui a suivi fait recalculer celui du service.
    const lignesSuivies = suivreNetsReservation(avant, r, data);
    const suivi = lignesSuivies ? { suivreNet: true } : suiviDeclencheur(avant, r, data);
    if (!suivi) return;
    const n = data.reservations_nets.find((x) => x.reservation_id === r.id) || null;
    const excursions = (entiteId) => ((data.reglages || {})[entiteId] || {}).fonctionnement === "excursions";
    const valeurs = calculerNets(r, n, { ...data, excursions }, { suivreNet: suivi.suivreNet });
    if (!valeurs) return;
    if (n) {
      const details = Object.fromEntries(["net_prevu", "commission_prevue"].filter((k) => (n[k] ?? null) !== (valeurs[k] ?? null)).map((k) => [k, { avant: n[k] ?? null, apres: valeurs[k] }]));
      Object.assign(n, valeurs);
      if (Object.keys(details).length) journaliser("reservations_nets", "update", n, details);
    } else {
      const ligne = { id: uid(), created_at: aujourdhui(), entite_id: r.entite_id, reservation_id: r.id, net_paye: null, paye_le: null, commission_recue: null, commission_recue_le: null, commission_recue_moyen: null, commission_partielle_le: null, commission_ecart_motif: null, commission_ecart_note: null, ...valeurs };
      data.reservations_nets.push(ligne);
      journaliser("reservations_nets", "insert", ligne, Object.fromEntries(["net_prevu", "commission_prevue"].filter((k) => valeurs[k] !== null).map((k) => [k, { avant: null, apres: valeurs[k] }])));
    }
  };

  // Journal tenu à la main, comme le fait le déclencheur de la vraie base.
  // Écrit des valeurs dans des lignes de nets et le note au journal, comme une mise à jour en base. Rend les lignes des services demandés.
  const ecrireNetsLocal = (ecritures, ids) => {
    for (const { reservation_id, valeurs } of ecritures) {
      const n = data.reservations_nets.find((x) => x.reservation_id === reservation_id);
      const details = Object.fromEntries(Object.entries(valeurs).filter(([k, v]) => JSON.stringify(n[k] ?? null) !== JSON.stringify(v ?? null)).map(([k, v]) => [k, { avant: n[k] ?? null, apres: v ?? null }]));
      Object.assign(n, valeurs);
      if (Object.keys(details).length) journaliser("reservations_nets", "update", n, details);
    }
    if (ecritures.length) sauve();
    return data.reservations_nets.filter((x) => ids.includes(x.reservation_id)).map((x) => structuredClone(x));
  };
  const journaliser = (table, action, ligne, details = {}) => {
    // Les tables de nets ne passent pas par le journal, comme dans la vraie base, sauf les nets et commissions des réservations : ceux-là n'y sont lisibles
    // qu'avec le droit « nets » (migration du lot G, 17.11.2026).
    if (PARTENAIRES_NETS.includes(table) && table !== "reservations_nets") return;
    const libelle = { dossiers: ligne.ref, clients: [ligne.prenom, ligne.nom].filter(Boolean).join(" "), catalogue: ligne.libelle, roles: ligne.nom, taches: ligne.titre, pieces_jointes: ligne.nom, partenaires: ligne.nom, prestations: ligne.libelle, trajets: `${ligne.de} → ${ligne.vers}`, reservations: ligne.libelle, reservations_nets: (data.reservations.find((r) => r.id === ligne.reservation_id) || {}).libelle || "", documents: `${ligne.type || ""} ${(data.dossiers.find((d) => d.id === ligne.dossier_id) || {}).ref || ""}`.trim(), paiements: `${ligne.montant} ${(data.dossiers.find((d) => d.id === ligne.dossier_id) || {}).ref || ""}`.trim() }[table] || "";
    // Comme la base (migration 37) : une ligne de nets vise sa réservation, pas la ligne de nets.
    data.journal.unshift({ id: Date.now() + Math.random(), created_at: new Date().toISOString(), entite_id: ligne.entite_id || null, user_id: utilisateur.user_id, table_name: table, action, cible: (table === "reservations_nets" && ligne.reservation_id) || ligne.id || "", libelle, details });
    data.journal.length = Math.min(data.journal.length, 500);
  };

  // Corriger ses erreurs : corbeille du catalogue, déplacer, fusionner, modifier en lot (migrations 340 à 343).
  const corrections = methodesCorrections({ data: () => data, remplacer: (d) => (data = d), sauve: () => sauve(), uid, contexte: () => contexte(), journaliser: (...a) => journaliser(...a), utilisateur: () => utilisateur, remplirNets });
  return {
    mode: "demo",
    rpc: corrections.rpc,
    ...methodesFiche({ data: () => data, sauve: () => sauve(), droit: (e, code) => droit(e, code), journaliser: (...a) => journaliser(...a), uid, utilisateur: () => utilisateur }),
    ...methodesBanque({ data: () => data, sauve: () => sauve(), uid, droit: (e, c) => droit(e, c), optionPrise: () => ((data.organisations.find((o) => o.id === monOrg()) || {}).options || []).includes("banque"), utilisateur: () => utilisateur }),
    async session() {
      return { id: utilisateur.user_id, email: utilisateur.email };
    },
    async connecter() {},
    async deconnecter() {},
    async deconnecterPartout() {},
    // ---- Comptes (lot D) : la démo crée et supprime les comptes dans le navigateur ; les liens sont factices, rien n'est envoyé.
    retourLien() {
      return { type: null, erreur: null };
    },
    async invitation(corps) {
      await new Promise((r) => setTimeout(r, 300));
      const lienDemo = (type) => `${location.origin}${location.pathname}?demo#demo-${type}-${Math.random().toString(36).slice(2, 10)}`;
      // Nouveau client (éditeur seulement), comme la fonction « invitation » puis creer_organisation : l'organisation et son administrateur.
      if (corps.action === "creer_client") {
        if (!utilisateur.plateforme) return { erreur: "droit_manquant" };
        const email = String(corps.email || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { erreur: "email_invalide" };
        const nomOrg = String(corps.organisation || "").trim().slice(0, 120);
        if (!nomOrg) return { erreur: "organisation_invalide" };
        if (data.profils.some((p) => (p.email || "").toLowerCase() === email)) return { erreur: "deja_inscrit" };
        const org = { id: uid(), nom: nomOrg, fuseau: corps.fuseau || "Asia/Bangkok", langue: corps.langue === "fr" ? "fr" : "en", statut: "actif", options: [], pays: null, indicatif: null, locale: null, devise: null, created_at: new Date().toISOString() };
        data.organisations.push(org);
        const p = { user_id: uid(), email, nom: corps.nom || null, super_admin: true, plateforme: false, actif: true, organisation_id: org.id, langue: org.langue, connecte_le: null, created_at: new Date().toISOString() };
        data.profils.push(p);
        sauve();
        return { user_id: p.user_id, organisation_id: org.id, lien: lienDemo("invitation") };
      }
      // Reprise d'un client créé à moitié (comme client_a_reprendre) : un nouveau lien pour sa première administratrice.
      if (corps.action === "reprendre_client") {
        if (!utilisateur.plateforme) return { erreur: "droit_manquant" };
        if (!organisationNeuve(corps.organisation_id)) return { erreur: "client_en_service" };
        const cible = data.profils.filter((p) => p.organisation_id === corps.organisation_id && p.super_admin && p.actif).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))[0];
        if (!cible) return { erreur: "personne_inconnue" };
        return { lien: lienDemo("mot-de-passe"), email: cible.email, nom: cible.nom || "", langue: cible.langue || "en", user_id: cible.user_id };
      }
      if (!utilisateur.super_admin) return { erreur: "droit_manquant" };
      if (corps.action === "inviter") {
        const email = String(corps.email || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { erreur: "email_invalide" };
        if (data.profils.some((p) => (p.email || "").toLowerCase() === email)) return { erreur: "deja_inscrit" };
        const acces = corps.acces || [];
        if (!acces.every((a) => data.roles.some((r) => r.id === a.role_id && r.entite_id === a.entite_id))) return { erreur: "acces_invalide" };
        // Invitation en attente (migration 230) : envoyée maintenant, valable 24 heures comme le lien de la vraie base, personne de connecté.
        const p = { user_id: uid(), email, nom: corps.nom || null, super_admin: false, actif: true, langue: corps.langue || null, organisation_id: monOrg(), connecte_le: null, invite_le: new Date().toISOString(), expire_le: new Date(Date.now() + HEURES_LIEN * 3600e3).toISOString(), created_at: new Date().toISOString() };
        data.profils.push(p);
        for (const a of acces) data.membres.push({ user_id: p.user_id, entite_id: a.entite_id, role_id: a.role_id });
        sauve();
        return { user_id: p.user_id, lien: lienDemo("invitation"), expire_le: p.expire_le };
      }
      const cible = data.profils.find((p) => p.user_id === corps.user_id && p.organisation_id === monOrg());
      if (!cible) return { erreur: "personne_inconnue" };
      if (corps.action === "lien_mot_de_passe") {
        // Un nouveau lien renouvelle la validité d'une invitation en attente (comme le journal de la fonction « invitation »).
        if (cible.invite_le && !cible.connecte_le) Object.assign(cible, { invite_le: new Date().toISOString(), expire_le: new Date(Date.now() + HEURES_LIEN * 3600e3).toISOString() }), sauve();
        return { lien: lienDemo("mot-de-passe"), expire_le: new Date(Date.now() + HEURES_LIEN * 3600e3).toISOString() };
      }
      // Comme annuler_invitation (R398-14) : un compte déjà connecté n'est plus une invitation.
      if (corps.action === "annuler_invitation" && cible.connecte_le) return { erreur: "deja_connecte" };
      if (corps.action === "supprimer" || corps.action === "annuler_invitation") {
        if (cible.user_id === utilisateur.user_id) return { erreur: "soi_meme" };
        if (cible.super_admin && data.profils.filter((p) => p.super_admin && p.actif && p.organisation_id === monOrg()).length <= 1) return { erreur: "derniere_administratrice" };
        data.profils = data.profils.filter((p) => p !== cible);
        data.membres = data.membres.filter((m) => m.user_id !== cible.user_id);
        for (const d of data.dossiers) if (d.responsable_id === cible.user_id) d.responsable_id = null;
        sauve();
        return { ok: true };
      }
      return { erreur: "action_inconnue" };
    },
    // Mise en route d'un client (migration 45, installer_entreprise) : mêmes contrôles que la base, données du modèle métier.
    async installerEntreprise({ organisation, nom, slug, reglages, roles, catalogue }) {
      await new Promise((r) => setTimeout(r, 200));
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      if (!data.organisations.some((o) => o.id === organisation)) throw new Error(tr("Organisation inconnue"));
      if (data.entites.some((e) => e.organisation_id === organisation)) throw new Error(tr("Cette organisation a déjà une entreprise : son administrateur règle la suite"));
      if (!organisationNeuve(organisation)) throw new Error(tr("Client déjà en service ou suspendu : son administrateur règle la suite"));
      if (!roles.length || !roles[0].tous_droits || roles.slice(1).some((r) => r.tous_droits)) throw new Error(tr("Rôles invalides"));
      const e = { id: uid(), created_at: aujourdhui(), slug, nom, actif: true, ordre: 1, organisation_id: organisation };
      data.entites.push(e);
      data.reglages[e.id] = structuredClone(reglages);
      // Comme la base : seul l'Administrateur (premier rôle) est un rôle système « tous droits », les autres restent modifiables par le client.
      for (const [i, r] of roles.entries()) data.roles.push({ id: uid(), created_at: aujourdhui(), entite_id: e.id, ...structuredClone(r), systeme: i === 0, tous_droits: i === 0 });
      for (const [i, c] of (catalogue || []).entries()) data.catalogue.push({ id: uid(), created_at: aujourdhui(), entite_id: e.id, ...structuredClone(c), ordre: i + 1, actif: true });
      sauve();
      return e.id;
    },
    // Pays d'un client neuf (comme regler_contexte_client, migration 243) : l'éditeur seul, jamais par-dessus une valeur déjà là.
    async reglerContexteClient(organisation, champs) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      const o = data.organisations.find((x) => x.id === organisation);
      if (!o) throw new Error(tr("Organisation inconnue"));
      if (!organisationNeuve(organisation)) throw new Error(tr("Client déjà en service ou suspendu : son administrateur règle la suite"));
      for (const k of ["pays", "indicatif", "locale", "devise"]) o[k] = o[k] || String(champs[k] || "").trim() || null;
      sauve();
      return true;
    },
    // Créer une entreprise d'un seul geste (comme creer_entreprise, migration 230) : administration de l'organisation, code libre, clé
    // d'envoi idempotente (un double clic rend la même entreprise).
    async creerEntreprise({ nom, slug, reglages, roles, catalogue, cle }) {
      await new Promise((r) => setTimeout(r, 300));
      if (!utilisateur.super_admin || !monOrg()) throw Object.assign(new Error(tr("Réservé à l'administration de l'organisation")), { code: "42501" });
      data.cles_entreprises = data.cles_entreprises || {};
      if (cle && data.cles_entreprises[cle] && data.entites.some((e) => e.id === data.cles_entreprises[cle])) return data.cles_entreprises[cle];
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug || "")) throw Object.assign(new Error(tr("Code court invalide")), { code: "22023" });
      if (data.entites.some((e) => e.organisation_id === monOrg() && e.slug === slug)) throw Object.assign(new Error("code_pris"), { code: "23505" });
      if (!roles.length || !roles[0].tous_droits || roles.slice(1).some((r) => r.tous_droits)) throw Object.assign(new Error(tr("Rôles invalides")), { code: "22023" });
      const ordre = Math.max(0, ...data.entites.filter((e) => e.organisation_id === monOrg()).map((e) => e.ordre || 0)) + 1;
      const e = { id: uid(), created_at: aujourdhui(), slug, nom: String(nom).trim(), actif: true, ordre, organisation_id: monOrg() };
      data.entites.push(e);
      data.reglages[e.id] = structuredClone(reglages);
      for (const [i, r] of roles.entries()) data.roles.push({ id: uid(), created_at: aujourdhui(), entite_id: e.id, ...structuredClone(r), systeme: true, tous_droits: i === 0 });
      for (const [i, c] of (catalogue || []).entries()) data.catalogue.push({ id: uid(), created_at: aujourdhui(), entite_id: e.id, ...structuredClone(c), ordre: i + 1, actif: true });
      if (cle) data.cles_entreprises[cle] = e.id;
      sauve();
      return e.id;
    },
    // Invitations en attente (comme invitations_en_attente, migration 230) : les comptes invités dans cette démo, jamais connectés.
    async invitationsEnAttente() {
      if (!utilisateur.super_admin) return [];
      return data.profils.filter((p) => p.organisation_id === monOrg() && p.invite_le && !p.connecte_le).map((p) => ({ user_id: p.user_id, envoye_le: p.invite_le, expire_le: p.expire_le || null }));
    },
    // Liste des clients de l'éditeur (comme clients_plateforme, migration 45).
    async clientsPlateforme() {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      return data.organisations
        .map((o) => ({ ...o, entreprises: data.entites.filter((e) => e.organisation_id === o.id).length, neuve: organisationNeuve(o.id), admin_email: (data.profils.filter((p) => p.organisation_id === o.id && p.super_admin).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))[0] || {}).email || null }))
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    },
    async motDePasseOublie() {},
    async changerMotDePasse() {
      await new Promise((r) => setTimeout(r, 200));
    },
    async historiqueReglages(entiteId) {
      return structuredClone(data.reglages_historique.filter((x) => x.entite_id === entiteId).slice(0, 20));
    },
    // Factures pour la fiduciaire (migration 28) : mêmes règles que les fonctions de la base, sur les données du navigateur.
    async fiduciaireListe() {
      return structuredClone(facturesVisibles(data, { droit, voit }));
    },
    async delaisCorbeille() { const c = effacement().conservation; const r = (() => { try { return c(); } catch { return null; } })(), j = (f) => (r && r.active ? Math.min(90, r.familles.find((x) => x.famille === f).jours) : 90); return { dossiers: j("corbeille"), documents: j("documents_historique") }; },
    async dossierSuppression(dossierId) {
      const rs = new Set(data.reservations.filter((r) => r.dossier_id === dossierId).map((r) => r.id));
      return { jours: (await this.delaisCorbeille()).dossiers, factures: data.fiduciaire_factures.filter((f) => rs.has(f.reservation_id)).map((f) => f.numero).sort(), releves: [...new Set(data.fiduciaire_releves.filter((x) => (x.envoye_le || x.telecharge_le) && ((x.contenu || {}).lignes || []).some((l) => rs.has(l.reservation_id))).map((x) => String(x.mois).slice(0, 7)))].sort() };
    },
    async fiduciaireMigration36() {
      return true;
    },
    // Compte d'un partenaire chauffeur (migration 115), avec les règles des fonctions de la base (courses-partenaire-calc.mjs).
    async partenaireAcces() {
      const a = accesLocal(data, utilisateur.user_id);
      return a ? { partenaire: a.partenaire.nom, contact: ((a.partenaire.contact || {}).personne || "").trim() || a.partenaire.nom, entreprise: a.entite.nom, devise: a.devise } : null;
    },
    async partenaireCourses() {
      return structuredClone(coursesLocales(data, utilisateur.user_id, aujourdhui()));
    },
    async partenaireSaisirCommission(reservationId, montant) {
      const valeurs = saisieLocale(data, utilisateur.user_id, aujourdhui(), reservationId, montant);
      const r = data.reservations.find((x) => x.id === reservationId);
      const n = data.reservations_nets.find((x) => x.reservation_id === reservationId);
      if (n) Object.assign(n, valeurs);
      else if (montant !== null) data.reservations_nets.push({ id: uid(), entite_id: r.entite_id, reservation_id: r.id, net_prevu: null, net_paye: null, paye_le: null, net_prevu_auto: null, commission_prevue_auto: null, commission_recue: null, commission_recue_le: null, ...valeurs });
      sauve();
      return montant;
    },
    // Payer un partenaire et annuler un paiement (migration 236), avec les règles de nets_payer et de nets_annuler_paiement
    // (paiements-partenaire-calc.mjs) : tout est contrôlé avant la première écriture.
    async netsPayer({ lignes, lot, date, moyen = null, note = null }) {
      const outils = { reservationDe: (id) => data.reservations.find((x) => x.id === id) || null, netDe: (r) => data.reservations_nets.find((x) => x.reservation_id === r.id) || null, ecartees: new Set(data.dossiers.filter((d) => d.annule).map((d) => d.id)), ajd: jourLocalDe(contexteDe((data.organisations || []).find((o) => o.id === utilisateur.organisation_id) || null)), lotAncien: uid };
      return ecrireNetsLocal(ecrituresPaiement({ lignes, lot, date, moyen, note }, outils), lignes.map((x) => x.reservation_id));
    },
    // Démonstration : pas de sortie en banque à lire (comme une base sans la migration 217).
    async banqueNetsSortis() {
      return [];
    },
    // Démonstration : pas de liste de sorties en attente, l'écran calcule sur le total.
    async netsSortiesEnAttente() {
      return null;
    },
    // Comme nets_trancher_sorties. La démonstration n'a pas de sortie en banque : sans rien en attente, la réponse est sans effet.
    async netsTrancherSorties(reponse) {
      const sortis = new Map((await this.banqueNetsSortis()).map((x) => [x.net_id, x]));
      const outils = { reservationDe: (id) => data.reservations.find((x) => x.id === id) || null, netDe: (r) => data.reservations_nets.find((x) => x.reservation_id === r.id) || null, sortieDe: (n) => sortis.get(n.id) || null, identifiant: uid };
      return ecrireNetsLocal(ecrituresReponseSortie(reponse, outils), [reponse.reservation_id]);
    },
    async netsAnnulerPaiement(vus) {
      const outils = { reservationDe: (id) => data.reservations.find((x) => x.id === id) || null, netDe: (r) => data.reservations_nets.find((x) => x.reservation_id === r.id) || null };
      return ecrireNetsLocal(ecrituresAnnulation(vus, outils), vus.map((x) => x.reservation_id));
    },
    // Corriger une commission (migration 119), avec les contrôles de corriger_commission : tout est vérifié avant la première écriture.
    async corrigerCommission(args) {
      const res = corrigerLocal(data, droit, args, { ajd: aujourdhui(), maintenant: new Date().toISOString() });
      sauve();
      return structuredClone(res);
    },
    async fiduciaireAPreparer() {
      return structuredClone(aPreparerLocal(data, { droit, resumeDe, voit }));
    },
    async fiduciaireEmettre(reservationId, date = null, attendu = null) {
      const id = emettreLocal(data, { droit, resumeDe, voit, utilisateurId: utilisateur.user_id, aujourdhui: aujourdhui() }, reservationId, date, attendu);
      sauve();
      return id;
    },
    async fiduciaireAnnuler(reservationId, date = null, destinataire = null) {
      const id = annulerLocal(data, { droit, aujourdhui: aujourdhui() }, reservationId, date, destinataire);
      sauve();
      return id;
    },
    async fiduciaireEnvoyer(ids, date) {
      const n = envoyerLocal(data, { droit, utilisateurId: utilisateur.user_id, aujourdhui: aujourdhui() }, ids, date);
      sauve();
      return n;
    },
    async fiduciaireCalcul(reservationId) {
      return calculLocal(data, { droit, resumeDe, voit }, reservationId);
    },
    async fiduciaireVenteConvertie(reservationId, montant, vu = null) {
      const v = venteConvertieLocale(data, { droit, resumeDe, voit }, reservationId, montant, vu);
      sauve();
      return v;
    },
    // Réponses aux questions de la comptabilité (migration 261) : lire et écrire demandent de voir la fiche, dans son entreprise.
    async comptaReponses(entiteIds) {
      return structuredClone(data.comptabilite_reponses.filter((x) => entiteIds.includes(x.entite_id) && voitFiche(x)));
    },
    async comptaRepondre(p) {
      return comptaRepondreLocal(data, { droit, voitFiche, sauve, redecouper: this.redecouper, signer: (x) => ({ id: uid(), ...x, cree_le: new Date().toISOString(), cree_par: utilisateur.user_id }) }, p);
    },
    async banqueDevisesCachees(organisationId) {
      if (!data.entites.some((e) => e.organisation_id === organisationId && droit(e.id, "banque.voir"))) return null;
      return [...new Set(data.banque_comptes.filter((c) => c.actif && c.organisation_id === organisationId && !droit(c.entite_id, "banque.voir")).map((c) => String(c.devise).toUpperCase()))].sort();
    },
    async comptaRedemander(entiteId, cle) {
      const x = data.comptabilite_reponses.find((y) => y.entite_id === entiteId && y.cle === cle);
      if (!x || !droit(entiteId, "dossiers.ecrire") || !voitFiche(x)) throw new Error("compta_change");
      data.comptabilite_reponses = data.comptabilite_reponses.filter((y) => y !== x);
      sauve();
    },
    async banquePartsDisparues(organisationId) {
      return data.banque_rapprochements.filter((x) => x.statut === "valide" && x.organisation_id === organisationId && droit(x.entite_id, "banque.voir") && partDisparue(data, x)).map((x) => x.id);
    },
    async banqueContreparties(organisationId) {
      return structuredClone(data.banque_contreparties.filter((x) => x.organisation_id === organisationId));
    },
    async banquePartsFiches(organisationId) {
      return structuredClone(data.banque_rapprochements.filter((x) => x.statut === "valide" && x.cible_id && x.organisation_id === organisationId && droit(x.entite_id, "banque.voir")).map(({ id, mouvement_id, cible, cible_id, montant, statut }) => ({ id, mouvement_id, cible, cible_id, montant, statut })));
    },
    // Relevés mensuels par partenaire (migration 207), mêmes règles que la base (releves-local.mjs).
    async relevesListe(entiteId, mois) {
      return relevesListeLocal(data, contexteReleves(), entiteId, mois);
    },
    async releveLignes(entiteId, mois) {
      return releveLignesLocales(data, contexteReleves(), entiteId, mois);
    },
    async relevePreparer(entiteId, partenaireCle, mois) {
      const id = preparerReleveLocal(data, contexteReleves(), entiteId, partenaireCle, mois);
      sauve();
      return id;
    },
    async relevesEnvoyer(ids, date) {
      const n = envoyerRelevesLocal(data, contexteReleves(), ids, date);
      sauve();
      return n;
    },
    async releveRetirerEnvoi(id) {
      retirerEnvoiLocal(data, contexteReleves(), id);
      sauve();
    },
    async releveNoterTelechargement(id) {
      noterTelechargementLocal(data, contexteReleves(), id);
      sauve();
    },
    async suiviRappels() {
      return null;
    },
    // Démonstration : une demande arrive du site, comme l'écrirait la fonction « demande-site ».
    // En direct, comme Supabase Realtime : une demande simulée ici, ou une écriture de la démo dans un autre onglet de ce navigateur
    // (événement « storage »), prévient l'outil, qui relit (synchroniser) au lieu d'attendre la minute suivante.
    synchronisable: true,
    ecouter(tables, rappel) {
      const prevenir = () => tables.forEach((t) => rappel(t));
      ecouteurs.add(prevenir);
      const autreOnglet = (e) => {
        if (e.key !== CLE) return;
        // Les données de l'autre onglet, sans changer l'utilisatrice de démo choisie ici.
        const ici = utilisateur.user_id;
        charge();
        utilisateur = data.profils.find((p) => p.user_id === ici) || utilisateur;
        prevenir();
      };
      if (typeof window !== "undefined") window.addEventListener("storage", autreOnglet);
      return () => {
        ecouteurs.delete(prevenir);
        if (typeof window !== "undefined") window.removeEventListener("storage", autreOnglet);
      };
    },
    async simulerDemandeSite(entiteId) {
      const e = data.entites.find((x) => x.id === entiteId);
      const modele = demandesDemo({ entites: data.entites, ajd: aujourdhui(), ajouterJours, uid }).find((d) => d.entite_id === entiteId && d.statut === "nouvelle");
      if (!e || !modele) return null;
      const ligne = { ...modele, id: uid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ref: `${modele.ref.split("-")[0]}-${Math.random().toString(36).slice(2, 6).toUpperCase()}` };
      data.demandes_site.push(ligne);
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return structuredClone(ligne);
    },
    // Boîte WhatsApp. En direct comme le reste de la démo (même liste d'écouteurs, prévenue à chaque écriture d'un autre onglet).
    ecouterWhatsApp(tables, rappel, { surEtat = () => {} } = {}) {
      const arreter = this.ecouter(tables, rappel);
      // Pas de Realtime en démonstration : le « canal » est toujours là, aucun repli ni pastille, sauf coupure simulée (bouchon ci-dessous).
      canalDemo = { rappel, surEtat, etat: "abonne" };
      setTimeout(() => surEtat("abonne"), 0);
      return () => {
        arreter();
        canalDemo = null;
      };
    },
    etatDirect: () => ({ direct: "abonne", whatsapp: canalDemo ? canalDemo.etat : "abonne" }),
    // Bouchon du canal WhatsApp (29.11.2026, mesure de l'écran fluide, scripts/whatsapp-mesure-demo.js) : un événement Realtime avec sa charge
    // utile, comme Supabase la donne (eventType, new, old). Canal coupé : l'événement est perdu, comme en vrai (aucun rejeu à la reconnexion).
    simulerEvenementWhatsApp(table, charge) {
      if (!canalDemo || canalDemo.etat !== "abonne") return false;
      canalDemo.rappel(table, charge);
      return true;
    },
    // L'état du canal simulé : « coupe » (CHANNEL_ERROR, TIMED_OUT, CLOSED), « reconnexion », « abonne ».
    simulerCanalWhatsApp(etatCanal) {
      if (!canalDemo) return false;
      canalDemo.etat = etatCanal;
      canalDemo.surEtat(etatCanal);
      return true;
    },
    // Un statut d'envoi qui change (sent, finalized, read), annoncé par le canal simulé.
    async simulerStatutWhatsApp(messageId, statut) {
      const m = data.whatsapp_messages.find((x) => x.id === messageId);
      if (!m) return null;
      Object.assign(m, { statut_envoi: statut, statut_le: new Date().toISOString() });
      sauve();
      this.simulerEvenementWhatsApp("whatsapp_messages", { eventType: "UPDATE", new: { id: m.id, conversation_id: m.conversation_id } });
      return structuredClone(m);
    },
    async reveillerDirect() {},
    // Relecture ciblée de la boîte WhatsApp, avec les mêmes droits que le chargement complet.
    async chargerWhatsApp() {
      const tout = await this.charger();
      return Object.fromEntries(Object.entries(tout).filter(([k]) => k.startsWith("whatsapp_")));
    },
    // Comme la base : la date du dernier message du client, ou null.
    async whatsappDernierEntrant(conversationId) {
      if (!conversationLue(conversationId)) return null;
      const d = data.whatsapp_messages.filter((m) => m.conversation_id === conversationId && m.sens === "entrant").map((m) => m.envoye_le).sort().pop();
      return d || null;
    },
    // Comme la base : quelques messages par identifiant, ceux de cette conversation seulement.
    async whatsappMessagesIds(conversationId, ids) {
      if (!conversationLue(conversationId)) return [];
      const voulus = new Set(ids || []);
      return structuredClone(data.whatsapp_messages.filter((m) => m.conversation_id === conversationId && voulus.has(m.id)));
    },
    async whatsappMessages(conversationId, { limite = 500, avant = "" } = {}) {
      if (!conversationLue(conversationId)) return [];
      // `avant` : curseur { le, id } comme la base (R371-03), même ordre que l'écran.
      const tous = data.whatsapp_messages.filter((m) => m.conversation_id === conversationId && (!avant || avantCurseur(m, avant))).sort(ordreMessages);
      // Comme la base : les plus récents seulement quand on en demande moins (repli de l'écran WhatsApp).
      return structuredClone(limite < 500 || avant ? tous.slice(-Math.min(500, limite)) : tous);
    },
    // Comme whatsapp_rechercher (migration 67) : seulement les conversations que la personne lit, jamais un contact personnel (PR B).
    async whatsappRechercher(q, { lim = 20 } = {}) {
      if (!litWhatsApp(null)) return [];
      const { rechercheDemo } = await import("./agent-whatsapp-demo.mjs");
      const convs = data.whatsapp_conversations.filter((c) => c.organisation_id === monOrg() && litWhatsApp(c.entite_id) && c.reponses !== "jamais");
      const ids = new Set(convs.map((c) => c.id));
      // Le texte entier, comme la base : l'écran le masque puis le coupe autour du mot (extraitAutour).
      return rechercheDemo(q, convs, data.whatsapp_messages.filter((m) => ids.has(m.conversation_id)), Math.min(50, Math.max(1, lim)));
    },
    // « Préparer une réponse » en démonstration : une proposition « en_cours » tout de suite, puis une réponse fictive après un court délai,
    // annoncées comme le ferait Realtime. Prépare même pour un message que le tri a écarté, comme la fonction ; jamais pour un Contact personnel
    // (contact_personnel, revue de sécurité de la PR 299).
    async whatsappPreparer(conversationId, { delai = 1500 } = {}) {
      const c = conversationEcrite(conversationId);
      if (!c) return { erreur: "droit_manquant" };
      if (c.reponses === "jamais") return { erreur: "contact_personnel" };
      const derniers = data.whatsapp_messages.filter((m) => m.conversation_id === c.id).sort((a, b) => Date.parse(a.envoye_le) - Date.parse(b.envoye_le));
      const dernier = derniers[derniers.length - 1];
      if (!dernier || dernier.sens !== "entrant") return { erreur: "rien_a_repondre" };
      const entite = data.entites.find((e) => e.id === c.entite_id) || data.entites.find((e) => marqueLocale(e) === "secret") || null;
      for (const p of data.whatsapp_propositions) if (p.conversation_id === c.id && ["a_faire", "en_cours"].includes(p.statut)) p.statut = "remplacee";
      const p = { id: uid(), cree_le: new Date().toISOString(), conversation_id: c.id, message_id: dernier.id, entite_id: entite ? entite.id : null, statut: "en_cours", texte: null, langue: "en", avertissements: [], entreprise_proposee: c.entite_id ? null : marqueLocale(entite), erreur: null, traitee_le: null, traitee_par: null, traitee_par_quoi: null };
      data.whatsapp_propositions.push(p);
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      setTimeout(() => {
        const prenom = String(c.nom || "").split(/\s+/)[0];
        Object.assign(p, { statut: "a_faire", texte: `${prenom ? `Hi ${prenom}!` : "Hi!"} I check and come back to you in a few minutes 🙏\n\nWhich hotel are you staying at?` });
        sauve();
        ecouteurs.forEach((f) => f());
      }, delai);
      return { ok: true };
    },
    // Comme doublons_clients_partages (migration 63) : seulement pour qui lit tous les clients de Secret et de Taxi.
    async doublonsClients() {
      const ids = new Set(accessibles());
      const unifiees = data.entites.filter((e) => ids.has(e.id) && e.organisation_id === monOrg() && marqueUnifiee(e));
      if (unifiees.length !== 2 || !unifiees.every((e) => droit(e.id, "clients.lire") && voitTout(contexte(), e.id))) return [];
      // Le partage réciproque Secret et Taxi que la migration 63 pose en base, posé ici à la première lecture de la liste (et à la première
      // carte mixte) : la fusion du doublon semé en dépend. Pas au chargement, la démo de départ ne partage que les clients de l'agence
      // (gestion-partage-clients).
      if (partageReciproqueDemo(unifiees[0], unifiees[1])) (sauve(), setTimeout(() => ecouteurs.forEach((f) => f()), 0));
      return doublonsLocaux(data.clients, unifiees);
    },
    async whatsappConversation(id) {
      const c = conversationLue(id);
      return c ? { id: c.id, entite_id: c.entite_id, client_id: c.client_id, dossier_id: c.dossier_id, telephone: c.telephone || "", nom: c.nom || "", partenaire_id: c.partenaire_id || null, ...(c.type_contact ? { type_contact: c.type_contact } : {}), ...(c.reponses ? { reponses: c.reponses } : {}) } : null;
    },
    // Demandes du site et WhatsApp reliés (migration 72), avec les contrôles de demande_site_relier et whatsapp_relier_apres_demande.
    // Prix du site (migration 330) : mêmes règles que la base, sur les données du navigateur (prix-site-local.mjs, chargé à la demande).
    async prixSite(action, args = {}) {
      const { prixSiteLocal } = await import("./prix-site-local.mjs");
      const ctx = contexte();
      const nomDe = (id) => ((data.profils.find((p) => p.user_id === id) || {}).nom || "");
      const r = prixSiteLocal({ data, action, args, userId: utilisateur.user_id, nomDe, droit, voitTout: (e) => voitTout(ctx, e), uid });
      sauve();
      return r;
    },
    async demandeSite(id) {
      const d = demandeLue(id);
      return d ? { id: d.id, statut: d.statut, dossier_id: d.dossier_id, updated_at: d.updated_at } : null;
    },
    // Comme demandes_site lue par une personne connectée : la demande de cette référence que ses droits lui laissent voir.
    async demandeSiteParRef(ref, entiteId) {
      if (!ref || !entiteId) return null;
      const lues = data.demandes_site.filter((d) => d.ref === ref && d.entite_id === entiteId && demandeLue(d.id)).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      return lues[0] || null;
    },
    async demandeSiteRelier(demandeId, dossierId) {
      const d = data.demandes_site.find((x) => x.id === demandeId);
      const lue = demandeLue(demandeId);
      const dossier = data.dossiers.find((x) => x.id === dossierId) || null;
      const org = dossier ? (data.entites.find((e) => e.id === dossier.entite_id) || {}).organisation_id : null;
      const telephones = telephonesDuDossier({ dossier, clients: data.clients, conversations: (data.whatsapp_conversations || []).filter((w) => w.organisation_id === org) });
      const litDossier = !!dossier && accessibles().includes(dossier.entite_id) && droit(dossier.entite_id, "dossiers.lire");
      const motif = refusLienDemande({ demande: d, dossier, telephones, lit: !!lue, ecrit: !!lue && droit(d.entite_id, "dossiers.ecrire"), litDossier });
      if (motif) return { relie: false, motif, ...(motif === "deja_traitee" ? { dossier_id: d.dossier_id } : {}) };
      const le = new Date().toISOString();
      const decision = { ...(d.decision || {}), relie: { depuis: "dossier", le, dossier_id: dossier.id } };
      Object.assign(d, { statut: "confirmee", dossier_id: dossier.id, decision, traitee_le: le, traitee_par: utilisateur.user_id, updated_at: le });
      journaliser("demandes_site", "update", d, { statut: { avant: "nouvelle", apres: "confirmee" }, dossier_id: { avant: null, apres: dossier.id } });
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return { relie: true, motif: "relie", demande: structuredClone(d) };
    },
    // Comme demande_site_delier : un lien posé d'office se défait 24 heures, la demande redevient « nouvelle », sans dossier ni traitement.
    async demandeSiteDelier(demandeId) {
      const d = demandeLue(demandeId);
      const motif = refusDelier(d, { lit: !!d, ecrit: !!d && droit(d.entite_id, "dossiers.ecrire") });
      if (motif) return { delie: false, motif };
      const le = new Date().toISOString();
      const { relie, ...reste } = d.decision || {};
      Object.assign(d, { statut: "nouvelle", dossier_id: null, decision: { ...reste, delie: { le, dossier_id: d.dossier_id } }, traitee_le: null, traitee_par: null, updated_at: le });
      journaliser("demandes_site", "update", d, { statut: { avant: "confirmee", apres: "nouvelle" }, dossier_id: { avant: relie && relie.dossier_id, apres: null } });
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return { delie: true, motif: "delie", demande: structuredClone(d) };
    },
    // Comme demande_site_rouvrir (migration 280) : refusée ou classée, ou confirmée sans dossier vivant, la demande redevient « nouvelle ».
    async demandeSiteRouvrir(demandeId) {
      const d = demandeLue(demandeId);
      const dossier = d && d.dossier_id ? data.dossiers.find((x) => x.id === d.dossier_id) || null : null;
      const motif = refusRouvrir(d, { lit: !!d, ecrit: !!d && droit(d.entite_id, "dossiers.ecrire"), dossier });
      if (motif) return { ok: false, motif };
      const le = new Date().toISOString();
      const reste = { ...(d.decision || {}) };
      delete reste.final;
      delete reste.relie;
      const avant = { statut: d.statut, dossier_id: d.dossier_id };
      Object.assign(d, { statut: "nouvelle", dossier_id: null, decision: { ...reste, rouvertes: [...(Array.isArray(reste.rouvertes) ? reste.rouvertes : []), { le, par: utilisateur.user_id, statut: avant.statut, dossier_id: avant.dossier_id }] }, traitee_le: null, traitee_par: null, updated_at: le });
      journaliser("demandes_site", "update", d, { statut: { avant: avant.statut, apres: "nouvelle" }, dossier_id: { avant: avant.dossier_id, apres: null } });
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return { ok: true, motif: "rouverte", demande: structuredClone(d) };
    },
    async whatsappRelierApresDemande(demandeId) {
      const d = demandeLue(demandeId);
      if (!d) return { relie: false, motif: "introuvable" };
      if (!droit(d.entite_id, "dossiers.ecrire")) return { relie: false, motif: "droit" };
      const ent = data.entites.find((e) => e.id === d.entite_id);
      const dossier = data.dossiers.find((x) => x.id === d.dossier_id && x.entite_id === d.entite_id) || null;
      const fiche = dossier ? data.clients.find((c) => c.id === dossier.client_id) : null;
      const r = liaisonApresDemande({
        demande: d,
        dossier,
        clientEntiteId: fiche ? fiche.entite_id : null,
        boite: !!marqueLocale(ent),
        ecrit: ecritWhatsApp(d.entite_id),
        conversations: conversationsDuNumero({ conversations: data.whatsapp_conversations || [], telephone: d.telephone, organisationId: ent && ent.organisation_id }),
      });
      if (r.action !== "relier") return { relie: r.motif === "deja_fait", motif: r.motif };
      const w = r.conversation;
      const le = new Date().toISOString();
      // Comme la base : rangée pour le client d'une demande acceptée, la source est « client » ; les réponses préparées pour l'autre
      // entreprise partent. Aucune fiche cherchée par le numéro : seule celle du dossier, si elle est de cette entreprise (patch).
      if (r.patch.entite_id) {
        Object.assign(w, { entite_source: "client" });
        for (const p of data.whatsapp_propositions) if (p.conversation_id === w.id && ["a_faire", "en_cours"].includes(p.statut) && p.entite_id !== r.patch.entite_id) p.statut = "remplacee";
      }
      Object.assign(w, r.patch, { updated_at: le });
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return { relie: true, motif: "relie", conversation: { id: w.id, entite_id: w.entite_id, entite_source: w.entite_source, client_id: w.client_id, dossier_id: w.dossier_id, updated_at: w.updated_at } };
    },
    async whatsappProposition(id) {
      const p = data.whatsapp_propositions.find((x) => x.id === id);
      return p && conversationLue(p.conversation_id) ? { id: p.id, statut: p.statut } : null;
    },
    // Le navigateur de démo ne garde aucun fichier : pas de lien, l'écran le dit. Sauf les photos dessinées de la conversation de démo
    // (demo-photos.mjs), rendues après un court délai, comme un lien signé demandé au stockage.
    async whatsappLienMedia(media) {
      if (media && String(media.chemin || "").startsWith("demo-vocal:")) return vocalDemo();
      const image = imagePhotoDemo(media && media.chemin);
      if (!image) return null;
      await new Promise((r) => setTimeout(r, 150 + Math.round(Math.random() * 600)));
      return image;
    },
    // Démonstration : un message du client arrive dans une conversation, comme l'écrirait le webhook (vérifier le défilement en direct).
    // `direct` : annoncé par le canal simulé avec sa charge utile (message et conversation), au lieu de prévenir tous les écouteurs.
    async simulerMessageWhatsApp(conversationId, { texte = "Another photo for you!", photo = true, direct = false } = {}) {
      const c = data.whatsapp_conversations.find((x) => x.id === conversationId);
      if (!c) return null;
      const le = new Date().toISOString();
      const n = 100 + data.whatsapp_messages.filter((m) => m.conversation_id === c.id).length;
      const medias = photo ? [{ type: "image", mime: "image/jpeg", legende: null, nom: `photo-${n}.jpg`, chemin: `demo/photos/${n}-1200x900.svg`, statut: "copie", taille: 120000 }] : [];
      const m = { id: uid(), conversation_id: c.id, sens: "entrant", origine: "client", type: photo ? "image" : "text", texte: photo ? null : texte, medias, envoye_le: le, recu_le: le, modifie_le: null, supprime_le: null };
      data.whatsapp_messages.push(m);
      // Comme le déclencheur de la migration 138 : un message reçu sort la conversation des archives.
      Object.assign(c, { dernier_message_le: le, dernier_sens: "entrant", updated_at: le, non_lus: (Number(c.non_lus) || 0) + 1, archivee_le: null }, apercuDepuisMessages(data.whatsapp_messages.filter((x) => x.conversation_id === c.id)));
      sauve();
      if (direct) {
        this.simulerEvenementWhatsApp("whatsapp_messages", { eventType: "INSERT", new: { id: m.id, conversation_id: c.id } });
        this.simulerEvenementWhatsApp("whatsapp_conversations", { eventType: "UPDATE", new: { id: c.id } });
      } else setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return structuredClone(m);
    },
    // Rien ne part en démonstration. Un message écrit dans le champ (identifiant d'envoi, WA-01) est ajouté au fil de la démo, avec les mêmes
    // refus que la fonction : droit d'écrire, fenêtre de 24 h, identifiant déjà rangé (« deja_recu », migration 135).
    async whatsappEnvoyer({ conversation_id, texte = "", envoi_id = null, proposition_id = null } = {}) {
      await new Promise((r) => setTimeout(r, 200));
      if (!envoi_id) return { demo: true };
      const c = conversationEcrite(conversation_id);
      if (!c) return { erreur: "droit_manquant" };
      const { fenetre, apercuDepuisMessages } = await import("./whatsapp-calc.mjs");
      const deja = data.whatsapp_messages.find((m) => m.conversation_id === c.id && m.envoi_id === envoi_id);
      if (deja) return { erreur: "deja_recu", message_id: deja.id };
      if (!fenetre(data.whatsapp_messages.filter((m) => m.conversation_id === c.id)).ouverte) return { erreur: "fenetre_fermee" };
      const propre = String(texte || "").replace(/\r\n?/g, "\n").trim();
      if (!propre) return { erreur: "texte_vide" };
      const maintenant = new Date().toISOString();
      const m = { id: uid(), conversation_id: c.id, sens: "sortant", origine: "gestion", type: "text", texte: propre, medias: [], envoye_le: maintenant, recu_le: maintenant, modifie_le: null, supprime_le: null, statut_envoi: "envoye", erreur_envoi: null, statut_le: maintenant, envoi_id };
      data.whatsapp_messages.push(m);
      // Comme la migration 136 : le brouillon de ce qui part (message libre ou cette réponse préparée, R371-11) est vidé avec le rangement.
      data.whatsapp_brouillons = (data.whatsapp_brouillons || []).filter((b) => !(b.user_id === utilisateur.user_id && b.conversation_id === c.id && (b.proposition_id || null) === (proposition_id || null)));
      if (proposition_id) for (const p of data.whatsapp_propositions) if (p.conversation_id === c.id && ["a_faire", "en_cours", "envoi"].includes(p.statut)) Object.assign(p, { statut: "traitee", traitee_le: maintenant, traitee_par_quoi: "gestion" });
      Object.assign(c, { dernier_message_le: maintenant, dernier_sens: "sortant", non_lus: 0, updated_at: maintenant }, apercuDepuisMessages(data.whatsapp_messages.filter((x) => x.conversation_id === c.id)));
      sauve();
      this.simulerEvenementWhatsApp("whatsapp_messages", { eventType: "INSERT", new: { id: m.id, conversation_id: c.id } });
      this.simulerEvenementWhatsApp("whatsapp_conversations", { eventType: "UPDATE", new: { id: c.id } });
      return { ok: true, message_id: m.id, demo: true };
    },
    // Photo ou document joint (WA-01, médias) : simulé, rien ne part. Mêmes refus que la fonction (droit d'écrire, fenêtre, identifiant déjà
    // rangé, type et taille) ; le message apparaît dans le fil « envoyé », sans fichier gardé (comme en vrai).
    async whatsappEnvoyerPiece({ conversation_id, envoi_id, legende = "", fichier } = {}) {
      await new Promise((r) => setTimeout(r, 300));
      const c = conversationEcrite(conversation_id);
      if (!c) return { erreur: "droit_manquant" };
      const { fenetre, apercuDepuisMessages } = await import("./whatsapp-calc.mjs");
      const { natureFichier, IMAGE_MAX_OCTETS, legendeTropLongue } = await import("./whatsapp-piece-calc.mjs");
      const deja = data.whatsapp_messages.find((m) => m.conversation_id === c.id && m.envoi_id === envoi_id);
      if (deja) return { erreur: "deja_recu", message_id: deja.id };
      if (!fenetre(data.whatsapp_messages.filter((m) => m.conversation_id === c.id)).ouverte) return { erreur: "fenetre_fermee" };
      if (!fichier) return { erreur: "fichier_invalide" };
      const n = natureFichier(fichier);
      if (n.erreur) return { erreur: n.erreur };
      if (n.genre === "image" && fichier.size > IMAGE_MAX_OCTETS) return { erreur: "image_trop_grosse" };
      if (legendeTropLongue(legende)) return { erreur: "legende_trop_longue" };
      const maintenant = new Date().toISOString();
      const media = { type: n.genre, mime: fichier.type || null, taille: fichier.size, nom: String(fichier.name || "").slice(0, 120), statut: "piece", chemin_sortant: null };
      const m = { id: uid(), conversation_id: c.id, sens: "sortant", origine: "gestion", type: n.genre, texte: String(legende || "").trim() || null, medias: [media], envoye_le: maintenant, recu_le: maintenant, modifie_le: null, supprime_le: null, statut_envoi: "envoye", erreur_envoi: null, statut_le: maintenant, envoi_id };
      data.whatsapp_messages.push(m);
      // Une pièce part comme un message libre : seul le brouillon libre est vidé (R371-11).
      data.whatsapp_brouillons = (data.whatsapp_brouillons || []).filter((b) => !(b.user_id === utilisateur.user_id && b.conversation_id === c.id && !b.proposition_id));
      Object.assign(c, { dernier_message_le: maintenant, dernier_sens: "sortant", non_lus: 0, updated_at: maintenant }, apercuDepuisMessages(data.whatsapp_messages.filter((x) => x.conversation_id === c.id)));
      sauve();
      this.simulerEvenementWhatsApp("whatsapp_messages", { eventType: "INSERT", new: { id: m.id, conversation_id: c.id } });
      this.simulerEvenementWhatsApp("whatsapp_conversations", { eventType: "UPDATE", new: { id: c.id } });
      return { ok: true, message_id: m.id, demo: true };
    },
    // Notes internes (migration 139) : lues par qui lit la conversation, écrites par qui peut la ranger, effacées par leur auteur.
    async whatsappNotes(conversationId) {
      if (!conversationLue(conversationId)) return [];
      return structuredClone((data.whatsapp_notes || []).filter((n) => n.conversation_id === conversationId).sort((a, b) => String(a.cree_le).localeCompare(String(b.cree_le))));
    },
    async whatsappAjouterNote({ conversation_id, texte = "" }) {
      const c = conversationEcrite(conversation_id);
      if (!c) throw new Error("droit_manquant");
      const t = String(texte || "").trim();
      if (!t || t.length > 2000) throw new Error("note_invalide");
      const p = data.profils.find((x) => x.user_id === utilisateur.user_id) || {};
      const n = { id: uid(), organisation_id: c.organisation_id, conversation_id: c.id, auteur: utilisateur.user_id, auteur_nom: (p.nom || String(p.email || "").split("@")[0] || "").trim(), texte: t, cree_le: new Date().toISOString() };
      data.whatsapp_notes = [...(data.whatsapp_notes || []), n];
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return structuredClone(n);
    },
    async whatsappEffacerNote(id) {
      const n = (data.whatsapp_notes || []).find((x) => x.id === id);
      if (!n || n.auteur !== utilisateur.user_id || !conversationEcrite(n.conversation_id)) throw new Error("droit_manquant");
      data.whatsapp_notes = data.whatsapp_notes.filter((x) => x.id !== id);
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return true;
    },
    ecouterNotesWhatsApp(rappel) {
      return this.ecouter(["whatsapp_notes"], () => rappel({}));
    },
    // Comme whatsapp_equipe et whatsapp_lit_pour (migration 148) : les personnes de l'organisation qui lisent WhatsApp, pour qui lit lui-même.
    async whatsappEquipe() {
      if (!litWhatsApp(null)) return [];
      const lit = (p) => p.actif !== false && (p.super_admin || data.membres.some((m) => m.user_id === p.user_id && marqueLocale(data.entites.find((e) => e.id === m.entite_id)) && (data.entites.find((e) => e.id === m.entite_id) || {}).organisation_id === monOrg() && ((r) => !!r && (r.tous_droits || (r.permissions || []).includes("whatsapp.lire")))(data.roles.find((r) => r.id === m.role_id))));
      return data.profils.filter((p) => (!p.organisation_id || p.organisation_id === monOrg()) && lit(p)).map((p) => ({ user_id: p.user_id, nom: (p.nom || String(p.email || "").split("@")[0]).trim() })).sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
    },
    // Comme whatsapp_attribuer : droit de répondre dans la conversation, personne qui lit WhatsApp, journal ; en direct pour les autres onglets.
    async whatsappAttribuer(conversationId, userId) {
      const c = conversationEcrite(conversationId);
      if (!c) throw new Error("droit_manquant");
      if (userId && !(await this.whatsappEquipe()).some((p) => p.user_id === userId)) throw new Error("personne_sans_acces");
      if ((c.assigne_a || null) === (userId || null)) return { id: c.id, assigne_a: c.assigne_a || null, change: false };
      data.whatsapp_attributions = [...(data.whatsapp_attributions || []), { conversation_id: c.id, de: c.assigne_a || null, vers: userId || null, par: utilisateur.user_id, le: new Date().toISOString() }];
      Object.assign(c, { assigne_a: userId || null, assigne_le: userId ? new Date().toISOString() : null });
      sauve();
      this.simulerEvenementWhatsApp("whatsapp_conversations", { eventType: "UPDATE", new: { id: c.id } });
      return { id: c.id, assigne_a: c.assigne_a, assigne_le: c.assigne_le, change: true };
    },
    // Comme whatsapp_marquer (migration 138) : droit de ranger la conversation, une seule colonne change ; en direct pour les autres onglets.
    async whatsappMarquer(conversationId, quoi, oui = true) {
      const c = conversationEcrite(conversationId);
      if (!c) throw new Error("droit_manquant");
      const maintenant = new Date().toISOString();
      if (quoi === "epingler") c.epinglee_le = oui ? c.epinglee_le || maintenant : null;
      else if (quoi === "archiver") c.archivee_le = oui ? c.archivee_le || maintenant : null;
      else if (quoi === "non_lu") Object.assign(c, { non_lu_manuel: !!oui }, oui ? {} : { non_lus: 0 });
      else throw new Error("action_inconnue");
      sauve();
      this.simulerEvenementWhatsApp("whatsapp_conversations", { eventType: "UPDATE", new: { id: c.id } });
      return structuredClone({ id: c.id, epinglee_le: c.epinglee_le || null, archivee_le: c.archivee_le || null, non_lus: c.non_lus, non_lu_manuel: !!c.non_lu_manuel });
    },
    // Brouillons partagés entre appareils (migration 136) : ceux de la personne connectée, sur les conversations qu'elle lit encore. En démo,
    // les « appareils » sont les onglets du même navigateur (stockage local commun).
    async whatsappBrouillons() {
      return structuredClone((data.whatsapp_brouillons || []).filter((b) => b.user_id === utilisateur.user_id && conversationLue(b.conversation_id)));
    },
    // Les brouillons écrits dans un autre onglet (l'« autre appareil » de la démo) arrivent par l'événement storage, comme le reste.
    ecouterBrouillonsWhatsApp(rappel) {
      return this.ecouter(["whatsapp_brouillons"], () => rappel({}));
    },
    // Comme whatsapp_garder_brouillon : droit de lire la conversation, proposition de cette conversation, texte vide = effacé, maj_le posé ici.
    // R371-10 : une frappe plus ancienne que celle de la version gardée est refusée (« plus_recent »), comme la base.
    async whatsappGarderBrouillon({ conversation_id, proposition_id = null, texte = "", envoi_id = null, frappe_le = null } = {}) {
      const c = conversationLue(conversation_id);
      if (!c) throw new Error("droit_manquant");
      if (proposition_id && !data.whatsapp_propositions.some((p) => p.id === proposition_id && p.conversation_id === c.id)) throw new Error("proposition_inconnue");
      data.whatsapp_brouillons = data.whatsapp_brouillons || [];
      const meme = (b) => b.user_id === utilisateur.user_id && b.conversation_id === c.id && (b.proposition_id || null) === (proposition_id || null);
      const t = String(texte || "").slice(0, 8000);
      const maj_le = new Date().toISOString();
      const frappe = new Date(Math.min(Date.parse(frappe_le || "") || Date.now(), Date.now())).toISOString();
      const avant = data.whatsapp_brouillons.find(meme);
      if (avant && avant.frappe_le && Date.parse(avant.frappe_le) > Date.parse(frappe)) return { efface: false, refuse: "plus_recent", id: avant.id, texte: avant.texte, envoi_id: avant.envoi_id || null, maj_le: avant.maj_le };
      if (!t.trim()) data.whatsapp_brouillons = data.whatsapp_brouillons.filter((b) => !meme(b));
      else if (avant) Object.assign(avant, { texte: t, envoi_id, maj_le, frappe_le: frappe });
      else data.whatsapp_brouillons.push({ id: uid(), user_id: utilisateur.user_id, organisation_id: c.organisation_id, conversation_id: c.id, proposition_id: proposition_id || null, texte: t, envoi_id, maj_le, frappe_le: frappe });
      sauve();
      return { efface: !t.trim(), maj_le };
    },
    // Voucher en image : simulé, sans appel réseau. Mêmes refus que la fonction (droit d'écrire, conversation du client du dossier, fenêtre de
    // 24 h), puis un message image « envoyé » apparaît dans le fil de la démo, sans fichier gardé.
    async whatsappEnvoyerVoucher({ conversation_id, reservation_id, legende = "", numero_confirme = "", fichier }) {
      await new Promise((r) => setTimeout(r, 400));
      const c = conversationEcrite(conversation_id);
      const r = data.reservations.find((x) => x.id === reservation_id && accessibles().includes(x.entite_id));
      if (!c || !r || !adminWhatsApp(r.entite_id)) return { erreur: "droit_manquant" };
      const { contactVoucher, legendeValide, numeroDifferent } = await import("./whatsapp-voucher-calc.mjs");
      const { fenetre, apercuDepuisMessages } = await import("./whatsapp-calc.mjs");
      const dossier = data.dossiers.find((d) => d.id === r.dossier_id) || null;
      const contact = contactVoucher(c, dossier, r.entite_id);
      if (!contact.ok) return { erreur: contact.erreur };
      const fiche = dossier && data.clients.find((y) => y.id === dossier.client_id);
      if (numeroDifferent(c.telephone, fiche && fiche.telephone) && numero_confirme !== c.telephone) return { erreur: "numero_a_confirmer" };
      // Comme whatsapp_ranger_voucher (migration 73) : un envoi précédent de ce voucher au résultat inconnu bloque.
      const enDoute = data.whatsapp_messages.some((m) => m.conversation_id === c.id && m.origine === "gestion" && m.type === "image" && (m.medias || []).some((x) => x && x.reservation_id === reservation_id) && (m.statut_envoi === "envoi" || (m.statut_envoi === "echec" && m.erreur_envoi === "sans_confirmation")));
      if (enDoute) return { erreur: "deja_traitee", a_verifier: true };
      if (!fenetre(data.whatsapp_messages.filter((m) => m.conversation_id === c.id)).ouverte) return { erreur: "fenetre_fermee" };
      if (!legendeValide(legende)) return { erreur: "legende_trop_longue" };
      const maintenant = new Date().toISOString();
      const texte = String(legende || "").trim() || null;
      data.whatsapp_messages.push({ id: uid(), conversation_id: c.id, sens: "sortant", origine: "gestion", type: "image", texte, medias: [{ type: "image", mime: "image/png", taille: (fichier && fichier.size) || null, nom: (fichier && fichier.name) || "voucher.png", statut: "voucher", chemin_sortant: null, reservation_id }], envoye_le: maintenant, recu_le: maintenant, modifie_le: null, supprime_le: null, statut_envoi: "envoye", erreur_envoi: null, statut_le: maintenant });
      Object.assign(c, { dernier_message_le: maintenant, dernier_sens: "sortant", non_lus: 0 }, apercuDepuisMessages(data.whatsapp_messages.filter((m) => m.conversation_id === c.id)));
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return { ok: true, demo: true };
    },
    // Comme whatsapp_confirmer_envoi (migration 64) : parti, le message reste et la réponse est soldée ; pas parti, il sort du fil.
    async whatsappConfirmerEnvoi(conversationId, parti) {
      const c = conversationEcrite(conversationId);
      if (!c) throw new Error(tr("Votre rôle ne permet pas d'écrire dans cette conversation."));
      const enDoute = (m) => m.conversation_id === c.id && m.origine === "gestion" && (m.statut_envoi === "envoi" || (m.statut_envoi === "echec" && m.erreur_envoi === "sans_confirmation"));
      const msgs = data.whatsapp_messages.filter(enDoute);
      const maintenant = new Date().toISOString();
      let propositions = 0;
      if (parti) {
        for (const m of msgs) Object.assign(m, { statut_envoi: "envoye", erreur_envoi: null, statut_le: maintenant });
        for (const p of data.whatsapp_propositions) if (p.conversation_id === c.id && ["a_faire", "en_cours", "envoi"].includes(p.statut)) (Object.assign(p, { statut: "traitee", traitee_le: maintenant, traitee_par_quoi: "gestion" }), propositions++);
      } else {
        data.whatsapp_messages = data.whatsapp_messages.filter((m) => !enDoute(m));
        for (const p of data.whatsapp_propositions) if (p.conversation_id === c.id && p.statut === "envoi") (p.statut = "a_faire", propositions++);
      }
      sauve();
      setTimeout(() => ecouteurs.forEach((f) => f()), 0);
      return { messages: msgs.length, propositions };
    },
    // La démonstration n'a pas de file d'événements : tout est rangé.
    async whatsappEtatReception() {
      if (!litWhatsApp(null)) return null;
      return { en_erreur: 0, abandonnes: 0, en_retard: 0, plus_ancien: null, derniere_erreur: null, envois_a_verifier: data.whatsapp_messages.filter((m) => m.origine === "gestion" && m.statut_envoi === "envoi").length };
    },
    async whatsappRelancerEvenements() {
      return 0;
    },
    // Message de nuit (migration 132) : mêmes contrôles que whatsapp_regler_nuit.
    async whatsappMessageNuit(organisationId, valeurs) {
      const r = data.whatsapp_reglages.find((x) => x.organisation_id === organisationId);
      // Le droit de régler WhatsApp (whatsapp_regle, migration 146), comme la base.
      if (!r || organisationId !== monOrg() || !unDesDeux("whatsapp.regler")) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
      const lu = lireReglageNuit(valeurs);
      if (lu.erreur) throw new Error(tr(lu.erreur));
      if ((r.nuit_modifie_le || null) !== ((valeurs && valeurs.luLe) || null)) throw new Error(tr("Le message de nuit a été changé entre-temps sur un autre appareil. Rechargez la page pour voir la dernière version."));
      const maintenant = new Date().toISOString();
      Object.assign(r, { nuit_active: lu.valeurs.active, nuit_texte: lu.valeurs.texte, nuit_debut: lu.valeurs.debut, nuit_fin: lu.valeurs.fin, nuit_modifie_le: maintenant, updated_at: maintenant });
      sauve();
      return { organisation_id: r.organisation_id, nuit_active: r.nuit_active, nuit_texte: r.nuit_texte, nuit_debut: r.nuit_debut, nuit_fin: r.nuit_fin, nuit_modifie_le: r.nuit_modifie_le };
    },
    async whatsappReception(organisationId, actif) {
      const r = data.whatsapp_reglages.find((x) => x.organisation_id === organisationId);
      if (!r || organisationId !== monOrg() || !unDesDeux("whatsapp.regler")) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
      Object.assign(r, { reception_active: !!actif, updated_at: new Date().toISOString() });
      sauve();
      return structuredClone(r);
    },
    // Hôtels situés (migration 48) : mêmes droits que la base. Lire avec la base de prix, ajouter ou corriger avec « dossiers.ecrire » en plus.
    async hotelsLieux(entiteId) {
      if (!permissionsDans(contexte(), entiteId).includes("partenaires.lire")) return [];
      return structuredClone(data.hotels_lieux.filter((l) => l.entite_id === entiteId));
    },
    async enregistrerHotelLieu(entiteId, ligne) {
      const perms = permissionsDans(contexte(), entiteId);
      if (!perms.includes("partenaires.lire") || !perms.includes("dossiers.ecrire")) throw new Error("Droit insuffisant");
      const avant = data.hotels_lieux.find((l) => l.entite_id === entiteId && l.cle === ligne.cle);
      const maj = { ...ligne, entite_id: entiteId, maj_le: new Date().toISOString(), maj_par: utilisateur.user_id };
      if (avant) Object.assign(avant, maj);
      else data.hotels_lieux.push({ id: uid(), cree_le: maj.maj_le, ...maj });
      sauve();
      return structuredClone(data.hotels_lieux.find((l) => l.entite_id === entiteId && l.cle === ligne.cle));
    },
    // ---- Agent de l'onglet « Assistant » (migration 52) : en démonstration, un agent simulé (agent-demo.mjs), mêmes événements que la fonction.
    async agentConversations(entiteId) {
      // Réponse en cours, comme agent_reponses_en_cours (migration 133) : la démonstration n'a qu'une horloge.
      return structuredClone(data.agent_conversations.filter((c) => c.entite_id === entiteId && convAgentVisible(c))).map((c) => ({ ...c, reponse_en_cours: !!reponseEnCours(c) }));
    },
    async agentAttente(entiteId) {
      const miennes = new Set(data.agent_conversations.filter((c) => c.entite_id === entiteId && convAgentVisible(c)).map((c) => c.id));
      return data.agent_cartes.filter((c) => miennes.has(c.conversation_id) && c.statut === "proposee").map((c) => ({ conversation_id: c.conversation_id }));
    },
    // Comme la base : les 400 derniers messages (ordre des id), `avant` pour la page précédente (sans les cartes), `plusAnciens` s'il en reste.
    async agentFil(id, { avant = null } = {}) {
      const c = data.agent_conversations.find((x) => x.id === id && convAgentVisible(x));
      if (!c) return null;
      const PAGE = 400;
      const tous = data.agent_messages.filter((m) => m.conversation_id === id && (avant === null || avant === undefined || m.id < avant)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const avecCartes = avant === null || avant === undefined;
      return { messages: structuredClone(tous.slice(-PAGE)), cartes: avecCartes ? structuredClone(data.agent_cartes.filter((x) => x.conversation_id === id)) : [], plusAnciens: tous.length > PAGE };
    },
    async agentMajConversation(id, patch) {
      const c = data.agent_conversations.find((x) => x.id === id && convAgentVisible(x));
      if (!c) throw new Error("Conversation introuvable");
      for (const k of ["titre", "statut", "dossier_id"]) if (k in patch) c[k] = patch[k];
      sauve();
      return structuredClone(c);
    },
    async agentSupprimerConversation(id) {
      data.agent_conversations = data.agent_conversations.filter((x) => !(x.id === id && convAgentVisible(x)));
      data.agent_messages = data.agent_messages.filter((m) => m.conversation_id !== id || data.agent_conversations.some((c) => c.id === id));
      data.agent_cartes = data.agent_cartes.filter((m) => m.conversation_id !== id || data.agent_conversations.some((c) => c.id === id));
      data.agent_fichiers = data.agent_fichiers.filter((m) => m.conversation_id !== id || data.agent_conversations.some((c) => c.id === id));
      sauve();
    },
    async agentConversationsDuDossier(dossierId) {
      return structuredClone(data.agent_conversations.filter((c) => c.dossier_id === dossierId && convAgentVisible(c)).sort((a, b) => String(b.maj_le).localeCompare(String(a.maj_le))).slice(0, 10));
    },
    // Apprentissages (migration 54), comme la base : notés par qui utilise l'agent, lus par l'entreprise, supprimés par l'administration.
    async agentNoterApprentissages(entiteId, carteId, lignes) {
      const perms = permissionsDans(contexte(), entiteId);
      if (!perms.includes("partenaires.lire") || !perms.includes("dossiers.ecrire")) return false;
      data.agent_apprentissages = data.agent_apprentissages || [];
      for (const l of lignes) data.agent_apprentissages.push({ id: uid(), entite_id: entiteId, user_id: utilisateur.user_id, carte_id: carteId || null, genre: l.genre, interne: !!l.interne, contexte: l.contexte, avant: l.avant, apres: l.apres, cree_le: new Date().toISOString() });
      sauve();
      return true;
    },
    async agentApprentissages(entiteIds) {
      return structuredClone((data.agent_apprentissages || []).filter((l) => entiteIds.includes(l.entite_id)).sort((a, b) => String(b.cree_le).localeCompare(String(a.cree_le))));
    },
    // Salaires (migrations 211 et 212), même forme que store-supabase.mjs.
    async paieEmployes(entiteId) {
      return salaires().employes(entiteId);
    },
    async paieEnregistrerEmploye(valeurs) {
      const r = salaires().enregistrerEmploye(valeurs);
      sauve();
      return r;
    },
    async paieSupprimerEmploye(id) {
      salaires().supprimerEmploye(id);
      sauve();
    },
    async paieFiches(entiteId) {
      return salaires().fiches(entiteId);
    },
    async paieEmettre(p) {
      const r = salaires().emettre(p);
      sauve();
      return r;
    },
    async paieAnnuler(id, motif) {
      salaires().annuler(id, motif);
      sauve();
    },
    // Procédures de l'assistant (migration 310), même forme que store-supabase.mjs.
    async proceduresLister(entiteId) {
      if (!optionDemo("assistant")) return [];
      return procedures().lister(entiteId);
    },
    async procedureCreer(entiteId, valeurs, source = "ecran") {
      if (!optionDemo("assistant")) throw new Error("option_inactive:assistant");
      const r = procedures().creer(entiteId, valeurs, source);
      sauve();
      return r;
    },
    async procedureModifier(id, valeurs, vuLe = null) {
      if (!optionDemo("assistant")) throw new Error("option_inactive:assistant");
      const r = procedures().modifier(id, valeurs, vuLe);
      sauve();
      return r;
    },
    async procedureSupprimer(id) {
      const r = procedures().supprimer(id);
      sauve();
      return r;
    },
    // Mémoire de l'assistant (migration 186), même forme que store-supabase.mjs.
    async memoireLister(entiteId) {
      if (!optionDemo("assistant")) return [];
      return memoire().lister(entiteId);
    },
    async memoireAjouter(entiteId, texte, clientId = null) {
      if (!optionDemo("assistant")) throw new Error("option_inactive:assistant");
      const r = memoire().ajouter(entiteId, texte, clientId);
      sauve();
      return r;
    },
    async memoireModifier(id, texte) {
      if (!optionDemo("assistant")) throw new Error("option_inactive:assistant");
      const r = memoire().modifier(id, texte);
      sauve();
      return r;
    },
    async memoireSupprimer(id) {
      const r = memoire().supprimer(id);
      sauve();
      return r;
    },
    async memoireOublier(id) {
      const r = memoire().oublier(id);
      sauve();
      return r;
    },
    async agentSupprimerApprentissage(id) {
      const l = (data.agent_apprentissages || []).find((x) => x.id === id);
      if (!l) return;
      const perms = permissionsDans(contexte(), l.entite_id);
      if (!perms.includes("reglages.ecrire") || !perms.includes("journal.voir")) throw new Error("Droit insuffisant");
      data.agent_apprentissages = data.agent_apprentissages.filter((x) => x.id !== id);
      sauve();
    },
    // Démonstration : une sauvegarde réussie cette nuit (aucun bandeau).
    async sauvegardeEtat() {
      const maintenant = new Date();
      return { dernier_succes: new Date(maintenant.getTime() - 6 * 3600 * 1000).toISOString(), dernier_essai: null, dernier_echec: null, lignes: 0, message: null, maintenant: maintenant.toISOString() };
    },
    // Crédit de l'assistant : en démonstration, la dépense du journal fictif et un plafond gardé dans le navigateur.
    async assistantBudget() {
      const admin = (utilisateur && utilisateur.super_admin) || data.entites.some((e) => {
        const p = permissionsDans(contexte(), e.id);
        return p.includes("reglages.ecrire") && p.includes("journal.voir");
      });
      if (!admin) return null;
      const debut = new Date(Date.parse(`${new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 8)}01T00:00:00Z`) - 7 * 3600e3).toISOString();
      const cout = (data.assistant_journal || []).filter((l) => l.cree_le >= debut).reduce((t, l) => t + (Number(l.cout_estime_usd) || 0), 0);
      const b = data.assistant_budget || { plafond: 50, seuil: 80 };
      return { cout_mois: Math.round(cout * 1e6) / 1e6, plafond: b.plafond, seuil: b.seuil, debut, peut_regler: !!(utilisateur && utilisateur.super_admin) };
    },
    async reglerPlafondAssistant(plafond, seuil) {
      data.assistant_budget = { plafond: Number(plafond) || 50, seuil: Number(seuil) || 80 };
      sauve();
    },
    // Une pièce jointe pour l'aperçu : en démonstration, le fichier n'est pas gardé.
    async agentFichier() {
      return null;
    },
    // Comme la migration 120 : une carte se prend une fois (proposée, pas prise depuis moins de 2 minutes), se rend après un arrêt.
    // Une carte que la démo ne garde pas (servie à l'écran par un autre magasin, tests) : l'écran garde son propre verrou.
    // L'ancien nom ne force jamais une prise d'une autre personne (relecture n° 2 de la PR 366) : un écran resté en cache ne passe pas outre.
    async agentPrendreCarte(id) {
      return (await this.agentPrendreCarteEquipe(id)).ok;
    },
    // Comme la migration 133 (prendre_agent_carte_equipe, controler_agent_carte, ecarter_agent_carte) : la prise est à une personne.
    // Une carte que la démo ne garde pas (servie à l'écran par un autre magasin, tests) : l'écran garde son propre verrou ({ ok: true }) ;
    // une carte d'une conversation que la personne ne lit pas : « Carte introuvable », comme avant.
    async agentPrendreCarteEquipe(id, { forcer = false } = {}) {
      if (!data.agent_cartes.some((x) => x.id === id)) return { ok: true };
      const c = carteVisible(id);
      if (!c) throw new Error("Carte introuvable");
      if (c.statut !== "proposee") return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
      if (priseRecente(c)) return { ok: false, raison: "prise", par: c.prise_par || null, depuis: c.prise_le };
      if (c.prise_le && c.prise_par !== utilisateur.user_id && !forcer) return { ok: false, raison: "expiree", par: c.prise_par || null, depuis: c.prise_le };
      c.prise_le = new Date().toISOString();
      c.prise_par = utilisateur.user_id;
      sauve();
      return { ok: true };
    },
    async agentControlerCarte(id) {
      if (!data.agent_cartes.some((x) => x.id === id)) return { ok: true };
      const c = carteVisible(id);
      if (!c) return { ok: false, raison: "introuvable" };
      if (c.statut !== "proposee") return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
      if (!c.prise_le || c.prise_par !== utilisateur.user_id) return { ok: false, raison: c.prise_le ? "reprise" : "libre", par: c.prise_par || null };
      c.prise_le = new Date().toISOString();
      sauve();
      return { ok: true };
    },
    async agentEcarterCarte(id) {
      if (!data.agent_cartes.some((x) => x.id === id)) return { ok: true, carte: await this.agentCarte(id, "ecartee") };
      const c = carteVisible(id);
      if (!c) return { ok: false, raison: "introuvable" };
      if (c.statut !== "proposee") return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
      if (priseRecente(c) && c.prise_par !== utilisateur.user_id) return { ok: false, raison: "prise", par: c.prise_par || null };
      // Comme agent_carte_envoyee : une demande d'amélioration partie sur GitHub ne s'écarte plus.
      if ((data.ameliorations || []).some((a) => a.carte_id === c.id && a.issue_numero)) return { ok: false, raison: "envoyee" };
      Object.assign(c, { statut: "ecartee", decide_le: new Date().toISOString(), decide_par: utilisateur.user_id, prise_le: null, prise_par: null });
      // Comme le déclencheur de la migration 290.
      noterIncidentLocal(data, { conversationId: c.conversation_id, userId: utilisateur.user_id, source: "ecartee", carteId: c.id });
      sauve();
      return { ok: true, statut: "ecartee" };
    },
    // Seule la personne qui a pris la carte la rend.
    async agentRendreCarte(id) {
      const c = data.agent_cartes.find((x) => x.id === id);
      if (c && c.statut === "proposee" && c.prise_le && (!c.prise_par || c.prise_par === utilisateur.user_id)) (c.prise_le = null), (c.prise_par = null), sauve();
    },
    // Une carte d'argent, comme agent_argent (migration 263) : l'argent et la carte ensemble, ou rien.
    async agentArgent(id, geste = null, defaire = null) {
      return agentArgentLocal(data, { carte: carteVisible(id), utilisateur, droit, ajd: aujourdhui(), sauve, store: this }, geste, defaire);
    },
    // Une carte d'annulation, comme agent_annulation (migration 270) : services, facture et dossier ensemble, ou rien.
    async agentAnnulation(id, geste = null) {
      return agentAnnulationLocal(data, { carte: carteVisible(id), utilisateur, droit, sauve, store: this }, geste);
    },
    async reservationsDuDossier(dossierId) {
      return structuredClone(data.reservations.filter((r) => r.dossier_id === dossierId));
    },
    // Défaire une carte hors argent, comme agent_noter_defaire et agent_marquer_defait (migration 271).
    // Les cartes de correction et de fusion, comme agent_correction et agent_fusion (migrations 301 et 302).
    async agentCorrection(id, geste = null) {
      return agentCorrectionLocal(data, { carte: carteVisible(id), utilisateur, droit, sauve }, geste);
    },
    async agentFusion(id, geste = null) {
      return agentFusionLocal(data, { carte: carteVisible(id), utilisateur, sauve, store: this }, geste);
    },
    async agentNoterDefaire(id, defaire) {
      return agentNoterDefaireLocal({ carte: carteVisible(id), utilisateur, sauve }, defaire);
    },
    async agentMarquerDefait(id) {
      return agentMarquerDefaitLocal({ carte: carteVisible(id), sauve });
    },
    // « Ce que l'Assistant a fait » : les cartes validées des conversations lisibles, les plus récentes d'abord (comme agentHistorique de la base).
    async agentHistorique(entiteId, limite = 100) {
      const vues = new Set(data.agent_conversations.filter((c) => c.entite_id === entiteId && convAgentVisible(c)).map((c) => c.id));
      return structuredClone(data.agent_cartes.filter((c) => vues.has(c.conversation_id) && c.statut === "validee")).sort((a, b) => String(b.decide_le || b.cree_le).localeCompare(String(a.decide_le || a.cree_le))).slice(0, limite);
    },
    async agentAnnulationMessage(id) {
      return agentAnnulationMessageLocal(data, { carte: carteVisible(id), sauve, store: this });
    },
    async agentCarte(id, statut) {
      const c = data.agent_cartes.find((x) => x.id === id);
      if (!c || !data.agent_conversations.some((v) => v.id === c.conversation_id && convAgentVisible(v))) throw new Error("Carte introuvable");
      // Comme le déclencheur de la migration 133 : une carte décidée ne change plus ; une carte prise par une autre personne ne se décide pas.
      if (c.statut !== statut && c.statut !== "proposee") throw new Error("carte_decidee");
      if (c.statut !== statut && priseRecente(c) && c.prise_par && c.prise_par !== utilisateur.user_id) throw new Error("carte_prise");
      // Qui décide est noté comme par la base (migration 133).
      if (c.statut !== statut) (c.statut = statut), (c.decide_le = new Date().toISOString()), (c.decide_par = utilisateur.user_id);
      sauve();
      return structuredClone(c);
    },
    // Options payantes (lot L8), comme regler_option_organisation() : l'éditeur seul, une ligne de journal par changement réel.
    async reglerOptionOrganisation(organisationId, option, active) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      if (!["whatsapp", "assistant", "ameliorations", "banque"].includes(option)) throw new Error(tr("Option inconnue"));
      const o = data.organisations.find((x) => x.id === organisationId);
      if (!o) throw new Error(tr("Organisation inconnue"));
      const avant = (o.options || []).includes(option);
      if (avant !== !!active) {
        o.options = active ? [...new Set([...(o.options || []), option])].sort() : (o.options || []).filter((x) => x !== option);
        data.options_journal.unshift({ id: data.options_journal.length + 1, organisation_id: o.id, option, avant, apres: !!active, par: utilisateur.user_id, par_nom: utilisateur.nom || utilisateur.email || null, le: new Date().toISOString() });
        sauve();
      }
      return [...o.options];
    },
    async journalOptions({ limite = 30 } = {}) {
      return utilisateur.plateforme ? structuredClone(data.options_journal.slice(0, limite)) : [];
    },
    async plateformeReglages() {
      return structuredClone(data.plateforme_reglages);
    },
    async reglerPlateforme(cle, valeur) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      // Droits sensibles (migration 256) : la démo garde la liste ; les alertes elles-mêmes n'existent qu'en base.
      if (cle === "droits_sensibles") {
        if (valeur && Object.keys(valeur).length) data.plateforme_reglages[cle] = structuredClone(valeur);
        else delete data.plateforme_reglages[cle];
        return sauve();
      }
      if (cle !== "contact_options") throw new Error(tr("Réglage inconnu"));
      const libelle = String((valeur && valeur.libelle) || "").trim();
      const lien = String((valeur && valeur.lien) || "").trim();
      if (!libelle && !lien) delete data.plateforme_reglages[cle];
      else if (!/^(https:\/\/\S+|mailto:\S+@\S+|tel:\+?[0-9 ().-]{4,30})$/i.test(lien)) throw new Error(tr("Lien refusé : https:, mailto: ou tel:"));
      else data.plateforme_reglages[cle] = { libelle: libelle.slice(0, 80), lien: lien.slice(0, 300) };
      sauve();
    },
    // Demandes d'amélioration : en démonstration, la demande reste ici (aucune issue n'est ouverte), statut « envoyée ».
    async ameliorations(entiteId) {
      if (!optionDemo("ameliorations")) return [];
      return structuredClone(data.ameliorations.filter((a) => a.entite_id === entiteId)).sort((a, b) => String(b.cree_le).localeCompare(String(a.cree_le)));
    },
    async demanderAmelioration({ entite_id, carte_id, titre, texte }) {
      if (!permissionsDans(contexte(), entite_id).includes("reglages.ecrire")) return { erreur: "reserve_admin" };
      const { controlerDemande } = await import("./ameliorations-calc.mjs");
      const c = data.agent_cartes.find((x) => x.id === carte_id);
      const conv = c && data.agent_conversations.find((v) => v.id === c.conversation_id && convAgentVisible(v));
      const r = controlerDemande({ permissions: permissionsDans(contexte(), entite_id), carte: c && conv ? { ...c, entite_id: conv.entite_id } : null, entiteId: entite_id, titre, texte, demandesDuJour: 0 });
      if (!r.ok) return { erreur: r.erreur, ...(r.motifs ? { motifs: r.motifs } : {}) };
      const maintenant = new Date().toISOString();
      const a = { id: uid(), entite_id, user_id: utilisateur.user_id, carte_id, conversation_id: c.conversation_id, titre: r.titre, texte: r.texte, statut: "envoyee", issue_url: null, pr_url: null, sensible: false, cree_le: maintenant, maj_le: maintenant };
      data.ameliorations.push(a);
      c.statut = "validee";
      c.decide_le = maintenant;
      sauve();
      return { amelioration: structuredClone(a), carte: structuredClone(c) };
    },
    async tempsTrajets(entiteId) {
      return structuredClone(data.temps_trajets.filter((l) => l.entite_id === entiteId));
    },
    async enregistrerTempsTrajets(entiteId, lignes) {
      const perms = permissionsDans(contexte(), entiteId);
      if (!perms.includes("partenaires.lire") || !perms.includes("dossiers.ecrire")) throw new Error("Droit insuffisant");
      const out = [];
      for (const l of lignes) {
        const maj = { ...l, entite_id: entiteId, maj_le: new Date().toISOString(), maj_par: utilisateur.user_id };
        const avant = data.temps_trajets.find((x) => x.entite_id === entiteId && x.mode === l.mode && x.cle === l.cle);
        if (avant) Object.assign(avant, maj);
        else data.temps_trajets.push({ id: uid(), cree_le: maj.maj_le, ...maj });
        out.push(structuredClone(data.temps_trajets.find((x) => x.entite_id === entiteId && x.mode === l.mode && x.cle === l.cle)));
      }
      sauve();
      return out;
    },
    async supprimerTempsTrajet(id) {
      data.temps_trajets = data.temps_trajets.filter((l) => l.id !== id);
      sauve();
    },
    // La démonstration ne garde aucun itinéraire OpenStreetMap : rien à effacer.
    async oublierItineraires() {},
    async liaisonsFerry(entiteId) {
      return structuredClone(data.liaisons_ferry.filter((l) => l.entite_id === entiteId));
    },
    async enregistrerLiaisonFerry(entiteId, l) {
      const perms = permissionsDans(contexte(), entiteId);
      if (!perms.includes("partenaires.lire") || !perms.includes("dossiers.ecrire")) throw new Error("Droit insuffisant");
      const maj = { ...l, entite_id: entiteId, maj_le: new Date().toISOString() };
      const avant = data.liaisons_ferry.find((x) => x.entite_id === entiteId && x.cote_ile === l.cote_ile);
      if (avant) Object.assign(avant, maj);
      else data.liaisons_ferry.push({ id: uid(), ...maj });
      sauve();
      return structuredClone(data.liaisons_ferry.find((x) => x.entite_id === entiteId && x.cote_ile === l.cote_ile));
    },
    async supprimerLiaisonFerry(id) {
      data.liaisons_ferry = data.liaisons_ferry.filter((l) => l.id !== id);
      sauve();
    },
    // Une seule réponse à la fois, comme la fonction (migration 133, prendre_agent_conversation) : une conversation où une réponse est en cours
    // (autre onglet, autre personne de la démo) est occupée ; elle est rendue à la fin, quoi qu'il arrive.
    async agentEnvoyer(corps, surEvenement) {
      const id = corps && corps.conversation_id;
      const c = id ? data.agent_conversations.find((x) => x.id === id && convAgentVisible(x)) : null;
      if (c && reponseEnCours(c)) return { erreur: "conversation_occupee", ...(c.reponse_par ? { par: c.reponse_par } : {}) };
      if (c) (c.reponse_par = utilisateur.user_id), (c.reponse_le = new Date().toISOString()), sauve();
      // Comme prendre_agent_conversation_envoi (migration 142) : le brouillon part avec l'envoi, celui de la conversation neuve aussi.
      // Une trace (texte vide, heure de l'envoi) reste, comme en base : une écriture tapée avant et arrivée après est refusée.
      if (data.agent_brouillons && !corps.reprendre) {
        const quand = new Date().toISOString();
        for (const b of data.agent_brouillons) if (b.user_id === utilisateur.user_id && b.entite_id === corps.entite_id && ((id && b.conversation_id === id) || (!id && !b.conversation_id))) Object.assign(b, { texte: "", pieces: 0, maj_le: quand, frappe_le: quand });
        sauve();
      }
      // Comme la fonction « agent » (migration 290) : un désaccord clair dans une discussion qui a une carte est noté.
      if (c && !corps.reprendre && desaccordClair(corps.texte)) noterIncidentLocal(data, { conversationId: c.id, userId: utilisateur.user_id, source: "desaccord", message: corps.texte }), sauve();
      try {
        return await this.agentEnvoyerDemo(corps, surEvenement);
      } finally {
        const apres = c ? data.agent_conversations.find((x) => x.id === c.id) : null;
        if (apres) (apres.reponse_par = null), (apres.reponse_le = null), sauve();
      }
    },
    // Les problèmes de l'Assistant (migration 290, Boîte de l'éditeur).
    async incidentsAssistant() {
      return incidentsLocaux(data, { editeur: !!utilisateur.plateforme, lisible: convAgentVisible });
    },
    async incidentAssistantNoter(id, patch) {
      const r = noterEtatLocal(data, id, patch, { editeur: !!utilisateur.plateforme });
      if (r.ok) sauve();
      return r;
    },
    async incidentAssistantSupprimer(id) {
      const r = supprimerIncidentLocal(data, id, { editeur: !!utilisateur.plateforme });
      if (r.ok) sauve();
      return r;
    },
    ecouterAgent(rappel) {
      return this.ecouter(["agent_conversations", "agent_cartes", "agent_brouillons", "agent_reponses_non_vues"], rappel);
    },
    // ---- Assistant, vague 2 (PR 372) : comme la base (migrations 142 et 143), le brouillon de la personne seulement, l'heure « du serveur ».
    async agentBrouillons(entiteId) {
      return structuredClone((data.agent_brouillons || []).filter((b) => b.entite_id === entiteId && b.user_id === utilisateur.user_id && b.texte).map(({ conversation_id, texte, pieces, maj_le }) => ({ conversation_id, texte, pieces, maj_le })));
    },
    async agentGarderBrouillon({ entite_id, conversation_id = null, texte = "", pieces = 0, frappe_il_y_a_ms = 0 }) {
      data.agent_brouillons = data.agent_brouillons || [];
      if (conversation_id && !data.agent_conversations.some((c) => c.id === conversation_id && c.entite_id === entite_id && convAgentVisible(c))) return { ok: false, raison: "introuvable" };
      const meme = (b) => b.user_id === utilisateur.user_id && b.entite_id === entite_id && (b.conversation_id || null) === (conversation_id || null);
      const maj_le = new Date().toISOString();
      // Comme la base (R371-10) : l'heure de la frappe se tire de son âge ; une version tapée avant celle qui est gardée (texte ou trace d'un
      // brouillon vidé ou envoyé) est refusée, la version gardée revient.
      const frappe = new Date(Date.parse(maj_le) - Math.max(0, Number(frappe_il_y_a_ms) || 0)).toISOString();
      const avant = data.agent_brouillons.find(meme);
      if (avant && avant.frappe_le && avant.frappe_le > frappe) return { ok: false, refuse: "plus_recent", texte: avant.texte, pieces: avant.pieces, maj_le: avant.maj_le };
      data.agent_brouillons = data.agent_brouillons.filter((b) => !meme(b));
      const t = String(texte || "").slice(0, 8000);
      data.agent_brouillons.push({ user_id: utilisateur.user_id, entite_id, conversation_id: conversation_id || null, texte: t.trim() ? t : "", pieces: t.trim() ? Math.min(Math.max(Number(pieces) || 0, 0), 20) : 0, maj_le, frappe_le: frappe });
      sauve();
      return t.trim() ? { ok: true, maj_le } : { ok: true, maj_le, vide: true };
    },
    async agentReponsesNonVues() {
      return [];
    },
    async agentReponseVue() {},
    async agentEnvoyerDemo(corps, surEvenement) {
      const e = corps.entite_id;
      const regl = data.reglages[e] || {};
      if (!regl.agent_ia) return { erreur: "agent_eteint" };
      const perms = permissionsDans(contexte(), e);
      if (!["partenaires.lire", "dossiers.ecrire"].every((p) => perms.includes(p))) return { erreur: "droit_manquant" };
      let texte = String(corps.texte || "").trim();
      const pieces = Array.isArray(corps.fichiers) ? corps.fichiers : [];
      // « Créer le dossier » ou « Mettre à jour le dossier » depuis l'écran WhatsApp (migration 61), comme la fonction : la conversation est lue
      // avec les droits de la personne, le message est construit depuis l'échange. En démonstration, seulement le texte des messages du client.
      const modeWa = corps.whatsapp_mode === "maj" ? "maj" : corps.whatsapp_mode === "question" ? "question" : "creer";
      // Une demande dans une conversation de l'Assistant déjà liée (revue de la PR 297, point 4) : l'échange frais est joint aussi. Une
      // seule discussion par conversation WhatsApp (22.11.2026) : créer et mettre à jour le dossier y passent aussi.
      const suiteWa = !!corps.whatsapp_conversation_id && !!corps.conversation_id;
      const avecWa = !!corps.whatsapp_conversation_id && (!corps.conversation_id || suiteWa);
      const wc = avecWa ? conversationLue(corps.whatsapp_conversation_id) : null;
      // « Demander à l'assistant » (PR B) : la question de la personne, puis l'échange joint, comme la fonction (texteDepuisWhatsApp).
      const question = modeWa === "question" ? texte : "";
      let texteDemo = "";
      // Comme whatsapp_peut_ecrire : sans l'administration de l'entreprise de la conversation, une question en lecture seule, rien d'autre.
      let waEcrit = false;
      if (avecWa) {
        // Comme la fonction : la conversation est rangée dans l'entreprise de l'Assistant, ou encore à trier (lot 2). Les pièces cochées
        // (whatsapp_pieces) ne sont pas lues en démonstration.
        if (!wc || (wc.entite_id !== e && wc.entite_id !== null)) return { erreur: "whatsapp_introuvable" };
        // Contact personnel : refusé dans tous les modes, avant de lire un seul message.
        if (wc.reponses === "jamais") return { erreur: "contact_personnel" };
        if (suiteWa) {
          const lie = data.agent_conversations.find((c) => c.id === corps.conversation_id && convAgentVisible(c));
          if (!lie || lie.entite_id !== e || lie.whatsapp_conversation_id !== wc.id) return { erreur: "conversation_introuvable" };
        }
        waEcrit = !!conversationEcrite(wc.id);
        if (!waEcrit && modeWa !== "question") return { erreur: "whatsapp_lecture_seule" };
        if (modeWa === "maj" && !data.dossiers.some((d) => d.id === wc.dossier_id)) return { erreur: "dossier_introuvable" };
        if (modeWa === "question" && (!question || question.length > 2000)) return { erreur: "message_invalide" };
        const lignes = data.whatsapp_messages.filter((m) => m.conversation_id === wc.id && m.sens === "entrant" && !m.supprime_le && m.texte).sort((a, b) => Date.parse(a.envoye_le) - Date.parse(b.envoye_le)).map((m) => m.texte);
        texte = lignes.join("\n") || "Bonjour";
        if (modeWa === "question") {
          const { texteQuestionDemo } = await import("./agent-whatsapp-demo.mjs");
          // La suite de la démonstration (« Prépare les dossiers ») lit les messages du client ; le fil garde la question et l'échange.
          texteDemo = texte;
          texte = texteQuestionDemo(question, data.whatsapp_messages.filter((m) => m.conversation_id === wc.id));
        }
      }
      if (!texte && !pieces.length) return { erreur: "message_invalide" };
      if (pieces.length > 6) return { erreur: "trop_de_fichiers" };
      if (pieces.some((f) => !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(f && f.media_type))) return { erreur: "fichier_type" };
      let conv = corps.conversation_id ? data.agent_conversations.find((c) => c.id === corps.conversation_id && convAgentVisible(c)) : null;
      const maintenant = () => new Date(Date.now() + data.agent_messages.length).toISOString();
      if (!conv) {
        const { titreDepuis } = await import("./agent-calc.mjs");
        // Lot 2 : le titre est le nom du contact WhatsApp, comme la fonction (agent/whatsapp.js, titreWhatsApp).
        const titre = wc ? (wc.nom ? String(wc.nom).slice(0, 60) : `WhatsApp ${wc.telephone || ""}`.trim()) : titreDepuis(texte || (pieces[0] && pieces[0].nom) || "");
        conv = { id: uid(), entite_id: e, user_id: utilisateur.user_id, titre, apercu: "", dossier_id: (wc && modeWa === "maj" ? wc.dossier_id : null) || corps.dossier_id || null, statut: "ouverte", cree_le: maintenant(), maj_le: maintenant(), demo_etat: {}, ...(wc && waEcrit ? { whatsapp_conversation_id: wc.id } : {}) };
        data.agent_conversations.push(conv);
      }
      // L'auteur réel, comme la base (migration 133) : la personne connectée, même dans la conversation d'une collègue.
      // Identifiant toujours croissant, comme l'identité de la base : après une conversation supprimée, « nombre + 1 » pouvait redonner un id
      // déjà pris, et le tri par id de agentFil devenait instable (relecture de la session Assistant, 29.11.2026).
      const message = (role, contenu) => data.agent_messages.push({ id: data.agent_messages.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0) + 1, conversation_id: conv.id, role, contenu, cree_le: maintenant(), auteur_id: utilisateur.user_id });
      surEvenement({ t: "conversation", id: conv.id, titre: conv.titre, dossier_id: conv.dossier_id, ...(conv.whatsapp_conversation_id ? { whatsapp_conversation_id: conv.whatsapp_conversation_id } : {}) });
      // Les mots qui guident la démonstration : la question, ou l'échange du client pour « Prépare les dossiers » (PR B).
      let texteGuide = texte;
      const blocs = pieces.map((f) => {
        const ligne = { id: uid(), conversation_id: conv.id, nom: String(f.nom || "").slice(0, 120), media_type: f.media_type, taille: String(f.data || "").length, cree_le: maintenant() };
        data.agent_fichiers.push(ligne);
        return { type: "fichier", id: ligne.id, nom: ligne.nom, media_type: ligne.media_type, taille: ligne.taille };
      });
      message("user", [...blocs, ...(texte ? [{ type: "text", text: texte }] : [])]);
      // Démonstration : les fichiers ne sont pas lus. Une demande d'ajout de partenaire montre la carte d'import, le reste une phrase.
      if (blocs.length) {
        const brochure = /brochure|partenaire|partner|tarif|prix|ajout|catalogue/i.test(texte);
        const phrase = brochure ? "En démonstration, je ne lis pas les fichiers : la carte d'import ouvre la brochure fictive d'un transporteur." : "En démonstration, je ne lis pas les pièces jointes. Avec l'assistant en service, je lis la photo ou le PDF comme un message (heure du vol, hôtel, dates).";
        surEvenement({ t: "texte", delta: phrase });
        message("assistant", [{ type: "text", text: phrase }]);
        if (brochure) {
          const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, genre: "brochure", titre: "Brochure jointe", donnees: { fichiers: blocs.map(({ id, nom, media_type }) => ({ id, nom, media_type })), partenaire_lu: "", partenaire_id: null, nouveau: true }, avertissements: [] };
          data.agent_cartes.push(carte);
          surEvenement({ t: "carte", carte: structuredClone(carte) });
        }
        conv.apercu = phrase.slice(0, 200);
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
        return { ok: true };
      }
      // Une conversation liée à WhatsApp (PR B) : la question rapide reçoit sa réponse tirée des vrais outils sur la démo. « Prépare les
      // dossiers » continue avec l'échange du client, comme « Créer le dossier ».
      const waLie = wc ? (modeWa === "question" ? wc.id : null) : conv.whatsapp_conversation_id || null;
      // « Créer le dossier » ou « Prépare les dossiers » : la démonstration prépare des dossiers depuis l'échange (apporteur, PR D).
      let preparerWa = !!wc && modeWa === "creer";
      if (waLie) {
        const sourceLie = await sourceWhatsApp(e);
        const { repondreQuestionWhatsAppDemo } = await import("./agent-whatsapp-demo.mjs");
        const q = wc ? question : texte;
        const r = await repondreQuestionWhatsAppDemo(q, sourceLie, waLie, { libre: !!wc, lectureSeule: !!wc && !waEcrit });
        if (r && r.evenements) {
          let dernier = "";
          for (const ev of r.evenements) {
            await new Promise((ok) => setTimeout(ok, ev.t === "etape" ? 400 : 120));
            if (ev.t === "texte") {
              message("assistant", [{ type: "text", text: ev.delta }]);
              dernier = ev.delta;
            }
            surEvenement(ev);
          }
          conv.apercu = (dernier || q).replace(/\s+/g, " ").slice(0, 200);
          conv.maj_le = maintenant();
          sauve();
          surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "simulation" });
          return { ok: true };
        }
        if (r && r.preparer) {
          preparerWa = true;
          texteGuide = texteDemo || data.whatsapp_messages.filter((m) => m.conversation_id === waLie && m.sens === "entrant" && !m.supprime_le && m.texte).sort((a, b) => Date.parse(a.envoye_le) - Date.parse(b.envoye_le)).map((m) => m.texte).join("\n") || texte;
        }
      }
      // Contact apporteur (PR D, agent/apporteur.js) : une carte par client, chacune dans sa bonne entreprise, l'apporteur noté avec la fiche de
      // chaque entreprise (ou rien), au lieu de la carte mixte générique.
      const waApporteur = preparerWa ? wc || conversationLue(conv.whatsapp_conversation_id) : null;
      const cartesApp = waApporteur ? await cartesApporteurDemoIci(e, waApporteur) : null;
      if (cartesApp) {
        const sansFiche = cartesApp.some((c) => c.donnees.apporteur && (c.donnees.services || []).some((x) => x.entite_id && !c.donnees.apporteur.fiches[x.entite_id]));
        const nom = (cartesApp[0].donnees.apporteur || {}).nom || "Ce contact";
        const phrase = `${nom} est un apporteur : un dossier par client, chacun à son nom. Emma et Paul en snorkelling, Marco en taxi depuis l'aéroport.${cartesApp[0].donnees.apporteur ? ` ${nom} est notée sur chaque dossier où elle a une fiche.` : ""}${sansFiche ? " Elle n'en a pas chez Taxi : ce dossier se crée sans apporteur." : ""}`;
        surEvenement({ t: "texte", delta: phrase });
        message("assistant", [{ type: "text", text: phrase }]);
        for (const x of cartesApp) {
          const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, ...x };
          data.agent_cartes.push(carte);
          surEvenement({ t: "carte", carte: structuredClone(carte) });
        }
        conv.apercu = phrase.slice(0, 200);
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
        return { ok: true };
      }
      // « Demande la taille des palmes pour la plongée », « ajoute un type de partenaire Spa »… (agent-outil-demo.mjs) : la même carte de
      // réglage que la vraie version, avec ses contrôles ; rien n'est écrit avant « Appliquer ».
      if (!wc && !conv.whatsapp_conversation_id) {
        const { repondreOutilDemo } = await import("./agent-demo.mjs");
        const regle = repondreOutilDemo(texte, {
          entiteId: e,
          reglages: (data.reglages || {})[e] || {},
          champs: (data.champs_definitions || []).filter((d) => d.organisation_id === (data.entites.find((x) => x.id === e) || {}).organisation_id),
          prestations: data.prestations.filter((p) => p.entite_id === e),
          nets: data.prestations_nets || [],
          partenaires: data.partenaires.filter((p) => p.entite_id === e),
          permissions: perms,
          superAdmin: !!utilisateur.super_admin,
          publieSite: (data.entites.find((x) => x.id === e) || {}).publie_site,
          aujourdhui: aujourdhui(),
        });
        if (regle) {
          if (regle.outil) surEvenement({ t: "etape", outil: regle.outil });
          await new Promise((ok) => setTimeout(ok, 300));
          surEvenement({ t: "texte", delta: regle.phrase });
          message("assistant", [{ type: "text", text: regle.phrase }]);
          if (regle.carte) {
            const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, ...regle.carte };
            data.agent_cartes.push(carte);
            surEvenement({ t: "carte", carte: structuredClone(carte) });
          }
          conv.apercu = regle.phrase.slice(0, 200);
          conv.maj_le = maintenant();
          sauve();
          surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
          return { ok: true };
        }
      }
      // « Ajoute la procédure : … » (migration 310) : la carte proposer_procedure sur les données de la démo ; rien n'est écrit avant le clic.
      const demandeProc = !wc && procedureDemandee(texte);
      if (demandeProc) {
        const permis = perms.includes("reglages.ecrire");
        const phrase = permis ? "Voici la procédure proposée : relisez-la et corrigez-la avant de l'ajouter." : "Seule une administratrice peut ajouter une procédure : demandez-le-lui.";
        surEvenement({ t: "etape", outil: "proposer_procedure" });
        await new Promise((ok) => setTimeout(ok, 400));
        surEvenement({ t: "texte", delta: phrase });
        message("assistant", [{ type: "text", text: phrase }]);
        if (permis) {
          const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, genre: "procedure", titre: demandeProc.titre.slice(0, 120), donnees: { procedure_id: null, entite_id: e, ...demandeProc, raison: "Demandé dans la conversation." }, avertissements: [] };
          data.agent_cartes.push(carte);
          surEvenement({ t: "carte", carte: structuredClone(carte) });
        }
        conv.apercu = phrase.slice(0, 200);
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
        return { ok: true };
      }
      // Argent (Banque et comptabilité), en lecture seule : les vrais outils sur les données de la démo, avec ses droits. Rien ne s'écrit que
      // la réservation de la discussion ; le résultat brut n'est pas gardé. Jamais dans une discussion liée à WhatsApp, comme la fonction.
      if (!wc && !conv.whatsapp_conversation_id) {
        const lue = await argentDemo(this, e, texte, perms, conv);
        if (lue) {
          surEvenement({ t: "etape", outil: lue.appel.name });
          await new Promise((ok) => setTimeout(ok, 400));
          conv.droits_requis = [...new Set([...(conv.droits_requis || []), ...lue.droits])].sort();
          message("assistant", [lue.appel]);
          message("user", contenuSansLecturesBanque([{ type: "tool_result", tool_use_id: lue.appel.id, content: JSON.stringify(lue.resultat), ...(lue.resultat.erreur ? { is_error: true } : {}) }], [{ role: "assistant", content: [lue.appel] }]));
          if (lue.carte) {
            const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, avertissements: [], ...lue.carte };
            data.agent_cartes.push(carte);
            surEvenement({ t: "carte", carte: structuredClone(carte) });
          }
          surEvenement({ t: "texte", delta: lue.phrase });
          message("assistant", [{ type: "text", text: lue.phrase }]);
          conv.apercu = lue.phrase.replace(/[*]|#\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
          conv.maj_le = maintenant();
          sauve();
          surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
          return { ok: true };
        }
      }
      // L'Assistant donne les vouchers (21.11.2026) : le vrai outil (agent-vouchers.mjs) sur les données de la démo, avec ses droits ; les
      // cartes se refont dans l'écran depuis le résultat gardé dans le fil, comme avec la fonction.
      const { questionVouchers, repondreVouchersDemo } = await import("./agent-vouchers-demo.mjs");
      const sourceV = !wc && questionVouchers(texte) ? await sourceVouchers(e) : null;
      if (sourceV) {
        const { appel, resultat, phrase } = repondreVouchersDemo(texte, sourceV, aujourdhui());
        surEvenement({ t: "etape", outil: appel.name });
        await new Promise((ok) => setTimeout(ok, 400));
        message("assistant", [appel]);
        message("user", [{ type: "tool_result", tool_use_id: appel.id, content: JSON.stringify(resultat), ...(resultat.erreur ? { is_error: true } : {}) }]);
        if (resultat.reservations && resultat.reservations.length) surEvenement({ t: "vouchers", vouchers: structuredClone(resultat) });
        surEvenement({ t: "texte", delta: phrase });
        message("assistant", [{ type: "text", text: phrase }]);
        conv.apercu = phrase.replace(/\s+/g, " ").slice(0, 200);
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
        return { ok: true };
      }
      // « Retiens : … » (migration 186) : l'outil retenir sur les données de la démo, avec les droits de la personne ; la ligne « Retenu »
      // se refait dans l'écran depuis le résultat gardé dans le fil, comme avec la fonction.
      // Mémoire éteinte pour l'entreprise (assistant_voix.memoire, R385-14) : la démo ne retient rien, comme la fonction.
      const aRetenir = !wc && memoireAllumee((data.reglages || {})[e]) ? souvenirDemande(texte) : "";
      if (aRetenir) {
        const appel = { type: "tool_use", id: `toolu_demo_${uid().slice(0, 8)}`, name: "retenir", input: { texte: aRetenir, client: "" } };
        let resultat;
        try {
          const r = memoire().retenir(e, aRetenir, null, conv.id);
          resultat = { retenu: true, id: r.id, texte: r.texte, ...(r.deja ? { deja_connu: true } : {}) };
        } catch (err) {
          const raison = (/memoire_refusee:([a-z_]+)/.exec(err.message) || [])[1] || "";
          resultat = { erreur: "souvenir_refuse", raison };
        }
        surEvenement({ t: "etape", outil: "retenir" });
        message("assistant", [appel]);
        message("user", [{ type: "tool_result", tool_use_id: appel.id, content: JSON.stringify(resultat), ...(resultat.erreur ? { is_error: true } : {}) }]);
        if (resultat.retenu) surEvenement({ t: "souvenir", souvenir: { id: resultat.id, texte: resultat.texte, client: "", deja: !!resultat.deja_connu } });
        // R385-16 : la réponse de la démo suit la langue de l'écran.
        const phrase = resultat.retenu ? (resultat.deja_connu ? tr("C'était déjà dans la mémoire de l'entreprise.") : tr("C'est noté pour les prochaines fois.")) : tr("Je ne garde pas ce genre d'information dans la mémoire.");
        surEvenement({ t: "texte", delta: phrase });
        message("assistant", [{ type: "text", text: phrase }]);
        conv.apercu = phrase;
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
        return { ok: true };
      }
      // Espace unifié (migration 63) : une demande qui mêle une excursion et un transfert donne une seule carte, chaque service avec son
      // entreprise (le troisième, hors catalogue, sans entreprise : la personne choisit), comme la fonction en mode unifié.
      const carteMixte = carteMixteDemo(e, texteGuide);
      if (carteMixte) {
        const phrase = "Une seule carte pour les deux entreprises : l'excursion chez Secret, le transfert chez Taxi. Le dîner en bateau n'a pas d'entreprise, choisissez-la sur le service. À la validation, deux dossiers liés sont créés.";
        surEvenement({ t: "texte", delta: phrase });
        message("assistant", [{ type: "text", text: phrase }]);
        const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, ...carteMixte };
        data.agent_cartes.push(carte);
        surEvenement({ t: "carte", carte: structuredClone(carte) });
        conv.apercu = phrase.slice(0, 200);
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "demo" });
        return { ok: true };
      }
      // L'Assistant lit la boîte WhatsApp (PR A) : en démonstration, les vrais outils sur les données de la démo, puis une réponse qui cite
      // chaque point avec son lien.
      const sourceWa = await sourceWhatsApp(e);
      const { questionWhatsApp, repondreWhatsAppDemo } = await import("./agent-whatsapp-demo.mjs");
      if (sourceWa && !wc && questionWhatsApp(texte)) {
        const evs = await repondreWhatsAppDemo(texte, sourceWa);
        let dernierWa = "";
        for (const ev of evs) {
          await new Promise((ok) => setTimeout(ok, ev.t === "etape" ? 400 : 120));
          if (ev.t === "texte") {
            message("assistant", [{ type: "text", text: ev.delta }]);
            dernierWa = ev.delta;
          }
          surEvenement(ev);
        }
        conv.apercu = (dernierWa || texte).replace(/\s+/g, " ").slice(0, 200);
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "simulation" });
        return { ok: true };
      }
      // Annulation d'un dossier, avis de météo, « qui part demain » (refonte du 06.12.2026) : les cartes se fabriquent d'après les données de la démo.
      const evsGroupes = (await import("./agent-groupes-demo.mjs")).repondreGroupesDemo(texte, { data, entiteId: e, aujourdhui: aujourdhui() });
      if (evsGroupes) {
        let dernierG = "";
        for (const ev of evsGroupes) {
          await new Promise((ok) => setTimeout(ok, ev.t === "etape" ? 400 : 150));
          if (ev.t === "texte") {
            message("assistant", [{ type: "text", text: ev.delta }]);
            dernierG = ev.delta;
          }
          if (ev.t === "carte") {
            const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, ...ev.carte };
            data.agent_cartes.push(carte);
            ev.carte = structuredClone(carte);
          }
          surEvenement(ev);
        }
        conv.apercu = (dernierG || texte).replace(/\s+/g, " ").slice(0, 200);
        conv.maj_le = maintenant();
        sauve();
        surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "simulation" });
        return { ok: true };
      }
      const { repondreDemo } = await import("./agent-demo.mjs");
      const r = await repondreDemo(texteGuide, { aujourdhui: aujourdhui(), etat: conv.demo_etat || {}, lignes: data.temps_trajets.filter((l) => l.entite_id === e), liaisons: data.liaisons_ferry.filter((l) => l.entite_id === e), hotels: data.hotels_lieux.filter((l) => l.entite_id === e) });
      conv.demo_etat = r.etat;
      let dernier = "";
      for (const ev of r.evenements) {
        await new Promise((ok) => setTimeout(ok, ev.t === "etape" ? 500 : 150));
        if (ev.t === "planning") {
          // Comme la fonction : l'appel d'outil et son résultat restent dans l'historique, la frise se relit à la réouverture.
          const outil = uid();
          message("assistant", [{ type: "tool_use", id: outil, name: "planifier_course", input: {} }]);
          message("user", [{ type: "tool_result", tool_use_id: outil, content: JSON.stringify(ev.planning) }]);
        }
        if (ev.t === "texte") {
          message("assistant", [{ type: "text", text: ev.delta }]);
          dernier = ev.delta;
        }
        if (ev.t === "carte") {
          const carte = { id: uid(), conversation_id: conv.id, statut: "proposee", cree_le: maintenant(), decide_le: null, ...ev.carte };
          data.agent_cartes.push(carte);
          ev.carte = structuredClone(carte);
        }
        surEvenement(ev);
      }
      conv.maj_le = maintenant();
      conv.apercu = (dernier || texte).replace(/\s+/g, " ").slice(0, 200);
      sauve();
      surEvenement({ t: "fin", statut: "ok", cout_usd: 0, modele: "simulation" });
      return { ok: true };
    },
    // Suivi de l'assistant : comme la base, les lignes des entreprises où la personne lit le journal, plus les siennes. Le journal fictif est
    // créé à la première ouverture de l'écran (demo-assistant.mjs).
    async assistantSuivi({ entiteIds, depuis }) {
      if (!data.assistant_journal) {
        // Toutes les entreprises de la démo : chaque utilisateur de démo n'en voit ensuite que ce que ses droits lui montrent.
        const { lignes, retouches } = journalAssistantDemo({ entites: data.entites, profils: data.profils, ajd: aujourdhui() });
        data.assistant_journal = lignes;
        data.assistant_retouches = [...(data.assistant_retouches || []), ...retouches];
        sauve();
      }
      const voit = (l) => entiteIds.includes(l.entite_id) && l.cree_le >= depuis && (l.user_id === utilisateur.user_id || permissionsDans(contexte(), l.entite_id).includes("journal.voir"));
      const noms = {};
      for (const p of data.profils) noms[p.user_id] = p.nom || p.email;
      return { lignes: structuredClone(data.assistant_journal.filter(voit)), retouches: structuredClone((data.assistant_retouches || []).filter(voit)), noms };
    },
    async noterRetouche({ entiteId, usage, part }) {
      if (!Number.isInteger(part) || part < 0 || part > 100) return false;
      (data.assistant_retouches = data.assistant_retouches || []).push({ cree_le: new Date().toISOString(), user_id: utilisateur.user_id, entite_id: entiteId, usage, part_modifiee: part });
      sauve();
      return true;
    },
    // Démonstration : rien ne part chez Anthropic, la réponse est simulée (assistant-calc.mjs pour la lecture, itineraire-calc.mjs pour la demande
    // de prix et d'horaires), dans la forme exacte que renvoie la fonction.
    async assistant(corps) {
      if (!optionDemo("assistant")) return { erreur: "option_inactive", option: "assistant" };
      await new Promise((r) => setTimeout(r, 700));
      const e = corps.entite_id;
      const depuisAgent = corps.usage === "brochure" && Array.isArray(corps.fichiers_agent);
      if (depuisAgent ? !(data.reglages[e] || {}).agent_ia : !(data.reglages[e] || {}).assistant_ia) return { erreur: depuisAgent ? "agent_eteint" : "assistant_eteint" };
      // Mêmes droits que la fonction : la base de prix et créer un dossier. « rediger » est refusé comme par la fonction (retiré le 19.11.2026).
      if (!["lire", "itineraire", "situer", "repondre_itineraire", "brochure"].includes(corps.usage)) return { erreur: "usage_inconnu" };
      const perms = permissionsDans(contexte(), e);
      // Brochure : droits de la fonction (créer les tarifs et leurs prix de vente), fichiers contrôlés comme par elle, réponse tirée du catalogue.
      if (corps.usage === "brochure") {
        const b = await import("./brochure-calc.mjs");
        if (b.DROITS_BROCHURE.some((p) => !perms.includes(p))) return { erreur: "droit_manquant" };
        const miennes = new Set(data.agent_conversations.filter((c) => c.entite_id === e && convAgentVisible(c)).map((c) => c.id));
        const fichiers = depuisAgent ? corps.fichiers_agent.map((id) => data.agent_fichiers.find((f) => f.id === id && miennes.has(f.conversation_id))) : Array.isArray(corps.fichiers) ? corps.fichiers : [];
        if (!fichiers.length || fichiers.some((f) => !f)) return { erreur: "fichiers_absents" };
        if (fichiers.length > 6) return { erreur: "trop_de_fichiers" };
        if (fichiers.some((f) => !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(f && f.media_type))) return { erreur: "fichier_type" };
        const nouveau = depuisAgent && corps.nouveau_partenaire === true && !corps.partenaire_id;
        if (!nouveau && !data.partenaires.some((p) => p.id === corps.partenaire_id && p.entite_id === e)) return { erreur: "partenaire_invalide" };
        // Seconde passe (relecture) : la brochure fictive retrouve sa ligne coupée, une autre revient telle quelle.
        if (corps.passe === "relecture") {
          if (!corps.extraction || !Array.isArray(corps.extraction.trajets)) return { erreur: "extraction_invalide" };
          const { relectureDemo } = await import("./brochure-demo.mjs");
          return { ok: true, usage: "brochure", modele: "demo", ...relectureDemo(corps.extraction), avertissements: [] };
        }
        return b.simulerBrochure({ partenaireId: nouveau ? null : corps.partenaire_id, prestations: data.prestations.filter((p) => p.entite_id === e), trajets: data.trajets.filter((t) => t.entite_id === e), nouveau });
      }
      const requis = ["partenaires.lire", "dossiers.ecrire"];
      if (requis.some((p) => !perms.includes(p))) return { erreur: "droit_manquant" };
      const trajets = data.trajets.filter((t) => t.entite_id === e);
      if (corps.usage !== "lire") {
        const it = await import("./itineraire-calc.mjs");
        if (corps.usage === "itineraire") return it.simulerItineraire(corps.texte || "", aujourdhui());
        if (corps.usage === "situer") return it.simulerSituer((corps.hotels || []).slice(0, 8), it.lieuxDuCatalogue(trajets, data.partenaires.filter((p) => p.entite_id === e)));
        return it.simulerReponse(corps.faits || { langue: "fr", trajets: [] });
      }
      const { simulerLecture } = await import("./assistant-calc.mjs");
      return simulerLecture(corps.texte || "", { prestations: data.prestations.filter((p) => p.entite_id === e), trajets, nomPartenaire: (id) => (data.partenaires.find((p) => p.id === id) || {}).nom || "" }, aujourdhui());
    },
    async charger() {
      const ids = new Set(accessibles());
      const ctx = contexte();
      const out = { entites: data.entites.filter((e) => ids.has(e.id)), reglages: {}, roles: data.roles.filter((r) => ids.has(r.entite_id)) };
      for (const id of ids) out.reglages[id] = data.reglages[id];
      const uidCourant = utilisateur.user_id;
      const visible = (d) => voitTout(ctx, d.entite_id) || d.responsable_id === uidCourant || d.cree_par === uidCourant;
      const dossiers = data.dossiers.filter((d) => ids.has(d.entite_id) && permissionsDans(ctx, d.entite_id).includes("dossiers.lire") && visible(d));
      const idsDossiers = new Set(dossiers.map((d) => d.id));
      out.dossiers = dossiers;
      out.clients = data.clients.filter((c) => ids.has(c.entite_id) && permissionsDans(ctx, c.entite_id).includes("clients.lire") && (voitTout(ctx, c.entite_id) || c.cree_par === uidCourant || dossiers.some((d) => d.client_id === c.id)));
      // Comme clients_lies (migration 46) : le nom seul du client d'une autre entreprise sur un dossier visible dont la fiche n'est pas lisible.
      const lus = new Set(out.clients.map((c) => c.id));
      const lies = data.clients.filter((c) => !lus.has(c.id) && dossiers.some((d) => d.client_id === c.id && d.entite_id !== c.entite_id)).map(({ id, entite_id, civilite, prenom, nom }) => ({ id, entite_id, civilite, prenom, nom }));
      out.clients = avecNomsLies(out.clients, lies);
      out.partages_clients = (data.partages_clients || []).filter((p) => p.organisation_id === monOrg());
      out.dossiers = dossiers.map((d) => avecResume(d, financesDe(d.entite_id)));
      // Comme avec la vraie base, documents et paiements se chargent à l'ouverture d'un dossier.
      out.documents = [];
      out.paiements = [];
      const peutTache = (t) => t.assignee_id === uidCourant || (ids.has(t.entite_id) && (voitTout(ctx, t.entite_id) || t.cree_par === uidCourant) && (!t.dossier_id || idsDossiers.has(t.dossier_id)));
      out.taches = (data.taches || []).filter((t) => ids.has(t.entite_id) && peutTache(t));
      out.catalogue = data.catalogue.filter((c) => ids.has(c.entite_id));
      const droit = (eid, code) => permissionsDans(ctx, eid).includes(code);
      for (const t of PARTENAIRES_PUBLIC) out[t] = data[t].filter((r) => ids.has(r.entite_id) && droit(r.entite_id, "partenaires.lire"));
      for (const t of PARTENAIRES_NETS) out[t] = data[t].filter((r) => ids.has(r.entite_id) && droit(r.entite_id, "partenaires.nets"));
      // Les réservations suivent les dossiers : qui ne voit pas le dossier ne voit pas ses réservations.
      out.reservations = data.reservations.filter((r) => idsDossiers.has(r.dossier_id));
      const idsRes = new Set(out.reservations.map((r) => r.id));
      out.reservations_nets = out.reservations_nets.filter((n) => idsRes.has(n.reservation_id));
      // Demandes du site : comme lit_demandes_site (migration 30), un rôle qui voit tous les dossiers, jamais l'écran « Nouveau voucher » seul.
      const litDemandes = (eid) => droit(eid, "dossiers.lire") && voitTout(ctx, eid) && !droit(eid, "vouchers.seul");
      out.demandes_site = data.demandes_site.filter((d) => ids.has(d.entite_id) && litDemandes(d.entite_id));
      out.bandeaux_site = data.bandeaux_site.filter((b) => ids.has(b.entite_id) && droit(b.entite_id, "dossiers.lire"));
      out.site_disponible = true;
      // Boîte WhatsApp : mêmes règles que la base (whatsapp_lit). Les messages se lisent à l'ouverture d'une conversation.
      // Option « whatsapp » de l'organisation (lot L8) : sans elle, comme la base, rien n'est rendu ; les lignes restent dans la démo.
      const avecWhatsApp = !AGENCE && optionDemo("whatsapp");
      out.whatsapp_conversations = avecWhatsApp ? data.whatsapp_conversations.filter((c) => c.organisation_id === monOrg() && litWhatsApp(c.entite_id)) : [];
      const convs = new Set(out.whatsapp_conversations.map((c) => c.id));
      // Une proposition se lit par les administrateurs de l'entreprise pour laquelle elle a été préparée (migration 59).
      out.whatsapp_propositions = data.whatsapp_propositions.filter((p) => convs.has(p.conversation_id));
      out.whatsapp_reglages = avecWhatsApp ? data.whatsapp_reglages.filter((r) => r.organisation_id === monOrg() && litWhatsApp(null)) : [];
      // Entreprises du numéro (lot L10) : celles de l'organisation, comme la base (whatsapp_compte_visible).
      out.whatsapp_comptes = avecWhatsApp && litWhatsApp(null) ? data.whatsapp_comptes.filter((c) => c.organisation_id === monOrg()) : [];
      out.whatsapp_compte_entites = avecWhatsApp && litWhatsApp(null) ? data.whatsapp_compte_entites.filter((l) => (data.entites.find((e) => e.id === l.entite_id) || {}).organisation_id === monOrg()) : [];
      out.whatsapp_disponible = avecWhatsApp;
      out.whatsapp_droits_en_base = true;
      out.whatsapp_propositions_disponible = avecWhatsApp;
      out.whatsapp_tri_disponible = avecWhatsApp;
      out.whatsapp_suivi_disponible = avecWhatsApp;
      // Contacts typés et apporteurs (migration 68).
      out.whatsapp_contacts_disponible = avecWhatsApp;
      // Nom saisi à la main (migration 70).
      out.whatsapp_nom_disponible = avecWhatsApp;
      out.whatsapp_rangement_disponible = avecWhatsApp;
      out.whatsapp_attribution_disponible = avecWhatsApp;
      // Prêt à réserver (migration 85).
      out.whatsapp_pret_disponible = avecWhatsApp;
      // Étapes des clients (migration 105).
      out.whatsapp_etapes_disponible = avecWhatsApp;
      out.apporteurs_disponible = true;
      // Comme la base après la migration 42 : sa propre organisation, toutes pour l'éditeur du logiciel ; l'administrateur voit les comptes de la sienne.
      out.organisations = utilisateur.plateforme ? data.organisations : data.organisations.filter((o) => o.id === monOrg());
      out.profils = utilisateur.super_admin ? data.profils.filter((p) => p.organisation_id === monOrg()) : data.profils.filter((p) => p.user_id === uidCourant);
      out.membres = utilisateur.super_admin ? data.membres.filter((m) => ids.has(m.entite_id)) : data.membres.filter((m) => m.user_id === uidCourant);
      return structuredClone(out);
    },
    // Une ligne d'import de brochure en une fois (migration 124, brochure_ecrire_ligne) : mêmes droits que la base, tout ou rien.
    async brochureEcrire(op) {
      const e = op.entite_id;
      const perms = permissionsDans(contexte(), e);
      if (!perms.includes("partenaires.ecrire") || !perms.includes("partenaires.prix")) throw new Error(tr("Importer une brochure demande les droits « Modifier les partenaires » et « Modifier les prix de vente »."));
      if (op.nets && !perms.includes("partenaires.nets")) throw new Error(tr("Un net ne s'écrit qu'avec le droit « Prix nets ». La ligne n'a pas été écrite."));
      const copie = JSON.stringify(data);
      try {
        let ligne;
        if (op.action === "creer") ligne = await this.inserer(op.table, { entite_id: e, ...op.valeurs });
        else {
          if (!data[op.table].some((r) => r.id === op.id && r.entite_id === e)) throw new Error(tr("Cette ligne du catalogue n'existe plus : rechargez la fiche."));
          ligne = await this.modifier(op.table, op.id, op.valeurs || {});
        }
        const enfant = op.enfant ? await this.modifier("prestations", op.enfant.id, op.enfant.valeurs) : null;
        let nets = null;
        if (op.nets) {
          const cleParent = op.table === "prestations" ? "prestation_id" : "trajet_id";
          const table = op.table === "prestations" ? "prestations_nets" : "trajets_nets";
          const existante = data[table].find((n) => n[cleParent] === ligne.id);
          nets = existante ? await this.modifier(table, existante.id, op.nets.valeurs) : await this.inserer(table, { entite_id: e, [cleParent]: ligne.id, ...op.nets.valeurs });
        }
        return { ligne, enfant, nets };
      } catch (err) {
        data = JSON.parse(copie);
        sauve();
        throw err;
      }
    },
    async inserer(table, row) {
      const ligne = { id: uid(), created_at: aujourdhui(), ...row };
      garderPrix(table, null, ligne);
      garderClientDossier(table, null, ligne);
      garderApporteurDossier(table, null, ligne);
      garderBandeau(table, ligne.entite_id);
      // Comme la base (migration 34) : un document écrit toujours sa devise, un dossier a sa colonne d'acompte figé.
      if (table === "documents" && ligne.contenu && !ligne.contenu.devise) ligne.contenu = { ...ligne.contenu, devise: (data.reglages[ligne.entite_id] || {}).devise || "CHF" };
      if (table === "documents") garderDeviseDossier(ligne.dossier_id, (avant) => [...avant, ligne]);
      const etaitEtranger = table === "documents" ? deviseEtrangereDe(ligne.dossier_id) : false;
      if (table === "dossiers" && !("acompte_pct" in ligne)) ligne.acompte_pct = null;
      if (table === "dossiers") ligne.responsable_id = ligne.responsable_id || utilisateur.user_id;
      if (TABLES.includes(table) && !["catalogue", "trajets", ...PARTENAIRES_NETS].includes(table)) ligne.cree_par = utilisateur.user_id;
      // Comme fusionner_nets (migration 32) : une insertion pour une réservation qui a déjà sa ligne de nets la complète, l'identifiant reste.
      if (table === "reservations_nets") {
        const existante = data.reservations_nets.find((x) => x.reservation_id === ligne.reservation_id);
        if (existante) {
          const envoyees = Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null && v !== undefined && k !== "id"));
          const details = Object.fromEntries(Object.entries(envoyees).filter(([k, v]) => !["entite_id", "reservation_id"].includes(k) && JSON.stringify(existante[k] ?? null) !== JSON.stringify(v)).map(([k, v]) => [k, { avant: existante[k] ?? null, apres: v }]));
          Object.assign(existante, envoyees);
          corrections.ligneChangee(existante.reservation_id);
          if (Object.keys(details).length) journaliser(table, "update", existante, details);
          sauve();
          return structuredClone(existante);
        }
      }
      data[table].push(ligne);
      if (table === "reservations") {
        remplirNets(ligne, null);
        corrections.temoinRetrait(table, ligne.id);
      }
      if (table === "reservations_nets") corrections.ligneChangee(ligne.reservation_id);
      // Une entreprise créée en démo (MR-09) : dans l'organisation de la personne connectée, comme installer_entreprise en base, avec les
      // réglages de départ de la langue de cette organisation (etat.mjs les remplace ensuite par ceux du modèle choisi).
      if (table === "entites") {
        if (!ligne.organisation_id) ligne.organisation_id = utilisateur.organisation_id || (AGENCE ? ORG_AGENCE : ORG_DEMO);
        const org = (data.organisations || []).find((o) => o.id === ligne.organisation_id);
        data.reglages[ligne.id] = completerReglages({}, { langue: org && org.langue });
      }
      // Comme le déclencheur de la base : la création d'un net ou d'une commission note les valeurs saisies.
      const saisies = table === "reservations_nets" ? Object.fromEntries(Object.entries(ligne).filter(([k, v]) => !["id", "entite_id", "reservation_id", "created_at"].includes(k) && v !== null && v !== undefined && v !== "").map(([k, v]) => [k, { avant: null, apres: v }])) : {};
      journaliser(table, "insert", ligne, saisies);
      if (table === "documents") suivreDevise(ligne.dossier_id, etaitEtranger);
      sauve();
      return structuredClone(ligne);
    },
    async modifier(table, id, patch, avant) {
      const ligne = data[table].find((r) => r.id === id);
      // Même contrôle que la base : la ligne a changé depuis qu'on l'a lue (autre onglet), rien n'est écrit.
      if (avant && ligne.updated_at && ligne.updated_at !== avant) throw Object.assign(new Error(tr("Cette fiche a été modifiée par quelqu'un d'autre depuis que vous l'avez ouverte.")), { conflit: true });
      patch = { ...patch };
      garderPrix(table, ligne, { ...ligne, ...patch });
      garderClientDossier(table, ligne, { ...ligne, ...patch });
      garderEntiteClient(table, ligne, { ...ligne, ...patch });
      garderApporteurDossier(table, ligne, { ...ligne, ...patch });
      garderBandeau(table, ligne.entite_id);
      garderDemande(table, ligne, patch);
      if (table === "documents") garderDeviseDossier(ligne.dossier_id, (avant) => avant.map((d) => (d.id === ligne.id ? { ...ligne, ...patch } : d)));
      const etaitEtranger = table === "documents" ? deviseEtrangereDe(ligne.dossier_id) : false;
      delete patch.updated_at;
      if (VERSIONNEES.includes(table)) patch.updated_at = new Date().toISOString();
      // Comme le déclencheur de la migration 30 : un changement de statut note qui et quand.
      if (table === "demandes_site" && patch.statut && patch.statut !== ligne.statut) Object.assign(patch, { traitee_le: new Date().toISOString(), traitee_par: utilisateur.user_id });
      garderWhatsApp(table, ligne, patch);
      const details = {};
      for (const [k, v] of Object.entries(patch)) {
        if (["updated_at", "modifie_par"].includes(k) || JSON.stringify(ligne[k]) === JSON.stringify(v)) continue;
        const court = (x) => JSON.stringify(x ?? null).length <= 120;
        details[k] = court(ligne[k]) && court(v) ? { avant: ligne[k] ?? null, apres: v } : "modifié";
      }
      const copie = table === "reservations" ? structuredClone(ligne) : null;
      const contenuAvant = table === "documents" && "contenu" in patch ? structuredClone(ligne.contenu) : null;
      Object.assign(ligne, patch);
      if (table === "reservations" || table === "reservations_nets") corrections.ligneChangee(table === "reservations" ? ligne.id : ligne.reservation_id);
      if (Object.keys(details).length) journaliser(table, "update", ligne, details);
      if (copie) remplirNets(ligne, copie);
      // Comme suivre_nets_options_document (migration 130) : une ligne d'option changée sur la facture ou le devis fait suivre le net.
      if (contenuAvant && ["facture", "devis"].includes(ligne.type)) {
        suivreNetsDocument(contenuAvant, ligne, data);
        const ids = lignesOptionChangees(contenuAvant, ligne.contenu);
        if (ids.size)
          for (const r of data.reservations.filter((x) => x.dossier_id === ligne.dossier_id && x.statut !== "annule" && [x.ligne_id, ...((x.details && x.details.lignes_ids) || [])].some((id) => ids.has(id)))) {
            const n = data.reservations_nets.find((y) => y.reservation_id === r.id) || null;
            const excursions = (entiteId) => ((data.reglages || {})[entiteId] || {}).fonctionnement === "excursions";
            const valeurs = calculerNets(r, n, { ...data, excursions }, { suivreNet: true });
            if (!valeurs) continue;
            if (n) Object.assign(n, valeurs);
            // Pas encore de ligne de nets : créée, comme calculer_nets_reservation (migration 32).
            else data.reservations_nets.push({ id: uid(), created_at: aujourdhui(), entite_id: r.entite_id, reservation_id: r.id, net_paye: null, paye_le: null, commission_recue: null, commission_recue_le: null, commission_recue_moyen: null, commission_partielle_le: null, commission_ecart_motif: null, commission_ecart_note: null, ...valeurs });
          }
      }
      if (table === "documents") suivreDevise(ligne.dossier_id, etaitEtranger);
      sauve();
      return structuredClone(ligne);
    },
    async supprimer(table, id) {
      const ligne = data[table].find((r) => r.id === id);
      if (ligne) garderBandeau(table, ligne.entite_id);
      // Comme la base (migration 340) : un partenaire, un tarif ou un trajet va dans la corbeille avec ce qui part avec lui.
      if (ligne && ["partenaires", "prestations", "trajets"].includes(table)) corrections.archiver(table, ligne);
      if (table === "documents" && ligne) garderDeviseDossier(ligne.dossier_id, (avant) => avant.filter((d) => d.id !== id));
      // Un devis ou une facture supprimé seul reste 90 jours restaurable (comme documents_historique en base).
      if (table === "documents" && ligne) data.corbeille_documents = [{ ligne: structuredClone(ligne), supprime_le: new Date().toISOString() }, ...data.corbeille_documents.filter((x) => x.ligne.id !== id)];
      data[table] = data[table].filter((r) => r.id !== id);
      // Comme « on delete set null » (migration 68) : une fiche supprimée laisse ses dossiers sans apporteur et sa conversation sans fiche.
      if (table === "partenaires") {
        for (const d of data.dossiers) if (d.apporteur_id === id) d.apporteur_id = null;
        for (const c of data.whatsapp_conversations || []) if (c.partenaire_id === id) c.partenaire_id = null;
      }
      // Comme la base (migration 186, on delete cascade) : la fiche emporte les souvenirs de l'assistant sur ce client et leur journal.
      if (table === "clients") {
        if (ligne) corrections.retirerClient(id);
        memoire().clientSupprime(id);
      }
      if (table === "reservations" && ligne) corrections.retirerService(ligne);
      if (table === "dossiers") {
        corrections.garderDossier(id);
        data.documents = data.documents.filter((d) => d.dossier_id !== id);
        data.paiements = data.paiements.filter((p) => p.dossier_id !== id);
        // Comme la base (migrations 265 et 267, on delete cascade) : un dossier supprimé emporte ses paiements retirés et la trace de ses annulations.
        data.paiements_retires = (data.paiements_retires || []).filter((p) => p.dossier_id !== id);
        data.dossier_annulations = (data.dossier_annulations || []).filter((a) => a.dossier_id !== id);
        data.dossier_annulations_documents = (data.dossier_annulations_documents || []).filter((a) => a.dossier_id !== id);
        data.dossiers_gardes = (data.dossiers_gardes || []).filter((g) => g.dossier_id !== id);
        // Comme la base (migration 11, on delete cascade) : les réservations du dossier et leurs nets partent avec lui.
        const resas = new Set(data.reservations.filter((r) => r.dossier_id === id).map((r) => r.id));
        data.reservations = data.reservations.filter((r) => !resas.has(r.id));
        data.reservations_nets = data.reservations_nets.filter((n) => !resas.has(n.reservation_id));
      }
      if (ligne) journaliser(table, "delete", ligne);
      sauve();
    },
    async enregistrerReglages(entiteId, valeur) {
      const ancienne = data.reglages[entiteId];
      if (ancienne && JSON.stringify(ancienne) !== JSON.stringify(valeur)) {
        data.reglages_historique.unshift({ id: Date.now() + Math.random(), entite_id: entiteId, valeur: structuredClone(ancienne), version_du: (data.reglages_maj || {})[entiteId] || null, remplace_le: new Date().toISOString(), remplace_par: utilisateur.user_id });
        const garder = new Set(data.reglages_historique.filter((x) => x.entite_id === entiteId).slice(0, 60));
        data.reglages_historique = data.reglages_historique.filter((x) => x.entite_id !== entiteId || garder.has(x));
      }
      (data.reglages_maj ||= {})[entiteId] = new Date().toISOString();
      data.reglages[entiteId] = valeur;
      journaliser("reglages", "update", { entite_id: entiteId, id: entiteId });
      sauve();
    },
    // Démo : une seule personne, ni historique ni corbeille.
    async versionsDocument() {
      return [];
    },
    async corbeille() {
      return [];
    },
    async restaurerDossier() {
      throw new Error("Indisponible en mode démonstration.");
    },
    async documentsSupprimes(entiteId) {
      const limite = Date.now() - 90 * 86400000;
      return data.corbeille_documents
        .filter((x) => x.ligne.entite_id === entiteId && Date.parse(x.supprime_le) > limite && data.dossiers.some((d) => d.id === x.ligne.dossier_id) && !data.documents.some((d) => d.id === x.ligne.id))
        .map((x) => ({ document_id: x.ligne.id, dossier_id: x.ligne.dossier_id, ref: (data.dossiers.find((d) => d.id === x.ligne.dossier_id) || {}).ref, type: x.ligne.type, numero: (x.ligne.contenu || {}).numero || null, date_emission: x.ligne.date_emission, envoye_le: x.ligne.envoye_le, devise: (x.ligne.contenu || {}).devise, contenu: x.ligne.contenu, supprime_le: x.supprime_le }));
    },
    async restaurerDocument(documentId) {
      const x = data.corbeille_documents.find((c) => c.ligne.id === documentId);
      if (!x) throw new Error(tr("Document introuvable dans la corbeille (délai passé, ou déjà restauré)."));
      if (!data.dossiers.some((d) => d.id === x.ligne.dossier_id)) throw new Error(tr("Le dossier de ce document a été supprimé : restaurez d'abord le dossier."));
      garderDeviseDossier(x.ligne.dossier_id, (avant) => [...avant, x.ligne]);
      data.documents.push(structuredClone(x.ligne));
      data.corbeille_documents = data.corbeille_documents.filter((c) => c !== x);
      journaliser("documents", "insert", x.ligne);
      sauve();
      return x.ligne.dossier_id;
    },
    async lireProchainNumero(entiteId, annee) {
      const pris = Math.max(0, ...data.dossiers.filter((d) => d.entite_id === entiteId).map((d) => Number((String(d.ref || "").match(new RegExp(`(?:^|-)${annee}-(\\d+)$`)) || [])[1]) || 0));
      const compteur = data.compteurs_ref[`${entiteId}:${annee}`] || 0;
      return { prochain: Math.max(pris, compteur) + 1, minimum: pris + 1 };
    },
    async fixerProchainNumero(entiteId, annee, prochain) {
      const { minimum } = await this.lireProchainNumero(entiteId, annee);
      if (!(prochain >= minimum)) throw new Error(tr("Le numéro {pris} est déjà donné cette année : choisissez {minimum} ou plus.", { pris: minimum - 1, minimum }));
      data.compteurs_ref[`${entiteId}:${annee}`] = prochain - 1;
      sauve();
      return prochain;
    },
    // Fusion de deux fiches client, comme la fonction fusionner_clients de la base : les dossiers de l'autre fiche passent sur celle qu'on garde,
    // ses champs vides se remplissent, puis l'autre fiche est supprimée.
    async fusionnerClients({ garder, absorbe, patch }) {
      const g = data.clients.find((c) => c.id === garder);
      const a = data.clients.find((c) => c.id === absorbe);
      // Comme la base (migration 46) : une fiche de la cible se rattache aussi à la fiche de l'entreprise qui partage ses clients avec elle.
      const partage = !!g && !!a && (data.partages_clients || []).some((p) => p.source_id === g.entite_id && p.cible_id === a.entite_id);
      if (!g || !a || g.id === a.id || (g.entite_id !== a.entite_id && !partage)) throw new Error(tr("Fusion impossible : les deux fiches doivent être deux clients différents de la même entreprise."));
      if (!(droit(a.entite_id, "clients.fusionner") || (droit(a.entite_id, "clients.supprimer") && droit(a.entite_id, "dossiers.ecrire")))) throw new Error(tr("Votre rôle ne permet pas de fusionner des clients."));
      if (!voitTout(contexte(), a.entite_id)) throw new Error(tr("Fusion réservée aux rôles qui voient tous les dossiers de l'entreprise."));
      // Comme fusionner_clients (migration 63) : entre deux entreprises, l'administration des deux, qui écrit et lit tous les clients de la
      // fiche gardée.
      if (g.entite_id !== a.entite_id && !(monOrg() && [g, a].every((x) => (data.entites.find((e) => e.id === x.entite_id) || {}).organisation_id === monOrg()) && peutFusionnerPaire({ superAdmin: !!utilisateur.super_admin, garder: { entite_id: g.entite_id, permissions: permissionsDans(contexte(), g.entite_id), voitTout: voitTout(contexte(), g.entite_id) }, absorbe: { entite_id: a.entite_id, permissions: permissionsDans(contexte(), a.entite_id), voitTout: voitTout(contexte(), a.entite_id) }, partage: () => partage }))) throw new Error(tr("Seule l'administration rattache un client à la fiche d'une autre entreprise."));
      for (const d of data.dossiers.filter((x) => x.client_id === absorbe)) await this.modifier("dossiers", d.id, { client_id: garder });
      if (patch && Object.keys(patch).length) await this.modifier("clients", garder, patch);
      await this.supprimer("clients", absorbe);
      return garder;
    },
    // « Partage ses clients avec » (migration 46) : l'administration générale, deux entreprises de son organisation.
    async partagerClients(sourceId, cibleId, actif) {
      const org = (id) => (data.entites.find((e) => e.id === id) || {}).organisation_id;
      if (!utilisateur.super_admin || !monOrg() || org(sourceId) !== monOrg() || org(cibleId) !== monOrg() || sourceId === cibleId) throw new Error(tr("Réservé à l'administration générale, entre deux entreprises de l'organisation."));
      data.partages_clients = (data.partages_clients || []).filter((p) => !(p.source_id === sourceId && p.cible_id === cibleId));
      if (actif) data.partages_clients.push({ source_id: sourceId, cible_id: cibleId, organisation_id: monOrg() });
      sauve();
    },
    // Démo : une seule personne, pas de compteur partagé.
    // Comme la base : le compteur tient compte des dossiers que la personne ne voit pas (rôle « ses dossiers », écran « Nouveau voucher »).
    async prochainNumeroRef(entiteId, annee, minimum) {
      const pris = data.dossiers.filter((d) => d.entite_id === entiteId).map((d) => (String(d.ref || "").match(new RegExp(`${annee}-(\\d+)$`)) || [])[1]).filter(Boolean).map(Number);
      // Le compteur fixé par l'administratrice (saut de numérotation) compte aussi, comme en base.
      const cle = `${entiteId}:${annee}`;
      const n = Math.max(minimum, data.compteurs_ref[cle] || 0, ...pris) + 1;
      data.compteurs_ref[cle] = n;
      sauve();
      return n;
    },
    async definirRappelH1(actif) {
      utilisateur.rappel_h1 = !!actif;
      const p = data.profils.find((x) => x.user_id === utilisateur.user_id);
      if (p) p.rappel_h1 = !!actif;
      sauve();
    },
    async definirMaLangue(code) {
      utilisateur.langue = code;
      sauve();
    },
    async modifierProfil(userId, patch) {
      const p = data.profils.find((x) => x.user_id === userId);
      // Comme garder_une_administration (migration 230) : jamais sans un compte qui administre l'organisation.
      const perd = p && p.super_admin && p.actif && (patch.super_admin === false || patch.actif === false);
      if (perd && !data.profils.some((x) => x !== p && x.organisation_id === p.organisation_id && x.super_admin && x.actif)) throw Object.assign(new Error("derniere_administratrice"), { code: "42501" });
      Object.assign(p, patch);
      sauve();
    },
    async donnerAcces(userId, entiteId, roleId) {
      const m = data.membres.find((x) => x.user_id === userId && x.entite_id === entiteId);
      if (m) m.role_id = roleId;
      else data.membres.push({ user_id: userId, entite_id: entiteId, role_id: roleId });
      journaliser("membres", "update", { entite_id: entiteId, id: `${entiteId}:${userId}` }, { role_id: { apres: roleId } });
      data.journal[0].libelle = (data.profils.find((p) => p.user_id === userId) || {}).nom || "";
      sauve();
    },
    async retirerAcces(userId, entiteId) {
      data.membres = data.membres.filter((x) => !(x.user_id === userId && x.entite_id === entiteId));
      journaliser("membres", "delete", { entite_id: entiteId, id: `${entiteId}:${userId}` });
      data.journal[0].libelle = (data.profils.find((p) => p.user_id === userId) || {}).nom || "";
      sauve();
    },
    // Les collègues d'une entreprise, pour choisir un responsable de dossier.
    async equipe(entiteId) {
      const ids = new Set(data.membres.filter((m) => m.entite_id === entiteId).map((m) => m.user_id));
      const org = (data.entites.find((e) => e.id === entiteId) || {}).organisation_id;
      return data.profils.filter((p) => p.actif && ((p.super_admin && p.organisation_id === org) || ids.has(p.user_id))).map((p) => ({ user_id: p.user_id, nom: p.nom, email: p.email }));
    },
    // Pièces jointes de démonstration : gardées dans le navigateur, 1,5 Mo au plus par fichier.
    async piecesDossier(dossierId) {
      return structuredClone((data.pieces || []).filter((p) => p.dossier_id === dossierId));
    },
    async ajouterPiece({ entiteId, dossierId, fichier }) {
      if (fichier.size > LIMITE_DEMO) throw new Error(tr("En démonstration, les fichiers sont limités à 1,5 Mo."));
      const contenu = await new Promise((ok, ko) => {
        const l = new FileReader();
        l.onload = () => ok(l.result);
        l.onerror = () => ko(new Error(tr("Lecture du fichier impossible.")));
        l.readAsDataURL(fichier);
      });
      const piece = { id: uid(), created_at: new Date().toISOString(), entite_id: entiteId, dossier_id: dossierId, nom: fichier.name, type: fichier.type, taille: fichier.size, chemin: `${entiteId}/${dossierId}/${uid()}`, cree_par: utilisateur.user_id };
      (data.pieces = data.pieces || []).push(piece);
      (data.fichiers = data.fichiers || {})[piece.chemin] = contenu;
      journaliser("pieces_jointes", "insert", piece);
      sauve();
      return structuredClone(piece);
    },
    async lienPiece(piece) {
      return (data.fichiers || {})[piece.chemin];
    },
    async supprimerPiece(piece) {
      data.pieces = (data.pieces || []).filter((p) => p.id !== piece.id);
      delete (data.fichiers || {})[piece.chemin];
      journaliser("pieces_jointes", "delete", piece);
      sauve();
    },
    // La ligne de nets d'une réservation, relue après une écriture (la base, ou ici remplirNets, a pu la recalculer). Rien sans le droit « nets ».
    async netsReservations(ids) {
      const set = new Set(ids);
      return data.reservations_nets.filter((x) => set.has(x.reservation_id) && droit(x.entite_id, "partenaires.nets")).map((x) => structuredClone(x));
    },
    // L'état de ces services (annulé, payé sur place, dossier annulé), relu avant d'ouvrir la fenêtre « Payer » (refonte D17).
    async etatReservations(ids) {
      const set = new Set(ids);
      return data.reservations.filter((x) => set.has(x.id) && droit(x.entite_id, "dossiers.lire")).map((x) => ({ id: x.id, statut: x.statut, paye_sur_place: !!x.paye_sur_place, dossier_id: x.dossier_id, dossier_annule: !!(data.dossiers.find((d) => d.id === x.dossier_id) || {}).annule }));
    },
    async resumeDossier(id) {
      const d = dossiersVisibles().find((x) => x.id === id);
      return d ? structuredClone(avecResume(d, financesDe(d.entite_id))) : null;
    },
    async dossierComplet(id) {
      const dossier = await this.resumeDossier(id);
      if (!dossier) return { dossier: null, documents: [], paiements: [], retires: [], annulations: [] };
      const f = financesDe(dossier.entite_id);
      return structuredClone({ dossier, documents: f ? data.documents.filter((x) => x.dossier_id === id) : [], paiements: f ? data.paiements.filter((x) => x.dossier_id === id) : [], ...(await this.annexesDossier(id)) });
    },
    async documentsDesDossiers(ids) {
      const voulus = new Set(ids);
      const permis = new Set(dossiersVisibles().filter((d) => voulus.has(d.id) && financesDe(d.entite_id)).map((d) => d.id));
      return structuredClone({ documents: data.documents.filter((x) => permis.has(x.dossier_id)), paiements: data.paiements.filter((x) => permis.has(x.dossier_id)) });
    },
    async documentComplet(docId) {
      const doc = data.documents.find((x) => x.id === docId);
      return doc ? this.dossierComplet(doc.dossier_id) : null;
    },
    async paiementsPeriode({ entiteId, du, au }) {
      if (!financesDe(entiteId)) return [];
      const ids = new Set(dossiersVisibles().map((d) => d.id));
      return structuredClone(data.paiements.filter((p) => p.entite_id === entiteId && ids.has(p.dossier_id) && p.date >= du && p.date <= au));
    },
    async paiementsParIds(ids) {
      const voulus = new Set(ids);
      const visibles = new Set(dossiersVisibles().map((d) => d.id));
      return structuredClone(data.paiements.filter((p) => voulus.has(p.id) && visibles.has(p.dossier_id) && financesDe(p.entite_id)));
    },
    async tousDocuments(entiteId) {
      if (!financesDe(entiteId)) return [];
      const ids = new Set(dossiersVisibles().map((x) => x.id));
      return structuredClone(data.documents.filter((x) => x.entite_id === entiteId && ids.has(x.dossier_id)));
    },
    async tousPaiements(entiteId) {
      return this.paiementsPeriode({ entiteId, du: "0000-01-01", au: "9999-12-31" });
    },
    async analyses({ entiteId, du, au, jour }) {
      const p = permissionsDans(contexte(), entiteId);
      if (!(p.includes("analytics.voir") && p.includes("finances.voir"))) throw new Error(tr("Droit insuffisant pour voir les analyses"));
      const de = (t) => data[t].filter((r) => r.entite_id === entiteId);
      return analyserLocal({ dossiers: de("dossiers"), documents: de("documents"), paiements: de("paiements"), clients: de("clients"), profils: data.profils, reglages: data.reglages[entiteId] }, du, au, jour);
    },
    async analyseFaits({ entiteId, debut, fin, jour }) {
      const p = permissionsDans(contexte(), entiteId);
      if (!(p.includes("analytics.voir") && p.includes("finances.voir"))) throw new Error(tr("Droit insuffisant pour voir les analyses"));
      const de = (t) => (data[t] || []).filter((r) => r.entite_id === entiteId);
      return faitsLocal({ dossiers: de("dossiers"), documents: de("documents"), paiements: de("paiements"), clients: de("clients"), profils: data.profils, reglages: data.reglages[entiteId], reservations: de("reservations"), reservations_nets: de("reservations_nets"), partenaires: de("partenaires"), prestations: de("prestations") }, { debut, fin, jour, nets: p.includes("partenaires.nets") });
    },
    async journal({ entiteId, table, userId, depuis, jusque, avant, avantId, limite = 50 }) {
      if (!permissionsDans(contexte(), entiteId).includes("journal.voir")) return [];
      const nets = permissionsDans(contexte(), entiteId).includes("partenaires.nets");
      // Comme la base : les plus récentes d'abord, puis le numéro de ligne quand deux lignes ont le même instant.
      const suite = (l) => !avant || l.created_at < avant || (avantId != null && l.created_at === avant && l.id < avantId);
      return structuredClone(
        data.journal
          .filter((l) => l.entite_id === entiteId && (!table || l.table_name === table) && (!userId || l.user_id === userId) && (!depuis || l.created_at >= depuis) && (!jusque || l.created_at < jusque) && suite(l) && (nets || l.table_name !== "reservations_nets"))
          .sort((a, b) => (a.created_at === b.created_at ? b.id - a.id : a.created_at < b.created_at ? 1 : -1))
          .slice(0, limite)
          .map((l) => ({ ...l, auteur: nomDe(l.user_id) }))
      );
    },
    async toutesTaches(entiteId) {
      return structuredClone(data.taches.filter((t) => t.entite_id === entiteId));
    },
    async supprimerAbsents(entiteId, absents) {
      const p = new Set(absents.partenaires);
      const s = new Set(absents.prestations);
      const t = new Set(absents.trajets);
      data.taches = data.taches.filter((x) => !(x.entite_id === entiteId && p.has(x.partenaire_id)));
      data.trajets = data.trajets.filter((x) => !t.has(x.id));
      data.trajets_nets = data.trajets_nets.filter((x) => !t.has(x.trajet_id));
      data.prestations = data.prestations.filter((x) => !s.has(x.id));
      data.prestations_nets = data.prestations_nets.filter((x) => !s.has(x.prestation_id));
      data.partenaires = data.partenaires.filter((x) => !p.has(x.id));
      data.partenaires_prives = data.partenaires_prives.filter((x) => !p.has(x.partenaire_id));
      for (const r of data.reservations) {
        if (s.has(r.prestation_id)) r.prestation_id = null;
        if (t.has(r.trajet_id)) r.trajet_id = null;
        if (p.has(r.partenaire_id)) r.partenaire_id = null;
      }
      sauve();
    },
    async supprimerPartenaires(entiteId) {
      const ids = new Set(data.partenaires.filter((p) => p.entite_id === entiteId).map((p) => p.id));
      data.taches = data.taches.filter((t) => !(t.entite_id === entiteId && t.partenaire_id));
      data.partenaires = data.partenaires.filter((p) => !ids.has(p.id));
      data.partenaires_prives = data.partenaires_prives.filter((x) => !ids.has(x.partenaire_id));
      const prest = new Set(data.prestations.filter((x) => ids.has(x.partenaire_id) || (x.entite_id === entiteId && !x.partenaire_id)).map((x) => x.id));
      data.prestations = data.prestations.filter((x) => !prest.has(x.id));
      data.prestations_nets = data.prestations_nets.filter((x) => !prest.has(x.prestation_id));
      const traj = new Set(data.trajets.filter((x) => ids.has(x.partenaire_id)).map((x) => x.id));
      data.trajets = data.trajets.filter((x) => !traj.has(x.id));
      data.trajets_nets = data.trajets_nets.filter((x) => !traj.has(x.trajet_id));
      for (const r of data.reservations) {
        if (prest.has(r.prestation_id)) r.prestation_id = null;
        if (traj.has(r.trajet_id)) r.trajet_id = null;
        if (ids.has(r.partenaire_id)) r.partenaire_id = null;
      }
      // Migration 68 : un apporteur supprimé quitte ses dossiers et sa conversation (on delete set null).
      for (const d of data.dossiers) if (ids.has(d.apporteur_id)) d.apporteur_id = null;
      for (const c of data.whatsapp_conversations || []) if (ids.has(c.partenaire_id)) c.partenaire_id = null;
      sauve();
    },
    async importer(tables) {
      for (const t of TABLES) {
        for (const row of tables[t] || []) {
          const i = data[t].findIndex((r) => r.id === row.id);
          if (i >= 0) data[t][i] = row;
          else data[t].push(row);
        }
      }
      sauve();
    },
    // Propre à la démonstration
    // « Repartir de zéro » (L3) : ce que ce navigateur garde de cette démo (données, compte choisi, entreprise ouverte, recherches récentes,
    // liste de mise en route de ses organisations), pas seulement les données. Liste fermée : la démo partage son domaine avec l'outil réel,
    // dont la copie hors ligne et les brouillons (WhatsApp, Assistant) ne sont jamais touchés.
    async reinitialiser() {
      const orgs = new Set((data.organisations || []).map((o) => o.id));
      for (const cle of Object.keys(localStorage)) {
        const miseEnRoute = cle.startsWith("gestion-mise-en-route-finie:") && orgs.has(cle.slice("gestion-mise-en-route-finie:".length));
        // Les recherches récentes des comptes de cette démo (« clé:compte:entreprise »), pas celles de l'outil réel.
        const recherches = cle.startsWith("gestion-recherches-recentes:") && (data.profils || []).some((p) => p.user_id === cle.split(":")[1]);
        if (miseEnRoute || recherches || [CLE, CLE_UTILISATEUR, "gestion-zwald-entite", "gestion-recherches-recentes"].includes(cle)) localStorage.removeItem(cle);
      }
      charge();
      sauve();
    },
    utilisateursDemo: () => data.profils.map((p) => ({ id: p.user_id, nom: p.nom || p.email, super_admin: p.super_admin, plateforme: !!p.plateforme, organisation: (data.organisations.find((o) => o.id === p.organisation_id) || {}).nom || "", client: p.organisation_id !== (AGENCE ? ORG_AGENCE : ORG_DEMO) })),
    utilisateurDemo: () => utilisateur.user_id,
    changerUtilisateurDemo(id) {
      utilisateur = data.profils.find((p) => p.user_id === id) || utilisateur;
      // Se connecter avec ce compte : son client n'est plus « neuf » (comme last_sign_in_at).
      utilisateur.connecte_le = utilisateur.connecte_le || new Date().toISOString();
      sauve();
    },
    // ---- Demandes d'essai (migration 194) : en démonstration, gardées dans ce navigateur, sans vérification anti-robot ni envoi. --------------
    async configEssai() {
      await new Promise((r) => setTimeout(r, 150));
      const r = data.essai_reglages || { ouvert: true, delai_jours: 2 };
      return { pret: r.ouvert !== false, delai_jours: r.delai_jours || 2, cle_site: null, demo: true };
    },
    async demanderEssai(corps) {
      await new Promise((r) => setTimeout(r, 400));
      data.demandes_essai = data.demandes_essai || [];
      if (corps.controle_vide) return { ok: true };
      if (!data.demandes_essai.some((d) => d.cle_envoi === corps.cle) && data.demandes_essai.filter((d) => d.email === corps.email).length < 2) {
        const { cle, controle_vide: _l, turnstile_token: _t, consentement: _c, ...brut } = corps;
        const champs = { ...brut, nom: nettoyerSaisie(brut.nom), agence: nettoyerSaisie(brut.agence), message: nettoyerSaisie(brut.message, { lignes: true }) };
        data.demandes_essai.unshift({ id: uid(), cree_le: new Date().toISOString(), ...champs, etat: "nouvelle", note: null, etat_le: new Date().toISOString(), cle_envoi: cle });
        sauve();
      }
      return { ok: true };
    },
    async demandesEssai() {
      if (!utilisateur.plateforme) return [];
      return (data.demandes_essai || []).map(({ cle_envoi: _c, ...d }) => ({ ...d }));
    },
    async suivreDemandeEssai(id, champs) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      const d = (data.demandes_essai || []).find((x) => x.id === id);
      if (!d) throw new Error(tr("Demande introuvable"));
      if ("etat" in champs && champs.etat !== d.etat) (d.etat = champs.etat), (d.etat_le = new Date().toISOString());
      if ("note" in champs) d.note = String(champs.note || "").trim() || null;
      sauve();
      return { id: d.id, etat: d.etat, note: d.note, etat_le: d.etat_le };
    },
    async effacerDemandeEssai(id) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      data.demandes_essai = (data.demandes_essai || []).filter((x) => x.id !== id);
      sauve();
    },
    async reglagesEssai() {
      if (!utilisateur.plateforme) return null;
      return { ouvert: true, delai_jours: 2, plafond_jour: 30, turnstile_cle_site: null, turnstile_secret_id: null, refus_plafond: 0, leurres: 0, compteurs_depuis: null, ...(data.essai_reglages || {}) };
    },
    async reglerEssai({ ouvert, delai_jours, plafond_jour }) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      data.essai_reglages = { ...(data.essai_reglages || {}), ouvert, delai_jours, plafond_jour };
      sauve();
      return data.essai_reglages;
    },
    async poserTurnstileEssai(cleSite, cle) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      const pose = !!(String(cleSite || "").trim() && String(cle || "").trim());
      data.essai_reglages = { ...(data.essai_reglages || {}), turnstile_cle_site: pose ? String(cleSite).trim() : null, turnstile_secret_id: pose ? "demo" : null };
      sauve();
      return pose;
    },
    // ---- Import de tableurs et champs propres (migrations 187 à 189, 29.11.2026) : comme la base, sur les données du navigateur -------
    // « Mes automatismes » (migration 355), avec les droits de la base : lire demande « dossiers.lire », noter et reprendre « dossiers.ecrire ».
    async automatismesFaits(entiteId, cles) {
      if (!droit(entiteId, "dossiers.lire")) return [];
      const voulues = new Set(cles);
      return (data.automatismes_faits || []).filter((x) => x.entite_id === entiteId && voulues.has(x.cle)).map((x) => ({ cle: x.cle, statut: x.statut }));
    },
    async noterAutomatisme(ligne) {
      if (!droit(ligne.entite_id, "dossiers.ecrire") || !data.dossiers.some((d) => d.id === ligne.dossier_id && d.entite_id === ligne.entite_id)) throw Object.assign(new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas.")), { code: "42501" });
      data.automatismes_faits = (data.automatismes_faits || []).filter((x) => !(x.entite_id === ligne.entite_id && x.cle === ligne.cle));
      data.automatismes_faits.push({ ...ligne, le: new Date().toISOString(), par: utilisateur.user_id });
      sauve();
      return true;
    },
    async oublierAutomatisme(entiteId, cle) {
      if (!droit(entiteId, "dossiers.ecrire")) throw Object.assign(new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas.")), { code: "42501" });
      data.automatismes_faits = (data.automatismes_faits || []).filter((x) => !(x.entite_id === entiteId && x.cle === cle));
      sauve();
      return true;
    },
    async champsDefinitions() {
      return structuredClone((data.champs_definitions || []).filter((d) => d.organisation_id === monOrg()));
    },
    async enregistrerChamp(def) {
      data.champs_definitions = data.champs_definitions || [];
      if (!utilisateur.super_admin || !monOrg()) throw Object.assign(new Error(tr("Réservé à l'administratrice de l'organisation.")), { code: "42501" });
      const miennes = data.champs_definitions.filter((d) => d.organisation_id === monOrg());
      const ancienne = def.id ? miennes.find((d) => d.id === def.id) : null;
      if (def.id && !ancienne) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
      const ligne = { ...(ancienne || { id: uid(), created_at: new Date().toISOString(), organisation_id: monOrg(), choix: [], ordre: 0, obligatoire: false, sur_documents: false, masque_le: null, cree_par: utilisateur.user_id }), ...def, updated_at: new Date().toISOString() };
      if (ancienne && (ligne.cle !== ancienne.cle || ligne.type !== ancienne.type || ligne.objet !== ancienne.objet)) throw new Error("La clé, le type et la fiche d'un champ ne changent plus après sa création : créez un autre champ.");
      const erreurs = erreursDefinition(ligne, miennes, { creation: !ancienne });
      if (!ancienne && miennes.some((d) => d.objet === ligne.objet && d.cle === ligne.cle)) erreurs.push("Cette clé existe déjà.");
      if (erreurs.length) throw new Error(tr(erreurs[0]));
      if (ancienne) Object.assign(ancienne, ligne);
      else data.champs_definitions.push(ligne);
      sauve();
      return structuredClone(ligne);
    },
    async purgerChamp(id) {
      const d = (data.champs_definitions || []).find((x) => x.id === id && x.organisation_id === monOrg());
      if (!d || !utilisateur.super_admin) throw Object.assign(new Error(tr("Réservé à l'administratrice de l'organisation.")), { code: "42501" });
      if (!d.masque_le) throw new Error("Supprimez d'abord le champ : il est masqué, puis seulement effacé.");
      const table = { client: "clients", dossier: "dossiers", reservation: "reservations" }[d.objet];
      const entites = new Set(data.entites.filter((e) => e.organisation_id === monOrg()).map((e) => e.id));
      let n = 0;
      for (const x of data[table]) if (entites.has(x.entite_id) && x.champs && d.cle in x.champs) (delete x.champs[d.cle], n++);
      data.champs_definitions = data.champs_definitions.filter((x) => x.id !== id);
      sauve();
      return n;
    },
    async importCorrespondance(objet) {
      return structuredClone(((data.imports_correspondances || []).find((c) => c.organisation_id === monOrg() && c.objet === objet) || {}).correspondance || {});
    },
    async importMemoriser(entiteId, objet, correspondance) {
      if (!droit(entiteId, droitImport(objet))) throw Object.assign(new Error(tr("Import refusé : votre rôle ne le permet pas dans cette entreprise.")), { code: "42501" });
      data.imports_correspondances = data.imports_correspondances || [];
      const org = (data.entites.find((e) => e.id === entiteId) || {}).organisation_id;
      const c = data.imports_correspondances.find((x) => x.organisation_id === org && x.objet === objet);
      if (c) c.correspondance = { ...c.correspondance, ...correspondance };
      else data.imports_correspondances.push({ organisation_id: org, objet, correspondance: { ...correspondance } });
      sauve();
    },
    async importCommencer({ entiteId, objet, fichier, empreinte, lignes }) {
      if (!droit(entiteId, droitImport(objet))) throw Object.assign(new Error(tr("Import refusé : votre rôle ne le permet pas dans cette entreprise.")), { code: "42501" });
      data.imports = data.imports || [];
      const reprise = data.imports.find((i) => i.entite_id === entiteId && i.objet === objet && i.empreinte === empreinte && i.cree_par === utilisateur.user_id && i.statut === "en_cours" && i.lignes === lignes);
      if (reprise) return reprise.id;
      const imp = { id: uid(), created_at: new Date().toISOString(), entite_id: entiteId, objet, fichier: String(fichier || "").slice(0, 200), empreinte, lignes, statut: "en_cours", cree_par: utilisateur.user_id, crees: 0, doublons: 0, erreurs: 0, retires: 0, gardes: 0 };
      data.imports.push(imp);
      sauve();
      return imp.id;
    },
    async importLot({ objet, entiteId, importId = null, lignes }) {
      const defs = (data.champs_definitions || []).filter((d) => d.organisation_id === (data.entites.find((e) => e.id === entiteId) || {}).organisation_id);
      const res = importerLocal({ objet, entiteId, data, droit, defs, utilisateurId: utilisateur.user_id, importId, lignes: structuredClone(lignes), uid });
      if (importId) sauve();
      return res;
    },
    async importTerminer(id) {
      const imp = (data.imports || []).find((i) => i.id === id && i.cree_par === utilisateur.user_id);
      if (!imp) throw Object.assign(new Error(tr("Import refusé : il appartient à une autre personne ou à une autre entreprise.")), { code: "42501" });
      const lignes = (data.imports_lignes || []).filter((l) => l.import_id === id);
      if (imp.statut === "en_cours") Object.assign(imp, { statut: "termine", termine_le: new Date().toISOString(), crees: lignes.filter((l) => l.statut === "cree").length, doublons: lignes.filter((l) => l.statut === "doublon").length, erreurs: lignes.filter((l) => l.statut === "erreur").length });
      sauve();
      return { id, statut: imp.statut, lignes: imp.lignes, crees: imp.crees, doublons: imp.doublons, erreurs: imp.erreurs, recues: lignes.length };
    },
    async importAnnuler(id, { essai = false } = {}) {
      const imp = (data.imports || []).find((i) => i.id === id);
      const r = annulerImportLocal({ data, imp, droit, utilisateurId: utilisateur.user_id, essai });
      if (!essai) sauve();
      return r;
    },
    async imports(entiteId) {
      return structuredClone((data.imports || []).filter((i) => i.entite_id === entiteId && droit(entiteId, droitImport(i.objet, "lire"))).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 20));
    },
    // ---- Quota IA par organisation (lot L9, migration 231), en démonstration ----
    // Même forme que quota_ia_etat() : un pourcentage pour l'agence des prospects, les dollars pour l'organisation de démo (comme Zwald).
    async quotaIaEtat() {
      const org = utilisateur && utilisateur.organisation_id;
      if (!org) return null;
      const membre = utilisateur.plateforme || utilisateur.super_admin || data.entites.some((e) => e.organisation_id === org && permissionsDans(contexte(), e.id).length);
      if (!membre) return null;
      const b = quotaDemo(org);
      const o = data.organisations.find((x) => x.id === org) || {};
      const admin = utilisateur.super_admin || data.entites.some((e) => e.organisation_id === org && permissionsDans(contexte(), e.id).includes("reglages.ecrire") && permissionsDans(contexte(), e.id).includes("journal.voir"));
      const dollars = !!utilisateur.plateforme || (org === ORG_DEMO && admin);
      const pct = b.plafond > 0 ? Math.floor((b.cout / b.plafond) * 100) : 100;
      const sortie = { option: (o.options || []).includes("assistant"), regle: true, pct, seuil: b.seuil, alerte: pct >= b.seuil, atteint: b.cout >= b.plafond, reprise: b.reprise, demandes: b.demandes, contact: data.plateforme_reglages && data.plateforme_reglages.contact_options ? structuredClone(data.plateforme_reglages.contact_options) : null, dollars: false };
      return dollars ? { ...sortie, dollars: true, cout: Math.round(b.cout * 1e6) / 1e6, plafond: b.plafond, peut_regler: !!utilisateur.plateforme } : sortie;
    },
    async assistantJournalLignes({ entiteIds, depuis }) {
      const r = await this.assistantSuivi({ entiteIds, depuis });
      const e = await this.quotaIaEtat();
      return (r.lignes || []).map((l) => ({ cree_le: l.cree_le, user_id: l.user_id, entite_id: l.entite_id, usage: l.usage, statut: l.statut, cout_estime_usd: e && e.dollars ? l.cout_estime_usd : null }));
    },
    async quotaIaOrganisations() {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      return data.organisations.map((o) => {
        const q = (data.quotas_organisation || {})[o.id] || (o.id === ORG_DEMO || AGENCE ? {} : null);
        const b = quotaDemo(o.id);
        return { organisation_id: o.id, nom: o.nom, fuseau: o.fuseau, option: (o.options || []).includes("assistant"), editrice: o.id === ORG_DEMO, regle: !!q, plafond: q ? b.plafond : null, seuil: q ? b.seuil : null, agent_limite_jour: q ? q.agent_limite_jour ?? null : null, assistant_limite_jour: q ? q.assistant_limite_jour ?? null : null, wa_plafond_mois: q ? q.wa_plafond_mois ?? null : null, ameliorations_limite_jour: q ? q.ameliorations_limite_jour ?? null : null, cout: b.cout, demandes: b.demandes, reprise: b.reprise };
      });
    },
    async reglerQuotaOrganisation(organisationId, reglage) {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      data.quotas_organisation = data.quotas_organisation || {};
      const avant = data.quotas_organisation[organisationId] ? { ...data.quotas_organisation[organisationId] } : null;
      if (!avant && !("ia_plafond_mois" in reglage)) throw new Error(tr("Plafond du mois à donner"));
      const b = quotaDemo(organisationId);
      const apres = { ia_plafond_mois: b.plafond, ia_seuil_alerte_pct: b.seuil, ...(avant || {}), ...reglage };
      data.quotas_organisation[organisationId] = apres;
      data.quotas_journal = [{ id: uid(), organisation_id: organisationId, le: new Date().toISOString(), par: utilisateur.user_id, avant, apres }, ...(data.quotas_journal || [])].slice(0, 200);
      if (organisationId === ORG_DEMO) data.assistant_budget = { plafond: Number(apres.ia_plafond_mois) || 50, seuil: Number(apres.ia_seuil_alerte_pct) || 80 };
      sauve();
      return structuredClone(apres);
    },
    async quotaIaFournisseur() {
      if (!utilisateur.plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
      // Les dernières 24 heures (86 400 s), sans rapport avec la durée du lien d'invitation (HEURES_LIEN, test R398-10).
      const hier = new Date(Date.now() - 86400e3).toISOString();
      const l = (data.assistant_journal || []).filter((x) => x.statut === "credit_epuise" && x.cree_le > hier).map((x) => x.cree_le).sort().pop();
      return { credit_epuise_le: l || null };
    },
    async quotaIaJournal({ limite = 30 } = {}) {
      if (!utilisateur.plateforme) return [];
      return structuredClone((data.quotas_journal || []).slice(0, limite));
    },
    // ---- Effacer une personne, conservation, départ (migrations 248 et 249, effacement-local.mjs) ----
    async effacerPersonne(choix) { const r = effacement().effacer(choix); if (r.recu) sauve(); return r; },
    async effacementsFaits() { return structuredClone(effacement().faits()); },
    async viderFichiers() { return { effaces: 0, restent: 0 }; },
    async conservationLire() { return effacement().conservation(); },
    async conservationRegler(x) { const r = effacement().regler(x); sauve(); return r; },
    async fermetureEtat() { return effacement().fermeture(); },
    async demanderFermeture(nom) { const r = effacement().demander(nom); sauve(); return r; },
    async annulerFermeture() { const r = effacement().annuler(); sauve(); return r; },
    async exportTables() { return effacement().tables(); },
    async exportPage(table, depuis, lignes) { return effacement().page(table, depuis, lignes); },
    async exportFichier(seau, chemin) { const c = (data.fichiers || {})[chemin]; if (!c) throw new Error("fichier absent"); return (await fetch(c)).blob(); },
    async noterExport(n) { const r = effacement().noterExport(n); sauve(); return r; },
    async effacerOrganisation(x) { const r = effacement().effacerOrganisation(x); if (r.recu) sauve(); return r; },
  };

  // Le quota d'une organisation de démonstration et sa dépense du mois, comptée dans le fuseau de l'organisation.
  function quotaDemo(org) {
    // Le journal fictif naît à la première lecture (comme dans assistantSuivi) : le quota le compte dès l'ouverture de l'écran.
    if (!data.assistant_journal) {
      const { lignes, retouches } = journalAssistantDemo({ entites: data.entites, profils: data.profils, ajd: aujourdhui() });
      data.assistant_journal = lignes;
      data.assistant_retouches = [...(data.assistant_retouches || []), ...retouches];
      sauve();
    }
    const o = data.organisations.find((x) => x.id === org) || {};
    const fuseau = o.fuseau || "UTC";
    const moisDe = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, year: "numeric", month: "2-digit" }).format(new Date(iso)).slice(0, 7);
    const ce = moisDe(new Date().toISOString());
    const entites = new Set(data.entites.filter((e) => e.organisation_id === org).map((e) => e.id));
    const lignes = (data.assistant_journal || []).filter((l) => entites.has(l.entite_id) && moisDe(l.cree_le) === ce);
    const q = (data.quotas_organisation || {})[org] || {};
    const b = org === ORG_DEMO ? data.assistant_budget || {} : {};
    const [a, m] = ce.split("-").map(Number);
    return {
      plafond: Number(q.ia_plafond_mois ?? b.plafond ?? 50),
      seuil: Number(q.ia_seuil_alerte_pct ?? b.seuil ?? 80),
      cout: lignes.reduce((t, l) => t + (Number(l.cout_estime_usd) || 0), 0),
      demandes: lignes.length,
      reprise: m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, "0")}-01`,
    };
  }
}
