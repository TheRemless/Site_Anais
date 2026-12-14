// Stockage réel : Supabase (Postgres) avec connexion e-mail et mot de passe.
// Les droits sont appliqués par la base (règles RLS), pas par ce fichier.
import { createClient } from "../vendor/supabase.mjs";
import { tr } from "./i18n.mjs";
import { BUCKET_IMAGES, DUREE_SIGNATURE_S } from "./images-entreprise.mjs";
import { separerNets, fusionnerNets } from "./nets-documents.mjs";
import { CLE_HORS_LIGNE } from "./feuille-hors-ligne-lecture.mjs";
import { lireRetourLien } from "./compte-calc.mjs";
import { avecNomsLies } from "./partage-clients-calc.mjs";
import { estCoupure, delaiReabonnement, doitReabonner } from "./direct-reprise-calc.mjs";
import { FENETRE_MESSAGE, fusionnerFenetre } from "./whatsapp-relie-calc.mjs";
import { filtreAvant } from "./whatsapp-direct-calc.mjs";
import { ageFrappe } from "./whatsapp-brouillons-calc.mjs";
import { boiteComplete, PAGE_CONVERSATIONS } from "./whatsapp-pages.mjs";

// La copie de la feuille du jour gardée sur ce téléphone ne survit pas à une déconnexion.
const effacerCopieHorsLigne = () => {
  try {
    localStorage.removeItem(CLE_HORS_LIGNE);
  } catch {
    // stockage indisponible : rien à effacer
  }
};

// Ordre d'import imposé par les clés étrangères. Les partenaires passent avant les dossiers : un dossier porte son apporteur (dossiers.apporteur_id,
// migration 68). Les partenaires ne dépendent que de l'entreprise, leurs données privées que d'eux.
const TABLES = ["partenaires", "partenaires_prives", "clients", "dossiers", "documents", "paiements", "catalogue", "prestations", "prestations_nets", "trajets", "trajets_nets", "reservations", "reservations_nets", "taches"];
// Documents et paiements ne se chargent pas à la connexion : ils sont lourds et nombreux. Chaque dossier porte un
// résumé (total, encaissé, devise) tenu à jour par la base, le détail se charge à l'ouverture du dossier.
// Les tables de nets reviennent vides pour qui n'a pas le droit « partenaires.nets » : la base filtre.
const CHARGEES = ["clients", "dossiers", "catalogue", "partenaires", "partenaires_prives", "prestations", "prestations_nets", "trajets", "trajets_nets", "reservations", "reservations_nets"];
const LIMITE_FICHIER = 10 * 1024 * 1024;
const PAGE = 1000;
// Colonne de tri de chaque table (toutes n'ont pas de created_at).
// L'identifiant départage toujours les lignes à égalité : sans lui, deux pages pouvaient sauter ou répéter des lignes (594 trajets pour 26 dates de
// création). Trois tables n'ont pas de colonne `id` : leur tri est déjà unique (dossiers_resume, reglages), ou se complète par la personne (membres).
const DEPARTAGE = { dossiers_resume: null, reglages: null, membres: "user_id", profils: "user_id" };
const TRI = { membres: "entite_id", reglages: "entite_id", dossiers_resume: "dossier_id", partenaires_prives: "partenaire_id", prestations_nets: "prestation_id", trajets_nets: "trajet_id", reservations_nets: "reservation_id" };

// Modification refusée : la ligne a été modifiée par quelqu'un d'autre depuis qu'on l'a lue (son `updated_at` a changé).
function conflit() {
  const e = new Error(tr("Cette fiche a été modifiée par quelqu'un d'autre depuis que vous l'avez ouverte."));
  e.conflit = true;
  return e;
}

function verifie({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}
// Comme verifie, en gardant le code SQL de l'erreur (40P01, 42501…) sur l'exception.
function verifieAvecCode({ data, error }) {
  if (error) throw Object.assign(new Error(error.message), { code: error.code || "" });
  return data;
}

// Salaires : la base n'a pas encore les migrations 211 et 212.
const paieAbsente = (error) => /42P01|PGRST205/.test(error.code || "") || /schema cache|does not exist/i.test(error.message || "");

// Le résumé tenu par la base est fusionné dans le dossier : ses colonnes sont COLONNES_RESUME (sauvegarde.mjs), que la sauvegarde retire avant d'écrire le fichier.
// Les montants à confirmer d'un refus « montant_a_confirmer » de whatsapp-envoi (nombres seulement).
const montantsLus = (lu) => (lu && Array.isArray(lu.a_confirmer) ? lu.a_confirmer.map(Number).filter((x) => Number.isFinite(x) && x > 0) : []);
// `parts`, `a_rembourser`, `trop_percu` (migration 131) : la part du reçu imputée à chaque service payé sur place, calculée par la base.
// `devis_a_envoyer`, `facture_a_envoyer` (migration 281) : le dernier devis, la dernière facture ne sont pas encore partis (la liste n'a pas les documents).
const fusion = (dossier, r) => (r ? { ...dossier, total: Number(r.total), devise: r.devise, recu: Number(r.recu), sur_place: Number(r.sur_place) || 0, parts: r.parts || {}, a_rembourser: Number(r.a_rembourser) || 0, trop_percu: Number(r.trop_percu) || 0, garde: Number(r.garde) || 0, devis_a_envoyer: !!r.devis_a_envoyer, facture_a_envoyer: !!r.facture_a_envoyer } : dossier);

// Le catalogue (partenaires, tarifs, trajets et leurs nets) pèse l'essentiel de la lecture et ne change presque jamais : à la synchronisation de chaque minute on ne le relit
// que s'il a changé (nombre de lignes, ou dernière modification des tables qui en ont une), ou au plus tard après un quart d'heure (les nets n'ont pas de date de modification).
const CATALOGUE = ["partenaires", "partenaires_prives", "prestations", "prestations_nets", "trajets", "trajets_nets"];
// Seules ces deux tables ont une colonne `updated_at` (vérifié sur la base) : les trajets et les tables de nets ne se comptent que.
const AVEC_DATE = ["partenaires", "prestations"];
const CATALOGUE_AGE_MAX = 15 * 60 * 1000;

// Colonnes lues de l'organisation. Une colonne ajoutée par une migration pas encore passée (42703 dans Postgres, PGRST204 ou « column … does
// not exist » via PostgREST) ne doit pas empêcher de lire les autres.
export const COLONNES_ORGANISATION = "id, nom, fuseau, langue, statut, options, created_at";
// Une fonction SQL pas encore créée (migration pas appliquée) : PostgREST rend PGRST202, Postgres 42883.
export const fonctionAbsente = (error) => !!error && (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || ""));
// Le code seul, sans lire le message : une table ou une colonne manquante dit aussi « does not exist » et reste une erreur (R465-E02).
export const fonctionInexistante = (error) => !!error && ["PGRST202", "42883"].includes(error.code);
export const colonneAbsente = (error, colonne) => !!error && (error.code === "42703" || error.code === "PGRST204" || new RegExp(`column [^ ]*${colonne}[^ ]* does not exist|Could not find the '${colonne}' column`, "i").test(error.message || ""));

