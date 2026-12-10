// tests/gestion-stats-devises.test.js : les nets et les commissions sont dans la devise de l'entreprise, la vente dans celle du dossier
// (migration 285). Les statistiques en euros soustrayaient des bahts : aucune marge ne mélange deux devises.
const test = require("node:test");
const assert = require("node:assert/strict");
const charge = () => import("../src/gestion/js/stats-calc.mjs");

const R = (o) => ({ id: o.id, dossier_id: o.id, statut: "confirme", dossier_annule: false, date_service: "2026-11-10", paye_sur_place: false, montant_vente: 100, net_prevu: null, net_paye: null, paye_le: null, commission_prevue: null, commission_recue: null, commission_recue_le: null, devise: "THB", ...o });
const faits = {
  nets: true,
  devise_defaut: "THB",
  dossiers: [],
  paiements: [],
  reservations: [
    R({ id: "thb", montant_vente: 2400, net_prevu: 1600, net_paye: 1600, paye_le: "2026-11-12" }),
    R({ id: "eur", devise: "EUR", montant_vente: 165, net_prevu: 1600, net_paye: 1600, paye_le: "2026-11-25" }),
    R({ id: "place", devise: "EUR", paye_sur_place: true, montant_vente: 90, commission_prevue: 500, commission_recue: 500, commission_recue_le: "2026-11-26" }),
  ],
};
const ctx = (devise) => ({ du: "2026-11-01", au: "2026-11-30", jour: "2026-12-07", devise });
const somme = (l) => l.reduce((s, x) => s + x.montant, 0);

test("nets payés et commissions comptent dans la devise de l'entreprise, jamais dans celle du dossier", async () => {
  const { lignes } = await charge();
  assert.equal(somme(lignes("net_paye", faits, ctx("THB"))), 3200);
  assert.equal(somme(lignes("net_paye", faits, ctx("EUR"))), 0);
  assert.equal(somme(lignes("commission_recue", faits, ctx("THB"))), 500);
  assert.equal(somme(lignes("commission_recue", faits, ctx("EUR"))), 0);
});

test("la marge d'un service en devise étrangère est inconnue, pas « euros moins bahts »", async () => {
  const { lignes } = await charge();
  assert.deepEqual(lignes("marge", faits, ctx("EUR")), []);
  assert.equal(somme(lignes("marge", faits, ctx("THB"))), 800 + 500);
  assert.deepEqual(lignes("marge_inconnue", faits, ctx("EUR")).map((l) => [l.id, l.montant]), [["eur", 165]]);
  assert.deepEqual(lignes("marge_inconnue", faits, ctx("THB")), []);
});

test("sans devise de l'entreprise connue, rien ne change", async () => {
  const { lignes } = await charge();
  assert.equal(somme(lignes("net_paye", { ...faits, devise_defaut: "" }, ctx("EUR"))), 1600);
});
