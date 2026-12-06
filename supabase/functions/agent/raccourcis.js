// Agent de Gestion : les demandes que l'Assistant traite SANS appeler le modèle (06.12.2026, refonte, tâche 5 « Qui part demain ? »).
// Quelques mots, aucune donnée de client, aucun doute possible sur ce que la personne veut : l'Assistant n'a rien à comprendre ni à calculer, il
// montre le Point du soir de demain (écran existant). Pas d'attente (une seconde de moins qu'un tour de modèle), pas de coût, pas de crédit entamé.
// Tout ce qui n'est pas reconnu avec certitude va au modèle comme avant. Une erreur de reconnaissance coûte une carte « rappels » de trop (sans écriture) ;
// l'inverse, une phrase qui change quelque chose (annuler, modifier, écrire à un client), n'est jamais reconnue ici.
// Sans dépendance. Copie identique dans src/gestion/js/agent-raccourcis.mjs (un test les compare).

const plat = (t) =>
  String(t || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Distance d'édition d'au plus 1 (une faute de frappe : lettre en trop, en moins, changée ou deux lettres échangées).
function presque(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  if (a.length === b.length) {
    let diff = 0;
    let i = 0;
    for (; i < a.length; i++) if (a[i] !== b[i]) diff++;
    if (diff === 1) return true;
    for (i = 0; i < a.length - 1; i++) if (a[i] !== b[i] && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)) return true;
    return false;
  }
  const [court, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < court.length && court[i] === long[i]) i++;
  return court.slice(i) === long.slice(i + 1);
}
const parmi = (mot, liste) => liste.some((x) => presque(mot, x));

const DEMAIN = ["demain", "tomorrow", "tomorow"];
// Le départ, le pickup ou le rappel : la question porte sur ceux qui partent, pas sur un client.
const PART = ["part", "partent", "partir", "partira", "partiront", "depart", "departs", "leaves", "leave", "leaving", "go", "goes", "going", "pickup", "pickups", "rappel", "rappels", "reminder", "reminders", "remind", "rappeler", "rappelle"];
const QUI = ["qui", "who", "whos", "ceux", "tous", "all", "everyone", "everybody", "les", "the", "des", "mes", "my", "liste", "list", "combien", "how", "many", "voir", "show", "montre", "affiche"];
// Un mot qui change de métier : jamais un raccourci (annuler, écrire, modifier, un prix, la météo).
const AUTRE = /annul|cancel|modif|chang|decal|delay|postpone|report|meteo|weather|storm|tempete|bateau|boat|prix|price|paye|paid|payment|dossier|\bclient\b|voucher|envoie a\b|send to\b|ecris|write|ajoute|add |cree|create/;

// { genre: "rappels", jour: "demain" } ou null. Une phrase longue (un message collé, un contexte) n'est jamais un raccourci.
export function raccourciDe(texte) {
  const brut = String(texte || "");
  if (!brut.trim() || brut.length > 80 || /\n/.test(brut.trim())) return null;
  const t = plat(brut);
  if (!t || AUTRE.test(t)) return null;
  const mots = t.split(" ").flatMap((m) => m.split("'"));
  const utiles = mots.filter((m) => m.length > 1);
  if (utiles.length < 2 || utiles.length > 9) return null;
  if (!utiles.some((m) => parmi(m, DEMAIN))) return null;
  if (!utiles.some((m) => parmi(m, PART))) return null;
  // Chaque mot est connu : une phrase qui parle d'autre chose (un nom, un lieu, un chiffre) va au modèle.
  const connus = [...DEMAIN, ...PART, ...QUI, "est", "es", "e", "il", "y", "a", "de", "du", "la", "le", "l", "d", "s", "t", "un", "une", "pour", "for", "is", "are", "of", "to", "on", "in", "me", "moi", "stp", "svp", "please", "pls", "merci", "thanks", "quels", "quelles", "sont", "sera", "seront", "this", "ceux", "what", "which", "who", "ca", "ce", "cest", "c", "est-ce", "que", "qu", "qu'est", "les", "au", "a", "aux", "envoyer", "envoie", "envoi", "send", "preparer", "prepare", "ouvre", "ouvrir", "open", "point", "soir", "evening", "demain", "partants", "partant", "voyageurs", "passengers", "clients"];
  const inconnus = utiles.filter((m) => !parmi(m, connus));
  if (inconnus.length) return null;
  return { genre: "rappels", jour: "demain" };
}
