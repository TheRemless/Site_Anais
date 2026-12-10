// La seule lecture d'un montant tapé (06.12.2026). Un paiement saisi « 1.800 » dans un champ numérique s'enregistrait 1,8 :
// un point ou une virgule suivis de trois chiffres séparent les milliers, ce qui ne se lit pas sûrement est refusé avec sa raison.
import test from "node:test";
import assert from "node:assert/strict";
import { lireMontant, erreurDatePaiement, MONTANT_MAX } from "../src/gestion/js/montant-calc.mjs";
import { montantSaisi } from "../src/gestion/js/nets-reservation-calc.mjs";
import { prixSaisi } from "../src/gestion/js/voucher-rapide-calc.mjs";
import { valeursCommission } from "../src/gestion/js/taxi-calc.mjs";
import { lireConfirmation } from "../src/gestion/js/confirmation-calc.mjs";

const lu = (textes, valeur) => textes.forEach((t) => assert.deepEqual(lireMontant(t), { valeur }, JSON.stringify(t)));
const refuse = (textes, erreur) => textes.forEach((t) => assert.deepEqual(lireMontant(t), { erreur }, JSON.stringify(t)));

test("mille huit cents bahts, quelle que soit la façon de séparer les milliers", () => {
  lu(["1800", "1'800", "1’800", "1 800", "1 800", "1 800", "1.800", "1,800", " 1800 "], 1800);
  lu(["1.800,50", "1,800.50", "1'800.50", "1 800,50"], 1800.5);
  lu(["1.234.567", "1,234,567", "1 234 567", "1'234'567"], 1234567);
});

test("des centimes, au point ou à la virgule (CHF, EUR)", () => {
  lu(["12.50", "12,50", "12.5", "12,5"], 12.5);
  lu(["0.05", "0,05"], 0.05);
  lu(["1800.00", "1800,00"], 1800);
  lu(["0", "0,00"], 0);
});

test("refus, chacun avec sa raison", () => {
  refuse(["", "   ", null, undefined], "vide");
  refuse(["-5", "−5", "- 1 800", "-"], "negatif");
  refuse(["abc", "12 THB", "CHF 80", "1800฿", "+12", "80.-", "1e3"], "illisible");
  // Plusieurs lectures possibles : on ne devine pas.
  refuse(["0.800", "0,800", "1800.000", "1.80.5", "1.800.50", "1,800,50", "1..800", "1 80", "18 00", "12.", "12,", ".5", "1.800 000", "'800", "1''800"], "ambigu");
  refuse(["1.8000", "12,34567"], "decimales");
  refuse(["10000000000", "10.000.000.000"], "trop_grand");
  lu([String(MONTANT_MAX)], MONTANT_MAX);
});

test("un montant prérempli par l'outil se relit tel quel", () => {
  for (const n of [0, 1.8, 418.2, 420, 1800, 1800.5, 0.07, 1234567.89]) assert.deepEqual(lireMontant(String(n)), { valeur: n }, String(n));
  // Un nombre déjà lu (appel avec la valeur d'une fiche) reste le même.
  assert.deepEqual(lireMontant(418.2), { valeur: 418.2 });
});

test("date d'un paiement : obligatoire, jamais dans le futur", () => {
  assert.equal(erreurDatePaiement("", "2026-12-06"), "date");
  assert.equal(erreurDatePaiement(null, "2026-12-06"), "date");
  assert.equal(erreurDatePaiement("2026-12-07", "2026-12-06"), "futur");
  assert.equal(erreurDatePaiement("2027-03-15", "2026-12-06"), "futur");
  assert.equal(erreurDatePaiement("2026-12-06", "2026-12-06"), null);
  assert.equal(erreurDatePaiement("2026-01-31", "2026-12-06"), null);
});

test("les autres lecteurs de montant passent par la même règle", () => {
  for (const t of ["1.800", "1,800"]) {
    assert.deepEqual(montantSaisi(t), { valeur: 1800 }, `net : ${t}`);
    assert.equal(prixSaisi(t), 1800, `voucher rapide : ${t}`);
    assert.deepEqual(valeursCommission(t), { commission_prevue: 1800 }, `commission Taxi : ${t}`);
  }
  assert.deepEqual(montantSaisi("1.800.50"), { erreur: "invalide" });
  assert.equal(prixSaisi("0.800"), null);
  assert.equal(valeursCommission("1.80.5"), null);
  assert.equal(prixSaisi("THB 2,700"), 2700);
  assert.equal(prixSaisi("2700 บาท"), 2700);
});

test("un prix collé garde sa lecture quand une ponctuation le suit", () => {
  for (const [texte, prix] of [["Price: 2,700.", "2700"], ["Price: 2700.-", "2700"], ["Price: 1,500,", "1500"], ["Price: 2.700 THB.", "2700"]]) assert.equal(lireConfirmation(texte).valeurs.prix, prix, texte);
});
