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

const DEMAIN = ["demain", "tomorrow"];
// Le verbe du départ ou le nom de ce que la personne veut voir. La faute de frappe n'est tolérée que sur ces mots-là et sur « demain » : les autres mots s'écrivent exactement,
// sinon un prénom proche d'un mot connu (« Lisa » de « list ») passerait pour un mot de la phrase.
const VERBES = ["part", "partent", "partir", "partira", "partiront", "leaves", "leave", "leaving", "go", "goes", "going"];
const NOMS = ["depart", "departs", "departure", "departures", "pickup", "pickups", "rappels", "reminders", "partants", "partant"];
// Ce qui dit que la personne demande de voir un ensemble de gens ou de rappels : sans lui, « demain on part » ou « demain il part » est une information, pas une demande.
const MARQUEURS = ["qui", "who", "whos", "ceux", "tous", "all", "everyone", "everybody", "liste", "list", "combien", "how", "many", "quels", "quelles", "what", "which", "voir", "show", "montre", "affiche", "clients", "passengers", "voyageurs"];
// Un mot personnel (« rappelle-moi demain », « demain il part », « demain on part », « remind me tomorrow ») : jamais un raccourci.
const PERSONNEL = ["moi", "me", "il", "elle", "on", "je", "nous", "vous", "tu", "lui", "eux", "ils", "elles", "i", "we", "he", "she", "they"];
const LIAISONS = ["est", "es", "e", "y", "a", "de", "du", "la", "le", "l", "d", "s", "t", "un", "une", "pour", "for", "is", "are", "of", "to", "on", "in", "stp", "svp", "please", "pls", "merci", "thanks", "sont", "sera", "seront", "this", "ca", "ce", "cest", "c", "que", "qu", "au", "aux", "les", "des", "the", "mes", "my", "envoyer", "envoie", "envoi", "send", "preparer", "prepare", "ouvre", "ouvrir", "open", "point", "soir", "evening"];
// Un mot qui change de métier : jamais un raccourci (annuler, écrire, modifier, un prix, la météo).
const AUTRE = /annul|cancel|modif|chang|decal|delay|postpone|report|meteo|weather|storm|tempete|bateau|boat|prix|price|paye|paid|payment|dossier|\bclient\b|voucher|envoie a\b|send to\b|ecris|write|ajoute|add |cree|create/;

// { genre: "rappels", jour: "demain" } ou null. Une phrase longue (un message collé, un contexte) n'est jamais un raccourci.
export function raccourciDe(texte) {
  const brut = String(texte || "");
  if (!brut.trim() || brut.length > 80 || /\n/.test(brut.trim())) return null;
  const t = plat(brut);
  if (!t || AUTRE.test(t)) return null;
  const mots = t.split(" ").flatMap((m) => m.split("'")).filter((m) => m.length > 1);
  if (mots.length < 2 || mots.length > 9) return null;
  if (mots.some((m) => PERSONNEL.includes(m))) return null;
  // Un seul mot « demain » et un seul mot du départ, de préférence écrits exactement ; la faute de frappe n'est tolérée que pour eux. Tous les autres mots sont connus et exacts.
  const choisir = (liste) => {
    const i = mots.findIndex((m) => liste.includes(m));
    return i >= 0 ? i : mots.findIndex((m) => parmi(m, liste));
  };
  const iDemain = choisir(DEMAIN);
  if (iDemain < 0) return null;
  const iVerbe = choisir(VERBES);
  const iNom = choisir(NOMS);
  if (iVerbe < 0 && iNom < 0) return null;
  const autres = mots.filter((_, i) => i !== iDemain && i !== iVerbe && i !== iNom);
  if (iNom < 0 && !autres.some((m) => MARQUEURS.includes(m))) return null;
  const connus = new Set([...MARQUEURS, ...LIAISONS, ...VERBES, ...NOMS, ...DEMAIN]);
  if (autres.some((m) => !connus.has(m))) return null;
  return { genre: "rappels", jour: "demain" };
}

// L'Assistant vient-il de poser une question ? Alors la phrase suivante lui répond (« pour quel jour ? » « ceux qui partent demain ») : elle va au modèle, qui garde le fil.
// `messages` : l'historique de l'échange au format de l'API (le dernier message est celui de la personne).
export function questionOuverte(messages = []) {
  const reponses = (messages || []).filter((m) => m && m.role === "assistant");
  const derniere = reponses[reponses.length - 1];
  if (!derniere) return false;
  const texte = (Array.isArray(derniere.content) ? derniere.content : [{ type: "text", text: derniere.content }])
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join(" ")
    .trim();
  return /[?？]\s*$/.test(texte);
}
