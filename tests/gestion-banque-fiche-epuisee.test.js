// Défaut vu en production le 02.12.2026 : deux entrées du même compte, le même jour, du même montant, proposées toutes deux sur une seule
// commission. La première validée, la seconde restait dans le lot sûr et « Valider la proposition sûre » échouait sur le refus de la base
// « Cette fiche est déjà rapprochée pour tout son montant », affiché en français sur une interface en anglais. Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const CALC = () => import("../src/gestion/js/banque-calc.mjs");
const VUE = fs.readFileSync(require.resolve("../src/gestion/js/views/banque.mjs"), "utf8");
const EN = fs.readFileSync(require.resolve("../src/gestion/js/i18n-en-banque.mjs"), "utf8");

const part = (mouvement_id, lot, statut, cible, cible_id, montant, confiance = 90, origine = "contrepartie") => ({ mouvement_id, lot, statut, cible, cible_id, montant, confiance, origine });
const totaux = { "commission:c1": 200, "commission:c2": 1000, "paiement:p1": 500 };
const totalDe = (cible, id) => totaux[`${cible}:${id}`] ?? null;

test("une proposition sur une fiche déjà rapprochée pour tout son montant ne fait plus partie du lot sûr", async () => {
  const { propositionsParMouvement, lotsSurs, restesFiches } = await CALC();
  const rp = [part("m1", "v1", "valide", "commission", "c1", 200), part("m2", "x", "propose", "commission", "c1", 200), part("m3", "y", "propose", "commission", "c2", 1000)];
  const par = propositionsParMouvement(rp);
  const restes = restesFiches(rp, totalDe);
  assert.deepEqual(lotsSurs(par, 80, restes), ["y"]);
  // Sans les restes (appel d'avant), rien ne change.
  assert.deepEqual(lotsSurs(par, 80), ["x", "y"]);
});

test("deux propositions sûres sur la même fiche : seule la première entre dans le lot (la base refuserait tout le lot)", async () => {
  const { propositionsParMouvement, lotsSurs, restesFiches } = await CALC();
  const rp = [part("m1", "a", "propose", "commission", "c1", 200), part("m2", "b", "propose", "commission", "c1", 200)];
  assert.deepEqual(lotsSurs(propositionsParMouvement(rp), 80, restesFiches(rp, totalDe)), ["a"]);
});

test("fiche épuisée : repérée, partielle ou inconnue laissée à la base", async () => {
  const { propositionsParMouvement, restesFiches, lotEpuise, lotsIaAffiches } = await CALC();
  const rp = [
    part("m1", "v1", "valide", "paiement", "p1", 300),
    part("m2", "ok", "propose", "paiement", "p1", 200),
    part("m3", "trop", "propose", "paiement", "p1", 250, 70, "ia"),
    part("m4", "inconnue", "propose", "commission", "zz", 999),
    part("m5", "sans", "propose", "depense", null, 50),
  ];
  const restes = restesFiches(rp, totalDe);
  const par = propositionsParMouvement(rp);
  const lot = (id) => [...par.values()].flat().find((l) => l.lot === id);
  assert.equal(lotEpuise(lot("ok"), restes), false);
  assert.equal(lotEpuise(lot("trop"), restes), true);
  assert.equal(lotEpuise(lot("inconnue"), restes), false);
  assert.equal(lotEpuise(lot("sans"), restes), false);
  // Le bouton « Cocher les propositions de l'IA » ne coche pas une proposition qui échouerait.
  assert.deepEqual(lotsIaAffiches(par, [{ id: "m3" }], restes), []);
});

test("l'écran passe les restes au lot sûr, signale la proposition et traduit le refus de la base", () => {
  assert.match(VUE, /const surs = lotsSurs\([^;]*restes\)/);
  assert.match(VUE, /lotEpuise\(p, restes\)/);
  assert.match(VUE, /toast\(tr\(refusLisible\(err\.message/);
  assert.match(EN, /"Cette fiche est déjà rapprochée pour tout son montant"/);
  assert.match(EN, /"Fiche déjà rapprochée pour tout son montant : refusez cette proposition, puis expliquez le mouvement autrement\."/);
});
