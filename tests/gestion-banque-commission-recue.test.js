// Banque : une commission validée se note reçue (migration 221), règle reprise par la démo. Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const VUE = fs.readFileSync(require.resolve("../src/gestion/js/views/banque.mjs"), "utf8");
async function demo(nets, montants) {
  const { methodesBanque, TABLES_BANQUE } = await import("../src/gestion/js/banque-local.mjs");
  const data = Object.fromEntries(TABLES_BANQUE.map((t) => [t, []]));
  Object.assign(data, { entites: [{ id: "e", organisation_id: "o" }], reglages: { e: { devise: "THB" } }, paiements: [], documents: [], paie_fiches: [], paie_employes: [], reservations: [], reservations_nets: nets.map((n) => ({ entite_id: "e", ...n })) });
  data.banque_comptes.push({ id: "k", entite_id: "e", devise: "THB" });
  data.banque_imports.push({ id: "i", statut: "garde" });
  montants.forEach((montant, i) => data.banque_mouvements.push({ id: `m${i}`, import_id: "i", compte_id: "k", entite_id: "e", organisation_id: "o", date: `2026-11-1${i}`, montant, statut: "a_expliquer", contrepartie: {} }));
  let k = 0;
  const s = methodesBanque({ data: () => data, sauve() {}, uid: () => `u${k++}`, droit: () => true, optionPrise: () => true, utilisateur: () => ({ user_id: "u" }) });
  const n = data.reservations_nets[0];
  return { n, etat: () => [n.commission_recue ?? null, n.commission_recue_le ?? null, n.commission_partielle_le ?? null], classer: (i, montant) => s.banqueRpc("banque_classer", { p_mouvement: `m${i}`, p_parts: [{ cible: "commission", cible_id: n.id, montant }] }), rouvrir: (i) => s.banqueRpc("banque_rouvrir", { p_mouvement: `m${i}` }) };
}
test("partiel, puis soldé, puis rouvert : le reçu suit la banque et revient à l'état d'avant", async () => {
  const d = await demo([{ id: "c", commission_prevue: 400 }], [200, 200]);
  await d.classer(0, 200);
  assert.deepEqual(d.etat(), [200, null, "2026-11-10"]);
  await d.classer(1, 200);
  assert.deepEqual(d.etat(), [400, "2026-11-11", "2026-11-11"]);
  await d.rouvrir(1);
  assert.deepEqual(d.etat(), [200, null, "2026-11-10"]);
  await d.rouvrir(0);
  assert.deepEqual(d.etat(), [null, null, null]);
});
test("une saisie humaine n'est jamais écrasée, ni avant ni après la banque", async () => {
  const a = await demo([{ id: "c", commission_prevue: 225, commission_recue: 100, commission_partielle_le: "2026-11-05" }], [125]);
  await a.classer(0, 125);
  assert.deepEqual(a.etat(), [100, null, "2026-11-05"]);
  const b = await demo([{ id: "c", commission_prevue: 300 }], [100, 100]);
  await b.classer(0, 100);
  Object.assign(b.n, { commission_recue: 250 });
  await b.classer(1, 100);
  await b.rouvrir(0);
  assert.equal(b.n.commission_recue, 250);
});
test("l'écran relit les commissions après un geste, et ne crie pas au conflit quand la base a noté elle-même le reçu", () => {
  assert.match(VUE, /fait = true;\s+await relireCommissions\(\);/);
  assert.match(VUE, /if \(!reel \|\| !\(nombre\(reel\.commission_recue\) >= x\.recu\.commission_recue\)\) recuManque = true;/);
});
