// Garde-fous du 02.12.2026 : les contrôles SQL (docs/gestion/verif-*.mjs) jouent toutes les migrations du dépôt, jusqu'à la dernière.
// Défaut corrigé : des contrôles choisissaient leurs migrations par un filtre de nom figé (« 18 à 99 », « 18 à 199 ») ou par une liste
// écrite à la main ; ils restaient verts sans jamais voir les migrations récentes. Un seul chargeur : docs/gestion/verif-migrations.mjs.
//   1. Aucun contrôle ne choisit ses migrations autrement : il importe le chargeur, ne lit pas le dossier lui-même, n'a ni motif de nom
//      « /^migration-… », ni comparaison d'un numéro de migration à un nombre écrit, ni liste de trois migrations ou plus écrites à la main.
//   2. Le chargeur rend la dernière migration du dépôt et toutes celles depuis la 17, sauf les exclusions nommées et justifiées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DOSSIER = path.join(__dirname, "..", "docs", "gestion");
const CHARGEUR = "verif-migrations.mjs";

// Contrôles WhatsApp (et verif-assistant-whatsapp, verif-espace-unifie) laissés à la PR 400 (branche claude/gestion-l10-whatsapp-comptes-1049ae), qui les réécrit : ils adoptent le chargeur
// après sa fusion. La liste ne fait que diminuer : un fichier qui suit déjà la règle doit en sortir (le test échoue sinon).
const EN_ATTENTE_PR_400 = new Set([]); // vide depuis l'assemblage du groupe 2 (02.12.2026) : les 19 contrôles ont adopté le chargeur
// Contrôles que la PR 400 ajoute (absents de master tant qu'elle n'est pas fusionnée) : même règle d'attente.
const AJOUTES_PAR_PR_400 = new Set([]); // vide : les deux contrôles ajoutés par la PR 400 ont adopté le chargeur

// Tous les contrôles, sous-dossiers compris (la CI les lance tous, voir .github/workflows/ci.yml).
function controles(dossier = DOSSIER) {
  const out = [];
  for (const e of fs.readdirSync(dossier, { withFileTypes: true })) {
    const p = path.join(dossier, e.name);
    if (e.isDirectory()) out.push(...controles(p));
    else if (/^verif-.*\.mjs$/.test(e.name) && e.name !== CHARGEUR) out.push(p);
  }
  return out.sort();
}

