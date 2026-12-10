// Banque : corriger une commission depuis un mouvement (planCorrection). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const MOD = () => import("../src/gestion/js/banque-correction.mjs");
const r = { id: "r-1", montant_vente: 2000 };
const base = { motif: "erreur_saisie", date: "2026-11-19" };

test("service ouvert sans reçu noté : seule la commission prévue change", async () => {
  const { planCorrection } = await MOD();
  assert.deepEqual(planCorrection(r, { commission_prevue: 200 }, { ...base, juste: 225, dejaBanque: 200, partMouvement: 25 }), { erreur: null, juste: 225, prevue: { commission: 225, note: null }, recu: null, solde: null, retour: null });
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
test("mouvement classé dans le désordre : la date d'une commission partielle reste la plus tardive, comme à la saisie", async () => {
  const { planCorrection } = await MOD();
  // 100 notés le 25.11, puis la banque montre 25 du 19.11.
  const p = planCorrection(r, { commission_prevue: 200, commission_recue: 100, commission_partielle_le: "2026-11-25" }, { ...base, juste: 225, dejaBanque: 100, partMouvement: 25 });
  assert.deepEqual(p.recu, { commission_recue: 125, commission_partielle_le: "2026-11-25" });
  // Plus ancienne que le mouvement : la date avance.
  assert.equal(planCorrection(r, { commission_prevue: 200, commission_recue: 100, commission_partielle_le: "2026-11-05" }, { ...base, juste: 225, dejaBanque: 100, partMouvement: 25 }).recu.commission_partielle_le, "2026-11-19");
  // Soldé le 25.11 puis rouvert par une commission plus haute : les 200 reçus ce jour-là datent toujours la commission.
  const s = planCorrection(r, { commission_prevue: 200, commission_recue: 200, commission_recue_le: "2026-11-25", commission_partielle_le: "2026-11-05" }, { ...base, juste: 300, dejaBanque: 200, partMouvement: 50 });
  assert.deepEqual([s.solde.commission_recue_le, s.solde.commission_partielle_le, s.retour.commission_partielle_le], [null, "2026-11-25", "2026-11-05"]);
});
test("service soldé (cas fait à la main en production) : reçu et prévu passent de 100 à 125, motif et note gardés", async () => {
  const { planCorrection } = await MOD();
  const n = { commission_prevue: 100, commission_recue: 100, commission_recue_le: "2026-11-18", commission_ecart_motif: "rabais" };
  const p = planCorrection(r, n, { ...base, motif: "autre", note: "Complément", juste: 125, dejaBanque: 100, partMouvement: 25, maintenant: "T" });
  assert.equal(p.prevue, null);
  // Écrit avant le classement (la base plafonne au reçu), motif et note compris, avec de quoi remettre l'état d'avant si elle refuse.
  assert.deepEqual([p.solde.commission_recue, p.solde.commission_prevue, p.solde.commission_avant_correction, p.solde.commission_corrigee_motif, p.solde.commission_corrigee_note], [125, 125, 100, "autre", "Complément"]);
  assert.ok(!("commission_recue_le" in p.solde), "reste soldée");
  assert.deepEqual([p.retour.commission_recue, p.retour.commission_prevue, p.retour.commission_corrigee_le, p.retour.commission_ecart_motif, p.retour.commission_soldee_par_correction], [100, 100, null, "rabais", false]);
  assert.deepEqual(Object.keys(p.retour).sort(), Object.keys(p.solde).sort());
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
test("service soldé, la banque montre moins que la commission juste : le reçu ne dépasse pas la banque, le service redevient à encaisser", async () => {
  const { planCorrection } = await MOD();
  const p = planCorrection(r, { commission_prevue: 200, commission_recue: 200, commission_recue_le: "2026-11-18" }, { ...base, juste: 300, dejaBanque: 200, partMouvement: 50 });
  assert.deepEqual([p.solde.commission_recue, p.solde.commission_prevue, p.solde.commission_recue_le, p.solde.commission_partielle_le], [250, 300, null, "2026-11-19"]);
  assert.equal(p.retour.commission_recue_le, "2026-11-18");
});
test("acompte noté en espèces, absent de la banque : 100 notés puis un virement de 125 font 225, pas 125", async () => {
  const { planCorrection, versement } = await MOD();
  assert.deepEqual(versement({ recu: 100, dejaBanque: 0, partMouvement: 125, juste: 225 }), { ambigu: true, defaut: true });
  const n = { commission_prevue: 200, commission_recue: 100 };
  assert.equal(planCorrection(r, n, { ...base, juste: 225, partMouvement: 125 }).recu.commission_recue, 225);
  // La personne dit que le virement fait partie de ce qui est noté.
  assert.equal(planCorrection(r, n, { ...base, juste: 225, partMouvement: 125, enPlus: false }).recu.commission_recue, 125);
});
test("virement déjà noté reçu avant l'import du relevé : il en fait partie, sans question si l'ajouter dépasse la commission", async () => {
  const { planCorrection, versement } = await MOD();
  assert.deepEqual(versement({ recu: 200, dejaBanque: 0, partMouvement: 200, juste: 225 }), { ambigu: false, defaut: false });
  assert.deepEqual(versement({ recu: 100, dejaBanque: 0, partMouvement: 100, juste: 300 }), { ambigu: true, defaut: false });
  assert.deepEqual(versement({ recu: 200, dejaBanque: 200, partMouvement: 25, juste: 225 }), { ambigu: false, defaut: true });
  assert.equal(planCorrection(r, { commission_prevue: 200, commission_recue: 200 }, { ...base, juste: 225, partMouvement: 200 }).recu, null);
});
