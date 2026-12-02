// scripts/mettre-en-ligne.mjs et sa bibliothèque : plan, refus, confirmations, journaux, gel. Aucun réseau, aucune base, données fictives.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { derouler, ecrireNumeros, empreinte, geler, lireJournal, lireNumeros, noter, objetsCrees, objetsPropres, planFonctions, planMigrations } from "../scripts/mise-en-ligne-lib.mjs";
import { aRedeployer } from "../scripts/fonctions-a-redeployer.mjs";
import { fonctions } from "../scripts/deployer-gestion-dependances.mjs";

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const A = "a".repeat(40);
const B = "b".repeat(40);
const DATE = "2026-12-02T05:00:00Z";
const sql = (corps) => `-- note\nbegin;\n${corps}\ncommit;\n`;
const dossier = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "mise-en-ligne-test-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const fichiersDe = () => ({
  "schema.sql": "create table public.clients (id uuid);",
  "migration-20-a.sql": sql("create table if not exists public.a (id uuid);"), "retour-20-a.sql": "x",
  "migration-21-b.sql": sql("alter table public.a add column if not exists b text;"), "retour-21-b.sql": "x",
  "migration-22-c.sql": sql("create or replace function public.c() returns int language sql as $$ select 1 $$;"), "retour-22-c.sql": "x",
});
const gelDe = (f) => ({ lire: "Gel.", numeros: [20], empreintes: { "migration-20-a.sql": empreinte(f["migration-20-a.sql"]), "retour-20-a.sql": empreinte(f["retour-20-a.sql"]) } });
const plan = (changer = () => {}, options = {}) => {
  const f = fichiersDe();
  const gel = gelDe(f);
  changer(f, gel);
  return planMigrations({ fichiers: f, gel, ...options });
};

test("migrations : celles qui attendent, dans l'ordre, rien d'autre", () => {
  const p = plan();
  assert.deepEqual(p.erreurs, []);
  assert.deepEqual(p.attente.map((m) => m.numero), [21, 22]);
  assert.deepEqual(plan(() => {}, { production: false }).attente.map((m) => m.numero), [20, 21, 22], "une préproduction neuve joue tout : le gel ne parle que de la production");
});

test("migrations : gelée modifiée, trou, retard, doublon, sans retour, sans transaction, nom illisible : tout s'arrête", () => {
  const refus = (changer, motif, options) => assert.match(plan(changer, options).erreurs.join("\n"), motif);
  refus((f) => { f["migration-20-a.sql"] += " "; }, /migration-20-a\.sql : gelée puis modifiée/);
  refus((f) => { f["retour-20-a.sql"] += " "; }, /retour-20-a\.sql : gelée puis modifiée/);
  refus((f) => { delete f["migration-20-a.sql"]; }, /gelée, mais absente/);
  refus((f) => { delete f["migration-21-b.sql"]; }, /numéros absents de ce commit : 21\..*--trous 21/);
  refus((f) => { f["migration-18-vieux.sql"] = sql("select 1;"); f["retour-18-vieux.sql"] = "x"; }, /migration 18 : en attente alors que la 20 est déjà jouée/);
  refus((f) => { f["migration-21-autre.sql"] = sql("select 1;"); }, /migration 21 : deux fichiers/);
  refus((f) => { delete f["retour-22-c.sql"]; }, /migration-22-c\.sql : pas de fichier de retour/);
  refus((f) => { f["migration-22-c.sql"] = "create table public.c (id int);"; }, /pas une seule transaction/);
  refus((f) => { f["migration-22-c.sql"] += "drop table public.a;"; }, /pas une seule transaction/);
  refus((f) => { f["migration-23.sql"] = "x"; }, /nom illisible/);
  // Les choix dits exprès.
  assert.deepEqual(plan((f) => { delete f["migration-21-b.sql"]; }, { trous: lireNumeros("21") }).erreurs, []);
  assert.deepEqual(plan((f) => { f["migration-18-vieux.sql"] = sql("select 1;"); f["retour-18-vieux.sql"] = "x"; }, { enRetard: lireNumeros("18") }).attente.map((m) => m.numero), [18, 21, 22]);
  assert.deepEqual([...lireNumeros("218-220, 232")], [218, 219, 220, 232]);
  assert.equal(ecrireNumeros([232, 218, 220, 219]), "218-220,232");
  assert.throws(() => lireNumeros("218-"), /illisibles/);
});

