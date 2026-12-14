// Coque de Gestion (lot « Coque », 30.11.2026, constats FI-04, FI-10, FI-14, FI-16 et MV-06 du second audit) : les règles sans navigateur.
// app.mjs et views/journal.mjs s'en servent ; tests/gestion-coque.test.js les vérifie.
import { tr, N_ } from "./i18n.mjs";
import { ROLES_SYSTEME, PERMISSIONS } from "./defauts.mjs";

// ---- Squelette (MV-06) ---------------------------------------------------------------------------------------
// Deux jetons de css/app.css (:root) : --squelette-delai (150 ms) et --squelette-min (400 ms). Un écran prêt avant le délai ne montre rien ;
// un squelette affiché reste au moins la durée minimale, pour ne jamais clignoter. Valeurs de repli si la feuille n'est pas lue.
export const SQUELETTE_DELAI_MS = 150;
export const SQUELETTE_MIN_MS = 400;

// « 150ms », « 0.4s » ou « 400 » en millisecondes ; une valeur illisible rend le défaut.
export function dureeMs(valeur, defaut) {
  const m = /^\s*(\d*\.?\d+)\s*(ms|s)?\s*$/.exec(String(valeur ?? ""));
  if (!m) return defaut;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) && n >= 0 ? n : defaut;
}

// Combien de temps garder encore le squelette quand l'écran est prêt. `montreA` : l'heure d'affichage du squelette (null s'il n'a pas paru).
export function resteSquelette({ montreA, maintenant, min = SQUELETTE_MIN_MS }) {
  if (montreA === null || montreA === undefined) return 0;
  return Math.max(0, min - (maintenant - montreA));
}

// ---- Menu (FI-10) ------------------------------------------------------------------------------------------------
// Ce qui ne va pas dans un menu : un titre de groupe repris par une de ses entrées, une entrée en double (même écran ou même libellé),
// une entrée sans libellé ou sans adresse, un groupe sans entrée. `sections` : [{ titre, items: [{ cle, libelle, href }] }]. Liste vide : tout va.
export function defautsMenu(sections) {
  const defauts = [];
  const cles = new Map();
  for (const s of sections) {
    if (!s.titre) defauts.push({ type: "groupe-sans-titre" });
    if (!s.items || !s.items.length) defauts.push({ type: "groupe-vide", groupe: s.titre });
    const libelles = new Set();
    for (const e of s.items || []) {
      if (!e || !e.libelle || !e.href) defauts.push({ type: "entree-vide", groupe: s.titre, cle: e && e.cle });
      if (!e) continue;
      if (e.libelle && e.libelle === s.titre) defauts.push({ type: "titre-repete", groupe: s.titre, cle: e.cle });
      if (libelles.has(e.libelle)) defauts.push({ type: "libelle-double", groupe: s.titre, cle: e.cle });
      libelles.add(e.libelle);
      if (cles.has(e.cle)) defauts.push({ type: "ecran-double", groupe: s.titre, cle: e.cle });
      cles.set(e.cle, s.titre);
    }
  }
  return defauts;
}

// ---- Changer d'entreprise (07.12.2026) ---------------------------------------------------------------------------
// On reste sur le même écran pour comparer ; une fiche (dossier, client, partenaire, service, document, conversation) appartient à
// l'entreprise quittée : on ouvre sa liste. Les filtres de l'adresse visent aussi des objets de là-bas, ils ne suivent pas.
const LISTE_DE_LA_FICHE = { dossier: "dossiers", doc: "dossiers", client: "clients", partenaire: "partenaires", reservation: "reservations" };
export function adresseApresEntreprise(hash) {
  const parties = String(hash || "").split("?")[0].split("/").slice(1);
  const ecran = parties[0] || "";
  // La boîte WhatsApp ramène d'elle-même dans une entreprise du numéro (app.mjs) : y rester annulerait le choix qu'on vient de faire.
  if (!ecran || ecran === "whatsapp") return "#/";
  if (LISTE_DE_LA_FICHE[ecran]) return `#/${LISTE_DE_LA_FICHE[ecran]}`;
  // Une rubrique n'est pas un objet : elle reste (Statistiques, Mes retours, relevés de la Comptabilité sans leur mois).
  if (ecran === "analyses" || ecran === "retours") return `#/${parties.join("/")}`;
  if (ecran === "fiduciaire" && parties[1] === "releves") return "#/fiduciaire/releves";
  return `#/${ecran}`;
}

