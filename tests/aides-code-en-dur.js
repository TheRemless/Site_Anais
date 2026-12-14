// Garde-fous « code en dur » (lot L1, audit du 29.11.2026, partie 4) : lecture du code et cliquet des plafonds.
// Partagé par gestion-code-en-dur.test.js (G1, G2) et gestion-i18n-visible.test.js (G4). Ce fichier n'est pas un test.
//
// Cliquet : code-en-dur-plafonds.json donne, par contrôle, par fichier et par règle, le nombre d'occurrences tolérées.
// La CI refuse aussi toute hausse par rapport à la branche visée (aides-cliquet-base.js).
// Un plafond vaut exactement le compte. Un nombre qui monte ou une entrée nouvelle fait échouer le test. Un nombre qui baisse aussi,
// tant que le lot qui nettoie n'a pas baissé le plafond dans le même commit :
//   node tests/aides-code-en-dur.js baisser     (ne fait que baisser, ne monte jamais rien)
//   node tests/aides-code-en-dur.js etat        (totaux par contrôle et fichiers les plus hauts)
// Une occurrence légitime se marque en fin de ligne : « // code-en-dur: <raison> » (SQL : « -- code-en-dur: <raison> »).
// Sans règle nommée, le marqueur ne vaut que si la ligne n'enfreint qu'une règle ; sinon les nommer : « code-en-dur[uuid,slug écrit]: … ».
// La raison est obligatoire. Chaque occurrence ainsi justifiée est comptée, par fichier et par règle (« marqueurs » du fichier de plafonds). Au milieu d'un texte de plusieurs lignes, aucun commentaire
// n'est possible : sortir le passage dans une constante d'une ligne, marquée.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const acorn = require("acorn");

const RACINE = path.join(__dirname, "..");
const PLAFONDS = path.join(__dirname, "code-en-dur-plafonds.json");
const APPLI = "src/gestion";
const FRONT = "src/gestion/js";
const FONCTIONS = "supabase/functions";
const SQL = "docs/gestion";
// Les migrations antérieures sont déjà passées en production : G2 ne regarde que les suivantes.
const PREMIERE_MIGRATION = 156;

// ---------- Ce qui est lu, et les exceptions, toutes en chemins exacts ----------
// Tout le code et les textes de l'application et des fonctions. Un nom de fichier ou de dossier n'exempte rien : seule cette liste le fait.
const CODE = /\.(?:mjs|js|cjs|ts|tsx|jsx)$/;
const TEXTE = /\.(?:html|webmanifest|json)$/;
const BIBLIOTHEQUES = "src/gestion/vendor/"; // bibliothèques de tiers, recopiées telles quelles
const DEMO = new Set([
  "agent-demo", "agent-vouchers-demo", "agent-whatsapp-demo", "brochure-demo", "demo-agence", "demo-assistant", "demo-etapes", "demo-photos",
  "demo-anais", "demo-pret", "demo-site", "demo-stats", "demo-type-contact", "demo-whatsapp", "store-local",
].map((n) => `${FRONT}/${n}.mjs`));
const EDITEUR = `${FRONT}/views/admin.mjs`; // écran réservé à l'éditeur (G1, G1b)
const THAI = `${FRONT}/textes-thai.mjs`; // textes thaïs de départ (G1, G1b)
const EXEMPLES_GRIS = `${FRONT}/exemples.mjs`; // paires d'exemples (G1, G1b) ; plus d'exception G2 depuis le lot L3
const TARIFS = `${FONCTIONS}/_socle/tarifs-ia.js`; // noms de modèles (fournisseurs seulement)
const CLASSEMENT_SECRETS = `${FONCTIONS}/secrets-classes.json`; // nomme les secrets, lu par G5
// Fabriqués par scripts/regrouper-compta.mjs, regrouper-simulation.mjs et regrouper-regler.mjs à partir de src/gestion/js (chaque source est lue ci-dessus, avec ses
// propres plafonds) ; un test vérifie que chacun est exactement ce que son script produit : rien ne peut y être écrit à la main.
const FABRIQUES = [`${FONCTIONS}/agent/compta-lecture.js`, `${FONCTIONS}/agent/simulation-ecran.js`, `${FONCTIONS}/agent/regler.js`];
// Dictionnaires anglais : leurs paires « texte français → traduction » recopient les clés de tr() ; tout le reste du fichier est lu.
const DICTIONNAIRE = /^src\/gestion\/js\/i18n-en(?:-[a-z0-9-]+)?\.mjs$/;

const lister = (dossier, filtre, racine = RACINE) => {
  const sortie = [];
  const voir = (rel) => {
    for (const e of fs.readdirSync(path.join(racine, rel), { withFileTypes: true })) {
      const chemin = `${rel}/${e.name}`;
      if (chemin.startsWith(BIBLIOTHEQUES) || `${chemin}/` === BIBLIOTHEQUES) continue;
      if (e.isDirectory()) voir(chemin);
      else if (filtre(e.name)) sortie.push(chemin);
    }
  };
  voir(dossier);
  return sortie.sort();
};

