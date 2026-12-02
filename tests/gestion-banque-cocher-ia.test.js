// Bouton « Cocher les propositions de l'IA affichées » (décision de Jérémy du 01.12.2026) : il coche, il ne valide pas. Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const CALC = () => import("../src/gestion/js/banque-calc.mjs");
const VUE = fs.readFileSync(require.resolve("../src/gestion/js/views/banque.mjs"), "utf8");

test("lotsIaAffiches : la meilleure proposition de l'IA de chaque mouvement affiché, une par mouvement, jamais une ligne masquée", async () => {
  const { propositionsParMouvement, lotsIaAffiches } = await CALC();
  const r = (mouvement_id, lot, origine, confiance) => ({ mouvement_id, lot, origine, confiance, statut: "propose", montant: 1 });
  const par = propositionsParMouvement([r("m1", "a", "ia", 70), r("m1", "b", "ia", 40), r("m2", "c", "contrepartie", 90), r("m3", "d", "ia", 55), r("m4", "e", "ia", 60), r("m5", "f", "contrepartie", 90), r("m5", "g", "ia", 50)]);
  const affiches = [{ id: "m1" }, { id: "m2" }, { id: "m3" }, { id: "m4", masque: true }, { id: "m5" }];
  assert.deepEqual(lotsIaAffiches(par, affiches), ["a", "d"]);
  assert.deepEqual(lotsIaAffiches(par, [{ id: "m2" }]), []);
});

test("le bouton coche seulement : il remplit la sélection, la validation reste le bouton « Valider les N propositions choisies »", () => {
  const i = VUE.indexOf("Cocher les {n} propositions de l'IA affichées");
  assert.ok(i > 0, "bouton présent");
  const bloc = VUE.slice(VUE.lastIndexOf("h(\"button\"", i), i);
  assert.ok(!/banque_valider/.test(bloc), "le bouton n'appelle pas banque_valider");
  assert.match(bloc, /ecran\.choisis\.add/);
});

test("revue de la 416 : la barre de lot se recalcule à chaque frappe de la recherche (aucune ligne cachée cochée ni validée en lot)", () => {
  const debut = VUE.indexOf("const rendreListe = () => {");
  const corps = VUE.slice(debut, VUE.indexOf("};", debut));
  assert.match(corps, /const lot = barreLot\(l\);/);
  assert.match(VUE, /function barreLot\(liste\) \{\n\s+const surs = lotsSurs/);
});

test("au singulier, les boutons de la barre de lot n'ont pas de « 1 » devant le texte", () => {
  for (const cle of ["Valider la proposition choisie", "Valider la proposition sûre", "Cocher la proposition de l'IA affichée"]) assert.ok(VUE.includes(`nombreOuUn(`) && new RegExp(`nombreOuUn\\([^,]+, N_\\("${cle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\)`).test(VUE), cle);
});
