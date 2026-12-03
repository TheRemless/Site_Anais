// Trois constats de la relecture de la PR 373 qui touchaient des fichiers tenus par d'autres lots, fermés après la fusion de la branche
// d'assemblage (29.11.2026).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const lire = (f) => fs.readFileSync(f, "utf8");

test("R373-02 : les rappels et les notifications partent dans la langue du compte", () => {
  const index = lire("supabase/functions/rappels/index.ts");
  // Membres : le rappel d'une heure avant et le départ de demain.
  assert.match(index, /JSON\.stringify\(messageH1\(service, \{.*langue: langueDe\(destinataire\) \}\)\)/);
  // Lot L16 : une seule règle pour tout compte (langueDesTextes, calc.js), thaï compris.
  assert.match(index, /JSON\.stringify\(messageDepart\(d, \{.*langue: langueDesTextes\(ctx\.profils\.find\(\(p\) => p\.user_id === userId\)\?\.langue\) \}\)\)/);
  assert.doesNotMatch(index, /langue === "en" \? "en" : "fr"/, "plus aucune langue décidée en dehors de langueDesTextes");
  // Partenaire : changement de course, une heure avant, courses de demain.
  for (const nom of ["messageChangement", "messageH1Partenaire", "messageVeillePartenaire"]) assert.match(index, new RegExp(`${nom}\\(.*langue: languePartenaire\\(comptes\\.profils`), nom);
  // La langue est lue avec les profils des deux passages des membres et avec ceux des partenaires.
  assert.strictEqual((index.match(/select\("user_id, actif, super_admin, rappel_h1, organisation_id, langue"\)/g) || []).length, 2);
  assert.match(index, /select\("user_id, rappel_h1, langue"\)/);
});

test("R373-08 : aucune phrase des améliorations ne nomme une personne (ID-17)", async () => {
  const { notification } = await import("../src/gestion/js/ameliorations-calc.mjs");
  const restes = ["src/gestion/js/ameliorations-calc.mjs", "supabase/functions/ameliorations/calc.js", "src/gestion/js/views/agent.mjs"].flatMap((f) =>
    lire(f).split("\n").filter((l) => !/^\s*\/\//.test(l) && /["`][^"`]*Jérémy/.test(l)).map(() => f));
  assert.deepStrictEqual([...new Set(restes)], []);
  // La notification d'une demande non retenue, dans les deux langues.
  for (const [langue, qui] of [["fr", /demandez à l'éditeur du logiciel pourquoi/], ["en", /ask the software publisher why/]]) assert.match(notification("refusee", { id: "x", titre: "Essai" }, { langue }).corps, qui);
});

test("R373-09 : la clé de l'ancien libellé n'est plus dans i18n-en.mjs", () => {
  assert.doesNotMatch(lire("src/gestion/js/i18n-en.mjs"), /Textes thaïs de l'écran de Mook/);
  assert.doesNotMatch(lire("src/gestion/js/i18n-en-neutre.mjs"), /REMPLACES/);
});
