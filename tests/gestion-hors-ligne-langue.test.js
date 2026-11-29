// R373-07 : la page hors ligne suit la règle de l'outil (langue gardée, sinon la première langue du navigateur que l'outil propose, sinon
// l'anglais). La page est exécutée avec une page simulée : seuls son titre et son attribut lang sont lus.
const { test } = require("node:test");
const assert = require("node:assert");

const CAS = [
  // [choix gardé, langues du navigateur, attendu]
  ["fr", ["en-GB"], "fr"],
  ["en", ["fr-CH"], "en"],
  [null, ["fr-CH"], "fr"],
  [null, ["en-GB"], "en"],
  [null, ["de-CH", "fr-CH"], "fr"],
  [null, ["th-TH", "en-US"], "en"],
  [null, ["th-TH"], "en"],
  [null, [], "en"],
  ["xx", ["fr-FR"], "fr"],
  [null, ["en-US", "fr-FR"], "en"],
];

test("page hors ligne : même langue que l'outil dans tous les cas", async () => {
  const { langueDuNavigateur, estLangue } = await import("../src/gestion/js/i18n.mjs");
  const noeud = () => ({ setAttribute() {}, addEventListener() {}, append() {}, replaceChildren() {} });
  const ecarts = [];
  for (const [i, [choix, langues, attendu]] of CAS.entries()) {
    assert.strictEqual((estLangue(choix) && choix) || langueDuNavigateur(langues), attendu, `règle de l'outil, cas ${i}`);
    Object.defineProperty(globalThis, "navigator", { value: { languages: langues, language: langues[0] }, configurable: true });
    globalThis.localStorage = { getItem: (c) => (c === "gestion-langue" ? choix : null), removeItem() {}, setItem() {} };
    globalThis.document = { documentElement: {}, title: "", getElementById: noeud, createElement: noeud, createTextNode: noeud };
    await import(`../src/gestion/hors-ligne.mjs?cas=${i}`);
    const lu = document.documentElement.lang;
    if (lu !== attendu || (document.title === "Gestion, offline") !== (attendu === "en")) ecarts.push(`${choix} / ${langues.join(",")} : ${lu} au lieu de ${attendu}`);
  }
  assert.deepStrictEqual(ecarts, []);
});
