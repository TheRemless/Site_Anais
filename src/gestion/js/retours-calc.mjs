// Signaler, retours et journal d'usage : la logique sans écran (refonte, lot Signaler, 06.12.2026). Rien ici ne lit la page ni la base :
// le contexte à joindre, les questions et le résumé de secours (sans modèle), le masquage des noms et des montants, le nettoyage du texte
// public d'un ticket, les mesures du journal (durées, minutes perdues, refaite à la main). Testée sous Node (tests/gestion-retours.test.js).
import { tr, N_ } from "./i18n.mjs";
import { ECRANS, GESTES, ISSUES_ASSISTANT, BORNES } from "./retours-codes.mjs";

export const TEXTE_MAX = 2000;
export const GRAVITES = ["bloquant", "genant", "detail"];
export const ETATS = ["nouveau", "encours", "fait"];
export const MAX_FILE = 5;

export const libelleGravite = (g) => ({ bloquant: tr("Bloquant"), genant: tr("Gênant"), detail: tr("Peu grave") })[g] || tr("Non précisée");
export const libelleEtat = (r) => (r.etat === "attente" ? tr("En attente de réseau") : r.etat === "nouveau" ? tr("Envoyé") : r.etat === "encours" ? tr("En cours") : r.regle ? tr("Réglé") : tr("Fait"));
export const classeEtat = (r) => ({ attente: "att", nouveau: "neuf", encours: "cours", fait: "fait" })[r.etat] || "neuf";

