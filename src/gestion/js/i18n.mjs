// Langue de l'interface : français ou anglais. Une personne peut aussi choisir le thaï (lot L16, migration 237) : les écrans qui ont des
// textes thaïs (voucher seul, factures pour la fiduciaire en écran simple, écran du partenaire chauffeur) s'affichent alors en thaï, et
// tous les autres en anglais, la seule langue de repli (jamais un mélange de français et d'anglais). Avant la connexion : celle gardée dans ce navigateur, sinon celle du navigateur si l'outil la propose,
// sinon l'anglais. Hors navigateur (logique pure, tests, fonctions) : le français, langue dans laquelle les textes sont écrits.
// Les textes du code sont écrits en français et servent de clé : tr("Nouveau dossier") rend le texte français tel quel
// ou sa traduction (i18n-en.mjs). Une clé sans traduction s'affiche en français et se retrouve dans manquants().
// Le fichier ne dépend pas du navigateur, pour que la logique pure et les tests puissent l'utiliser.

// Langues complètes de l'interface (et des organisations : organisations.langue n'accepte que celles-ci).
export const LANGUES = [
  { code: "fr", nom: "Français", locale: "fr-CH" },
  { code: "en", nom: "English", locale: "en-GB" },
];
// Le thaï : une langue de personne (profils.langue), pas d'organisation. Ses écrans ont leurs propres textes et dates (textes-thai.mjs,
// courses-partenaire-calc.mjs) ; le reste de l'interface est en anglais, dates et nombres compris.
export const THAI = { code: "th", nom: "ไทย", repli: "en" };
// Les langues qu'une personne peut choisir pour son compte (Mon compte, invitation, compte partenaire).
export const LANGUES_PERSONNE = [...LANGUES, THAI];
const CLE_STOCKAGE = "gestion-langue";

// Le dictionnaire anglais (110 Ko) ne se charge que si la langue est l'anglais : en français il ne coûte rien au premier écran.
// definirLangue et forcerLangue lancent le chargement, pretLangue() le rend attendable avant d'afficher.
let EN = {};
let chargement = null;
function chargerAnglais() {
  if (!chargement) chargement = import("./i18n-en.mjs").then((m) => void (EN = m.EN));
  return chargement;
}
export const pretLangue = () => (langueActive() === "en" ? chargerAnglais() : Promise.resolve());

let langue = "fr";
const absents = new Set();

// La langue des textes de l'interface (tr, dates, nombres) : « fr » ou « en ». Une personne en thaï lit l'interface en anglais.
export const langueActive = () => (langue === THAI.code ? THAI.repli : langue);
// La langue choisie par la personne, thaï compris : elle décide des écrans qui ont des textes thaïs.
export const langueChoisie = () => langue;
export const enThai = () => langue === THAI.code;
export const estLangue = (code) => LANGUES_PERSONNE.some((l) => l.code === code);
export const localeActive = () => LANGUES.find((l) => l.code === langueActive()).locale;

// Langue gardée dans ce navigateur : elle sert avant la connexion et quand le compte n'en a pas encore.
export function langueStockee() {
  try {
    const v = localStorage.getItem(CLE_STOCKAGE);
    return estLangue(v) ? v : null;
  } catch {
    return null;
  }
}

// `garder` faux : la langue vaut pour cette visite, sans rester dans le navigateur (seul un choix, ou la langue d'un compte, y est gardé).
export function definirLangue(code, { garder = true } = {}) {
  if (!estLangue(code)) return false;
  langue = code;
  if (langueActive() === "en") chargerAnglais();
  try {
    if (garder) localStorage.setItem(CLE_STOCKAGE, code);
  } catch {
    // stockage refusé : la langue vaut pour cette visite seulement
  }
  if (typeof document !== "undefined") document.documentElement.lang = langueActive();
  return true;
}

// Pour les tests et la première ouverture : change la langue sans toucher au stockage.
export function forcerLangue(code) {
  if (!estLangue(code)) return;
  langue = code;
  if (langueActive() === "en") chargerAnglais();
}

