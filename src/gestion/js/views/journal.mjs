// Journal d'activité : qui a fait quoi et quand dans l'entreprise active.
import { etat, peut, equipe, entiteActive, moduleActif, modeExcursions, modeTaxi } from "../etat.mjs";
import { h, vider, icone } from "../ui.mjs";
import { vide } from "./commun.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { normaliser } from "../mobile-calc.mjs";
import { valeurJournal, bornesJournal, cibleJournal } from "../journal-calc.mjs";
import { contexteOrg } from "../contexte-org.mjs";
// Mots de l'outil gardés en base par le journal (type de document, rôle créé avec l'entreprise, portée, droits) : traduits par leur clé (FI-14).
import { libelleJournal, porteeJournal, droitsJournal } from "../coque-calc.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";
import { chargerFeuille } from "./liste-filtrable.mjs";

const OBJETS = { dossiers: N_("le dossier"), clients: N_("le client"), documents: N_("le document"), paiements: N_("le paiement"), catalogue: N_("l'entrée du catalogue"), reglages: N_("les réglages"), roles: N_("le rôle"), membres: N_("l'accès de"), taches: N_("la tâche"), pieces_jointes: N_("la pièce jointe"), reservations: N_("la réservation"), reservations_nets: N_("le net ou la commission de"), partenaires: N_("le partenaire"), prestations: N_("la prestation"), trajets: N_("le trajet") };
const VERBES = { insert: N_("a créé"), update: N_("a modifié"), delete: N_("a supprimé") };
const CHAMPS = { bandeau: N_("le titre"), accepte_le: N_("la date d'acceptation"), annule: N_("l'annulation"), date_depart: N_("la date de début"), date_retour: N_("la date de fin"), client_id: N_("le client"), responsable_id: N_("le responsable"), notes: N_("les notes"), contenu: N_("le contenu"), date_emission: N_("la date d'émission"), envoye_le: N_("la date d'envoi"), montant: N_("le montant"), date: N_("la date"), moyen: N_("le moyen de paiement"), nom: N_("le nom"), prenom: N_("le prénom"), adresse: N_("l'adresse"), telephone: N_("le téléphone"), email: N_("l'e-mail"), prix: N_("le prix"), libelle: N_("le libellé"), actif: N_("l'état actif"), permissions: N_("les droits"), portee: N_("la portée"), role_id: N_("le rôle"), titre: N_("le titre"), echeance: N_("l'échéance"), assignee_id: N_("la personne en charge"), fait: N_("l'état de la tâche"),
  // Réservations, partenaires, prestations, trajets, nets et commissions (17.11.2026, audit n° 78).
  date_service: N_("la date du service"), heure_pickup: N_("l'heure de pickup"), lieu_pickup: N_("le lieu de pickup"), personnes: N_("les personnes"), statut: N_("le statut"), montant_vente: N_("le prix de vente"), reference_partenaire: N_("la référence du partenaire"), details: N_("les détails du voucher"), partenaire_id: N_("le partenaire"), prestation_id: N_("la prestation"), trajet_id: N_("le trajet"), paye_sur_place: N_("le paiement sur place"),
  net_prevu: N_("le net prévu"), net_paye: N_("le net payé"), paye_le: N_("la date de paiement"), paye_moyen: N_("le moyen du paiement au partenaire"), paye_note: N_("la référence du paiement au partenaire"), paye_lot: N_("le lot du paiement au partenaire"), paye_versements: N_("les versements au partenaire"), paye_liens: N_("les sorties de banque rattachées au paiement"), commission_prevue: N_("la commission prévue"), commission_recue: N_("la commission reçue"), commission_recue_le: N_("la date de la commission"),
  commission_avant_correction: N_("la commission avant correction"), commission_apres_correction: N_("la commission posée par la correction"), commission_soldee_par_correction: N_("le solde par correction"), prix_avant_correction: N_("le prix avant correction"), commission_corrigee_le: N_("la date de correction"), commission_corrigee_motif: N_("le motif de correction"), commission_corrigee_note: N_("la note de correction"), commission_prevue_auto: N_("la commission calculée"), commission_partenaire: N_("la commission annoncée par le partenaire"), commission_partenaire_le: N_("la date d'annonce du partenaire"),
  prix_vente: N_("le prix de vente"), prix_adulte: N_("le prix adulte"), prix_enfant: N_("le prix enfant"), famille: N_("la famille"), groupe: N_("le groupe"), unite: N_("l'unité"), sur_place: N_("le frais réglé sur place"), de: N_("le départ"), vers: N_("l'arrivée"), depart: N_("l'heure de départ"), arrivee: N_("l'heure d'arrivée"), duree: N_("la durée"), mode: N_("le mode"), contact: N_("les coordonnées"), contrat: N_("le contrat"), regles: N_("les règles"), categorie: N_("la catégorie"), role: N_("le rôle du partenaire"), description: N_("la description"), apporteur_id: N_("l'apporteur") };

