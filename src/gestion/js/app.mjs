import { init, etat, CLE_RETOUR_COMPTA, optionPrise, appliquerWhatsApp, choisirLangue, recharger, synchroniser, entitesAccessibles, entiteActive, changerEntite, estAdmin, estSuperAdmin, roleActif, peut, permissionsDe, droitsWhatsAppEnBase, voitToutDans, resumes, nomClient, naviguer, nomPartenaire, entitesAnalysables, moduleActif, modeExcursions, modeTaxi, ecranVoucherSeul, travaillerPourVoucher, clientsProposes, clientEtranger, etiquetteClient } from "./etat.mjs";
import { MODULES, moduleDeLEcran, moduleDeLAdresse } from "./modules.mjs";
import { CLE_HORS_LIGNE } from "./feuille-hors-ligne-lecture.mjs";
import { h, vider, toast, modal, icone, saisie, squelette, purgerBrouillons, confirmer, auDessusDesBarres } from "./ui.mjs";
import { libelleStatut, formatMontant, formatDate, aujourdhui } from "./calc.mjs";
import { sousTitreDossier, listeClientsPlateforme } from "./views/commun.mjs";
import { mesTaches } from "./views/taches.mjs";
import { retirerALaDeconnexion } from "./rappels.mjs";
import { aTraiter } from "./demarrage-calc.mjs";
import { ecranDeLecture, TABLES_EN_DIRECT, momentDeRecharger, nouvellesDemandes } from "./direct-calc.mjs";
import { suivreSaisies, champsModifies, curseurDansUnChamp, nouvelEcran, ecranTouche } from "./saisie.mjs";
import { tr, N_, pluriel, LANGUES, LANGUES_PERSONNE, langueActive, langueChoisie, enThai } from "./i18n.mjs";
import { boiteDefile, finDefilement } from "./tableaux-calc.mjs";
import { reglagesFid } from "./fiduciaire-calc.mjs";
import { accesDeLaPersonne, questionsConnues } from "./comptabilite-personne.mjs";
import { agentActif, quand } from "./agent-calc.mjs";
import { bandeauCredit } from "./views/bandeau-credit.mjs";
import { bandeauSauvegarde } from "./views/bandeau-sauvegarde.mjs";
import { lecteurWhatsApp, badgeWhatsApp, TABLES_WHATSAPP } from "./whatsapp-calc.mjs";
import { CLE_RETOUR_ENTITE, entrepriseAAfficher } from "./whatsapp-relie-calc.mjs";
import { ATTENTE_WHATSAPP_MS, intervalleRepli, signatureWhatsApp, directCoupe } from "./direct-reprise-calc.mjs";
import { lireEvenement, planMessages } from "./whatsapp-direct-calc.mjs";
import { peutVoirReleves } from "./releves-calc.mjs";
// Signaler (lot du 06.12.2026) : pose window.G_SIGNALER, la feuille et les écrans se chargent à la demande (retours-porte.mjs).
import { demarrerRetours, arreterRetours } from "./retours-porte.mjs";
// Coque (lot du 30.11.2026) : squelette, menu, écrans ouverts par leur adresse, focus au retour.
import { SQUELETTE_DELAI_MS, SQUELETTE_MIN_MS, dureeMs, resteSquelette, ouvertureEcran, messageFermeture, messageIntrouvable, descripteurFocus, ongletsBarre, partagerMenu, parentDe } from "./coque-calc.mjs";
// Pastille de l'onglet Assistant (PR 372, vague 2) : réponses finies pendant qu'on était ailleurs, de la visite ou de la base (migration 143).
import { pastilleAssistant, ecouterPastille, chargerPastille } from "./agent-envois.mjs";
import { marqueUnifiee } from "./espace-unifie-calc.mjs";
// Les entreprises dont la pastille compte (R372-02) : l'active, et l'autre de Secret et Taxi quand l'active en est une.
const entitesPastille = () => {
  const active = entitesAccessibles().find((x) => x.id === etat.entiteId);
  return marqueUnifiee(active) ? entitesAccessibles().filter((x) => x.id === etat.entiteId || (marqueUnifiee(x) && x.organisation_id === active.organisation_id)).map((x) => x.id) : [etat.entiteId];
};

