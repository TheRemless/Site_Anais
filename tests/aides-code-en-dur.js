// Garde-fous « code en dur » (lot L1, audit du 29.11.2026, partie 4) : lecture du code et cliquet des plafonds.
// Partagé par gestion-code-en-dur.test.js (G1, G2) et gestion-i18n-visible.test.js (G4). Ce fichier n'est pas un test.
//
// Cliquet : code-en-dur-plafonds.json donne, par contrôle, par fichier et par règle, le nombre d'occurrences tolérées.
// Un plafond vaut exactement le compte. Un nombre qui monte ou une entrée nouvelle fait échouer le test. Un nombre qui baisse aussi,
// tant que le lot qui nettoie n'a pas baissé le plafond dans le même commit :
//   node tests/aides-code-en-dur.js baisser     (ne fait que baisser, ne monte jamais rien)
//   node tests/aides-code-en-dur.js etat        (totaux par contrôle et fichiers les plus hauts)
// Une occurrence légitime se marque en fin de ligne : « // code-en-dur: <raison> » (SQL : « -- code-en-dur: <raison> »).
// La raison est obligatoire et le nombre de marqueurs a son propre plafond. Au milieu d'un texte de plusieurs lignes, aucun commentaire
// n'est possible : sortir le passage dans une constante d'une ligne, marquée.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const acorn = require("acorn");

const RACINE = path.join(__dirname, "..");
const PLAFONDS = path.join(__dirname, "code-en-dur-plafonds.json");
const FRONT = "src/gestion/js";
const FONCTIONS = "supabase/functions";
const SQL = "docs/gestion";
// Les migrations antérieures sont déjà passées en production : G2 ne regarde que les suivantes.
const PREMIERE_MIGRATION = 156;

const lister = (dossier, filtre, racine = RACINE) => {
  const sortie = [];
  const voir = (rel) => {
    for (const e of fs.readdirSync(path.join(racine, rel), { withFileTypes: true })) {
      const chemin = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "vendor" && e.name !== "node_modules") voir(chemin);
      } else if (filtre(e.name)) sortie.push(chemin);
    }
  };
  voir(dossier);
  return sortie.sort();
};

// ---------- Lecture du JavaScript et du TypeScript ----------

// Découpage lexical (acorn) : il vaut aussi pour les .ts, dont seuls les textes et les commentaires comptent ici.
// Rend les littéraux de chaîne (hors chemins d'import), le code sans ses commentaires et les marqueurs.
function lireLexique(source) {
  const commentaires = [];
  const litteraux = [];
  const jetons = acorn.tokenizer(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, onComment: commentaires });
  let precedents = ["", ""];
  for (;;) {
    const j = jetons.getToken();
    if (j.type === acorn.tokTypes.eof) break;
    if (j.type === acorn.tokTypes.string || j.type === acorn.tokTypes.template) {
      const [avant, juste] = precedents;
      const estImport = juste === "from" || juste === "import" || (avant === "import" && juste === "(");
      if (!estImport) litteraux.push({ valeur: String(j.value ?? source.slice(j.start, j.end)), ligne: j.loc.start.line });
    }
    precedents = [precedents[1], j.type.label === "name" || j.type.keyword ? String(j.value) : j.type.label];
  }
  return { litteraux, ...sansCommentaires(source, commentaires) };
}

function sansCommentaires(source, commentaires) {
  let code = "";
  let fin = 0;
  const marqueurs = [];
  for (const c of commentaires) {
    code += source.slice(fin, c.start) + source.slice(c.start, c.end).replace(/[^\n]/g, " ");
    fin = c.end;
    const m = /^\s*code-en-dur\s*:(.*)$/s.exec(c.value);
    if (m) marqueurs.push({ ligne: c.loc.start.line, raison: m[1].trim() });
  }
  return { code: code + source.slice(fin), marqueurs };
}

// SQL : les commentaires sont effacés, les chaînes et les noms entre guillemets gardés (« "voir l'équipe" » n'ouvre pas une chaîne).
function lireSql(source) {
  const marqueurs = [];
  const code = source.replace(/('(?:[^']|'')*'|"(?:[^"]|"")*")|(--[^\n]*)|(\/\*[\s\S]*?\*\/)/g, (tout, garde, ligne, bloc, position) => {
    if (garde) return garde;
    const m = /^--\s*code-en-dur\s*:(.*)$/.exec(ligne || "");
    if (m) marqueurs.push({ ligne: source.slice(0, position).split("\n").length, raison: m[1].trim() });
    return tout.replace(/[^\n]/g, " ");
  });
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

