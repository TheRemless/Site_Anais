// scripts/mettre-en-ligne.mjs et sa bibliothèque : plan, refus, confirmations, journaux, gel. Aucun réseau, aucune base, données fictives.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SQL, avecInscription, ecrireNumeros, empreinte, gelDepuisRegistre, geler, lireDejaJouees, lireJournal, lireNumeros, noter, objetsAttendus, objetsCrees, objetsPropres, planFonctions, planMigrations, sqlPreuve } from "../scripts/mise-en-ligne-lib.mjs";
import { dateDuNom, retention } from "../docs/gestion/sauvegarde/sauvegarde-lib.mjs";
import { lancerSauvegarde } from "../docs/gestion/sauvegarde/sauvegarder.mjs";
import { A, DATE, SCENARIOS, bac, fausseBase, fichiersDe, gelDe, sql } from "./aides-mise-en-ligne.mjs";
import { aRedeployer } from "../scripts/fonctions-a-redeployer.mjs";
import { fonctions } from "../scripts/deployer-gestion-dependances.mjs";

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const B = "b".repeat(40);
const dossier = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "mise-en-ligne-test-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const plan = (changer = () => {}, options = {}) => {
  const f = fichiersDe();
  const gel = gelDe(f);
  changer(f, gel);
  return planMigrations({ fichiers: f, gel, ...options });
};

test("migrations : celles qui attendent, dans l'ordre, rien d'autre", () => {
  const p = plan();
  assert.deepEqual(p.erreurs, []);
  assert.deepEqual(p.attente.map((m) => m.numero), [21, 22, 257], "sans lecture de la base, la 257 est comptée en attente");
  assert.deepEqual(plan(() => {}, { production: false }).attente.map((m) => m.numero), [20, 21, 22, 257], "une préproduction neuve joue tout : le gel ne parle que de la production");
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
  assert.deepEqual(plan((f) => { f["migration-18-vieux.sql"] = sql("select 1;"); f["retour-18-vieux.sql"] = "x"; }, { enRetard: lireNumeros("18") }).attente.map((m) => m.numero), [18, 21, 22, 257]);
  assert.deepEqual([...lireNumeros("218-220, 232")], [218, 219, 220, 232]);
  assert.equal(ecrireNumeros([232, 218, 220, 219]), "218-220,232");
  assert.throws(() => lireNumeros("218-"), /illisibles/);
});

test("migrations : le registre de la base compte autant que le gel, une annulée redevient en attente", () => {
  const f = fichiersDe();
  const r = (numero, plus = {}) => ({ numero, nom: "x", empreinte: empreinte(f[{ 20: "migration-20-a.sql", 21: "migration-21-b.sql" }[numero]]), commit: A, annulee: false, ...plus });
  const p = plan(() => {}, { registre: [r(20), r(21)] });
  assert.match(plan(() => {}, { registre: [r(21)] }).erreurs.join(), /migration 20 : gelée par master, absente du registre/);
  assert.deepEqual([p.attente.map((m) => m.numero), p.aGeler.map((m) => m.numero)], [[22], [21]]);
  assert.match(plan(() => {}, { registre: [r(21, { empreinte: "0".repeat(64) })] }).erreurs.join(), /jouée puis modifiée/);
  assert.match(plan(() => {}, { registre: [{ ...r(21), numero: 99, nom: "migration-99-z.sql" }] }).erreurs.join(), /migration-99-z\.sql : au registre de la base, mais absente/);
  assert.deepEqual(plan(() => {}, { registre: [r(20, { annulee: true })] }).attente.map((m) => m.numero), [21, 22], "annulée : ignorée");
  assert.deepEqual(plan(() => {}, { registre: [r(20, { annulee: true })], rejouer: lireNumeros("20") }).attente.map((m) => m.numero), [20, 21, 22]);
  assert.match(plan((x, gel) => gel.numeros.push(21)).erreurs.join(), /migration 21 : gelée sans empreinte/);
});