// L'écran d'une adresse (« #/dossier/abc?x=1 » donne « dossier »). Un écran inconnu reste « autre » : le journal ne garde que des codes de la liste.
const CLES_ADRESSE = { "": "tableau", "#/": "tableau", "#": "tableau" };
export function ecranDe(hash) {
  const h = String(hash || "").split("?")[0];
  if (h in CLES_ADRESSE) return CLES_ADRESSE[h];
  const m = h.match(/^#\/([a-z-]+)(?:\/([\w-]+))?/);
  if (!m) return "autre";
  if (m[1] === "dossiers" && m[2] === "nouveau") return "nouveau";
  if (m[1] === "agent" || m[1] === "assistant") return m[1];
  if (m[1] === "banque" || m[1] === "encaisser" || m[1] === "du" || m[1] === "fiduciaire") return "comptabilite";
  if (m[1] === "doc") return "dossier";
  return ECRANS.includes(m[1]) ? m[1] : "autre";
}
export const nomEcran = (code) => ({
  tableau: tr("Aujourd'hui"), reservations: tr("Réservations"), reservation: tr("Réservation"), "temps-trajets": tr("Temps de trajet"), agent: tr("Assistant"), assistant: tr("Suivi de l'Assistant"),
  messages: tr("Messages types"), comptabilite: tr("Comptabilité"), salaires: tr("Salaires"), demandes: tr("Demandes du site"), whatsapp: "WhatsApp", bandeau: tr("Bandeau du site"),
  "a-verifier": tr("À vérifier"), partenaires: tr("Partenaires"), tarifs: tr("Tarifs"), trajets: tr("Trajets"), regles: tr("Règles"), dossiers: tr("Dossiers"), dossier: tr("Fiche dossier"),
  nouveau: tr("Nouveau dossier"), clients: tr("Clients"), catalogue: tr("Catalogue"), reglages: tr("Réglages"), memoire: tr("Mémoire de l'Assistant"), admin: tr("Administration"),
  journal: tr("Journal"), analyses: tr("Statistiques"), groupe: tr("Vue d'ensemble"), taches: tr("Tâches"), soir: tr("Point du soir"), import: tr("Importer"), champs: tr("Champs de l'agence"),
  retours: tr("Mes retours"), dire: tr("Dire ou coller"),
})[code] || tr("Autre écran");
export const nomGeste = (code) => ({
  bouton: tr("Un bouton"), lien: tr("Un lien"), onglet: tr("Un onglet"), choix: tr("Un choix"), champ: tr("Un champ"), envoyer: tr("Un formulaire envoyé"), fermer: tr("Fermer une fenêtre"),
  menu: tr("Le menu"), dire: tr("Dire ou coller"), defaire: tr("Défaire"), ouvrir: tr("Ouvrir une fiche"), enregistrer: tr("Enregistrer"), annuler: tr("Annuler"), recherche: tr("Rechercher"),
  "as-envoyer": tr("Message à l'Assistant"), "as-valider": tr("Valider la proposition"), "as-verifier": tr("Vérifier la proposition"), "as-ecarter": tr("Écarter la proposition"),
})[code] || tr("Un bouton");
export const nomTache = (code) => ({
  nouveau: tr("Nouveau dossier"), chercher: tr("Trouver un dossier"), encaisser: tr("Encaisser"), voucher: tr("Envoyer un voucher"), devis: tr("Envoyer un devis"),
  confirmation: tr("Envoyer la confirmation"), commission: tr("Demander la commission"), soir: tr("Point du soir"), assistant: tr("Demande à l'Assistant"),
})[code] || code;

// Une ligne du journal, telle que l'éditeur et la personne la lisent : jamais un texte saisi, seulement ce que les codes disent.
export function ligneJournal(e) {
  if (e.genre === "ecran") return tr("Ouvre {ecran}", { ecran: nomEcran(e.ecran) });
  if (e.genre === "refus") return tr("Saisie refusée");
  if (e.genre === "abandon") return tr("Saisie abandonnée");
  if (e.genre === "fini") return tr("Tâche terminée");
  if (e.genre === "vide") return tr("Recherche sans résultat");
  if (e.genre === "allerretour") return tr("Aller-retour rapide");
  return nomGeste(e.code);
}

// ---- Lire ce qu'elle a dit, avec ses mots (secours sans modèle : démo, ou plafond atteint) ----
export function propre(texte) {
  let x = String(texte)
    .replace(/\b(euh+|heu+|hum+|bah|ben)\b[ ,]*/gi, "")
    .replace(/(^|[.!?]\s+)(alors|donc|voilà|so|well)\b[ ,]*/gi, "$1")
    .replace(/\b(du coup|en fait|genre)\b[ ,]*/gi, "")
    .replace(/(\p{L}{2,}) \1(?!\p{L})/giu, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!x) x = String(texte).trim();
  x = x.charAt(0).toUpperCase() + x.slice(1);
  return /[.!?…]$/.test(x) ? x : `${x}.`;
}
const MARQUE = /(je voudrais|j['’]aimerais|je voulais|il faudrait|faudrait|je m['’]attendais|j['’]attendais|normalement|au lieu de|ça devrait|devrait|i would like|i['’]d like|i wanted|i expected|it should|should be|instead of)/i;
const BLOQUE = /(bloqu|impossible|je (ne )?peux (pas|plus)|j['’]arrive pas|stuck|i can['’]?t|cannot)/i;
export function decouper(texte) {
  const x = String(texte).trim();
  const m = x.match(MARQUE);
  if (!m || m.index < 8) return { passe: m && m.index < 8 ? "" : x, attendu: m && m.index < 8 ? x : "" };
  return { passe: x.slice(0, m.index).replace(/\b(et|mais|and|but)\s*$/i, "").replace(/[ ,;]+$/, ""), attendu: x.slice(m.index) };
}
export function titreDe(texte) {
  const x = propre(texte).replace(/[.!?…]$/, "");
  const c = x.slice(20).search(/([.!?,;]| et | mais | parce | il est | elle est | and | but | because )/i);
  let titre = c >= 0 && 20 + c <= 68 ? x.slice(0, 20 + c) : x;
  if (titre.length > 64) titre = `${titre.slice(0, 64).replace(/\s+\S*$/, "")}…`;
  return titre.replace(/[ ,;.]+$/, "");
}
// Le résumé de secours : ses mots mis au propre, rien d'inventé. Elle le relit et le corrige toujours.
export function resumeLocal({ mots, ou = "", reponses = {} }) {
  const tout = mots.join(". ").replace(/([.!?])\./g, "$1");
  const d = decouper(tout);
  const attendu = [d.attendu, reponses.attendu].filter(Boolean).map(propre).join(" ");
  return { titre: titreDe(d.passe || mots[0] || ""), passe: propre(d.passe || mots[0] || ""), attendu, gravite: reponses.gravite || (BLOQUE.test(tout) ? "bloquant" : ""), ou };
}

// Les questions de la démo (aucun modèle) : trois au plus, qui ne servent qu'à préciser. En ligne, c'est le modèle qui les pose (fonction « retours »).
const FREQ = /(toujours|à chaque fois|parfois|des fois|première fois|every time|always|sometimes|first time)/i;
const BUG = /(faux|marche pas|fonctionne pas|disparu|bug|plant|erreur|lent|rien ne se passe|wrong|broken|doesn['’]?t work|not working|slow|nothing happens|missing)/i;
export function questionsLocales(texte) {
  const x = String(texte);
  const q = [];
  if (x.replace(/[^\p{L}]/gu, "").length < 18) q.push({ id: "quoi", q: tr("Qu'est-ce qui ne va pas, précisément ?") });
  if (!MARQUE.test(x)) {
    const a = /(montant|prix|total|chiffre|calcul|reste|amount|price|figure|balance)/i.test(x) ? tr("Quel chiffre auriez-vous dû voir ?")
      : /(bouton|button)/i.test(x) ? tr("Ce bouton, vous le voudriez où, ou pour faire quoi ?")
      : /(trop long|trop de|lent|too long|too many|slow)/i.test(x) ? tr("Comment voudriez-vous le faire ?")
      : tr("Qu'est-ce que vous attendiez à la place ?");
    q.push({ id: "attendu", q: a });
  }
  if (!BLOQUE.test(x)) q.push({ id: "gravite", q: tr("Vous avez pu finir ce que vous faisiez ?"), choix: [{ v: "bloquant", libelle: tr("Non, je suis bloqué") }, { v: "genant", libelle: tr("Oui, en contournant") }, { v: "detail", libelle: tr("Oui, c'est juste agaçant") }] });
  if (BUG.test(x) && !FREQ.test(x)) q.push({ id: "freq", q: tr("Ça arrive à chaque fois ?"), choix: [{ v: "toujours", libelle: tr("À chaque fois") }, { v: "parfois", libelle: tr("Parfois") }, { v: "premiere", libelle: tr("Première fois") }] });
  return q.slice(0, 3);
}
export const FREQUENCES = { toujours: N_("À chaque fois."), parfois: N_("Parfois."), premiere: N_("Première fois.") };

// Ce qui part, vérifié avant l'envoi : le même contrôle que la base (retour_envoyer), dit tout de suite à l'écran.
export function controlerRetour(r) {
  const titre = String(r.titre || "").trim();
  const passe = String(r.passe || "").trim();
  if (!titre) return { champ: "titre", message: tr("Donnez un titre") };
  if (titre.length > 90) return { champ: "titre", message: tr("Le titre fait 90 caractères au plus") };
  if (!passe) return { champ: "passe", message: tr("Dites ce qui se passe") };
  if (passe.length > 1200 || String(r.attendu || "").length > 1200) return { champ: "passe", message: tr("1 200 caractères au plus par champ") };
  if (String(r.ou || "").length > 140) return { champ: "ou", message: tr("« Où » fait 140 caractères au plus") };
  if (r.gravite && !GRAVITES.includes(r.gravite)) return { champ: "gravite", message: tr("Choisissez la gravité") };
  return null;
}
// Le contexte à joindre : des codes et des mesures, jamais le texte d'un champ. `dossier` et `ref` : le dossier ouvert, s'il y en a un.
export function contexteRetour({ ecran, feuille = "", dossierId = null, ref = null, entreprise = "", mode = "", appareil, largeur = 0, hauteur = 0, langue = "fr", dernierGeste = null }) {
  return {
    ecran: ECRANS.includes(ecran) ? ecran : "autre",
    feuille: String(feuille || "").slice(0, 80),
    dossier_id: dossierId || null, ref: ref ? String(ref).slice(0, 30) : null,
    entreprise: String(entreprise || "").slice(0, 80), mode: String(mode || "").slice(0, 20),
    appareil: appareil === "bureau" ? "bureau" : "tel", taille: largeur && hauteur ? `${Math.round(largeur)} × ${Math.round(hauteur)}` : "", langue: langue === "en" ? "en" : "fr",
    geste: dernierGeste && GESTES.includes(dernierGeste) ? dernierGeste : null,
  };
}
// Les derniers gestes joignables : cinq au plus, sans le menu ni les tâches terminées. Des codes seulement.
export function gestesAJoindre(journal) {
  return (journal || []).filter((e) => e.code !== "menu" && e.genre !== "fini").slice(-5).map((e) => ({ h: e.h || "", genre: e.genre, code: e.code || null, ecran: e.ecran }));
}

// ---- Masquer avant la photo de l'écran ----
const echapper = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MONTANTS = "(?:\\p{Sc}\\s*)?\\d{1,3}(?:['’ ]\\d{3})+(?:[.,]\\d+)?|\\p{Sc}\\s*\\d+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?\\s*\\p{Sc}|(?<![\\d:.\\-/])\\d{3,}(?![\\d:.\\-/%])";
const TELEPHONE = "\\+?\\d[\\d ().-]{6,}\\d";
const COURRIEL = "[\\w.+-]+@[\\w-]+\\.[\\w.]+";
// Le motif des textes à masquer : numéros, montants, courriels et chaque nom connu (clients, prestataires, hôtels, personnes), du plus long au plus court.
export function motifMasque(noms) {
  const l = [...new Set((noms || []).map((n) => String(n || "").trim()).filter((n) => n.length > 2))].sort((a, b) => b.length - a.length).map(echapper);
  return new RegExp(`${COURRIEL}|${TELEPHONE}|${MONTANTS}${l.length ? `|(?<![\\p{L}])(?:${l.join("|")})(?![\\p{L}])` : ""}`, "giu");
}
// Les noms à cacher : chaque nom entier, et chacun de ses mots de plus de deux lettres.
export function nomsDepuis(listes) {
  const sortie = new Set();
  for (const nom of listes.flat()) {
    const n = String(nom || "").trim();
    if (n.length < 3) continue;
    sortie.add(n);
    for (const p of n.split(/[\s,]+/)) if (p.length > 2 && !/^(and|de|von|famille|familie|family|association|hotel|hôtel|resort|beach|the|des|les)$/i.test(p)) sortie.add(p);
  }
  return [...sortie];
}

// ---- Le texte public d'un ticket (le dépôt est public) ----
export const REMPLACEMENTS = () => ({ client: tr("[client]"), hotel: tr("[hôtel]"), partenaire: tr("[prestataire]"), personne: tr("[personne]"), montant: tr("[montant]"), numero: tr("[numéro]"), dossier: tr("[dossier]"), adresse: tr("[adresse]") });
// Ce qui ne doit pas sortir : adresses, références de dossier, numéros, montants, puis chaque nom connu (type : client, hotel, partenaire, personne).
export function reperer(texte, connus = []) {
  const motifs = [
    ["adresse", /https?:\/\/\S+|[\w.+-]+@[\w-]+\.\w+/g],
    ["dossier", /\b(?:EX|AG|TX)-\d{4}-\d{3,}\b|\b(?:F|AV|D)-\d{4}-\d{3,}\b/g],
    ["numero", /\+?\d[\d ]{7,}\d/g],
    ["montant", new RegExp(MONTANTS, "giu")],
    ...connus.filter(([, v]) => String(v || "").length > 2).sort((a, b) => b[1].length - a[1].length).map(([type, v]) => [type, new RegExp(`(?<![\\p{L}])${echapper(v)}(?![\\p{L}])`, "giu")]),
  ];
  const pris = [];
  for (const [type, re] of motifs) {
    for (const m of String(texte).matchAll(re)) {
      const a = m.index, b = a + m[0].length;
      if (!pris.some((p) => a < p.b && b > p.a)) pris.push({ a, b, type, v: m[0] });
    }
  }
  return pris.sort((x, y) => x.a - y.a);
}
export function nettoyer(texte, connus = []) {
  const R = REMPLACEMENTS();
  let sortie = "";
  let i = 0;
  for (const p of reperer(texte, connus)) {
    sortie += texte.slice(i, p.a) + R[p.type];
    i = p.b;
  }
  return sortie + texte.slice(i);
}
const etiquette = (nom, valeur) => tr("{nom} : {valeur}", { nom, valeur });
// Le texte public proposé pour un retour : seulement ce qui vient de l'outil (écran, mode, appareil, gravité, étapes en codes). Ce que la personne a écrit
// (ce qui se passe, ce qu'elle attendait, ses mots) n'est PAS repris : le dépôt est public et aucun filtre ne voit tout (surnom, voyageur, lieu précis).
// L'éditeur écrit lui-même ces deux lignes, en s'aidant du texte nettoyé affiché à côté. Ni la fenêtre ouverte (son titre peut être un nom), ni l'image,
// ni le dossier, ni ses mots bruts n'en font partie.
export function corpsPublic(r, connus = []) {
  const c = r.contexte || {};
  const lignes = [
    etiquette(tr("Écran"), `${nomEcran(c.ecran)} (${tr("mode")} ${String(c.mode || "").replace(/_/g, " ")}, ${c.appareil === "bureau" ? tr("ordinateur") : tr("téléphone")})`),
    etiquette(tr("Ce qui se passe"), ""),
    etiquette(tr("Attendu"), ""),
    etiquette(tr("Gravité"), libelleGravite(r.gravite)),
    (r.etapes || []).length ? etiquette(tr("Étapes"), r.etapes.map(ligneJournal).join(", ")) : "",
  ].filter(Boolean).join("\n");
  return nettoyer(lignes, connus);
}

// ---- Les mesures du journal ----
export const mediane = (l) => {
  if (!l.length) return 0;
  const s = [...l].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const quart = (l) => (l.length ? [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 4)] : 0);
export function dureeCourte(s) {
  s = Math.max(0, Math.round(s));
  return s < 60 ? tr("{n} s", { n: s }) : tr("{m} min {s}", { m: Math.floor(s / 60), s: String(s % 60).padStart(2, "0") });
}
// Minutes perdues par semaine : l'écart entre la durée habituelle et le quart le plus rapide, plus le temps des abandons, ramenés à une semaine.
export const minutesPerdues = (x, semaines = 1) => (((x.mediane_s - x.p25_s) * x.fois + x.abandons * x.duree_abandons_s) / 60) / Math.max(1, semaines);
// La synthèse de la base (usage_synthese) rangée par le temps perdu, du plus long au plus court.
export function rangerTaches(taches, jours = 28) {
  const semaines = Math.max(1, jours / 7);
  return (taches || []).map((x) => ({ ...x, perdu: Math.round(minutesPerdues(x, semaines)), parSemaine: Math.round((x.fois / semaines) * 10) / 10 })).sort((a, b) => b.perdu - a.perdu);
}
export const POIDS_ISSUE = { telle: 0, corrigee: 1, redemande: 2, main: 3, abandon: 4 };
export const issuesAssistant = () => ({ telle: tr("Validée telle quelle"), corrigee: tr("Corrigée puis validée"), redemande: tr("Redemandée autrement"), main: tr("Refaite à la main"), abandon: tr("Écartée ou laissée") });
// « Refaite à la main » se déduit : l'Assistant est quitté sans valider, puis la même tâche manuelle suit dans les 3 minutes.
export const DELAI_MAIN_MS = 180_000;
export const TACHES_MANUELLES = ["encaisser", "voucher", "nouveau", "devis", "confirmation", "commission"];
export const issueValide = (i) => ISSUES_ASSISTANT.includes(i);

// ---- La file hors connexion : un paquet à la fois, jamais plus de MAX_FILE retours ----
export function ajouterALaFile(file, element, max = MAX_FILE) {
  const sans = (file || []).filter((x) => x.id !== element.id);
  return [...sans, element].slice(-max);
}
export function retirerDeLaFile(file, id) {
  return (file || []).filter((x) => x.id !== id);
}
export const identifiant = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); }));
// Un paquet de journal : au plus BORNES.evenementsParPaquet événements, les plus anciens d'abord.
export function decouperPaquets(evenements, taches, propositions) {
  const E = BORNES.evenementsParPaquet, T = BORNES.tachesParPaquet, P = BORNES.propositionsParPaquet;
  const n = Math.max(1, Math.ceil(evenements.length / E), Math.ceil(taches.length / T), Math.ceil(propositions.length / P));
  return Array.from({ length: n }, (_, i) => ({ evenements: evenements.slice(i * E, (i + 1) * E), taches: taches.slice(i * T, (i + 1) * T), propositions: propositions.slice(i * P, (i + 1) * P) })).filter((p) => p.evenements.length || p.taches.length || p.propositions.length);
}

