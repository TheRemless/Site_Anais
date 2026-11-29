// R373-05 : « Revenir à cette version » et l'import de réglages remplacent reglages.valeur en entier. Le nom que le partenaire lit
// (responsable.nom_partenaire, migration 166) n'a pas de champ dans Réglages : une version plus ancienne ne doit pas l'effacer.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

const actuels = { devise: "THB", responsable: { prenom: "Test", nom_partenaire: "Nom test" } };

test("une version ou un fichier sans le nom garde celui d'aujourd'hui, le reste est repris tel quel", async () => {
  const { garderNomPartenaire, groupesModifies } = await import("../src/gestion/js/reglages-calc.mjs");
  const ancienne = { devise: "EUR", responsable: { prenom: "Avant" } };
  assert.deepStrictEqual(garderNomPartenaire(ancienne, actuels), { devise: "EUR", responsable: { prenom: "Avant", nom_partenaire: "Nom test" } });
  assert.deepStrictEqual(ancienne, { devise: "EUR", responsable: { prenom: "Avant" } }, "la version gardée n'est pas modifiée");
  assert.strictEqual(garderNomPartenaire({ devise: "THB" }, actuels).responsable.nom_partenaire, "Nom test");
  // Une version qui ne diffère que par ce nom absent ne diffère de rien.
  assert.deepStrictEqual(groupesModifies(garderNomPartenaire({ devise: "THB", responsable: { prenom: "Test" } }, actuels), actuels), []);
});

test("une version qui porte le nom, même vide, le reprend ; sans nom aujourd'hui, rien n'est ajouté", async () => {
  const { garderNomPartenaire } = await import("../src/gestion/js/reglages-calc.mjs");
  assert.strictEqual(garderNomPartenaire({ responsable: { nom_partenaire: "" } }, actuels).responsable.nom_partenaire, "");
  assert.strictEqual(garderNomPartenaire({ responsable: { nom_partenaire: "Autre" } }, actuels).responsable.nom_partenaire, "Autre");
  const sans = { devise: "THB" };
  assert.strictEqual(garderNomPartenaire(sans, { devise: "THB" }), sans);
});

test("les deux gestes qui remplacent les réglages passent par là", () => {
  const vue = fs.readFileSync("src/gestion/js/views/reglages.mjs", "utf8");
  assert.match(vue, /enregistrerReglages\(garderNomPartenaire\(data\.reglages, reglages\(\)\)\)/);
  assert.match(vue, /enregistrerReglages\(garderNomPartenaire\(structuredClone\(v\.valeur\), actuelle\), versionLue\)/);
});