// Les valeurs en mots : noms des prestations, partenaires, trajets, clients et personnes, jamais un identifiant brut (contrôle du 17.11.2026, D13).
const PERSONNES = new Map();
const valeur = (v, cle) => (cle === "portee" && porteeJournal(v)) || (cle === "permissions" && droitsJournal(v)) || valeurJournal(cle, v, { prestations: etat.db.prestations, trajets: etat.db.trajets, partenaires: etat.db.partenaires, clients: etat.db.clients, personnes: PERSONNES });

// Un accès sans nom au journal (migration 244 : jamais l'adresse) : la personne se retrouve dans l'équipe d'aujourd'hui, tant qu'elle en fait partie.
const nomLigne = (l) => (l.libelle ? libelleJournal(l.table_name, l.libelle) : l.table_name === "membres" ? PERSONNES.get(String(l.cible || "").split(":")[1]) || "" : "");

function detail(l) {
  const entrees = Object.entries(l.details || {});
  if (!entrees.length) return null;
  return h(
    "ul",
    { class: "journal-detail" },
    // Sans valeurs avant et après : « Changement : les droits ». Un participe collé au champ s'accordait mal (« Les droits modifié »).
    entrees.map(([k, v]) => {
      const nom = CHAMPS[k] ? tr(CHAMPS[k]) : k;
      return h("li", null, v && typeof v === "object" ? tr("{champ} : {avant} → {apres}", { champ: nom.replace(/^./, (c) => c.toUpperCase()), avant: valeur(v.avant, k), apres: valeur(v.apres, k) }) : tr("Changement : {champ}", { champ: nom }));
    })
  );
}

const TABLES = [["", N_("Tout")], ["dossiers", N_("Dossiers")], ["clients", N_("Clients")], ["documents", N_("Devis et factures")], ["paiements", N_("Paiements")], ["reservations", N_("Réservations")], ["reservations_nets", N_("Nets et commissions")], ["partenaires", N_("Partenaires")], ["prestations", N_("Prestations")], ["trajets", N_("Trajets")], ["catalogue", N_("Catalogue")], ["reglages", N_("Réglages")], ["roles", N_("Rôles")], ["membres", N_("Accès")], ["taches", N_("Tâches")], ["pieces_jointes", N_("Pièces jointes")]];
const PARTENAIRES = ["reservations", "partenaires", "prestations", "trajets"];

// Les sujets de l'entreprise ouverte : Secret n'a que des factures, Taxi aucun document client (le prix de la course reste interne),
// le catalogue de devis seulement là où il est actif, les réservations et les partenaires là où le module partenaires l'est,
// les nets et commissions seulement avec le droit de les voir (la base ne les montre pas aux autres).
function tablesProposees() {
  const visible = (v) => (v === "catalogue" ? moduleActif("catalogue") : v === "documents" ? !modeTaxi() : PARTENAIRES.includes(v) ? moduleActif("partenaires") : v === "reservations_nets" ? moduleActif("partenaires") && peut("partenaires.nets") : true);
  return TABLES.filter(([v]) => visible(v)).map(([v, l]) => [v, v === "documents" && modeExcursions() ? N_("Factures") : l]);
}

