// Export complet d'une agence dans le navigateur (src/gestion/js/export-organisation-calc.mjs) : archive zip, CSV, liste de ce qui n'est jamais remis.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const js = (f) => import(path.join(__dirname, "..", "src/gestion/js", f));

test("CSV : séparateurs, guillemets, retours à la ligne, objets, et aucune formule", async () => {
  const { versCsv } = await js("export-organisation-calc.mjs");
  const csv = versCsv([{ a: 'x;"y"', b: "l1\nl2", c: { n: 1 } }, { a: "=HYPERLINK(1)", b: null, d: "+447700900123", e: -5 }]);
  assert.equal(csv, '﻿a;b;c;d;e\r\n"x;""y""";"l1\nl2";"{""n"":1}";;\r\n\'=HYPERLINK(1);;;\'+447700900123;-5\r\n');
  assert.equal(versCsv([]), "");
});

test("archive : lue par un vrai décompresseur et par celui de l'import, noms sûrs et uniques", async (t) => {
  const { morceauxZip, crc32, cheminSur } = await js("export-organisation-calc.mjs");
  const { entreesZip } = await js("import-calc.mjs");
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(cheminSur("../../etc/pass:wd"), "_/_/etc/pass_wd");
  const z = Buffer.concat(morceauxZip([{ chemin: "tables/clients.csv", octets: "é;ü\r\n" }, { chemin: "fichiers/a.jpg", octets: new Uint8Array([0, 255, 1]) }, { chemin: "fichiers/A.jpg", octets: new Uint8Array([2]) }, { chemin: "../x", octets: "1" }], new Date(2026, 11, 2, 10, 30)).map((x) => Buffer.from(x)));
  assert.deepEqual(Object.keys(entreesZip(new Uint8Array(z))), ["tables/clients.csv", "fichiers/a.jpg", "fichiers/A-2.jpg", "_/x"]);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "export-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, "x.zip"), z);
  const r = spawnSync("unzip", ["-t", path.join(d, "x.zip")], { encoding: "utf8" });
  if (!r.error) assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("l'export en ligne de commande et l'écran excluent la même liste, la base aussi", async () => {
  const { TABLES_JAMAIS_REMISES } = await js("export-organisation-calc.mjs");
  const lib = await import(path.join(__dirname, "..", "docs/gestion/sauvegarde/organisation-lib.mjs"));
  assert.equal(lib.TABLES_JAMAIS_REMISES, TABLES_JAMAIS_REMISES);
  const sql = fs.readFileSync(path.join(__dirname, "..", "docs/gestion/migration-249-conservation-depart.sql"), "utf8");
  const enBase = [...sql.slice(sql.indexOf("function export_exclues()")).match(/array\[([^\]]+)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => `public.${m[1]}`).sort();
  // Les deux tables de l'abonnement s'ajoutent en base par la migration 251, qui les crée.
  const par251 = ["public.abonnements_encaissements", "public.abonnements_historique"];
  assert.deepEqual([...enBase, ...par251].sort(), TABLES_JAMAIS_REMISES.filter((x) => x.startsWith("public.")).sort());
});

test("l'export lit les tables par pages, livre les données d'abord et nomme les fichiers manquants", async () => {
  const { entreesTables, nomArchive } = await js("export-organisation-calc.mjs");
  assert.deepEqual(entreesTables({ vides: [], clients: [{ id: 1 }] }).map((e) => e.chemin), ["tables/clients.csv", "json/clients.json"]);
  assert.equal(nomArchive("Agence É & Fils", new Date("2026-12-02T10:00:00Z"), 2), "gestion-agence-e-fils-2026-12-02-fichiers-2.zip");
  const vue = fs.readFileSync(path.join(__dirname, "..", "src/gestion/js/views/donnees-conservation.mjs"), "utf8");
  assert.ok(vue.indexOf("morceauxZip(premier, date)") < vue.indexOf("store.exportFichier("), "les données partent avant les fichiers");
  assert.match(vue, /FICHIERS-MANQUANTS\.txt/);
});