// ---------- Lecture du JavaScript et du TypeScript ----------

// Découpage lexical (acorn) : il vaut aussi pour les .ts, dont seuls les textes et les commentaires comptent ici.
// Rend les littéraux (chaînes et gabarits hors chemins d'import ; « "Na" + "ni" » est recollé), les expressions régulières, les clés
// d'objet écrites, le code sans ses commentaires, les marqueurs et les jetons.
function lireLexique(source) {
  const commentaires = [];
  const jetons = [];
  const flux = acorn.tokenizer(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, onComment: commentaires });
  for (;;) {
    const j = flux.getToken();
    if (j.type === acorn.tokTypes.eof) break;
    jetons.push({ genre: j.type.keyword ? "name" : j.type.label, valeur: j.value, debut: j.start, fin: j.end, ligne: j.loc.start.line });
  }
  const litteraux = [];
  const motifs = [];
  const cles = [];
  jetons.forEach((j, i) => {
    const avant = jetons[i - 1]?.genre === "name" ? String(jetons[i - 1].valeur) : jetons[i - 1]?.genre;
    const estImport = avant === "from" || avant === "import" || (avant === "(" && String(jetons[i - 2]?.valeur) === "import");
    // Une clé écrite entre guillemets reste un texte : seules les clés nues sont rangées à part.
    if (j.genre === "name" && jetons[i + 1]?.genre === ":" && ["{", ","].includes(jetons[i - 1]?.genre)) cles.push({ valeur: String(j.valeur), ligne: j.ligne });
    else if (j.genre === "regexp") motifs.push({ valeur: j.valeur.pattern, ligne: j.ligne, debut: j.debut });
    else if (j.genre === "string" || j.genre === "template") {
      if (estImport) return;
      const valeur = String(j.valeur ?? source.slice(j.debut, j.fin));
      const precedent = litteraux.at(-1);
      if (j.genre === "string" && precedent?.indice === i - 2 && String(jetons[i - 1].valeur) === "+") Object.assign(precedent, { valeur: precedent.valeur + valeur, indice: i });
      else litteraux.push({ valeur, ligne: j.ligne, debut: j.debut, indice: j.genre === "string" ? i : -9 });
    }
  });
  return { litteraux, motifs, cles, jetons, ...sansCommentaires(source, commentaires) };
}

const MARQUEUR = /^\s*code-en-dur\s*(?:\[([^\]]*)\])?\s*:(.*)$/s;
const marqueur = (ligne, m) => ({ ligne, regles: m[1] === undefined ? null : m[1].split(",").map((x) => x.trim()).filter(Boolean), raison: m[2].trim() });

function sansCommentaires(source, commentaires) {
  let code = "";
  let fin = 0;
  const marqueurs = [];
  for (const c of commentaires) {
    code += source.slice(fin, c.start) + source.slice(c.start, c.end).replace(/[^\n]/g, " ");
    fin = c.end;
    const m = MARQUEUR.exec(c.value);
    if (m) marqueurs.push(marqueur(c.loc.start.line, m));
  }
  return { code: code + source.slice(fin), marqueurs };
}

// SQL : les commentaires sont effacés, les chaînes et les noms entre guillemets gardés (« "voir l'équipe" » n'ouvre pas une chaîne).
function lireSql(source) {
  const marqueurs = [];
  const net = source.replace(/('(?:[^']|'')*'|"(?:[^"]|"")*")|(--[^\n]*)|(\/\*[\s\S]*?\*\/)/g, (tout, garde, ligne, bloc, position) => {
    if (garde) return garde;
    const m = MARQUEUR.exec((ligne || "").slice(2));
    if (ligne && m) marqueurs.push(marqueur(source.slice(0, position).split("\n").length, m));
    return tout.replace(/[^\n]/g, " ");
  });
  // « 'se' || 'cret' » est recollé sans déplacer les lignes.
  const code = net.replace(/'(\s*\|\|\s*)'/g, (tout, entre) => entre.replace(/[^\n]/g, ""));
  return { code, marqueurs };
}

const analyser = (source) => acorn.parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });

function parcourir(noeud, voir) {
  if (!noeud || typeof noeud.type !== "string") return;
  if (voir(noeud) === false) return;
  for (const k of Object.keys(noeud)) {
    if (k === "loc") continue;
    const v = noeud[k];
    if (Array.isArray(v)) v.forEach((x) => parcourir(x, voir));
    else if (v && typeof v.type === "string") parcourir(v, voir);
  }
}

const TRADUCTIONS = new Set(["tr", "N_", "pluriel"]);
const estTraduction = (n) => n.type === "CallExpression" && n.callee.type === "Identifier" && TRADUCTIONS.has(n.callee.name);

