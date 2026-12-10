// tests/gestion-devises-relecture.test.js : les cas trouvés par la relecture indépendante du lot « chiffres justes » (07.12.2026).
const test = require("node:test");
const assert = require("node:assert/strict");

test("prix converti : il ne vaut que pour la devise, le prix et la remise de sa saisie", async () => {
  const { venteConvertieValable } = await import("../src/gestion/js/devise-paiements-calc.mjs");
  const n = { vente_convertie: 6600, vente_convertie_origine: 165, vente_convertie_remise: 0, vente_convertie_devise: "EUR" };
  assert.equal(venteConvertieValable(n, { vente: 165, devise: "EUR", remise: 0 }), 6600);
  assert.equal(venteConvertieValable(n, { vente: 80, devise: "EUR", remise: 0 }), null);
  assert.equal(venteConvertieValable(n, { vente: 165, devise: "USD", remise: 0 }), null);
  assert.equal(venteConvertieValable(n, { vente: 165, devise: "EUR", remise: 10 }), null);
  assert.equal(venteConvertieValable({ vente_convertie: 6600 }, { vente: 165, devise: "EUR" }), null, "sans la trace de saisie, rien ne vaut");
});

test("commission : rien ne se calcule d'après un prix en devise étrangère, les montants fixes restent", async () => {
  const { recalculerCommissions } = await import("../src/gestion/js/operations-calc.mjs");
  const r = { id: "a", dossier_id: "d", partenaire_id: "p", paye_sur_place: true, statut: "confirme", montant_vente: 100, personnes: { adultes: 2 } };
  const avec = (regle) => recalculerCommissions([r], { regleDe: () => regle, netDe: () => null, etrangere: () => true });
  assert.equal(avec({ type: "pourcent_vente", valeur: 10 }).changements.length, 0);
  assert.equal(avec({ type: "pourcent_vente", valeur: 10 }).impossibles, 1);
  assert.equal(avec({ type: "fixe_personne", valeur: 150 }).changements[0].apres, 300);
});

test("commissions à venir : comptées service par service, et dites « à venir », jamais « toutes reçues »", async () => {
  const { etapeCommissions } = await import("../src/gestion/js/comptabilite-calc.mjs");
  const { texteEtape } = await import("../src/gestion/js/comptabilite-textes.mjs");
  const r = (id, date) => ({ id, dossier_id: "d", partenaire_id: "p", paye_sur_place: true, statut: "confirme", date_service: date, montant_vente: 1000 });
  const nets = { a: { commission_prevue: 300 }, b: { commission_prevue: 500 } };
  const base = { netDe: (x) => nets[x.id], mois: "2026-12", devise: "THB", ajd: "2026-12-07" };
  const melange = etapeCommissions({ ...base, reservations: [r("a", "2026-12-01"), r("b", "2026-12-20")] });
  assert.deepEqual([melange.n, melange.montants[0].montant, melange.aVenir, melange.etat], [1, 300, 0, "a_faire"]);
  const futur = etapeCommissions({ ...base, reservations: [r("b", "2026-12-20")] });
  assert.deepEqual([futur.n, futur.aVenir, futur.etat], [0, 1, "attente"]);
  assert.equal(texteEtape(futur), "1 commission à venir");
});