// Littéraux passés à tr(), N_() et pluriel(), y compris dans un ternaire, une concaténation ou un gabarit.
function textesTraduits(ast, exclus = () => false) {
  const textes = [];
  parcourir(ast, (n) => {
    if (!estTraduction(n) || exclus(n)) return;
    const args = n.callee.name === "pluriel" ? n.arguments.slice(1, 3) : n.arguments.slice(0, 1);
    for (const a of args) {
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

// Sépare les occurrences marquées sur leur ligne de celles qui comptent.
function resultat(fichier, occurrences, marqueurs) {
  const marquees = new Set(marqueurs.filter((m) => m.raison).map((m) => m.ligne));
  return { fichier, occurrences: occurrences.filter((o) => !marquees.has(o.ligne)), marqueurs };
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
  ["Asia/Bangkok", partout("asia/bangkok")], ["+07:00", partout("\\+07:00")], ["UTC+7", partout("utc\\+7")], ["+66", partout("\\+66")], ["THB", /\bTHB\b/gi], ["CHF", /\bCHF\b/gi], ["TWINT", partout("twint")], ["PostFinance", partout("postfinance")],
];
const FOURNISSEURS = new Set(["Anthropic", "Telnyx", "GitHub", "Supabase"]);
// « SUPABASE_URL » : le nom d'un secret, classé par G5, n'est pas un texte.
const NOM_DE_SECRET = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/;

const estDemo = (nom) => /^demo-.*\.mjs$|-demo\.mjs$/.test(nom) || nom === "store-local.mjs";
// Démo, dictionnaires anglais (miroirs des clés), écran réservé à l'éditeur, textes thaïs de départ.
const horsG1Front = (f) => {
  const nom = path.basename(f);
  return estDemo(nom) || /^i18n-en.*\.mjs$/.test(nom) || nom === "textes-thai.mjs" || f === `${FRONT}/views/admin.mjs`;
};

function g1Front(fichier, source) {
  const ast = analyser(source);
  // exemples.mjs : le premier élément de chaque paire est l'exemple réservé à l'organisation d'origine et à sa démo.
  const paires = [];
  if (path.basename(fichier) === "exemples.mjs") parcourir(ast, (n) => void (n.type === "ArrayExpression" && n.elements.length === 2 && n.elements[0] && paires.push([n.elements[0].start, n.elements[0].end])));
  const textes = textesTraduits(ast, (n) => paires.some(([a, b]) => n.start >= a && n.end <= b));
  return resultat(fichier, textes.flatMap((t) => chercher(sansAccents(t.valeur), t.ligne, REGLES_G1)), lireLexique(source).marqueurs);
}

function g1Fonction(fichier, source) {
  const { litteraux, marqueurs } = lireLexique(source);
  const regles = path.basename(fichier) === "tarifs-ia.js" ? REGLES_G1.filter(([r]) => !FOURNISSEURS.has(r)) : REGLES_G1;
  return resultat(fichier, litteraux.filter((l) => !NOM_DE_SECRET.test(l.valeur)).flatMap((l) => chercher(sansAccents(l.valeur), l.ligne, regles)), marqueurs);
}

// ---------- G2 : slugs et uuid d'organisation en dur ----------

const SLUGS = "(?:secret|taxi|ztp|excursions)";
// L'uuid nul (index « coalesce ») et le gabarit d'un uuid tiré au hasard ne désignent personne.
const UUID_ADMIS = new Set(["00000000-0000-0000-0000-000000000000", "10000000-1000-4000-8000-100000000000"]);
const UUID = ["uuid", /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => !UUID_ADMIS.has(m)];
const REGLES_G2 = [
  // « typeof e.slug === "string" » compare un type, pas un slug.
  ["slug comparé", new RegExp(`(?<!typeof\\s+[\\w$.?]*)slug\\s*(?:===?|!==?)\\s*["'\`]|["'\`]${SLUGS}["'\`]\\s*(?:===?|!==?)\\s*[\\w$.?]*slug\\b`, "gi")],
  // .eq("slug", variable) n'a rien d'écrit en dur : seul un texte compte.
  ["slug filtré", /\.in\(\s*["']slug["']|\.(?:eq|neq)\(\s*["']slug["']\s*,\s*["'`]/g],
  ["liste de slugs", new RegExp(`\\[\\s*["'\`]${SLUGS}["'\`]`, "g")],
  ["MARQUES", /MARQUES\s*=(?!=)/g],
  UUID,
];
const REGLES_G2_SQL = [["slug en SQL", /slug\s+(?:not\s+)?in\s*\(\s*'|slug\s*(?:=|<>|!=)\s*(?:any\s*\()?\s*(?:array\s*\[\s*)?'/gi], UUID];

const horsG2 = (f) => estDemo(path.basename(f)) || f === `${FRONT}/exemples.mjs`; // exemples.mjs : jusqu'au lot L3

const g2Js = (fichier, source) => {
  const { code, marqueurs } = lireLexique(source);
  return resultat(fichier, chercher(code, 1, REGLES_G2), marqueurs);
};
const g2Sql = (fichier, source) => {
  const { code, marqueurs } = lireSql(source);
  return resultat(fichier, chercher(code, 1, REGLES_G2_SQL), marqueurs);
};

// ---------- G4 : toute chaîne visible passe par tr() ----------

const ATTRIBUTS = new Set(["placeholder", "title", "aria-label", "ariaLabel"]);
const PROPRIETES = new Set(["textContent", "title", "placeholder", "ariaLabel"]);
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

function g4(fichier, source) {
  const { code, marqueurs, litteraux } = lireLexique(source);
  const occurrences = chercher(code, 1, [["ternaire de langue", /\ben\s*\?\s*["'`]/g]]);
  const noter = (valeur, extrait) => textesNus(valeur).forEach((t) => occurrences.push({ regle: "attribut hors tr()", ligne: t.loc.start.line, extrait }));
  parcourir(analyser(source), (n) => {
    // h("input", { placeholder: …, "aria-label": … })
    if (n.type === "Property" && !n.computed && ATTRIBUTS.has(nomDe(n.key)) && n.value.type !== "AssignmentPattern") noter(n.value, nomDe(n.key));
    // element.textContent = … ; element.title = …
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && !n.left.computed && PROPRIETES.has(n.left.property.name)) noter(n.right, n.left.property.name);
    // element.setAttribute("title", …)
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === "setAttribute" && n.arguments[0] && ATTRIBUTS.has(String(n.arguments[0].value))) noter(n.arguments[1], String(n.arguments[0].value));
  });
  // Un attribut écrit dans du HTML en texte : <input placeholder="…">
  for (const l of litteraux) {
    for (const m of l.valeur.matchAll(/(?<![\w-])(placeholder|title|aria-label)=["']([^"'<>]*)["']/g)) if (aUnTexte(m[2])) occurrences.push({ regle: "attribut hors tr()", ligne: l.ligne, extrait: m[0] });
  }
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
  const front = lister(FRONT, (n) => /\.m?js$/.test(n), racine);
  const fonctions = lister(FONCTIONS, (n) => /\.(?:js|mjs|ts)$/.test(n), racine);
  const migrations = lister(SQL, (n) => Number(/^migration-(\d+)-.*\.sql$/.exec(n)?.[1] ?? 0) >= PREMIERE_MIGRATION, racine);
  return {
    G1: [...front.filter((f) => !horsG1Front(f)).map((f) => sur(g1Front, f)), ...fonctions.map((f) => sur(g1Fonction, f))],
    G2: [...[...front, ...fonctions].filter((f) => !horsG2(f)).map((f) => sur(g2Js, f)), ...migrations.map((f) => sur(g2Sql, f))],
    G4: front.filter((f) => f.startsWith(`${FRONT}/views/`) || new RegExp(`^${FRONT}/[^/]*-calc\\.mjs$`).test(f)).map((f) => sur(g4, f)),
  };
}

// Marqueurs de tous les fichiers lus, chacun compté une fois.
function marqueursDe(releve) {
  const vus = new Map();
  for (const r of Object.values(releve).flat()) for (const m of r.marqueurs) vus.set(`${r.fichier}:${m.ligne}`, m);
  return vus;
}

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
  const neufs = { marqueurs: Math.min(anciens.marqueurs, marqueursDe(releve).size) };
  for (const c of ["G1", "G2", "G4"]) {
    const comptes = compter(releve[c]);
    neufs[c] = {};
    for (const [fichier, regles] of Object.entries(anciens[c])) {
      const gardees = Object.entries(regles).map(([r, max]) => [r, Math.min(max, comptes[fichier]?.[r] || 0)]).filter(([, n]) => n > 0);
      if (gardees.length) neufs[c][fichier] = Object.fromEntries(gardees);
    }
  }
  return neufs;
}

const lirePlafonds = () => JSON.parse(fs.readFileSync(PLAFONDS, "utf8"));
const ecrirePlafonds = (p) => fs.writeFileSync(PLAFONDS, JSON.stringify(p, null, 1) + "\n");

module.exports = { lireLexique, releverTout, marqueursDe, compter, depassements, ecarts, abaisser, lirePlafonds, ecrirePlafonds, g1Front, g1Fonction, g2Js, g2Sql, g4 };

if (require.main === module) {
  const geste = process.argv[2];
  const releve = releverTout();
  if (geste === "baisser") {
    ecrirePlafonds(abaisser(lirePlafonds(), releve));
    console.log("Plafonds abaissés. Un nombre en hausse reste refusé par les tests.");
  } else if (geste === "etat") {
    for (const c of ["G1", "G2", "G4"]) {
      const totaux = Object.entries(compter(releve[c])).map(([f, r]) => [f, Object.values(r).reduce((a, b) => a + b, 0)]).sort((a, b) => b[1] - a[1]);
      console.log(`\n${c} : ${totaux.reduce((a, [, n]) => a + n, 0)} occurrences dans ${totaux.length} fichiers`);
      for (const [f, n] of totaux.slice(0, 10)) console.log(`  ${String(n).padStart(4)}  ${f}`);
    }
    console.log(`\nMarqueurs « code-en-dur » : ${marqueursDe(releve).size}`);
  } else {
    console.log("Usage : node tests/aides-code-en-dur.js baisser | etat");
    process.exitCode = 1;
  }
}