// « "Na" + "ni" » se lit « Nani ».
const texteColle = (n) => {
  if (n.type === "Literal") return typeof n.value === "string" ? n.value : null;
  if (n.type !== "BinaryExpression" || n.operator !== "+") return null;
  const g = texteColle(n.left), d = texteColle(n.right);
  return g === null || d === null ? null : g + d;
};

// Littéraux passés à tr(), N_() et pluriel(), y compris dans un ternaire, une concaténation ou un gabarit.
function textesTraduits(ast, exclus = () => false) {
  const textes = [];
  parcourir(ast, (n) => {
    if (!estTraduction(n) || exclus(n)) return;
    const args = n.callee.name === "pluriel" ? n.arguments.slice(1, 3) : n.arguments.slice(0, 1);
    for (const a of args) {
      const colle = texteColle(a);
      if (colle !== null) { textes.push({ valeur: colle, ligne: a.loc.start.line, noeud: a }); continue; }
      parcourir(a, (x) => {
        if (x !== a && estTraduction(x)) return false; // lu à son tour
        if (x.type === "Literal" && typeof x.value === "string") textes.push({ valeur: x.value, ligne: x.loc.start.line });
        if (x.type === "TemplateElement") textes.push({ valeur: x.value.cooked ?? x.value.raw, ligne: x.loc.start.line });
      });
    }
  });
  return textes;
}

// Une occurrence par correspondance ; la ligne tient compte des retours à la ligne d'un gabarit.
function chercher(texte, ligneDeDepart, regles) {
  const trouvees = [];
  for (const [regle, motif, retenir] of regles) {
    for (const m of texte.matchAll(motif)) if (!retenir || retenir(m[0])) trouvees.push({ regle, ligne: ligneDeDepart + texte.slice(0, m.index).split("\n").length - 1, extrait: m[0] });
  }
  return trouvees;
}

// Sépare les occurrences justifiées par un marqueur de leur ligne de celles qui comptent.
function resultat(fichier, occurrences, marqueurs) {
  const couverte = (o) => marqueurs.some((m) => {
    if (m.ligne !== o.ligne || !m.raison) return false;
    if (m.regles) return m.regles.includes(o.regle);
    return occurrences.every((x) => x.ligne !== o.ligne || x.regle === o.regle);
  });
  return { fichier, occurrences: occurrences.filter((o) => !couverte(o)), justifiees: occurrences.filter(couverte), marqueurs };
}

// ---------- G1 : noms propres, marques, lieux, fournisseurs, fuseaux ----------