test("migrations : le journal compte autant que le gel, et une migration restée au milieu bloque", () => {
  const f = fichiersDe();
  const l = (etat, e = empreinte(f["migration-21-b.sql"])) => [DATE, "migration-21-b.sql", etat, A, e];
  assert.deepEqual(plan(() => {}, { journal: [l("debut"), l("ok")] }).attente.map((m) => m.numero), [22]);
  assert.match(plan(() => {}, { journal: [l("debut")] }).erreurs[0], /commencée sans résultat noté.*--constater 21=jouee/);
  assert.deepEqual(plan(() => {}, { journal: [l("debut"), l("annulee")] }).attente.map((m) => m.numero), [21, 22]);
  assert.match(plan(() => {}, { journal: [l("ok", "0".repeat(64))] }).erreurs.join(), /jouée puis modifiée/);
});

test("les migrations du dépôt qui attendent se lisent toutes (nom, transaction, retour)", () => {
  const d = path.join(RACINE, "docs/gestion");
  const f = Object.fromEntries(fs.readdirSync(d).filter((n) => n === "schema.sql" || /^(migration|retour)-/.test(n)).map((n) => [n, fs.readFileSync(path.join(d, n), "utf8")]));
  const erreurs = planMigrations({ fichiers: f, gel: JSON.parse(fs.readFileSync(path.join(RACINE, "tests/migrations-appliquees.json"), "utf8")), trous: lireNumeros("217-400"), enRetard: lireNumeros("217-400") }).erreurs;
  assert.deepEqual(erreurs, []);
});

test("objets neufs d'une migration : tables, colonnes, fonctions, sans ceux d'avant", () => {
  assert.deepEqual([...objetsCrees("create table if not exists public.a (id int);\nalter table public.a\n  add column if not exists b text,\n  add column c int;\n-- create table z (i int);\ncreate or replace function public.f(x int) returns int as $$ $$;")], ["table:a", "fonction:f", "colonne:a.b", "colonne:a.c"]);
  const f = { ...fichiersDe(), "migration-23-d.sql": sql("create or replace function public.c() returns int language sql as $$ select 2 $$;\ncreate table public.d (id int);") };
  assert.deepEqual(objetsPropres({ numero: 23, contenu: f["migration-23-d.sql"] }, f), ["table:d"], "c() existait déjà : sa présence ne prouve rien");
});

test("02.12.2026 : avec les déploiements notés ce jour-là, les quatre fonctions oubliées sont dans la liste", () => {
  // Le journal après la mise en ligne à la main : quatre fonctions sur eee0c3dd, les autres restées sur 74db4701.
  const complet = (c) => execFileSync("git", ["rev-parse", c], { cwd: RACINE, encoding: "utf8" }).trim();
  const [avant, apres] = [complet("74db4701"), complet("eee0c3dd")];
  const faites = ["agent", "whatsapp", "whatsapp-envoi", "whatsapp-preparer"];
  const toutes = fonctions(RACINE);
  const journal = toutes.map((f) => [DATE, f, faites.includes(f) ? apres : avant, "t"]);
  const p = planFonctions({ fonctions: toutes, journal, comparer: (depuis) => aRedeployer(RACINE, depuis, apres) });
  assert.deepEqual(p.aDeployer.map((x) => x.fonction), ["ameliorations", "assistant", "banque", "rappels"]);
  assert.equal(p.aDeployer[0].depuis, avant, "comparée à SON dernier déploiement, pas à la dernière mise en ligne");
});

test("fonctions : jamais déployée ou commit inconnu, elle part ; une note d'essai n'est pas un déploiement", () => {
  const p = planFonctions({ fonctions: ["a", "b", "c"], journal: [[DATE, "a", A, "t"], [DATE, "b", B, "t"], [DATE, "(essai-gestion-test)", A, "t", ""], [DATE, "vieille", A, "t"]], comparer: (c) => (c === A ? [] : null) });
  assert.deepEqual(p.aDeployer.map((x) => [x.fonction, x.raison]), [["b", "commit du dernier déploiement inconnu"], ["c", "aucun déploiement noté"]]);
  assert.deepEqual(p.retirees, ["vieille"]);
});

