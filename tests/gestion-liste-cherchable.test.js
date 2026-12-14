// Choix avec recherche : quelles listes le reçoivent et ce qu'on trouve en tapant (src/gestion/js/liste-cherchable-calc.mjs).
const test = require("node:test");
const assert = require("node:assert/strict");

const charger = () => import("../src/gestion/js/liste-cherchable-calc.mjs");
const o = (valeur, texte, extra = {}) => ({ valeur, texte, ...extra });

test("la recherche se pose à partir de 9 vrais choix, le choix vide ne compte pas", async () => {
  const { aRechercher } = await charger();
  const huit = [o("", "Sans partenaire"), ...Array.from({ length: 8 }, (_, i) => o(`p${i}`, `P${i}`))];
  assert.equal(aRechercher(huit), false);
  assert.equal(aRechercher([...huit, o("p8", "P8")]), true);
});

test("chaque mot tapé doit se retrouver, sans les accents, y compris dans le groupe et les mots en plus", async () => {
  const { filtrerOptions } = await charger();
  const l = [o("1", "Île Plongée", { mots: "Krabi" }), o("2", "Lanta Kayaking", { groupe: "Bateaux" }), o("3", "Rattana Boats")];
  assert.deepEqual(filtrerOptions(l, "ile plongee").map((x) => x.valeur), ["1"]);
  assert.deepEqual(filtrerOptions(l, "krabi").map((x) => x.valeur), ["1"]);
  assert.deepEqual(filtrerOptions(l, "bateaux lanta").map((x) => x.valeur), ["2"]);
  assert.deepEqual(filtrerOptions(l, "rattana lanta"), []);
});

test("ce qui commence par la saisie passe devant, l'ordre de la liste reste ensuite", async () => {
  const { filtrerOptions } = await charger();
  const l = [o("1", "Koh Lanta Divers"), o("2", "Lanta Batik"), o("3", "At Lanta Vacation"), o("4", "Lanta Transport")];
  assert.deepEqual(filtrerOptions(l, "lanta").map((x) => x.valeur), ["2", "4", "1", "3"]);
});

test("les derniers choix viennent en tête d'une longue liste, sans saisie seulement, et l'affichage est plafonné", async () => {
  const { aAfficher, ajouterRecent, PLAFOND_AFFICHES } = await charger();
  const l = Array.from({ length: 300 }, (_, i) => o(`p${i}`, `Partenaire ${i}`));
  const r = aAfficher(l, "", ["p250", "disparu"]);
  assert.deepEqual(r.recents.map((x) => x.valeur), ["p250"]);
  assert.equal(r.options.length, PLAFOND_AFFICHES);
  assert.equal(r.caches, 200);
  assert.deepEqual(aAfficher(l, "partenaire 250", ["p3"]).recents, []);
  assert.deepEqual(aAfficher(l.slice(0, 10), "", ["p3"]).recents, []);
  assert.deepEqual(ajouterRecent(["a", "b"], "b"), ["b", "a"]);
  assert.deepEqual(ajouterRecent(["a"], ""), ["a"]);
});
