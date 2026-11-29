// R373-04 : sous un navigateur anglais sans langue gardée, le dictionnaire est là dès que la connexion à la base est créée, donc avant tout
// premier écran. Sans cela, un jeton refusé laissait l'écran de connexion en français avec le bouton « English » déjà pressé. Fichier à
// part : il simule un navigateur avant le premier chargement du module de langue.
// Pas d'attente au niveau du module (top-level await) dans i18n.mjs : une centaine de modules l'importent et certains Safari les exécutent
// alors dans le désordre.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

test("navigateur anglais, aucune langue gardée : les textes sont en anglais dès que la connexion à la base est créée", async () => {
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 (essai)", languages: ["en-GB"], language: "en-GB" }, configurable: true });
  globalThis.document = { documentElement: {} };
  globalThis.location = { search: "?demo" };
  const memoire = new Map();
  globalThis.localStorage = { getItem: (c) => memoire.get(c) ?? null, setItem: (c, v) => void memoire.set(c, String(v)), removeItem: (c) => void memoire.delete(c) };
  const i18n = await import("../src/gestion/js/i18n.mjs");
  assert.strictEqual(i18n.langueActive(), "en");
  const { creerStore } = await import("../src/gestion/js/store.mjs");
  await creerStore();
  assert.strictEqual(i18n.tr("Se connecter"), "Sign in");
});

test("la connexion à la base est créée avant toute lecture de session ; le module de langue ne s'attend pas lui-même", () => {
  const etat = fs.readFileSync("src/gestion/js/etat.mjs", "utf8");
  assert.ok(etat.indexOf("etat.store = await creerStore();") > 0 && etat.indexOf("etat.store = await creerStore();") < etat.indexOf("etat.session = await etat.store.session();"));
  assert.doesNotMatch(fs.readFileSync("src/gestion/js/i18n.mjs", "utf8"), /^\s*(if [^\n]*)?await /m);
});