test("l'inscription au registre entre dans la transaction de la migration, juste après son « begin; »", () => {
  const jeton = "00000000-0000-4000-8000-000000000000";
  const texte = avecInscription({ numero: 21, nom: "migration-21-b.sql", contenu: "-- begin;\nbegin;\nselect 1;\ncommit;\n" }, { jeton: "00000000-0000-4000-8000-000000000000", commit: A, qui: "l'essai" });
  assert.match(texte, /^-- mise-en-ligne 00000000-0000-4000-8000-000000000000\n-- begin;\nbegin;\ndo \$mise_en_ligne\$[\s\S]*'l''essai'[\s\S]*end \$mise_en_ligne\$;\n\nselect 1;\ncommit;\n$/);
  // R444-20 : Postgres ne garde que 1 024 octets de la requête, le jeton est sur la première ligne quelle que soit la longueur de l'en-tête.
  assert.ok(avecInscription({ numero: 21, nom: "m", contenu: `${"-- long\n".repeat(400)}begin;\ncommit;\n` }, { jeton, commit: A, qui: "t" }).slice(0, 100).includes(jeton));
  assert.throws(() => avecInscription({ numero: 1, nom: "m", contenu: "select 1;" }, { jeton: "x", commit: A, qui: "t" }), /begin/);
});

test("les migrations du dépôt qui attendent se lisent toutes (nom, transaction, retour)", () => {
  const d = path.join(RACINE, "docs/gestion");
  const f = Object.fromEntries(fs.readdirSync(d).filter((n) => n === "schema.sql" || /^(migration|retour)-/.test(n)).map((n) => [n, fs.readFileSync(path.join(d, n), "utf8")]));
  const erreurs = planMigrations({ fichiers: f, gel: JSON.parse(fs.readFileSync(path.join(RACINE, "tests/migrations-appliquees.json"), "utf8")), trous: lireNumeros("217-400"), enRetard: lireNumeros("217-400") }).erreurs;
  assert.deepEqual(erreurs, []);
});