// ---- Écrans ouverts par leur adresse (FI-16) ---------------------------------------------------------------------
// Clés de route qui ont une entrée au menu : leur adresse ne s'ouvre que si la personne a cette entrée (rôle, modèle métier, options).
// Les autres (fiche d'un dossier, d'un client, d'un document, nouveau dossier, composants) suivent leur propre règle.
export const CLES_DU_MENU = ["tableau", "reservations", "soir", "taches", "whatsapp", "messages", "automatismes", "demandes", "bandeau", "prix-site", "agent", "dossiers", "clients", "catalogue", "partenaires", "tarifs", "trajets", "regles", "temps-trajets", "analyses", "groupe", "a-verifier", "journal", "reglages", "import", "champs", "admin", "salaires", "comptabilite", "agent-historique", "retours", "retours-notes"];

// Décision pour une adresse : { ouvrir: true } ou { ouvrir: false, raison } (« inconnue », « option », « entreprise », « compte »).
// `route` : la clé de route trouvée (null : aucune route). `moduleFerme` : le module de l'écran n'existe pas ou est éteint ici.
// `optionAbsente` : ce module tient à une option payante que l'organisation n'a pas. `auMenu` : les clés du menu de la personne.
// `exception` : l'écran reste ouvert hors menu par une règle écrite ailleurs (Fiduciaire éteinte, rouverte depuis les Réglages, D10).
export function ouvertureEcran({ route, moduleFerme = false, optionAbsente = false, auMenu = [], exception = false, adresseAModule = false }) {
  if (!route) return { ouvrir: false, raison: "inconnue" };
  if (moduleFerme) return { ouvrir: false, raison: optionAbsente ? "option" : "entreprise" };
  // Une adresse rattachée à un module par elle-même (#/assistant, #/memoire, clé de route « reglages ») : le module décide, l'écran garde sa règle.
  if (adresseAModule || exception) return { ouvrir: true };
  if (CLES_DU_MENU.includes(route) && !auMenu.includes(route)) return { ouvrir: false, raison: "compte" };
  return { ouvrir: true };
}

const RAISONS = {
  inconnue: N_("Cette adresse ne mène à aucun écran. Voici l'accueil."),
  option: N_("Cet écran n'est pas activé pour votre organisation."),
  entreprise: N_("Cet écran n'existe pas dans {entreprise}. Voici l'accueil."),
  compte: N_("Cet écran n'est pas ouvert à votre compte dans {entreprise}. Voici l'accueil."),
};
export const messageFermeture = (raison, entreprise = "") => tr(RAISONS[raison] || RAISONS.inconnue, { entreprise });
// Fiche introuvable (dossier, client, document, partenaire, réservation) : son titre, puis le retour à l'accueil.
export const messageIntrouvable = (titre) => tr("{titre}. Voici l'accueil.", { titre });

// ---- Focus au retour (point 6) --------------------------------------------------------------------------------------
// Ce qui permet de retrouver l'élément d'origine dans l'écran refait : son id, sinon l'adresse du lien, sinon son rang parmi les éléments
// focalisables du contenu. `el` : { id, href, rang } lus par app.mjs. null : rien à retrouver.
export function descripteurFocus({ id = "", href = "", rang = -1 } = {}) {
  if (id) return { id };
  if (href) return { href };
  if (rang >= 0) return { rang };
  return null;
}

