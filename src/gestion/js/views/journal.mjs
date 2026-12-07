// Journal d'activité : qui a fait quoi et quand dans l'entreprise active.
import { etat, peut, equipe, entiteActive, moduleActif, modeExcursions, modeTaxi } from "../etat.mjs";
import { h, vider } from "../ui.mjs";
import { vide } from "./commun.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { normaliser } from "../mobile-calc.mjs";
import { valeurJournal } from "../journal-calc.mjs";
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
      return h("li", null, v && typeof v === "object" ? `${nom.replace(/^./, (c) => c.toUpperCase())}: ${valeur(v.avant, k)} → ${valeur(v.apres, k)}` : tr("Changement : {champ}", { champ: nom }));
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

export function vueJournal() {
  chargerFeuillePilotage();
  chargerFeuille("liste-filtrable", "css/liste-filtrable.css");
  if (!peut("journal.voir")) return vide(tr("Accès réservé"), tr("Le journal d'activité est réservé aux personnes qui en ont le droit."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  const liste = h("div", { class: "journal" });
  const plus = h("p", { class: "plus" });
  const pied = h("p", { class: "liste-pied", "aria-live": "polite", hidden: true });
  const filtres = { table: "", userId: "" };
  let derniere = null;
  // Les lignes chargées (50 par 50, depuis la base) : la recherche porte sur elles, pas sur tout le journal. Le sujet et la personne, eux, filtrent côté base.
  let chargees = [];
  const q = h("input", { id: "jr-q", type: "search", placeholder: tr("Texte, personne, nom"), autocomplete: "off", enterkeyhint: "search", oninput: () => afficher() });
  const texteLigne = (l) => normaliser([l.auteur, VERBES[l.action] ? tr(VERBES[l.action]) : l.action, OBJETS[l.table_name] ? tr(OBJETS[l.table_name]) : l.table_name, nomLigne(l), ...Object.keys(l.details || {}).map((k) => (CHAMPS[k] ? tr(CHAMPS[k]) : k))].filter(Boolean).join(" "));
  const noeudLigne = (l) =>
    h(
      "div",
      { class: "journal-ligne" },
      h("time", { datetime: l.created_at }, new Date(l.created_at).toLocaleString(localeActive(), { dateStyle: "short", timeStyle: "short" })),
      h("div", null, h("p", null, h("strong", null, l.auteur || tr("Une personne")), ` ${VERBES[l.action] ? tr(VERBES[l.action]) : l.action} ${OBJETS[l.table_name] ? tr(OBJETS[l.table_name]) : l.table_name}`, nomLigne(l) ? h("strong", null, ` ${nomLigne(l)}`) : null), detail(l))
    );
  function afficher() {
    const mots = normaliser(q.value).split(/\s+/).filter(Boolean);
    const visibles = mots.length ? chargees.filter((l) => { const t = l._texte || (l._texte = texteLigne(l)); return mots.every((m) => t.includes(m)); }) : chargees;
    vider(liste);
    if (!visibles.length) {
      liste.append(
        chargees.length
          ? h("div", { class: "vide-court" }, h("p", null, tr("Aucune des {n} lignes chargées ne correspond à « {recherche} ».", { n: chargees.length, recherche: q.value.trim() })), plusEnCours ? h("p", { class: "aide" }, tr("Le journal se lit 50 lignes à la fois : affichez-en plus, ou changez le sujet ou la personne.")) : null, h("button", { type: "button", class: "secondaire", onclick: () => ((q.value = ""), afficher()) }, tr("Effacer la recherche")))
          : h("p", { class: "vide-court" }, tr("Rien à afficher pour ces filtres."))
      );
    } else liste.append(...visibles.map(noeudLigne));
    // Le pied compte ce qui est affiché, et dit sur quoi la recherche a porté.
    pied.hidden = !chargees.length;
    pied.replaceChildren(h("span", null, mots.length ? tr("{n} sur {total} lignes chargées", { n: visibles.length, total: chargees.length }) : pluriel(chargees.length, N_("{n} ligne chargée"), N_("{n} lignes chargées"))));
  }
  let plusEnCours = false;
  let generation = 0;

  const charger = async (reinitialiser) => {
    if (reinitialiser) {
      derniere = null;
      chargees = [];
      vider(plus);
      afficher();
    }
    // Une réponse arrivée après un autre changement de filtre ne s'ajoute pas aux lignes du nouveau.
    const jeton = reinitialiser ? ++generation : generation;
    const lignes = await etat.store.journal({ entiteId: etat.entiteId, table: filtres.table, userId: filtres.userId, avant: derniere, limite: 50 });
    if (jeton !== generation) return;
    for (const l of lignes) {
      chargees.push(l);
      derniere = l.created_at;
    }
    plusEnCours = lignes.length === 50;
    afficher();
    vider(plus);
    if (lignes.length === 50) plus.append(h("button", { class: "secondaire", type: "button", onclick: () => charger(false) }, tr("Afficher plus")));
  };

  const selTable = h("select", { id: "jr-table", onchange: (e) => ((filtres.table = e.target.value), charger(true)) }, tablesProposees().map(([v, l]) => h("option", { value: v }, tr(l))));
  const selPersonne = h("select", { id: "jr-user", onchange: (e) => ((filtres.userId = e.target.value), charger(true)) }, h("option", { value: "" }, tr("Tout le monde")));
  equipe()
    .then((gens) =>
      gens.forEach((p) => {
        PERSONNES.set(p.user_id, p.nom || p.email);
        selPersonne.append(h("option", { value: p.user_id }, p.nom || p.email));
      })
    )
    .finally(() => charger(true));

  return h(
    "div",
    { "data-titre": tr("Journal d'activité"), class: "pil-ecran" },
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Journal d'activité")), h("p", { class: "sous" }, entiteActive().nom))),
    h("p", { class: "aide" }, tr("Le journal garde la trace des créations, modifications et suppressions. Il ne peut être ni modifié ni vidé. Le contenu des réglages (coordonnées bancaires) n'y est jamais recopié.")),
    h("div", { class: "barre-outils" }, h("div", { class: "grille-form filtres" }, h("div", { class: "champ" }, h("label", { for: "jr-table" }, tr("Sujet")), selTable), h("div", { class: "champ" }, h("label", { for: "jr-user" }, tr("Personne")), selPersonne), h("div", { class: "champ" }, h("label", { for: "jr-q" }, tr("Chercher dans les lignes chargées")), q))),
    liste,
    pied,
    plus
  );
}