// Chaque écran se charge à sa première visite.
const vers = (charge, nom) => Object.assign(async (...args) => (await charge())[nom](...args), { charge });
// L'accueil aussi (02.12.2026) : il pèse près de la moitié du code de l'ouverture, et les données peuvent partir sans lui. Son code arrive pendant
// la lecture de la base. Le module gardé évite une image de retard quand on y revient.
let accueil = null;
// Il arrivait avant avec le code du départ : une coupure au mauvais moment ne doit pas laisser l'ouverture sans lui. Un second essai après une seconde ;
// s'il échoue aussi (un navigateur peut garder l'échec d'un import), la page se recharge d'elle-même ou le propose (rechargerSiFichierDisparu, afficher).
const importerAccueil = () => import("./views/dashboard.mjs");
const chargerAccueil = () => importerAccueil().catch(() => new Promise((f) => setTimeout(f, 1000)).then(importerAccueil)).then((m) => (accueil = m));
if (/^#?\/?$/.test(location.hash)) chargerAccueil().catch(() => {});
const ROUTES = [
  [/^#\/reservations(?:\?.*)?$/, "reservations", vers(() => import("./views/reservations.mjs"), "vueReservations")],
  [/^#\/reservation\/([\w-]+)(?:\?.*)?$/, "reservation", vers(() => import("./views/reservation-rappel.mjs"), "vueReservation")],
  [/^#\/temps-trajets$/, "temps-trajets", vers(() => import("./views/temps-trajets.mjs"), "vueTempsTrajets")],
  [/^#\/agent(?:\/([\w-]+))?$/, "agent", vers(() => import("./views/agent.mjs"), "vueAgent")],
  [/^#\/messages$/, "messages", vers(() => import("./views/messages.mjs"), "vueMessages")],
  // Comptabilité : un écran pour toutes les entreprises ; les anciennes adresses de ses onglets l'ouvrent aussi.
  [/^#\/comptabilite(?:[/?].*)?$/, "comptabilite", vers(() => import("./views/comptabilite.mjs"), "vueComptabilite")],
  [/^#\/(?:banque|encaisser|du|fiduciaire(?:\/releves(?:\/\d{4}-\d{2}(?:\/[^/?]+)?)?)?)(?:\?.*)?$/, "comptabilite", vers(() => import("./views/comptabilite.mjs"), "vueComptabilite")],
  [/^#\/salaires(?:\/([\w-]+))?(?:\/([\w-]+))?(?:\?.*)?$/, "salaires", vers(() => import("./views/salaires.mjs"), "vueSalaires")],
  [/^#\/demandes(?:\?.*)?$/, "demandes", vers(() => import("./views/demandes-site.mjs"), "vueDemandesSite")],
  [/^#\/whatsapp(?:\?.*)?$/, "whatsapp", vers(() => import("./views/whatsapp.mjs"), "vueWhatsApp")],
  [/^#\/bandeau$/, "bandeau", vers(() => import("./views/bandeau-site.mjs"), "vueBandeauSite")],
  [/^#\/a-verifier$/, "a-verifier", vers(() => import("./views/a-verifier.mjs"), "vueAVerifier")],
  [/^#\/partenaires$/, "partenaires", vers(() => import("./views/partenaires.mjs"), "listePartenaires")],
  [/^#\/partenaire\/([\w-]+)(?:\?.*)?$/, "partenaires", vers(() => import("./views/partenaires.mjs"), "fichePartenaire")],
  [/^#\/tarifs(?:\?.*)?$/, "tarifs", vers(() => import("./views/tarifs.mjs"), "vueTarifs")],
  [/^#\/trajets(?:\?.*)?$/, "trajets", vers(() => import("./views/trajets.mjs"), "vueTrajets")],
  [/^#\/regles$/, "regles", vers(() => import("./views/regles.mjs"), "vueRegles")],
  // Retours (lot Signaler) : Mes retours, Ce que l'outil note, et pour l'éditeur seul Boîte et Usage.
  [/^#\/retours(?:\/([\w-]+))?(?:\?.*)?$/, "retours", vers(() => import("./views/retours.mjs"), "vueRetours")],
  [/^#?\/?$/, "tableau", Object.assign(() => (accueil ? accueil.tableauDeBord() : chargerAccueil().then((m) => m.tableauDeBord())), { charge: chargerAccueil })],
  [/^#\/dossiers(?:\?.*)?$/, "dossiers", vers(() => import("./views/dossiers.mjs"), "listeDossiers")],
  [/^#\/dossiers\/nouveau(?:\?.*)?$/, "dossiers", vers(() => import("./views/dossiers.mjs"), "nouveauDossier")],
  [/^#\/dossier\/([\w-]+)(?:\?.*)?$/, "dossiers", vers(() => import("./views/dossier.mjs"), "ficheDossier")],
  [/^#\/doc\/([\w-]+)$/, "dossiers", vers(() => import("./views/editeur.mjs"), "editeur")],
  [/^#\/clients$/, "clients", vers(() => import("./views/clients.mjs"), "listeClients")],
  [/^#\/client\/([\w-]+)$/, "clients", vers(() => import("./views/clients.mjs"), "ficheClient")],
  [/^#\/catalogue$/, "catalogue", vers(() => import("./views/catalogue.mjs"), "catalogue")],
  [/^#\/reglages$/, "reglages", vers(() => import("./views/reglages.mjs"), "vueReglages")],
  [/^#\/assistant(?:\?.*)?$/, "reglages", vers(() => import("./views/assistant-suivi.mjs"), "vueAssistantSuivi")],
  [/^#\/memoire(?:\?.*)?$/, "reglages", vers(() => import("./views/memoire.mjs"), "vueMemoire")],
  [/^#\/admin$/, "admin", vers(() => import("./views/admin.mjs"), "vueAdmin")],
  [/^#\/journal$/, "journal", vers(() => import("./views/journal.mjs"), "vueJournal")],
  [/^#\/analyses(?:\/([a-z]+))?(?:\?.*)?$/, "analyses", vers(() => import("./views/analyses.mjs"), "vueAnalyses")],
  [/^#\/groupe$/, "groupe", vers(() => import("./views/groupe.mjs"), "vueGroupe")],
  [/^#\/taches$/, "taches", vers(() => import("./views/taches.mjs"), "vueTaches")],
  [/^#\/soir$/, "soir", vers(() => import("./views/point-soir.mjs"), "vuePointSoir")],
  // Feuille du jour en écran, comme la maquette D (07.12.2026) ; Réservations l'ouvre encore en fenêtre.
  [/^#\/feuille$/, "feuille", vers(() => import("./views/feuille-jour.mjs"), "vueFeuilleDuJour")],
  [/^#\/composants$/, "composants", vers(() => import("./views/composants.mjs"), "vueComposants")],
  // Import de tableurs et champs de l'agence (29.11.2026, constats AU-02 et AU-07).
  [/^#\/import\b(?:\?.*)?$/, "import", vers(() => import("./views/import.mjs"), "vueImport")],
  [/^#\/champs$/, "champs", vers(() => import("./views/champs.mjs"), "vueChamps")],
];

// Le code d'un écran pas encore ouvert demande un aller-retour ou plus : au-delà de 150 ms, l'écran passe par un squelette d'au moins 400 ms. Deux
// avances (02.12.2026), sans rien afficher ni lire dans la base, jamais en mode économie de données ni hors connexion :
//   1. un lien touché ou survolé charge l'écran qu'il ouvre ;
//   2. dès l'accueil affiché, les écrans ouverts chaque jour arrivent l'un après l'autre, une fois par
//      version publiée. Leurs fichiers sont d'abord téléchargés dans le cache, et l'écran n'est importé que s'ils y sont tous : un navigateur peut garder
//      l'échec d'un import, et une coupure pendant cette avance empêcherait ensuite l'écran de s'ouvrir. La liste est posée dans la page par le build
//      (regrouper-gestion.cjs) ; sans elle (sources, prévisualisation), il ne se passe rien.
const lignePermet = () => navigator.onLine !== false && !(navigator.connection && navigator.connection.saveData);
for (const type of ["pointerdown", "pointerover"]) document.addEventListener(type, (e) => {
  if (type === "pointerover" && e.pointerType !== "mouse") return;
  const a = e.target && e.target.closest && e.target.closest('a[href^="#/"]');
  if (!a || !lignePermet()) return;
  const route = ROUTES.find(([re]) => re.test(a.getAttribute("href")));
  if (route && route[2].charge) route[2].charge().catch(() => {});
}, { capture: true, passive: true });
let ouvertures = 0;
function avancerEcransDesOnglets() {
  if (!lignePermet() || !etat.session || !etat.db || ecranVoucherSeul()) return;
  let fichiers = {};
  try {
    fichiers = JSON.parse(document.querySelector('meta[name="gestion-ecrans"]').content);
  } catch {
    return;
  }
  // Les plus légers et les plus ouverts d'abord : la liste des dossiers (14 Ko), la fiche, puis les onglets du téléphone dans leur ordre.
  const ADRESSES = { tableau: "#/", agent: "#/agent", dossier: "#/dossier/x" };
  // La feuille Dire (ouverte depuis la barre, y compris hors connexion), puis WhatsApp, passé dans « Plus » avec la refonte.
  const suite = [...new Set(["dossiers", "dossier", "reservations", "clients", ...ongletsMobiles(), "dire", "plus", ...(whatsappVisible() ? ["whatsapp"] : [])])].filter((cle) => fichiers[cle]);
  const lus = new Set();
  // Télécharger ne coûte rien au processeur : dès l'accueil affiché, quatre fichiers à la fois. Lire le code, si : seulement quand la page est au repos.
  const repos = () => new Promise((f) => (window.requestIdleCallback ? window.requestIdleCallback(f, { timeout: 5000 }) : setTimeout(f, 300)));
  const libre = async () => {
    // Un écran demandé passe devant : rien d'autre ne part pendant qu'il s'ouvre.
    while (ouvertures) await new Promise((f) => setTimeout(f, 200));
    return document.visibilityState === "visible" && lignePermet();
  };
  const suivant = async () => {
    for (const cle of suite) {
      const manquants = fichiers[cle].filter((f) => !lus.has(f));
      while (manquants.length) {
        if (!(await libre())) return;
        // Une panne ou un fichier disparu (nouvelle version en ligne) arrête l'avance.
        const lot = manquants.splice(0, 4);
        const reponses = await Promise.all(lot.map((f) => fetch(f).then(async (r) => (await r.blob(), r.ok))));
        if (!reponses.every(Boolean)) return;
        lot.forEach((f) => lus.add(f));
      }
      await repos();
      if (!(await libre())) return;
      if (cle === "dire") {
        await chargerDire();
        continue;
      }
      // La feuille « Plus » (coque-plus.mjs, refonte fidèle du 07.12.2026) : gardée pour s'ouvrir hors connexion.
      if (cle === "plus") {
        await import("./coque-plus.mjs");
        continue;
      }
      const route = ROUTES.find(([re]) => re.test(ADRESSES[cle] || `#/${cle}`));
      await route[2].charge();
    }
  };
  suivant().catch(() => {});
}

const racine = document.getElementById("app");
let derniereVue = null;

// Choix de la langue de l'interface : français ou anglais, retenu pour le compte (voir choisirLangue).
// Une personne connectée choisit aussi le thaï (lot L16, R421-05) ; l'écran de connexion et l'essai gardent le français et l'anglais.
// Le bouton coché suit la langue choisie (thaï compris), pas la langue des textes.
function selecteurLangue(apres) {
  const langues = etat.session && etat.moi ? LANGUES_PERSONNE : LANGUES;
  return h(
    "div",
    { class: "langues", role: "group", "aria-label": "Langue / Language" },
    langues.map((l) =>
      h(
        "button",
        {
          type: "button",
          lang: l.code,
          class: "langue",
          "aria-pressed": l.code === langueChoisie() ? "true" : "false",
          onclick: async () => {
            if (l.code === langueChoisie()) return;
            if (apres) apres();
            try {
              await choisirLangue(l.code);
            } catch (err) {
              toast(err.message, true);
            }
            afficher();
          },
        },
        l.nom
      )
    )
  );
}

function vueConnexion() {
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Se connecter"));
  const email = h("input", { id: "email", type: "email", required: true, autocomplete: "username" });
  const mdp = h("input", { id: "mdp", type: "password", required: true, autocomplete: "current-password" });
  const form = h(
    "form",
    {
      class: "connexion-form",
      onsubmit: async (e) => {
        e.preventDefault();
        erreur.textContent = "";
        bouton.disabled = true;
        bouton.textContent = tr("Connexion…");
        try {
          await etat.store.connecter(email.value.trim(), mdp.value);
          etat.session = await etat.store.session();
          // Rechargement complet après la connexion : le temps réel (WhatsApp compris) et son repli ne se branchent qu'au démarrage, avec
          // une session. Sans lui, la boîte WhatsApp ne se mettait plus à jour qu'une fois par minute, sans rien dire (audit I9).
          if (etat.store.ecouterWhatsApp) return void location.reload();
          await recharger();
          afficher();
        } catch (err) {
          erreur.textContent = err.message;
          bouton.disabled = false;
          bouton.textContent = tr("Se connecter");
        }
      },
    },
    h("div", { class: "champ" }, h("label", { for: "email" }, tr("Adresse e-mail")), email),
    h("div", { class: "champ" }, h("label", { for: "mdp" }, tr("Mot de passe")), mdp),
    erreur,
    bouton,
    // Mot de passe oublié (audit n° 2) : un e-mail, ou un lien que l'administration de l'agence crée dans Administration.
    h("button", { class: "lien", type: "button", onclick: async () => (await import("./views/compte.mjs")).ouvrirMotDePasseOublie(email.value.trim()) }, tr("Mot de passe oublié ?"))
  );
  // « Demander un essai » (MR-01, migration 194) : lisible sans compte, visible de tous.
  const essai = h("p", { class: "aide connexion-essai" }, tr("Votre agence n'utilise pas encore Gestion ?"), " ", h("a", { href: "#/essai", style: "white-space:nowrap;display:inline-flex;align-items:center;min-height:var(--cible)" }, tr("Demander un essai")));
  // Lien d'invitation ou de mot de passe expiré, ou déjà utilisé : on le dit au lieu d'un écran de connexion muet.
  const lienPerime = etat.retour.erreur
    ? h("p", { class: "bandeau-info", role: "alert" }, etat.retour.erreur === "expire" ? tr("Ce lien a expiré ou a déjà servi. Demandez-en un nouveau à l'administration de votre agence, ou utilisez « Mot de passe oublié ».") : tr("Ce lien n'a pas pu être utilisé. Demandez-en un nouveau à l'administration de votre agence, ou utilisez « Mot de passe oublié »."))
    : null;
  // Dit une fois : après une connexion puis une déconnexion, l'écran ne parle plus de ce lien.
  etat.retour = { ...etat.retour, erreur: null };
  // Le titre d'abord, le choix de la langue sous le formulaire (audit mobile n° 40 : il flottait seul au-dessus du titre).
  return h("div", { class: "connexion" }, h("h1", null, tr("Gestion")), h("p", { class: "sous" }, tr("Dossiers, réservations et paiements.")), lienPerime, form, essai, selecteurLangue());
}

// `ou` : la barre où il s'affiche (« menu », « haut », « simple »). Les deux sélecteurs (barre latérale et barre du haut) sont dans la page
// en même temps : chacun son identifiant, sinon `#entite` désigne celui qui est caché sur téléphone.
function selecteurEntite(ou) {
  const liste = entitesAccessibles();
  if (liste.length < 2) return liste.length ? h("p", { class: "entite-nom" }, liste[0].nom) : null;
  const sel = h("select", { id: `entite-${ou}`, "aria-label": tr("Entreprise"), onchange: async (e) => {
    // Réglages modifiés et pas enregistrés : on demande avant de changer d'entreprise (le formulaire appartient à l'entreprise ouverte).
    if (!(await peutQuitter())) return void (e.target.value = etat.entiteId);
    changerEntite(e.target.value);
  } }, liste.map((e) => h("option", { value: e.id }, e.nom)));
  sel.value = etat.entiteId;
  return h("div", { class: "entite-choix" }, sel);
}

function bandeauDemo() {
  const s = etat.store;
  const sel = h(
    "select",
    {
      id: "demo-utilisateur",
      "aria-label": tr("Se connecter en tant que"),
      onchange: async (e) => {
        s.changerUtilisateurDemo(e.target.value);
        etat.session = await s.session();
        await recharger();
        location.hash = "#/";
        afficher();
      },
    },
    s.utilisateursDemo().map((u) => h("option", { value: u.id }, u.plateforme ? tr("{nom} (aucune donnée de client)", { nom: u.nom }) : u.client ? tr("{nom} ({organisation}, nouveau client)", { nom: u.nom, organisation: u.organisation }) : u.super_admin ? tr("{nom} (voit tout)", { nom: u.nom }) : u.nom))
  );
  sel.value = s.utilisateurDemo();
  return h(
    "div",
    { class: "bandeau-demo" },
    h("span", null, tr("Mode démonstration : clients fictifs, données dans ce navigateur.")),
    h("label", { class: "demo-choix" }, tr("Utilisateur : "), sel),
    h(
      "button",
      {
        class: "lien",
        type: "button",
        onclick: async () => {
          await s.reinitialiser();
          etat.session = await s.session();
          await recharger();
          location.hash = "#/";
          afficher();
          toast(tr("Démo réinitialisée."));
        },
      },
      tr("Repartir de zéro")
    )
  );
}

// Le site public (migration 30) : modules « Demandes du site » et « Bandeau du site », dans une entreprise qui publie sur le site
// (entites.publie_site, Secret et Taxi chez Zwald), pour qui voit tous les dossiers.
// Le badge compte les demandes à traiter : elles arrivent avec une notification, le chiffre reste jusqu'à la réponse.
// Règle commune aux deux écrans du site : lire les dossiers et les voir tous (comme la base : lit_demandes_site).
const voitLeSite = () => peut("dossiers.lire") && voitToutActif();
const siteVisible = () => moduleActif("demandes_site") && voitLeSite();
// Le bandeau du site public ne se change qu'avec « Modifier les réglages » (Jérémy, 17.11.2026 : Mook ne change pas les bandeaux ; migration 40).
const bandeauVisible = () => moduleActif("bandeau_site") && voitLeSite() && peut("dossiers.ecrire") && peut("reglages.ecrire");
// Boîte WhatsApp (migrations 58 et 59) : le numéro de Nani, pour Secret et Taxi. Seulement pour un administrateur de l'entreprise ouverte qui voit
// toute l'entreprise (comme whatsapp_admin), jamais pour l'écran « Nouveau voucher » seul (Mook). Le badge compte les conversations qui
// attendent : des messages non lus ou une réponse prête à copier.
const whatsappVisible = () => moduleActif("whatsapp") && !!etat.brut && etat.brut.whatsapp_disponible === true && lecteurWhatsApp({ droitsEnBase: droitsWhatsAppEnBase(), entite: entiteActive(), superAdmin: estSuperAdmin(), permissions: permissionsDe(etat.entiteId), voitTout: voitToutActif(), voucherSeul: ecranVoucherSeul() });
function voitToutActif() {
  if (estSuperAdmin()) return true;
  const m = etat.brut.membres.find((x) => x.user_id === etat.session.id && x.entite_id === etat.entiteId);
  const r = m && etat.brut.roles.find((x) => x.id === m.role_id);
  return !!r && r.portee === "toute";
}

// « Ce que l'Assistant a fait » (contrat du 06.12.2026 entre la Coque et le lot Assistant) : l'écran est #/agent/historique, écrit par le lot
// Assistant, qui pose window.G_ASSISTANT_HISTORIQUE = { href: "#/agent/historique" }. L'entrée paraît seulement quand cet objet existe ; « Assistant »
// (#/agent) reste dans « Plus » dans tous les cas. Lu à chaque ouverture de « Plus » (ouvrirPlus refait la liste).
const ADRESSE_HISTORIQUE = "#/agent/historique";
const historiqueAssistant = () => typeof window !== "undefined" && !!window.G_ASSISTANT_HISTORIQUE && window.G_ASSISTANT_HISTORIQUE.href === ADRESSE_HISTORIQUE;
// Écrans ouverts à la personne connectée, groupés comme dans la barre latérale.
function ecrans() {
  const ajd = aujourdhui();
  const enRetard = mesTaches().filter((t) => t.echeance && t.echeance <= ajd).length;
  const si = (ok, item) => (ok ? [item] : []);
  const demandes = siteVisible() ? aTraiter(etat.db.demandes_site || []).length : 0;
  const whatsapp = whatsappVisible() ? badgeWhatsApp(etat.brut.whatsapp_conversations || [], etat.brut.whatsapp_propositions || []) : 0;
  return [
    { titre: tr("Opérations"), items: [{ href: "#/", libelle: tr("Aujourd'hui"), cle: "tableau", icone: "calendrier" }, ...si(moduleActif("reservations"), { href: "#/reservations", libelle: tr("Réservations"), cle: "reservations", icone: "reservations" }), ...si(moduleActif("reservations"), { href: "#/soir", libelle: tr("Point du soir"), cle: "soir", icone: "lune" }), { href: "#/taches", libelle: tr("Tâches"), cle: "taches", icone: "taches", badge: enRetard }, ...si(whatsappVisible(), { href: "#/whatsapp", libelle: tr("WhatsApp"), cle: "whatsapp", icone: "whatsapp", badge: whatsapp, badgeLibelle: tr("{badge} à traiter", { badge: whatsapp }) }), ...si(moduleActif("messages"), { href: "#/messages", libelle: tr("Messages types"), cle: "messages", icone: "messages" })] },
    { titre: tr("Site"), items: [...si(siteVisible(), { href: "#/demandes", libelle: tr("Demandes du site"), cle: "demandes", icone: "messages", badge: demandes, badgeLibelle: tr("{badge} à traiter", { badge: demandes }) }), ...si(bandeauVisible(), { href: "#/bandeau", libelle: tr("Bandeau du site"), cle: "bandeau", icone: "alerte" })] },
    { titre: tr("Ventes"), items: [...si(agentVisible(), { href: "#/agent", libelle: tr("Assistant"), cle: "agent", icone: "assistant", badge: pastilleAssistant(undefined, { entites: entitesPastille() }), badgeLibelle: tr("{badge} réponses à lire", { badge: pastilleAssistant(undefined, { entites: entitesPastille() }) }) }), ...si(agentVisible() && historiqueAssistant(), { href: ADRESSE_HISTORIQUE, libelle: tr("Ce que l'Assistant a fait"), cle: "agent-historique", icone: "historique" }), { href: "#/dossiers", libelle: modeTaxi() ? tr("Courses") : tr("Dossiers"), cle: "dossiers", icone: "dossiers", badge: demandes, badgeLibelle: tr("{badge} à traiter", { badge: demandes }) }, { href: "#/clients", libelle: tr("Clients"), cle: "clients", icone: "clients" }, ...si(moduleActif("catalogue"), { href: "#/catalogue", libelle: tr("Catalogue"), cle: "catalogue", icone: "catalogue" })] },
    {
      // « Prestataires » : le groupe ne porte plus le nom de sa première entrée (FI-10, « Partners » deux fois).
      titre: tr("Prestataires"),
      items: si(peut("partenaires.lire") && moduleActif("partenaires"), null).length
        ? [
            { href: "#/partenaires", libelle: tr("Partenaires"), cle: "partenaires", icone: "partenaires" },
            { href: "#/tarifs", libelle: tr("Tarifs"), cle: "tarifs", icone: "tarifs" },
            // Modules « Trajets et règles » et « Dû aux partenaires » : excursions seulement (Taxi n'a ni horaires de bateaux ni dû, tout se paie au chauffeur).
            ...si(moduleActif("trajets"), { href: "#/trajets", libelle: tr("Trajets"), cle: "trajets", icone: "bateau" }),
            ...si(moduleActif("trajets"), { href: "#/regles", libelle: tr("Règles"), cle: "regles", icone: "regles" }),
            // Temps de trajet de référence : ce que l'assistant lit d'abord pour calculer un pickup (Taxi compris, qui n'a pas le module Trajets).
            ...si(agentVisible(), { href: "#/temps-trajets", libelle: tr("Temps de trajet"), cle: "temps-trajets", icone: "horloge" }),
          ]
        : [],
    },
    // Finances : la Comptabilité de toutes les entreprises (banque, fiduciaire, relevés, à encaisser, dû), et le module Salaires, éteint par défaut.
    { titre: tr("Finances"), items: [...si(comptaAuMenu(), { href: "#/comptabilite", libelle: tr("Argent"), cle: "comptabilite", icone: "argent", badge: questionsConnues(), badgeLibelle: tr("{badge} à traiter", { badge: questionsConnues() }) }), ...si(salairesAuMenu(), { href: "#/salaires", libelle: tr("Salaires"), cle: "salaires", icone: "du" })] },
    {
      // « Pilotage » : l'entrée « Administration » (administratrice générale) ne répète plus le titre de son groupe (FI-10).
      titre: tr("Pilotage"),
      items: [
        ...si(peut("analytics.voir") && peut("finances.voir"), { href: "#/analyses", libelle: tr("Statistiques"), cle: "analyses", icone: "analyses" }),
        ...si(entitesAnalysables().length > 1, { href: "#/groupe", libelle: tr("Vue d'ensemble"), cle: "groupe", icone: "groupe" }),
        ...si(peut("partenaires.ecrire") || peut("dossiers.ecrire") || peut("clients.ecrire"), { href: "#/a-verifier", libelle: tr("À vérifier"), cle: "a-verifier", icone: "regles" }),
        ...si(peut("journal.voir"), { href: "#/journal", libelle: tr("Journal"), cle: "journal", icone: "journal" }),
        { href: "#/retours", libelle: tr("Mes retours"), cle: "retours", icone: "drapeau" },
        { href: "#/retours/notes", libelle: tr("Ce que l'outil note"), cle: "retours-notes", icone: "doc" },
        ...si(estAdmin(), { href: "#/reglages", libelle: tr("Réglages"), cle: "reglages", icone: "reglages" }),
        ...si(peut("clients.ecrire") || (peut("partenaires.ecrire") && moduleActif("partenaires")), { href: "#/import", libelle: tr("Importer"), cle: "import", icone: "telecharger" }),
        ...si(estSuperAdmin(), { href: "#/champs", libelle: tr("Champs de l'agence"), cle: "champs", icone: "crayon" }),
        ...si(estSuperAdmin(), { href: "#/admin", libelle: tr("Administration"), cle: "admin", icone: "admin" }),
      ],
    },
  ].filter((s) => s.items.length);
}
// Barre du bas du téléphone (refonte de la coque, 06.12.2026, maquette D validée) : Aujourd'hui, Dossiers, Dire au centre, Argent, Plus.
// Sans droit de voir l'argent (aucun accès comptable), Clients prend la place d'Argent. L'Assistant (conversations), WhatsApp, Réservations
// et le reste passent dans « Plus » ; « Nouveau dossier » vit dans la feuille Dire (dire.mjs).
// `ongletsMobiles` : les clés d'écran qui ont leur onglet (Dire et Plus n'en sont pas), pour « Plus », les badges et l'avance des écrans.
const agentVisible = () => agentActif(etat.db && etat.db.reglages) && peut("partenaires.lire") && peut("dossiers.ecrire");
const voitArgent = () => comptaAuMenu();
// « Qui doit encore payer ? » de la feuille Dire : seulement avec l'onglet À encaisser dans l'entreprise ouverte.
const voitEncaisser = () => accesDeLaPersonne().some((x) => x.id === etat.entiteId && (x.onglets || []).includes("encaisser"));
const CLE_ECRAN_ONGLET = { tableau: "tableau", dossiers: "dossiers", argent: "comptabilite", clients: "clients" };
const ongletsMobiles = () => ongletsBarre({ voitArgent: voitArgent() }).map((o) => CLE_ECRAN_ONGLET[o]).filter(Boolean);
const tousEcrans = () => ecrans().flatMap((s) => s.items);

const lienEcran = (e, apres) => h("a", { href: e.href, "data-cle": e.cle, class: "lien-ecran", onclick: apres }, icone(e.icone, 20), h("span", null, e.libelle), e.badge ? h("span", { class: "badge", "aria-label": e.badgeLibelle || tr("{badge} en retard", { badge: e.badge }) }, e.badge) : null);
const sections = (liste, apres) => liste.map((s) => h("div", { class: "menu-section" }, h("p", { class: "menu-section-titre" }, s.titre), h("ul", null, s.items.map((e) => h("li", null, lienEcran(e, apres))))));

async function deconnecter() {
  purgerBrouillons();
  arreterRetours();
  await retirerALaDeconnexion(etat.store);
  await etat.store.deconnecter();
  etat.session = null;
  etat.brut = null;
  etat.db = null;
  afficher();
}

// Le nom en bas du menu ouvre « Mon compte » (langue, mot de passe, appareils), pour tout le monde (audit n° 3).
const ouvrirMonCompte = async (apres) => {
  if (apres) apres();
  (await import("./views/compte.mjs")).ouvrirCompte({ deconnecter: etat.store.mode === "supabase" ? deconnecter : null, apresLangue: afficher });
};
function blocCompte(apres) {
  const nom = etat.moi.nom || etat.session.email;
  const initiales = nom.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((s) => s.charAt(0).toUpperCase()).join("");
  return h("button", { class: "compte", type: "button", title: [nom, roleActif()].filter(Boolean).join(", "), "aria-label": tr("Mon compte : {nom}", { nom }), onclick: () => ouvrirMonCompte(apres) }, h("span", { class: "avatar", "aria-hidden": "true" }, initiales), h("span", { class: "compte-texte" }, h("strong", null, nom), roleActif() ? h("span", null, roleActif()) : null));
}
// Dans la feuille « Plus » (téléphone), les outils portent leur libellé en clair à côté de l'icône (audit mobile n° 26).
const outil = (apres, ic, libelle, onclick, classe = "", titre = libelle) => h("button", { class: [apres ? "secondaire outil-libelle" : "bouton-icone secondaire", classe].filter(Boolean).join(" "), type: "button", onclick, "aria-label": apres ? null : libelle, title: titre }, icone(ic), apres ? h("span", null, libelle) : null);
const outilsCompte = (apres) => [
  // La cloche s'ouvre aussi en démonstration : on y règle son « Rappel 1 h avant » (les notifications, elles, demandent la vraie base).
  // Seulement pour l'administratrice de l'entreprise ouverte : la fonction n'envoie les rappels qu'à elle (Jérémy, 17.11.2026).
  estAdmin() ? outil(apres, "cloche", tr("Rappels"), async () => (apres && apres(), (await import("./views/rappels.mjs")).ouvrirRappels())) : null,
  // Les raccourcis clavier n'ont pas de sens sur un écran tactile sans clavier : le bouton n'y apparaît pas.
  // Sur ordinateur, l'infobulle rappelle la touche qui ouvre l'aide (relecture de la PR 363).
  outil(apres, "clavier", tr("Raccourcis clavier"), () => (apres && apres(), ouvrirAide()), "seulement-clavier", apres ? tr("Raccourcis clavier") : tr("Raccourcis clavier (?)")),
  etat.store.mode === "supabase" ? outil(apres, "deconnexion", tr("Se déconnecter"), deconnecter) : null,
];

// Ordinateur : barre latérale avec les écrans par section, la recherche et le compte.
// Logo de l'entreprise dans la coque : toujours un <img> (caché sans logo), pour que majLogosCoque le remette à jour quand l'adresse
// signée du Storage arrive après le premier rendu (signerImages, etat.mjs). La coque n'est pas refaite pour autant : l'écran ouvert garde
// sa saisie.
const logoCoque = (classe) => {
  const logo = etat.db.reglages.apparence.logo;
  return h("img", { class: classe, src: logo || null, alt: "", hidden: !logo, "data-logo-coque": true });
};
function majLogosCoque() {
  const logo = etat.db && etat.db.reglages.apparence.logo;
  for (const img of document.querySelectorAll("img[data-logo-coque]")) {
    if (logo && img.getAttribute("src") !== logo) img.setAttribute("src", logo);
    img.hidden = !logo;
  }
}
if (typeof window !== "undefined") window.addEventListener("gestion:images", majLogosCoque);

// Repères (FI-04) : l'en-tête (marque, entreprise, recherche) est la bannière de la page, les écrans sont la navigation nommée ; le compte
// reste à part, sous la navigation. La barre latérale garde sa mise en page (.menu, colonne).
function menu() {
  return h(
    "div",
    { class: "menu" },
    h(
      "header",
      { class: "menu-tete" },
      h("a", { class: "marque", href: "#/" }, logoCoque(null), h("span", null, tr("Gestion"))),
      selecteurEntite("menu"),
      h("button", { class: "recherche-bouton", type: "button", onclick: ouvrirRecherche }, icone("recherche", 18), h("span", null, tr("Rechercher")), h("kbd", null, "/")),
      // Refonte de la coque (06.12.2026) : le bouton du haut de la colonne ouvre la feuille Dire (texte en vrac, raccourcis, nouveau dossier).
      h("button", { class: "principal bouton-dire-colonne", type: "button", "data-dire": "", "aria-haspopup": "dialog", "data-lecture": "", onclick: () => ouvrirDireDepuis() }, icone("dire", 20), h("span", null, tr("Dire ou coller")))
    ),
    h("nav", { class: "menu-ecrans", "aria-label": tr("Navigation principale") }, ...navLaterale()),
    h("div", { class: "menu-bas" }, blocCompte(), languesCourtes())
  );
}

// Barre latérale fidèle à la maquette D (07.12.2026) : les écrans de tous les jours, un trait, Réglages, puis « Plus » qui se déplie sur le reste
// (ouvert d'office quand l'écran affiché y est, retenu pour l'onglet). Les outils du compte (rappels, raccourcis, déconnexion) sont au bas de « Plus ».
const CLE_PLUS_OUVERT = "gestion-menu-plus";
const menuPartage = () => partagerMenu(ecrans(), { agence: !modeExcursions() && !modeTaxi() });
function navLaterale() {
  const { principales, reglages, autres } = menuPartage();
  const liste = (l) => h("ul", { class: "menu-liste" }, l.map((e) => h("li", null, lienEcran(e))));
  const plus = h(
    "details",
    { class: "menu-plus", open: lireSession(CLE_PLUS_OUVERT) === "1" || null, ontoggle: (e) => ecrireSession(CLE_PLUS_OUVERT, e.target.open ? "1" : "") },
    h("summary", { class: "lien-ecran" }, icone("menu", 20), h("span", null, tr("Plus")), icone("chevron", 16)),
    sections(autres),
    h("div", { class: "menu-outils" }, outilsCompte())
  );
  return [liste(principales), h("hr", { class: "menu-trait" }), reglages ? liste([reglages]) : null, plus].filter(Boolean);
}
// La langue au bas de la barre, comme la maquette : un lien vers l'autre langue (français ou anglais) ; le thaï se choisit dans Mon compte.
function languesCourtes() {
  const autre = LANGUES.find((l) => l.code !== (langueChoisie() === "en" ? "en" : "fr") && ["fr", "en"].includes(l.code));
  if (!autre) return null;
  return h("button", { type: "button", class: "lien langue-courte", lang: autre.code, onclick: async () => { try { await choisirLangue(autre.code); } catch (err) { toast(err.message, true); } afficher(); } }, autre.nom);
}

// Téléphone : l'entreprise et la recherche en haut, la barre du bas (barreOnglets).
function barreHaut() {
  return h("header", { class: "barre-haut" }, logoCoque("barre-logo"), selecteurEntite("haut"), h("div", { class: "barre-haut-action", id: "barre-haut-action" }), h("button", { class: "bouton-icone lien", type: "button", onclick: ouvrirRecherche, "aria-label": tr("Rechercher") }, icone("recherche", 22)));
}

// Contrat entre écrans (refonte fidèle, 07.12.2026) : window.G_COQUE.actionHaut(noeud) pose un geste de l'écran dans la barre du haut du
// téléphone, entre l'entreprise et la recherche (« Feuille du jour » d'Aujourd'hui) ; vidé à chaque changement d'écran. Un écran qui a sa
// propre barre du haut au téléphone (fiche dossier : retour, précédent, suivant, menu) porte data-tete-propre sur sa racine : la coque cache
// alors la sienne (app.css).
if (typeof window !== "undefined") {
  window.G_COQUE = {
    actionHaut(noeud) {
      const place = document.getElementById("barre-haut-action");
      if (place) place.replaceChildren(...(noeud ? [noeud] : []));
    },
  };
}

function barreOnglets() {
  const tous = tousEcrans();
  const onglet = (ic, contenu) => h("span", { class: "onglet-icone" }, icone(ic, 22), contenu);
  const onglets = ongletsMobiles();
  const badgePlus = tous.filter((e) => !onglets.includes(e.cle)).reduce((n, e) => n + (e.badge || 0), 0);
  // L'argent garde l'écran Comptabilité, sous le nom court de la barre.
  const LIBELLES = { comptabilite: N_("Argent") };
  const lien = (cle) => {
    const e = tous.find((x) => x.cle === cle);
    if (!e) return null;
    return h("li", null, h("a", { href: e.href, "data-cle": e.cle, class: "onglet" }, onglet(e.icone, e.badge ? h("span", { class: "badge", "aria-label": e.badgeLibelle || null }, e.badge) : null), h("span", null, LIBELLES[cle] ? tr(LIBELLES[cle]) : e.libelle)));
  };
  return h(
    "nav",
    { class: "barre-onglets", "aria-label": tr("Navigation principale") },
    h(
      "ul",
      null,
      ongletsBarre({ voitArgent: voitArgent() }).map((o) =>
        o === "dire"
          ? h("li", { class: "onglet-dire" }, h("button", { type: "button", class: "onglet bouton-dire", "data-dire": "", "aria-haspopup": "dialog", onclick: () => ouvrirDireDepuis() }, onglet("dire"), h("span", null, tr("Dire"))))
          : o === "plus"
            ? h("li", null, h("button", { type: "button", class: "onglet", "data-cle": "plus", onpointerdown: () => import("./coque-plus.mjs").catch(() => {}), onclick: ouvrirPlus }, onglet("menu", badgePlus ? h("span", { class: "badge" }, badgePlus) : null), h("span", null, tr("Plus"))))
            : lien(CLE_ECRAN_ONGLET[o])
      )
    )
  );
}

// D'où vient une fiche dossier (refonte fidèle, 07.12.2026) : un écran qui ne pose pas lui-même son origine (colonne « À faire », fiche client, Argent…)
// la reçoit ici, au toucher d'un lien vers une fiche : son titre, son adresse, l'ordre des dossiers qu'il montre. La fiche en tire « ‹ » et ses flèches.
// La forme est celle de fiche-origine.mjs (même clé), écrite ici sans importer le module : il ne pèse pas sur le premier écran.
const ID_FICHE = /^#\/dossier\/([\w-]+)/;
document.addEventListener("click", (e) => {
  const a = e.target && e.target.closest && e.target.closest('#principal a[href^="#/dossier/"]');
  const m = a && ID_FICHE.exec(a.getAttribute("href"));
  const ecran = document.querySelector("#principal > *");
  if (!m || !ecran || ecran.querySelector(".f-retour")) return;
  const ici = location.hash || "#/";
  try {
    const o = JSON.parse(sessionStorage.getItem("gestion-fiche-origine") || "null");
    if (o && o.href === ici && Array.isArray(o.ids) && o.ids.includes(m[1])) return;
    const ids = [...new Set([...document.querySelectorAll('#principal a[href^="#/dossier/"]')].map((x) => (ID_FICHE.exec(x.getAttribute("href")) || [])[1]).filter(Boolean))];
    sessionStorage.setItem("gestion-fiche-origine", JSON.stringify({ libelle: (ecran.dataset.titre || "").split(", ")[0] || tr("Dossiers"), href: ici, ids }));
  } catch {
    /* stockage refusé : la fiche retombe sur Dossiers */
  }
}, true);

// ---- Feuille « Dire » (dire.mjs, chargée à la demande) ------------------------------------------------------------------------------
// Contrat entre lots : window.G_DIRE.ouvrir({ dossierId, texte }). Posé dès le chargement de la coque, avant dire.mjs, pour que les autres
// écrans puissent l'appeler sans attendre. iPhone n'ouvre le clavier que pour un champ touché dans le geste même : un champ d'amorce reçoit
// le focus tout de suite, puis le passe au champ de la feuille une fois chargée (le clavier reste ouvert d'un champ à l'autre).
const chargerDire = () => import("./dire.mjs");
const telephone = () => !matchMedia("(min-width: 900px)").matches || matchMedia("(orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches;
function amorcerClavier() {
  if (!matchMedia("(pointer: coarse)").matches || !agentVisible()) return null;
  const amorce = h("input", { type: "text", class: "dire-amorce", "aria-hidden": "true", tabindex: "-1", autocomplete: "off" });
  document.body.append(amorce);
  amorce.focus({ preventScroll: true });
  return amorce;
}
function ouvrirDireDepuis({ dossierId = null, texte = "" } = {}) {
  // Le bouton touché (barre ou colonne), pour lui rendre le focus à la fermeture : le champ d'amorce, lui, disparaît.
  const declencheur = document.activeElement && document.activeElement.closest && document.activeElement.closest("[data-dire]");
  // Rend une promesse : vrai si la feuille s'est ouverte, faux sinon (coque pas prête, chargement en échec) ; l'appelant se replie alors.
  if (!etat.db || !document.querySelector(".coque")) return Promise.resolve(false);
  const amorce = amorcerClavier();
  return chargerDire()
    .then((m) => (m.ouvrirDire({ dossierId, texte }, { agentVisible, voitEncaisser, telephone, retour: () => declencheur || document.querySelector(telephone() ? ".barre-onglets .bouton-dire" : ".bouton-dire-colonne") }), true))
    .catch((err) => {
      // Hors connexion, la feuille pas encore sur l'appareil : le dire, sans recharger (le rechargement mènerait à la page hors connexion).
      if (navigator.onLine === false) return toast(tr("Hors connexion : la feuille Dire n'est pas encore sur cet appareil. Elle s'ouvrira dès le retour du réseau."), true), false;
      console.error(err);
      rechargerSiFichierDisparu(String(err && err.message));
      toast(tr("La feuille Dire n'a pas pu s'ouvrir. Réessayez."), true);
      return false;
    })
    .finally(() => amorce && amorce.remove());
}
if (typeof window !== "undefined") {
  window.G_DIRE = { ouvrir: (o = {}) => ouvrirDireDepuis(o || {}) };
  // « Ce que l'Assistant a fait » dès le premier dessin de « Plus » (assemblage, demande du lot Assistant, PR 486) : views/agent.mjs pose le même objet
  // à son chargement. L'entrée reste soumise à agentVisible() (ecrans()).
  window.G_ASSISTANT_HISTORIQUE = { href: ADRESSE_HISTORIQUE };
  // L'interface est en police système ; vouchers et factures gardent la Raleway, que les captures (html2canvas, PDF) doivent trouver chargée :
  // elle se charge au repos, une fois, au lieu d'être annoncée par la page.
  const raleway = () => document.fonts && document.fonts.load && ["400", "700"].forEach((p) => document.fonts.load(`${p} 16px Raleway`).catch(() => {}));
  window.addEventListener("load", () => (window.requestIdleCallback ? window.requestIdleCallback(raleway, { timeout: 4000 }) : setTimeout(raleway, 1500)), { once: true });
  // Un doigt posé sur « Dire » télécharge déjà la feuille.
  document.addEventListener("pointerdown", (e) => e.target && e.target.closest && e.target.closest("[data-dire]") && lignePermet() && chargerDire().catch(() => {}), { capture: true, passive: true });
}

// Feuille « Plus » : les écrans sans onglet, le compte et la déconnexion.
// Feuille « Plus » du téléphone, fidèle à la maquette D (07.12.2026) : son code arrive au toucher (coque-plus.mjs), il ne pèse pas sur l'ouverture.
function ouvrirPlus() {
  return import("./coque-plus.mjs")
    .then((m) => m.ouvrirPlusFeuille({ onglets: ongletsMobiles(), groupes: ecrans(), sections, ouvrirMonCompte, selecteurLangue, outilsCompte, peutQuitter }))
    .catch((err) => (console.error(err), rechargerSiFichierDisparu(String(err && err.message)), toast(tr("Le menu Plus n'a pas pu s'ouvrir. Réessayez."), true)));
}

// Rangées qui défilent de côté (puces, onglets, graphique) : une classe dit s'il reste à voir à droite ou à gauche, le CSS estompe ce bord
// (audit mobile n° 16 : « Sans su… », « Encaissements » coupés sans indice). Posé une fois par élément, remis à jour au défilement.
const RANGEES = ".puces, .st-puces, .st-nav, .sous-onglets, .st-graphe-defile";
function indicesDefilement(racine) {
  for (const el of racine.querySelectorAll(RANGEES)) {
    // Déjà suivie : on relit seulement (graphique dessiné, période changée, contenu remplacé).
    if (el.dataset.indice) {
      el.dispatchEvent(new Event("scroll"));
      continue;
    }
    el.dataset.indice = "1";
    const maj = () => {
      const reste = el.scrollWidth - el.clientWidth - el.scrollLeft;
      el.classList.toggle("suite-droite", reste > 4);
      el.classList.toggle("suite-gauche", el.scrollLeft > 4);
    };
    el.addEventListener("scroll", maj, { passive: true });
    maj();
    // Le graphique se dessine après coup et se cale sur aujourd'hui : on relit une fois en place.
    setTimeout(maj, 400);
  }
}
if (typeof window !== "undefined") window.addEventListener("resize", () => document.querySelectorAll(RANGEES).forEach((el) => el.dispatchEvent(new Event("scroll"))));

// Téléphone : un champ touché en bas de l'écran ne reste pas sous la barre d'action collante ni sous la barre du bas (constat du 06.12.2026, fiche de
// l'agence). Le navigateur ne fait pas défiler un champ qu'il croit visible : la page remonte de ce qui manque. Seulement après un toucher sur le champ
// (un focus posé par le code, retour du navigateur ou champ en erreur, garde son propre défilement), hors d'une feuille, d'une fenêtre ou d'un panneau fixe.
// La partie visible est celle du viewport visuel (clavier de l'iPhone ouvert : décalé de offsetTop).
if (typeof window !== "undefined") {
  let touche = { cible: null, le: 0 };
  document.addEventListener("pointerdown", (e) => (touche = { cible: e.target, le: Date.now() }), { capture: true, passive: true });
  const dansUnFixe = (n) => {
    for (let x = n.parentElement; x && x !== document.body; x = x.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(x).position)) return true;
    return false;
  };
  document.addEventListener("focusin", (e) => {
    const champ = e.target;
    if (!champ || !champ.matches || !champ.matches("input, select, textarea") || Date.now() - touche.le > 1000 || !(touche.cible === champ || (touche.cible && champ.contains && (champ.contains(touche.cible) || (champ.labels && [...champ.labels].some((l) => l.contains(touche.cible))))))) return;
    if (champ.closest(".modal-fond, .barre-action, .barre-onglets") || dansUnFixe(champ)) return;
    requestAnimationFrame(() => auDessusDesBarres(champ));
  });
}
// Après chaque ajout dans la page (écran, feuille ouverte, graphique dessiné, période des Statistiques), une seule passe à l'image suivante :
// indices de défilement des rangées, actions grisées hors connexion, format des dates vides (relecture de la PR 363). Seuls les ajouts de
// nœuds comptent : la frappe dans un champ ne déclenche rien.
function apresChangement() {
  indicesDefilement(document.body);
  marquerHorsLigne();
  for (const champ of document.querySelectorAll('input[type="date"]')) marquerDateVide(champ);
  const barre = document.querySelector(".barre-action");
  if (barre && barre.offsetHeight) document.documentElement.style.setProperty("--haut-barre-action", `${barre.offsetHeight}px`);
}
// Tout tableau large défile dans son conteneur au lieu d'élargir la page (900 px avec la barre latérale : Dossiers, accueil Agence,
// À encaisser ; relecture de la PR 367). Posé avant l'affichage (rappel synchrone de l'observateur), une seule fois par tableau.
export function envelopperTableaux(racine) {
  const tableaux = racine.matches?.("table.tableau") ? [racine] : [...(racine.querySelectorAll?.("table.tableau") || [])];
  for (const t of tableaux) {
    // Déjà dans une boîte qui défile (la nôtre, ou .tableau-defilant des statistiques et de la vue d'ensemble) : rien à faire.
    if (!t.parentNode || t.parentElement?.classList.contains("tableau-defile") || t.parentElement?.classList.contains("tableau-defilant")) continue;
    const boite = document.createElement("div");
    // La marge basse d'un tableau « simple » passe à la boîte : elle fusionne avec la suite comme avant (même hauteur de page).
    boite.className = t.classList.contains("simple") ? "tableau-defile simple" : "tableau-defile";
    t.replaceWith(boite);
    boite.append(t);
    if (typeof ResizeObserver !== "undefined") suiviTaille.observe(boite);
    boite.addEventListener("scroll", () => boite.classList.toggle("fin", finDefilement({ gauche: boite.scrollLeft, largeurBoite: boite.clientWidth, largeurContenu: boite.scrollWidth })), { passive: true });
  }
}
// Un tableau qui ne tient pas défile dans sa boîte (règles dans tableaux-calc.mjs) : la boîte devient alors une région prise au
// clavier, avec un fondu au bord droit tant que la fin n'est pas atteinte. Mesuré à la pose, à chaque changement de taille de la
// boîte et quand des lignes arrivent (relecture de la PR 367 : pas de lignes empilées sur ordinateur, le tri et la sélection restent).
function ajusterTableau(boite) {
  if (!boite.isConnected) return;
  const defile = boiteDefile({ largeurContenu: boite.scrollWidth, largeurBoite: boite.clientWidth });
  boite.classList.toggle("deborde", defile);
  boite.classList.toggle("fin", defile && finDefilement({ gauche: boite.scrollLeft, largeurBoite: boite.clientWidth, largeurContenu: boite.scrollWidth }));
  if (defile) {
    boite.setAttribute("tabindex", "0");
    boite.setAttribute("role", "region");
    boite.setAttribute("aria-label", tr("Tableau, défiler horizontalement"));
  } else for (const a of ["tabindex", "role", "aria-label"]) boite.removeAttribute(a);
}
const suiviTaille = typeof ResizeObserver !== "undefined" ? new ResizeObserver((entrees) => entrees.forEach((e) => ajusterTableau(e.target))) : null;
if (typeof window !== "undefined" && typeof MutationObserver !== "undefined") {
  let prevu = false;
  envelopperTableaux(document.body);
  new MutationObserver((changements) => {
    const aRevoir = new Set();
    for (const c of changements) for (const n of c.addedNodes) {
      if (n.nodeType !== 1) continue;
      envelopperTableaux(n);
      const b = n.closest?.(".tableau-defile");
      if (b) aRevoir.add(b);
      for (const x of n.querySelectorAll?.(".tableau-defile") || []) aRevoir.add(x);
    }
    // Avant l'affichage : le tableau trop large n'apparaît jamais coupé.
    aRevoir.forEach(ajusterTableau);
    if (prevu || !changements.some((c) => c.addedNodes.length)) return;
    prevu = true;
    requestAnimationFrame(() => ((prevu = false), apresChangement()));
  }).observe(document.body, { childList: true, subtree: true });
}

// Hors connexion, les actions d'écriture sont grisées par le CSS (html.hors-ligne) ; ici, elles sont annoncées comme indisponibles, avec la
// raison en infobulle. Pas de blocage : le serveur refuse déjà, et son message le dit. Au retour du réseau, tout est remis comme avant.
// Seuls les boutons : un lien n'écrit rien (WhatsApp, demandes du site) ; data-lecture exclut un bouton qui ne fait qu'ouvrir ou lire.
const ACTIONS_ECRITURE = "button.principal:not([data-lecture]), .barre-action button:not([data-lecture])";
function marquerHorsLigne() {
  if (document.documentElement.classList.contains("hors-ligne")) {
    for (const b of document.querySelectorAll(ACTIONS_ECRITURE)) {
      if (b.dataset.horsLigne || b.id === "principal") continue;
      b.dataset.horsLigne = b.hasAttribute("title") ? b.getAttribute("title") : "-";
      b.setAttribute("aria-disabled", "true");
      b.title = tr("Hors connexion : rien ne s'enregistre pour l'instant.");
    }
    return;
  }
  for (const b of document.querySelectorAll("[data-hors-ligne]")) {
    if (b.dataset.horsLigne === "-") b.removeAttribute("title");
    else b.title = b.dataset.horsLigne;
    b.removeAttribute("aria-disabled");
    delete b.dataset.horsLigne;
  }
}

// Champ date vide : Safari sur iPhone n'y écrit rien, ni format ni placeholder. La classe « vide » et le format attendu (data-vide) laissent
// le CSS l'afficher (relecture de la PR 363), remis à jour à chaque saisie.
function marquerDateVide(champ) {
  if (!champ.dataset.vide) champ.dataset.vide = tr("jj.mm.aaaa");
  champ.classList.toggle("vide", !champ.value);
}
if (typeof document !== "undefined") {
  for (const type of ["input", "change"]) document.addEventListener(type, (e) => e.target && e.target.matches && e.target.matches('input[type="date"]') && marquerDateVide(e.target), true);
}
// Assistante de Taxi (droit « vouchers.seul ») : un bandeau avec le logo, le choix d'entreprise (elle garde Secret tel quel) et la
// déconnexion, puis l'écran « Nouveau voucher ». Ni menu, ni onglets, ni recherche, ni bouton « + ».
function coqueSimple() {
  // Lot L16 : la langue suit le compte (profils.langue), plus le droit. Thaï pour une personne en « th », langue de l'interface sinon.
  const th = enThai();
  return h(
    "div",
    { class: "coque-simple" },
    h(
      "header",
      { class: "barre-simple" },
      logoCoque("barre-logo"),
      selecteurEntite("simple"),
      // Mon compte (mot de passe, appareils, langue), dans la langue de l'interface : en anglais pour une personne en thaï (pas de textes thaïs).
      h("button", { class: "bouton-icone secondaire", type: "button", onclick: () => ouvrirMonCompte(), "aria-label": tr("Mon compte"), title: tr("Mon compte") }, icone("clients", 18)),
      etat.store.mode === "supabase" ? h("button", { class: "secondaire petit", type: "button", lang: th ? "th" : langueActive(), onclick: deconnecter }, icone("deconnexion", 18), th ? "ออกจากระบบ" : tr("Se déconnecter")) : null
    ),
    // Les factures pour la fiduciaire sont aussi son travail (Jérémy, 12.11.2026) : deux onglets, le voucher et les factures.
    // Pas d'onglet dans une entreprise qui n'émet pas de factures pour la fiduciaire (Taxi, 17.11.2026).
    peut("fiduciaire.preparer") && reglagesFid(etat.db.reglages).actif
      ? h("nav", { class: "onglets-simple", lang: th ? "th" : langueActive(), "aria-label": th ? "เมนู" : tr("Écrans") }, h("a", { href: "#/", "data-ecran": "voucher" }, th ? "วอยเชอร์" : tr("Voucher")), h("a", { href: "#/fiduciaire", "data-ecran": "fiduciaire" }, th ? "ใบแจ้งหนี้" : tr("Factures")))
      : null,
    h("div", { class: "contenu-simple" }, etat.store.mode === "demo" ? bandeauDemo() : null, h("main", { id: "principal", tabindex: "-1" }))
  );
}

// La même entrée quelle que soit l'entreprise active : un droit comptable dans une seule entreprise suffit. Une agence sans fiduciaire (propre à la
// Thaïlande) n'a pas cet onglet : l'écran se rouvre depuis les Réglages pour l'allumer (D10).
const comptaAuMenu = () => accesDeLaPersonne().length > 0;

// Les salaires sont des données personnelles : le module doit être allumé et la personne avoir le droit de les voir.
const salairesAuMenu = () => moduleActif("salaires") && peut("salaires.voir");

// Écrans propres à un module (modules.mjs) : fermés si le module n'existe pas ou est masqué pour cette entreprise.
// Une adresse rattachée à un module à option (#/assistant, clé de route « reglages ») suit ce module (lot L8).
function ecranDeLEntreprise(cle, hash = location.hash) {
  const parAdresse = moduleDeLAdresse(hash);
  if (parAdresse && !moduleActif(parAdresse.id)) return false;
  if (cle === "demandes") return siteVisible();
  if (cle === "bandeau") return bandeauVisible();
  if (cle === "whatsapp") return whatsappVisible();
  const m = moduleDeLEcran(cle);
  return !m || moduleActif(m.id);
}

// Quitter l'écran du partenaire (autre compte, déconnexion) retire son écouteur de retour sur l'application.
function quitterPartenaire() {
  const e = racine.querySelector(".coque-partenaire");
  if (e && e.arreter) e.arreter(), (e.arreter = null);
}
// L'écran du partenaire chauffeur se dessine une fois par compte : la relecture automatique ne le redessine pas (il recharge ses courses lui-même).
async function afficherPartenaire() {
  const cle = `partenaire|${etat.session.id}`;
  if (location.hash && location.hash !== "#/") history.replaceState(null, "", "#/");
  const existante = racine.querySelector(".coque-partenaire");
  if (existante && existante.dataset.cle === cle) return;
  quitterPartenaire();
  const { vueCoursesPartenaire } = await import("./views/courses-partenaire.mjs");
  const noeud = vueCoursesPartenaire({ acces: etat.partenaire, demo: etat.store.mode === "demo" ? bandeauDemo() : null, deconnecter: etat.store.mode === "supabase" ? deconnecter : null });
  noeud.dataset.cle = cle;
  vider(racine).append(noeud);
  document.title = `${noeud.dataset.titre} - ${etat.partenaire.entreprise}`;
}

async function afficherVoucherSeul() {
  // Chaque affichage repart de l'entreprise Taxi (logo VIP Taxi Lanta par défaut, 18.11.2026) : un voucher en cours sous le logo de Secret
  // marque l'écran occupé, la relecture automatique ne le redessine pas.
  if (etat.voucherDepuis) travaillerPourVoucher(etat.voucherDepuis);
  const cle = `simple|${etat.entiteId}|${etat.session.id}|${langueChoisie()}`;
  const existante = racine.querySelector(".coque-simple");
  if (!existante || existante.dataset.cle !== cle) {
    vider(racine).append(coqueSimple());
    racine.querySelector(".coque-simple").dataset.cle = cle;
  }
  // Deux écrans possibles : le voucher, et les factures pour la fiduciaire avec le droit « fiduciaire.preparer ».
  // Une adresse d'un autre écran (lien, favori) ramène au voucher sans rien ouvrir d'autre.
  const factures = location.hash.split("?")[0] === "#/fiduciaire" && peut("fiduciaire.preparer") && reglagesFid(etat.db.reglages).actif;
  if (!factures && location.hash && location.hash !== "#/") history.replaceState(null, "", "#/");
  for (const a of racine.querySelectorAll(".onglets-simple a")) a.setAttribute("aria-current", (a.dataset.ecran === "fiduciaire") === factures ? "page" : "false");
  const moi = ++rendu;
  const noeud = factures ? await (await import("./views/fiduciaire.mjs")).vueFiduciaire() : (await import("./views/voucher-rapide.mjs")).vueVoucherRapide();
  if (moi !== rendu) return;
  document.getElementById("principal").replaceChildren(noeud);
  document.title = `${noeud.dataset.titre} - ${entiteActive().nom}`;
  derniereVue = factures ? "#/fiduciaire" : "#/";
}

function coque() {
  // Lien d'évitement (WA-09) : la première tabulation propose d'aller au contenu de l'écran sans traverser le menu.
  const eviter = h("a", { class: "lien-evitement", href: "#principal", onclick: (e) => (e.preventDefault(), document.getElementById("principal").focus()) }, tr("Aller au contenu"));
  return h("div", { class: "coque" }, eviter, menu(), h("div", { class: "contenu-coque" }, barreHaut(), h("div", { class: "contenu" }, etat.store.mode === "demo" ? bandeauDemo() : null, bandeauCredit(), bandeauSauvegarde(), h("main", { id: "principal", tabindex: "-1" }))), barreOnglets(), h("div", { id: "annonce-ecran", class: "visuellement-cache", role: "status", "aria-live": "polite" }));
}

// ---- Recherche globale ----------------------------------------------------------------------------------------
const sansAccents = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const resultatDossier = (r) => ({ groupe: tr("Dossiers"), icone: "dossiers", titre: nomClient(r.client), detail: sousTitreDossier(r.dossier), droite: libelleStatut(r.statut), href: `#/dossier/${r.dossier.id}` });
const resultatEcran = (e) => ({ groupe: tr("Écrans"), icone: e.icone, titre: e.libelle, href: e.href });

// Les cinq derniers résultats ouverts, gardés dans ce navigateur : au téléphone, rouvrir le dossier de la veille se fait sans taper.
const CLE_RECENTS = "gestion-recherches-recentes";
function lireRecents() {
  try {
    const v = JSON.parse(localStorage.getItem(CLE_RECENTS) || "[]");
    return Array.isArray(v) ? v.filter((r) => r && typeof r.href === "string" && typeof r.titre === "string") : [];
  } catch {
    return [];
  }
}
function noterRecent(r) {
  if (!r.href.startsWith("#/dossier/") && !r.href.startsWith("#/client/") && !r.href.startsWith("#/partenaire/")) return;
  const garde = { groupe: r.groupe, icone: r.icone, titre: r.titre, detail: r.detail || "", href: r.href };
  try {
    localStorage.setItem(CLE_RECENTS, JSON.stringify([garde, ...lireRecents().filter((x) => x.href !== r.href)].slice(0, 5)));
  } catch {
    // stockage refusé : pas de récents
  }
}
// Tous les mots saisis doivent apparaître. Sans saisie : les récents, les derniers dossiers et la liste des écrans.
// D16 (lot Listes, PR 489) : les demandes du site dans la palette. Le tri et le titre d'une demande (demandes-site-calc.mjs, avec le catalogue
// du site) se chargent à la première ouverture de la palette, jamais au premier écran ; d'ici là, la palette cherche sans elles.
let paletteSite = null;
const ONGLET_DEMANDE = { nouvelle: "a_traiter", confirmee: "traitees", refusee: "traitees" };
function chercher(q) {
  const mots = sansAccents(q).split(/\s+/).filter(Boolean);
  const correspond = (texte) => mots.every((m) => texte.includes(m));
  if (!mots.length) {
    const recents = lireRecents().map((r) => ({ ...r, groupe: tr("Récents") }));
    const dejaVus = new Set(recents.map((r) => r.href));
    const derniers = resumes().sort((a, b) => b.dossier.created_at.localeCompare(a.dossier.created_at)).slice(0, 5).map(resultatDossier).filter((r) => !dejaVus.has(r.href));
    const action = [...(peut("dossiers.ecrire") ? [{ groupe: tr("Actions"), icone: "ajouter", titre: tr("Nouveau dossier"), href: "#/dossiers/nouveau" }] : [])];
    return [...recents, ...action, ...derniers, ...tousEcrans().map(resultatEcran)];
  }
  const out = [];
  if (peut("dossiers.ecrire") && mots.every((m) => sansAccents(tr("Nouveau dossier")).includes(m))) out.push({ groupe: tr("Actions"), icone: "ajouter", titre: tr("Nouveau dossier"), href: "#/dossiers/nouveau" });
  resumes()
    .filter((r) => correspond(sansAccents(`${nomClient(r.client)} ${r.dossier.ref} ${r.dossier.pays} ${r.dossier.bandeau}`)))
    .sort((a, b) => b.dossier.created_at.localeCompare(a.dossier.created_at))
    .slice(0, 6)
    .forEach((r) => out.push(resultatDossier(r)));
  // Les fiches d'ici, puis celles qu'une autre entreprise partage (ZTP dans Secret et Taxi), avec le sigle de leur entreprise.
  clientsProposes()
    .filter((c) => correspond(sansAccents(`${nomClient(c)} ${c.telephone} ${c.email} ${c.adresse}`)))
    .sort((a, b) => Number(clientEtranger(a)) - Number(clientEtranger(b)))
    .slice(0, 6)
    .forEach((c) => out.push({ groupe: tr("Clients"), icone: "clients", titre: nomClient(c), detail: [c.telephone, (c.adresse || "").split("\n").filter(Boolean).pop()].filter(Boolean).join(" · "), droite: etiquetteClient(c), href: `#/client/${c.id}` }));
  if (paletteSite && siteVisible()) {
    const { demandesPourPalette, titreDemande, STATUTS_DEMANDE } = paletteSite;
    demandesPourPalette(etat.db.demandes_site || [], mots, { titre: titreDemande, limite: 5 }).forEach((d) =>
      out.push({ groupe: tr("Demandes du site"), icone: "messages", titre: d.nom || d.telephone || "—", detail: titreDemande(d), droite: STATUTS_DEMANDE[d.statut] ? tr(STATUTS_DEMANDE[d.statut]) : "", href: `#/demandes?onglet=${ONGLET_DEMANDE[d.statut] || "toutes"}` })
    );
  }
  if (peut("partenaires.lire") && moduleActif("partenaires")) {
    etat.db.partenaires
      .filter((p) => p.actif !== false && correspond(sansAccents(`${p.nom} ${p.nom_thai} ${p.categorie} ${p.role}`)))
      .slice(0, 5)
      .forEach((p) => out.push({ groupe: tr("Partenaires"), icone: "partenaires", titre: p.nom, detail: p.role || p.categorie, href: `#/partenaire/${p.id}` }));
    etat.db.prestations
      .filter((x) => x.actif !== false && correspond(sansAccents(`${x.libelle} ${x.groupe} ${nomPartenaire(x.partenaire_id)}`)))
      .slice(0, 6)
      .forEach((x) => out.push({ groupe: tr("Tarifs"), icone: "tarifs", titre: x.libelle, detail: [nomPartenaire(x.partenaire_id), x.groupe].filter(Boolean).join(" · "), droite: x.prix_vente != null ? formatMontant(x.prix_vente) : "", href: `#/tarifs?famille=${x.famille}&q=${encodeURIComponent(x.libelle)}` }));
    const paires = new Map();
    if (moduleActif("trajets")) for (const t of etat.db.trajets) if (correspond(sansAccents(`${t.de} ${t.vers} ${nomPartenaire(t.partenaire_id)}`))) paires.set(`${t.de}|${t.vers}`, (paires.get(`${t.de}|${t.vers}`) || 0) + 1);
    [...paires].slice(0, 5).forEach(([k, n]) => {
      const [de, vers] = k.split("|");
      out.push({ groupe: tr("Trajets"), icone: "bateau", titre: `${de} → ${vers}`, detail: pluriel(n, N_("départ"), N_("départs")), href: `#/trajets?de=${encodeURIComponent(de)}&vers=${encodeURIComponent(vers)}` });
    });
  }
  tousEcrans().filter((e) => correspond(sansAccents(e.libelle))).forEach((e) => out.push(resultatEcran(e)));
  return out;
}

function ouvrirRecherche() {
  if (document.querySelector(".palette-fond")) return;
  const precedent = document.activeElement;
  const champ = saisie(h("input", { id: "palette-champ", type: "search", placeholder: tr("Client, référence, écran…"), "aria-label": tr("Rechercher"), role: "combobox", "aria-expanded": "true", "aria-controls": "palette-liste", "aria-autocomplete": "list" }), "recherche");
  const liste = h("ul", { id: "palette-liste", class: "palette-liste", role: "listbox" });
  let resultats = [];
  let actif = 0;
  // Messages WhatsApp (PR B, whatsapp_rechercher) : seulement pour qui lit la boîte ici, 300 ms après la dernière frappe, deux caractères au
  // moins. Sans IA. Une réponse arrivée après une autre frappe est ignorée.
  const wa = { q: "", resultats: [], attente: false, minuterie: null, tour: 0 };
  const chercherWhatsApp = () => {
    clearTimeout(wa.minuterie);
    const q = champ.value.trim();
    const tour = ++wa.tour;
    if (!whatsappVisible() || !etat.store.whatsappRechercher || q.length < 2) return void Object.assign(wa, { q: "", resultats: [], attente: false });
    wa.attente = true;
    wa.minuterie = setTimeout(async () => {
      try {
        const [{ resultatsRechercheWhatsApp, morceauxSurlignes }, trouves] = await Promise.all([import("./whatsapp-relie-calc.mjs"), etat.store.whatsappRechercher(q, { lim: 20 })]);
        if (tour !== wa.tour || !fond.isConnected) return;
        const lignes = resultatsRechercheWhatsApp(trouves, { conversations: etat.brut.whatsapp_conversations || [], clients: etat.brut.clients || [], q });
        Object.assign(wa, { q, attente: false, resultats: lignes.map((r) => ({ groupe: tr("WhatsApp"), icone: "whatsapp", titre: r.nom, detail: r.extrait, morceaux: morceauxSurlignes(r.extrait, q), droite: r.le ? quand(r.le, { langue: langueActive() }) : "", href: r.lien })) });
      } catch {
        if (tour === wa.tour) Object.assign(wa, { q, attente: false, resultats: [] });
      }
      if (tour === wa.tour && fond.isConnected) dessiner({ garder: true });
    }, 300);
  };
  const fermer = () => {
    clearTimeout(wa.minuterie);
    fond.remove();
    document.removeEventListener("keydown", touche);
    if (precedent && precedent.focus) precedent.focus();
  };
  const ouvrir = (r) => {
    if (!r) return;
    fermer();
    noterRecent(r);
    naviguer(r.href);
  };
  const touche = (e) => {
    if (e.key === "Escape") (e.preventDefault(), fermer());
  };
  const marquer = () => {
    [...liste.querySelectorAll("[role=option]")].forEach((li, i) => {
      li.setAttribute("aria-selected", i === actif ? "true" : "false");
      if (i === actif) {
        champ.setAttribute("aria-activedescendant", li.id);
        li.scrollIntoView({ block: "nearest" });
      }
    });
  };
  function dessiner({ garder = false } = {}) {
    resultats = [...chercher(champ.value), ...(wa.q && wa.q === champ.value.trim() ? wa.resultats : [])];
    if (!garder || actif >= resultats.length) actif = 0;
    vider(liste);
    if (!resultats.length) {
      liste.append(h("li", { class: "palette-vide" }, wa.attente ? tr("Recherche dans WhatsApp…") : tr("Rien pour « {trim} ». Essayez un nom, une référence de dossier ou le nom d'un écran.", { trim: champ.value.trim() })));
      return;
    }
    let groupe = null;
    resultats.forEach((r, i) => {
      if (r.groupe !== groupe) {
        groupe = r.groupe;
        liste.append(h("li", { class: "palette-groupe", role: "presentation" }, groupe));
      }
      liste.append(
        h(
          "li",
          { role: "option", id: `palette-${i}`, "aria-selected": i === actif ? "true" : "false", onmousedown: (e) => e.preventDefault(), onclick: () => ouvrir(r), onmousemove: () => actif !== i && ((actif = i), marquer()) },
          icone(r.icone, 18),
          h("span", { class: "palette-texte" }, h("strong", null, r.titre), r.detail ? h("span", null, r.morceaux ? r.morceaux.map((m) => (m.trouve ? h("mark", null, m.texte) : m.texte)) : r.detail) : null),
          r.droite ? h("span", { class: "palette-droite" }, r.droite) : null
        )
      );
    });
    marquer();
  }
  champ.addEventListener("input", () => (chercherWhatsApp(), dessiner()));
  if (!paletteSite && siteVisible())
    Promise.all([import("./palette-demandes-calc.mjs"), import("./demandes-site-calc.mjs")])
      .then(([p, d]) => {
        paletteSite = { demandesPourPalette: p.demandesPourPalette, titreDemande: d.titreDemande, STATUTS_DEMANDE: d.STATUTS_DEMANDE };
        if (fond.isConnected && champ.value.trim()) dessiner({ garder: true });
      })
      .catch(() => {});
  champ.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!resultats.length) return;
      actif = (actif + (e.key === "ArrowDown" ? 1 : resultats.length - 1)) % resultats.length;
      marquer();
    } else if (e.key === "Enter") (e.preventDefault(), ouvrir(resultats[actif]));
  });
  const fond = h(
    "div",
    { class: "modal-fond palette-fond", onmousedown: (e) => e.target === fond && fermer() },
    h(
      "div",
      { class: "palette", role: "dialog", "aria-modal": "true", "aria-label": tr("Recherche") },
      h("div", { class: "palette-champ" }, icone("recherche", 20), champ, h("button", { class: "bouton-icone lien", type: "button", onclick: fermer, "aria-label": tr("Fermer") }, icone("fermer", 20))),
      liste,
      // Aide du bas, entièrement traduite (FI-09 : « choisir », « ouvrir », « fermer » restaient en français).
      h("p", { class: "palette-aide" }, h("span", null, h("kbd", null, "↑"), h("kbd", null, "↓"), " ", tr("choisir")), h("span", null, h("kbd", null, tr("Entrée")), " ", tr("ouvrir")), h("span", null, h("kbd", null, tr("Échap")), " ", tr("fermer")))
    )
  );
  document.body.append(fond);
  document.addEventListener("keydown", touche);
  dessiner();
  champ.focus();
}

// Défilement : un retour (bouton Retour, geste du bord) retrouve la page là où on l'avait laissée, un lien neuf commence en haut.
// Chaque entrée de l'historique porte un numéro dans history.state : sans numéro c'est une navigation neuve, avec un numéro c'est un retour ou un avance.
const positions = new Map();
let compteurHistorique = 0;
const rs = history.replaceState.bind(history);
// Les écrans de liste réécrivent l'adresse avec replaceState(null, …) pour garder leurs filtres : on conserve le numéro d'entrée.
history.replaceState = (etatNeuf, titre, url) => rs(etatNeuf ?? history.state, titre, url);
// Rend « retour » (entrée déjà vue : défilement et focus retrouvés), « neuf » (lien neuf : en haut) ou null (même écran redessiné).
function restaurerDefilement(hash) {
  const changeDePage = hash !== derniereVue;
  const numero = history.state && history.state.gestionEntree;
  if (derniereVue !== null && changeDePage) (positions.set(derniereVue, defilementAvant), focusQuitte.set(derniereVue, focusAvant));
  if (!changeDePage) return null;
  if (numero) {
    const y = positions.get(hash) ?? 0;
    // Le contenu des écrans est déjà là : un seul passage au prochain affichage suffit, deux pour les mises en page tardives.
    requestAnimationFrame(() => (window.scrollTo(0, y), requestAnimationFrame(() => window.scrollTo(0, y))));
    return "retour";
  }
  rs({ ...(history.state || {}), gestionEntree: ++compteurHistorique }, "");
  window.scrollTo(0, 0);
  return "neuf";
}
// La position se lit au moment où l'adresse change, avant que l'écran suivant ne remplace le contenu (ce qui ferait glisser la page).
// L'élément d'où l'on part aussi (point 6 du lot Coque) : celui qui a le focus dans le contenu, sinon le dernier touché (Safari ne donne
// pas le focus à un lien qu'on touche). Au retour sur cet écran, le focus y revient.
let defilementAvant = 0;
let focusAvant = null;
const focusQuitte = new Map();
const FOCALISABLES = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
let dernierTouche = null;
document.addEventListener("click", (e) => (dernierTouche = (e.target && e.target.closest && e.target.closest(FOCALISABLES)) || null), true);
// Seuls les éléments affichés comptent : une liste peut exister deux fois (cartes sur téléphone, tableau sur ordinateur), l'une cachée.
const visibles = (p, sel) => [...p.querySelectorAll(sel)].filter((x) => x.getClientRects().length > 0);
function noterFocus() {
  const p = document.getElementById("principal");
  if (!p) return null;
  const a = document.activeElement;
  const el = a && a !== document.body && p.contains(a) ? a : dernierTouche && p.contains(dernierTouche) ? dernierTouche : null;
  if (!el) return null;
  const href = (el.matches("a[href]") && el.getAttribute("href")) || "";
  // Le rang (qui lit la mise en page de tout le contenu) n'est calculé que si ni l'id ni l'adresse ne suffisent.
  return descripteurFocus({ id: el.id, href, rang: el.id || href ? -1 : visibles(p, FOCALISABLES).indexOf(el) });
}
function retrouverFocus(p, d) {
  if (!d) return null;
  if (d.id) return document.getElementById(d.id);
  if (d.href) return visibles(p, "a[href]").find((a) => a.getAttribute("href") === d.href) || null;
  return visibles(p, FOCALISABLES)[d.rang] || null;
}
window.addEventListener("hashchange", () => ((defilementAvant = window.scrollY), (focusAvant = noterFocus())));

// Focus après un changement d'écran (FI-04) : sur le titre de l'écran (tabindex -1, sans anneau à la souris), que le lecteur d'écran lit
// une fois. Au retour, sur l'élément d'origine. Rien ne bouge au premier affichage, quand l'écran est seulement redessiné (synchro), quand une
// fenêtre est ouverte, ni quand l'écran a déjà placé le focus lui-même (un champ de saisie). Sans titre : le contenu, et l'annonce du titre.
// Écran redessiné sur place (synchronisation) alors que son titre avait le focus : le focus passe au nouveau titre au lieu de retomber sur la page.
let titreAvaitLeFocus = false;
function placerFocus(principal, mode, hash, premier) {
  if (!mode && titreAvaitLeFocus && document.activeElement === document.body) mode = "titre";
  titreAvaitLeFocus = false;
  if (!mode || premier || document.querySelector(".modal-fond")) return;
  const a = document.activeElement;
  if (a && a !== document.body && a !== principal && principal.contains(a)) return;
  const d = mode === "retour" ? focusQuitte.get(hash) : null;
  const origine = retrouverFocus(principal, d);
  if (origine && origine.isConnected) {
    origine.focus({ preventScroll: true });
    // Une liste qui reconstruit ses lignes juste après l'affichage (Clients) remplace l'élément : on le retrouve une fois la liste posée,
    // tant que personne n'a déplacé le focus et que l'écran est le même.
    const reprendre = () => {
      if (location.hash !== hash || document.activeElement !== document.body) return;
      const neuf = retrouverFocus(principal, d);
      if (neuf) neuf.focus({ preventScroll: true });
    };
    requestAnimationFrame(() => requestAnimationFrame(reprendre));
    setTimeout(reprendre, 300);
    return;
  }
  const focaliserTitre = (titre) => {
    titre.setAttribute("tabindex", "-1");
    titre.classList.add("titre-ecran");
    titre.focus({ preventScroll: true });
  };
  const titre = principal.querySelector("h1");
  if (titre) return void focaliserTitre(titre);
  // Un écran qui pose son titre après le premier rendu (Salaires) : le focus attend ce titre une seconde au plus, tant que personne ne l'a
  // déplacé et que l'écran est le même ; sinon le contenu reçoit le focus et le titre du document est annoncé (une seule lecture).
  principal.focus({ preventScroll: true });
  const fin = Date.now() + 1000;
  const observer = new MutationObserver(() => {
    const h1 = principal.querySelector("h1");
    const libre = document.activeElement === principal || document.activeElement === document.body;
    if (h1 && libre && location.hash === hash) return void (observer.disconnect(), clearTimeout(repli), focaliserTitre(h1));
    if (!libre || location.hash !== hash || Date.now() > fin) observer.disconnect();
  });
  observer.observe(principal, { childList: true, subtree: true });
  const repli = setTimeout(() => {
    observer.disconnect();
    if (location.hash !== hash || document.activeElement !== principal) return;
    const annonce = document.getElementById("annonce-ecran");
    if (annonce) (annonce.textContent = ""), requestAnimationFrame(() => (annonce.textContent = document.title));
  }, 1000);
}

const oublierRetourCompta = () => {
  try {
    sessionStorage.removeItem(CLE_RETOUR_COMPTA);
  } catch {
    // stockage refusé
  }
};
const ecrireSession = (cle, valeur) => {
  try {
    if (valeur) sessionStorage.setItem(cle, valeur);
    else sessionStorage.removeItem(cle);
  } catch {
    // stockage refusé : « Plus » se refermera au prochain affichage
  }
};
const lireSession = (cle) => {
  try {
    return sessionStorage.getItem(cle);
  } catch {
    return null;
  }
};

// Durées du squelette (MV-06), lues une fois dans les jetons de la feuille (--squelette-delai, --squelette-min).
let dureesSquelette = null;
function lireDureesSquelette() {
  if (!dureesSquelette) {
    const style = getComputedStyle(document.documentElement);
    dureesSquelette = { delai: dureeMs(style.getPropertyValue("--squelette-delai"), SQUELETTE_DELAI_MS), min: dureeMs(style.getPropertyValue("--squelette-min"), SQUELETTE_MIN_MS) };
  }
  return dureesSquelette;
}
// L'attente du complément de squelette : une seule à la fois, levée dès qu'un autre écran est demandé (aucune minuterie orpheline).
let attenteSquelette = null;
function patienter(ms) {
  if (attenteSquelette) attenteSquelette.lever();
  return new Promise((fin) => {
    const t = setTimeout(() => ((attenteSquelette = null), fin()), ms);
    attenteSquelette = { lever: () => (clearTimeout(t), (attenteSquelette = null), fin()) };
  });
}

// Écran fermé par son adresse (FI-16) : l'accueil, avec une ligne sobre, jamais un bandeau d'erreur. L'adresse fautive est remplacée ;
// le focus va au titre de l'accueil, même quand l'accueil était déjà l'écran affiché.
let focusAFaire = false;
function fermerAdresse(message) {
  if (message) toast(message);
  focusAFaire = true;
  if (location.hash === "#/" || location.hash === "") return void afficher();
  location.replace("#/");
}
// Fiduciaire éteinte (D10, views/reglages.mjs) : l'écran reste ouvert hors menu à qui gère ces factures, pour revoir celles déjà émises
// ou les rallumer ; les relevés suivent leur propre règle, celle de la base (peutVoirReleves, relecture R403-02).
const fiduciaireRouvrable = (hash) =>
  /^#\/fiduciaire\/releves/.test(hash) ? peutVoirReleves(peut, { voitTout: voitToutDans(etat.entiteId), reglages: etat.db.reglages }) : moduleActif("fiduciaire") && peut("fiduciaire.gerer");
function decisionEcran(cleRoute, hash) {
  const m = moduleDeLAdresse(hash) || moduleDeLEcran(cleRoute);
  return ouvertureEcran({
    route: cleRoute,
    moduleFerme: !ecranDeLEntreprise(cleRoute, hash) && !(m && moduleActif(m.id) && ["demandes", "bandeau", "whatsapp"].includes(cleRoute)),
    optionAbsente: !!(m && m.option && !optionPrise(m.option)),
    // Les entrées déjà posées dans le menu de la coque (refait quand entreprise, rôle, langue ou modules changent) : rien à recalculer.
    auMenu: [...document.querySelectorAll(".menu .lien-ecran")].map((a) => a.dataset.cle),
    // Deux écrans hors menu qui expliquent eux-mêmes comment les allumer : Fiduciaire éteinte (D10) et l'Assistant éteint dans les
    // Réglages (« Ouvrir les réglages »), quand l'option est prise.
    exception: (/^#\/fiduciaire/.test(hash) && fiduciaireRouvrable(hash)) || (cleRoute === "agent" && moduleActif("assistant")),
    adresseAModule: !!moduleDeLAdresse(hash),
  });
}

// Rotation d'une tablette ou fenêtre élargie : dès 720 px les titres des blocs repliables ne se cliquent plus, tout doit donc s'ouvrir.
window.matchMedia("(min-width: 720px)").addEventListener("change", (e) => e.matches && document.querySelectorAll("details.filtres-plus").forEach((d) => (d.open = true)));

let rendu = 0;
// « Demander un essai » (migration 194) : sans compte ; en démonstration aussi, où une session est toujours ouverte.
const ROUTE_ESSAI = /^#\/essai(?:\?.*)?$/;
// Demandes d'essai : l'éditeur seul, avant le choix d'une entreprise (le compte éditeur n'en a pas).
const ROUTE_DEMANDES_ESSAI = /^#\/demandes-essai(?:\?.*)?$/;
// Les retours reçus de Signaler et l'usage : réservés au compte plateforme (migration 275, décision du 06.12.2026). Sans entreprise à lui, il les ouvre
// depuis sa page, comme les demandes d'essai.
const ROUTE_RETOURS_EDITEUR = /^#\/retours\/(boite|usage)(?:\?.*)?$/;
async function afficherSeul(charge, titre) {
  quitterPartenaire();
  const moi = ++rendu;
  vider(racine).append(h("div", { class: "connexion" }, h("p", { class: "sous", role: "status" }, tr("Chargement…"))));
  const noeud = await charge();
  if (moi !== rendu) return;
  vider(racine).append(noeud);
  document.title = titre;
}
async function afficher() {
  if (ROUTE_ESSAI.test(location.hash) && (!etat.session || etat.store.mode === "demo")) {
    let vue = null;
    return afficherSeul(async () => (vue = (await import("./views/essai.mjs")).vueEssai({ langues: selecteurLangue(() => vue && vue.garder()) })), tr("Demander un essai - Gestion"));
  }
  if (!etat.session) {
    quitterPartenaire();
    vider(racine).append(vueConnexion());
    document.title = tr("Connexion - Gestion");
    return;
  }
  // Lien d'invitation ou de mot de passe oublié : la session est ouverte, la personne choisit son mot de passe avant tout autre écran.
  if (etat.retour.type) {
    quitterPartenaire();
    const { vueNouveauMotDePasse } = await import("./views/compte.mjs");
    vider(racine).append(vueNouveauMotDePasse(etat.retour.type, () => ((etat.retour = { type: null, erreur: null }), history.replaceState(null, "", "#/"), afficher())));
    document.title = tr("Mot de passe - Gestion");
    return;
  }
  // Partenaire chauffeur (migration 115) : son écran en thaï, rien d'autre (ni menu, ni entreprise, ni réglages).
  if (etat.partenaire && !entiteActive()) return afficherPartenaire();
  if (ROUTE_DEMANDES_ESSAI.test(location.hash) && etat.moi && etat.moi.plateforme) return afficherSeul(async () => (await import("./views/demandes-essai.mjs")).vueDemandesEssai(), tr("Demandes d'essai - Gestion"));
  if (ROUTE_RETOURS_EDITEUR.test(location.hash) && etat.moi && etat.moi.plateforme && !entiteActive())
    return afficherSeul(async () => h("div", { class: "seul-editeur" }, h("p", null, h("a", { class: "retour", href: "#/" }, tr("Clients"))), await (await import("./views/retours.mjs")).vueRetours(ROUTE_RETOURS_EDITEUR.exec(location.hash)[1])), tr("Retours reçus - Gestion"));
  quitterPartenaire();
  if (!entiteActive()) {
    vider(racine).append(
      h(
        "div",
        { class: "connexion" },
        selecteurLangue(),
        h("h1", null, etat.moi && etat.moi.super_admin ? tr("Votre première entreprise") : etat.moi && etat.moi.plateforme ? tr("Clients") : tr("Aucun accès pour l'instant")),
        etat.moi && etat.moi.super_admin
          ? h("p", { class: "sous" }, tr("Bienvenue. Créez votre première entreprise pour commencer : choisissez votre type d'activité, vous compléterez ensuite ses réglages."))
          : etat.moi && etat.moi.plateforme
            ? h("p", { class: "sous" }, tr("Compte éditeur : vous créez ici l'organisation d'un nouveau client et son administrateur. Vous ne voyez aucune de leurs données."))
            : h("p", { class: "sous" }, tr("Votre compte ({email}) n'a pas encore accès à une entreprise. Demandez-en un à l'administration de votre agence.", { email: etat.session.email })),
        // Nouveau client (migration 42) : son administrateur crée sa première entreprise ici ; l'éditeur crée les clients.
        etat.moi && etat.moi.super_admin
          ? h("button", { class: "principal", type: "button", onclick: async () => (await import("./views/admin.mjs")).nouvelleEntiteModal(() => { const e = etat.brut.entites[etat.brut.entites.length - 1]; if (e) changerEntite(e.id); afficher(); }) }, tr("Créer votre première entreprise"))
          : null,
        etat.moi && etat.moi.plateforme ? h("button", { class: "principal", type: "button", onclick: async () => (await import("./views/admin.mjs")).nouveauClientModal(() => afficher()) }, tr("Nouveau client")) : null,
        etat.moi && etat.moi.plateforme ? h("p", null, h("a", { href: "#/demandes-essai" }, tr("Demandes d'essai"))) : null,
        etat.moi && etat.moi.plateforme ? h("p", null, h("a", { href: "#/retours/boite" }, tr("Retours reçus"))) : null,
        etat.moi && etat.moi.plateforme ? listeClientsPlateforme({ apres: () => afficher() }) : null,
        // Options payantes des organisations (lot L8), chargées à la demande : l'éditeur les règle aussi sans entreprise à lui.
        etat.moi && etat.moi.plateforme ? ((zone) => (import("./views/options-organisation.mjs").then((m) => zone.append(m.sectionOptionsEditeur() || "")), zone))(h("div", { style: "text-align:left;margin-top:1.5rem" })) : null,
        etat.store.mode === "demo" ? bandeauDemo() : null,
        etat.store.mode === "supabase" ? h("button", { class: "secondaire", type: "button", onclick: async () => (await etat.store.deconnecter(), (etat.session = null), afficher()) }, tr("Se déconnecter")) : null
      )
    );
    document.title = tr("Aucun accès - Gestion");
    return;
  }
  // Une notification ouvre l'écran dans l'entreprise qu'elle concerne (« ?entite=… ») : on y passe si la personne y a accès. Avant elle, le
  // retour de l'Assistant d'une autre entreprise sur la même conversation WhatsApp (contre-relecture de la PR 355) : l'entreprise d'origine
  // revient avant que la coque soit construite, et « entite » quitte l'adresse (entrepriseAAfficher).
  let retourBrut = null;
  try {
    retourBrut = sessionStorage.getItem(CLE_RETOUR_ENTITE);
  } catch {
    retourBrut = null;
  }
  const choixEntite = entrepriseAAfficher({ hash: location.hash, active: etat.entiteId, accessibles: entitesAccessibles().map((e) => e.id), retourBrut });
  if (choixEntite.consommer) {
    try {
      sessionStorage.removeItem(CLE_RETOUR_ENTITE);
    } catch {
      // stockage refusé
    }
  }
  if (choixEntite.adresse) history.replaceState(history.state, "", choixEntite.adresse);
  // La Comptabilité ouvre la fiche d'une autre entreprise (« entite=…&retour=compta ») : en y revenant, l'entreprise du menu redevient celle d'avant.
  const avantCompta = etat.entiteId;
  const retourCompta = /^#\/comptabilite/.test(location.hash) && lireSession(CLE_RETOUR_COMPTA);
  if (retourCompta && retourCompta !== etat.entiteId && entitesAccessibles().some((e) => e.id === retourCompta)) changerEntite(retourCompta, { naviguer: false });
  // Parti ailleurs que sur une fiche : l'aller-retour est fini, revenir plus tard à la Comptabilité ne change plus l'entreprise du menu.
  else if (!retourCompta && !/[?&]retour=compta/.test(location.hash) && !/^#\/(dossier|reservation|partenaire|client|document|facture)\/[^/?]+/.test(location.hash)) oublierRetourCompta();
  if (choixEntite.entite) {
    changerEntite(choixEntite.entite, { naviguer: false });
    if (/[?&]retour=compta/.test(location.hash)) {
      try {
        sessionStorage.setItem(CLE_RETOUR_COMPTA, avantCompta);
      } catch {
        // stockage refusé : le menu reste sur l'entreprise de la fiche
      }
    }
    if (choixEntite.adresse) toast(tr("De retour dans {nom}.", { nom: entiteActive().nom }));
  }
  // Une notification ouvre toujours Aujourd'hui (sw.js, refonte de la coque) avec l'entreprise visée : le paramètre servi, l'adresse redevient « #/ ».
  if (/^#\/\?/.test(location.hash)) history.replaceState(history.state, "", "#/");
  // Une notification WhatsApp d'une conversation à trier n'a pas d'entreprise : depuis ZTP, on passe dans la première entreprise du numéro
  // où la personne lit la boîte, au lieu de retomber sur l'accueil.
  if (/^#\/whatsapp(\?|$)/.test(location.hash) && etat.brut.whatsapp_disponible === true && !whatsappVisible()) {
    const e = entitesAccessibles().find((x) => lecteurWhatsApp({ droitsEnBase: droitsWhatsAppEnBase(), entite: x, superAdmin: estSuperAdmin(), permissions: permissionsDe(x.id), voitTout: voitToutDans(x.id) }));
    if (e) changerEntite(e.id, { naviguer: false });
  }
  if (ecranVoucherSeul()) return afficherVoucherSeul();
  // Le menu dépend de l'entreprise active, des droits et des modules allumés (Réglages, Écrans) : on le refait quand l'un d'eux change.
  // La décision d'ouvrir un écran lit ce menu (decisionEcran) : la case « Onglet Assistant » et les droits du rôle (même nom, droits
  // changés) en font aussi partie (relecture R403-05).
  // Ses badges, eux, suivent à chaque affichage (majBadges).
  const cle = `${etat.entiteId}|${roleActif()}|${etat.session.id}|${langueChoisie()}|${MODULES.filter((m) => moduleActif(m.id)).map((m) => m.id).join(",")}|${comptaAuMenu()}|${salairesAuMenu()}|${whatsappVisible()}|${historiqueAssistant()}|${agentActif(etat.db.reglages)}|${[...permissionsDe(etat.entiteId)].sort().join(",")}`;
  const existante = racine.querySelector(".coque");
  if (!existante || existante.dataset.cle !== cle) {
    vider(racine).append(coque());
    racine.querySelector(".coque").dataset.cle = cle;
  }
  const hash = location.hash || "#/";
  const trouvee = ROUTES.find(([re]) => re.test(hash));
  // Une adresse inconnue, tapée ou d'un ancien favori : l'accueil, et une ligne qui le dit (FI-16).
  if (!trouvee) return void fermerAdresse(messageFermeture("inconnue"));
  const [re, cleRoute, vue] = trouvee;
  // Une adresse tapée, un favori ou un raccourci n'ouvrent pas un écran que l'entreprise active n'a pas (Jérémy, 12.11.2026).
  // Fermé par une option payante absente (lot L8), par le modèle métier ou par le rôle (FI-16) : l'accueil, avec une ligne qui le dit,
  // jamais un écran vide ni une erreur. Même règle que le menu : un écran du menu ne s'ouvre que pour qui a son entrée.
  const decision = decisionEcran(cleRoute, hash);
  if (!decision.ouvrir) return void fermerAdresse(messageFermeture(decision.raison, entiteActive().nom));
  const principal = document.getElementById("principal");
  // Contrat de routeur (29.11.2026, écrans WhatsApp et Assistant) : l'écran encore monté pour la même route peut prendre le changement d'adresse
  // à son compte (`naviguer(hash)` rend true) ; rien n'est alors remplacé (liste gardée, défilement, focus). Sans cette méthode, ou si elle
  // rend autre chose que true, l'écran est refait comme avant : les autres écrans ne changent pas.
  const monte = principal.firstElementChild;
  if (monte && monte.dataset && monte.dataset.route === cleRoute && typeof monte.naviguer === "function") {
    let pris = false;
    try {
      pris = monte.naviguer(hash) === true;
    } catch (err) {
      console.warn(err);
    }
    if (pris) {
      // Un rendu complet encore en route pour une adresse précédente est abandonné.
      ++rendu;
      return void finirAffichage(principal, monte, cleRoute, hash);
    }
  }
  document.documentElement.classList.remove("a-barre-action");
  window.G_COQUE.actionHaut(null);
  const moi = ++rendu;
  if (attenteSquelette) attenteSquelette.lever();
  let noeud;
  // Une première visite d'un écran télécharge son code : au-delà du délai (jeton --squelette-delai, 150 ms), un squelette tient la place
  // plutôt qu'un écran figé ; affiché, il reste au moins --squelette-min (400 ms), pour ne pas clignoter (MV-06).
  const { delai, min } = lireDureesSquelette();
  let montreA = null;
  const attente = hash !== derniereVue ? setTimeout(() => moi === rendu && (principal.replaceChildren(squelette(4)), (montreA = performance.now())), delai) : null;
  ouvertures++;
  try {
    noeud = await vue(...hash.match(re).slice(1));
    // Une navigation plus récente a pris le relais pendant le chargement : on abandonne celle-ci.
    if (moi !== rendu) return;
  } catch (err) {
    if (moi !== rendu) return;
    console.error(err);
    if (rechargerSiFichierDisparu(err && err.message)) return;
    noeud = h("div", { class: "vide" }, h("h1", null, tr("Cet écran n'a pas pu s'afficher")), h("p", null, err.message), FICHIER_DISPARU.test(String(err.message || "")) ? h("p", null, h("button", { class: "principal", type: "button", onclick: () => location.reload() }, tr("Recharger"))) : null, h("a", { href: "#/" }, tr("Retour à l'accueil")));
  } finally {
    ouvertures--;
    clearTimeout(attente);
  }
  const reste = resteSquelette({ montreA, maintenant: performance.now(), min });
  if (reste > 0) {
    await patienter(reste);
    if (moi !== rendu) return;
  }
  // Fiche introuvable (identifiant supprimé, faux ou d'une autre entreprise) : l'écran rend son état vide marqué data-introuvable
  // (introuvable(), views/commun.mjs) ; la coque le remplace par l'accueil et une ligne qui le dit (FI-16). Un autre état vide (accès
  // réservé, client en nom seul) reste à l'écran (relecture R403-01).
  if (noeud && noeud.dataset && noeud.dataset.introuvable !== undefined) {
    const titre = noeud.querySelector("h2, h1");
    return void fermerAdresse(messageIntrouvable(titre ? titre.textContent : tr("Fiche introuvable")));
  }
  titreAvaitLeFocus = !!(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains("titre-ecran"));
  if (/[?&]retour=compta/.test(hash)) noeud.prepend(h("a", { class: "retour retour-compta", href: lireSession("gestion-compta-adresse") || "#/comptabilite" }, tr("Comptabilité")));
  principal.replaceChildren(noeud);
  // La route de l'écran monté : un changement d'adresse sur la même route peut lui être confié (naviguer, plus haut).
  if (noeud.dataset) noeud.dataset.route = cleRoute;
  // Les pages à deux volets prennent exactement la hauteur restante de la fenêtre, bandeaux éventuels compris.
  document.documentElement.style.setProperty("--decalage", `${Math.round(principal.getBoundingClientRect().top + window.scrollY + 48)}px`);
  finirAffichage(principal, noeud, cleRoute, hash);
}

// Ce qui suit l'affichage d'un écran, qu'il soit neuf ou qu'il ait pris lui-même le changement d'adresse (naviguer).
function finirAffichage(principal, noeud, cleRoute, hash) {
  // Un nouvel écran : rien n'y est encore touché (un écran de saisie vide ne retient pas le rechargement d'une nouvelle version).
  nouvelEcran();
  // `data-large: true` pose un attribut vide : sa présence suffit (refonte fidèle, 07.12.2026 ; avant, un écran ainsi marqué restait étroit).
  principal.className = [noeud.dataset && noeud.dataset.large !== undefined ? "large" : "", noeud.dataset && noeud.dataset.plein !== undefined ? "plein" : ""].filter(Boolean).join(" ");
  document.title = `${(noeud.dataset && noeud.dataset.titre) || tr("Gestion")} - ${entiteActive().nom}`;
  // L'onglet « Plus » est marqué quand l'écran ouvert n'a pas d'onglet à lui.
  // Deux entrées partagent une route : « Ce que l'Assistant a fait » (#/agent/historique, route agent) et « Ce que l'outil note » (#/retours/notes).
  const historique = /^#\/agent\/historique/.test(location.hash);
  // L'écran de tous les jours qui porte l'écran affiché reste allumé (Partenaires sur Tarifs, Dossiers sur une fiche ou les demandes du site).
  const notes = /^#\/retours\/notes/.test(location.hash);
  const parent = parentDe(cleRoute);
  const onglets = ongletsMobiles();
  for (const a of document.querySelectorAll("nav [data-cle]")) {
    const c = a.dataset.cle;
    const propre = (c === cleRoute && !(cleRoute === "retours" && notes) && !(cleRoute === "agent" && historique)) || (c === "retours-notes" && notes) || (c === "agent-historique" && historique);
    const porteur = !!parent && c === parent && !a.closest(".menu-plus");
    a.toggleAttribute("aria-current", propre || porteur || (c === "plus" && !onglets.includes(cleRoute) && !onglets.includes(parent)));
  }
  // « Plus » de la barre latérale s'ouvre de lui-même quand l'écran affiché n'a que lui pour entrée.
  const menuPlus = document.querySelector(".menu-plus");
  if (menuPlus && !menuPlus.open && !parent && menuPlus.querySelector(`[data-cle="${historique ? "agent-historique" : notes ? "retours-notes" : cleRoute}"]`)) menuPlus.open = true;
  const premier = derniereVue === null;
  let mode = restaurerDefilement(hash);
  if (!mode && focusAFaire) mode = "neuf";
  focusAFaire = false;
  // L'écran place lui-même son défilement une fois en place, avant l'affichage (fils WhatsApp, fil-defilement.mjs).
  if (typeof noeud.apresInsertion === "function") noeud.apresInsertion();
  indicesDefilement(principal);
  placerFocus(principal, mode, hash, premier);
  derniereVue = hash;
  majBadges();
}

// Badges du menu, des onglets et de « Plus » remis à jour sur place à chaque affichage : une demande du site arrivée à la synchronisation,
// une demande confirmée ou une tâche cochée changent le chiffre sans refaire tout le menu.
// La pastille de l'Assistant suit ses réponses (agent-envois.mjs) : relue au démarrage et au retour sur l'onglet, badges remis à jour.
let pastilleBranchee = false;
function brancherPastille() {
  if (pastilleBranchee || !etat.store) return;
  pastilleBranchee = true;
  ecouterPastille(() => document.querySelector(".coque") && majBadges());
  chargerPastille(etat.store);
  demarrerRetours();
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && chargerPastille(etat.store));
}
function majBadges() {
  brancherPastille();
  const tous = tousEcrans();
  const poser = (lien, n, libelle) => {
    let b = lien.querySelector(".badge");
    if (!n) return void (b && b.remove());
    if (!b) {
      b = h("span", { class: "badge" });
      (lien.querySelector(".onglet-icone") || lien).append(b);
    }
    b.textContent = n;
    if (libelle) b.setAttribute("aria-label", libelle);
  };
  for (const e of tous) for (const a of document.querySelectorAll(`[data-cle="${e.cle}"]`)) poser(a, e.badge || 0, a.classList.contains("lien-ecran") && e.badge ? e.badgeLibelle || tr("{badge} en retard", { badge: e.badge }) : null);
  const onglets = ongletsMobiles();
  const plus = document.querySelector('button[data-cle="plus"]');
  if (plus) poser(plus, tous.filter((e) => !onglets.includes(e.cle)).reduce((n, e) => n + (e.badge || 0), 0), null);
}

// La boîte WhatsApp est-elle lisible dans une des entreprises de la personne ? (même règle que le canal en direct, plus bas)
const litWhatsAppQuelquePart = () => !!etat.brut && etat.brut.whatsapp_disponible === true && entitesAccessibles().some((x) => lecteurWhatsApp({ droitsEnBase: droitsWhatsAppEnBase(), entite: x, superAdmin: estSuperAdmin(), permissions: permissionsDe(x.id), voitTout: voitToutDans(x.id) }));
// L'aide des raccourcis clavier : son code arrive à l'ouverture (coque-aide.mjs), il ne pèse pas sur le premier écran (refonte fidèle, 07.12.2026).
function ouvrirAide() {
  return import("./coque-aide.mjs").then((m) => m.ouvrirAideClavier({ whatsapp: litWhatsAppQuelquePart() })).catch((err) => (console.error(err), toast(tr("L'aide n'a pas pu s'ouvrir. Réessayez."), true)));
}

// Raccourcis simples, actifs seulement quand on n'écrit pas dans un champ et qu'aucune fenêtre n'est ouverte.
let sequence = null;
document.addEventListener("keydown", (e) => {
  if (!etat.session || !etat.db || ecranVoucherSeul()) return;
  const k = e.key.toLowerCase();
  // Ctrl+K (Cmd+K sur Mac) ouvre la recherche partout, même pendant une saisie.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && k === "k" && !document.querySelector(".modal-fond")) return e.preventDefault(), ouvrirRecherche();
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if ((e.target && e.target.matches && e.target.matches("input, textarea, select, [contenteditable]")) || document.querySelector(".modal-fond")) return;
  if (sequence === "g") {
    sequence = null;
    const cibles = { t: "#/", d: "#/dossiers", c: "#/clients", ...(moduleActif("catalogue") ? { k: "#/catalogue" } : {}), f: "#/taches", ...(estAdmin() ? { r: "#/reglages" } : {}), ...(peut("journal.voir") ? { j: "#/journal" } : {}), ...(peut("analytics.voir") && peut("finances.voir") ? { a: "#/analyses" } : {}), ...(entitesAnalysables().length > 1 ? { v: "#/groupe" } : {}), ...(estSuperAdmin() ? { m: "#/admin" } : {}) };
    if (cibles[k]) (e.preventDefault(), (location.hash = cibles[k]));
    return;
  }
  if (k === "g") {
    sequence = "g";
    setTimeout(() => (sequence = null), 1200);
  } else if (k === "n") (e.preventDefault(), (location.hash = "#/dossiers/nouveau"));
  else if (k === "?") (e.preventDefault(), ouvrirAide());
  else if (k === "/") (e.preventDefault(), ouvrirRecherche());
});

// Un écran qui a des modifications non enregistrées pose `etat.garde` (Réglages, audit n° 38). Quitter par le menu, la recherche, un raccourci ou
// le bouton retour demande d'abord ; « Rester » remet l'adresse de l'écran ouvert sans le redessiner.
async function peutQuitter() {
  if (!etat.garde || !etat.garde()) return true;
  const ok = await confirmer(etat.garde.message ? tr(etat.garde.message) : tr("Les réglages modifiés ne sont pas enregistrés. Quitter sans enregistrer ?"), tr("Quitter sans enregistrer"), true, tr("Rester"));
  if (ok) etat.garde = null;
  return ok;
}
let retourEnCours = false;
window.addEventListener("hashchange", async () => {
  if (retourEnCours) return void (retourEnCours = false);
  // Un écran qui change son adresse sans se redessiner (Banque : mois, compte) donne l'adresse à jour.
  const ici = etat.garde && etat.garde.adresse ? etat.garde.adresse() : derniereVue;
  if (etat.garde && derniereVue && location.hash !== ici && !(await peutQuitter())) {
    retourEnCours = true;
    location.replace(ici);
    return;
  }
  etat.garde = null;
  afficher();
});

// L'outil reste ouvert des journées entières dans un onglet : quand une nouvelle version est publiée, un bandeau
// propose de recharger, sinon l'ancien code tourne jusqu'au prochain rechargement complet.
// Identifiant de la version en ligne : gestion/version.json, écrit au build avec l'empreinte de TOUS les fichiers de l'outil (.eleventy.js).
// Sans ce fichier (prévisualisation locale), l'ETag de app.mjs comme avant. Lu sans cache (Netlify sert /gestion/* en no-cache).
async function empreinteVersion() {
  try {
    const r = await fetch("version.json", { cache: "no-store" });
    if (r.ok) {
      const v = await r.json().catch(() => null);
      if (v && typeof v.version === "string" && v.version) return `v:${v.version}`;
    }
  } catch {
    // réseau absent : rien à comparer cette fois-ci
  }
  try {
    const r = await fetch("js/app.mjs", { method: "HEAD", cache: "no-store" });
    return r.ok ? r.headers.get("etag") || r.headers.get("last-modified") || "" : "";
  } catch {
    return "";
  }
}
let empreinteInitiale = "";
async function versionDisponible() {
  if (!empreinteInitiale) return false;
  const actuelle = await empreinteVersion();
  // Seulement deux empreintes de même nature : un version.json manqué une fois (réseau) ne doit pas faire comparer un ETag à une version.
  return !!actuelle && actuelle.startsWith("v:") === empreinteInitiale.startsWith("v:") && actuelle !== empreinteInitiale;
}
// Une nouvelle version est en ligne : l'outil se recharge tout seul au premier moment sûr (momentDeRecharger, direct-calc.mjs), en gardant
// l'écran et le dossier ouverts (l'adresse et l'entreprise restent). Pendant une saisie, le bandeau « Nouvelle version de Gestion » reste
// et le rechargement attend que la saisie soit enregistrée ou abandonnée. Jamais de perte de saisie.
let versionSignalee = false;
let derniereActivite = Date.now();
let enSaisie = false;
let finSaisie = 0;
for (const ev of ["pointerdown", "keydown", "input", "wheel", "touchstart", "scroll"]) window.addEventListener(ev, () => (derniereActivite = Date.now()), { capture: true, passive: true });
function rechargerSiSur({ retour = false } = {}) {
  if (!versionSignalee) return false;
  // Le rechargement attend tant qu'il y a quelque chose à perdre (rienAPerdre). Un écran de saisie vide et intouché (Nouveau dossier, Coller…),
  // une recherche, un filtre ou une fenêtre de lecture ne retiennent rien (19.11.2026).
  const saisie = !rienAPerdre();
  // « Juste après une saisie » : les trente secondes qui suivent sa fin, pas pour toute la suite de la journée.
  if (enSaisie && !saisie) finSaisie = Date.now();
  enSaisie = saisie;
  const apresSaisie = !!finSaisie && Date.now() - finSaisie < 30 * 1000;
  const ok = momentDeRecharger({ nouvelle: true, saisie, cache: document.visibilityState === "hidden", retour, inactifMs: Date.now() - derniereActivite, apresSaisie });
  if (ok) location.reload();
  return ok;
}
// Le bouton du bandeau, pour qui ne veut pas attendre : une saisie en cours fait d'abord poser la question.
function signalerVersion({ retour = false } = {}) {
  if (versionSignalee) return;
  versionSignalee = true;
  setInterval(() => rechargerSiSur(), 2000);
  if (rechargerSiSur({ retour })) return;
  // confirmer vient de l'import statique de ui.mjs : un import à la demande visait un fichier regroupé à empreinte (b/ui-XXXX.js) que la mise en
  // ligne suivante supprime, et le bouton plantait sans jamais recharger (20.11.2026). Si la question échoue quand même, on recharge :
  // la personne a cliqué elle-même.
  const recharger = async () => {
    try {
      if (!rienAPerdre() && !(await confirmer(tr("Une saisie est en cours : elle sera perdue si vous rechargez maintenant. Recharger quand même ?"), tr("Recharger quand même"), true, tr("Plus tard")))) return;
    } catch (err) {
      console.error(err);
    }
    location.reload();
  };
  document.body.append(h("div", { class: "bandeau-version", role: "status" }, h("span", null, tr("Nouvelle version de Gestion : rechargez pour l'avoir.")), h("button", { class: "principal petit", type: "button", onclick: recharger }, tr("Recharger"))));
}
// Vérifiée au retour sur l'onglet et toutes les 3 minutes, onglet caché compris.
async function surveillerVersion() {
  const initiale = await empreinteVersion();
  empreinteInitiale = initiale;
  if (!initiale) return;
  // Onglet caché aussi : une nouvelle version s'y installe sans que personne ne la voie arriver.
  const verifier = async (e) => {
    const retour = !!e && e.type === "visibilitychange" && document.visibilityState === "visible";
    if (versionSignalee) return void rechargerSiSur({ retour });
    if (await versionDisponible()) signalerVersion({ retour });
  };
  document.addEventListener("visibilitychange", verifier);
  setInterval(verifier, 3 * 60 * 1000);
}

// Un écran chargé à la demande dont le fichier n'existe plus : la page ouverte est d'une version précédente (les fichiers regroupés portent
// l'empreinte de leur contenu, une mise en ligne les remplace). On recharge la version en ligne, une fois par minute au plus, jamais pendant une
// saisie (l'erreur s'affiche alors comme avant, et le rechargement automatique de la nouvelle version prendra le relais).
const FICHIER_DISPARU = /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to load module script/i;
function rechargerSiFichierDisparu(message) {
  if (!FICHIER_DISPARU.test(String(message || "")) || !rienAPerdre()) return false;
  try {
    const dernier = Number(sessionStorage.getItem("gestion-recharge-fichier")) || 0;
    if (Date.now() - dernier < 60 * 1000) return false;
    sessionStorage.setItem("gestion-recharge-fichier", String(Date.now()));
  } catch {
    return false;
  }
  location.reload();
  return true;
}

// Une erreur que personne n'a rattrapée (une action sans message d'erreur prévu) ne passe plus sous silence : un message apparaît, au lieu
// d'un bouton qui ne fait rien. Les alertes sans importance des navigateurs sont ignorées.
let derniereErreur = { message: "", quand: 0 };
function signalerErreur(message) {
  if (!message || /ResizeObserver|^Script error\.?$|AbortError/i.test(message)) return;
  if (rechargerSiFichierDisparu(message)) return;
  if (message === derniereErreur.message && Date.now() - derniereErreur.quand < 5000) return;
  derniereErreur = { message, quand: Date.now() };
  console.error(message);
  toast(tr("Une erreur est survenue : {message}", { message }), true);
}
window.addEventListener("unhandledrejection", (e) => signalerErreur((e.reason && e.reason.message) || String(e.reason || "")));
window.addEventListener("error", (e) => signalerErreur(e.message));

// Ce que fait une autre personne (un dossier créé, un paiement noté) apparaît sans recharger : l'outil relit la base en silence
// au retour sur l'onglet puis chaque minute. L'écran n'est redessiné que s'il n'y a rien à perdre : pas de fenêtre ouverte,
// pas de champ en cours de saisie, pas d'éditeur de document. Dans les autres cas les données sont déjà à jour pour l'écran suivant.
// La liste des écrans de lecture est dans direct-calc.mjs (Demandes du site y compris, 19.11.2026).
// Une demande du site arrivée se dit comme telle (« Nouvelle demande du site. »), sans le chiffre devant quand il n'y en a qu'une.
const annoncerArrivees = (n) => toast(n > 1 ? tr("{n} nouvelles demandes du site.", { n }) : tr("Nouvelle demande du site."));
// Demandes du site à traiter dans l'entreprise affichée (pour annoncer une arrivée).
const demandesATraiter = () => ({ entite: etat.entiteId, ids: etat.db && siteVisible() ? aTraiter(etat.db.demandes_site || []).map((d) => d.id) : [] });
// Messages WhatsApp non lus (conversation et nombre) : un message de plus dans une conversation déjà non lue s'annonce aussi.
const whatsappNonLus = () => ({ entite: "whatsapp", ids: etat.brut && whatsappVisible() ? (etat.brut.whatsapp_conversations || []).filter((c) => c.non_lus > 0).map((c) => `${c.id}:${c.non_lus}`) : [] });
const annoncerWhatsApp = (n) => toast(n > 1 ? tr("{n} nouveaux messages WhatsApp.", { n }) : tr("Nouveau message WhatsApp."));
// Une fenêtre ouverte, un champ en cours de saisie ou une saisie pas encore enregistrée : rien ne doit être redessiné ni déclenché par-dessus.
// Une saisie est en cours si un champ visible (écran ou fenêtre ouverte) a été changé par la personne et pas encore enregistré (saisie.mjs,
// 19.11.2026). Avant, une fiche dossier ou client ouverte sans rien toucher comptait déjà : « Une saisie est en cours… » sans raison, et la
// nouvelle version ne s'installait jamais.
function saisieEnCours() {
  // Écran « Nouveau voucher » : aperçu, envoi ou correction en cours (attribut posé par l'écran lui-même).
  if (document.querySelector("#principal [data-occupe]")) return true;
  return champsModifies().length > 0;
}
// Redessiner un écran : seulement un écran de lecture, sans saisie, sans fenêtre ouverte par-dessus et sans curseur dans un champ
// (une recherche ou un filtre en cours de frappe garde son texte).
// Rien à perdre en rechargeant : pas de saisie, pas de réglages non enregistrés, et pas d'écran de saisie que la personne a commencé à remplir
// (un service ajouté par un bouton n'est dans aucun champ). Même règle pour le rechargement automatique, le bouton du bandeau et un écran disparu.
function rienAPerdre() {
  if (saisieEnCours()) return false;
  // Réponse WhatsApp retouchée (hors saisie pour ne pas figer l'écran, audit dev B2) : son brouillon ne vit qu'en mémoire, pas de rechargement.
  if (document.querySelector("#principal [data-brouillon]")) return false;
  if (etat.garde && etat.garde()) return false;
  return ecranDeLecture(location.hash) || !ecranTouche();
}
function ecranLibre() {
  return ecranDeLecture(location.hash) && !saisieEnCours() && !document.querySelector(".modal-fond") && !curseurDansUnChamp();
}
suivreSaisies();
// Contrat de routeur, second volet (29.11.2026) : des données ont changé, l'écran monté se met à jour lui-même (`actualiser({ raison, … })`,
// raison « direct », « synchro » ou « retour ») au lieu d'un hashchange synthétique qui le referait en entier. Rend vrai s'il l'a fait ; un
// écran sans cette méthode est refait comme avant.
async function actualiserEcran(raison, plan = {}) {
  const principal = document.getElementById("principal");
  const vue = principal && principal.firstElementChild;
  if (!vue || typeof vue.actualiser !== "function") return false;
  try {
    return (await vue.actualiser({ ...plan, raison })) === true;
  } catch (err) {
    console.warn(err);
    return false;
  }
}
function surveillerDonnees() {
  let derniere = 0;
  let derniereReussite = Date.now();
  let echecs = 0;
  let aRedessiner = false;
  // Un redessin retenu se voit de l'écran WhatsApp (audit dev B2) : tant qu'il attend, le fil affiché est en retard, rien n'est marqué lu.
  const retenir = (v) => void ((aRedessiner = v), (etat.redessinEnAttente = v));
  let annoncer = false;
  // Pastille visible quand la relecture échoue deux fois de suite (réseau coupé, session expirée) : sans elle, l'écran vieillit sans rien dire.
  const pastille = h("div", { class: "etat-synchro", role: "status", hidden: true });
  document.body.append(pastille);
  // Hors connexion : annoncé tout de suite par le navigateur (avion, tunnel), sans attendre deux relectures ratées.
  // L'outil n'enregistre rien sans réseau : on le dit, pour qu'une saisie ne soit pas crue sauvée.
  let hors = typeof navigator !== "undefined" && navigator.onLine === false;
  const majPastille = () => {
    // En démonstration, tout reste dans le navigateur : rien ne dépend du réseau, le bandeau tromperait (vu sur simulateur, où le réseau bascule).
    pastille.hidden = etat.store.mode !== "supabase" || (!hors && echecs < 2);
    if (hors) pastille.textContent = tr("Hors connexion : rien ne s'enregistre pour l'instant.");
    else if (echecs >= 2) pastille.textContent = tr("Connexion perdue : les données affichées datent de {duree}. Elles se mettent à jour dès que le réseau revient.", { duree: pluriel(Math.max(1, Math.round((Date.now() - derniereReussite) / 60000)), N_("minute"), N_("minutes")) });
    // Le bandeau posé sur la barre d'onglets fait remonter le « + » de sa hauteur ; hors connexion, les actions d'écriture se grisent
    // (relecture de la PR 363).
    const racine = document.documentElement;
    racine.classList.toggle("synchro-visible", !pastille.hidden);
    if (!pastille.hidden) racine.style.setProperty("--haut-synchro", `${pastille.offsetHeight}px`);
    racine.classList.toggle("hors-ligne", !pastille.hidden && hors);
    marquerHorsLigne();
  };
  // `force` : actualisation demandée par la personne (tirer pour actualiser), sans attendre les dix secondes ni la visibilité de l'onglet.
  // Elle renvoie ce qui s'est passé pour que l'écran le dise.
  const actualiser = async (force = false) => {
    if (!force && (document.visibilityState !== "visible" || Date.now() - derniere < 10000)) return null;
    derniere = Date.now();
    let resultat = "ignore";
    let erreur = null;
    const demandesAvant = demandesATraiter();
    const whatsappAvant = whatsappNonLus();
    try {
      resultat = await synchroniser();
      if (resultat !== "ignore") (echecs = 0), (derniereReussite = Date.now());
      if (resultat === "modifie" || resultat === "propre") retenir(true);
      if (resultat === "modifie") annoncer = true;
    } catch (err) {
      console.warn(err);
      echecs++;
      erreur = err;
    }
    majPastille();
    // Le compteur des demandes du site, des tâches et des retards suit chaque relecture, même quand l'écran ne peut pas être redessiné
    // (une saisie en cours) : avant le 19.11.2026, il fallait rafraîchir la page pour le voir changer.
    if (etat.session && document.querySelector(".coque")) majBadges();
    const arrivees = resultat === "modifie" ? nouvellesDemandes(demandesAvant, demandesATraiter()) : 0;
    // Sur l'écran WhatsApp, la conversation se redessine sous les yeux : pas d'annonce en plus.
    const messagesWa = resultat === "modifie" && !/^#\/whatsapp/.test(location.hash) ? nouvellesDemandes(whatsappAvant, whatsappNonLus()) : 0;
    if (messagesWa) annoncerWhatsApp(messagesWa);
    // Écran WhatsApp : mis à jour sur place, même pendant une saisie (le morceau qui a le focus attend, le reste suit).
    if (aRedessiner && etat.session && (await actualiserEcran("synchro"))) {
      retenir(false);
      annoncer = false;
      if (arrivees) annoncerArrivees(arrivees);
    } else if (aRedessiner && etat.session && ecranLibre()) {
      retenir(false);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      // Une demande du site arrivée se dit comme telle ; un autre changement reste « Données mises à jour ».
      if (arrivees) annoncerArrivees(arrivees);
      else if (annoncer && !force) toast(tr("Données mises à jour."));
      annoncer = false;
    } else if (arrivees) annoncerArrivees(arrivees);
    return { resultat, erreur };
  };
  // Un redessin retenu par une saisie (fenêtre ouverte, champ en cours) se fait dès qu'elle est finie, sans attendre la relecture suivante.
  setInterval(async () => {
    if (!aRedessiner || !etat.session) return;
    if (await actualiserEcran("synchro")) return void (retenir(false), (annoncer = false));
    if (!ecranLibre()) return;
    retenir(false);
    annoncer = false;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }, 2000);
  // En direct (Supabase Realtime, migration 47) : une ligne ajoutée ou changée dans une table suivie fait relire la base tout de suite, avec les
  // droits de la personne (la base ne prévient que celles qui peuvent lire la ligne, et la relecture passe par les mêmes règles).
  // Plusieurs événements rapprochés ne font qu'une relecture.
  let attente = null;
  const changementDistant = () => {
    clearTimeout(attente);
    attente = setTimeout(() => ((derniere = 0), actualiser(true)), 800);
  };
  if (etat.store.ecouter) {
    try {
      etat.store.ecouter(TABLES_EN_DIRECT, changementDistant);
    } catch (err) {
      // Pas de direct (réseau, migration 47 pas appliquée) : la relecture de chaque minute reste.
      console.warn(err);
    }
  }
  // Boîte WhatsApp en temps réel (20.11.2026, « comme WhatsApp Web ») : un événement sur une table WhatsApp fait relire seulement la boîte
  // (conversations, propositions, réglage) après 200 ms, sans les dossiers ni les clients, puis redessine l'écran WhatsApp ouvert (brouillon et
  // défilement gardés par l'écran), le badge et les non-lus. Un message modifié ou supprimé ne change pas la liste : l'écran ouvert se redessine
  // quand même, il relit les messages de la conversation à son rendu.
  const surWhatsApp = () => /^#\/whatsapp/.test(location.hash);
  const lecteurQuelquePart = () => !!etat.brut && etat.brut.whatsapp_disponible === true && entitesAccessibles().some((x) => lecteurWhatsApp({ droitsEnBase: droitsWhatsAppEnBase(), entite: x, superAdmin: estSuperAdmin(), permissions: permissionsDe(x.id), voitTout: voitToutDans(x.id) }));
  let lectureWhatsApp = false;
  let encoreWhatsApp = null;
  // `redessiner` : relire aussi tous les messages de la conversation ouverte (retour sur l'onglet, canal revenu, repli). `evenements` : ce que
  // Realtime a annoncé (lireEvenement), pour ne relire que les messages concernés de la conversation ouverte.
  async function relireWhatsApp({ redessiner = false, evenements = [], recents = false } = {}) {
    if (!etat.session || !etat.store.chargerWhatsApp || !lecteurQuelquePart()) return;
    // Une relecture à la fois ; ce qui arrive pendant la lecture la fait refaire juste après (rien n'est perdu).
    if (lectureWhatsApp) return void (encoreWhatsApp = { redessiner: redessiner || !!(encoreWhatsApp && encoreWhatsApp.redessiner), recents: recents || !!(encoreWhatsApp && encoreWhatsApp.recents), evenements: [...((encoreWhatsApp && encoreWhatsApp.evenements) || []), ...evenements] });
    lectureWhatsApp = true;
    const signatureAvant = signatureWhatsApp(etat.brut);
    const nonLusAvant = whatsappNonLus();
    let applique = false;
    let panne = false;
    try {
      applique = appliquerWhatsApp(await etat.store.chargerWhatsApp());
    } catch (err) {
      // Réseau coupé ou base injoignable : pas de nouvel essai rapproché (le repli et le retour du réseau relisent).
      console.warn(err);
      panne = true;
    } finally {
      lectureWhatsApp = false;
    }
    if (panne) return;
    // Une écriture était en cours (marquer lu, ranger) : on relit un peu plus tard plutôt que de perdre l'événement.
    if (!applique) return void setTimeout(() => relireWhatsApp({ redessiner, evenements, recents }), 300);
    if (document.querySelector(".coque")) majBadges();
    const arrivees = surWhatsApp() ? 0 : nouvellesDemandes(nonLusAvant, whatsappNonLus());
    if (arrivees) annoncerWhatsApp(arrivees);
    const ouverte = surWhatsApp() ? new URLSearchParams(location.hash.split("?")[1] || "").get("c") || "" : "";
    const plan = redessiner ? { tout: !!ouverte, ids: [], retires: [] } : { ...planMessages(evenements, ouverte), recents: recents && !!ouverte };
    const messagesAVoir = plan.tout || plan.recents || plan.ids.length > 0 || plan.retires.length > 0;
    if (surWhatsApp() && (messagesAVoir || signatureWhatsApp(etat.brut) !== signatureAvant)) {
      // Sur place : seuls les morceaux changés bougent, le brouillon, le curseur et le défilement restent (views/whatsapp.mjs). Sinon (écran
      // pas encore affiché) : tout de suite s'il n'y a rien à perdre, ou dès que la saisie est finie (voir plus haut).
      if (await actualiserEcran(redessiner ? "retour" : "direct", plan)) retenir(false);
      else if (ecranLibre()) window.dispatchEvent(new HashChangeEvent("hashchange"));
      else retenir(true);
    }
    if (encoreWhatsApp) {
      const suite = encoreWhatsApp;
      encoreWhatsApp = null;
      relireWhatsApp(suite);
    }
  }
  let attenteWhatsApp = null;
  let evenementsWhatsApp = [];
  // Plusieurs lignes changent ensemble (message, conversation, proposition) : un seul passage après ATTENTE_WHATSAPP_MS, qui relit la boîte et
  // seulement les messages annoncés de la conversation ouverte. La charge utile ne sert qu'à savoir quoi relire (lireEvenement).
  // Le premier événement ouvre le lot, les suivants s'y ajoutent sans repousser l'échéance : une rafale (20 messages en 2 s) s'affiche au fil de
  // l'eau, toutes les 200 ms au plus, au lieu d'attendre qu'elle s'arrête (mesuré le 29.11.2026).
  const changementWhatsApp = (table, charge) => {
    evenementsWhatsApp.push(lireEvenement(table, charge));
    if (attenteWhatsApp) return;
    attenteWhatsApp = setTimeout(() => {
      attenteWhatsApp = null;
      const lot = evenementsWhatsApp;
      evenementsWhatsApp = [];
      relireWhatsApp({ evenements: lot });
    }, ATTENTE_WHATSAPP_MS);
  };
  // Repli tant que le canal WhatsApp n'est pas SUBSCRIBED : relecture ciblée toutes les 5 s sur l'écran WhatsApp, toutes les 20 s ailleurs
  // (badge). La pastille « Direct coupé » de l'écran suit l'état du canal.
  let repli = null;
  let repliMs = null;
  const etatWhatsApp = () => (etat.store.etatDirect ? etat.store.etatDirect().whatsapp : "abonne");
  const majRepli = () => {
    const ms = intervalleRepli({ abonne: etatWhatsApp() === "abonne", ecranWhatsApp: surWhatsApp(), actif: lecteurQuelquePart() });
    for (const p of document.querySelectorAll(".wa-direct")) p.hidden = !directCoupe(etatWhatsApp());
    if (ms === repliMs) return;
    clearInterval(repli);
    repli = null;
    repliMs = ms;
    // Sur l'écran WhatsApp, le fil ouvert est relu aussi : un statut « remis » ou « lu » ne change pas la liste, il se verrait sinon trop tard.
    // Seulement les 50 derniers (réseau faible, c'est justement là que le canal tombe) : les plus anciens affichés restent.
    if (ms) repli = setInterval(() => document.visibilityState === "visible" && relireWhatsApp({ recents: surWhatsApp() }), ms);
  };
  // Le canal revient (« abonné » après une coupure ou une reconnexion forcée) : rien de ce qui est arrivé entre-temps n'a été annoncé, on
  // relit (audit I10). Le canal ne signale que les changements : un « abonné » après le premier est toujours un retour.
  let etatPrecedent = null;
  const surEtatWhatsApp = (e) => {
    if (e === "abonne" && etatPrecedent !== null) relireWhatsApp({ redessiner: true });
    etatPrecedent = e;
    majRepli();
  };
  if (etat.store.ecouterWhatsApp && lecteurQuelquePart()) {
    try {
      etat.store.ecouterWhatsApp(TABLES_WHATSAPP, changementWhatsApp, { surEtat: surEtatWhatsApp });
    } catch (err) {
      console.warn(err);
    }
    majRepli();
    window.addEventListener("hashchange", () => setTimeout(majRepli, 0));
  }
  // Retour sur l'onglet, réseau revenu, page restaurée (iPhone) : jeton rafraîchi, canaux refaits s'ils ne sont pas « joined », et une relecture
  // ciblée immédiate pour rattraper ce qui est arrivé pendant l'absence.
  // Après plus de 20 s en arrière-plan (iPhone en veille), le WebSocket peut sembler ouvert alors qu'il est mort jusqu'au prochain battement :
  // les canaux sont refaits de force, et leur retour à « abonné » relit la boîte (audit I10).
  let cacheLe = null;
  const reveiller = () => {
    if (!etat.session) return;
    const longue = cacheLe !== null && Date.now() - cacheLe > 20_000;
    cacheLe = null;
    if (etat.store.reveillerDirect) etat.store.reveillerDirect({ forcer: longue }).catch((err) => console.warn(err));
    relireWhatsApp({ redessiner: true });
  };
  document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? reveiller() : (cacheLe = Date.now())));
  window.addEventListener("online", reveiller);
  window.addEventListener("pageshow", (e) => e.persisted && reveiller());
  document.addEventListener("visibilitychange", () => actualiser());
  window.addEventListener("online", () => ((hors = false), majPastille(), actualiser()));
  window.addEventListener("offline", () => ((hors = true), majPastille()));
  majPastille();
  setInterval(() => actualiser(), 60 * 1000);
  return actualiser;
}

// Tirer pour actualiser : seulement dans l'application installée sur l'écran d'accueil (Safari y offre ce geste dans l'onglet, pas dans l'application).
// Le module ne se charge que là. Une nouvelle version de l'outil recharge la page ; sinon les données sont relues sans recharger.
const installee = () => window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
function installerTirer(actualiser) {
  if (!installee() || !("ontouchstart" in window)) return;
  import("./tirer.mjs").then(({ installerTirer: installer }) =>
    installer({
      bloque: () => !etat.session || saisieEnCours(),
      actualiser: async () => {
        const [nouvelle, lecture] = await Promise.all([versionDisponible(), actualiser(true)]);
        if (nouvelle) return { rechargement: true };
        return { ...(lecture || { resultat: "ignore" }), demo: etat.store.mode !== "supabase" };
      },
    })
  );
}

init()
  .then(afficher)
  // Repère de mesure : le premier écran est affiché et utilisable (temps d'ouverture, voir docs/gestion/mise-en-route.md).
  .then(() => performance.mark && performance.mark("gestion-pret"))
  .then(() => {
    // L'avance ne doit jamais pouvoir empêcher la suite du démarrage.
    try {
      avancerEcransDesOnglets();
    } catch (err) {
      console.warn(err);
    }
  })
  // Le service worker (rappels, page hors connexion, fichiers regroupés gardés) s'installe pour tout le monde, après le premier écran.
  // Avant le 19.11.2026, seulement en activant les rappels : les autres rechargeaient tout à chaque ouverture.
  .then(() => { if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(() => {}); })
  .then(surveillerVersion)
  .then(surveillerDonnees)
  .then(installerTirer)
  .catch((err) => {
    console.error(err);
    // Page ouverte avant une mise en ligne : le module de connexion à la base (store-supabase-….js) n'existe plus sous son ancien nom. Rien
    // n'est encore saisi au démarrage : on recharge la version en ligne une fois (au plus une fois par minute) au lieu d'afficher l'erreur.
    if (FICHIER_DISPARU.test(String((err && err.message) || ""))) {
      try {
        const dernier = Number(sessionStorage.getItem("gestion-recharge-demarrage")) || 0;
        if (Date.now() - dernier > 60 * 1000) {
          sessionStorage.setItem("gestion-recharge-demarrage", String(Date.now()));
          return void location.reload();
        }
      } catch {}
    }
    // Réseau absent et copie de la feuille du jour sur ce téléphone : on l'affiche en lecture seule au lieu de l'écran d'erreur.
    try {
      if (localStorage.getItem(CLE_HORS_LIGNE) && (navigator.onLine === false || /failed to fetch|networkerror|load failed|network/i.test(String(err && err.message)))) return void location.replace("hors-ligne.html");
    } catch {}
    vider(racine).append(h("div", { class: "vide" }, h("h1", null, tr("Connexion à la base impossible")), h("p", null, err.message), h("button", { class: "principal", onclick: () => location.reload() }, tr("Réessayer"))));
  });