// Ce qu'un contrôle fait de travers pour choisir ses migrations ; vide s'il suit la règle.
function ecarts(source) {
  const code = source.replace(/^\s*\/\/.*$/gm, "");
  const e = [];
  if (!/from "\.\/verif-migrations\.mjs"|import\([^;]*"verif-migrations\.mjs"/.test(code)) e.push("n'importe pas le chargeur ./verif-migrations.mjs");
  // Aucun contrôle ne lit un dossier lui-même (relecture R420-02) : le chargeur le fait, et la garde à l'exécution vérifie ce qui est lu.
  for (const instr of code.split(/;\s*\n/)) if (/readdirSync\(/.test(instr)) e.push(`lit un dossier lui-même : ${instr.trim().slice(0, 90)}`);
  for (const m of code.matchAll(/\/\^migration-[^/]*\//g)) e.push(`motif de nom de migration : ${m[0]}`);
  // Une coupe par position silencieuse : indexOf rend -1 sur un nom mal écrit (R420-05). autour() du chargeur lève une erreur.
  for (const m of code.matchAll(/\.slice\([^;\n]*?\.(?:indexOf|findIndex)\((?!"`)/g)) e.push(`coupe de liste par indexOf (utiliser autour) : ${m[0]}`);
  for (const m of code.matchAll(/(?:\b(?:num|NUM|numero)\(\w+\)|parseInt\(\w+\.split\("-"\)\[1\](?:, 10)?\))\s*(?:<=?|>=?)\s*\d+/g)) e.push(`numéro de migration comparé à un nombre écrit : ${m[0]}`);
  // Une liste écrite à la main avant le premier appel du chargeur construit la base sans lui ; après, c'est un rejeu en fin de contrôle.
  const alias = (code.match(/import \{[^}]*?\bmigrations(?: as (\w+))?[^}]*\} from "\.\/verif-migrations\.mjs"/) || [])[1] || "migrations";
  const premierAppel = code.search(new RegExp(`\\b${alias}\\(`));
  for (const m of code.matchAll(/\[\s*"migration-\d+-[^"]+\.sql"(?:\s*,\s*"migration-\d+-[^"]+\.sql"){2,}/g)) {
    if (premierAppel < 0 || m.index < premierAppel) e.push(`liste de migrations écrite à la main : ${m[0].slice(0, 90)}…`);
  }
  return e;
}

test("chaque contrôle verif-*.mjs choisit ses migrations par le chargeur partagé, sans filtre ni liste écrite", () => {
  const fautes = [];
  for (const p of controles()) {
    const nom = path.basename(p);
    const e = ecarts(fs.readFileSync(p, "utf8"));
    if (EN_ATTENTE_PR_400.has(nom) || AJOUTES_PAR_PR_400.has(nom)) {
      if (!e.length) fautes.push(`${nom} suit déjà la règle : le retirer de EN_ATTENTE_PR_400`);
      continue;
    }
    for (const x of e) fautes.push(`${nom} : ${x}`);
  }
  for (const nom of EN_ATTENTE_PR_400) if (!controles().some((p) => path.basename(p) === nom)) fautes.push(`${nom} n'existe plus : le retirer de EN_ATTENTE_PR_400`);
  assert.deepEqual(fautes, []);
});

test("la règle reconnaît les façons de choisir ses migrations qu'elle interdit", () => {
  const bon = 'import { migrations as migrationsDuDepot } from "./verif-migrations.mjs";\nfor (const f of migrationsDuDepot()) await db.exec(lire(f));\n';
  assert.deepEqual(ecarts(bon), []);
  assert.equal(ecarts('const m = fs.readdirSync(W).filter((n) => /^migration-(1[89]|[2-9]\\d)-.*\\.sql$/.test(n));').length >= 2, true, "filtre de plage figé");
  assert.equal(ecarts(bon + 'for (const f of migrations.filter((n) => num(n) < 156)) await db.exec(lire(f));').length, 1, "comparaison à un numéro écrit");
  assert.equal(ecarts(bon + 'for (const f of migs.filter((n) => parseInt(n.split("-")[1]) <= 33)) x(f);').length, 1, "comparaison par parseInt");
  const liste = 'for (const f of ["migration-18-a.sql", "migration-19-b.sql", "migration-20-c.sql"]) x(f);\n';
  assert.equal(ecarts(bon.replace("for (", liste + "for (")).length, 1, "liste écrite à la main qui construit la base");
  assert.equal(ecarts(bon + liste).length, 0, "la même liste en fin de contrôle est un rejeu");
  assert.equal(ecarts('for (const f of fichiers) x(f);').length, 1, "chargeur absent");
  assert.equal(ecarts(bon + 'for (const f of migrations.slice(0, migrations.indexOf(M46))) x(f);').length, 1, "coupe par indexOf");
  assert.equal(ecarts(bon + 'for (const f of autour(migrations, M46).avant) x(f);').length, 0, "coupe par autour()");
});

test("le chargeur rend toutes les migrations depuis la 17, triées par numéro, jusqu'à la dernière du dépôt", async () => {
  const { migrations, derniere, numero, PREMIERE, EXCLUES } = await import(path.join(DOSSIER, CHARGEUR));
  const W = DOSSIER + path.sep;
  // Lecture indépendante du dossier : le plus grand numéro de « migration-<numéro>-….sql ».
  const fichiers = fs.readdirSync(DOSSIER).filter((n) => /^migration-\d+-.*\.sql$/.test(n));
  const plusGrand = fichiers.reduce((a, b) => (parseInt(b.split("-")[1], 10) > parseInt(a.split("-")[1], 10) ? b : a));
  const liste = migrations(W);
  assert.equal(derniere(W), plusGrand);
  assert.equal(liste.at(-1), plusGrand, `la dernière migration du dépôt (${plusGrand}) est chargée`);
  assert.equal(PREMIERE, 17);
  const attendues = fichiers.filter((n) => numero(n) >= PREMIERE && !(n in EXCLUES)).sort((a, b) => numero(a) - numero(b));
  assert.deepEqual(liste, attendues, "toutes les migrations depuis la 17, sans autre exclusion que celles nommées");
  // Une exclusion porte sa raison avec une date ou une décision (relecture R420-09).
  for (const [n, raison] of Object.entries(EXCLUES)) assert.ok(typeof raison === "string" && raison.length > 20 && /\d{2}\.\d{2}\.\d{4}|décision/i.test(raison), `${n} : exclusion sans raison datée ni décision`);
  // Un trou de numérotation ne cache pas une migration appliquée en production : chaque numéro gelé a son fichier.
  const gelees = require("./migrations-appliquees.json").numeros;
  const presents = new Set(fichiers.map((n) => numero(n)));
  assert.deepEqual(gelees.filter((k) => !presents.has(k)), [], "numéros appliqués en production sans fichier dans le dépôt");
});

test("le chargeur refuse un nom hors du motif et deux migrations du même numéro", async () => {
  const { migrations } = await import(path.join(DOSSIER, CHARGEUR));
  const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "verif-migrations-"));
  try {
    for (const n of ["migration-17-a.sql", "migration-18-b.sql"]) fs.writeFileSync(path.join(tmp, n), "");
    assert.deepEqual(migrations(tmp + path.sep), ["migration-17-a.sql", "migration-18-b.sql"]);
    fs.writeFileSync(path.join(tmp, "migration-219-c.sql"), "");
    assert.equal(migrations(tmp + path.sep).at(-1), "migration-219-c.sql", "une migration ajoutée demain est chargée sans rien changer");
    fs.writeFileSync(path.join(tmp, "migration-18-doublon.sql"), "");
    assert.throws(() => migrations(tmp + path.sep), /numéro 18/);
    fs.rmSync(path.join(tmp, "migration-18-doublon.sql"));
    fs.writeFileSync(path.join(tmp, "Migration_220.sql"), "");
    assert.throws(() => migrations(tmp + path.sep), /hors du motif/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("garde à l'exécution (R420-02) : un contrôle qui ne lit pas toutes les migrations échoue, quelle que soit l'écriture de son choix", () => {
  const { spawnSync } = require("node:child_process");
  const os = require("node:os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verif-trace-"));
  try {
    fs.copyFileSync(path.join(DOSSIER, CHARGEUR), path.join(tmp, CHARGEUR));
    for (const n of ["migration-17-a.sql", "migration-18-b.sql", "migration-219-c.sql"]) fs.writeFileSync(path.join(tmp, n), "select 1;");
    const lancer = (corps) => {
      fs.writeFileSync(path.join(tmp, "verif-essai.mjs"), `import fs from "node:fs";\nimport { migrations as migrationsDuDepot } from "./verif-migrations.mjs";\nconst W = process.env.GESTION_SQL;\n${corps}\nprocess.exit(0);\n`);
      return spawnSync(process.execPath, ["verif-essai.mjs"], { cwd: tmp, env: { ...process.env, GESTION_SQL: tmp + path.sep }, encoding: "utf8" });
    };
    assert.equal(lancer("for (const f of migrationsDuDepot()) fs.readFileSync(W + f, 'utf8');").status, 0, "toutes lues : passe");
    const coupe = lancer("for (const f of migrationsDuDepot().slice(0, 2)) fs.readFileSync(W + f, 'utf8');");
    assert.equal(coupe.status, 1, "liste coupée : échoue");
    assert.match(coupe.stdout, /n'a pas lu 1 migration\(s\) du dépôt : migration-219-c\.sql/);
    const contourne = lancer("const tous = fs.readdirSync(W).filter((n) => Number(n.split('-')[1]) < 100);\nfor (const f of tous) fs.readFileSync(W + f, 'utf8');");
    assert.equal(contourne.status, 1, "filtre écrit autrement, chargeur importé mais inutilisé : échoue");
    assert.equal(lancer("").status, 0, "aucune migration lue (contrôle sans base) : la garde ne dit rien");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Garde d'ordre (02.12.2026) : une base où une migration est défaite ne se vérifie pas, hors d'une section déclarée. PGlite est remplacé par une
// base factice qui garde, pour chaque fonction, la dernière définition jouée : de quoi voir une ancienne migration défaire une plus récente.
test("garde d'ordre : une vérification après un retour ou un rejeu qui défait une migration fait échouer le contrôle", () => {
  const { spawnSync } = require("node:child_process");
  const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "verif-ordre-"));
  try {
    fs.copyFileSync(path.join(DOSSIER, CHARGEUR), path.join(tmp, CHARGEUR));
    const paquet = path.join(tmp, "node_modules", "@electric-sql", "pglite");
    fs.mkdirSync(path.join(paquet, "dist"), { recursive: true });
    fs.writeFileSync(path.join(paquet, "package.json"), '{"name":"@electric-sql/pglite","type":"module","exports":{".":"./dist/index.js"}}');
    fs.writeFileSync(path.join(paquet, "dist", "index.js"), `export class PGlite {
      f = {};
      async exec(sql) { for (const [, k, v] of sql.matchAll(/^pose (\\w+) (\\w+)$/gm)) this.f[k] = v; for (const [, k] of sql.matchAll(/^retire (\\w+)$/gm)) delete this.f[k]; }
      async close() {}
      async query(sql) { return { rows: /from pg_proc/.test(sql) ? Object.entries(this.f).map(([k, d]) => ({ k, d, a: "", t: false })) : [] }; }
    }\n`);
    const fichiers = { "migration-17-a.sql": "pose peut v17", "migration-18-b.sql": "pose autre v18", "migration-19-c.sql": "pose peut v19", "retour-19-c.sql": "pose peut v17", "retour-18-b.sql": "retire autre" };
    for (const [n, t] of Object.entries(fichiers)) fs.writeFileSync(path.join(tmp, n), `-- ${n}\n${t}`);
    const lancer = (corps) => {
      fs.writeFileSync(path.join(tmp, "verif-essai.mjs"), `import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations, avecRejeu, horsEtatFinal } from "./verif-migrations.mjs";
const lire = (f) => fs.readFileSync(process.env.GESTION_SQL + f, "utf8");
const ok = (c, m) => console.log(c ? "  ok:" : "  ECHEC:", m);
const db = new PGlite();
const jouer = async (l) => { for (const f of l) await db.exec(lire(f)); };
const essai = async (m) => { await db.query("select 1"); ok(true, m); };
${corps}
process.exit(0);
`);
      const r = spawnSync(process.execPath, ["verif-essai.mjs"], { cwd: tmp, env: { ...process.env, GESTION_SQL: tmp + path.sep, GARDE_DETAIL: "" }, encoding: "utf8" });
      return { code: r.status, dit: r.stdout + r.stderr };
    };
    const tout = "await jouer(migrations());\n";
    let r = lancer(tout + 'await essai("base d\'aujourd\'hui");');
    assert.equal(r.code, 0, r.dit);
    r = lancer('await jouer(avecRejeu(migrations(), "migration-17-a.sql"));\nawait essai("rejeu à sa place");');
    assert.equal(r.code, 0, "rejouée à sa place : passe\n" + r.dit);
    r = lancer(tout + 'await jouer(["migration-18-b.sql"]);\nawait essai("rejeu sans effet");');
    assert.equal(r.code, 0, "un rejeu qui ne défait rien passe\n" + r.dit);
    r = lancer(tout + 'await jouer(["migration-17-a.sql"]);\nawait essai("le défaut des cinq contrôles");');
    assert.equal(r.code, 1, "rejeu qui défait une migration plus récente : échoue");
    assert.match(r.dit, /garde d'ordre, verif-essai\.mjs : 1 vérification\(s\).*« le défaut des cinq contrôles » \(migration-17-a\.sql, ligne \d+\)/);
    r = lancer(tout + 'await jouer(["retour-19-c.sql"]);\nawait essai("après un retour");');
    assert.equal(r.code, 1, "retour : échoue");
    // Une base fermée sort de la garde pour rendre sa mémoire (R451-B42), pas avant la vérification qui parle d'elle.
    const fermee = 'await jouer(["retour-19-c.sql"]);\nawait db.query("select 1");\nawait db.close();\nok(true, "après la fermeture");';
    r = lancer(tout + fermee);
    assert.equal(r.code, 1, "base défaite, lue puis fermée avant la vérification : échoue\n" + r.dit);
    r = lancer(tout + 'await db.query("select 1");\nawait db.close();\nok(true, "base saine fermée");');
    assert.equal(r.code, 0, "base saine, fermée : passe\n" + r.dit);
    // La garde d'ordre lit toutes les migrations pour les reconnaître : cela ne vaut pas lecture par le contrôle (RG-01).
    r = lancer('await jouer(migrations().filter((f) => f !== "migration-18-b.sql"));\nawait essai("une migration sautée");');
    assert.equal(r.code, 1, "une migration sautée, garde d'ordre en place : échoue\n" + r.dit);
    assert.match(r.dit, /n'a pas lu 1 migration\(s\) du dépôt : migration-18-b\.sql/);
    r = lancer(tout + 'await jouer(["retour-19-c.sql", "migration-19-c.sql"]);\nawait essai("remise en état");');
    assert.equal(r.code, 0, "retour puis migration, base redevenue la même : passe\n" + r.dit);
    r = lancer(tout + 'await jouer(["migration-17-a.sql"]);\nawait db.exec("-- create\\npose peut v19");\nawait essai("remise à la main");');
    assert.equal(r.code, 0, "définition reposée par le contrôle : la base est regardée de nouveau\n" + r.dit);
    const section = (n) => tout + `horsEtatFinal("retour de la 19, essayé ici", ${n});\nawait jouer(["retour-19-c.sql"]);\nawait essai("retour");\nawait essai("retour encore");`;
    assert.equal(lancer(section(2)).code, 0, "section déclarée au bon nombre : passe");
    for (const n of [1, 3]) { r = lancer(section(n)); assert.equal(r.code, 1, `section déclarée à ${n} pour 2 : échoue`); assert.match(r.dit, new RegExp(`${n} vérification\\(s\\) déclarée\\(s\\) sur une base défaite, 2 faite\\(s\\)`)); }
    assert.equal(lancer(tout + 'horsEtatFinal("retour", 1);').code, 1, "une section sans vraie raison est refusée");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
