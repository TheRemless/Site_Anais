// tests/gestion-demarrage-leger.test.js (08.12.2026) : le code du démarrage et celui de l'accueil étaient presque au plafond du budget. Ces modules
// y entraient pour une seule fonction ; ils restent à la demande (le budget lui-même est dans gestion-budget-vitesse.test.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const RACINE = path.join(__dirname, "..");
const J = "src/gestion/js/";

// Les sources atteintes par des `import` en tête depuis ces fichiers (un import() ne compte pas).
async function atteints(departs) {
  const esbuild = require("esbuild");
  const r = await esbuild.build({ entryPoints: [J + "app.mjs"], bundle: true, splitting: true, format: "esm", write: false, outdir: "_x", metafile: true, logLevel: "silent", absWorkingDir: RACINE });
  const entrees = r.metafile.inputs;
  const vus = new Set(departs.map((f) => J + f));
  const file = [...vus];
  for (let k = 0; k < file.length; k++) {
    assert.ok(entrees[file[k]], `${file[k]} introuvable`);
    for (const i of entrees[file[k]].imports) if (i.kind === "import-statement" && !vus.has(i.path)) (vus.add(i.path), file.push(i.path));
  }
  return new Set([...vus].map((f) => f.replace(J, "")));
}

test("démarrage : ni l'écran Tâches ni ses calculs de formulaire avant la première lecture de la base", async () => {
  const demarrage = await atteints(["app.mjs", "store-supabase.mjs"]);
  for (const f of ["views/taches.mjs", "taches-mouvement.mjs", "formulaires-calc.mjs", "creation-voucher-calc.mjs"]) assert.ok(!demarrage.has(f), `${f} est revenu dans le code du démarrage`);
});

test("accueil : ni la fenêtre des messages ni la création de vouchers dans son premier affichage", async () => {
  const accueil = await atteints(["views/dashboard.mjs", "views/aujourdhui-cote.mjs"]);
  for (const f of ["views/messages.mjs", "creation-voucher-calc.mjs"]) assert.ok(!accueil.has(f), `${f} est revenu dans l'accueil`);
});

test("pastille des tâches : une suppression qui attend ne compte plus et l'écran Tâches la reprend", async () => {
  const stockage = new Map();
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  try {
    const { etat, tacheActive, tachesASupprimer, cleTachesASupprimer } = await import("../src/gestion/js/etat.mjs");
    etat.session = { id: "moi" };
    assert.equal(cleTachesASupprimer(), "gestion-taches-a-supprimer:moi", "la même clé qu'avant : une suppression en attente au moment de la mise à jour est reprise");
    assert.deepEqual(tachesASupprimer(), []);
    stockage.set(cleTachesASupprimer(), JSON.stringify(["t1"]));
    assert.deepEqual(tachesASupprimer(), ["t1"]);
    stockage.set(cleTachesASupprimer(), "pas du JSON");
    assert.deepEqual(tachesASupprimer(), []);
    const annules = new Set(["d-annule"]);
    assert.equal(tacheActive({ fait: false, dossier_id: "d" }, annules), true);
    assert.equal(tacheActive({ fait: false, dossier_id: "d-annule" }, annules), false);
    assert.equal(tacheActive({ fait: true }, annules), false);
    etat.session = null;
  } finally {
    delete globalThis.localStorage;
  }
  const app = fs.readFileSync(path.join(RACINE, J, "app.mjs"), "utf8");
  assert.match(app, /if \(tachesLaisseesAuLancement\(\)\.some\(\(id\) => aSupprimer\.includes\(id\)\)\) import\("\.\/views\/taches\.mjs"\)\.then\(\(m\) => m\.mesTaches\(\)\)/);
  assert.match(app, /!aSupprimer\.includes\(t\.id\)/);
});

test("deux onglets : un écran Tâches chargé tard ne reprend pas la suppression en cours de l'autre onglet", async () => {
  const { suppressionsDifferees } = await import("../src/gestion/js/taches-calc.mjs");
  let stockees = [];
  const garder = { lire: () => stockees, ecrire: (ids) => (stockees = ids) };
  const lancement = stockees; // rien n'attendait à l'ouverture de ce second onglet
  const second = suppressionsDifferees({ garder, supprimer: async () => {}, auLancement: () => lancement });
  stockees = ["t1"]; // le premier onglet supprime ensuite
  assert.deepEqual(second.laissees(new Set(["t1"])), []);
  // Ce qui attendait bien au lancement est toujours reproposé.
  const rouvert = suppressionsDifferees({ garder, supprimer: async () => {}, auLancement: () => ["t1"] });
  assert.deepEqual(rouvert.laissees(new Set(["t1"])), ["t1"]);
});