test("journal : aucune ligne hors format n'entre, et un journal abîmé arrête au lieu d'être lu", (t) => {
  const f = path.join(dossier(t), "sous/deploiements.tsv");
  noter("deploiements", f, [DATE, "agent", A, "t"]);
  noter("deploiements", f, [DATE, "(sans-essai)", A, "t", "motif"]);
  const bon = fs.readFileSync(f, "utf8");
  assert.equal(bon, `date\tfonction\tcommit\tqui\n${DATE}\tagent\t${A}\tt\n${DATE}\t(sans-essai)\t${A}\tt\tmotif\n`, "le format de deployer-gestion.sh");
  for (const c of [[DATE, "agent", A.slice(0, 8), "t"], ["02.12.2026", "agent", A, "t"], [DATE, "agent whatsapp", A, "t"], [DATE, "agent", A], [DATE, "agent", A, "t", "motif"], [DATE, "agent", A, "t\nx"], [DATE, "agent", A, ""]]) {
    assert.throws(() => noter("deploiements", f, c));
    assert.equal(fs.readFileSync(f, "utf8"), bon, "rien n'est écrit");
  }
  for (const abime of [`${bon}2026-12-02 agent f3caed50\n`, bon.trimEnd(), bon.replace("date", "jour")]) {
    fs.writeFileSync(f, abime);
    assert.throws(() => lireJournal("deploiements", f), /à la main|inattendu/);
    assert.throws(() => noter("deploiements", f, [DATE, "agent", A, "t"]));
    assert.equal(fs.readFileSync(f, "utf8"), abime);
  }
});

test("gel : numéros, empreintes du fichier et de son retour, sans toucher au reste", () => {
  const f = fichiersDe();
  const g = geler(gelDe(f), { jouees: [{ numero: 21, nom: "migration-21-b.sql" }], fichiers: f, commit: A, date: DATE });
  assert.deepEqual(g.numeros, [20, 21]);
  assert.equal(g.empreintes["retour-21-b.sql"], empreinte("x"));
  assert.equal(g.lire, "Gel. Puis 02.12.2026 (05:00 UTC), commit aaaaaaaa : 21.");
});

// Le déroulé entier avec une fausse base et de faux déploiements. `non` : la confirmation refusée ; `casse` : le geste qui échoue.
function bac(t, { cible = "production", non = "", casse = "", enBase = ["table:a"], dejaJouees = "", sansEffet = false } = {}) {
  const d = dossier(t);
  const fichiers = fichiersDe();
  const gel = gelDe(fichiers);
  const chemins = { migrations: path.join(d, "migrations.tsv"), deploiements: path.join(d, "deploiements.tsv"), gel: path.join(d, "gel.json") };
  fs.writeFileSync(chemins.gel, JSON.stringify(gel, null, 1) + "\n");
  const gestes = [];
  const base = new Set(enBase);
  const faire = (x) => { gestes.push(x); if (x === casse) throw new Error("coupure"); };
  const toutes = ["agent", "banque"];
  const comparer = (c) => (c === A ? [] : [{ fonction: "agent", fichiers: [{ fichier: "supabase/functions/agent/x.js" }] }]);
  const lancer = () => {
    const migrations = planMigrations({ fichiers, gel: JSON.parse(fs.readFileSync(chemins.gel, "utf8")), journal: lireJournal("migrations", chemins.migrations), production: cible === "production", dejaJouees: lireNumeros(dejaJouees) });
    const fonctionsPlan = planFonctions({ fonctions: toutes, journal: lireJournal("deploiements", chemins.deploiements), comparer });
    return derouler({ cible, commit: A, migrations, fonctions: fonctionsPlan, fichiers, chemins, toutesLesFonctions: toutes, comparer }, {
      dire: () => {}, qui: "t", maintenant: () => DATE,
      confirmer: async (q, attendu) => (gestes.push(`? ${attendu}`), attendu !== non),
      sauvegarder: async () => faire("sauvegarde"),
      lireSql: async (q) => [...q.matchAll(/'((?:table|fonction|colonne):[\w.]+)'/g)].map((m) => ({ objet: m[1], present: base.has(m[1]) })),
      jouerSql: async (nom) => { faire(nom); if (!sansEffet) for (const o of objetsCrees(fichiers[nom])) base.add(o); },
      deployer: async (f) => faire(`deployer ${f}`),
      fonctionsEnLigne: async () => toutes,
    });
  };
  return { gestes, chemins, lancer, sansPanne: () => { casse = ""; non = ""; }, gel: () => JSON.parse(fs.readFileSync(chemins.gel, "utf8")).numeros, noteesOk: () => lireJournal("migrations", chemins.migrations).filter((c) => c[2] === "ok").length };
}

