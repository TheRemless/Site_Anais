// R373-04 : sous un navigateur anglais sans langue gardée, le dictionnaire est là dès que le module de langue est chargé. Sans cela, un
// jeton refusé laissait l'écran de connexion en français avec le bouton « English » déjà pressé. Fichier à part : il simule un navigateur
// avant le premier chargement du module.
const { test } = require("node:test");
const assert = require("node:assert");

test("navigateur anglais, aucune langue gardée : les textes sont en anglais dès le chargement, sans attendre l'application", async () => {
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 (essai)", languages: ["en-GB"], language: "en-GB" }, configurable: true });
  globalThis.document = { documentElement: {} };
  const i18n = await import("../src/gestion/js/i18n.mjs");
  assert.strictEqual(i18n.langueActive(), "en");
  assert.strictEqual(globalThis.document.documentElement.lang, "en");
  assert.strictEqual(i18n.tr("Se connecter"), "Sign in");
});