// Les textes sont comparés sans casse ni accents (« Anaïs » = « anais »).
const sansAccents = (s) => s.normalize("NFD").replace(/\p{M}/gu, "");
// « mot » : pas de lettre autour, sinon « unanime » contiendrait Nani et « plantation » Lanta.
const mot = (m) => new RegExp(`(?<![a-z])(?:${m})(?![a-z])`, "gi");
const partout = (m) => new RegExp(m, "gi");
const REGLES_G1 = [
  ["Nani", mot("nani")], ["Anaïs", mot("anais")], ["Jérémy", mot("jeremy")], ["Mook", mot("mook")], ["Mr Brown", partout("mr\\.? ?brown")],
  ["Zwald", partout("zwald")], ["Secret Travel", partout("secret travel")], ["VIP Taxi", partout("vip taxi")], ["ZTP", /(?<![a-z0-9])ztp(?![a-z0-9])/gi],
  ["Lanta", mot("lanta")], ["Krabi", mot("krabi")], ["Phuket", partout("phuket")], ["Thaïlande", partout("thailande?")], ["Bangkok", partout("bangkok")], ["Saladan", partout("saladan")], ["Klong Dao", partout("klong dao")],
  ["Anthropic", partout("anthropic")], ["Telnyx", partout("telnyx")], ["GitHub", partout("github")], ["Supabase", partout("supabase")],
  ["Asia/Bangkok", partout("asia/bangkok")], ["+07:00", partout("\\+07(?::?00)?(?![0-9])")], ["UTC+7", partout("(?:utc|gmt)\\s*\\+\\s*0?7(?![0-9])")], ["+66", partout("\\+66")], ["THB", /\bTHB\b/gi], ["CHF", /\bCHF\b/gi], ["TWINT", partout("twint")], ["PostFinance", partout("postfinance")],
];
// Le fuseau et l'indicatif écrits en chiffres ou en code, sans le texte « +07:00 » ni « +66 ».
const REGLES_G1_CODE = [
  ["UTC+7 chiffré", /(?<![\w.])25_?200(?:_?000)?(?![\w])|(?<![\w.])7\s*\*\s*(?:3_?600(?:_?000|e3)?|60\s*\*\s*60|36e5)(?![\d_])|(?<![\w.])(?:36e5|3_?600(?:_?000|e3)?|60\s*\*\s*60)\s*\*\s*7(?![\w.])/g],
];
// Une expression régulière lue sans ses barres obliques inverses (« /^\+66/ » donne « ^+66 »).
const dansLesMotifs = (motifs, regles) => motifs.flatMap((m) => {
  const nu = sansAccents(m.valeur.replaceAll("\\", ""));
  return [...chercher(nu, m.ligne, regles), ...chercher(nu, m.ligne, [["+66", /\^\(?66/g]])];
});
// « "66" » seul : l'indicatif sans son signe.
const indicatifSeul = (litteraux, regles) => (regles.some(([r]) => r === "+66") ? litteraux.filter((l) => l.valeur === "66").map((l) => ({ regle: "+66", ligne: l.ligne, extrait: l.valeur })) : []);

const FOURNISSEURS = new Set(["Anthropic", "Telnyx", "GitHub", "Supabase"]);
// « SUPABASE_URL » : le nom d'un secret, classé par G5, n'est pas un texte.
const NOM_DE_SECRET = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/;

const horsG1Front = (f) => DEMO.has(f) || f === THAI || f === EDITEUR;
// Les paires « "français": "anglais" » d'un dictionnaire.
function pairesDictionnaire(fichier, ast) {
  const paires = [];
  if (DICTIONNAIRE.test(fichier)) parcourir(ast, (n) => void (n.type === "Property" && !n.computed && texteColle(n.value) !== null && paires.push([n.start, n.end])));
  return paires;
}
const ecartes = (fichier, ast) => [...pairesExemples(fichier, ast), ...pairesDictionnaire(fichier, ast)];

// exemples.mjs : le premier élément de chaque paire est l'exemple réservé à l'organisation d'origine et à sa démo.
function pairesExemples(fichier, ast) {
  const paires = [];
  if (fichier === EXEMPLES_GRIS) parcourir(ast, (n) => void (n.type === "ArrayExpression" && n.elements.length === 2 && n.elements[0] && paires.push([n.elements[0].start, n.elements[0].end])));
  return paires;
}
const dans = (plages, position) => plages.some(([a, b]) => position >= a && position < b);

function g1Front(fichier, source) {
  const ast = analyser(source);
  const paires = ecartes(fichier, ast);
  const textes = textesTraduits(ast, (n) => dans(paires, n.start));
  return resultat(fichier, textes.flatMap((t) => chercher(sansAccents(t.valeur), t.ligne, REGLES_G1)), lireLexique(source).marqueurs);
}

// G1b : le fuseau, la devise, l'indicatif et les prénoms vivent hors des tr() (valeur de secours, comparaison, décalage).
const DANS_LE_CODE = new Set(["Nani", "Anaïs", "Jérémy", "Mook", "Mr Brown", "Asia/Bangkok", "+07:00", "UTC+7", "+66", "THB", "CHF", "TWINT", "PostFinance"]);
function g1b(fichier, source) {
  const ast = analyser(source);
  // Déjà lus par G1 : les textes passés à tr(), N_() et pluriel().
  const lus = ecartes(fichier, ast);
  parcourir(ast, (n) => void (estTraduction(n) && n.arguments.slice(0, n.callee.name === "pluriel" ? 3 : 1).forEach((x, k) => (n.callee.name !== "pluriel" || k > 0) && lus.push([x.start, x.end]))));
  const { litteraux, motifs, code, marqueurs } = lireLexique(source);
  const regles = REGLES_G1.filter(([r]) => DANS_LE_CODE.has(r));
  const textes = litteraux.filter((l) => !dans(lus, l.debut));
  return resultat(fichier, [
    ...textes.flatMap((l) => chercher(sansAccents(l.valeur), l.ligne, regles)),
    ...indicatifSeul(textes, regles), ...dansLesMotifs(motifs.filter((m) => !dans(lus, m.debut)), regles), ...chercher(code, 1, REGLES_G1_CODE),
  ], marqueurs);
}

function g1Fonction(fichier, source) {
  const { litteraux, motifs, code, marqueurs } = lireLexique(source);
  const regles = fichier === TARIFS ? REGLES_G1.filter(([r]) => !FOURNISSEURS.has(r)) : REGLES_G1;
  const textes = litteraux.filter((l) => !NOM_DE_SECRET.test(l.valeur));
  return resultat(fichier, [
    ...textes.flatMap((l) => chercher(sansAccents(l.valeur), l.ligne, regles)),
    ...indicatifSeul(textes, regles), ...dansLesMotifs(motifs, regles), ...chercher(code, 1, REGLES_G1_CODE),
  ], marqueurs);
}

// Migrations à venir : tout le SQL hors commentaires.
function g1Sql(fichier, source) {
  const { code, marqueurs } = lireSql(source);
  return resultat(fichier, chercher(sansAccents(code), 1, [...REGLES_G1, ...REGLES_G1_CODE]), marqueurs);
}

// Pages, manifeste et JSON : tout le texte, commentaires HTML ôtés.
const sansCommentairesHtml = (s) => s.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ""));
const g1Texte = (fichier, source) => resultat(fichier, chercher(sansAccents(sansCommentairesHtml(source)), 1, [...REGLES_G1, ...REGLES_G1_CODE]), []);

