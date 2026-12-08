// tests/gestion-trop-percu.test.js : un client qui a payé en trop reste visible dans « À encaisser » (audit argent du 07.12.2026 : CHF 500
// reçus pour CHF 400 dus, le client sortait de tous les écrans d'argent).
const test = require("node:test");
const assert = require("node:assert/strict");
const charge = () => import("../src/gestion/js/comptabilite-calc.mjs");
const r = (total, extra = {}, sur_place = 0) => ({ total, sur_place, dossier: { id: "d", ...extra } });

test("à rendre au client : annulation, trop-perçu, jamais un acompte posé avant tout prix", async () => {
  const { aRendreAuClient } = await charge();
  assert.equal(aRendreAuClient(r(400, { trop_percu: 100 })), 100);
  assert.equal(aRendreAuClient(r(400, { a_rembourser: 250 })), 250);
  assert.equal(aRendreAuClient(r(400)), 0);
  // Payé avant le devis : le total est vide, ce n'est pas un trop-perçu.
  assert.equal(aRendreAuClient(r(0, { trop_percu: 100 })), 0);
  // Tout se paie sur place et le client a avancé plus que le prix.
  assert.equal(aRendreAuClient(r(0, { trop_percu: 50 }, 300)), 50);
  // Dossier annulé sans total : ce que la base dit à rembourser reste.
  assert.equal(aRendreAuClient(r(0, { a_rembourser: 120 })), 120);
});
