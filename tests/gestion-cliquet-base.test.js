// tests/gestion-cliquet-base.test.js : le cliquet contre la base (R379-01, R379-10), voir aides-cliquet-base.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");
const { hausses, FICHIERS } = require("./aides-cliquet-base.js");

const copie = (x) => structuredClone(x);
const reel = Object.fromEntries(Object.entries(FICHIERS).map(([k, f]) => [k, JSON.parse(fs.readFileSync(path.join(__dirname, "..", f), "utf8"))]));
const apres = (changer) => { const t = copie(reel); changer(t); return hausses(reel, t); };

test("les fichiers du dépôt ne montent pas par rapport à eux-mêmes, et une baisse passe", () => {
  assert.deepEqual(hausses(reel, copie(reel)), []);
  assert.deepEqual(apres((t) => { const f = Object.keys(t.plafonds.G1)[0]; delete t.plafonds.G1[f]; delete t.etancheite.fonctions.recalculer_dossier.a_corriger; }), []);
});

test("plafonds : une hausse, une entrée nouvelle ou une occurrence justifiée de plus sont refusées", () => {
  const r = apres((t) => {
    const f = Object.keys(t.plafonds.G1)[0];
    t.plafonds.G1[f][Object.keys(t.plafonds.G1[f])[0]] += 1;
    t.plafonds.G2["inexistant.mjs"] = { uuid: 999 };
    t.plafonds.marqueurs.G1["a.js"] = { Nani: 6 };
  });
  assert.equal(r.length, 3, r.join("\n"));
  assert.match(r.join("\n"), /marqueurs G1 a\.js « Nani » 0 → 6/);
  const neuf = copie(reel.plafonds); delete neuf.G7;
  assert.deepEqual(hausses({ plafonds: neuf }, { plafonds: reel.plafonds }), [], "le relevé d'un contrôle absent de la base passe");
});

test("étanchéité : aucune tolérance ne s'ajoute ni ne s'élargit", () => {
  const cas = [
    (t) => { t.etancheite.fonctions.neuve = { appel: "select neuve()", attendu: "vide", temoin: "agit", a_corriger: "L2", constat: "." }; },
    (t) => { t.etancheite.fonctions.recalculer_dossier.constat = "."; },
    (t) => { t.etancheite.fonctions.a_permission.attendu = "libre"; },
    (t) => { t.etancheite.fonctions.a_permission.temoin = "aucun"; },
    (t) => { Object.assign(t.etancheite.fonctions.a_permission, { attendu: "comme_inconnu", inconnu: "select a_permission(null, null)" }); },
    (t) => { t.etancheite.fonctions.a_permission.corrige_si = { fichier: "README.md", contient: ["."] }; },
    (t) => { t.etancheite.fonctions.a_permission.touche = ["clients"]; },
    (t) => { t.etancheite.fonctions.a_permission.codes = ["42883"]; },
    (t) => { delete t.etancheite.fonctions.assistant_budget_etat.interdit; },
    (t) => { t.etancheite.hors_base.push({ ref: "IS-99" }); },
    (t) => { t.etancheite.hors_base.shift(); },
    (t) => { t.etancheite.hors_base[1].corrige_si = { fichier: "README.md", contient: ["."] }; },
    (t) => { t.etancheite.tables_sans_cle.neuve = { plateforme: true }; },
    (t) => { t.etancheite.semis.clients = { _globale: true }; },
  ];
  for (const c of cas) assert.ok(apres(c).length >= 1, c.toString());
});

test("secrets et dispenses : ni secret neuf, ni reclassement, ni lecteur de plus, ni échéance repoussée, ni contrôle dispensé", () => {
  const cas = [
    (t) => { t.secrets.secrets.NEUF = { classe: "plateforme" }; },
    (t) => { t.secrets.secrets.WHATSAPP_ORGANISATION.classe = "plateforme"; },
    (t) => { t.secrets.secrets.WHATSAPP_ORGANISATION.lectures += 1; },
    (t) => { t.secrets.lectures_indirectes["supabase/functions/whatsapp/index.ts"].noms.push("NEUF"); },
    (t) => { t.dispenses.reseau["verif-securite"] = "x"; },
    (t) => { t.dispenses.sans_donnees["verif-securite"] = "x"; },
  ];
  for (const c of cas) assert.equal(apres(c).length, 1, c.toString());
  const dates = copie(reel.secrets); dates.lots.L9.echeance = "2027-01-31";
  for (const e of [null, "2027-06-30"]) { const t = copie(dates); t.lots.L9.echeance = e; assert.equal(hausses({ secrets: dates }, { secrets: t }).length, 1); }
});

test("migrations gelées : ni numéro retiré ni empreinte changée, les ajouts passent", () => {
  const nom = Object.keys(reel.migrations.empreintes)[0];
  assert.equal(apres((t) => { t.migrations.empreintes[nom] = "0"; }).length, 1);
  assert.equal(apres((t) => { delete t.migrations.empreintes[nom]; }).length, 1);
  assert.equal(apres((t) => { t.migrations.numeros.pop(); }).length, 1);
  assert.deepEqual(apres((t) => { t.migrations.numeros.push(999); t.migrations.empreintes["migration-999-x.sql"] = "0"; }), []);
});

test("en ligne de commande : la PR qui monte son plafond échoue, sauf l'étiquette", () => {
  const depot = fs.mkdtempSync(path.join(os.tmpdir(), "cliquet-"));
  const git = (...a) => execFileSync("git", ["-c", "user.name=essai", "-c", "user.email=essai@test", "-c", "commit.gpgsign=false", ...a], { cwd: depot, stdio: "ignore" });
  const poser = (n) => { fs.mkdirSync(path.join(depot, "tests"), { recursive: true }); fs.writeFileSync(path.join(depot, FICHIERS.plafonds), JSON.stringify({ marqueurs: {}, G1: { "a.js": { Nani: n } } })); };
  git("init", "-q"); poser(1); git("add", "."); git("commit", "-qm", "base"); git("tag", "base");
  const lancer = (env = {}) => spawnSync(process.execPath, [path.join(__dirname, "aides-cliquet-base.js"), "base"], { cwd: depot, encoding: "utf8", env: { ...process.env, HAUSSE_ACCEPTEE: "", ...env } });
  assert.equal(lancer().status, 0);
  poser(2);
  const r = lancer();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Nani » 1 → 2/);
  assert.equal(lancer({ HAUSSE_ACCEPTEE: "true" }).status, 0);
  fs.rmSync(path.join(depot, FICHIERS.plafonds));
  assert.equal(lancer().status, 1, "retirer le fichier de plafonds ne passe pas");
  fs.rmSync(depot, { recursive: true, force: true });
});