// La même synthèse que la fonction usage_synthese (migration 277), pour la démo : par tâche et par entreprise, la durée habituelle (médiane) et
// le quart le plus rapide sur ce qui est fini, les abandons et leur durée moyenne, les touchers moyens, les refus de saisie.
export function aggregerTaches(taches) {
  const groupes = new Map();
  for (const t of taches || []) {
    const cle = `${t.type}|${t.entite_id || ""}`;
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(t);
  }
  return [...groupes.values()].map((l) => {
    const finies = l.filter((t) => t.issue === "fini").map((t) => t.secondes ?? t.s ?? 0);
    const ab = l.filter((t) => t.issue !== "fini").map((t) => t.secondes ?? t.s ?? 0);
    const tous = finies.length ? finies : ab;
    return {
      type: l[0].type, entite_id: l[0].entite_id || null, fois: l.length, mediane_s: Math.round(mediane(tous)), p25_s: Math.round(quart(tous)),
      abandons: ab.length, duree_abandons_s: ab.length ? Math.round(ab.reduce((a, b) => a + b, 0) / ab.length) : 0,
      touchers_moy: Math.round((l.reduce((a, t) => a + (t.touchers || 0), 0) / l.length) * 10) / 10, refus: l.reduce((a, t) => a + (t.refus || 0), 0),
    };
  });
}