// ---------- G2 : slugs et uuid d'organisation en dur ----------

const SLUGS = "(?:secret|taxi|ztp|excursions)";
const SLUG_SEUL = new RegExp(`^${SLUGS}$`);
// L'uuid nul (index « coalesce ») et le gabarit d'un uuid tiré au hasard ne désignent personne.
const UUID_ADMIS = new Set(["00000000000000000000000000000000", "10000000100040008000100000000000"]);
const UUID = ["uuid", /(?<![0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})(?![0-9a-f])/gi, (m) => !UUID_ADMIS.has(m.replaceAll("-", ""))];
const REGLES_G2 = [
  // « typeof e.slug === "string" » compare un type, pas un slug.
  ["slug comparé", /(?<!typeof\s+[\w$.?]*)slug(?:["'`]\s*\])?\s*(?:===?|!==?)\s*\(?\s*["'`]/gi],
  // .eq("slug", variable) n'a rien d'écrit en dur : seul un texte compte.
  ["slug filtré", /\.in\(\s*["']slug["']|\.(?:eq|neq)\(\s*["']slug["']\s*,\s*["'`]|\.filter\(\s*["']slug["']\s*,\s*["'][a-z.]+["']\s*,\s*["'`]/g],
  ["MARQUES", /MARQUES\s*=(?!=)/g],
];
// Le slug écrit, quelle que soit la façon de s'en servir : texte, « case », clé d'objet, expression régulière.
const SLUG_DANS_UN_MOTIF = new RegExp(`(?<![a-z-])${SLUGS}(?![a-z-])`, "g");
const REGLES_G2_SQL = [["slug en SQL", /slug\s+(?:not\s+)?in\s*\(\s*'|slug\s*(?:=|<>|!=)\s*(?:any\s*\()?\s*(?:array\s*\[\s*)?'/gi], ["slug écrit", new RegExp(`'${SLUGS}'`, "g")], UUID];

const horsG2 = (f) => DEMO.has(f);
const g2Texte = (fichier, source) => resultat(fichier, chercher(sansCommentairesHtml(source), 1, [["slug écrit", new RegExp(`["']${SLUGS}["']`, "g")], UUID]), []);

const g2Js = (fichier, source) => {
  const lexique = lireLexique(source);
  const { code, marqueurs, motifs, cles } = lexique;
  const paires = DICTIONNAIRE.test(fichier) ? pairesDictionnaire(fichier, analyser(source)) : [];
  const litteraux = lexique.litteraux.filter((l) => !dans(paires, l.debut));
  const ecrits = [...litteraux, ...cles].filter((l) => SLUG_SEUL.test(l.valeur)).map((l) => ({ regle: "slug écrit", ligne: l.ligne, extrait: l.valeur }));
  return resultat(fichier, [
    ...chercher(code, 1, REGLES_G2), ...ecrits,
    ...motifs.flatMap((m) => chercher(m.valeur, m.ligne, [["slug écrit", SLUG_DANS_UN_MOTIF]])),
    ...litteraux.flatMap((l) => chercher(l.valeur, l.ligne, [UUID])),
  ], marqueurs);
};
const g2Sql = (fichier, source) => {
  const { code, marqueurs } = lireSql(source);
  return resultat(fichier, chercher(code, 1, REGLES_G2_SQL), marqueurs);
};

// ---------- G4 : toute chaîne visible passe par tr() ----------

const ATTRIBUTS = new Set(["placeholder", "title", "aria-label", "ariaLabel", "alt"]);
const PROPRIETES = new Set(["textContent", "title", "placeholder", "ariaLabel", "alt"]);
const ADMIS = new Set(["Booking confirmation", "Langue / Language"]);
// Unités et symboles : ce qui reste après les avoir ôtés ne contient plus de lettre.
const UNITES = /(?<![\p{L}])(?:km|cm|mm|m|h|min|s|kg|g|px|Ko|Mo|Go|KB|MB|CHF|THB|EUR|USD)(?![\p{L}])/gu;
const aUnTexte = (s) => !ADMIS.has(s.trim()) && /\p{L}/u.test(s.replace(UNITES, ""));

// Textes écrits en dur dans une valeur affichée. Un appel (tr, N_, une fonction) ou une variable est admis.
function textesNus(n, sortie = []) {
  if (!n) return sortie;
  if (n.type === "Literal") typeof n.value === "string" && aUnTexte(n.value) && sortie.push(n);
  else if (n.type === "TemplateLiteral") {
    if (n.quasis.some((q) => aUnTexte((q.value.cooked ?? q.value.raw).replace(/<[^>]*>|&\w+;/g, "")))) sortie.push(n);
    n.expressions.forEach((e) => textesNus(e, sortie));
  } else if (n.type === "ConditionalExpression") [n.consequent, n.alternate].forEach((x) => textesNus(x, sortie));
  else if (n.type === "LogicalExpression" || (n.type === "BinaryExpression" && n.operator === "+")) [n.left, n.right].forEach((x) => textesNus(x, sortie));
  else if (n.type === "ArrayExpression") n.elements.forEach((x) => textesNus(x, sortie));
  return sortie;
}

const nomDe = (k) => (k.type === "Identifier" ? k.name : k.type === "Literal" ? String(k.value) : "");

// Appels dont le premier texte s'affiche.
const AFFICHENT = new Set(["toast", "confirm", "alert", "prompt"]);
// Du texte entre deux balises d'un gabarit HTML.
const TEXTE_BALISE = />([^<>{}]*\p{L}{2,}[^<>{}]*)</gu;
// .append("fichier", f) d'un formulaire nomme un champ ; un texte affiché porte une espace, une majuscule ou un accent.
const aAllureDeTexte = (t) => /[\p{Lu}\s]|[^\x00-\x7f]/u.test(t.type === "Literal" ? t.value : t.quasis.map((q) => q.value.raw).join(""));

function g4(fichier, source) {
  const { code, marqueurs, litteraux } = lireLexique(source);
  const occurrences = chercher(code, 1, [["ternaire de langue", /\ben\s*\?\s*["'`]/g]]);
  const noter = (regle, valeur, extrait, garder = () => true) => textesNus(valeur).filter(garder).forEach((t) => occurrences.push({ regle, ligne: t.loc.start.line, extrait }));
  const ATTRIBUT = "attribut hors tr()";
  const TEXTE_NU = "texte hors tr()";
  parcourir(analyser(source), (n) => {
    // h("input", { placeholder: …, "aria-label": …, text: … })
    if (n.type === "Property" && !n.computed && n.value.type !== "AssignmentPattern") {
      const nom = nomDe(n.key);
      if (ATTRIBUTS.has(nom)) noter(ATTRIBUT, n.value, nom);
      else if (nom === "text") noter(TEXTE_NU, n.value, nom);
    }
    // element.textContent = … ; element.title = … ; element.innerHTML = "Fermé" (les gabarits à balises sont lus plus bas)
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && !n.left.computed) {
      const nom = n.left.property.name;
      if (PROPRIETES.has(nom)) noter(ATTRIBUT, n.right, nom);
      else if (nom === "innerHTML" || nom === "innerText") noter(TEXTE_NU, n.right, nom, (t) => !(t.type === "Literal" ? t.value : t.quasis.map((q) => q.value.raw).join("")).includes("<"));
    }
    if (n.type !== "CallExpression") return;
    const direct = n.callee.type === "Identifier" ? n.callee.name : "";
    const membre = n.callee.type === "MemberExpression" && !n.callee.computed ? n.callee.property.name : "";
    // h("p", attributs, "Bonjour", …)
    if (direct === "h") n.arguments.slice(2).forEach((x) => noter(TEXTE_NU, x, "h()"));
    if (AFFICHENT.has(direct) || (AFFICHENT.has(membre) && n.callee.object.name === "window")) noter(TEXTE_NU, n.arguments[0], direct || membre);
    if (membre === "append" || membre === "prepend") n.arguments.forEach((x) => noter(TEXTE_NU, x, membre, aAllureDeTexte));
    // element.setAttribute("title", …)
    if (membre === "setAttribute" && n.arguments[0] && ATTRIBUTS.has(String(n.arguments[0].value))) noter(ATTRIBUT, n.arguments[1], String(n.arguments[0].value));
  });
  // Dans du HTML écrit en texte : <input placeholder="…"> et <b>Fermé</b>
  for (const l of litteraux) {
    for (const m of l.valeur.matchAll(/(?<![\w-])(placeholder|title|aria-label|alt)=["']([^"'<>]*)["']/g)) if (aUnTexte(m[2])) occurrences.push({ regle: ATTRIBUT, ligne: l.ligne, extrait: m[0] });
    if (/<[a-zA-Z\/]/.test(l.valeur)) for (const m of l.valeur.matchAll(TEXTE_BALISE)) if (aUnTexte(m[1].replace(/&\w+;/g, ""))) occurrences.push({ regle: TEXTE_NU, ligne: l.ligne, extrait: m[0] });
  }
  return resultat(fichier, occurrences, marqueurs);
}

// ---------- G7 : une table lue ou écrite par une fonction sans filtre d'organisation ----------
// La clé de service ignore la sécurité par ligne : chaque « .from("table") » d'une fonction doit nommer organisation_id ou entite_id dans sa
// suite d'appels. Le contrôle compte large (un client de session, tenu par la sécurité par ligne, compte aussi) : le plafond l'absorbe, et
// une requête nouvelle sans filtre se voit.
const PAS_UNE_TABLE = new Set(["storage", "Array", "Buffer", "Uint8Array", "Object"]);
const OUVRE = new Set(["(", "[", "{", "${"]);
const FERME = new Set([")", "]", "}"]);
function g7(fichier, source) {
  const { jetons, marqueurs } = lireLexique(source);
  const occurrences = [];
  jetons.forEach((j, i) => {
    if (!(j.genre === "name" && j.valeur === "from" && jetons[i - 1] && [".", "?."].includes(jetons[i - 1].genre) && jetons[i + 1]?.genre === "(")) return;
    const table = jetons[i + 2];
    if (!table || !["string", "`"].includes(table.genre) || PAS_UNE_TABLE.has(String(jetons[i - 2]?.valeur))) return;
    let profondeur = 0;
    let filtre = false;
    for (let k = i + 1; k < jetons.length && profondeur >= 0; k++) {
      const x = jetons[k];
      if (OUVRE.has(x.genre)) profondeur++;
      else if (FERME.has(x.genre)) profondeur--;
      else if (profondeur === 0 && (x.genre === ";" || x.genre === ",")) break;
      else if (/organisation_id|entite_id/.test(String(x.valeur ?? ""))) filtre = true;
    }
    if (!filtre) occurrences.push({ regle: "table sans filtre d'organisation", ligne: j.ligne, extrait: String(table.valeur ?? "") });
  });
  return resultat(fichier, occurrences, marqueurs);
}

// ---------- Les trois contrôles sur le dépôt ----------

function releverTout(racine = RACINE) {
  const lire = (f) => fs.readFileSync(path.join(racine, f), "utf8");
  // Le fichier fautif est nommé : une erreur de lecture sans son chemin ne se corrige pas.
  const sur = (controle, f) => {
    try { return controle(f, lire(f)); }
    catch (e) { throw new Error(`${f} : ${e.message}`); }
  };
  const appli = lister(APPLI, (n) => CODE.test(n) || TEXTE.test(n), racine);
  const fonctions = lister(FONCTIONS, (n) => CODE.test(n) || TEXTE.test(n), racine).filter((f) => f !== CLASSEMENT_SECRETS && !FABRIQUES.includes(f));
  const migrations = lister(SQL, (n) => Number(/^migration-(\d+)-.*\.sql$/.exec(n)?.[1] ?? 0) >= PREMIERE_MIGRATION, racine);
  // Un fichier à syntaxe propre (tsx, jsx) ne se découpe pas : il se lit comme un texte.
  const lisible = (f) => CODE.test(f) && !/\.[tj]sx$/.test(f);
  const front = appli.filter((f) => lisible(f) && f.startsWith(`${FRONT}/`));
  // Le reste de l'application (service worker, page hors ligne) : toutes les chaînes, comme une fonction.
  const autres = [...appli.filter((f) => lisible(f) && !f.startsWith(`${FRONT}/`)), ...fonctions.filter(lisible)];
  const textes = [...appli, ...fonctions].filter((f) => !lisible(f));
  return {
    G1: [...front.filter((f) => !horsG1Front(f)).map((f) => sur(g1Front, f)), ...autres.map((f) => sur(g1Fonction, f)), ...textes.map((f) => sur(g1Texte, f)), ...migrations.map((f) => sur(g1Sql, f))],
    G1b: front.filter((f) => !horsG1Front(f)).map((f) => sur(g1b, f)),
    G2: [...[...front, ...autres].filter((f) => !horsG2(f)).map((f) => sur(g2Js, f)), ...textes.map((f) => sur(g2Texte, f)), ...migrations.map((f) => sur(g2Sql, f))],
    G4: front.filter((f) => !DEMO.has(f) && !DICTIONNAIRE.test(f)).map((f) => sur(g4, f)),
    G7: fonctions.filter(lisible).map((f) => sur(g7, f)),
  };
}

// Marqueurs sans raison, tous contrôles confondus.
const sansRaison = (releve) => [...new Set(Object.values(releve).flat().flatMap((r) => r.marqueurs.filter((m) => !m.raison).map((m) => `${r.fichier}:${m.ligne}`)))];
// Les résultats d'un contrôle, vus du côté des occurrences justifiées.
const justifiees = (resultats) => resultats.map((r) => ({ fichier: r.fichier, occurrences: r.justifiees }));
// Plafonds d'un relevé : { G1: { fichier: { règle: n } }, …, marqueurs: { G1: …, … } }
const plafondsDe = (releve) => ({
  ...Object.fromEntries(Object.keys(releve).map((c) => [c, compter(releve[c])])),
  marqueurs: Object.fromEntries(Object.keys(releve).map((c) => [c, compter(justifiees(releve[c]))])),
});

// { fichier: { règle: nombre } }
function compter(resultats) {
  const comptes = {};
  for (const r of resultats) {
    for (const o of r.occurrences) {
      comptes[r.fichier] ??= {};
      comptes[r.fichier][o.regle] = (comptes[r.fichier][o.regle] || 0) + 1;
    }
  }
  return comptes;
}

// Le plafond vaut exactement le compte : une hausse échoue, une baisse aussi tant que le plafond ne descend pas dans le même commit
// (sinon la place libérée resterait prenable par un texte neuf).
function ecarts(resultats, plafonds = {}) {
  const comptes = compter(resultats);
  const sortie = depassements(resultats, plafonds);
  for (const [fichier, regles] of Object.entries(plafonds)) {
    for (const [regle, max] of Object.entries(regles)) {
      const n = comptes[fichier]?.[regle] || 0;
      if (n < max) sortie.push(`${fichier} : « ${regle} » ${n} pour un plafond de ${max} : lancez « node tests/aides-code-en-dur.js baisser »`);
    }
  }
  return sortie;
}

// Dépassements : lignes lisibles, avec les numéros de ligne de toutes les occurrences du fichier pour la règle.
function depassements(resultats, plafonds = {}) {
  const comptes = compter(resultats);
  const sortie = [];
  for (const [fichier, regles] of Object.entries(comptes)) {
    for (const [regle, n] of Object.entries(regles)) {
      const max = plafonds[fichier]?.[regle] || 0;
      if (n <= max) continue;
      const lignes = resultats.filter((r) => r.fichier === fichier).flatMap((r) => r.occurrences).filter((o) => o.regle === regle).map((o) => o.ligne);
      sortie.push(`${fichier} : « ${regle} » ${n} pour un plafond de ${max} (lignes ${lignes.sort((a, b) => a - b).join(", ")})`);
    }
  }
  return sortie;
}

// Nouveaux plafonds : jamais plus hauts que les anciens, les entrées vides disparaissent.
function abaisser(anciens, releve) {
  const baisser = (plafonds = {}, comptes) => Object.fromEntries(Object.entries(plafonds)
    .map(([fichier, regles]) => [fichier, Object.entries(regles).map(([r, max]) => [r, Math.min(max, comptes[fichier]?.[r] || 0)]).filter(([, n]) => n > 0)])
    .filter(([, regles]) => regles.length)
    .map(([fichier, regles]) => [fichier, Object.fromEntries(regles)]));
  // Même ordre que le relevé (« marqueurs » à la fin) : un nettoyage ne réécrit que ses propres lignes.
  const neufs = {};
  const marqueurs = {};
  for (const c of Object.keys(releve)) {
    neufs[c] = baisser(anciens[c], compter(releve[c]));
    marqueurs[c] = baisser(anciens.marqueurs?.[c], compter(justifiees(releve[c])));
  }
  return { ...neufs, marqueurs };
}

const lirePlafonds = () => JSON.parse(fs.readFileSync(PLAFONDS, "utf8"));
const ecrirePlafonds = (p) => fs.writeFileSync(PLAFONDS, JSON.stringify(p, null, 1) + "\n");

module.exports = { lireLexique, releverTout, sansRaison, justifiees, plafondsDe, compter, depassements, ecarts, abaisser, lirePlafonds, ecrirePlafonds, g1Front, g1b, g1Fonction, g1Sql, g7, g2Js, g2Sql, g4 };

if (require.main === module) {
  const geste = process.argv[2];
  const releve = releverTout();
  if (geste === "baisser") {
    ecrirePlafonds(abaisser(lirePlafonds(), releve));
    console.log("Plafonds abaissés. Un nombre en hausse reste refusé par les tests.");
  } else if (geste === "etat") {
    for (const c of Object.keys(releve)) {
      const totaux = Object.entries(compter(releve[c])).map(([f, r]) => [f, Object.values(r).reduce((a, b) => a + b, 0)]).sort((a, b) => b[1] - a[1]);
      console.log(`\n${c} : ${totaux.reduce((a, [, n]) => a + n, 0)} occurrences dans ${totaux.length} fichiers`);
      for (const [f, n] of totaux.slice(0, 10)) console.log(`  ${String(n).padStart(4)}  ${f}`);
    }
    console.log(`\nOccurrences justifiées par un marqueur « code-en-dur » : ${Object.values(releve).flat().reduce((n, r) => n + r.justifiees.length, 0)}`);
  } else {
    console.log("Usage : node tests/aides-code-en-dur.js baisser | etat");
    process.exitCode = 1;
  }
}