// La première langue préférée du navigateur que l'outil propose en entier (« fr-BE » vaut « fr »), sinon l'anglais. Le thaï ne se
// déduit pas du navigateur : il se choisit pour le compte (un navigateur thaï lit l'anglais avant la connexion, comme avant).
export function langueDuNavigateur(preferences = []) {
  for (const p of preferences) {
    const code = String(p || "").toLowerCase().split("-")[0];
    if (LANGUES.some((l) => l.code === code)) return code;
  }
  return "en";
}

// Au chargement dans un navigateur, avant la connexion (la langue du compte prend ensuite le relais). Rien n'est enregistré :
// seul un choix de la personne est gardé.
// Dans un navigateur seulement : sous Node (logique pure, tests, même avec une page simulée), la langue reste le français.
const dansUnNavigateur = typeof document !== "undefined" && typeof navigator !== "undefined" && !String(navigator.userAgent || "Node.js").startsWith("Node.js");
// La langue de quelqu'un qui n'a rien choisi.
export const langueSansChoix = () => (dansUnNavigateur ? langueDuNavigateur(navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) : "fr");
if (dansUnNavigateur) {
  langue = langueStockee() || langueSansChoix();
  if (document.documentElement) document.documentElement.lang = langueActive();
}

const remplacer = (texte, vars) => (vars ? texte.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : texte);

// Texte de l'interface dans la langue active. Les variables {nom} sont remplacées par vars.nom.
export function tr(fr, vars) {
  if (langueActive() === "fr") return remplacer(fr, vars);
  const en = EN[fr];
  if (en === undefined) {
    absents.add(fr);
    return remplacer(fr, vars);
  }
  return remplacer(en, vars);
}

// Un texte dans la langue d'une AUTRE personne (message à un invité, réponse à un client), sans changer celle de l'interface.
// `dictionnaire` : les traductions chargées d'emblée par l'appelant (i18n-en-neutre.mjs), le grand dictionnaire n'étant pas là quand
// l'interface est en français. Marquer le texte avec N_() pour que le test de traduction le voie.
export const trDans = (code, fr, vars, dictionnaire = {}) => remplacer(code === "fr" ? fr : dictionnaire[fr] ?? EN[fr] ?? fr, vars);

// Marque un texte à traduire plus tard (constantes de module, listes) : on le traduit à l'affichage avec tr().
export const N_ = (fr) => fr;

// « 3 jours » : la règle du pluriel change d'une langue à l'autre (0 jour en français, 0 days en anglais).
// Un texte contenant {n} est une phrase complète (« {n} dossier sélectionné »), sinon le nombre est placé devant.
export function pluriel(n, un, plusieurs, vars) {
  const plur = langueActive() === "fr" ? n > 1 : n !== 1;
  const cle = plur ? plusieurs : un;
  return cle.includes("{n}") ? tr(cle, { n, ...vars }) : `${n} ${tr(cle, vars)}`;
}

export const manquants = () => [...absents];

// Noms de mois et de jours dans la langue de l'interface (les documents et messages gardent leur propre langue).
const enUtc = (iso) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +(iso.slice(8, 10) || 1)));
const format = (iso, options) => enUtc(iso).toLocaleDateString(localeActive(), { ...options, timeZone: "UTC" });
export const moisLong = (iso) => format(iso, { month: "long" });
export const moisCourt = (iso) => format(iso, { month: "short" });
// « mercredi 29 octobre » / « Wednesday 29 October », avec une majuscule initiale. Un jour « AAAA-MM-JJ » (jourLocal, le fuseau de l'entreprise) se lit
// à minuit UTC et s'écrit en UTC : aucun fuseau de l'appareil ne le décale. Une date (objet) garde la lecture de l'appareil.
export function dateLongue(d = new Date()) {
  const t = typeof d === "string" ? format(d, { weekday: "long", day: "numeric", month: "long" }) : d.toLocaleDateString(localeActive(), { weekday: "long", day: "numeric", month: "long" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
// « 29 octobre 2026 » / « 29 October 2026 ».
export const dateComplete = (iso) => format(iso, { day: "numeric", month: "long", year: "numeric" });
