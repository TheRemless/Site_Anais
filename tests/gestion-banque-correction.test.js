// Banque : corriger une commission depuis un mouvement (planCorrection). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const MOD = () => import("../src/gestion/js/banque-correction.mjs");
const r = { id: "r-1", montant_vente: 2000 };
const base = { motif: "erreur_saisie", date: "2026-11-19" };

test("service ouvert sans reçu noté : seule la commission prévue change", async () => {
  const { planCorrection } = await MOD();
  assert.deepEqual(planCorrection(r, { commission_prevue: 200 }, { ...base, juste: 225, dejaBanque: 200, partMouvement: 25 }), { erreur: null, juste: 225, prevue: { commission: 225, note: null }, recu: null });
});
test("cas réel : reçu noté 200, commission juste 225, virement de 25 : le reçu monte à 225 et le service est soldé", async () => {
  const { planCorrection } = await MOD();
  const p = planCorrection(r, { commission_prevue: 200, commission_recue: 200 }, { ...base, juste: 225, dejaBanque: 200, partMouvement: 25 });
  assert.deepEqual(p.recu, { commission_recue: 225, commission_recue_le: "2026-11-19" });
});
test("un acompte noté ne devient jamais « tout reçu »", async () => {
  const { planCorrection } = await MOD();
  const p = planCorrection(r, { commission_prevue: 200, commission_recue: 100 }, { ...base, juste: 225, dejaBanque: 100, partMouvement: 25 });
  assert.deepEqual(p.recu, { commission_recue: 125, commission_partielle_le: "2026-11-19" });
});
test("service soldé (cas fait à la main en production) : le reçu seul passe de 100 à 125, la commission prévue reste", async () => {
  const { planCorrection } = await MOD();
  assert.deepEqual(planCorrection(r, { commission_prevue: 100, commission_recue: 100, commission_recue_le: "2026-11-18" }, { ...base, juste: 125, partMouvement: 25 }), { erreur: null, juste: 125, prevue: null, recu: { commission_recue: 125 } });
});
test("commission jamais notée (aucune ligne privée) : elle est notée", async () => {
  const { planCorrection } = await MOD();
  assert.equal(planCorrection(r, null, { ...base, juste: 200, partMouvement: 200 }).prevue.commission, 200);
});
test("refus : jamais un « corrigée » quand rien n'est écrit", async () => {
  const { planCorrection } = await MOD();
  const e = (n, x) => planCorrection(r, n, { ...base, ...x }).erreur;
  assert.equal(e({ commission_prevue: 200, commission_recue: 200 }, { juste: 150 }), "sous_recu");
  assert.equal(e({ commission_prevue: 200 }, { juste: 200 }), "inchange");
  assert.equal(e({ commission_prevue: 200 }, { juste: 2500 }), "au_dessus_prix");
  assert.equal(e({ commission_prevue: 200, commission_recue: 200, commission_recue_le: "2026-11-01" }, { juste: 2500 }), "au_dessus_prix");
  assert.equal(e({ commission_prevue: 200 }, { juste: "" }), "commission");
  assert.equal(e({ commission_prevue: 200 }, { juste: 10.005 }), "commission");
  assert.equal(e({ commission_prevue: 200 }, { juste: 225, motif: "autre", note: "" }), "note");
  // Les centimes ne font pas refuser à tort (1,10 × 100 n'est pas entier en virgule flottante).
  assert.equal(planCorrection(r, { commission_prevue: 200 }, { ...base, juste: 1.1 }).erreur, null);
});