// Les choix gardés par entreprise tant que l'outil reste ouvert : revenir du dossier qu'on vient d'ouvrir retrouve la même recherche,
// au même endroit.
const memoire = new Map();
const PAS = 50;
// Une recherche lit le journal par paquets jusqu'à ce plafond ; au-delà, les dates permettent d'aller chercher plus loin.
const PAQUET = 500;
export const PLAFOND_RECHERCHE = 5000;

const quandLigne = (iso) => new Date(iso).toLocaleString(localeActive(), { dateStyle: "short", timeStyle: "short", timeZone: contexteOrg().fuseau });
const OUVRIR = { dossier: N_("Ouvrir le dossier"), course: N_("Ouvrir la course"), client: N_("Ouvrir le client"), partenaire: N_("Ouvrir le partenaire") };

export function vueJournal() {
  chargerFeuillePilotage();
  chargerFeuille("liste-filtrable", "css/liste-filtrable.css");
  if (!peut("journal.voir")) return vide(tr("Accès réservé"), tr("Le journal d'activité est réservé aux personnes qui en ont le droit."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  const entiteId = etat.entiteId;
  const filtres = memoire.get(entiteId) || memoire.set(entiteId, { table: "", userId: "", du: "", au: "", q: "", montrees: PAS, retourY: null }).get(entiteId);
  if (!tablesProposees().some(([v]) => v === filtres.table)) filtres.table = "";
  const liste = h("div", { class: "journal" });
  const plus = h("p", { class: "plus" });
  const pied = h("p", { class: "liste-pied", "aria-live": "polite", hidden: true });
  // Les lignes lues dans la base, des plus récentes aux plus anciennes. `complet` : il n'y en a pas d'autres pour ces filtres.
  let lues = [];
  let complet = false;
  let enLecture = false;
  let erreur = "";
  let generation = 0;
  let file = Promise.resolve();
  let affiche = false;
  const q = h("input", { id: "jr-q", type: "search", placeholder: tr("Texte, personne, nom"), autocomplete: "off", enterkeyhint: "search", value: filtres.q, oninput: (e) => ((filtres.q = e.target.value), (filtres.montrees = PAS), afficher(), completer()) });
  const texteLigne = (l) => normaliser([l.auteur, VERBES[l.action] ? tr(VERBES[l.action]) : l.action, OBJETS[l.table_name] ? tr(OBJETS[l.table_name]) : l.table_name, nomLigne(l), ...Object.keys(l.details || {}).map((k) => (CHAMPS[k] ? tr(CHAMPS[k]) : k))].filter(Boolean).join(" "));
  const mots = () => normaliser(filtres.q).split(/\s+/).filter(Boolean);
  const trouvees = () => {
    const m = mots();
    return m.length ? lues.filter((l) => { const t = l._texte || (l._texte = texteLigne(l)); return m.every((x) => t.includes(x)); }) : lues;
  };
  const contexteCibles = () => ({ dossiers: etat.db.dossiers, clients: etat.db.clients, partenaires: etat.db.partenaires, reservations: etat.db.reservations || [], nets: etat.db.reservations_nets || [], taches: etat.db.taches || [], clientsLisibles: peut("clients.lire"), partenairesLisibles: peut("partenaires.lire") && moduleActif("partenaires") });
  const noeudLigne = (l, ctx) => {
    const cible = cibleJournal(l, ctx);
    const contenu = [
      h("time", { datetime: l.created_at }, quandLigne(l.created_at)),
      h("div", null, h("p", null, h("strong", null, l.auteur || tr("Une personne")), ` ${VERBES[l.action] ? tr(VERBES[l.action]) : l.action} ${OBJETS[l.table_name] ? tr(OBJETS[l.table_name]) : l.table_name}`, nomLigne(l) ? h("strong", null, ` ${nomLigne(l)}`) : null), detail(l), cible ? h("span", { class: "journal-ouvrir" }, tr(OUVRIR[cible.type === "dossier" && modeTaxi() ? "course" : cible.type]), icone("chevron-droite", 16)) : null),
    ];
    // Toute la ligne s'ouvre : au téléphone, viser un mot dans une phrase se rate.
    // Ouverte dans un nouvel onglet, la liste ne bouge pas : rien à retenir.
    return cible ? h("a", { class: "journal-ligne", href: `#/${cible.type}/${cible.id}`, onclick: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && (filtres.retourY = window.scrollY) }, contenu) : h("div", { class: "journal-ligne" }, contenu);
  };
  const dates = () => bornesJournal(filtres.du, filtres.au, contexteOrg());
  const datesInversees = () => !!(filtres.du && filtres.au && filtres.du > filtres.au);

  function afficher() {
    const m = mots();
    const visibles = trouvees();
    const ctx = contexteCibles();
    vider(liste);
    vider(plus);
    pied.hidden = true;
    if (datesInversees()) return void liste.append(h("p", { class: "vide-court", role: "alert" }, tr("La date « Du » est après la date « Au ».")));
    // Une lecture en échec n'efface pas les lignes déjà lues : le message vient sous elles.
    const echec = () => h("div", { class: "vide-court", role: "alert" }, h("p", null, tr("Le journal n'a pas pu être lu. {message}", { message: erreur })), h("button", { type: "button", class: "secondaire", onclick: () => completer() }, tr("Réessayer")));
    if (erreur && !visibles.length) return void liste.append(echec());
    if (!visibles.length) {
      if (enLecture || (!lues.length && !complet)) liste.append(h("p", { class: "vide-court", role: "status" }, m.length && lues.length ? tr("Recherche en cours, {n} lignes lues…", { n: lues.length }) : tr("Chargement…")));
      else if (m.length) liste.append(h("div", { class: "vide-court" }, h("p", null, complet ? tr("Aucune ligne ne correspond à « {recherche} ».", { recherche: filtres.q.trim() }) : tr("Aucune des {n} lignes les plus récentes ne correspond à « {recherche} ». Choisissez des dates pour chercher plus loin.", { n: lues.length, recherche: filtres.q.trim() })), h("button", { type: "button", class: "secondaire", onclick: () => ((q.value = filtres.q = ""), afficher()) }, tr("Effacer la recherche"))));
      else liste.append(h("p", { class: "vide-court" }, tr("Rien à afficher pour ces filtres.")));
      return;
    }
    liste.append(...visibles.slice(0, filtres.montrees).map((l) => noeudLigne(l, ctx)));
    // Le pied dit ce qui est affiché, et sur quoi la recherche a porté.
    const affichees = Math.min(visibles.length, filtres.montrees);
    pied.hidden = false;
    pied.replaceChildren(
      h(
        "span",
        null,
        !m.length
          ? pluriel(affichees, N_("{n} ligne affichée"), N_("{n} lignes affichées"))
          : enLecture
            ? tr("Recherche en cours, {n} lignes lues…", { n: lues.length })
            : complet
              ? pluriel(visibles.length, N_("{n} ligne trouvée"), N_("{n} lignes trouvées"))
              : tr("{n} trouvées parmi les {total} lignes les plus récentes. Choisissez des dates pour chercher plus loin.", { n: visibles.length, total: lues.length })
      )
    );
    if (erreur) plus.append(echec());
    else if (visibles.length > filtres.montrees || (!complet && !m.length)) plus.append(h("button", { class: "secondaire", type: "button", onclick: () => ((filtres.montrees += PAS), completer()) }, tr("Afficher plus")));
  }

  // Un paquet de plus, à la suite de la dernière ligne lue. Une réponse arrivée après un changement de filtre est jetée.
  const lire = async (jeton, taille) => {
    const derniere = lues[lues.length - 1];
    const { depuis, jusque } = dates();
    const lignes = await etat.store.journal({ entiteId, table: filtres.table, userId: filtres.userId, depuis, jusque, avant: derniere && derniere.created_at, avantId: derniere && derniere.id, limite: taille });
    if (jeton !== generation) return;
    lues = lues.concat(lignes);
    complet = lignes.length < taille;
  };
  // Lit ce qu'il manque : assez de lignes pour l'écran, ou tout le journal des filtres quand on y cherche quelque chose. Un seul à la fois.
  const completer = () => {
    const jeton = generation;
    file = file.then(async () => {
      erreur = "";
      // Écran quitté : la lecture s'arrête là.
      const quitte = () => (liste.isConnected ? ((affiche = true), false) : affiche);
      const manque = () => jeton === generation && !quitte() && !complet && !datesInversees() && (mots().length ? lues.length < PLAFOND_RECHERCHE : lues.length < filtres.montrees);
      try {
        while (manque()) {
          enLecture = true;
          afficher();
          await lire(jeton, mots().length ? PAQUET : PAS);
        }
      } catch (err) {
        console.warn(err);
        if (jeton === generation) erreur = err.message || String(err);
      }
      if (jeton !== generation) return;
      enLecture = false;
      afficher();
      // Retour d'une fiche ouverte d'ici : la liste reprend où elle était.
      if (filtres.retourY !== null && liste.isConnected) {
        window.scrollTo(0, filtres.retourY);
        filtres.retourY = null;
      }
    });
    return file;
  };
  const repartir = () => {
    generation++;
    lues = [];
    complet = false;
    erreur = "";
    enLecture = false;
    file = Promise.resolve();
    afficher();
    return completer();
  };
  const filtrer = (cle, valeur) => ((filtres[cle] = valeur), (filtres.montrees = PAS), (filtres.retourY = null), repartir(), majDates());

  const selTable = h("select", { id: "jr-table", onchange: (e) => filtrer("table", e.target.value) }, tablesProposees().map(([v, l]) => h("option", { value: v }, tr(l))));
  selTable.value = filtres.table;
  const selPersonne = h("select", { id: "jr-user", onchange: (e) => filtrer("userId", e.target.value) }, h("option", { value: "" }, tr("Tout le monde")));
  const champDate = (cle, id) => h("input", { id, type: "date", value: filtres[cle], onchange: (e) => filtrer(cle, e.target.value) });
  const du = champDate("du", "jr-du");
  const au = champDate("au", "jr-au");
  const effacerDates = h("button", { type: "button", class: "lien jr-effacer", onclick: () => ((du.value = au.value = filtres.du = filtres.au = ""), filtrer("au", "")) }, tr("Effacer les dates"));
  const majDates = () => (effacerDates.hidden = !filtres.du && !filtres.au);
  majDates();
  equipe()
    .then((gens) => {
      gens.forEach((p) => {
        PERSONNES.set(p.user_id, p.nom || p.email);
        selPersonne.append(h("option", { value: p.user_id }, p.nom || p.email));
      });
      selPersonne.value = filtres.userId;
      if (selPersonne.value !== filtres.userId) selPersonne.value = filtres.userId = "";
    })
    .catch((err) => console.warn(err))
    .finally(repartir);

  const champ = (id, libelle, controle) => h("div", { class: "champ" }, h("label", { for: id }, libelle), controle);
  return h(
    "div",
    { "data-titre": tr("Journal d'activité"), class: "pil-ecran" },
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Journal d'activité")), h("p", { class: "sous" }, entiteActive().nom))),
    h("p", { class: "aide" }, tr("Le journal garde la trace des créations, modifications et suppressions. Il ne peut être ni modifié ni vidé. Le contenu des réglages (coordonnées bancaires) n'y est jamais recopié.")),
    h("div", { class: "barre-outils" }, h("div", { class: "grille-form filtres journal-filtres" }, champ("jr-table", tr("Sujet"), selTable), champ("jr-user", tr("Personne"), selPersonne), champ("jr-du", tr("Du"), du), champ("jr-au", tr("Au"), au), champ("jr-q", tr("Rechercher"), q)), effacerDates),
    liste,
    pied,
    plus
  );
}
