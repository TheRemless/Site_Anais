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

test("le bouton coche seulement : il remplit la sélection, la validation reste le bouton « Valider {n} » de la barre de sélection", () => {
  const i = VUE.indexOf("Cocher les propositions de l'IA ({n})");
  assert.ok(i > 0, "bouton présent");
  const bloc = VUE.slice(VUE.lastIndexOf("h(\"button\"", i), i);
  assert.ok(!/banque_valider/.test(bloc), "le bouton n'appelle pas banque_valider");
  assert.match(bloc, /ecran\.choisis\.add/);
});

test("revue de la 416, refonte du 02.12.2026 : les gestes de lot se recalculent à chaque frappe sur la liste affichée ; la barre ne paraît qu'avec une sélection", () => {
  const debut = VUE.indexOf("const rendreListe = () => {");
  const corps = VUE.slice(debut, VUE.indexOf("};", debut));
  assert.match(corps, /zoneGestes\.replaceChildren\(\.\.\.gestesLot\(l\)\)/);
  assert.match(VUE, /function gestesLot\(liste\) \{\n\s+if \(!ecrit \|\| ecran\.choisis\.size\) return \[\];\n\s+const surs = lotsSurs\(new Map\(\[\.\.\.sansAutreDevise\(parMvt\)\]\.filter\(\(\[id\]\) => liste\.some/);
  assert.match(VUE, /function barreLot\(\) \{\n\s+if \(!ecrit \|\| !ecran\.choisis\.size\) return null;/);
});

test("la barre de sélection affiche toujours le nombre (« Valider 3 »), un seul verbe par geste", () => {
  for (const cle of ["Valider {n}", "Refuser {n}"]) assert.ok(VUE.includes(`tr("${cle}", { n })`), cle);
  assert.doesNotMatch(VUE, /proposition choisie|propositions choisies/);
});