// ---- Journal (FI-14) -------------------------------------------------------------------------------------------------
// La base écrit le libellé d'une ligne du journal une fois pour toutes (migration 11, journaliser) : « facture HM2026… » pour un document,
// le nom du rôle pour un rôle. Les deux mots qui viennent de l'outil se traduisent ici par leur clé, à l'affichage, pour les anciennes
// lignes comme pour les nouvelles : le type du document (clé de documents.type, premier mot du libellé) et le nom d'un rôle créé avec
// l'entreprise (ROLES_SYSTEME). Un rôle renommé, une tâche, un client : écrits par l'agence, laissés tels quels.
const TYPES_DOCUMENT = { devis: N_("devis"), facture: N_("facture"), facture_locale: N_("facture locale") };
const NOMS_ROLES = new Set(ROLES_SYSTEME.map((r) => r.nom));
export function libelleJournal(table, libelle) {
  const texte = String(libelle ?? "");
  if (!texte) return "";
  if (table === "documents") {
    const espace = texte.indexOf(" ");
    const type = espace < 0 ? texte : texte.slice(0, espace);
    if (TYPES_DOCUMENT[type]) return `${tr(TYPES_DOCUMENT[type])}${espace < 0 ? "" : texte.slice(espace)}`;
  }
  if (table === "roles" && NOMS_ROLES.has(texte)) return tr(texte);
  return texte;
}
// Valeur de la portée d'un rôle dans le détail d'une ligne : les mots de l'écran Administration (views/admin.mjs, PORTEES).
const PORTEES = { toute: N_("Tous les dossiers de l'entreprise"), mes_dossiers: N_("Seulement les dossiers dont la personne est responsable ou qu'elle a créés") };
export const porteeJournal = (v) => (PORTEES[v] ? tr(PORTEES[v]) : null);
// Liste de droits d'un rôle (codes de defauts.mjs, PERMISSIONS) : leurs libellés, comme dans l'écran des rôles. Un code inconnu reste tel quel.
const LIBELLES_DROITS = new Map(PERMISSIONS.map((p) => [p.code, p.libelle]));
export const droitsJournal = (v) => (Array.isArray(v) && v.every((x) => typeof x === "string" && LIBELLES_DROITS.has(x)) ? (v.length ? v.map((x) => tr(LIBELLES_DROITS.get(x))).join(", ") : tr("vide")) : null);

// ---- Barre du bas du téléphone (refonte de la coque, 06.12.2026) -------------------------------------------------------------------------
// Toujours cinq places : Aujourd'hui, Dossiers, Dire (au centre), Argent, Plus. Sans droit de voir l'argent, Clients prend la place d'Argent
// (le taxi sans droit comptable d'abord, mais toute personne sans ce droit : une place vide au pouce ne sert à rien).
export function ongletsBarre({ voitArgent = false } = {}) {
  return ["tableau", "dossiers", "dire", voitArgent ? "argent" : "clients", "plus"];
}


// ---- Menu fidèle à la maquette D (07.12.2026) ------------------------------------------------------------------------------------------
// La barre latérale ne garde que les écrans de tous les jours : Aujourd'hui, Dossiers (Courses en taxi), Clients, Partenaires (Catalogue en
// agence), Argent, Assistant, puis Réglages sous un trait. Tout le reste des écrans ouverts à la personne passe dans « Plus » (dépliable sous
// Réglages au bureau, feuille au téléphone) : aucune entrée ne disparaît.
// `groupes` : les sections de ecrans() ({ titre, items: [{ cle, … }] }). `agence` : Catalogue avant Partenaires.
export function partagerMenu(groupes, { agence = false } = {}) {
  const items = groupes.flatMap((g) => g.items);
  const a = (cle) => items.find((e) => e.cle === cle) || null;
  const repertoire = agence ? a("catalogue") || a("partenaires") : a("partenaires") || a("catalogue");
  const principales = [a("tableau"), a("dossiers"), a("clients"), repertoire, a("comptabilite"), a("agent")].filter(Boolean);
  const reglages = a("reglages");
  const pris = new Set([...principales, reglages].filter(Boolean).map((e) => e.cle));
  const autres = groupes.map((g) => ({ ...g, items: g.items.filter((e) => !pris.has(e.cle)) })).filter((g) => g.items.length);
  return { principales, reglages, autres };
}

// L'écran de tous les jours qui porte un écran secondaire : il reste allumé dans la barre (Tarifs sous Partenaires, Demandes du site sous Dossiers…).
const PARENTS = { soir: "tableau", taches: "tableau", feuille: "tableau", reservations: "dossiers", demandes: "dossiers", tarifs: "partenaires", trajets: "partenaires", regles: "partenaires", "temps-trajets": "partenaires", analyses: "comptabilite", groupe: "comptabilite", salaires: "comptabilite" };
export const parentDe = (cle) => PARENTS[cle] || null;
