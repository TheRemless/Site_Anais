// tests/gestion-dernier-moyen.test.js : la fenêtre « Payer » reprend le dernier moyen utilisé avec ce partenaire. Avec « Non précisé » par
// défaut, aucun paiement n'avait de moyen et la banque ne retrouvait rien (audit argent du 07.12.2026).
const test = require("node:test");
const assert = require("node:assert/strict");
const charge = () => import("../src/gestion/js/paiements-partenaire-calc.mjs");

const services = [{ id: "a", partenaire_id: "p1" }, { id: "b", partenaire_id: "p1" }, { id: "c", partenaire_id: "p2" }];
const nets = {
  a: { net_paye: 100, paye_le: "2026-11-01", paye_moyen: "especes" },
  b: { net_paye: 200, paye_le: "2026-11-20", paye_moyen: "especes", paye_versements: [{ montant: 150, date: "2026-11-05", moyen: "especes" }, { montant: 50, date: "2026-11-20", moyen: "virement" }] },
  c: { net_paye: 300, paye_le: "2026-12-01", paye_moyen: "wise" },
};
const netDe = (r) => nets[r.id];

test("le moyen du versement le plus récent de ce partenaire, seulement s'il est encore proposé", async () => {
  const { dernierMoyen } = await charge();
  assert.equal(dernierMoyen(services, netDe, "p1", ["especes", "virement", "wise"]), "virement");
  assert.equal(dernierMoyen(services, netDe, "p2", ["especes", "wise"]), "wise");
  assert.equal(dernierMoyen(services, netDe, "p1", ["especes"]), "especes"); // « virement » archivé : le précédent
  assert.equal(dernierMoyen(services, netDe, "p3", ["especes"]), "");
  assert.equal(dernierMoyen(services, netDe, null, ["especes"]), ""); // sans partenaire : rien à deviner
});
