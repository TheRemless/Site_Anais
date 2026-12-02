// R445-01 et R445-05 : le format du pays jusque sur le papier, par le vrai chemin de la démo. Sans ce test, remettre « code puis nombre » dans
// views/voucher.mjs (une fusion suffit) laissait tous les autres au vert. Voucher, Booking confirmation, facture, chez trois organisations.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { creerDossierExcursions, refProposee } = await import("../src/gestion/js/views/creation-excursions.mjs");
const { vouchersDuDossier, renderVoucher } = await import("../src/gestion/js/views/voucher.mjs");
const { feuille } = await import("../src/gestion/js/views/commun.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const texte = (n) => n.textContent.replace(/\s/g, " ");
let n = 0;
async function papiers(slug, { pays, locale, devise }) {
  const o = E.etat.brut.organisations.find((x) => x.id === E.etat.moi.organisation_id);
  E.etat.brut.organisations = E.etat.brut.organisations.map((x) => (x === o ? { ...o, pays, locale } : x));
  const e = E.etat.brut.entites.find((x) => x.slug === slug);
  E.changerEntite(e.id, { naviguer: false });
  await E.enregistrerReglages({ ...E.etat.brut.reglages[e.id], devise });
  const ligne = { id: `L-${++n}`, kind: "ligne", libelle: slug === "taxi" ? "City Airport to hotel" : "Private tour", libre: true, qte: 1, unite: 3200.5, paye_sur_place: slug === "taxi", date_service: "2026-12-22", personnes: { adultes: 2, enfants: 0 } };
  const d = await creerDossierExcursions({ client: { prenom: "Jane", nom: `Example ${n}`, telephone: `+4477009001${20 + n}`, hotel: "Resort Exemple" }, lignes: [ligne], ref: refProposee(), silencieux: true });
  return { voucher: vouchersDuDossier(d.id).map((x) => texte(renderVoucher(x))).join(), facture: texte(feuille(E.etat.db.documents.find((x) => x.dossier_id === d.id)).noeud) };
}

test("agence française : « 3 200,50 € » sur la facture et sur le voucher", async () => {
  const p = await papiers("excursions", { pays: "FR", locale: "fr-FR", devise: "EUR" });
  for (const k of ["voucher", "facture"]) {
    assert.ok(p[k].includes("3 200,50 €"), `${k} : ${p[k].slice(0, 600)}`);
    assert.doesNotMatch(p[k], /EUR|3'200|3,200/, k);
  }
});

test("agence marocaine : la Booking confirmation en anglais dit « 3 200,50 MAD », jamais « 3.200 »", async () => {
  const p = await papiers("taxi", { pays: "MA", locale: "fr-MA", devise: "MAD" });
  assert.match(p.voucher, /3 200,50 MAD \(all fees included\)/);
  assert.doesNotMatch(p.voucher, /3\.200/);
});

test("chaque format proposé : le voucher et la facture écrivent le même montant, et le message au client garde le format de sa langue", async () => {
  const { LOCALES_PROPOSEES, montantDuContexte } = await import("../src/gestion/js/pays.mjs");
  const { contexteDe } = await import("../src/gestion/js/defauts-organisation.mjs");
  const { messageVoucher } = await import("../src/gestion/js/operations-calc.mjs");
  for (const locale of LOCALES_PROPOSEES) {
    const p = await papiers("excursions", { pays: "FR", locale, devise: "USD" });
    const attendu = montantDuContexte(3200.5, "USD", contexteDe({ locale }), { centimes: true }).replace(/\s/g, " ");
    assert.ok(p.voucher.includes(attendu), `${locale} voucher : ${attendu}`);
    assert.ok(p.facture.includes(attendu), `${locale} facture : ${attendu}`);
    assert.equal(messageVoucher({ pour: "partenaire", montant: 3200.5, devise: "USD" }), "Price the guest pays: USD 3,200.5", `${locale} : un message en anglais garde l'écriture anglaise`);
  }
});

test("Zwald : voucher, confirmation et facture gardent l'apostrophe et la place du code", async () => {
  const th = { pays: "TH", locale: "fr-CH", devise: "THB" };
  const s = await papiers("excursions", th);
  assert.match(s.voucher, /THB 3'200\.50/);
  assert.match(s.facture, /THB 3'200\.50/);
  assert.match((await papiers("taxi", th)).voucher, /3'200\.50 THB/);
});