test("objets neufs d'une migration : au premier niveau, sans ceux d'avant ni ceux qu'elle retire", () => {
  const o = objetsCrees(`create table if not exists public.a (id int);
alter table public.a\n  add column if not exists b text,\n  add column c int;
-- create table z (i int);
create or replace function public.f(x int) returns int as $$ begin\ncreate table dedans (i int);\nend $$ language plpgsql;
create unique index if not exists a_idx on public.a (id);
create policy lire on public.a for select using (true);
create trigger suivi after insert on public.a for each row execute function public.f();
create function public.appoint() returns int as $q$ select 1 $q$ language sql;\ndrop function public.appoint();`);
  assert.deepEqual([...o].sort(), ["colonne:public.a.b", "colonne:public.a.c", "declencheur:public.a.suivi", "fonction:public.f", "politique:public.a.lire", "relation:public.a", "relation:public.a_idx"]);
  // R444-19 : un objet d'un autre schéma se cherche dans le sien (la vraie 234).
  assert.deepEqual([...objetsCrees("create table if not exists gestion_retours.avant (objet text);\nalter table gestion_retours.avant add column c int;")].sort(), ["colonne:gestion_retours.avant.c", "relation:gestion_retours.avant"]);
  const f = { ...fichiersDe(), "migration-23-d.sql": sql("create or replace function public.c() returns int language sql as $$ select 2 $$;\ncreate table public.d (id int);") };
  // Retiré par une migration plus récente déjà passée (la 244 et la 256 réelles) : plus attendu. Par une qui attend encore : toujours attendu.
  const g = { "migration-30-x.sql": sql("create function public.f() returns int language sql as $$ select 1 $$;\ncreate trigger t after insert on public.a for each row execute function public.f();\ncreate table public.v (id int);\nalter table public.v add column w int;"), "migration-31-y.sql": sql("drop trigger if exists t on a;\ndrop table public.v;") };
  const m30 = { numero: 30, contenu: g["migration-30-x.sql"] };
  assert.deepEqual(objetsAttendus(m30, g, new Set([30, 31])), ["fonction:public.f"]);
  assert.equal(objetsAttendus(m30, g, new Set([30])).length, 4);
  assert.deepEqual(objetsPropres({ numero: 23, contenu: f["migration-23-d.sql"] }, f), ["relation:public.d"], "c() existait déjà : sa présence ne prouve rien");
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
  noter(f, [DATE, "agent", A, "t"]);
  noter(f, [DATE, "(sans-essai)", A, "t", "motif"]);
  const bon = fs.readFileSync(f, "utf8");
  assert.equal(bon, `date\tfonction\tcommit\tqui\n${DATE}\tagent\t${A}\tt\n${DATE}\t(sans-essai)\t${A}\tt\tmotif\n`, "le format de deployer-gestion.sh");
  for (const c of [[DATE, "agent", A.slice(0, 8), "t"], ["02.12.2026", "agent", A, "t"], [DATE, "agent whatsapp", A, "t"], [DATE, "agent", A], [DATE, "agent", A, "t", "motif"], [DATE, "agent", A, "t\nx"], [DATE, "agent", A, ""]]) {
    assert.throws(() => noter(f, c));
    assert.equal(fs.readFileSync(f, "utf8"), bon, "rien n'est écrit");
  }
  for (const abime of [`${bon}2026-12-02 agent f3caed50\n`, bon.trimEnd(), bon.replace("date", "jour")]) {
    fs.writeFileSync(f, abime);
    assert.throws(() => lireJournal(f), /à la main|inattendu/);
    assert.throws(() => noter(f, [DATE, "agent", A, "t"]));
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

test("registre en conflit : le gel se refait depuis la base, et aucun fichier suivi ne garde de marqueur de conflit", () => {
  const f = fichiersDe();
  const l = (n, nom, plus = {}) => ({ numero: n, nom, empreinte: empreinte(f[nom]), annulee: false, ...plus });
  const registre = [l(20, "migration-20-a.sql"), l(21, "migration-21-b.sql")];
  const r = gelDepuisRegistre({ gelMaster: gelDe(f), registre, fichiers: f, commit: A, date: DATE });
  assert.deepEqual([r.ajoutees, r.gel.numeros, Object.keys(r.gel.empreintes).length], [[21], [20, 21], 4]);
  // R444-29 : le gel de master est souvent celui qui est en conflit. Sans lui, tout vient de la base.
  const sans = gelDepuisRegistre({ gelMaster: null, registre, fichiers: f, commit: A, date: DATE });
  assert.deepEqual([sans.gel.numeros, sans.gel.empreintes], [r.gel.numeros, r.gel.empreintes]);
  assert.throws(() => gelDepuisRegistre({ registre: [], fichiers: f, commit: A, date: DATE }), /registre de la base est vide/);
  assert.throws(() => gelDepuisRegistre({ gelMaster: gelDe(f), registre: registre.slice(1), fichiers: f, commit: A, date: DATE }), /migration-20-a\.sql : gelée par master, absente du registre/);
  assert.throws(() => gelDepuisRegistre({ gelMaster: gelDe(f), registre: [l(21, "migration-21-b.sql", { empreinte: "0" })], fichiers: f, commit: A, date: DATE }), /jouée puis modifiée/);
  const trouves = spawnSync("git", ["grep", "-lE", "^(<{7} |>{7} |[|]{7} )", "--", "tests", "docs", "scripts", "supabase", "src/gestion", ".github"], { cwd: RACINE, encoding: "utf8" });
  assert.deepEqual(trouves.stdout.trim().split("\n").filter(Boolean), []);
});

test("chaque migration muette du dépôt a sa preuve en base, ou sa raison de ne pas en avoir", () => {
  const d = path.join(RACINE, "docs/gestion");
  const f = Object.fromEntries(fs.readdirSync(d).filter((n) => n === "schema.sql" || /^(migration|retour)-/.test(n)).map((n) => [n, fs.readFileSync(path.join(d, n), "utf8")]));
  const { preuves, sans_preuve } = JSON.parse(fs.readFileSync(path.join(d, "preuves-migrations.json"), "utf8"));
  const numeros = new Map(Object.keys(f).filter((n) => n.startsWith("migration-")).map((n) => [Number(n.split("-")[1]), n]));
  const muettes = [...numeros].filter(([n, nom]) => n >= 17 && !objetsAttendus({ numero: n, contenu: f[nom] }, f, new Set(numeros.keys())).length).map(([n]) => n).sort((a, b) => a - b);
  const dites = [...Object.keys(preuves), ...Object.keys(sans_preuve)].map(Number).sort((a, b) => a - b);
  assert.deepEqual(dites, muettes, "une migration qui ne crée aucun objet à elle entre dans docs/gestion/preuves-migrations.json");
  for (const p of Object.values(preuves)) assert.match(sqlPreuve(p), /^exists \(select 1/);
  for (const r of Object.values(sans_preuve)) assert.ok(r.length > 20, "une vraie raison");
});

test("R444-32 : une seule source, le registre. Le gel ne fait jamais passer une migration pour jouée sans que la base l'ait dit", () => {
  const f = fichiersDe();
  const ligne = (n) => { const nom = Object.keys(f).find((x) => x.startsWith(`migration-${n}-`)); return { numero: n, nom, empreinte: empreinte(f[nom]), commit: A, annulee: false }; };
  const gelAvec = (...numeros) => ({ lire: "", numeros, empreintes: Object.fromEntries(numeros.map((n) => [ligne(n).nom, ligne(n).empreinte])) });
  const p = (gelMaster, gel, registre) => planMigrations({ fichiers: f, gel, gelMaster, registre });
  const n = (l) => l.map((m) => m.numero);
  // Au registre, pas au gel : le gel se complète.
  const a = p(gelAvec(20), gelAvec(20), [ligne(20), ligne(21), ligne(257)]);
  assert.deepEqual([a.erreurs, n(a.aGeler), n(a.attente)], [[], [21, 257], [22]]);
  // Au gel de master, pas au registre : arrêt, jamais « jouée ».
  const b = p(gelAvec(20, 21), gelAvec(20, 21), [ligne(20), ligne(257)]);
  assert.match(b.erreurs.join(), /migration 21 : gelée par master, absente du registre/);
  assert.ok(!b.jouees.has(21));
  assert.deepEqual(n(b.aSemer), []);
  // Au gel du commit seulement : la base est interrogée avant.
  assert.deepEqual(n(p(gelAvec(20), gelAvec(20, 21), [ligne(20), ligne(257)]).gelAConfirmer), [21]);
  // Registre vide : toutes les gelées sont interrogées, une fois.
  assert.deepEqual(n(p(gelAvec(20, 21), gelAvec(20, 21), []).aSemer), [20, 21]);
});

test("--deja-jouee dit toujours le commit joué", () => {
  assert.deepEqual([...lireDejaJouees("230,231@1234abcd,240-241@5678abcd")], [[230, "1234abcd"], [231, "1234abcd"], [240, "5678abcd"], [241, "5678abcd"]]);
  assert.throws(() => lireDejaJouees("230,231"), /dites le commit dont le fichier a été joué, par exemple 230-231@1234abcd/);
  assert.throws(() => lireDejaJouees("230@master"), /commit illisible/);
});

test("R444-31 : le vrai script de sauvegarde répond, même lancé par un lien symbolique comme le dossier temporaire d'un Mac", (t) => {
  const d = fs.realpathSync(dossier(t));
  fs.cpSync(path.join(RACINE, "docs/gestion/sauvegarde"), path.join(d, "reel"), { recursive: true });
  fs.symlinkSync(path.join(d, "reel"), path.join(d, "lien"));
  for (const par of ["reel", "lien"]) {
    const r = spawnSync(process.execPath, [path.join(d, par, "sauvegarder.mjs"), "--verifier", "gestion-avant-absente.gsb"], { encoding: "utf8", env: { ...process.env, HOME: d, GESTION_SAUVEGARDE_PHRASE: "fictive" } });
    assert.equal(r.status, 1, `${par} : ${r.stdout}${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).statut, "echec", par);
  }
});

test("R444-20 : une migration qui tourne encore garde le verrou ; sans preuve, la commande n'affirme rien", async () => {
  const base = fausseBase();
  base.enCours = { n: 1, caches: 0 };
  const b = bac(base, { casse: "migration-21-b.sql" });
  await assert.rejects(b.lancer(), /Elle tourne ENCORE/);
  assert.equal((await b.verrou()).length, 1);
  assert.equal(b.verrouRendu, false);
  b.outils.orphelin = (await b.verrou())[0].jeton;
  await assert.rejects(b.reussir().lancer(), /exécute encore une migration/);
  base.enCours = { n: 0, caches: 0 };
  assert.deepEqual((await b.reussir().lancer()).migrations, [21, 22]);
  const aveugle = fausseBase();
  aveugle.enCours = { n: 0, caches: 2 };
  const b2 = bac(aveugle, { casse: "migration-21-b.sql" });
  await assert.rejects(b2.lancer(), /je ne peux pas voir si elle tourne encore/);
  assert.equal((await b2.verrou()).length, 1, "dans le doute le verrou reste");
  b2.outils.orphelin = (await b2.verrou())[0].jeton;
  await assert.rejects(b2.reussir().lancer(), /je n'ai pas le droit de voir/);
  assert.match(SQL.enCours(b2.outils.orphelin), /filter \(where query = '<insufficient privilege>'\)/, "sans condition sur le type de connexion, caché lui aussi");
  // Une erreur rendue par Postgres clôt la transaction : le verrou est rendu.
  const net = fausseBase();
  net.enCours = { n: 0, caches: 2 };
  const b3 = bac(net);
  const ecrire = net.ecrire;
  net.ecrire = async (q) => { if (q.includes("add column if not exists b")) throw new Error("ERROR: 42703: column does not exist"); return ecrire(q); };
  b3.outils.ecrireSql = (q) => net.ecrire(q);
  await assert.rejects(b3.lancer(), /42703/);
  assert.equal((await b3.verrou()).length, 0);
});

test("sans la migration 257, rien ne part", async () => {
  const b = bac(fausseBase({ pret: false }));
  await assert.rejects(b.lancer(), /la migration 257 .* n'est pas jouée/);
  assert.deepEqual(b.gestes, []);
});

// Le déroulé entier avec une fausse base. La CI rejoue ces scénarios sur un vrai Postgres (docs/gestion/ci/essai-mise-en-ligne.mjs).
for (const [titre, essai] of SCENARIOS) test(`déroulé : ${titre}`, () => essai(async () => fausseBase()));

test("R444-02 : la sauvegarde d'une mise en ligne a son nom, hors rotation, et n'est jamais réécrite", async (t) => {
  const d = dossier(t);
  let valeur = "avant";
  const requete = async (q) => (/information_schema\.tables/.test(q) ? [] : [{ valeur }]);
  const nom = "gestion-avant-2026-12-02T050000Z-aaaaaaaa.gsb";
  const faire = (plus) => lancerSauvegarde({ requete, phrase: "phrase fictive", destination: path.join(d, "s"), copies: [path.join(d, "copie")], dossierEtat: path.join(d, "e"), projet: "projetfictif", maintenant: () => new Date(DATE), ...plus });
  assert.equal((await faire({ nomAPart: "gestion-2026-12-02.gsb" })).statut, "echec", "jamais le nom d'une quotidienne");
  assert.equal((await faire({ nomAPart: "../ailleurs.gsb" })).statut, "echec");
  fs.mkdirSync(path.join(d, "s"), { recursive: true });
  fs.writeFileSync(path.join(d, "s", nom), "celle d'avant");
  assert.match((await faire({ nomAPart: nom })).erreur, /jamais réécrite/);
  assert.equal(fs.readFileSync(path.join(d, "s", nom), "utf8"), "celle d'avant");
  assert.equal(dateDuNom(nom), null, "la rotation ne la voit pas");
  assert.deepEqual(retention([nom, "gestion-2020-01-01.gsb"], "2026-12-02").supprimer.includes(nom), false);
});

// La commande elle-même, dans un dépôt jetable, avec une fausse CLI supabase qui note tout appel.
test("commande : à blanc par défaut sans rien appeler ni écrire, refus d'une CI, sans terminal, hors du commit, sans master", (t) => {
  const d = dossier(t);
  const depot = path.join(d, "depot");
  const ecrire = (f, x) => (fs.mkdirSync(path.dirname(path.join(depot, f)), { recursive: true }), fs.writeFileSync(path.join(depot, f), x));
  for (const f of ["scripts/mettre-en-ligne.mjs", "scripts/mise-en-ligne-lib.mjs", "scripts/fonctions-a-redeployer.mjs", "scripts/deployer-gestion-dependances.mjs", "tests/aides-cliquet-base.js", "docs/gestion/sauvegarde/sauvegarde-lib.mjs", "docs/gestion/mise-en-ligne-reglages.json", "docs/gestion/preuves-migrations.json"]) ecrire(f, fs.readFileSync(path.join(RACINE, f)));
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
  // La fausse CLI est donnée à la commande, qui ne la chercherait ni dans le PATH ni dans une variable.
  const pilote = path.join(d, "pilote.mjs");
  fs.writeFileSync(pilote, `import { lancer } from ${JSON.stringify(path.join(fs.realpathSync(depot), "scripts/mettre-en-ligne.mjs"))};\nlancer({ programme: (n) => ${JSON.stringify(path.join(d, "bin"))} + "/" + n });\n`);
  const lancer = (args, plus = {}) => {
    const r = spawnSync(process.execPath, [pilote, ...args], { cwd: depot, env: { ...env, ...plus }, encoding: "utf8", input: "" });
    return { code: r.status, texte: r.stdout + r.stderr };
  };
  const refus = (args, motif, plus) => { const r = lancer(args, plus); assert.equal(r.code, 1, r.texte); assert.match(r.texte, motif); };

  const blanc = lancer([c.slice(0, 8), "--cible", "production"]);
  assert.equal(blanc.code, 0, blanc.texte);
  assert.match(blanc.texte, /migration-21-b\.sql\n {2}migration-22-c\.sql\n {2}migration-257-mise-en-ligne\.sql\n[\s\S]*essai +aucun déploiement noté[\s\S]*À blanc : rien n'est parti/);
  // --jouer lit d'abord le registre : une lecture, jamais une écriture, avant de refuser l'absence de terminal.
  fs.writeFileSync(path.join(d, "bin/supabase"), `#!/bin/sh\necho "$@" >> "${appels}"\necho '[{"pret": false}]'\n`);
  refus([c, "--cible", "production", "--lire"], /la migration 257 .* n'est pas jouée[\s\S]*SQL Editor[\s\S]*supabase db query/);
  // Une fausse base : la 257 y est, le registre est vide, les objets présents sont ceux de « presents ».
  const presents = path.join(d, "presents");
  fs.writeFileSync(presents, "");
  fs.writeFileSync(path.join(d, "bin/supabase"), `#!${process.execPath}
const fs = require("node:fs"); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(appels)}, a.join(" ") + "\\n");
const q = fs.readFileSync(a[a.indexOf("-f") + 1], "utf8"); const la = fs.readFileSync(${JSON.stringify(presents)}, "utf8").split(" ");
console.log(JSON.stringify(q.includes("as pret") ? [{ pret: true }] : [...q.matchAll(/'((?:relation|fonction|colonne|politique|declencheur):[\\w.]+)'/g)].map((m) => ({ objet: m[1], present: m[1].includes("mise_en_ligne") || la.includes(m[1]) }))));\n`);
  const lu = lancer([c, "--cible", "production", "--lire"]);
  assert.equal(lu.code, 0, lu.texte);
  assert.match(lu.texte, /base RESTAURÉE/);
  assert.doesNotMatch(lu.texte, /DÉJÀ DANS LA BASE/);
  fs.writeFileSync(presents, "colonne:public.a.b fonction:public.c");
  assert.match(lancer([c, "--cible", "production", "--lire"]).texte, /migration-21-b\.sql {2}DÉJÀ DANS LA BASE[\s\S]*migration-22-c\.sql {2}DÉJÀ DANS LA BASE/);
  fs.writeFileSync(presents, "");
  refus([c, "--cible", "production", "--monter"], /jamais la production/);
  refus([c, "--cible", "production", "--jouer"], /demande un terminal/);
  refus([c, "--cible", "production", "--jouer"], /ne se lance pas depuis une CI/, { CI: "1" });
  assert.ok(fs.readFileSync(appels, "utf8").trim().split("\n").every((l) => l.includes("--read-only")));
  fs.rmSync(appels);
  refus([c, "--cible", "production", "--jouer", "--sans-preproduction", " "], /--sans-preproduction demande une valeur/);
  refus([c], /--cible/);
  refus(["master", "--cible", "production"], /commit exact/);
  refus([c, "--cible", "production", "--oui"], /argument inconnu/);
  refus([c, "--cible", "preproduction"], /désigne la production/, { GESTION_PREPRODUCTION: "projetfictif" });
  // Rien ne vient du dossier : un SQL non suivi ou un gel trafiqué n'entrent pas dans le plan (R444-04).
  ecrire("docs/gestion/migration-23-clandestine.sql", "x");
  ecrire("tests/migrations-appliquees.json", '{"numeros":[20,21],"empreintes":{}}');
  const trafique = lancer([c, "--cible", "production"]);
  assert.match(trafique.texte, /attente : 3\n {2}migration-21-b\.sql/);
  assert.doesNotMatch(trafique.texte, /clandestine/);
  git("checkout", "--quiet", "--", "tests/migrations-appliquees.json");
  // Le script d'un autre dossier est refusé (R444-13).
  const ailleurs = spawnSync(process.execPath, [path.join(RACINE, "scripts/mettre-en-ligne.mjs"), c, "--cible", "production"], { cwd: depot, env, encoding: "utf8" });
  assert.match(ailleurs.stderr, /vient d'un autre dossier/);
  ecrire("supabase/functions/essai/index.ts", "export const x = 1;\n");
  refus([c, "--cible", "production"], /fichiers suivis sont modifiés/);
  git("commit", "--quiet", "-am", "suite");
  refus([c, "--cible", "production"], /n'est pas sur/);
  git("fetch", "--quiet", "origin");
  git("checkout", "--quiet", "--detach", c);
  refus([c, "--cible", "production"], /ne contient pas origin\/master/);
  assert.ok(!fs.existsSync(appels), "la CLI Supabase n'a jamais été appelée");
  assert.deepEqual(fs.existsSync(path.join(d, "journaux")) ? fs.readdirSync(path.join(d, "journaux")) : [], [], "ni journal ni verrou laissé derrière");
});

test("aucune CI n'appelle la mise en ligne, et la commande n'a pas d'option qui répond à la place de la personne", () => {
  const w = path.join(RACINE, ".github/workflows");
  for (const f of fs.readdirSync(w)) assert.doesNotMatch(fs.readFileSync(path.join(w, f), "utf8").replace(/^\s*#.*$/gm, ""), /mettre-en-ligne/, f);
  const source = fs.readFileSync(path.join(RACINE, "scripts/mettre-en-ligne.mjs"), "utf8");
  assert.doesNotMatch(source, /"--oui"|"--force-production"/);
  assert.doesNotMatch(source, /spawnSync\("(?:supabase|gh|swift)"/, "R444-38 : rien par le PATH");
  assert.match(source, /SUPABASE_BIN: programme\("supabase"\)/, "le script de sauvegarde reçoit la même CLI, quoi que dise l'environnement");
  assert.doesNotMatch(source, /process\.env\.\w+_BIN/, "R444-35 : aucune variable ne change le programme appelé");
  assert.doesNotMatch(source, /SERVICE_ROLE|ACCESS_TOKEN|secrets set/);
});

test("l'accord par empreinte digitale est prêt et éteint", () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(RACINE, "docs/gestion/mise-en-ligne-reglages.json"), "utf8")).accord_du_proprietaire, "eteint");
});