test("déroulé : confirmation avant chaque étape, sauvegarde d'abord, tout est noté et gelé, une seconde fois ne fait rien", async (t) => {
  const b = bac(t);
  assert.deepEqual(await b.lancer(), { migrations: [21, 22], gelees: [21, 22], fonctions: ["agent", "banque"] });
  assert.deepEqual(b.gestes, ["? production aaaaaaaa", "sauvegarde", "? migration 21", "migration-21-b.sql", "? migration 22", "migration-22-c.sql", "? fonctions 2", "deployer agent", "deployer banque"]);
  assert.deepEqual(b.gel(), [20, 21, 22]);
  assert.deepEqual(lireJournal("deploiements", b.chemins.deploiements).map((c) => [c[1], c[2]]), [["agent", A], ["banque", A]]);
  b.gestes.length = 0;
  assert.deepEqual(await b.lancer(), { migrations: [], gelees: [], fonctions: [] });
  assert.deepEqual(b.gestes, ["? production aaaaaaaa"]);
});

test("déroulé : un refus à n'importe quelle étape arrête avant le geste", async (t) => {
  const refus = async (non, faits) => {
    const b = bac(t, { non });
    await assert.rejects(b.lancer(), /arrêté à votre demande/);
    assert.deepEqual(b.gestes.filter((g) => !g.startsWith("?")), faits);
  };
  await refus("production aaaaaaaa", []);
  await refus("migration 21", ["sauvegarde"]);
  await refus("migration 22", ["sauvegarde", "migration-21-b.sql"]);
  await refus("fonctions 2", ["sauvegarde", "migration-21-b.sql", "migration-22-c.sql"]);
});

test("déroulé : sauvegarde en échec, rien ne part ; déploiement coupé, la reprise ne refait que le reste", async (t) => {
  const s = bac(t, { casse: "sauvegarde" });
  await assert.rejects(s.lancer(), /coupure/);
  assert.deepEqual(s.gestes, ["? production aaaaaaaa", "sauvegarde"]);
  const b = bac(t, { casse: "deployer banque" });
  await assert.rejects(b.lancer(), /Pas parties : banque/);
  b.sansPanne();
  b.gestes.length = 0;
  assert.deepEqual(await b.lancer(), { migrations: [], gelees: [], fonctions: ["banque"] });
  assert.deepEqual(b.gestes, ["? production aaaaaaaa", "sauvegarde", "? fonctions 1", "deployer banque"]);
});

test("déroulé : migration coupée, celle d'avant est gelée et la reprise exige un constat", async (t) => {
  const b = bac(t, { casse: "migration-22-c.sql" });
  await assert.rejects(b.lancer(), /--constater 22=jouee/);
  assert.deepEqual(b.gel(), [20, 21]);
  b.sansPanne();
  await assert.rejects(b.lancer(), /migration-22-c\.sql : commencée sans résultat noté/);
  // Constatée jouée (--constater 22=jouee) : elle n'est pas rejouée, et elle est gelée à la reprise.
  noter("migrations", b.chemins.migrations, [DATE, "migration-22-c.sql", "ok", A, empreinte(fichiersDe()["migration-22-c.sql"])]);
  b.gestes.length = 0;
  assert.deepEqual((await b.lancer()).gelees, [22]);
  assert.deepEqual(b.gel(), [20, 21, 22]);
  assert.ok(!b.gestes.includes("migration-22-c.sql"));
});

test("déroulé : la base contredit le plan", async (t) => {
  await assert.rejects(bac(t, { enBase: ["table:a", "colonne:a.b"] }).lancer(), /migration 21 : tous ses objets sont déjà dans la base.*--deja-jouee 21/);
  const d = bac(t, { enBase: ["table:a", "colonne:a.b"], dejaJouees: "21" });
  assert.deepEqual((await d.lancer()).migrations, [21, 22]);
  assert.ok(!d.gestes.includes("migration-21-b.sql"), "déclarée jouée et vue en base : notée et gelée, pas rejouée");
  assert.deepEqual(d.gel(), [20, 21, 22]);
  await assert.rejects(bac(t, { dejaJouees: "21" }).lancer(), /déclarée jouée, mais absente de la base : colonne:a\.b/);
  const vide = bac(t, { sansEffet: true });
  await assert.rejects(vide.lancer(), /jouée sans erreur, mais absents de la base/);
  assert.equal(vide.noteesOk(), 0);
});

test("préproduction : ni sauvegarde ni gel", async (t) => {
  const b = bac(t, { cible: "preproduction", enBase: [] });
  assert.deepEqual((await b.lancer()).migrations, [20, 21, 22]);
  assert.ok(!b.gestes.includes("sauvegarde"));
  assert.deepEqual(b.gel(), [20]);
});

