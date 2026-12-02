// tests/gestion-l7-formats.test.js : lot L7 (29.11.2026, AR-13, DO-11) : un seul format de montant, celui de la locale de l'organisation.
// Les anciens calculs (recopiés tels qu'ils étaient sur 47824a82) et les nouveaux rendent la même chose pour Zwald (locale fr-CH) sur mille
// montants : entiers, décimaux, négatifs, zéro, inconnus, grands nombres. Une organisation dans une autre locale a son format.
import { test } from "node:test";
import assert from "node:assert/strict";

const C = await import("../src/gestion/js/calc.mjs");
const { prixBooking } = await import("../src/gestion/js/taxi-calc.mjs");
const { phrasePaiement } = await import("../src/gestion/js/message-voucher-calc.mjs");
const { contexteDe } = await import("../src/gestion/js/defauts-organisation.mjs");

// ---- Anciens calculs, mot pour mot ----
const ancienFormatNombre = (n) => {
  const v = Math.abs(C.arrondi(n));
  const [ent, dec] = v.toFixed(2).split(".");
  const milliers = ent.replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  return dec === "00" ? milliers : `${milliers}.${dec}`;
};
const ancienFormatMontant = (n, code) => {
  const v = C.arrondi(n);
  return `${v < 0 ? "- " : ""}${code} ${ancienFormatNombre(v)}`;
};
const ancienPrixBooking = (montant, devise = "THB", suite = "(all fees included)") => {
  if (montant === null || montant === undefined || montant === "" || !Number.isFinite(Number(montant))) return "";
  const n = Math.round(Number(montant) * 100) / 100;
  const [ent, dec] = n.toFixed(2).split(".");
  const milliers = ent.replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  return `${milliers}${dec === "00" ? "" : `.${dec}`} ${devise || "THB"} ${suite}`.trim();
};
const ancienEn = (n) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n);
const ancienFr = (n) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(n).replace(/[  ]/g, " ");

// ---- Mille montants : ceux que la base peut contenir (numeric, deux décimales au plus) ----
let graine = 7;
const hasard = () => ((graine = (graine * 1103515245 + 12345) % 2147483648) / 2147483648);
const MONTANTS = [0, -0, 1, -1, 0.5, 0.05, 0.01, 999, 1000, 1001, 9999.99, 10000, 123456.78, 1234567.89, 98765432.1, 1e9, -2700, -15000.5, 2700, 15000.5, 1800.75, 2250.5];
while (MONTANTS.length < 1000) {
  const ordre = 10 ** Math.floor(hasard() * 9);
  const centimes = Math.round(hasard() * ordre * 100);
  const signe = hasard() < 0.2 ? -1 : 1;
  const entier = hasard() < 0.4;
  MONTANTS.push(signe * (entier ? Math.round(centimes / 100) : centimes / 100));
}
// Infinity n'existe pas en base : l'ancien calcul écrivait « NaN.undefined », le nouveau rien (vérifié à part).
const INCONNUS = [null, undefined, "", "abc", NaN];
const TEXTES = ["2700", "15000.50", "  42 ", "0.1"];
const TOUS = [...MONTANTS, ...TEXTES];

test("mille montants : formatNombre et formatMontant rendent comme avant pour Zwald (contexte d'avant la 157 et locale fr-CH)", () => {
  assert.ok(MONTANTS.length >= 1000, "mille montants au moins");
  for (const ctx of [null, contexteDe({ locale: "fr-CH", fuseau: "Asia/Bangkok", langue: "en" })]) {
    C.reglerFormat(ctx);
    for (const n of [...TOUS, ...INCONNUS]) {
      assert.equal(C.formatNombre(n), ancienFormatNombre(n), `formatNombre(${n})`);
      assert.equal(C.formatMontant(n, "THB"), ancienFormatMontant(n, "THB"), `formatMontant(${n})`);
    }
  }
  C.reglerFormat(null);
  assert.equal(C.formatNombre(Infinity), "");
});

test("mille montants : la Booking confirmation écrit les prix comme avant (montants de la base, deux décimales)", () => {
  for (const n of [...TOUS, ...INCONNUS]) assert.equal(prixBooking(n, "THB", () => "(all fees included)"), ancienPrixBooking(n), `prixBooking(${n})`);
  // Un demi-centime (impossible en base, numeric à deux décimales) s'arrondit maintenant comme la base : 1,005 donne 1,01.
  assert.equal(prixBooking(1.005, "THB", () => ""), "1.01 THB");
  assert.equal(prixBooking(2700, "", () => ""), "2'700", "sans devise connue : le montant seul, jamais THB");
  // R394-06 : un négatif qui s'arrondit à zéro s'écrit « 0 », comme l'ancien calcul.
  for (const n of [-0.004, -0.001, -0.0049]) assert.equal(prixBooking(n, "THB", () => ""), ancienPrixBooking(n, "THB", ""), `prixBooking(${n})`);
});

test("mille montants : les messages gardent le format de leur langue (« 2,700.5 » en anglais, « 2 700,5 » en français)", () => {
  for (const n of TOUS.map(Number)) {
    assert.equal(C.nombreTexte(n, "en"), ancienEn(n), `en ${n}`);
    assert.equal(C.nombreTexte(n, "fr"), ancienFr(n), `fr ${n}`);
  }
  assert.equal(phrasePaiement({ paiement: "acompte", solde: 1500, devise: "THB" }), "The remaining 1,500 THB will be collected in cash directly by the driver.");
  assert.equal(phrasePaiement({ paiement: "acompte", solde: 1500 }), "The remaining 1,500 will be collected in cash directly by the driver.", "sans devise : jamais THB");
});

test("une organisation dans une autre locale a son format sur les documents", () => {
  C.reglerFormat(contexteDe({ locale: "en-GB" }));
  assert.equal(C.formatNombre(1234567.5), "1,234,567.50");
  assert.equal(C.formatMontant(-2700, "GBP"), "- £2,700", "lot V0 : la place et le signe de la devise suivent la locale");
  assert.equal(C.formatMontant(2700, "USD"), "USD\u00a02,700", "un dollar garde son code : il y en a plusieurs");
  C.reglerFormat(contexteDe({ locale: "de-DE" }));
  assert.equal(C.formatNombre(1234.5), "1\u00a0234,50", "lot V0 : jamais un point pour les milliers");
  C.reglerFormat(contexteDe({ locale: "fr-FR" }));
  assert.equal(C.formatNombre(1234.5), "1\u00a0234,50", "jamais d'espace fine, absente des polices des documents");
  assert.equal(C.formatMontant(3200, "EUR"), "3\u00a0200\u00a0€");
  C.reglerFormat(null);
  assert.equal(C.formatNombre(1234.5), "1'234.50", "repli : le format d'avant");
});