export function creer(config, { client, maintenant = () => Date.now() } = {}) {
  // Retour d'un lien d'invitation ou de mot de passe (lot D) : lu AVANT que la bibliothèque n'ouvre la session et n'efface l'adresse.
  // Une erreur (lien expiré) est effacée de l'adresse ici : elle n'est pas un écran de l'outil.
  let retour = typeof location !== "undefined" ? lireRetourLien(location.hash) : { type: null, erreur: null };
  if (retour.erreur && typeof history !== "undefined") history.replaceState(null, "", location.pathname + location.search);
  const sb = client || createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
  // Adresse de retour des liens : l'outil lui-même (elle doit figurer dans les « Redirect URLs » de Supabase, voir mise-en-route.md).
  const adresseOutil = () => `${location.origin}${location.pathname}`;

  // Migration 16 : les nets des documents sont dans documents_nets (la table existe pour tout le monde, mais ne renvoie rien sans le droit « nets »).
  // La détection ne garde en mémoire que ce qui est sûr : « la table est là » (vrai) ou « la table n'existe pas » (faux, migration 16 pas appliquée).
  // Une coupure ou une erreur passagère n'est PAS gardée : elle remonte, et la détection est refaite à l'appel suivant. Avant, un échec de la première
  // requête valait « pas de table » pour toute la session, et les nets d'un devis étaient alors écrits dans son contenu, lisible avec le seul droit finances.
  let netsSepares = null;
  const tableAbsente = (e) => e && (e.code === "42P01" || e.code === "PGRST205" || /relation "[^"]*documents_nets" does not exist|Could not find the table ['"]?(public\.)?documents_nets/i.test(e.message || ""));
  const separation = () => {
    if (netsSepares !== null) return Promise.resolve(netsSepares);
    return Promise.resolve(sb.from("documents_nets").select("document_id").limit(1)).then(({ error }) => {
      if (!error) return (netsSepares = true);
      if (tableAbsente(error)) return (netsSepares = false);
      throw new Error(error.message);
    });
  };
  // Documents dont on a lu une ligne de nets : seuls ceux-là peuvent voir leurs nets vidés (lot I, contrôle du 17.11.2026). Qui ne lit pas les nets
  // n'en efface jamais.
  const avecNetsLus = new Set();
  // Nets de documents, par identifiant de document. Sans le droit « nets », la base ne renvoie rien : les lignes restent sans net.
  async function netsDes(ids) {
    const par = {};
    if (!ids.length || !(await separation())) return par;
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await sb.from("documents_nets").select("document_id, nets").in("document_id", ids.slice(i, i + 100));
      // Une erreur ici ne doit pas passer pour « aucun net » : une sauvegarde suivante écraserait les nets avec les seules lignes visibles.
      if (error) throw new Error(error.message);
      for (const n of data || []) (par[n.document_id] = n.nets), avecNetsLus.add(n.document_id);
    }
    return par;
  }
  const avecNets = async (documents) => {
    const par = await netsDes(documents.map((d) => d.id));
    return documents.map((d) => (par[d.id] ? { ...d, contenu: fusionnerNets(d.contenu, par[d.id]) } : d));
  };
  // Écrit un document sans ses nets, puis les nets à part (seulement s'il y en a : qui n'en voit pas n'en écrit pas).
  async function ecrireDocument(ecriture, contenuComplet) {
    if (!contenuComplet) return verifie(await ecriture(contenuComplet));
    const { contenu, nets } = separerNets(contenuComplet);
    // Les nets ne vont JAMAIS dans le contenu : sans la table, un document qui en porte est refusé (un document sans net s'enregistre normalement).
    if (!(await separation())) {
      if (Object.keys(nets).length) throw new Error(tr("Les prix nets ne peuvent pas être enregistrés : la migration 16 de la base n'est pas appliquée."));
      return verifie(await ecriture(contenu));
    }
    const ligne = verifie(await ecriture(contenu));
    // Un net effacé exprès reste effacé, un net que le contenu ne porte pas reste (lot I, revue du lot J). Pour un document lu avec ses nets :
    // une ligne qui a la clé `net` prend sa valeur (vide = effacé), une ligne sans la clé (version restaurée, contenu venu d'ailleurs) garde le
    // net enregistré. Avant, le dernier net effacé revenait au chargement suivant.
    let aEcrire = Object.keys(nets).length ? nets : null;
    if (avecNetsLus.has(ligne.id)) {
      const ancien = (verifie(await sb.from("documents_nets").select("nets").eq("document_id", ligne.id).maybeSingle()) || {}).nets || {};
      aEcrire = {};
      for (const l of contenuComplet.lignes || []) {
        if (!l || !l.id) continue;
        if ("net" in l) { if (nets[l.id] !== undefined) aEcrire[l.id] = nets[l.id]; }
        else if (ancien[l.id] !== undefined && ancien[l.id] !== null) aEcrire[l.id] = ancien[l.id];
      }
      // Une ligne sortie du document (service annulé avec retrait de la facture, migration 267) garde son net : « Rétablir » la remet avec lui.
      const presentes = new Set((contenuComplet.lignes || []).map((l) => l && l.id));
      for (const [id, net] of Object.entries(ancien)) if (!presentes.has(id) && net !== null && net !== undefined && !(id in aEcrire)) aEcrire[id] = net;
    }
    if (aEcrire) {
      verifie(await sb.from("documents_nets").upsert({ document_id: ligne.id, entite_id: ligne.entite_id, nets: aEcrire }).select());
      avecNetsLus.add(ligne.id);
    }
    return { ...ligne, contenu: fusionnerNets(ligne.contenu, aEcrire || nets) };
  }

  // Marqueur du catalogue : une lecture minuscule par table (un comptage, et la dernière modification quand la table en a une).
  async function empreinteCatalogue() {
    const parties = await Promise.all(CATALOGUE.flatMap((t) => [
      sb.from(t).select("id", { count: "exact", head: true }).then(({ count, error }) => { if (error) throw new Error(error.message); return `${t}:${count}`; }),
      ...(AVEC_DATE.includes(t) ? [sb.from(t).select("updated_at").order("updated_at", { ascending: false }).limit(1).then(({ data, error }) => { if (error) throw new Error(error.message); return `${t}@${(data && data[0] && data[0].updated_at) || ""}`; })] : []),
    ]));
    return parties.join("|");
  }
  // Le même marqueur, tiré des lignes qu'on vient de lire : à l'ouverture tout le catalogue arrive de toute façon, le redemander à la base coûtait
  // huit requêtes de plus sur quarante-deux. Comme elle : le nombre de lignes lues, et la plus récente modification (une date vide passe devant,
  // comme dans un tri décroissant de Postgres). S'il différait quand même, la synchronisation suivante relirait le catalogue, sans rien manquer.
  function empreinteDesLignes(lu) {
    const instant = (d) => [Date.parse(d), String(d).replace(/[+Z].*$/, "").padEnd(32, "0")];
    const apres = (a, b) => a[0] - b[0] || (a[1] > b[1] ? 1 : a[1] < b[1] ? -1 : 0);
    return CATALOGUE.flatMap((t) => {
      const dates = AVEC_DATE.includes(t) ? lu[t].map((r) => r.updated_at) : [];
      const derniere = dates.some((d) => !d) ? "" : dates.reduce((m, d) => (m === "" || apres(instant(d), instant(m)) > 0 ? d : m), "");
      return [`${t}:${lu[t].length}`, ...(AVEC_DATE.includes(t) ? [`${t}@${derniere}`] : [])];
    }).join("|");
  }
  // Lue en plusieurs pages, une table peut avoir changé entre deux : une modification de la seconde page, plus récente, cacherait celle de la
  // première (R438-01). Le marqueur reste alors inconnu, et la synchronisation suivante relit le catalogue avec un marqueur pris avant lui.
  const luEnUneFois = (lu) => CATALOGUE.every((t) => lu[t].length < PAGE);
  let empreinte = null;
  let catalogueLuA = 0;
  let catalogueAChange = true;
  let enDeconnexion = false;

  const parPages = (requete, table, tri) => {
    const second = table in DEPARTAGE ? DEPARTAGE[table] : "id";
    return second ? requete.order(tri).order(second) : requete.order(tri);
  };
  async function toutes(table) {
    const lignes = [];
    for (let debut = 0; ; debut += PAGE) {
      const page = verifie(await parPages(sb.from(table).select("*"), table, TRI[table] || "created_at").range(debut, debut + PAGE - 1));
      lignes.push(...page);
      if (page.length < PAGE) return lignes;
    }
  }

  // Demandes et bandeau du site (migration 30) : les deux tables manquent tant que la migration n'est pas appliquée. On le dit à l'écran
  // (`site_disponible` faux) au lieu d'échouer : le reste de l'outil se charge comme avant. Les demandes : les 1 000 plus récentes suffisent
  // (quelques-unes par jour), la base filtre déjà par entreprise et par rôle.
  async function lireSite() {
    const lire = async (table, requete) => {
      const { data, error } = await requete;
      if (!error) return data || [];
      if (error.code === "42P01" || error.code === "PGRST205" || new RegExp(`relation "[^"]*${table}" does not exist|Could not find the table`, "i").test(error.message || "")) return null;
      throw new Error(error.message);
    };
    const [demandes, bandeaux] = await Promise.all([
      lire("demandes_site", sb.from("demandes_site").select("*").order("created_at", { ascending: false }).limit(1000)),
      lire("bandeaux_site", sb.from("bandeaux_site").select("*").order("created_at", { ascending: false }).limit(200)),
    ]);
    return { demandes_site: demandes || [], bandeaux_site: bandeaux || [], site_disponible: demandes !== null && bandeaux !== null };
  }

  // Options payantes de l'organisation (lot L8, migration 162), relues à chaque chargement avec l'organisation. Sans l'option, aucune
  // requête vers les tables ou les fonctions qu'elle ouvre : la base les refuserait de toute façon (politiques restrictives).
  // null : pas encore lues. Le premier chargement les lit avant la boîte ; un appel fait avant lui (aucun écran ne le fait) passe comme
  // avant le lot et la base décide. L'éditeur lit toutes les organisations : l'option vaut si l'une d'elles l'a (ses propres lignes
  // seules lui sont rendues).
  let optionsLues = null;
  const optionLue = (cle) => optionsLues === null || optionsLues.includes(cle);
  // L'option « whatsapp » trouvée à la lecture d'avant, dans ce navigateur : la boîte part alors avec les autres lectures à l'ouverture, sans
  // attendre l'organisation (un aller-retour de moins). L'organisation relue décide toujours : option retirée, ce qui a été lu est jeté.
  // Sans ce repère (première ouverture, organisation sans l'option), rien ne change : aucune requête vers ces tables.
  const CLE_WHATSAPP = "gestion-option-whatsapp";
  const whatsappVu = () => {
    try {
      return localStorage.getItem(CLE_WHATSAPP) === "1";
    } catch {
      return false;
    }
  };
  const noterWhatsapp = (oui) => {
    try {
      if (oui === whatsappVu()) return;
      if (oui) localStorage.setItem(CLE_WHATSAPP, "1");
      else localStorage.removeItem(CLE_WHATSAPP);
    } catch {
      // stockage refusé : la boîte attend l'organisation, comme avant
    }
  };
  const optionsDe = (organisations) => [...new Set((organisations || []).flatMap((o) => (Array.isArray(o.options) ? o.options : [])))];
  const SANS_WHATSAPP = Object.freeze({ whatsapp_conversations: [], whatsapp_propositions: [], whatsapp_reglages: [], whatsapp_compte_entites: [], whatsapp_comptes: [], whatsapp_disponible: false, whatsapp_droits_en_base: null, whatsapp_propositions_disponible: false, whatsapp_tri_disponible: false, whatsapp_suivi_disponible: false, whatsapp_contacts_disponible: false, whatsapp_nom_disponible: false, whatsapp_rangement_disponible: false, whatsapp_attribution_disponible: false, whatsapp_pret_disponible: false, whatsapp_etapes_disponible: false });
  const sansWhatsApp = () => ({ ...SANS_WHATSAPP, whatsapp_conversations: [], whatsapp_propositions: [], whatsapp_reglages: [], whatsapp_compte_entites: [], whatsapp_comptes: [] });

  // Boîte WhatsApp (migrations 58 et 59) : conversations, propositions de l'agent et réglage de réception. La base ne rend rien à qui n'est pas
  // administrateur de Secret ou de Taxi. Tant qu'une migration manque, on le dit à l'écran (`whatsapp_disponible`, `whatsapp_propositions_disponible`)
  // au lieu d'échouer. Les messages se lisent à l'ouverture d'une conversation (whatsappMessages), comme les documents d'un dossier.
  // Au-delà de 500 conversations, les suivantes arrivent en arrière-plan (whatsapp-pages.mjs). Les colonnes sont celles de la dernière lecture réussie.
  let colonnesConversations = null;
  let rappelWhatsApp = null;
  let conversationsCompletees = false;
  const pageConversations = (colonnes, debut = 0) => sb.from("whatsapp_conversations").select(colonnes).order("dernier_message_le", { ascending: false, nullsFirst: false }).order("id").range(debut, debut + PAGE_CONVERSATIONS - 1);
  const boite = boiteComplete({
    lirePage: async (debut) => verifie(await pageConversations(colonnesConversations, debut)),
    // Toutes, par pages : un changement en masse (ménage, reclassement) peut en toucher plus de 500.
    lireChangees: async (depuis) => {
      const lues = [];
      for (;;) {
        const l = verifie(await sb.from("whatsapp_conversations").select(colonnesConversations).gte("updated_at", depuis).order("updated_at", { ascending: false }).order("id").range(lues.length, lues.length + PAGE_CONVERSATIONS - 1));
        lues.push(...l);
        if (l.length < PAGE_CONVERSATIONS) return lues;
      }
    },
    // Les identifiants que la personne lit maintenant (règles de la base), par pages de 1 000 et par curseur : rien n'est sauté si une ligne part.
    lireIdentifiants: async () => {
      const ids = [];
      for (;;) {
        const q = sb.from("whatsapp_conversations").select("id").order("id").limit(PAGE);
        const dernier = ids[ids.length - 1];
        const l = verifie(await (dernier === undefined ? q : q.gt("id", dernier)));
        // Une réponse qui n'avance pas ne tournerait jamais en rond : la lecture échoue, comme une panne.
        if (dernier !== undefined && l.length && !(l[0].id > dernier)) throw new Error("whatsapp_conversations : lecture qui n'avance pas");
        ids.push(...l.map((x) => x.id));
        if (l.length < PAGE) return ids;
      }
    },
    // La boîte est complète : l'outil la relit comme à l'arrivée d'un message (écran, badge et filtres mis à jour sur place).
    surComplet: () => (rappelWhatsApp ? rappelWhatsApp("whatsapp_conversations", {}) : (conversationsCompletees = true)),
  });
  // La personne connectée, lue sur l'appareil : la mémoire de la boîte lui appartient (R438-04).
  const proprietaire = async () => {
    if (!sb.auth || !sb.auth.getSession) return null;
    const { data } = await sb.auth.getSession().catch(() => ({ data: null }));
    return (data && data.session && data.session.user && data.session.user.id) || null;
  };
  // Déconnexion (bouton, partout, ou session perdue) : rien de ce qui a été lu ne reste, ni le repère de l'option dans ce navigateur.
  function oublierLaPersonne() {
    boite.oublier();
    noterWhatsapp(false);
    empreinte = null;
    catalogueAChange = true;
    optionsLues = null;
  }
  async function lireWhatsApp() {
    boite.pour(await proprietaire());
    const lire = async (table, requete) => {
      const { data, error } = await requete;
      if (!error) return data || [];
      if (error.code === "42P01" || error.code === "PGRST205" || new RegExp(`relation "[^"]*${table}" does not exist|Could not find the table`, "i").test(error.message || "")) return null;
      throw new Error(error.message);
    };
    // Les 1 000 propositions les plus récentes suffisent : seule la plus récente de chaque conversation compte à l'écran.
    // reponses et tri (migration 60) : relues sans ces colonnes tant que la migration n'est pas appliquée.
    const COLONNES = "id, created_at, updated_at, organisation_id, telephone, nom, entite_id, entite_source, client_id, dossier_id, dernier_message_le, dernier_sens, non_lus";
    // resume, resume_le, paiement_signale, promesse_le (migration 62) : relues sans elles tant que la migration n'est pas appliquée.
    const SUIVI = "resume, resume_le, paiement_signale, promesse_le";
    // dernier_texte, dernier_type, attend_depuis (migration 65, aperçu de la liste) : relues sans elles tant que la migration n'est pas appliquée.
    const APERCU = "dernier_texte, dernier_type, attend_depuis";
    // type_contact, partenaire_id (migration 68, contacts typés) : relues sans elles tant que la migration n'est pas appliquée.
    const CONTACTS = "type_contact, partenaire_id";
    let triDisponible = true;
    let suiviDisponible = true;
    let contactsDisponible = true;
    // nom_source (migration 70, nom saisi à la main) : relue sans elle tant que la migration n'est pas appliquée ; l'écran n'offre pas le crayon.
    let nomDisponible = true;
    // pret_reserver, pret_retire_le (migration 85, filtre « Prêt à réserver ») : ajoutées à toutes les lectures ; absentes, on relit sans elles
    // et l'écran n'offre pas le filtre.
    const PRET = "pret_reserver, pret_retire_le";
    let pretDisponible = true;
    // avancee, etape_manuelle (migration 105, étapes des clients) : ajoutées à toutes les lectures ; absentes, on relit sans elles et l'écran
    // garde l'ancienne liste.
    const ETAPES = "avancee, etape_manuelle, ia_coupee";
    let etapesDisponible = true;
    // type_source, type_avis, type_signaux (migration 110, type du contact déduit) : ajoutées à toutes les lectures ; absentes, on relit sans
    // elles et l'écran ne montre pas « Partenaire déduit ».
    const TYPE = "type_source, type_avis, type_signaux";
    let typeDisponible = true;
    // manque_le, bsuid, meme_client_que (migration 100, message du client qui semble manquer, nouveau numéro) : relues sans elles tant que
    // la migration n'est pas appliquée. Gardé d'une lecture à l'autre, comme PRET et ETAPES (relecture de la PR 317) : une colonne absente
    // ne relance pas une lecture en échec à chaque rafraîchissement.
    let manquesDisponible = true;
    // epinglee_le, archivee_le, non_lu_manuel (migration 138, lot C) : ajoutées à toutes les lectures ; absentes, on relit sans elles et
    // l'écran cache Épingler, Archiver, Marquer non lue et le filtre « Archivées ».
    const RANGEMENT = "epinglee_le, archivee_le, non_lu_manuel";
    let rangementDisponible = true;
    // assigne_a, assigne_le (migration 148, lot D) : absentes, l'écran n'offre pas l'attribution.
    const ATTRIBUTION = "assigne_a, assigne_le";
    let attributionDisponible = true;
    const lireConversations = async () => {
      let colonnesLues = null;
      const requete = (colonnes) => pageConversations((colonnesLues = [colonnes, pretDisponible ? PRET : "", pretDisponible && etapesDisponible ? ETAPES : "", typeDisponible ? TYPE : "", rangementDisponible ? RANGEMENT : "", attributionDisponible ? ATTRIBUTION : ""].filter(Boolean).join(", ")));
      const BASE = `${COLONNES}, reponses, tri, ${SUIVI}, ${APERCU}, ${CONTACTS}, nom_source`;
      const lireBase = () => requete(manquesDisponible ? `${BASE}, manque_le, bsuid, meme_client_que` : BASE);
      let r = await lireBase();
      // Chaque migration récente (85, 100, 105, 110) peut manquer seule : on retire ses colonnes, puis on relit. Sans la 85, pas d'étapes non plus.
      for (let essai = 0; essai < 6 && r.error; essai++) {
        if (attributionDisponible && ATTRIBUTION.split(", ").some((c) => colonneAbsente(r.error, c))) attributionDisponible = false;
        else if (rangementDisponible && RANGEMENT.split(", ").some((c) => colonneAbsente(r.error, c))) rangementDisponible = false;
        else if (typeDisponible && TYPE.split(", ").some((c) => colonneAbsente(r.error, c))) typeDisponible = false;
        else if (pretDisponible && etapesDisponible && ETAPES.split(", ").some((c) => colonneAbsente(r.error, c))) etapesDisponible = false;
        else if (pretDisponible && PRET.split(", ").some((c) => colonneAbsente(r.error, c))) {
          pretDisponible = false;
          etapesDisponible = false;
        } else if (manquesDisponible && ["manque_le", "bsuid", "meme_client_que"].some((c) => colonneAbsente(r.error, c))) manquesDisponible = false;
        else break;
        r = await lireBase();
      }
      if (r.error && colonneAbsente(r.error, "nom_source")) {
        nomDisponible = false;
        r = await requete(`${COLONNES}, reponses, tri, ${SUIVI}, ${APERCU}, ${CONTACTS}`);
      }
      // Une colonne manque : la 68 n'est pas passée (elle suit toutes les autres), on relit comme avant elle.
      if (r.error && [...CONTACTS.split(", "), ...APERCU.split(", "), ...SUIVI.split(", "), "reponses", "tri"].some((c) => colonneAbsente(r.error, c))) {
        contactsDisponible = false;
        nomDisponible = false;
        r = await requete(`${COLONNES}, reponses, tri, ${SUIVI}, ${APERCU}`);
      }
      if (r.error && APERCU.split(", ").some((c) => colonneAbsente(r.error, c))) r = await requete(`${COLONNES}, reponses, tri, ${SUIVI}`);
      if (r.error && SUIVI.split(", ").some((c) => colonneAbsente(r.error, c))) {
        suiviDisponible = false;
        r = await requete(`${COLONNES}, reponses, tri`);
      }
      if (r.error && (colonneAbsente(r.error, "reponses") || colonneAbsente(r.error, "tri"))) {
        triDisponible = false;
        return lire("whatsapp_conversations", requete(COLONNES));
      }
      if (!r.error) colonnesConversations = colonnesLues;
      return lire("whatsapp_conversations", Promise.resolve(r));
    };
    const complement = boite.complement();
    complement.catch(() => {});
    const [conversations, propositions, reglages, droitsEnBase, compteEntites, comptesWa] = await Promise.all([
      lireConversations().then(async (recentes) => {
        const suite = await complement;
        // Le compte a changé pendant la lecture : ces lignes sont celles de l'un ou de l'autre, elles ne complètent aucune mémoire.
        if (!colonnesConversations || boite.pour(await proprietaire())) return recentes;
        return boite.completer(recentes, suite);
      }),
      lire("whatsapp_propositions", sb.from("whatsapp_propositions").select("id, cree_le, conversation_id, message_id, entite_id, statut, texte, langue, avertissements, entreprise_proposee, erreur, traitee_le, traitee_par_quoi").order("cree_le", { ascending: false }).limit(1000)),
      // Message de nuit (migration 132) : relu sans ses colonnes tant que la migration n'est pas appliquée.
      (async () => {
        const COLS = "organisation_id, reception_active, numero, etat_compte, etat_le, dernier_evenement_le, updated_at";
        let r = await sb.from("whatsapp_reglages").select(`${COLS}, nuit_active, nuit_texte, nuit_debut, nuit_fin, nuit_modifie_le`);
        if (colonneAbsente(r.error, "nuit_active")) r = await sb.from("whatsapp_reglages").select(COLS);
        return lire("whatsapp_reglages", Promise.resolve(r));
      })(),
      // R371-01 : le catalogue de la base dit si la migration 146 (droits WhatsApp) est passée ; illisible, nul (l'écran accepte les deux règles).
      (async () => {
        try {
          const { data, error } = await sb.rpc("toutes_permissions");
          return error || !Array.isArray(data) ? null : data.includes("whatsapp.lire");
        } catch {
          return null;
        }
      })(),
      // Lot L10 (migration 233) : les entreprises servies par le numéro de l'organisation et leur nom court. Table absente : aucune.
      // R400-10 : une autre erreur (réseau, droit) rend null : l'écran garde la liste précédente au lieu de fermer la boîte.
      (async () => {
        try {
          const { data, error } = await sb.from("whatsapp_compte_entites").select("entite_id, libelle");
          if (error) return ["42P01", "PGRST205"].includes(error.code) ? [] : null;
          return Array.isArray(data) ? data : null;
        } catch {
          return null;
        }
      })(),
      // Le compte WhatsApp de l'organisation (état, numéro), sans le profil de messagerie (illisible pour tout connecté). Table absente : aucun.
      (async () => {
        try {
          const { data, error } = await sb.from("whatsapp_comptes").select("id, organisation_id, numero_e164, statut");
          return error || !Array.isArray(data) ? [] : data;
        } catch {
          return [];
        }
      })(),
    ]);
    return {
      whatsapp_conversations: conversations || [],
      whatsapp_propositions: propositions || [],
      whatsapp_reglages: reglages || [],
      whatsapp_compte_entites: compteEntites,
      whatsapp_comptes: comptesWa || [],
      whatsapp_disponible: conversations !== null && reglages !== null,
      whatsapp_droits_en_base: droitsEnBase,
      whatsapp_propositions_disponible: propositions !== null,
      whatsapp_tri_disponible: conversations !== null && triDisponible,
      whatsapp_suivi_disponible: conversations !== null && suiviDisponible,
      whatsapp_contacts_disponible: conversations !== null && contactsDisponible,
      whatsapp_nom_disponible: conversations !== null && nomDisponible,
      whatsapp_rangement_disponible: conversations !== null && rangementDisponible,
      whatsapp_attribution_disponible: conversations !== null && attributionDisponible,
      whatsapp_pret_disponible: conversations !== null && pretDisponible,
      whatsapp_etapes_disponible: conversations !== null && pretDisponible && etapesDisponible,
    };
  }

  // L'organisation de la personne connectée (migration 42) : nom, fuseau, langue. Avant la migration la table manque : liste vide, rien ne casse.
  // `libelle_admin` (migration 44) : relu sans cette colonne tant que la base ne l'a pas. Pays, indicatif, locale et devise (migration 157,
  // lus par contexte-org.mjs) : relus sans eux tant que la base ne les a pas, le contexte garde alors son repli historique.
  async function lireOrganisations() {
    let { data, error } = await sb.from("organisations").select(`${COLONNES_ORGANISATION}, libelle_admin, pays, indicatif, locale, devise`);
    if (error && /column [^ ]*(?:pays|indicatif|locale|devise)[^ ]* does not exist|Could not find the '(?:pays|indicatif|locale|devise)' column/i.test(error.message || "")) ({ data, error } = await sb.from("organisations").select(`${COLONNES_ORGANISATION}, libelle_admin`));
    if (error && colonneAbsente(error, "libelle_admin")) ({ data, error } = await sb.from("organisations").select(COLONNES_ORGANISATION));
    if (!error) return data || [];
    if (error.code === "42P01" || error.code === "PGRST205" || /relation "[^"]*organisations" does not exist|Could not find the table/i.test(error.message || "")) return [];
    throw new Error(error.message);
  }

  // Fiches clients partagées (migration 46) : le réglage de l'organisation, et le nom des clients d'une autre entreprise aux dossiers que la
  // personne voit sans lire leur fiche (l'assistante de Secret au client ZTP). Avant la migration : rien, l'outil marche comme avant.
  async function lirePartages() {
    const absente = (e) => e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || e.code === "42883" || /does not exist|Could not find the (table|function)/i.test(e.message || ""));
    const [p, l] = await Promise.all([sb.from("partages_clients").select("source_id, cible_id, organisation_id"), sb.rpc("clients_lies")]);
    if (p.error && !absente(p.error)) throw new Error(p.error.message);
    if (l.error && !absente(l.error)) throw new Error(l.error.message);
    return { partages_clients: p.error ? [] : p.data || [], lies: l.error ? [] : l.data || [] };
  }

  // Fiabilité du direct (20.11.2026) : sur CHANNEL_ERROR, TIMED_OUT ou CLOSED, le canal est retiré, le jeton de session rafraîchi et passé à
  // Realtime, puis le canal refait après 1, 2, 5, 10 puis 30 s (direct-reprise-calc.mjs). Un jeton expiré pendant que l'iPhone dormait est la
  // cause la plus fréquente : sans réabonnement, la page restait sourde jusqu'au prochain rechargement.
  async function rafraichirJeton() {
    try {
      const { data } = await sb.auth.getSession();
      const jeton = data && data.session && data.session.access_token;
      if (jeton && sb.realtime && typeof sb.realtime.setAuth === "function") await sb.realtime.setAuth(jeton);
    } catch (err) {
      console.warn(err);
    }
  }
  // Un jeton renouvelé par la bibliothèque (ou une nouvelle connexion) part aussi vers Realtime. Inscrit une seule fois.
  let jetonSuivi = false;
  function suivreJeton() {
    if (jetonSuivi || !sb.auth || typeof sb.auth.onAuthStateChange !== "function") return;
    jetonSuivi = true;
    sb.auth.onAuthStateChange((evenement, session) => {
      if ((evenement === "TOKEN_REFRESHED" || evenement === "SIGNED_IN") && session && session.access_token && sb.realtime && typeof sb.realtime.setAuth === "function") {
        Promise.resolve(sb.realtime.setAuth(session.access_token)).catch(() => {});
      }
    });
  }
  // Un canal qui se répare seul. `surEtat(etat)` : « connexion », « abonne » ou « coupe ». Renvoie { arreter, verifier, etat }.
  function canalFiable(nom, tables, rappel, surEtat = () => {}) {
    let ch = null;
    let arrete = false;
    let essai = 0;
    let minuteur = null;
    let etatCourant = "connexion";
    const poser = (e) => {
      if (e === etatCourant) return;
      etatCourant = e;
      surEtat(e);
    };
    const creer = () => {
      const moi = sb.channel(nom);
      ch = moi;
      // La charge utile suit le nom de la table (29.11.2026) : l'écran WhatsApp n'y lit que l'identifiant de la ligne et sa conversation, pour
      // ne relire que ce qui a changé ; le contenu est toujours relu avec la session. Les autres écoutes ne lisent que la table (signature inchangée).
      for (const t of tables) moi.on("postgres_changes", { event: "*", schema: "public", table: t }, (charge) => rappel(t, charge));
      moi.subscribe((statut, err) => {
        // Un canal retiré par nous (réabonnement, arrêt) envoie CLOSED : ce n'est plus le canal courant, on l'ignore.
        if (arrete || moi !== ch) return;
        if (statut === "SUBSCRIBED") {
          essai = 0;
          return poser("abonne");
        }
        if (estCoupure(statut)) {
          console.warn(`${nom === "gestion-whatsapp" ? "WhatsApp" : "Gestion"} en direct indisponible (${statut}), nouvel essai dans ${delaiReabonnement(essai) / 1000} s`, err || "");
          poser("coupe");
          planifier();
        }
      });
    };
    const retirer = async () => {
      const vieux = ch;
      ch = null;
      if (vieux) await Promise.resolve(sb.removeChannel(vieux)).catch(() => {});
    };
    const relancer = async () => {
      clearTimeout(minuteur);
      minuteur = null;
      await retirer();
      if (arrete) return;
      await rafraichirJeton();
      if (arrete || ch) return;
      creer();
    };
    function planifier() {
      if (minuteur || arrete) return;
      minuteur = setTimeout(relancer, delaiReabonnement(essai++));
    }
    suivreJeton();
    creer();
    return {
      arreter() {
        arrete = true;
        clearTimeout(minuteur);
        const vieux = ch;
        ch = null;
        if (vieux) sb.removeChannel(vieux);
      },
      // Retour sur l'onglet, réseau revenu, page restaurée : un canal qui n'est pas « joined » est refait tout de suite (jeton rafraîchi).
      async verifier({ forcer = false } = {}) {
        if (arrete) return;
        if (ch && !forcer && !doitReabonner(ch.state)) return void (await rafraichirJeton());
        // Reconnexion forcée : l'état repart de zéro sans rien annoncer, pour que le retour à « abonné » soit signalé (et la boîte relue).
        if (forcer) etatCourant = "reconnexion";
        if (minuteur) clearTimeout(minuteur), (minuteur = null);
        essai = 0;
        await relancer();
      },
      etat: () => etatCourant,
    };
  }

  // En direct (Supabase Realtime, migration 47) : `rappel(table)` à chaque ligne ajoutée, changée ou retirée dans ces tables. La base ne
  // prévient que les personnes qui peuvent lire la ligne (règles RLS) ; l'outil s'en sert seulement pour relire, jamais pour écrire le contenu reçu.
  // Sans la migration, aucun événement n'arrive et la relecture de chaque minute reste. Renvoie de quoi se désabonner.
  let canal = null;
  function ecouter(tables, rappel) {
    if (canal) canal.arreter();
    const moi = canalFiable("gestion-direct", tables, rappel);
    canal = moi;
    return () => {
      moi.arreter();
      if (canal === moi) canal = null;
    };
  }
  // Boîte WhatsApp en direct : un canal à part, pour ne pas toucher à celui des demandes du site. Même règle, seul le nom de la table remonte.
  // `surEtat` : l'état du canal (« connexion », « abonne », « coupe »), pour le repli et la pastille « Direct coupé ».
  let canalWhatsApp = null;
  // L'Assistant en équipe (migration 133) : son propre canal, ouvert tant que l'écran Assistant est affiché.
  let canalAgent = null;
  function ecouterWhatsApp(tables, rappel, { surEtat = () => {} } = {}) {
    if (canalWhatsApp) canalWhatsApp.arreter();
    const moi = canalFiable("gestion-whatsapp", tables, rappel, surEtat);
    canalWhatsApp = moi;
    rappelWhatsApp = rappel;
    if (conversationsCompletees) (conversationsCompletees = false), setTimeout(() => rappelWhatsApp === rappel && rappel("whatsapp_conversations", {}), 0);
    return () => {
      moi.arreter();
      if (canalWhatsApp === moi) (canalWhatsApp = null), (rappelWhatsApp = null);
    };
  }

  return {
    mode: "supabase",
    // Les gestes de la fiche dossier (migrations 265 à 267) : le code se charge à l'ouverture d'une fiche, pas au démarrage.
    ...Object.fromEntries(["paiementRetirer", "paiementRetablir", "resteGarder", "resteRouvrir", "servicesAnnuler", "annulationDefaire", "annulationPrevenue", "servicesRetablir", "annexesDossier"].map((nom) => [nom, async (...a) => (await import("./store-supabase-fiche.mjs")).methodesFicheBase({ sb, verifie })[nom](...a)])),
    // Corriger ses erreurs (migrations 340 à 343) : le catalogue est relu ensuite. L'appel garde le code SQL (fonction absente : PGRST202).
    async rpc(nom, args) {
      catalogueAChange = true;
      return verifieAvecCode(await sb.rpc(nom, args));
    },
    ecouter,
    ecouterWhatsApp,
    // L'Assistant en équipe (migration 133) : les conversations et les cartes de l'équipe en direct, sur un canal à part. Seul le nom de la
    // table remonte ; l'écran relit avec sa session (RLS). Sans la migration, le canal ne reçoit rien : l'écran relit à chaque échange.
    ecouterAgent(rappel) {
      if (canalAgent) canalAgent.arreter();
      const moi = canalFiable("gestion-agent", ["agent_conversations", "agent_cartes", "agent_brouillons", "agent_reponses_non_vues"], rappel);
      canalAgent = moi;
      return () => {
        moi.arreter();
        if (canalAgent === moi) canalAgent = null;
      };
    },
    // L'état des deux canaux, pour le repli et la pastille « Direct coupé » de l'écran WhatsApp.
    etatDirect: () => ({ direct: canal ? canal.etat() : "ferme", whatsapp: canalWhatsApp ? canalWhatsApp.etat() : "ferme" }),
    // Retour sur l'onglet, réseau revenu, page restaurée : jeton rafraîchi, canaux refaits s'ils ne sont pas « joined ».
    // forcer : après une longue absence, les canaux sont refaits même s'ils se disent « joined » (socket mort au réveil).
    async reveillerDirect({ forcer = false } = {}) {
      await Promise.all([canal ? canal.verifier({ forcer }) : null, canalWhatsApp ? canalWhatsApp.verifier({ forcer }) : null, canalAgent ? canalAgent.verifier({ forcer }) : null]);
    },
    // Relecture ciblée de la boîte WhatsApp (conversations, propositions, réglage), sans les dossiers ni les clients. Les messages de la
    // conversation ouverte sont relus par l'écran à son redessin (whatsappMessages).
    chargerWhatsApp: () => (optionLue("whatsapp") ? lireWhatsApp() : Promise.resolve(sansWhatsApp())),
    // Les messages d'une conversation, les 500 plus récents, dans l'ordre d'envoi.
    // statut_envoi, erreur_envoi (migration 64) : relus sans eux tant que la migration n'est pas appliquée.
    // `inclure` (PR B, « aller au message ») : un message plus ancien que les 500 derniers est chargé quand même, avec une fenêtre autour de
    // lui (FENETRE_MESSAGE avant et après), ajoutée aux 500 derniers. Aussi ancien soit-il, il est trouvé.
    async whatsappMessages(conversationId, { inclure = "", limite = 500, avant: avantLe = "" } = {}) {
      // `limite` (repli de l'écran WhatsApp, 29.11.2026) : moins de messages, les plus récents ; 500 au plus.
      // `avant` (pagination vers le passé) : seulement les messages avant ce curseur { le, id } (R371-03 : même date, identifiant plus petit),
      // les plus récents d'abord, triés par date puis identifiant comme fusionnerMessages. Une date seule reste acceptée.
      const max = Math.min(500, Math.max(1, Number(limite) || 500));
      const base = "id, conversation_id, sens, origine, type, texte, medias, envoye_le, modifie_le, supprime_le";
      // repere (migration 100) : relu sans lui tant que la migration n'est pas appliquée.
      // automatique (migration 132) : relu sans lui tant que la migration n'est pas appliquée.
      // envoi_id (migration 135) : relu sans lui tant que la migration n'est pas appliquée.
      let colonnes = `${base}, statut_envoi, erreur_envoi, statut_le, repere, automatique, envoi_id`;
      const requete = (cols) => {
        const q = sb.from("whatsapp_messages").select(cols).eq("conversation_id", conversationId);
        return avantLe ? q.or(filtreAvant(avantLe)) : q;
      };
      const recents = (q) => q.order("envoye_le", { ascending: false }).order("id", { ascending: false }).limit(max);
      let r = await recents(requete(colonnes));
      if (colonneAbsente(r.error, "envoi_id")) r = await recents(requete((colonnes = `${base}, statut_envoi, erreur_envoi, statut_le, repere, automatique`)));
      if (colonneAbsente(r.error, "automatique")) r = await recents(requete((colonnes = `${base}, statut_envoi, erreur_envoi, statut_le, repere`)));
      if (colonneAbsente(r.error, "repere")) r = await recents(requete((colonnes = `${base}, statut_envoi, erreur_envoi, statut_le`)));
      if (colonneAbsente(r.error, "statut_envoi")) r = await recents(requete((colonnes = base)));
      const lus = verifie(r).reverse();
      if (!inclure || lus.length < 500 || lus.some((m) => m.id === inclure)) return lus;
      const cible = await sb.from("whatsapp_messages").select("envoye_le").eq("id", inclure).eq("conversation_id", conversationId).maybeSingle();
      if (cible.error || !cible.data) return lus;
      const t = cible.data.envoye_le;
      const [avant, apres] = await Promise.all([
        requete(colonnes).lte("envoye_le", t).order("envoye_le", { ascending: false }).limit(FENETRE_MESSAGE + 1),
        requete(colonnes).gt("envoye_le", t).order("envoye_le", { ascending: true }).limit(FENETRE_MESSAGE),
      ]);
      return fusionnerFenetre(lus, [...verifie(avant).reverse(), ...verifie(apres)]);
    },
    // Quelques messages d'une conversation, par identifiant (100 au plus) : ceux que Realtime vient d'annoncer (nouveau message, statut « remis »
    // ou « lu »), au lieu des 500 derniers. Mêmes colonnes que whatsappMessages. null si une colonne manque (migration pas appliquée) : l'écran
    // relit alors le fil entier, qui sait s'en passer.
    async whatsappMessagesIds(conversationId, ids) {
      const liste = [...new Set(ids || [])].filter(Boolean).slice(0, 100);
      if (!liste.length) return [];
      const cols = "id, conversation_id, sens, origine, type, texte, medias, envoye_le, modifie_le, supprime_le, statut_envoi, erreur_envoi, statut_le, repere, automatique";
      let r = await sb.from("whatsapp_messages").select(`${cols}, envoi_id`).eq("conversation_id", conversationId).in("id", liste);
      if (colonneAbsente(r.error, "envoi_id")) r = await sb.from("whatsapp_messages").select(cols).eq("conversation_id", conversationId).in("id", liste);
      if (["statut_envoi", "erreur_envoi", "statut_le", "repere", "automatique"].some((c) => colonneAbsente(r.error, c))) return null;
      return verifie(r);
    },
    // Le dernier message du client d'une conversation (sa date seulement), pour la fenêtre de 24 h du point du soir : une ligne lue au lieu de
    // 500. null s'il n'a jamais écrit ; une erreur de lecture est levée (elle n'est jamais prise pour une fenêtre fermée).
    async whatsappDernierEntrant(conversationId) {
      const r = await sb.from("whatsapp_messages").select("envoye_le").eq("conversation_id", conversationId).eq("sens", "entrant").order("envoye_le", { ascending: false }).limit(1);
      const lus = verifie(r);
      return (lus[0] && lus[0].envoye_le) || null;
    },
    // Recherche plein texte dans les messages (whatsapp_rechercher, migration 67, PR B) pour la recherche de Gestion. La base applique les droits
    // (whatsapp_lit) et écarte les contacts personnels. Sans la migration, ou en cas d'erreur, rien : la recherche marche sans WhatsApp.
    async whatsappRechercher(q, { lim = 20 } = {}) {
      const { data, error } = await sb.rpc("whatsapp_rechercher", { q: String(q || "").slice(0, 100), lim });
      if (error) {
        if (!["PGRST202", "42883"].includes(error.code)) console.warn("whatsapp_rechercher", error.message);
        return [];
      }
      return data || [];
    },
    // Lien court (5 minutes) vers une photo ou un document copié dans le stockage privé « whatsapp ». null si le fichier n'est plus là.
    async whatsappLienMedia(media, { telecharger = false } = {}) {
      if (!media || !media.chemin) return null;
      const { data, error } = await sb.storage.from("whatsapp").createSignedUrl(media.chemin, 300, telecharger ? { download: media.nom || true } : undefined);
      return error || !data ? null : data.signedUrl;
    },
    // Notes internes d'une conversation (migration 139, lot C) : jamais des messages. null sans la migration (l'écran cache les notes).
    async whatsappNotes(conversationId) {
      const { data, error } = await sb.from("whatsapp_notes").select("id, conversation_id, auteur, auteur_nom, texte, cree_le").eq("conversation_id", conversationId).order("cree_le", { ascending: true }).limit(200);
      if (error) {
        if (["42P01", "PGRST205"].includes(error.code)) return null;
        throw new Error(error.message);
      }
      return data || [];
    },
    // L'auteur, la date et le nom sont posés par la base (déclencheur) ; la RLS vérifie le droit de ranger la conversation.
    async whatsappAjouterNote({ conversation_id, organisation_id, texte }) {
      const { data, error } = await sb.from("whatsapp_notes").insert({ conversation_id, organisation_id, texte }).select("id, conversation_id, auteur, auteur_nom, texte, cree_le").single();
      if (error) throw new Error(error.code === "42501" ? "droit_manquant" : error.message);
      return data;
    },
    async whatsappEffacerNote(id) {
      const { data, error } = await sb.from("whatsapp_notes").delete().eq("id", id).select("id");
      if (error) throw new Error(error.message);
      if (!data || !data.length) throw new Error("droit_manquant");
      return true;
    },
    ecouterNotesWhatsApp(rappel) {
      const moi = canalFiable("gestion-wa-notes", ["whatsapp_notes"], (t, charge) => rappel(charge));
      return () => moi.arreter();
    },
    // Attribution (migration 148, lot D) : les personnes qui lisent WhatsApp dans l'organisation, et attribuer (droit de répondre, vérifié par
    // la base, journalisé). null sans la migration.
    async whatsappEquipe() {
      const { data, error } = await sb.rpc("whatsapp_equipe");
      if (error) {
        if (["PGRST202", "42883"].includes(error.code)) return null;
        throw new Error(error.message);
      }
      return data || [];
    },
    async whatsappAttribuer(conversationId, userId) {
      const { data, error } = await sb.rpc("whatsapp_attribuer", { p_conversation: conversationId, p_a: userId || null });
      if (error) throw new Error(/droit_manquant/.test(error.message || "") ? "droit_manquant" : /personne_sans_acces/.test(error.message || "") ? "personne_sans_acces" : error.message);
      return data;
    },
    // Épingler, archiver, marquer non lue (migration 138, lot C) : la base vérifie le droit de ranger la conversation. Rend la ligne à jour.
    async whatsappMarquer(conversationId, quoi, oui = true) {
      const { data, error } = await sb.rpc("whatsapp_marquer", { p_conversation: conversationId, p_quoi: quoi, p_oui: !!oui });
      if (error) throw new Error(/droit_manquant/.test(error.message || "") ? "droit_manquant" : error.message);
      return data;
    },
    // Brouillons partagés entre appareils (migration 136) : la RLS ne rend que ceux de la personne, sur les conversations qu'elle lit.
    // null sans la migration (l'écran garde alors ses brouillons dans l'onglet) ; une autre erreur est levée (rien n'est effacé sur un doute).
    async whatsappBrouillons() {
      const { data, error } = await sb.from("whatsapp_brouillons").select("id, conversation_id, proposition_id, texte, envoi_id, maj_le").limit(500);
      if (error) {
        if (["42P01", "PGRST205"].includes(error.code)) return null;
        throw error;
      }
      return data || [];
    },
    // frappe_le (R371-10) : l'heure de la frappe sur cet appareil ; la base refuse une version tapée avant la sienne (« plus_recent »). Part
    // son âge, pas l'heure : la base la recalcule sur son horloge, une horloge d'appareil décalée ne bloque rien (revue de code du 29.11).
    async whatsappGarderBrouillon({ conversation_id, proposition_id = null, texte = "", envoi_id = null, frappe_le = null }) {
      const { data, error } = await sb.rpc("whatsapp_garder_brouillon", { p_conversation: conversation_id, p_proposition: proposition_id, p_texte: texte, p_envoi: envoi_id, p_frappe_il_y_a_ms: ageFrappe(frappe_le) });
      if (error) throw error;
      return data || {};
    },
    // Les brouillons de la personne en direct, sur un canal à part : la boîte n'en dépend pas (base sans la migration 136 : rien n'arrive).
    ecouterBrouillonsWhatsApp(rappel) {
      const moi = canalFiable("gestion-wa-brouillons", ["whatsapp_brouillons"], (t, charge) => rappel(charge));
      return () => moi.arreter();
    },
    // Envoi depuis Gestion (fonction « whatsapp-envoi », avec le jeton de la personne). Rend { ok, message_id } ou { erreur }.
    async whatsappEnvoyer(corps) {
      const { data: s } = await sb.auth.getSession();
      const jeton = s && s.session && s.session.access_token;
      if (!jeton) return { erreur: "non_connecte" };
      let rep;
      try {
        // 40 secondes au plus (Telnyx en a 15 côté fonction) : une fonction muette ne laisse pas le bouton éteint sans fin (audit M19).
        // Délai dépassé ou coupure : résultat inconnu, l'écran demande de vérifier dans WhatsApp (le message est déjà rangé « envoi »).
        rep = await fetch(`${config.SUPABASE_URL}/functions/v1/whatsapp-envoi`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify(corps), signal: AbortSignal.timeout(40_000) });
      } catch {
        return { erreur: "hors_ligne" };
      }
      const lu = await rep.json().catch(() => null);
      if (rep.ok && lu && lu.ok) return lu;
      // Sans code lisible (passerelle, coupure), le résultat est inconnu : l'écran demande de vérifier dans WhatsApp.
      // « a_retirer » (contenu_interne) : les montants et les noms que la fonction a trouvés dans le texte. « a_confirmer »
      // (montant_a_confirmer) : les montants égaux au net d'un autre service, que la personne confirme avant de renvoyer.
      // « deja_recu » (migration 135) : ce message est déjà rangé avec cet identifiant d'envoi ; son id permet à l'écran de le retrouver.
      return { erreur: (lu && lu.erreur) || "inconnu", ...(lu && typeof lu.message_id === "string" ? { message_id: lu.message_id } : {}), a_retirer: lu && Array.isArray(lu.a_retirer) ? lu.a_retirer.map(String) : [], a_confirmer: montantsLus(lu), masque: !!(lu && lu.masque), portee: lu && lu.portee === "autre_service" ? "autre_service" : "catalogue" };
    },
    // Photo ou document joint depuis le champ de saisie (WA-01, médias, migration 137) : « whatsapp-envoi » en multipart à « ?piece=1 ».
    // Le fichier part avec la demande ; la fonction relit son type, contrôle la légende comme un texte et le dépose elle-même. 90 s au plus
    // (la fonction arrête de lire à 60 s : rien n'est rangé). Rend { ok, message_id } ou { erreur, a_retirer, a_confirmer }.
    async whatsappEnvoyerPiece({ conversation_id, envoi_id, legende = "", montants_confirmes = [], fichier }) {
      const { data: s } = await sb.auth.getSession();
      const jeton = s && s.session && s.session.access_token;
      if (!jeton) return { erreur: "non_connecte" };
      const corps = new FormData();
      corps.append("conversation_id", conversation_id);
      corps.append("envoi_id", envoi_id);
      corps.append("legende", legende);
      if (montants_confirmes.length) corps.append("montants_confirmes", montants_confirmes.join(","));
      corps.append("fichier", fichier, fichier.name || "piece");
      let rep;
      try {
        rep = await fetch(`${config.SUPABASE_URL}/functions/v1/whatsapp-envoi?piece=1`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY }, body: corps, signal: AbortSignal.timeout(90_000) });
      } catch {
        return { erreur: "hors_ligne" };
      }
      const lu = await rep.json().catch(() => null);
      if (rep.ok && lu && lu.ok) return lu;
      return { erreur: (lu && lu.erreur) || "inconnu", ...(lu && typeof lu.message_id === "string" ? { message_id: lu.message_id } : {}), a_retirer: lu && Array.isArray(lu.a_retirer) ? lu.a_retirer.map(String) : [], a_confirmer: montantsLus(lu), masque: !!(lu && lu.masque), portee: lu && lu.portee === "autre_service" ? "autre_service" : "catalogue" };
    },
    // Voucher en image dans la conversation du client (fonction « whatsapp-envoi » en multipart, migration 73). L'image part avec la demande :
    // la fonction la dépose elle-même dans le bucket privé après tous les contrôles (aucune écriture de stockage depuis le navigateur).
    // Rend { ok, message_id } ou { erreur, a_retirer }. Délai dépassé ou coupure : résultat inconnu, l'écran dit de vérifier dans WhatsApp.
    async whatsappEnvoyerVoucher({ conversation_id, reservation_id, essai_id, legende = "", numero_confirme = "", montants_confirmes = [], fichier }) {
      const { data: s } = await sb.auth.getSession();
      const jeton = s && s.session && s.session.access_token;
      if (!jeton) return { erreur: "non_connecte" };
      const corps = new FormData();
      corps.append("conversation_id", conversation_id);
      corps.append("reservation_id", reservation_id);
      corps.append("essai_id", essai_id);
      corps.append("legende", legende);
      if (numero_confirme) corps.append("numero_confirme", numero_confirme);
      if (montants_confirmes.length) corps.append("montants_confirmes", montants_confirmes.join(","));
      corps.append("fichier", fichier, fichier.name || "voucher.png");
      let rep;
      try {
        rep = await fetch(`${config.SUPABASE_URL}/functions/v1/whatsapp-envoi`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY }, body: corps, signal: AbortSignal.timeout(60_000) });
      } catch {
        return { erreur: "hors_ligne" };
      }
      const lu = await rep.json().catch(() => null);
      if (rep.ok && lu && lu.ok) return lu;
      return { erreur: (lu && lu.erreur) || "inconnu", a_verifier: !!(lu && lu.a_verifier), a_retirer: lu && Array.isArray(lu.a_retirer) ? lu.a_retirer.map(String) : [], a_confirmer: montantsLus(lu), masque: !!(lu && lu.masque), portee: lu && lu.portee === "autre_service" ? "autre_service" : "catalogue" };
    },
    // « Préparer une réponse » (fonction whatsapp-preparer, migration 60) : 202 { ok } puis la proposition « en_cours » arrive par Realtime.
    async whatsappPreparer(conversationId) {
      const { data: s } = await sb.auth.getSession();
      const jeton = s && s.session && s.session.access_token;
      if (!jeton) return { erreur: "non_connecte" };
      let rep;
      try {
        rep = await fetch(`${config.SUPABASE_URL}/functions/v1/whatsapp-preparer`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ conversation_id: conversationId }) });
      } catch {
        return { erreur: "hors_ligne" };
      }
      const lu = await rep.json().catch(() => null);
      if (rep.ok && lu && lu.ok) return lu;
      return { erreur: (lu && lu.erreur) || "inconnu" };
    },
    // Fiches en double entre Secret et Taxi (migration 63). null tant que la fonction manque.
    async doublonsClients() {
      const { data, error } = await sb.rpc("doublons_clients_partages");
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || "")) return null;
        throw new Error(error.message);
      }
      return data || [];
    },
    // Une conversation WhatsApp relue en base (liaison après validation d'un dossier dans l'Assistant). null : introuvable ou illisible.
    // type_contact (migration 68) : la conversation d'un apporteur ne se relie pas au client ; sans la colonne, la lecture d'avant.
    async whatsappConversation(id) {
      const lire = (cols) => sb.from("whatsapp_conversations").select(cols).eq("id", id).maybeSingle();
      // telephone et nom (26.11.2026) : le numéro complet de la conversation reprend un téléphone vide ou coupé sur la carte.
      // reponses (« jamais » : contact personnel) et type_contact : le filtre des contacts personnels et l'exclusion des apporteurs s'appliquent.
      let { data, error } = await lire("id, entite_id, client_id, dossier_id, telephone, nom, partenaire_id, type_contact, reponses");
      if (error && colonneAbsente(error, "reponses")) ({ data, error } = await lire("id, entite_id, client_id, dossier_id, telephone, nom, partenaire_id, type_contact"));
      if (error && ["type_contact", "partenaire_id"].some((c) => colonneAbsente(error, c))) ({ data, error } = await lire("id, entite_id, client_id, dossier_id, telephone, nom"));
      if (error) throw new Error(error.message);
      return data || null;
    },
    // Une ligne d'import de brochure (tarif ou trajet, ligne enfant séparée, nets) en une seule transaction (migration 124). Les droits sont
    // contrôlés par la base : rend { ligne, enfant, nets } tels qu'enregistrés, ou une erreur et rien n'est écrit.
    async brochureEcrire(op) {
      const { data, error } = await sb.rpc("brochure_ecrire_ligne", { p_op: op });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /Could not find the function/i.test(error.message || "")) throw new Error("migration_124_manquante");
        throw new Error(error.message);
      }
      return data;
    },
    // Prix du site (migration 330) : l'état et chaque écriture passent par une fonction de la base, qui contrôle le droit et l'état lu.
    async prixSite(action, args = {}) {
      return verifieAvecCode(await sb.rpc(`prix_site_${action}`, args));
    },
    // Demandes du site et WhatsApp reliés (migration 72). La base vérifie tout et rend { relie, motif, demande | conversation } ;
    // null tant que la fonction manque (l'outil ne relie rien et le dit discrètement).
    async demandeSiteRelier(demandeId, dossierId) {
      const { data, error } = await sb.rpc("demande_site_relier", { p_demande: demandeId, p_dossier: dossierId });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || "")) return null;
        throw new Error(error.message);
      }
      return data || null;
    },
    // Défaire un lien posé d'office, dans les 24 heures : { delie, motif, demande }.
    async demandeSiteDelier(demandeId) {
      const { data, error } = await sb.rpc("demande_site_delier", { p_demande: demandeId });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || "")) return null;
        throw new Error(error.message);
      }
      return data || null;
    },
    // D18 (b), migration 280 : remettre en attente une demande traitée. { ok, motif, demande } ; null si la base n'a pas encore la fonction.
    async demandeSiteRouvrir(demandeId) {
      const { data, error } = await sb.rpc("demande_site_rouvrir", { p_demande: demandeId });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || "")) return null;
        throw new Error(error.message);
      }
      return data || null;
    },
    async whatsappRelierApresDemande(demandeId) {
      const { data, error } = await sb.rpc("whatsapp_relier_apres_demande", { p_demande: demandeId });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || "")) return null;
        throw new Error(error.message);
      }
      return data || null;
    },
    // Une demande du site relue en base juste avant de créer son dossier : l'Assistant ou une autre personne a pu la traiter entre-temps.
    async demandeSite(id) {
      const { data, error } = await sb.from("demandes_site").select("id, statut, dossier_id, updated_at").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return data || null;
    },
    // La demande que la page du carnet a enregistrée pour une référence (« AON-AB12 ») dans l'entreprise du dossier en cours, la plus récente : lue avec les droits de la personne connectée
    // (les règles de la table), null sinon ou sans entreprise. Une demande d'une autre entreprise n'est jamais rendue.
    async demandeSiteParRef(ref, entiteId) {
      if (!ref || !entiteId) return null;
      const { data, error } = await sb.from("demandes_site").select("*").eq("ref", ref).eq("entite_id", entiteId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(error.message);
      return data || null;
    },
    // Un envoi au résultat inconnu, vérifié par Nani dans WhatsApp (migration 64) : parti (le message reste, la réponse est soldée) ou pas
    // parti (le message sort du fil, la réponse redevient à faire).
    async whatsappConfirmerEnvoi(conversationId, parti) {
      const { data, error } = await sb.rpc("whatsapp_confirmer_envoi", { p_conversation: conversationId, p_parti: !!parti });
      if (error) throw new Error(/droit_manquant|42501/.test(`${error.code} ${error.message}`) ? tr("Votre rôle ne permet pas d'écrire dans cette conversation.") : error.message);
      return data || { messages: 0, propositions: 0 };
    },
    // Réglages > WhatsApp : événements en erreur, abandonnés, en retard (migration 64). null tant que la fonction manque ou sans le droit.
    async whatsappEtatReception() {
      const { data, error } = await sb.rpc("whatsapp_etat_reception");
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || "")) return null;
        throw new Error(error.message);
      }
      return data || null;
    },
    // Remet en file les événements abandonnés après 5 essais. Rend le nombre remis.
    async whatsappRelancerEvenements() {
      const { data, error } = await sb.rpc("whatsapp_relancer_evenements");
      if (error) throw new Error(error.message);
      return Number(data) || 0;
    },
    // Le statut d'une proposition, relu après un refus d'écriture (déjà traitée ailleurs, ou une autre erreur).
    async whatsappProposition(id) {
      const { data, error } = await sb.from("whatsapp_propositions").select("id, statut").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return data || null;
    },
    // L'interrupteur « Recevoir les messages WhatsApp » (Réglages), seule colonne des réglages WhatsApp ouverte à l'outil.
    // Message de nuit (migration 132) : whatsapp_regler_nuit contrôle les droits (administrateur de Secret ou de Taxi) et les valeurs.
    // luLe : nuit_modifie_le tel qu'il a été lu ; changé ailleurs entre-temps, refusé (modifie_ailleurs).
    async whatsappMessageNuit(organisationId, { active, texte, debut, fin, luLe = null }) {
      const { data, error } = await sb.rpc("whatsapp_regler_nuit", { p_org: organisationId, p_active: !!active, p_texte: texte, p_debut: debut, p_fin: fin, p_lu_le: luLe });
      if (error) {
        const m = String(error.message || "");
        if (/droit_manquant/.test(m) || error.code === "42501") throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
        if (/texte_vide/.test(m)) throw new Error(tr("Le message ne peut pas être vide."));
        if (/texte_trop_long/.test(m)) throw new Error(tr("Le message est trop long pour WhatsApp (4 096 octets au plus)."));
        if (/heures_invalides/.test(m)) throw new Error(tr("L'heure de début et l'heure de fin doivent être différentes."));
        if (/plage_de_jour/.test(m)) throw new Error(tr("La plage doit être la nuit : le début et la fin entre 18:00 et 08:00."));
        if (/plage_trop_longue/.test(m)) throw new Error(tr("La plage dure plus de 12 heures : le message partirait aussi le jour. Vérifiez l'heure de début et l'heure de fin."));
        if (/nom_partenaire/.test(m)) throw new Error(tr("Le texte cite un partenaire : retirez son nom, ce message part chez tous les clients."));
        if (/montant_net/.test(m)) throw new Error(tr("Le texte contient un montant égal à un net du catalogue : retirez-le."));
        if (/modifie_ailleurs/.test(m)) throw new Error(tr("Le message de nuit a été changé entre-temps sur un autre appareil. Rechargez la page pour voir la dernière version."));
        throw new Error(m);
      }
      return data || null;
    },
    async whatsappReception(organisationId, actif) {
      const lignes = verifie(await sb.from("whatsapp_reglages").update({ reception_active: !!actif }).eq("organisation_id", organisationId).select());
      if (!lignes.length) throw new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
      return lignes[0];
    },
    async session() {
      const { data, error } = await sb.auth.getSession();
      if (!data.session) {
        // Réseau coupé et jeton expiré : on ne sait pas si la session est valide. La copie de la feuille du jour reste, et l'ouverture échoue pour que l'application l'affiche.
        if (error && /fetch|network|retryable/i.test(`${error.name} ${error.message}`)) throw new Error(error.message);
        // Plus de session (jeton refusé, déconnexion depuis un autre appareil, mot de passe changé) : la copie ne doit plus être lisible par personne.
        effacerCopieHorsLigne();
        oublierLaPersonne();
      }
      return data.session ? { id: data.session.user.id, email: data.session.user.email } : null;
    },
    async connecter(email, mdp) {
      enDeconnexion = false;
      const { error } = await sb.auth.signInWithPassword({ email, password: mdp });
      if (error) throw new Error(error.message === "Invalid login credentials" ? tr("E-mail ou mot de passe incorrect.") : error.message);
    },
    // Rappels sur téléphone : l'appareil est lié à la personne connectée (voir migration 17).
    async abonnerRappels({ endpoint, p256dh, auth }) {
      verifie(await sb.rpc("abonner_rappels", { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth }));
    },
    async retirerRappels(endpoint) {
      verifie(await sb.from("abonnements_push").delete().eq("endpoint", endpoint).select());
    },
    async rappelsEnregistres(endpoint) {
      const { data } = await sb.from("abonnements_push").select("id").eq("endpoint", endpoint).limit(1);
      return !!(data && data.length);
    },
    // Dernières exécutions des rappels (migration 23). Renvoie null si la table n'existe pas encore ou n'est pas lisible par cette personne.
    async suiviRappels() {
      const { data, error } = await sb.from("rappels_suivi").select("id, cree_le, type, cible, abonnements, envoyes, retires, echecs, erreur, duree_ms").order("cree_le", { ascending: false }).limit(20);
      return error ? null : data;
    },
    // Hôtels situés (migration 48) : lus à la demande par l'écran « Prix et horaires ». null tant que la table manque (avant la migration) :
    // l'écran le dit et fonctionne sans mémoire des hôtels.
    async hotelsLieux(entiteId) {
      const { data, error } = await sb.from("hotels_lieux").select("id, entite_id, cle, nom, lieu, zone, localite, source_url, source_titre, certitude, verifie, maj_le").eq("entite_id", entiteId).limit(5000);
      return error ? null : data || [];
    },
    // Un hôtel situé par la recherche ou corrigé par la personne : une ligne par hôtel et par entreprise, remplacée à chaque correction.
    async enregistrerHotelLieu(entiteId, ligne) {
      const { data, error } = await sb.from("hotels_lieux").upsert({ ...ligne, entite_id: entiteId }, { onConflict: "entite_id,cle" }).select("id, entite_id, cle, nom, lieu, zone, localite, source_url, source_titre, certitude, verifie, maj_le").single();
      if (error) throw new Error(error.message);
      return data;
    },
    // ---- Agent de l'onglet « Assistant » (migration 52, fonction « agent ») ---------------------------------------------------------------
    // Les conversations se lisent et se rangent ici, avec la session de la personne (RLS : les siennes, et celles de l'équipe pour
    // l'administration de l'entreprise, migration 133). null avant la migration 52.
    async agentConversations(entiteId) {
      // whatsapp_conversation_id (migration 61), user_id et le verrou de réponse (migration 133) : relues sans elles tant que la migration
      // n'est pas appliquée. 600 lignes : l'équipe entière tient dans la liste.
      const requete = (colonnes) => sb.from("agent_conversations").select(colonnes).eq("entite_id", entiteId).order("maj_le", { ascending: false }).limit(600);
      const base = "id, entite_id, titre, apercu, dossier_id, statut, cree_le, maj_le, user_id";
      // reponse_etape (migration 140, session Assistant) : l'outil en cours côté serveur ; relue sans elle tant que la migration manque.
      let { data, error } = await requete(`${base}, whatsapp_conversation_id, reponse_par, reponse_le, reponse_etape`);
      if (error && colonneAbsente(error, "reponse_etape")) ({ data, error } = await requete(`${base}, whatsapp_conversation_id, reponse_par, reponse_le`));
      if (error && colonneAbsente(error, "reponse_par")) ({ data, error } = await requete(`${base}, whatsapp_conversation_id`));
      if (error && colonneAbsente(error, "whatsapp_conversation_id")) ({ data, error } = await requete(base));
      if (error) return null;
      // Réponse en cours à l'heure du serveur (migration 133, agent_reponses_en_cours) : l'horloge du poste n'entre pas en compte.
      const enCours = await this.agentReponsesEnCours(entiteId);
      return (data || []).map((c) => (enCours ? { ...c, reponse_en_cours: enCours.has(c.id), reponse_par: enCours.get(c.id) || null } : c));
    },
    // Map conversation → qui attend la réponse, ou null sans la migration 133.
    async agentReponsesEnCours(entiteId) {
      const { data, error } = await sb.rpc("agent_reponses_en_cours", { p_entite: entiteId });
      if (error) return null;
      return new Map((data || []).map((x) => [x.conversation_id, x.reponse_par]));
    },
    async agentAttente(entiteId) {
      const { data, error } = await sb.from("agent_cartes").select("conversation_id, agent_conversations!inner(entite_id)").eq("statut", "proposee").eq("agent_conversations.entite_id", entiteId).limit(1000);
      return error ? [] : (data || []).map((c) => ({ conversation_id: c.conversation_id }));
    },
    // auteur_id et decide_par (migration 133) : qui a écrit, qui a validé. Relus sans eux tant que la migration n'est pas appliquée.
    // Le fil d'une conversation de l'Assistant (29.11.2026, défaut B4 de la session Assistant) : les 400 DERNIERS messages, dans l'ordre (avant :
    // les 400 premiers, la dernière réponse disparaissait au-delà). `avant` (id d'un message) : la page précédente, les 400 messages d'id
    // inférieur, sans les cartes. `plusAnciens` : il en reste avant le premier rendu.
    async agentFil(id, { avant = null } = {}) {
      const PAGE = 400;
      const messages = (cols) => {
        const q = sb.from("agent_messages").select(cols).eq("conversation_id", id);
        return (avant !== null && avant !== undefined ? q.lt("id", avant) : q).order("id", { ascending: false }).limit(PAGE + 1);
      };
      const cartes = (cols) => sb.from("agent_cartes").select(cols).eq("conversation_id", id).order("cree_le", { ascending: true });
      const COL_CARTE = "id, conversation_id, genre, titre, donnees, avertissements, statut, cree_le, decide_le";
      const avecCartes = avant === null || avant === undefined;
      let [m, c] = await Promise.all([messages("id, role, contenu, cree_le, auteur_id"), avecCartes ? cartes(`${COL_CARTE}, decide_par, resultat`) : { data: [], error: null }]);
      if (colonneAbsente(m.error, "auteur_id")) m = await messages("id, role, contenu, cree_le");
      // `resultat` (migration 263) : ce qu'il faut pour annuler une carte d'argent.
      if (avecCartes && colonneAbsente(c.error, "resultat")) c = await cartes(`${COL_CARTE}, decide_par`);
      if (avecCartes && colonneAbsente(c.error, "decide_par")) c = await cartes(COL_CARTE);
      if (m.error || c.error) throw new Error((m.error || c.error).message);
      const lus = m.data || [];
      return { messages: lus.slice(0, PAGE).reverse(), cartes: c.data || [], plusAnciens: lus.length > PAGE };
    },
    async agentMajConversation(id, patch) {
      const valeurs = Object.fromEntries(Object.entries(patch).filter(([k]) => ["titre", "statut", "dossier_id"].includes(k)));
      return verifie(await sb.from("agent_conversations").update(valeurs).eq("id", id).select("id, entite_id, titre, apercu, dossier_id, statut, cree_le, maj_le").single());
    },
    // Une pièce jointe d'une de mes conversations (migration 55), pour l'aperçu : null si elle n'est plus gardée.
    async agentFichier(id) {
      const { data, error } = await sb.from("agent_fichiers").select("id, nom, media_type, data").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return data || null;
    },
    async agentSupprimerConversation(id) {
      verifie(await sb.from("agent_conversations").delete().eq("id", id).select("id"));
    },
    // Migration 120 (INV-2026-046 et 047, 23.11.2026) : la carte se prend dans la base avant d'enregistrer quoi que ce soit. Une seconde
    // validation (double tap, deux onglets, deux appareils) trouve la carte prise ou déjà validée : false, rien n'est créé deux fois.
    // Sans la migration : true, l'écran garde son propre verrou.
    async agentPrendreCarte(id) {
      const { data, error } = await sb.rpc("prendre_agent_carte", { p_carte: id });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || "")) return true;
        throw new Error(error.message);
      }
      return data === true;
    },
    // Une validation arrêtée (motif, erreur) rend la carte : elle peut être validée de nouveau.
    async agentRendreCarte(id) {
      const { error } = await sb.rpc("rendre_agent_carte", { p_carte: id });
      if (error && !(error.code === "PGRST202" || error.code === "42883" || /does not exist|Could not find the function/i.test(error.message || ""))) console.error("rendre_agent_carte", error.message);
    },
    // Migration 133 (relecture de la PR 366) : la carte se prend en sachant qui la tient. Rend { ok } ou { ok: false, raison ('decidee',
    // 'prise', 'expiree', 'introuvable'), par, depuis, statut }. `forcer` reprend une prise expirée. Sans la migration : la prise d'avant.
    async agentPrendreCarteEquipe(id, { forcer = false } = {}) {
      const { data, error } = await sb.rpc("prendre_agent_carte_equipe", { p_carte: id, p_forcer: !!forcer });
      if (error) {
        if (fonctionAbsente(error)) return (await this.agentPrendreCarte(id)) ? { ok: true } : { ok: false, raison: "prise" };
        throw new Error(error.message);
      }
      return data || { ok: false };
    },
    // Juste avant d'écrire, et toutes les 45 s pendant qu'on travaille sur la carte : toujours proposée et prise par moi ? La prise se renouvelle.
    // Sans la migration : { ok: true } (la prise d'avant suffit).
    async agentControlerCarte(id) {
      const { data, error } = await sb.rpc("controler_agent_carte", { p_carte: id });
      if (error) return fonctionAbsente(error) ? { ok: true } : { ok: false, raison: "erreur" };
      return data || { ok: false };
    },
    // Les problèmes de l'Assistant (migration 290) : lus selon la base (l'éditeur tout, les autres leurs discussions). { absente: true } tant que la
    // migration manque, null si la lecture échoue.
    async incidentsAssistant() {
      const { data, error } = await sb.from("assistant_incidents").select("*").order("cree_le", { ascending: false }).limit(300);
      if (error) return error.code === "42P01" || error.code === "PGRST205" ? { absente: true } : null;
      return data || [];
    },
    async incidentAssistantNoter(id, { etat = null, cause = null, pr = null } = {}) {
      const { data, error } = await sb.rpc("incident_assistant_noter", { p_id: id, p_etat: etat, p_cause: cause, p_pr: pr });
      return error ? { erreur: error.code === "42501" ? "droit" : "base" } : data || { erreur: "base" };
    },
    async incidentAssistantSupprimer(id) {
      const { data, error } = await sb.rpc("incident_assistant_supprimer", { p_id: id });
      return error ? { erreur: error.code === "42501" ? "droit" : "base" } : data || { erreur: "base" };
    },
    // « Écarter » : seulement une carte encore proposée, que personne d'autre ne valide en ce moment. Sans la migration : la mise à jour d'avant.
    async agentEcarterCarte(id) {
      const { data, error } = await sb.rpc("ecarter_agent_carte", { p_carte: id });
      if (error) {
        if (fonctionAbsente(error)) return { ok: true, carte: await this.agentCarte(id, "ecartee") };
        throw new Error(error.message);
      }
      return data || { ok: false };
    },
    // Une carte d'argent (migration 263) : l'argent et la carte s'écrivent ensemble ou pas du tout. Sans `geste` : annuler ce que la carte a écrit.
    async agentArgent(id, geste = null, defaire = null) {
      return verifieAvecCode(await sb.rpc("agent_argent", { p_carte: id, p_geste: geste, p_defaire: defaire }));
    },
    // Une carte d'annulation (migration 270, au-dessus de services_annuler de la 267) : les services, la facture et le dossier s'écrivent ensemble ou pas du tout.
    // `geste` : { motif, services: [{ id, vu, lignes }], documents: [{ id, vu, contenu }] } ; les contenus partent SANS prix nets (comme tout document). Sans `geste` : défaire.
    async agentAnnulation(id, geste = null) {
      const sans = geste && Array.isArray(geste.documents) ? { ...geste, documents: geste.documents.map((x) => ({ ...x, contenu: separerNets(x.contenu).contenu })) } : geste;
      return verifieAvecCode(await sb.rpc("agent_annulation", { p_carte: id, p_geste: sans }));
    },
    // Les services d'un dossier tels qu'ils sont en base maintenant (statut, version) : la carte d'annulation les relit avant d'écrire.
    async reservationsDuDossier(dossierId) {
      return verifie(await sb.from("reservations").select("*").eq("dossier_id", dossierId));
    },
    // Défaire une carte hors argent (migration 271) : garder de quoi revenir en arrière à la validation, puis marquer la carte défaite.
    // Les cartes de correction et de fusion (migrations 301 et 302) : écrire, ou défaire sans geste.
    async agentCorrection(id, geste = null) {
      return verifieAvecCode(await sb.rpc("agent_correction", { p_carte: id, p_geste: geste }));
    },
    async agentFusion(id, geste = null) {
      return verifieAvecCode(await sb.rpc("agent_fusion", { p_carte: id, p_geste: geste }));
    },
    async agentNoterDefaire(id, defaire) {
      return verifieAvecCode(await sb.rpc("agent_noter_defaire", { p_carte: id, p_defaire: defaire }));
    },
    async agentMarquerDefait(id) {
      return verifieAvecCode(await sb.rpc("agent_marquer_defait", { p_carte: id }));
    },
    // « Ce que l'Assistant a fait » (#/agent/historique) : les cartes validées de l'entreprise que la base laisse voir (les miennes, ou celles de l'équipe pour l'administration),
    // les plus récentes d'abord. Aucune migration : agent_cartes garde déjà qui a décidé, quand, et ce qui a été écrit (resultat).
    async agentHistorique(entiteId, limite = 100) {
      const cols = "id, conversation_id, genre, titre, donnees, avertissements, statut, cree_le, decide_le, decide_par, resultat, agent_conversations!inner(entite_id)";
      let r = await sb.from("agent_cartes").select(cols).eq("statut", "validee").eq("agent_conversations.entite_id", entiteId).order("decide_le", { ascending: false, nullsFirst: false }).limit(limite);
      if (colonneAbsente(r.error, "resultat")) r = await sb.from("agent_cartes").select(cols.replace(", resultat", "")).eq("statut", "validee").eq("agent_conversations.entite_id", entiteId).order("decide_le", { ascending: false, nullsFirst: false }).limit(limite);
      return (verifie(r) || []).map(({ agent_conversations: _, ...carte }) => carte);
    },
    // Le message au client est ouvert : l'annulation ne se défait plus d'un clic.
    async agentAnnulationMessage(id) {
      return verifieAvecCode(await sb.rpc("agent_annulation_message", { p_carte: id }));
    },
    async agentCarte(id, statut) {
      const COL_CARTE = "id, conversation_id, genre, titre, donnees, avertissements, statut, cree_le, decide_le";
      let r = await sb.from("agent_cartes").update({ statut }).eq("id", id).select(`${COL_CARTE}, decide_par, resultat`).single();
      if (colonneAbsente(r.error, "resultat")) r = await sb.from("agent_cartes").update({ statut }).eq("id", id).select(`${COL_CARTE}, decide_par`).single();
      if (colonneAbsente(r.error, "decide_par")) r = await sb.from("agent_cartes").update({ statut }).eq("id", id).select(COL_CARTE).single();
      return verifie(r);
    },
    // Mes conversations reliées à un dossier (fiche du dossier) : la plus récente d'abord. Vide avant la migration 52.
    async agentConversationsDuDossier(dossierId) {
      // user_id : la propriétaire, pour dire « Conversation de Nani » sur la fiche (migration 133).
      const { data, error } = await sb.from("agent_conversations").select("id, titre, maj_le, user_id").eq("dossier_id", dossierId).order("maj_le", { ascending: false }).limit(10);
      return error ? [] : data || [];
    },
    // ---- Apprentissages de l'agent (migration 54) ----
    // Les corrections d'une carte validée. Sans la migration, rien n'est noté (false).
    async agentNoterApprentissages(entiteId, carteId, lignes) {
      if (!lignes.length) return true;
      const { error } = await sb.from("agent_apprentissages").insert(lignes.map((l) => ({ entite_id: entiteId, carte_id: carteId || null, genre: l.genre, contexte: l.contexte, avant: l.avant, apres: l.apres, ...(l.interne ? { interne: true } : {}) })));
      return !error;
    },
    // Tableau de l'assistant : les apprentissages des entreprises suivies (null tant que la migration manque).
    async agentApprentissages(entiteIds) {
      const { data, error } = await sb.from("agent_apprentissages").select("id, entite_id, user_id, genre, contexte, avant, apres, cree_le, interne").in("entite_id", entiteIds).order("cree_le", { ascending: false }).limit(500);
      return error ? null : data || [];
    },
    async agentSupprimerApprentissage(id) {
      verifie(await sb.from("agent_apprentissages").delete().eq("id", id).select("id"));
    },
    // ---- Mémoire de l'assistant (migration 186) ----
    // L'écran (administratrice de l'entreprise, RLS) : habitudes et souvenirs des clients, avec le nom du client. null sans la migration.
    async memoireLister(entiteId) {
      if (!optionLue("assistant")) return [];
      const { data, error } = await sb.from("agent_memoire").select("id, entite_id, client_id, texte, source, user_id, cree_le, modifie_le, clients(prenom, nom)").eq("entite_id", entiteId).order("cree_le", { ascending: false }).limit(2000);
      if (error) return /agent_memoire|schema cache|does not exist/i.test(error.message || "") ? null : verifie({ data, error });
      return (data || []).map(({ clients: c, ...l }) => ({ ...l, client_nom: c ? [c.prenom, c.nom].filter(Boolean).join(" ") : "" }));
    },
    async memoireAjouter(entiteId, texte, clientId = null) {
      if (!optionLue("assistant")) throw new Error("option_inactive:assistant");
      const { data, error } = await sb.rpc("memoire_ajouter", { p_entite: entiteId, p_texte: texte, p_client: clientId });
      if (error) throw new Error(error.message);
      return data;
    },
    async memoireModifier(id, texte) {
      if (!optionLue("assistant")) throw new Error("option_inactive:assistant");
      const { data, error } = await sb.rpc("memoire_modifier", { p_id: id, p_texte: texte });
      if (error) throw new Error(error.message);
      return data;
    },
    async memoireSupprimer(id) {
      const { data, error } = await sb.rpc("memoire_supprimer", { p_id: id });
      if (error) throw new Error(error.message);
      return data;
    },
    // « Oublier » sous une réponse de l'assistant : la personne qui l'a fait retenir (24 heures) ou l'administratrice. Faux si déjà oublié.
    async memoireOublier(id) {
      const { data, error } = await sb.rpc("memoire_oublier", { p_id: id });
      if (error) throw new Error(error.message);
      return data;
    },
    // ---- Procédures de l'assistant (migration 310) ----
    // Écran et carte de l'Assistant, avec la session (RLS : lecture par qui utilise l'Assistant, écriture par l'administratrice). null sans la
    // migration.
    async proceduresLister(entiteId) {
      if (!optionLue("assistant")) return [];
      const { data, error } = await sb.from("agent_procedures").select("id, entite_id, titre, quand, corps, actif, source, cree_le, modifie_le").eq("entite_id", entiteId).order("titre", { ascending: true }).limit(300);
      if (error) return /agent_procedures|schema cache|does not exist/i.test(error.message || "") ? null : verifie({ data, error });
      return data || [];
    },
    async procedureCreer(entiteId, valeurs, source = "ecran") {
      if (!optionLue("assistant")) throw new Error("option_inactive:assistant");
      const { titre, quand, corps, actif = true } = valeurs;
      const { data, error } = await sb.from("agent_procedures").insert({ entite_id: entiteId, titre, quand, corps, actif, source }).select("id").single();
      if (error) throw new Error(error.message);
      return data;
    },
    // `vuLe` : la version lue. Changée entre-temps : rien n'est écrasé.
    async procedureModifier(id, valeurs, vuLe = null) {
      if (!optionLue("assistant")) throw new Error("option_inactive:assistant");
      const patch = Object.fromEntries(["titre", "quand", "corps", "actif"].filter((k) => valeurs[k] !== undefined).map((k) => [k, valeurs[k]]));
      let q = sb.from("agent_procedures").update(patch).eq("id", id);
      if (vuLe) q = q.eq("modifie_le", vuLe);
      const { data, error } = await q.select("id, modifie_le");
      if (error) throw new Error(error.message);
      if (!data || !data.length) {
        const { data: la } = await sb.from("agent_procedures").select("modifie_le").eq("id", id).maybeSingle();
        throw new Error(la && vuLe && la.modifie_le !== vuLe ? "procedure_refusee:changee" : "procedure_non_permise");
      }
      return data[0];
    },
    async procedureSupprimer(id) {
      const { data, error } = await sb.from("agent_procedures").delete().eq("id", id).select("id");
      if (error) throw new Error(error.message);
      if (!data || !data.length) throw new Error("procedure_non_permise");
      return true;
    },
    // ---- Salaires (migrations 211 et 212) ----
    // Données personnelles : lues à l'ouverture de l'écran seulement, jamais avec le reste. null sans les migrations.
    async paieEmployes(entiteId) {
      const { data, error } = await sb.from("paie_employes").select("*").eq("entite_id", entiteId).order("nom").limit(1000);
      if (error) return paieAbsente(error) ? null : verifie({ data, error });
      return data || [];
    },
    async paieEnregistrerEmploye({ id, ...valeurs }) {
      const q = id ? sb.from("paie_employes").update(valeurs).eq("id", id) : sb.from("paie_employes").insert(valeurs);
      const lignes = verifie(await q.select());
      // Une mise à jour filtrée par la base (droit retiré entre-temps) ne rend aucune ligne.
      if (!lignes || !lignes.length) throw new Error("paie_refus:droit");
      return lignes[0];
    },
    async paieSupprimerEmploye(id) {
      const lignes = verifie(await sb.from("paie_employes").delete().eq("id", id).select("id"));
      if (!lignes || !lignes.length) throw new Error("paie_refus:droit");
    },
    async paieFiches(entiteId) {
      const toutes = [];
      for (let de = 0; de < 20000; de += 1000) {
        const { data, error } = await sb.from("paie_fiches").select("*").eq("entite_id", entiteId).order("periode", { ascending: false }).order("id").range(de, de + 999);
        if (error) return paieAbsente(error) ? null : verifie({ data, error });
        toutes.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      return toutes;
    },
    async paieEmettre(p) {
      const { data, error } = await sb.rpc("paie_emettre", { p });
      if (error) throw Object.assign(new Error(error.message), { details: error.details });
      return data;
    },
    async paieAnnuler(id, motif) {
      const { error } = await sb.rpc("paie_annuler", { p_id: id, p_motif: motif });
      if (error) throw new Error(error.message);
    },
    // Crédit de l'assistant (migration 54) : dépense du mois, plafond et seuil, pour les administratrices ; null pour les autres ou sans la migration.
    async assistantBudget() {
      const { data, error } = await sb.rpc("assistant_budget_etat");
      return error ? null : data || null;
    },
    // Sauvegarde automatique par GitHub (migration 66) : dernier essai, dernière réussite, pour les administratrices ; null pour les autres ou sans la migration.
    async sauvegardeEtat() {
      const { data, error } = await sb.rpc("sauvegarde_etat");
      return error ? null : data || null;
    },
    async reglerPlafondAssistant(plafond, seuil) {
      const { error } = await sb.rpc("regler_plafond_assistant", { plafond, seuil });
      if (error) throw new Error(error.message);
    },
    // Options payantes (lot L8, migration 162). L'éditeur coche une option d'une organisation : la base vérifie qu'il est l'éditeur, écrit
    // le journal et rend la nouvelle liste. Sans la migration, l'erreur le dit.
    async reglerOptionOrganisation(organisationId, option, active) {
      const { data, error } = await sb.rpc("regler_option_organisation", { p_org: organisationId, p_option: option, p_active: !!active });
      if (error) throw new Error(fonctionAbsente(error) ? tr("La base n'a pas encore la migration 162.") : error.message);
      return Array.isArray(data) ? data : [];
    },
    // Journal des options (éditeur seul) : les derniers changements, toutes organisations.
    async journalOptions({ limite = 30 } = {}) {
      let { data, error } = await sb.from("options_journal").select("id, organisation_id, option, avant, apres, par, par_nom, le").order("le", { ascending: false }).limit(limite);
      if (colonneAbsente(error, "par_nom")) ({ data, error } = await sb.from("options_journal").select("id, organisation_id, option, avant, apres, par, le").order("le", { ascending: false }).limit(limite));
      return error ? [] : data || [];
    },
    // Réglages de la plateforme (moyen de demander une option) : lus par tout compte connecté. Sans la migration : vides.
    async plateformeReglages() {
      const { data, error } = await sb.from("plateforme_reglages").select("cle, valeur");
      return error ? {} : Object.fromEntries((data || []).map((l) => [l.cle, l.valeur]));
    },
    async reglerPlateforme(cle, valeur) {
      const { error } = await sb.rpc("regler_plateforme", { p_cle: cle, p_valeur: valeur });
      if (error) throw new Error(fonctionAbsente(error) ? tr("La base n'a pas encore la migration 162.") : error.message);
    },
    // Demandes d'amélioration de l'outil (migration 56) : lues par les administratrices de l'entreprise. null tant que la table manque.
    async ameliorations(entiteId) {
      if (!optionLue("ameliorations")) return [];
      const { data, error } = await sb.from("ameliorations").select("id, entite_id, carte_id, titre, texte, statut, issue_url, pr_url, sensible, cree_le, maj_le").eq("entite_id", entiteId).order("cree_le", { ascending: false }).limit(50);
      return error ? null : data || [];
    },
    // Envoi d'une demande validée (fonction « ameliorations ») : rend { amelioration, carte } ou { erreur, motifs? }.
    async demanderAmelioration(corps) {
      const { data: s } = await sb.auth.getSession();
      const jeton = s && s.session && s.session.access_token;
      if (!jeton) return { erreur: "non_connecte" };
      try {
        const rep = await fetch(`${config.SUPABASE_URL}/functions/v1/ameliorations`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ action: "demander", ...corps }) });
        const r = await rep.json().catch(() => null);
        return rep.ok && r ? r : { erreur: (r && r.erreur) || "indisponible", ...(r && r.motifs ? { motifs: r.motifs } : {}), ...(r && r.par ? { par: r.par } : {}), ...(r && r.depuis ? { depuis: r.depuis } : {}) };
      } catch {
        return { erreur: "hors_ligne" };
      }
    },
    // Signaler, retours et journal d'usage (lot du 06.12.2026, migrations 275 à 277) : l'accès se charge à la demande, avec le client de la session.
    retoursAcces: async () => (await import("./retours-acces.mjs")).creerAcces({ sb, config }),
    // Table des temps de trajet de référence (migration 52). null tant que la table manque.
    async tempsTrajets(entiteId) {
      const { data, error } = await sb.from("temps_trajets").select("id, entite_id, de, vers, cle, mode, duree_min, ferry, marge_min, source, source_date, a_verifier, origine, maj_le").eq("entite_id", entiteId).order("de").limit(2000);
      return error ? null : data || [];
    },
    // Une ou plusieurs lignes, ajoutées ou remplacées (une par paire et par mode).
    async enregistrerTempsTrajets(entiteId, lignes) {
      const { data, error } = await sb.from("temps_trajets").upsert(lignes.map((l) => ({ ...l, entite_id: entiteId })), { onConflict: "entite_id,mode,cle" }).select("id, entite_id, de, vers, cle, mode, duree_min, ferry, marge_min, source, source_date, a_verifier, origine, maj_le");
      if (error) throw new Error(error.message);
      return data || [];
    },
    async supprimerTempsTrajet(id) {
      verifie(await sb.from("temps_trajets").delete().eq("id", id).select("id"));
    },
    // Lieux et itinéraires trouvés par OpenStreetMap (caches de la fonction « agent ») : effacés pour être recherchés à nouveau.
    async oublierItineraires(entiteId) {
      verifie(await sb.from("trajets_ors").delete().eq("entite_id", entiteId).select("id"));
      verifie(await sb.from("lieux_geo").delete().eq("entite_id", entiteId).select("id"));
    },
    // Liaisons de ferry (migration 52) : une par île desservie.
    async liaisonsFerry(entiteId) {
      const { data, error } = await sb.from("liaisons_ferry").select("id, entite_id, nom, cote_ile, port_ile, port_continent, port_ile_coord, port_continent_coord, duree_min, source, source_date, a_verifier, maj_le").eq("entite_id", entiteId).order("nom");
      return error ? null : data || [];
    },
    async enregistrerLiaisonFerry(entiteId, l) {
      const { data, error } = await sb.from("liaisons_ferry").upsert({ ...l, entite_id: entiteId }, { onConflict: "entite_id,cote_ile" }).select("id, entite_id, nom, cote_ile, port_ile, port_continent, port_ile_coord, port_continent_coord, duree_min, source, source_date, a_verifier, maj_le").single();
      if (error) throw new Error(error.message);
      return data;
    },
    async supprimerLiaisonFerry(id) {
      verifie(await sb.from("liaisons_ferry").delete().eq("id", id).select("id"));
    },
    // Un message à l'agent : la réponse arrive en flux (une ligne JSON par événement), passée à `surEvenement` au fil de l'eau.
    // Rend { ok } ou { erreur } (droit, limite, plafond, indisponible), comme l'assistant.
    async agentEnvoyer(corps, surEvenement) {
      const { data: s } = await sb.auth.getSession();
      const jeton = s && s.session && s.session.access_token;
      if (!jeton) return { erreur: "non_connecte" };
      let rep;
      try {
        rep = await fetch(`${config.SUPABASE_URL}/functions/v1/agent`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify(corps) });
      } catch {
        return { erreur: "hors_ligne" };
      }
      if (!rep.ok || !rep.body) {
        // Le détail sert au message : plafond, dépense et date de reprise quand le plafond du mois est atteint.
        const detail = await rep.json().catch(() => null);
        return { ...(detail && typeof detail === "object" ? detail : {}), erreur: (detail && detail.erreur) || "indisponible" };
      }
      const { lireMorceau } = await import("./agent-calc.mjs");
      const lecteur = rep.body.getReader();
      const dec = new TextDecoder();
      let tampon = "";
      let fini = false;
      // iPhone : passer dans une autre app coupe la connexion et read() lève (« Load failed ») ; c'est une coupure, pas une panne de l'écran
      // (audit I7). La réponse continue côté serveur et se relit à la réouverture.
      // Seule la lecture est protégée : une erreur de l'écran (surEvenement) reste une vraie erreur, visible dans la console.
      for (;;) {
        let lu;
        try {
          lu = await lecteur.read();
        } catch {
          return fini ? { ok: true } : { erreur: "coupure" };
        }
        const { value, done } = lu;
        const r = lireMorceau(tampon, done ? "\n" : dec.decode(value, { stream: true }));
        tampon = r.tampon;
        for (const ev of r.evenements) {
          if (ev.t === "fin") fini = true;
          surEvenement(ev);
        }
        if (done) break;
      }
      return fini ? { ok: true } : { erreur: "coupure" };
    },
    // ---- Assistant, vague 2 (PR 372, migrations 142 et 143) : brouillon partagé et pastille de fin de réponse. Table ou fonction absente
    // (migration pas encore passée) : liste vide ou rien, l'écran reste sur le brouillon de l'onglet et la pastille de la visite.
    async agentBrouillons(entiteId) {
      // Un texte vide est la trace d'un brouillon vidé ou envoyé (migration 142) : jamais montré.
      const { data, error } = await sb.from("agent_brouillons").select("conversation_id, texte, pieces, maj_le").eq("entite_id", entiteId).neq("texte", "");
      if (error) {
        if (["42P01", "PGRST205"].includes(error.code)) return [];
        throw new Error(error.message);
      }
      return data || [];
    },
    // L'âge de la frappe, pas son heure (même règle que whatsappGarderBrouillon) : la base la recalcule sur son horloge.
    async agentGarderBrouillon({ entite_id, conversation_id = null, texte = "", pieces = 0, frappe_il_y_a_ms = 0 }) {
      const { data, error } = await sb.rpc("garder_agent_brouillon", { p_entite: entite_id, p_conversation: conversation_id, p_texte: texte, p_pieces: pieces, p_frappe_il_y_a_ms: frappe_il_y_a_ms });
      if (error) {
        if (["42883", "PGRST202"].includes(error.code)) return { ok: false, raison: "migration_manquante" };
        throw new Error(error.message);
      }
      return data || { ok: false };
    },
    async agentReponsesNonVues() {
      if (!optionLue("assistant")) return [];
      const { data, error } = await sb.from("agent_reponses_non_vues").select("conversation_id, entite_id, resultat, fini_le");
      return error ? [] : data || [];
    },
    async agentReponseVue(conversationId) {
      await sb.rpc("agent_reponse_vue", { p_conversation: conversationId });
    },
    // Assistant IA (fonction « assistant ») : appelé avec la session de la personne, qui vérifie ses droits côté serveur.
    // Renvoie toujours un objet : la réponse, ou { erreur } avec le code rendu par la fonction (droit, limite, indisponible).
    async assistant(corps) {
      if (!optionLue("assistant")) return { erreur: "option_inactive", option: "assistant" };
      const { data, error } = await sb.functions.invoke("assistant", { body: corps });
      if (!error) return data;
      try {
        const detail = error.context && typeof error.context.json === "function" ? await error.context.json() : null;
        if (detail && detail.erreur) return detail;
      } catch {
        /* réponse sans JSON : traitée comme une indisponibilité */
      }
      return { erreur: "indisponible" };
    },
    // Suivi de l'assistant (écran #/assistant) : le journal des entreprises demandées depuis `depuis`, par pages de 1 000 (limite de la base),
    // les retouches (migration 51 ; null tant qu'elle manque) et les noms de l'équipe. Aucune colonne de contenu : il n'y en a pas.
    async assistantSuivi({ entiteIds, depuis }) {
      const tout = async (table, colonnes) => {
        const lignes = [];
        for (let de = 0; de < 50000; de += 1000) {
          const { data, error } = await sb.from(table).select(colonnes).in("entite_id", entiteIds).gte("cree_le", depuis).order("cree_le").order("id").range(de, de + 999);
          if (error) return { error };
          lignes.push(...(data || []));
          if (!data || data.length < 1000) break;
        }
        return { data: lignes };
      };
      const [journal, retouches, equipes] = await Promise.all([
        tout("assistant_journal", "cree_le, user_id, entite_id, usage, statut, cout_estime_usd"),
        tout("assistant_retouches", "cree_le, user_id, entite_id, usage, part_modifiee"),
        Promise.all(entiteIds.map((e) => sb.rpc("equipe_de", { e }))),
      ]);
      if (journal.error) throw new Error(journal.error.message);
      const noms = {};
      for (const r of equipes) for (const p of r.data || []) noms[p.user_id] = p.nom || p.email;
      return { lignes: journal.data, retouches: retouches.error ? null : retouches.data, noms };
    },
    // Une réponse rédigée copiée : la part de mots changés (0 à 100), rien d'autre. Sans la migration 51, rien n'est noté et rien ne se voit.
    async noterRetouche({ entiteId, usage, part }) {
      const { error } = await sb.from("assistant_retouches").insert({ entite_id: entiteId, usage, part_modifiee: part });
      return !error;
    },
    // ---- Comptes (lot D, 17.11.2026) ----
    // Ce que le lien ouvert a demandé (« invite » ou « recovery ») ou son erreur ; rendu une seule fois.
    retourLien() {
      const r = retour;
      retour = { type: null, erreur: null };
      return r;
    },
    // Fonction « invitation » (administratrice générale) : inviter, lien de mot de passe, supprimer un compte. Renvoie la réponse, ou { erreur }.
    async invitation(corps) {
      const { data, error } = await sb.functions.invoke("invitation", { body: { ...corps, retour: adresseOutil() } });
      if (!error) return data;
      try {
        const detail = error.context && typeof error.context.json === "function" ? await error.context.json() : null;
        if (detail && detail.erreur) return detail;
      } catch {
        /* réponse sans JSON : fonction absente ou en panne */
      }
      return { erreur: "indisponible" };
    },
    // Mise en route d'un client (éditeur, migration 45) : sa première entreprise, ses rôles et son catalogue d'exemple. Renvoie l'identifiant.
    async installerEntreprise({ organisation, nom, slug, reglages, roles, catalogue }) {
      return verifie(await sb.rpc("installer_entreprise", { p_organisation: organisation, p_nom: nom, p_slug: slug, p_reglages: reglages, p_roles: roles, p_catalogue: catalogue || [] }));
    },
    // Pays, indicatif, format et devise d'un client neuf (migration 243). false : la base n'a pas encore la fonction, l'écran le dit.
    async reglerContexteClient(organisation, { pays, indicatif, locale, devise }) {
      const { error } = await sb.rpc("regler_contexte_client", { p_organisation: organisation, p_pays: pays, p_indicatif: indicatif, p_locale: locale, p_devise: devise });
      if (error && fonctionAbsente(error)) return false;
      verifie({ data: null, error });
      return true;
    },
    // Liste des clients de l'éditeur (migration 45) : nom, entreprises, client neuf ou non, adresse de la première administratrice.
    async clientsPlateforme() {
      return verifie(await sb.rpc("clients_plateforme"));
    },
    // « Mot de passe oublié » sur l'écran de connexion : Supabase envoie l'e-mail (son serveur d'envoi doit être réglé, voir mise-en-route.md).
    async motDePasseOublie(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: adresseOutil() });
      if (error) throw new Error(error.message);
    },
    // Nouveau mot de passe de la personne connectée. `actuel` : vérifié d'abord quand on le change depuis le menu du compte
    // (pas après un lien d'invitation ou de mot de passe oublié, où la personne ne le connaît pas).
    async changerMotDePasse(nouveau, actuel = null) {
      if (actuel !== null) {
        const { data } = await sb.auth.getSession();
        const email = data && data.session && data.session.user.email;
        const { error } = await sb.auth.signInWithPassword({ email, password: actuel });
        if (error) throw new Error(tr("Le mot de passe actuel n'est pas le bon."));
      }
      const { error } = await sb.auth.updateUser({ password: nouveau });
      if (error) throw new Error(/different from the old|same/i.test(error.message) ? tr("Le nouveau mot de passe doit être différent de l'ancien.") : error.message);
    },
    // Versions précédentes des réglages (migration 38). null tant que la migration n'est pas appliquée.
    async historiqueReglages(entiteId) {
      const { data, error } = await sb.from("reglages_historique").select("id, valeur, version_du, remplace_le, remplace_par").eq("entite_id", entiteId).order("remplace_le", { ascending: false }).limit(20);
      if (error) {
        if (error.code === "42P01" || error.code === "PGRST205") return null;
        throw new Error(error.message);
      }
      return data;
    },
    // Se déconnecter ferme cet appareil seulement (par défaut la bibliothèque ferme TOUTES les sessions : se déconnecter sur l'ordinateur coupait aussi l'iPhone).
    // La synchronisation a écarté le résultat de la dernière lecture (une écriture a eu lieu pendant la lecture) : le catalogue lu n'est pas installé, on le relira.
    // Vrai de la déconnexion à la prochaine connexion : etat.mjs n'écrit alors plus de copie hors ligne.
    enDeconnexion() {
      return enDeconnexion;
    },
    annulerDerniereLecture() {
      catalogueAChange = true;
    },
    async deconnecter() {
      enDeconnexion = true;
      oublierLaPersonne();
      effacerCopieHorsLigne();
      try {
        verifie(await sb.auth.signOut({ scope: "local" }).then(({ error }) => ({ data: null, error })));
      } finally {
        // Une synchronisation en vol pendant la déconnexion a pu réécrire la copie : on l'efface de nouveau.
        effacerCopieHorsLigne();
      }
    },
    // « Déconnecter tous mes appareils » : un geste à part, pour un téléphone perdu ou un compte utilisé sur un appareil prêté.
    async deconnecterPartout() {
      enDeconnexion = true;
      oublierLaPersonne();
      effacerCopieHorsLigne();
      // signOut ne lève pas d'exception sur une erreur réseau : il renvoie `error`. On la lève, sinon le bouton ferait croire que les appareils sont fermés.
      try {
        verifie(await sb.auth.signOut({ scope: "global" }).then(({ error }) => ({ data: null, error })));
      } finally {
        effacerCopieHorsLigne();
      }
    },
    // `ancien` : la copie en mémoire (synchronisation). Le catalogue qui n'a pas changé en est repris tel quel au lieu d'être relu.
    async charger({ ancien = null } = {}) {
      const out = {};
      const reutilisable = !!ancien && CATALOGUE.every((t) => Array.isArray(ancien[t]));
      let relire = !reutilisable || catalogueAChange || maintenant() - catalogueLuA > CATALOGUE_AGE_MAX;
      let nouvelle = empreinte;
      // Marqueur lu avant le catalogue : un changement survenu pendant la lecture sera vu à la synchronisation suivante.
      // Un marqueur illisible (coupure, droit retiré) ne fait pas échouer la synchronisation : on relit simplement le catalogue.
      // Au premier chargement, tout est relu de toute façon : le marqueur se tire des lignes lues, sans rien demander à la base (empreinteDesLignes).
      const ouverture = !reutilisable;
      if (!ouverture) {
        nouvelle = await empreinteCatalogue().then((e) => e, () => null);
        relire = relire || nouvelle === null || nouvelle !== empreinte;
      }
      const tables = ["entites", "profils", "roles", "membres", ...CHARGEES.filter((t) => relire || !CATALOGUE.includes(t))];
      // Toutes les lectures partent ensemble (elles étaient faites l'une après l'autre).
      // WhatsApp attend l'organisation (une lecture courte, en même temps que les autres) : sans l'option, la boîte n'est pas demandée.
      const organisationsLues = lireOrganisations();
      const whatsappAvance = optionsLues === null && whatsappVu() ? lireWhatsApp().catch(() => null) : null;
      const [lues, resumeLignes, taches, reglagesLignes, site, organisations, partages, whatsapp] = await Promise.all([
        Promise.all(tables.map((t) => toutes(t))),
        toutes("dossiers_resume"),
        (() => {
          // Les tâches à faire, et celles terminées depuis un mois.
          const depuis = new Date(Date.now() - 30 * 86400000).toISOString();
          return sb.from("taches").select("*").or(`fait.eq.false,fait_le.gte.${depuis}`).order("echeance", { nullsFirst: false }).limit(2000).then(verifie);
        })(),
        toutes("reglages"),
        lireSite(),
        organisationsLues,
        lirePartages(),
        organisationsLues.then(async (orgs) => {
          optionsLues = optionsDe(orgs);
          noterWhatsapp(optionLue("whatsapp"));
          return optionLue("whatsapp") ? (await whatsappAvance) || lireWhatsApp() : sansWhatsApp();
        }),
      ]);
      tables.forEach((t, i) => (out[t] = lues[i]));
      out.organisations = organisations;
      out.partages_clients = partages.partages_clients;
      out.clients = avecNomsLies(out.clients, partages.lies);
      Object.assign(out, site, whatsapp);
      if (ouverture) nouvelle = luEnUneFois(out) ? empreinteDesLignes(out) : null;
      if (!relire) for (const t of CATALOGUE) out[t] = ancien[t];
      else {
        empreinte = nouvelle;
        catalogueLuA = maintenant();
        catalogueAChange = false;
      }
      // Apporteurs d'affaires (migration 68) : la colonne apporteur_id des dossiers dit si la migration est passée. Sans dossier lu, une
      // lecture d'une ligne le vérifie.
      out.apporteurs_disponible = out.dossiers.length ? out.dossiers.some((d) => "apporteur_id" in d) : !(await sb.from("dossiers").select("apporteur_id").limit(1)).error;
      const resumes = new Map(resumeLignes.map((r) => [r.dossier_id, r]));
      out.dossiers = out.dossiers.map((d) => fusion(d, resumes.get(d.id)));
      out.documents = [];
      out.paiements = [];
      out.taches = taches;
      const lignesReglages = reglagesLignes;
      out.reglages = Object.fromEntries(lignesReglages.map((r) => [r.entite_id, r.valeur]));
      // Version de chaque réglage (migration 15) : sert à refuser d'écraser l'enregistrement d'une autre personne.
      out.reglages_maj = Object.fromEntries(lignesReglages.map((r) => [r.entite_id, r.updated_at]));
      return out;
    },
    async inserer(table, row) {
      if (CATALOGUE.includes(table)) catalogueAChange = true;
      if (table === "documents") return ecrireDocument((contenu) => sb.from(table).insert({ ...row, contenu }).select().single(), row.contenu);
      return verifie(await sb.from(table).insert(row).select().single());
    },
    // `avant` : la version (`updated_at`) de la ligne telle que l'outil l'a lue. Si la ligne a changé depuis, rien n'est écrit et l'erreur porte `conflit`.
    async modifier(table, id, patch, avant) {
      if (CATALOGUE.includes(table)) catalogueAChange = true;
      const ecriture = async (contenu) => {
        let q = sb.from(table).update(table === "documents" && contenu !== undefined ? { ...patch, contenu } : patch).eq("id", id);
        if (avant) q = q.eq("updated_at", avant);
        const lignes = verifie(await q.select());
        if (!lignes.length) throw avant ? conflit() : new Error(tr("Modification refusée : la fiche n'existe plus ou vos droits ne la permettent pas."));
        return { data: lignes[0], error: null };
      };
      if (table === "documents" && patch.contenu) return ecrireDocument(ecriture, patch.contenu);
      const ligne = (await ecriture()).data;
      // Un document modifié sans son contenu (date d'envoi, par exemple) revient sans nets : on les remet pour qui peut les lire.
      return table === "documents" ? (await avecNets([ligne]))[0] : ligne;
    },
    async supprimer(table, id) {
      if (CATALOGUE.includes(table)) catalogueAChange = true;
      verifie(await sb.from(table).delete().eq("id", id).select());
    },
    async enregistrerReglages(entiteId, valeur, avant) {
      if (avant) {
        const lignes = verifie(await sb.from("reglages").update({ valeur }).eq("entite_id", entiteId).eq("updated_at", avant).select("updated_at"));
        if (!lignes.length) throw conflit();
        return lignes[0].updated_at;
      }
      const lignes = verifie(await sb.from("reglages").upsert({ entite_id: entiteId, valeur }).select());
      return lignes[0] && lignes[0].updated_at;
    },
    // Module Banque (migrations 200 à 206). Lectures avec la session (règles RLS) ; écritures par les fonctions de la base et la fonction
    // « banque » (fichier, contrôles, IA). null : migration absente, l'écran l'explique.
    async banqueComptes() {
      const { data, error } = await sb.from("banque_comptes").select("*").order("cree_le");
      if (error) {
        if (error.code === "42P01" || error.code === "PGRST205") return null;
        throw new Error(error.message);
      }
      return data;
    },
    // `garde` : les parts des autres relevés déjà lues par l'écran (un geste sur ce mois ne les change pas), pour ne pas tout relire à chaque geste.
    async banqueMois(compteId, periode, garde = null) {
      const imports = verifie(await sb.from("banque_imports").select("*").eq("compte_id", compteId).order("periode", { ascending: false }).limit(36));
      const imp = imports.find((i) => i.periode === periode && i.statut === "garde") || null;
      const compte = verifie(await sb.from("banque_comptes").select("organisation_id, entite_id").eq("id", compteId).single());
      const debut = `${periode}-01`;
      const [a, m] = periode.split("-").map(Number);
      const fin = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
      const [mv, rp, qs, dp, cats, contr] = await Promise.all([
        // Par les fonctions : les lignes de salaire arrivent avec leur montant sans leur détail à qui n'a pas « salaires.voir » (migration
        // 213 ; la lecture directe ne les rend pas), libellé et raison masqués à qui ne voit pas la cible (migration 205).
        imp ? sb.rpc("banque_mouvements_import", { p_import: imp.id }) : { data: [], error: null },
        imp ? sb.rpc("banque_rapprochements_import", { p_import: imp.id }) : { data: [], error: null },
        imp ? sb.from("banque_questions").select("*").eq("import_id", imp.id).order("cree_le") : { data: [], error: null },
        sb.rpc("banque_depenses_mois", { p_entite: compte.entite_id, p_debut: debut, p_fin: fin }),
        sb.from("banque_categories").select("*").eq("organisation_id", compte.organisation_id).order("ordre"),
        // Les comptes connus (migration 203). La base ne rend à chacun que ce qu'il a le droit de voir (salaires, migration 213).
        sb.from("banque_contreparties").select("id, banque, compte, nom_cle, nom, genre, client_id, partenaire_id, categorie, libelle, vu_fois, dernier_le, clients(prenom, nom), partenaires(nom)").eq("organisation_id", compte.organisation_id).order("dernier_le", { ascending: false }).limit(1000),
      ]);
      // Les parts validées des autres relevés sur les mêmes fiches (la base compte tous les mois) : colonnes lisibles en direct (migration 205),
      // les lignes de salaire ne sont pas rendues à qui ne les voit pas (213).
      const duMois = new Set((mv.data || []).map((x) => x.id));
      let autresParts = garde;
      // Sans relevé ce mois-ci, rien n'est lu et rien n'est rendu (nul) : l'écran ne doit pas garder une liste vide pour le relevé importé ensuite.
      if (!imp) autresParts = null;
      else if (!autresParts) {
        autresParts = [];
        for (let debutPage = 0; ; debutPage += 1000) {
          const page = verifie(await sb.from("banque_rapprochements").select("id, mouvement_id, cible, cible_id, montant, statut").eq("organisation_id", compte.organisation_id).eq("statut", "valide").in("cible", ["paiement", "net", "commission", "depense", "rembourse_client"]).not("cible_id", "is", null).order("id").range(debutPage, debutPage + 999)) || [];
          autresParts.push(...page.filter((r) => !duMois.has(r.mouvement_id)));
          if (page.length < 1000) break;
        }
        // La date et le montant du mouvement déjà rapproché, pour dire lequel : seulement pour les fiches que vise une proposition du mois.
        const visees = new Set((rp.data || []).filter((r) => r.statut === "propose" && r.cible_id).map((r) => r.cible_id));
        const ids = [...new Set(autresParts.filter((r) => visees.has(r.cible_id)).map((r) => r.mouvement_id))];
        const dates = new Map();
        for (let i = 0; i < ids.length; i += 100) for (const x of verifie(await sb.from("banque_mouvements").select("id, date, montant").in("id", ids.slice(i, i + 100))) || []) dates.set(x.id, x);
        autresParts = autresParts.map((r) => (dates.has(r.mouvement_id) ? { ...r, mouvement: dates.get(r.mouvement_id) } : r));
      }
      // Les paiements que visent les propositions : leur montant, et leur dossier, qui donne leur devise (règle « finances.voir » de la base).
      const idsPaiements = [...new Set((rp.data || []).filter((r) => r.statut === "propose" && ["paiement", "rembourse_client"].includes(r.cible) && r.cible_id).map((r) => r.cible_id))];
      const paiementsVises = [];
      for (let i = 0; i < idsPaiements.length; i += 100) paiementsVises.push(...(verifie(await sb.from("paiements").select("id, entite_id, dossier_id, montant, date").in("id", idsPaiements.slice(i, i + 100))) || []));
      // Pièces par mouvement (migration 218) et phrase traduite par l'IA (fonction « banque ») : pas encore en ligne. L'écran ne montre ni l'un
      // ni l'autre tant que la capacité n'est pas là : aucun geste sans effet.
      return { autresParts, paiementsVises, capacites: { justificatifs: false, phrase: false }, imports, imp, mouvements: verifie(mv) || [], rapprochements: verifie(rp) || [], questions: verifie(qs), depenses: verifie(dp) || [], categories: verifie(cats), contreparties: contr.error ? null : contr.data || [], justificatifs: [], contexte: {} };
    },
    // Toutes les parts validées sur des fiches, tous relevés confondus (colonnes lisibles en direct, migration 205) : les questions de la comptabilité
    // partent de la fiche et demandent si la banque la prouve.
    async banquePartsFiches(organisationId) {
      const lignes = [];
      for (let debut = 0; ; debut += 1000) {
        const page = verifie(await sb.from("banque_rapprochements").select("id, mouvement_id, cible, cible_id, montant, statut").eq("organisation_id", organisationId).eq("statut", "valide").not("cible_id", "is", null).order("id").range(debut, debut + 999)) || [];
        lignes.push(...page);
        if (page.length < 1000) return lignes;
      }
    },
    // Réponses gardées (migration 261). null : table pas encore là, l'écran ne propose ni « C'est normal » ni « Pas encore ».
    async comptaReponses(entiteIds) {
      const lignes = [];
      for (let debut = 0; ; debut += 1000) {
        const { data, error } = await sb.from("comptabilite_reponses").select("*").in("entite_id", entiteIds).order("id").range(debut, debut + 999);
        if (error) {
          if (error.code === "42P01" || error.code === "PGRST205") return null;
          throw new Error(error.message);
        }
        lignes.push(...data);
        if (data.length < 1000) return lignes;
      }
    },
    // Une réponse entière en une transaction (migration 261) : mouvements, fiches et réponses gardées, ou rien. « compta_change » : quelqu'un a changé ce que la
    // personne regardait.
    async comptaRepondre(p) {
      return verifieAvecCode(await sb.rpc("compta_repondre", { p_reponse: p }));
    },
    // Refusé ou pas encore installé : null, on ne sait pas, donc rien n'est « introuvable ». Une lecture ratée est une erreur, pas un manque de droits.
    async banqueDevisesCachees(organisationId) {
      const { data, error } = await sb.rpc("banque_devises_cachees", { p_organisation: organisationId });
      if (fonctionInexistante(error) || (error && error.code === "42501")) return null;
      return verifie({ data, error }) || [];
    },
    // Redemander : la réponse gardée s'efface, la question revient. Une ligne que le rôle ne peut pas effacer ne disparaît pas en silence.
    async comptaRedemander(entiteId, cle) {
      const lignes = verifie(await sb.from("comptabilite_reponses").delete().eq("entite_id", entiteId).eq("cle", cle).select("id"));
      if (!lignes.length) throw new Error("compta_change");
    },
    async banquePartsDisparues(organisationId) {
      const { data, error } = await sb.rpc("banque_parts_disparues", { p_organisation: organisationId });
      if (fonctionInexistante(error)) return [];
      return (verifie({ data, error }) || []).map((x) => (typeof x === "string" ? x : x.banque_parts_disparues));
    },
    // Ce que la Banque a appris d'un compte ou d'un nom (migration 203) : à qui il est.
    async banqueContreparties(organisationId) {
      const lignes = [];
      for (let debut = 0; ; debut += 1000) {
        const page = verifie(await sb.from("banque_contreparties").select("id, banque, compte, nom_cle, genre, client_id, partenaire_id").eq("organisation_id", organisationId).order("id").range(debut, debut + 999)) || [];
        lignes.push(...page);
        if (page.length < 1000) return lignes;
      }
    },
    // Écrit sur une ligne privée (commission, reçu) seulement si elle est encore telle que l'écran l'a lue : la table n'a pas de version, la
    // condition porte sur les montants et la date de solde. Un encaissement noté entre-temps n'est jamais écrasé. Trace : journal (migration 37).
    async modifierNetSi(id, patch, lu) {
      let q = sb.from("reservations_nets").update(patch).eq("id", id);
      for (const k of ["commission_prevue", "commission_recue", "commission_recue_le"]) q = lu[k] === null || lu[k] === undefined ? q.is(k, null) : q.eq(k, lu[k]);
      const lignes = verifie(await q.select());
      if (!lignes.length) throw Object.assign(new Error("corriger_commission:change"), { conflit: true });
      return lignes[0];
    },
    async banqueRpc(nom, args) {
      if (!/^banque_[a-z_]+$/.test(nom)) throw new Error("rpc");
      return verifieAvecCode(await sb.rpc(nom, args));
    },
    // La fonction « banque » : { action, compte_id, ... }. Rend { statut, corps } sans lever pour un refus attendu (contrôles, alertes).
    async banqueFonction(corps) {
      const { data: s } = await sb.auth.getSession();
      const jeton = s && s.session && s.session.access_token;
      if (!jeton) throw new Error(tr("Session expirée. Reconnectez-vous puis réessayez."));
      const rep = await fetch(`${config.SUPABASE_URL}/functions/v1/banque`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify(corps), signal: AbortSignal.timeout(150_000) });
      const reponse = await rep.json().catch(() => ({ erreur: "reponse" }));
      return { statut: rep.status, corps: reponse };
    },
    async banqueDeposerPiece(entiteId, depenseId, fichier) {
      const nom = String(fichier.name || "piece").replace(/[^\w.-]+/g, "_").slice(-100);
      const chemin = `${entiteId}/${depenseId}/${nom}`;
      const { error } = await sb.storage.from("banque-pieces").upload(chemin, fichier, { upsert: true, contentType: fichier.type || undefined });
      if (error) throw new Error(error.message);
      return { chemin, nom, type: fichier.type || "" };
    },
    async banqueLienPiece(chemin) {
      const { data, error } = await sb.storage.from("banque-pieces").createSignedUrl(chemin, 300);
      if (error) throw new Error(error.message);
      return data.signedUrl;
    },
    // Factures pour la fiduciaire (migration 28). La liste vaut null tant que la migration n'est pas appliquée : l'écran l'explique.
    async fiduciaireListe() {
      const { data, error } = await sb.from("fiduciaire_factures").select("*").order("numero", { ascending: false }).limit(2000);
      if (error) {
        // Seule l'absence de la table veut dire « migration non appliquée » ; un refus de droit ou une panne reste une erreur.
        if (error.code === "42P01" || error.code === "PGRST205") return null;
        throw new Error(error.message);
      }
      return data;
    },
    // Compte d'un partenaire chauffeur (migration 115) : son accès, ses courses et la saisie de sa commission, par les seules fonctions de la base.
    // Sans la migration (fonction absente), aucun compte n'est partenaire : l'outil se comporte comme avant.
    async partenaireAcces() {
      const { data, error } = await sb.rpc("partenaire_mon_acces");
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883") return null;
        throw new Error(error.message);
      }
      return (data && data[0]) || null;
    },
    async partenaireCourses() {
      return verifie(await sb.rpc("partenaire_courses")) || [];
    },
    // Corriger une commission, ou le prix et la commission (migration 119) : une seule transaction dans la base, qui refuse si un montant lu
    // à l'ouverture a changé. Les documents partent sans leurs nets (le prix d'une ligne ne change pas son net, documents_nets reste tel quel).
    async corrigerCommission({ reservationId, entiteId, commission, prix, motif, note, lu, documents = [] }) {
      return verifie(await sb.rpc("corriger_commission", { p_reservation: reservationId, p_entite: entiteId, p_commission: commission, p_prix: prix, p_motif: motif, p_note: note, p_lu: lu, p_documents: documents.map(({ id, updated_at, contenu }) => ({ id, updated_at, contenu })) }));
    },
    async partenaireSaisirCommission(reservationId, montant) {
      return verifie(await sb.rpc("partenaire_saisir_commission", { p_reservation: reservationId, p_montant: montant }));
    },
    // Payer un partenaire (migration 236) : la base verrouille, recalcule le reste et écrit tous les services du lot d'un bloc.
    // Le code de l'erreur est gardé : l'écran reconnaît un interblocage (40P01) et propose de rejouer le geste.
    async netsPayer({ lignes, lot, date, moyen = null, note = null }) {
      return verifieAvecCode(await sb.rpc("nets_payer", { p_lignes: lignes, p_lot: lot, p_date: date, p_moyen: moyen, p_note: note })) || [];
    },
    // La réponse à une sortie en banque en attente sur un service (migration 255) : « même paiement » ou « autre paiement ».
    // `rapprochement` : la sortie à laquelle la personne répond (R462-09) ; absent, toutes celles qui attendent sur le service.
    async netsTrancherSorties({ reservation_id, vu, meme, rapprochement = null }) {
      return verifieAvecCode(await sb.rpc("nets_trancher_sorties", { p_reservation: reservation_id, p_vu: vu, p_meme: !!meme, p_rapprochement: rapprochement })) || [];
    },
    // Les sorties en attente des nets de l'entreprise, une par une (migration 255) : [{ net_id, rapprochement, montant, date_sortie }].
    // null seulement quand la fonction n'existe pas : l'écran retombe sur le total de banque_nets_sortis. Une lecture ratée est une erreur, jamais
    // « rien n'attend » : « Payer » s'ouvrirait alors qu'une sortie attend (R465-D02).
    async netsSortiesEnAttente(entiteId) {
      const { data, error } = await sb.rpc("nets_sorties_en_attente", { p_entite: entiteId });
      if (error) {
        if (fonctionInexistante(error)) return null;
        throw Object.assign(new Error(error.message), { code: error.code || "" });
      }
      return data || [];
    },
    // Ce que la banque a déjà sorti pour les nets de l'entreprise (migration 217, banque_nets_sortis) : [{ net_id, montant, dernier }].
    // La base ne rend que les nets que la personne lit déjà. Fonction absente (base sans la 217) : aucune sortie, l'écran du dû s'affiche comme
    // sans la Banque. Toute autre erreur remonte : une lecture ratée ne veut pas dire « rien n'est sorti » (R465-D02).
    async banqueNetsSortis(entiteId) {
      const { data, error } = await sb.rpc("banque_nets_sortis", { p_entite: entiteId });
      if (error) {
        if (fonctionInexistante(error)) return [];
        throw Object.assign(new Error(error.message), { code: error.code || "" });
      }
      return data || [];
    },
    async netsAnnulerPaiement(vus) {
      return verifieAvecCode(await sb.rpc("nets_annuler_paiement", { p_vus: vus })) || [];
    },
    async fiduciaireAPreparer() {
      return verifie(await sb.rpc("fiduciaire_a_preparer"));
    },
    // Migration 36 appliquée ? La colonne destinataire_id n'existe qu'avec elle (réglages de l'écran Fiduciaire).
    async fiduciaireMigration36() {
      const { error } = await sb.from("fiduciaire_factures").select("destinataire_id").limit(1);
      return !error;
    },
    async fiduciaireEmettre(reservationId, date = null, attendu = null) {
      return verifie(await sb.rpc("emettre_facture_fiduciaire", { p_res: reservationId, p_date: date, p_attendu: attendu }));
    },
    // `destinataire` (migration 36) : le prestataire dont la facture s'annule, quand le service a changé de prestataire.
    async fiduciaireAnnuler(reservationId, date = null, destinataire = null) {
      return verifie(await sb.rpc("annuler_facture_fiduciaire", { p_res: reservationId, p_date: date, ...(destinataire ? { p_destinataire: destinataire } : {}) }));
    },
    async fiduciaireEnvoyer(ids, date) {
      return verifie(await sb.rpc("marquer_envoyee_fiduciaire", { p_ids: ids, p_date: date }));
    },
    async fiduciaireCalcul(reservationId) {
      return verifie(await sb.rpc("fiduciaire_calcul", { p_res: reservationId }));
    },
    // Le prix de vente d'un dossier en devise étrangère, dans la devise de l'entreprise (migration 285). `vu` : ce qui était affiché.
    async fiduciaireVenteConvertie(reservationId, montant, vu = null) {
      return verifie(await sb.rpc("fiduciaire_vente_convertie", { p_res: reservationId, p_montant: montant, p_vu: vu }));
    },
    // Relevés mensuels par partenaire (migration 207). La liste vaut null tant que la migration n'est pas appliquée : l'écran l'explique.
    async relevesListe(entiteId, mois) {
      const { data, error } = await sb.from("fiduciaire_releves").select("*").eq("entite_id", entiteId).eq("mois", `${mois}-01`).order("version", { ascending: false }).limit(1000);
      if (error) {
        if (error.code === "42P01" || error.code === "PGRST205") return null;
        throw new Error(error.message);
      }
      return data;
    },
    async releveLignes(entiteId, mois) {
      return verifie(await sb.rpc("fiduciaire_releve_lignes", { p_entite: entiteId, p_mois: `${mois}-01` })) || [];
    },
    async relevePreparer(entiteId, partenaireCle, mois) {
      return verifie(await sb.rpc("preparer_releve_fiduciaire", { p_entite: entiteId, p_partenaire: partenaireCle, p_mois: `${mois}-01` }));
    },
    async relevesEnvoyer(ids, date) {
      return verifie(await sb.rpc("envoyer_releves_fiduciaire", { p_ids: ids, p_date: date }));
    },
    async releveRetirerEnvoi(id) {
      return verifie(await sb.rpc("retirer_envoi_releve_fiduciaire", { p_id: id }));
    },
    // Une version téléchargée ou partagée ne se réécrit plus (relecture R405-02).
    async releveNoterTelechargement(id) {
      return verifie(await sb.rpc("noter_telechargement_releve_fiduciaire", { p_id: id }));
    },
    // Langue de l'interface de la personne connectée (migration 13). Sans la migration l'appel échoue : l'outil garde alors la langue dans ce navigateur.
    // « Rappel 1 h avant » de la personne connectée (migration 31).
    async definirRappelH1(actif) {
      verifie(await sb.rpc("definir_rappel_h1", { allume: !!actif }));
    },
    // Lot L16 : choisir_ma_langue (migration 237) accepte le thaï ; sans elle, definir_ma_langue (migration 13), français ou anglais.
    async definirMaLangue(code) {
      const r = await sb.rpc("choisir_ma_langue", { l: code });
      if (fonctionAbsente(r.error)) {
        // R421-07 : sans la 237, definir_ma_langue ignorerait « th » sans rien dire ; on le dit au lieu de faire semblant.
        if (code === "th") throw Object.assign(new Error(tr("Le thaï n'est pas encore disponible : la base n'a pas la migration 237. La langue reste celle d'avant.")), { code: "langue_indisponible" });
        return void verifie(await sb.rpc("definir_ma_langue", { l: code }));
      }
      if (r.error && /langue_invalide/.test(r.error.message || "")) throw Object.assign(new Error(r.error.message), { code: "langue_indisponible" });
      verifie(r);
    },
    // Versions précédentes d'un devis ou d'une facture, et dossiers supprimés des 90 derniers jours (migration 15).
    async versionsDocument(docId) {
      return verifie(await sb.from("documents_historique").select("id, archive_le, ligne").eq("document_id", docId).eq("action", "update").order("archive_le", { ascending: false }).limit(30));
    },
    async corbeille(entiteId) {
      return verifie(await sb.from("corbeille").select("id, ligne, supprime_par, supprime_le").eq("entite_id", entiteId).eq("table_name", "dossiers").order("supprime_le", { ascending: false }));
    },
    async restaurerDossier(id) {
      return verifie(await sb.rpc("restaurer_dossier", { p_id: id }));
    },
    // Devis et factures supprimés seuls (sans leur dossier) des 90 derniers jours, et leur restauration avec leurs nets (migration 34).
    async documentsSupprimes(entiteId) {
      return verifie(await sb.rpc("documents_supprimes", { p_entite: entiteId }));
    },
    async restaurerDocument(documentId) {
      return verifie(await sb.rpc("restaurer_document", { p_document: documentId }));
    },
    // Prochain numéro de la séquence annuelle, réservé à l'administratrice (migration 34).
    async lireProchainNumero(entiteId, annee) {
      return verifie(await sb.rpc("lire_prochain_numero", { p_entite: entiteId, p_annee: annee }));
    },
    async fixerProchainNumero(entiteId, annee, prochain) {
      return verifie(await sb.rpc("fixer_prochain_numero", { p_entite: entiteId, p_annee: annee, p_prochain: prochain }));
    },
    // Fusion de deux fiches client en une transaction (migration de fusion) : dossiers déplacés, champs vides remplis, l'autre fiche supprimée.
    // `patch` sert à la démo ; la base calcule elle-même ce qu'elle reprend (même règle que fusionClients).
    async fusionnerClients({ garder, absorbe }) {
      return verifie(await sb.rpc("fusionner_clients", { p_garder: garder, p_absorbe: absorbe }));
    },
    // « Partage ses clients avec » (migration 46), réglé par l'administration générale. La base refuse deux organisations différentes.
    async partagerClients(sourceId, cibleId, actif) {
      if (actif) verifie(await sb.from("partages_clients").upsert({ source_id: sourceId, cible_id: cibleId }, { onConflict: "source_id,cible_id", ignoreDuplicates: true }).select());
      else verifie(await sb.from("partages_clients").delete().eq("source_id", sourceId).eq("cible_id", cibleId).select());
    },
    // Numéro suivant de la séquence annuelle (migration 14). Échoue tant que la migration n'est pas appliquée : l'appelant garde alors son calcul.
    async prochainNumeroRef(entiteId, annee, minimum) {
      return verifie(await sb.rpc("prochain_numero_ref", { p_entite: entiteId, p_annee: annee, p_minimum: minimum }));
    },
    async modifierProfil(userId, patch) {
      verifie(await sb.from("profils").update(patch).eq("user_id", userId).select());
    },
    async donnerAcces(userId, entiteId, roleId) {
      verifie(await sb.from("membres").upsert({ user_id: userId, entite_id: entiteId, role_id: roleId }).select());
    },
    async equipe(entiteId) {
      return verifie(await sb.rpc("equipe_de", { e: entiteId }));
    },
    // Un dossier avec son résumé à jour (après une modification de ses documents ou paiements).
    // La ligne de nets d'une réservation, relue après une écriture : le déclencheur remplir_nets (migration 32) a pu la recalculer.
    // Sans le droit « nets », la base ne renvoie rien.
    async netsReservations(ids) {
      const out = [];
      for (let i = 0; i < ids.length; i += 100) out.push(...(verifie(await sb.from("reservations_nets").select("*").in("reservation_id", ids.slice(i, i + 100))) || []));
      return out;
    },
    // L'état de ces services en base (annulé, payé sur place, dossier annulé), relu avant d'ouvrir la fenêtre « Payer » (refonte D17) : un collègue a pu
    // annuler le service depuis l'affichage. Les droits de la personne s'appliquent comme pour toute lecture.
    async etatReservations(ids) {
      const lignes = [];
      for (let i = 0; i < ids.length; i += 100) lignes.push(...(verifie(await sb.from("reservations").select("id, statut, paye_sur_place, dossier_id").in("id", ids.slice(i, i + 100))) || []));
      const dossiers = [...new Set(lignes.map((x) => x.dossier_id))];
      const annules = new Map();
      for (let i = 0; i < dossiers.length; i += 100) for (const d of verifie(await sb.from("dossiers").select("id, annule").in("id", dossiers.slice(i, i + 100))) || []) annules.set(d.id, !!d.annule);
      return lignes.map((x) => ({ ...x, paye_sur_place: !!x.paye_sur_place, dossier_annule: annules.get(x.dossier_id) === true }));
    },
    async resumeDossier(id) {
      const d = verifie(await sb.from("dossiers").select("*").eq("id", id).maybeSingle());
      if (!d) return null;
      return fusion(d, verifie(await sb.from("dossiers_resume").select("*").eq("dossier_id", id).maybeSingle()));
    },
    async dossierComplet(id) {
      const [dossier, documents, paiements, annexes] = await Promise.all([this.resumeDossier(id), sb.from("documents").select("*").eq("dossier_id", id).order("created_at"), sb.from("paiements").select("*").eq("dossier_id", id).order("date"), this.annexesDossier(id)]);
      return { dossier, documents: await avecNets(verifie(documents)), paiements: verifie(paiements), ...annexes };
    },
    // Documents et paiements de plusieurs dossiers d'un coup (options des services listés), avec les mêmes nets que dossierComplet.
    async documentsDesDossiers(ids) {
      const documents = [];
      const paiements = [];
      for (let i = 0; i < ids.length; i += 50) {
        const lot = ids.slice(i, i + 50);
        const [d, p] = await Promise.all([sb.from("documents").select("*").in("dossier_id", lot).order("created_at"), sb.from("paiements").select("*").in("dossier_id", lot).order("date")]);
        documents.push(...verifie(d));
        paiements.push(...verifie(p));
      }
      return { documents: await avecNets(documents), paiements };
    },
    async documentComplet(docId) {
      const doc = verifie(await sb.from("documents").select("dossier_id").eq("id", docId).maybeSingle());
      return doc ? this.dossierComplet(doc.dossier_id) : null;
    },
    async paiementsPeriode({ entiteId, du, au }) {
      return verifie(await sb.from("paiements").select("*").eq("entite_id", entiteId).gte("date", du).lte("date", au).order("date"));
    },
    // Des paiements précis (le relevé de la fiduciaire) : par identifiant, sans fenêtre de dates qui en oublierait un ancien.
    async paiementsParIds(ids) {
      const out = [];
      for (let i = 0; i < ids.length; i += 100) out.push(...(verifie(await sb.from("paiements").select("*").in("id", ids.slice(i, i + 100))) || []));
      return out;
    },
    async tousDocuments(entiteId) {
      const lignes = [];
      for (let debut = 0; ; debut += PAGE) {
        const page = verifie(await sb.from("documents").select("*").eq("entite_id", entiteId).order("created_at").order("id").range(debut, debut + PAGE - 1));
        lignes.push(...(await avecNets(page)));
        if (page.length < PAGE) return lignes;
      }
    },
    async tousPaiements(entiteId) {
      const lignes = [];
      for (let debut = 0; ; debut += PAGE) {
        const page = verifie(await sb.from("paiements").select("*").eq("entite_id", entiteId).order("date").order("id").range(debut, debut + PAGE - 1));
        lignes.push(...page);
        if (page.length < PAGE) return lignes;
      }
    },
    // Pièces jointes : le fichier va dans le stockage privé, une ligne en garde le nom et le chemin.
    async piecesDossier(dossierId) {
      return verifie(await sb.from("pieces_jointes").select("*").eq("dossier_id", dossierId).order("created_at", { ascending: false }));
    },
    async ajouterPiece({ entiteId, dossierId, fichier }) {
      if (fichier.size > LIMITE_FICHIER) throw new Error(tr("Fichier trop lourd (10 Mo maximum)."));
      const sain = fichier.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_");
      const chemin = `${entiteId}/${dossierId}/${crypto.randomUUID()}-${sain}`;
      const { error } = await sb.storage.from("pieces").upload(chemin, fichier, { contentType: fichier.type || "application/octet-stream" });
      if (error) throw new Error(error.message);
      try {
        return verifie(await sb.from("pieces_jointes").insert({ entite_id: entiteId, dossier_id: dossierId, nom: fichier.name, type: fichier.type, taille: fichier.size, chemin }).select().single());
      } catch (err) {
        await sb.storage.from("pieces").remove([chemin]);
        throw err;
      }
    },
    // Images des entreprises (lot L3, migration 171) : une adresse signée par chemin lisible ; un fichier absent ou refusé n'en a pas
    // (l'écran garde alors le repli). Avant la migration, le bucket n'existe pas : aucune adresse.
    async adressesImages(chemins) {
      const { data, error } = await sb.storage.from(BUCKET_IMAGES).createSignedUrls(chemins, DUREE_SIGNATURE_S);
      if (error || !Array.isArray(data)) return {};
      return Object.fromEntries(data.filter((x) => x && !x.error && x.signedUrl && x.path).map((x) => [x.path, x.signedUrl]));
    },
    async lienPiece(piece) {
      const { data, error } = await sb.storage.from("pieces").createSignedUrl(piece.chemin, 300, { download: piece.nom });
      if (error) throw new Error(error.message);
      return data.signedUrl;
    },
    async supprimerPiece(piece) {
      // Le fichier d'abord : la règle de suppression du stockage exige que la ligne de la pièce existe encore. Dans l'autre ordre, le
      // fichier restait dans le stockage sans que personne ne puisse plus le retrouver.
      const { error } = await sb.storage.from("pieces").remove([piece.chemin]);
      if (error) throw new Error(error.message);
      verifie(await sb.from("pieces_jointes").delete().eq("id", piece.id).select());
    },
    // Tableau analytique : tous les chiffres sont calculés par la base.
    async analyses({ entiteId, du, au, jour }) {
      return verifie(await sb.rpc("tableau_analytique", { e: entiteId, du, au, jour }));
    },
    // Faits des statistiques détaillées (migration 20) : un appel par section, `parties` limite les collections renvoyées.
    async analyseFaits({ entiteId, debut, fin, jour, parties }) {
      return verifie(await sb.rpc("analyse_faits", { e: entiteId, debut, fin, jour, parties: parties || null }));
    },
    // Journal d'activité : les plus récentes d'abord, par pages (le journal peut devenir très long).
    // `depuis` et `jusque` bornent les dates. La suite repart de la dernière ligne lue (instant et numéro) : un import ou une transaction
    // donnent le même instant à plusieurs lignes, l'instant seul en sautait à la coupure d'une page.
    async journal({ entiteId, table, userId, depuis, jusque, avant, avantId, limite = 50 }) {
      let q = sb.from("journal").select("*").eq("entite_id", entiteId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limite);
      if (table) q = q.eq("table_name", table);
      if (userId) q = q.eq("user_id", userId);
      if (depuis) q = q.gte("created_at", depuis);
      if (jusque) q = q.lt("created_at", jusque);
      if (avant) q = avantId == null ? q.lt("created_at", avant) : q.or(`created_at.lt."${avant}",and(created_at.eq."${avant}",id.lt.${Number(avantId)})`);
      const lignes = verifie(await q);
      const noms = new Map((await sb.rpc("equipe_de", { e: entiteId })).data?.map((p) => [p.user_id, p.nom || p.email]) || []);
      return lignes.map((l) => ({ ...l, auteur: noms.get(l.user_id) || null }));
    },
    async retirerAcces(userId, entiteId) {
      verifie(await sb.from("membres").delete().eq("user_id", userId).eq("entite_id", entiteId).select());
    },
    // Remplacement de la base partenaires : les tâches liées à un partenaire, puis les partenaires (la base supprime
    // en cascade prestations, trajets, nets et données privées ; les réservations gardent leur libellé).
    // Toutes les tâches de l'entreprise, terminées depuis longtemps comprises (la mémoire n'en garde qu'une partie) : pour la sauvegarde.
    async toutesTaches(entiteId) {
      const lignes = [];
      for (let debut = 0; ; debut += PAGE) {
        const page = verifie(await sb.from("taches").select("*").eq("entite_id", entiteId).order("created_at").order("id").range(debut, debut + PAGE - 1));
        lignes.push(...page);
        if (page.length < PAGE) return lignes;
      }
    },
    // Remplacement de la base partenaires APRÈS l'import : on retire seulement ce que le fichier ne contient plus (la base supprime en cascade les nets
    // et remet à vide le lien des réservations). `absents` : { partenaires, prestations, trajets } = listes d'identifiants.
    async supprimerAbsents(entiteId, absents) {
      catalogueAChange = true;
      const par = (liste) => Array.from({ length: Math.ceil(liste.length / 100) }, (_, i) => liste.slice(i * 100, i * 100 + 100));
      for (const lot of par(absents.partenaires)) verifie(await sb.from("taches").delete().eq("entite_id", entiteId).in("partenaire_id", lot).select("id"));
      for (const lot of par(absents.trajets)) verifie(await sb.from("trajets").delete().eq("entite_id", entiteId).in("id", lot).select("id"));
      for (const lot of par(absents.prestations)) verifie(await sb.from("prestations").delete().eq("entite_id", entiteId).in("id", lot).select("id"));
      for (const lot of par(absents.partenaires)) verifie(await sb.from("partenaires").delete().eq("entite_id", entiteId).in("id", lot).select("id"));
    },
    async supprimerPartenaires(entiteId) {
      catalogueAChange = true;
      verifie(await sb.from("taches").delete().eq("entite_id", entiteId).not("partenaire_id", "is", null).select("id"));
      verifie(await sb.from("partenaires").delete().eq("entite_id", entiteId).select("id"));
    },
    async importer(tables) {
      catalogueAChange = true;
      // Avant toute écriture : la table des nets est-elle là si la sauvegarde en porte ? Un refus au milieu laisserait la base à moitié importée.
      const separe = await separation();
      if (!separe && (tables.documents || []).some((d) => Object.keys(separerNets(d.contenu).nets).length)) throw new Error(tr("Les prix nets ne peuvent pas être enregistrés : la migration 16 de la base n'est pas appliquée."));
      // Ordre imposé par les clés étrangères.
      for (const t of TABLES) {
        let rows = tables[t] || [];
        // Une sauvegarde porte les nets dans le contenu des documents : à l'import ils vont dans documents_nets, pas dans le contenu.
        const nets = [];
        if (t === "documents") {
          rows = rows.map((d) => {
            const s = separerNets(d.contenu);
            // Les nets sortent du contenu (jamais écrits dedans) ; le contrôle de la table a déjà eu lieu avant la première écriture.
            if (Object.keys(s.nets).length) nets.push({ document_id: d.id, entite_id: d.entite_id, nets: s.nets });
            return { ...d, contenu: s.contenu };
          });
        }
        for (let i = 0; i < rows.length; i += 200) verifie(await sb.from(t).upsert(rows.slice(i, i + 200)).select("id"));
        for (let i = 0; i < nets.length; i += 200) verifie(await sb.from("documents_nets").upsert(nets.slice(i, i + 200)).select("document_id"));
      }
    },
    // ---- Demandes d'essai (migration 194, fonction demande-essai) ------------------------------------------------------------------------------
    // Le formulaire public, sans compte : la fonction ne demande ni jeton ni clé, elle contrôle elle-même l'origine. Panne réseau : null.
    async configEssai() {
      try {
        const rep = await fetch(`${config.SUPABASE_URL}/functions/v1/demande-essai`, { method: "GET", signal: AbortSignal.timeout(15_000) });
        // Une réponse est arrivée sans la configuration (fonction absente, panne) : indisponible, pas « hors ligne » (R393-07).
        const lu = await rep.json().catch(() => null);
        return lu && typeof lu === "object" && "pret" in lu ? lu : { indisponible: true };
      } catch {
        return null;
      }
    },
    async demanderEssai(corps) {
      try {
        const rep = await fetch(`${config.SUPABASE_URL}/functions/v1/demande-essai`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps), signal: AbortSignal.timeout(30_000) });
        return await rep.json().catch(() => ({ erreur: "indisponible" }));
      } catch {
        return null;
      }
    },
    // L'écran de l'éditeur (RLS : est_plateforme()). Un autre compte lit une liste vide.
    async demandesEssai() {
      return verifie(await sb.from("demandes_essai").select("id, cree_le, nom, agence, email, telephone, whatsapp, pays, activite, personnes, message, langue, etat, note, etat_le").order("cree_le", { ascending: false }).limit(500));
    },
    async suivreDemandeEssai(id, champs) {
      const permis = Object.fromEntries(Object.entries(champs).filter(([k]) => k === "etat" || k === "note"));
      return verifie(await sb.from("demandes_essai").update(permis).eq("id", id).select("id, etat, note, etat_le").single());
    },
    async effacerDemandeEssai(id) {
      verifie(await sb.from("demandes_essai").delete().eq("id", id).select("id"));
    },
    async reglagesEssai() {
      return verifie(await sb.from("essai_reglages").select("ouvert, delai_jours, plafond_jour, turnstile_cle_site, turnstile_secret_id, refus_plafond, leurres, compteurs_depuis").maybeSingle());
    },
    async reglerEssai({ ouvert, delai_jours, plafond_jour }) {
      return verifie(await sb.from("essai_reglages").update({ ouvert, delai_jours, plafond_jour }).eq("id", true).select("ouvert, delai_jours, plafond_jour").single());
    },
    async poserTurnstileEssai(cleSite, cle) {
      return verifie(await sb.rpc("essai_poser_turnstile", { p_cle_site: cleSite, p_cle: cle }));
    },
    // ---- Import de tableurs et champs propres (migrations 187 à 189, 29.11.2026) -------------------------------------------------
    // Comme verifie(), mais le code SQL de l'erreur suit (42501 : refus de droit), pour que l'écran dise lequel.
    // Une table ou une fonction pas encore créée (migration pas appliquée) : aucun champ, aucun import (l'écran le dit), rien ne casse.
    // « Mes automatismes » (migration 355) : ce qui a été fait ou écarté. null tant que la migration n'est pas appliquée (l'écran le garde
    // alors sur l'appareil). Par paquets : les clés sont longues et vont dans l'adresse.
    // Lecture bornée par les marques de l'entreprise, jamais par le nombre de réservations : les plus récentes, mille par requête, dix au plus.
    async automatismesFaits(entiteId, cles) {
      if (!cles.length) return [];
      const voulues = new Set(cles);
      const out = [];
      for (let page = 0; page < 10; page++) {
        const { data, error } = await sb.from("automatismes_faits").select("cle, statut").eq("entite_id", entiteId).order("cree_le", { ascending: false }).order("id").range(page * 1000, page * 1000 + 999);
        if (error && (error.code === "42P01" || error.code === "PGRST205")) return null;
        const lot = verifie({ data, error });
        out.push(...lot.filter((x) => voulues.has(x.cle)));
        if (lot.length < 1000) break;
      }
      return out;
    },
    async noterAutomatisme(ligne) {
      const { error } = await sb.from("automatismes_faits").upsert(ligne, { onConflict: "entite_id,cle" });
      if (error && (error.code === "42P01" || error.code === "PGRST205")) return null;
      verifieAvecCode({ data: true, error });
      return true;
    },
    async oublierAutomatisme(entiteId, cle) {
      const { error } = await sb.from("automatismes_faits").delete().eq("entite_id", entiteId).eq("cle", cle);
      if (error && (error.code === "42P01" || error.code === "PGRST205")) return null;
      verifie({ data: true, error });
      return true;
    },
    async champsDefinitions() {
      const { data, error } = await sb.from("champs_definitions").select("*").order("objet").order("ordre").order("libelle");
      if (error && (error.code === "42P01" || error.code === "PGRST205" || /does not exist|Could not find the table/i.test(error.message || ""))) return [];
      return verifie({ data, error });
    },
    async enregistrerChamp(def) {
      const { id, ...valeurs } = def;
      if (id) return verifie(await sb.from("champs_definitions").update(valeurs).eq("id", id).select().single());
      return verifie(await sb.from("champs_definitions").insert(valeurs).select().single());
    },
    async purgerChamp(id) {
      return avecCode(await sb.rpc("purger_champ", { p_id: id }));
    },
    async importCorrespondance(objet) {
      const { data, error } = await sb.from("imports_correspondances").select("correspondance").eq("objet", objet).maybeSingle();
      if (error) return {};
      return (data && data.correspondance) || {};
    },
    async importMemoriser(entiteId, objet, correspondance) {
      avecCode(await sb.rpc("memoriser_correspondance", { p_entite: entiteId, p_objet: objet, p_correspondance: correspondance }));
    },
    async importCommencer({ entiteId, objet, fichier, empreinte, lignes }) {
      return avecCode(await sb.rpc("commencer_import", { p_entite: entiteId, p_objet: objet, p_fichier: fichier, p_empreinte: empreinte, p_lignes: lignes }));
    },
    // Un lot de 500 lignes au plus. `importId` nul : essai (rien n'est écrit). Une coupure remonte avec `reseau` pour être reprise.
    async importLot({ objet, entiteId, importId = null, lignes }) {
      if (objet !== "clients") catalogueAChange = true;
      let rep;
      try {
        rep = await sb.rpc(`importer_${objet}`, { p_entite: entiteId, p_import: importId, p_lignes: lignes });
      } catch (e) {
        throw Object.assign(new Error(e.message || String(e)), { reseau: true });
      }
      if (rep.error && !rep.error.code && /fetch|network/i.test(rep.error.message || "")) throw Object.assign(new Error(rep.error.message), { reseau: true });
      return avecCode(rep);
    },
    async importTerminer(id) {
      return avecCode(await sb.rpc("terminer_import", { p_import: id }));
    },
    async importAnnuler(id, { essai = false } = {}) {
      if (!essai) catalogueAChange = true;
      return avecCode(await sb.rpc("annuler_import", { p_import: id, p_essai: essai }));
    },
    async imports(entiteId) {
      const { data, error } = await sb.from("imports").select("*").eq("entite_id", entiteId).order("created_at", { ascending: false }).limit(20);
      if (error && (error.code === "42P01" || error.code === "PGRST205" || /does not exist|Could not find the table/i.test(error.message || ""))) return null;
      return verifie({ data, error });
    },
    // Lot Administration (migration 230). null : la fonction n'existe pas encore, l'outil garde l'ancien chemin.
    async creerEntreprise({ nom, slug, reglages, roles, catalogue, cle }) {
      const { data, error } = await sb.rpc("creer_entreprise", { p_nom: nom, p_slug: slug, p_reglages: reglages, p_roles: roles, p_catalogue: catalogue || [], p_cle: cle || null });
      if (fonctionAbsente(error)) return null;
      return avecCode({ data, error });
    },
    async invitationsEnAttente() {
      const { data, error } = await sb.rpc("invitations_en_attente");
      if (fonctionAbsente(error)) return null;
      return avecCode({ data, error }) || [];
    },
    // ---- Quota IA par organisation (lot L9, migration 231) ----
    // L'état du mois de son organisation : pourcentage, remise à zéro, demandes ; les dollars seulement pour qui les voit. undefined sans la
    // migration (l'écran garde alors le crédit d'avant), null pour un compte qui n'a rien à voir.
    async quotaIaEtat() {
      const { data, error } = await sb.rpc("quota_ia_etat");
      if (error) return fonctionAbsente(error) ? undefined : verifie({ data, error });
      return data || null;
    },
    // Le journal de l'assistant pour l'écran, coût masqué pour qui ne voit pas les dollars. null sans la migration : l'écran relit le
    // journal comme avant (assistantSuivi).
    async assistantJournalLignes({ entiteIds, depuis }) {
      const { data, error } = await sb.rpc("assistant_journal_lignes", { p_entites: entiteIds, p_depuis: depuis });
      if (error) return fonctionAbsente(error) ? null : verifie({ data, error });
      return data || [];
    },
    // L'éditeur : toutes les organisations, leur quota et leur dépense du mois.
    async quotaIaOrganisations() {
      const { data, error } = await sb.rpc("quota_ia_organisations");
      if (error && fonctionAbsente(error)) return null;
      return verifie({ data, error }) || [];
    },
    // L'éditeur : le crédit du fournisseur d'IA refusé dans les dernières 24 heures ({ credit_epuise_le } ou null).
    async quotaIaFournisseur() {
      const { data, error } = await sb.rpc("quota_ia_fournisseur");
      if (error && fonctionAbsente(error)) return null;
      return verifie({ data, error }) || null;
    },
    async reglerQuotaOrganisation(organisationId, reglage) {
      return verifie(await sb.rpc("regler_quota_organisation", { p_org: organisationId, p_reglage: reglage }));
    },
    // Les derniers réglages de quota (l'éditeur seul les lit), toutes organisations.
    async quotaIaJournal({ limite = 30 } = {}) {
      const { data, error } = await sb.from("quotas_journal").select("id, organisation_id, le, par, avant, apres").order("le", { ascending: false }).limit(limite);
      if (error && (error.code === "42P01" || error.code === "PGRST205")) return [];
      return verifie({ data, error }) || [];
    },
    // ---- Effacer une personne, conservation, départ (migrations 248 et 249) ----
    // { clients, conversations, distincts, noms, saisi, choix, essai, jeton } → l'aperçu ou le reçu, ou { refus }. null sans la migration.
    async effacerPersonne({ clients = [], conversations = [], distincts = [], noms = [], saisi = null, choix = {}, essai = true, jeton = null }) {
      const { data, error } = await sb.rpc("effacer_personne", { p_clients: clients, p_conversations: conversations, p_distincts: distincts, p_essai: essai, p_jeton: jeton, p_noms: noms, p_saisi: saisi, p_choix: choix });
      return fonctionAbsente(error) ? null : avecCode({ data, error });
    },
    // { dossiers, documents } : combien de jours ils se restaurent vraiment. 90 avant la migration 248, ou si la lecture échoue : la durée la plus longue ne fait perdre personne.
    async delaisCorbeille(entiteId) {
      const { data, error } = await sb.rpc("delais_corbeille", { p_entite: entiteId });
      return error ? { dossiers: 90, documents: 90 } : data;
    },
    // Pour la confirmation de suppression : { jours en corbeille, factures: [numéro], releves: [AAAA-MM] } déjà émis pour la fiduciaire. null avant la migration 248.
    async dossierSuppression(dossierId) {
      const { data, error } = await sb.rpc("dossier_suppression", { p_dossier: dossierId });
      return fonctionAbsente(error) ? null : avecCode({ data, error });
    },
    async effacementsFaits() {
      const { data, error } = await sb.rpc("effacements_faits");
      return fonctionAbsente(error) ? null : avecCode({ data, error });
    },
    // Les fichiers effacés en base attendent dans une file que personne ne peut lire. L'API du stockage les efface d'ici, par lots, puis la base vérifie
    // elle-même ce qu'il en reste. S'arrête quand un tour n'avance plus : l'écran le dit et propose de réessayer.
    async viderFichiers(organisationId = null) {
      let effaces = 0;
      for (let tour = 0; tour < 100; tour++) {
        const liste = avecCode(await sb.rpc("fichiers_a_vider", { p_org: organisationId })) || [];
        if (!liste.length) return { effaces, restent: 0 };
        for (const seau of [...new Set(liste.map((f) => f.seau))]) await sb.storage.from(seau).remove(liste.filter((f) => f.seau === seau).map((f) => f.chemin));
        const b = avecCode(await sb.rpc("fichiers_vides", { p_fichiers: liste, p_org: organisationId }));
        effaces += b.effaces;
        if (!b.effaces) return { effaces, restent: b.restent };
      }
      return { effaces, restent: -1 };
    },
    async conservationLire() {
      const { data, error } = await sb.rpc("conservation_lire");
      return fonctionAbsente(error) ? null : avecCode({ data, error });
    },
    async conservationRegler({ durees = {}, active = null }) {
      return avecCode(await sb.rpc("conservation_regler", { p_durees: durees, p_active: active }));
    },
    async fermetureEtat() {
      const { data, error } = await sb.rpc("fermeture_etat");
      return fonctionAbsente(error) ? null : avecCode({ data, error });
    },
    async demanderFermeture(nom) {
      return avecCode(await sb.rpc("demander_fermeture", { p_nom: nom }));
    },
    async annulerFermeture() {
      return avecCode(await sb.rpc("annuler_fermeture"));
    },
    async exportTables() {
      return avecCode(await sb.rpc("export_tables"));
    },
    async exportPage(table, depuis, lignes) {
      return avecCode(await sb.rpc("export_page", { p_table: table, p_depuis: depuis, p_lignes: lignes })) || [];
    },
    async exportFichier(seau, chemin) {
      return avecCode(await sb.storage.from(seau).download(chemin));
    },
    async noterExport(manquants) {
      return avecCode(await sb.rpc("noter_export", { p_manquants: manquants }));
    },
    async effacerOrganisation({ organisation, nom = null, essai = true, jeton = null, sansExport = false }) {
      return avecCode(await sb.rpc("effacer_organisation", { p_org: organisation, p_nom: nom, p_essai: essai, p_jeton: jeton, p_sans_export: sansExport }));
    },
  };
}

// Import de tableurs (29.11.2026) : comme verifie(), le code SQL de l'erreur en plus (42501 : refus de droit).
function avecCode({ data, error }) {
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
}