// La commande elle-même, dans un dépôt jetable, avec une fausse CLI supabase qui note tout appel.
test("commande : à blanc par défaut sans rien appeler ni écrire, refus d'une CI, sans terminal, hors du commit, sans master", (t) => {
  const d = dossier(t);
  const depot = path.join(d, "depot");
  const ecrire = (f, x) => (fs.mkdirSync(path.dirname(path.join(depot, f)), { recursive: true }), fs.writeFileSync(path.join(depot, f), x));
  for (const f of ["scripts/mettre-en-ligne.mjs", "scripts/mise-en-ligne-lib.mjs", "scripts/fonctions-a-redeployer.mjs", "scripts/deployer-gestion-dependances.mjs", "tests/aides-cliquet-base.js", "docs/gestion/sauvegarde/sauvegarde-lib.mjs"]) ecrire(f, fs.readFileSync(path.join(RACINE, f)));
  ecrire("package.json", "{}");
  ecrire("supabase/config.toml", 'project_id = "projetfictif"\n');
  ecrire("supabase/functions/essai/index.ts", "export {};\n");
  for (const [n, x] of Object.entries(fichiersDe())) ecrire(`docs/gestion/${n}`, x);
  ecrire("tests/migrations-appliquees.json", JSON.stringify(gelDe(fichiersDe()), null, 1) + "\n");
  const appels = path.join(d, "appels.log");
  ecrire("../bin/supabase", `#!/bin/sh\necho "$@" >> "${appels}"\n`);
  fs.chmodSync(path.join(d, "bin/supabase"), 0o755);
  const { CI, GITHUB_ACTIONS, ...propre } = process.env;
  const env = { ...propre, PATH: `${d}/bin:${process.env.PATH}`, GESTION_JOURNAUX: path.join(d, "journaux"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@test.local", ...a], { cwd: depot, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet", "-b", "master");
  git("add", "-A");
  git("commit", "--quiet", "-m", "base");
  git("remote", "add", "origin", depot);
  git("fetch", "--quiet", "origin");
  const c = git("rev-parse", "HEAD");
  const lancer = (args, plus = {}) => {
    const r = spawnSync(process.execPath, ["scripts/mettre-en-ligne.mjs", ...args], { cwd: depot, env: { ...env, ...plus }, encoding: "utf8", input: "" });
    return { code: r.status, texte: r.stdout + r.stderr };
  };
  const refus = (args, motif, plus) => { const r = lancer(args, plus); assert.equal(r.code, 1, r.texte); assert.match(r.texte, motif); };

  const blanc = lancer([c.slice(0, 8), "--cible", "production"]);
  assert.equal(blanc.code, 0, blanc.texte);
  assert.match(blanc.texte, /migration-21-b\.sql\n {2}migration-22-c\.sql\n[\s\S]*essai +aucun déploiement noté[\s\S]*À blanc : rien n'est parti/);
  refus([c, "--cible", "production", "--jouer"], /demande un terminal/);
  refus([c, "--cible", "production", "--jouer"], /ne se lance pas depuis une CI/, { CI: "1" });
  refus([c], /--cible/);
  refus(["master", "--cible", "production"], /commit exact/);
  refus([c, "--cible", "production", "--oui"], /argument inconnu/);
  refus([c, "--cible", "preproduction"], /désigne la production/, { GESTION_PREPRODUCTION: "projetfictif" });
  ecrire("docs/gestion/migration-23-clandestine.sql", "x");
  refus([c, "--cible", "production"], /absents du commit/);
  fs.rmSync(path.join(depot, "docs/gestion/migration-23-clandestine.sql"));
  ecrire("supabase/functions/essai/index.ts", "export const x = 1;\n");
  refus([c, "--cible", "production"], /fichiers suivis sont modifiés/);
  git("commit", "--quiet", "-am", "suite");
  refus([c, "--cible", "production"], /n'est pas sur/);
  git("fetch", "--quiet", "origin");
  git("checkout", "--quiet", "--detach", c);
  refus([c, "--cible", "production"], /ne contient pas origin\/master/);
  assert.ok(!fs.existsSync(appels), "la CLI Supabase n'a jamais été appelée");
  assert.ok(!fs.existsSync(path.join(d, "journaux")), "aucun journal n'a été écrit");
});

test("aucune CI n'appelle la mise en ligne, et la commande n'a pas d'option qui répond à la place de la personne", () => {
  const w = path.join(RACINE, ".github/workflows");
  for (const f of fs.readdirSync(w)) assert.doesNotMatch(fs.readFileSync(path.join(w, f), "utf8"), /mettre-en-ligne/, f);
  const source = fs.readFileSync(path.join(RACINE, "scripts/mettre-en-ligne.mjs"), "utf8");
  assert.doesNotMatch(source, /"--oui"|"--force-production"/);
  assert.doesNotMatch(source, /SERVICE_ROLE|ACCESS_TOKEN|secrets set/);
});
