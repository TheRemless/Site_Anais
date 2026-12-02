// Lot L3 (migration 171) : images des entreprises dans le Storage, repli sur l'ancien chemin, et aucune adresse signée enregistrée.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resoudreImages, deresoudreImages, cheminsStockage, noterAdresses, oublierAdresses, adresseRepli, REPLI_ANCIENS, CHAMPS_IMAGES } from "../src/gestion/js/images-entreprise.mjs";

const E = "11111111-2222-4333-8444-555555555555";
// Réglages de ZTP après la migration 171 : le champ garde l'ancien chemin, la référence Storage est à côté.
const apres171 = () => ({
  apparence: { logo: "assets/logo.png", titre_image: "assets/title.png", qr_image: "assets/qr-wise.png", type_images: { devis: "assets/devis.png", facture: "assets/facture.png" } },
  voucher: { bandeau: "" },
  paiement: { autres: [{ id: "m1", qr_image: "assets/qr-wise.png" }, { id: "m2", qr_image: "data:image/png;base64,AAAA" }] },
  images_stockage: { "apparence.logo": `${E}/logo.png`, "apparence.titre_image": `${E}/title.png`, "apparence.qr_image": `${E}/qr-wise.png`, "apparence.type_images.devis": `${E}/devis.png`, "apparence.type_images.facture": `${E}/facture.png` },
});

test("état « écran du lot, migration pas encore passée » : un ancien chemin s'affiche depuis le site, jamais sans image", () => {
  oublierAdresses();
  const r = resoudreImages({ apparence: { logo: "assets/logo.png", type_images: null }, voucher: { bandeau: "assets/secret-bandeau.webp" } });
  assert.equal(r.apparence.logo, `${REPLI_ANCIENS}logo.png`);
  assert.equal(r.voucher.bandeau, `${REPLI_ANCIENS}secret-bandeau.webp`);
  for (const f of ["logo.png", "secret-bandeau.webp", "logo-vip-taxi.webp", "taxi-bandeau.webp", "title.png", "devis.png", "facture.png", "qr-wise.png", "logo-secret.png"]) {
    assert.ok(fs.existsSync(new URL(`../src/images/gestion-reprise/${f}`, import.meta.url)), `${f} servi par le site`);
    assert.ok(!fs.existsSync(new URL(`../src/gestion/assets/${f}`, import.meta.url)), `${f} n'est plus dans l'outil`);
  }
});

test("état « migration passée, images pas téléversées » : la référence Storage sans adresse garde le repli", () => {
  oublierAdresses();
  const r = resoudreImages(apres171());
  assert.equal(r.apparence.logo, `${REPLI_ANCIENS}logo.png`);
  assert.equal(r.apparence.type_images.facture, `${REPLI_ANCIENS}facture.png`);
  assert.equal(r.paiement.autres[0].qr_image, `${REPLI_ANCIENS}qr-wise.png`);
  assert.equal(r.paiement.autres[1].qr_image, "data:image/png;base64,AAAA", "une image en data: reste telle quelle");
  assert.deepEqual(cheminsStockage(apres171()).sort(), Object.values(apres171().images_stockage).sort());
});

test("état « images téléversées » : l'adresse signée du Storage, seulement pour les fichiers lisibles", () => {
  oublierAdresses();
  noterAdresses({ [`${E}/logo.png`]: "https://stockage.test/signe/logo" });
  const r = resoudreImages(apres171());
  assert.equal(r.apparence.logo, "https://stockage.test/signe/logo");
  assert.equal(r.apparence.titre_image, `${REPLI_ANCIENS}title.png`, "un fichier encore absent garde son repli");
  oublierAdresses();
});

test("enregistrer : aucune adresse signée ni de repli n'entre en base, une image changée perd sa référence", () => {
  noterAdresses({ [`${E}/logo.png`]: "https://stockage.test/signe/logo" });
  const avant = apres171();
  const ecran = resoudreImages(avant);
  const inchange = deresoudreImages(structuredClone(ecran), avant);
  assert.deepEqual(inchange, avant, "réglages enregistrés tels quels");
  const change = structuredClone(ecran);
  change.apparence.logo = "data:image/png;base64,BBBB";
  change.apparence.titre_image = "";
  const r = deresoudreImages(change, avant);
  assert.equal(r.apparence.logo, "data:image/png;base64,BBBB");
  assert.equal(r.apparence.titre_image, "");
  assert.ok(!("apparence.logo" in r.images_stockage) && !("apparence.titre_image" in r.images_stockage));
  assert.equal(r.images_stockage["apparence.qr_image"], `${E}/qr-wise.png`);
  assert.equal(r.paiement.autres[0].qr_image, "assets/qr-wise.png");
  // Une version de l'historique restaurée arrive avec les valeurs enregistrées elles-mêmes : la référence reste.
  assert.deepEqual(deresoudreImages(structuredClone(avant), avant), avant);
  // Une agence sans images du Storage : rien n'est ajouté.
  const neuve = { apparence: { logo: "data:image/png;base64,CCCC" } };
  assert.deepEqual(deresoudreImages(resoudreImages(neuve), neuve), neuve);
  for (const champ of CHAMPS_IMAGES) assert.ok(!JSON.stringify(inchange).includes("stockage.test"), champ);
  oublierAdresses();
});

test("une valeur qui n'est pas un ancien chemin n'est jamais réécrite", () => {
  assert.equal(adresseRepli("https://exemple.test/logo.png"), "https://exemple.test/logo.png");
  assert.equal(adresseRepli(""), "");
  assert.equal(adresseRepli(null), null);
});

test("une adresse signée se signe à nouveau avant d'expirer, jamais deux fois de suite", async () => {
  const { cheminsASigner } = await import("../src/gestion/js/images-entreprise.mjs");
  oublierAdresses();
  const t0 = Date.parse("2026-11-30T10:00:00Z");
  assert.deepEqual(cheminsASigner([`${E}/logo.png`], t0), [`${E}/logo.png`], "jamais signée");
  noterAdresses({ [`${E}/logo.png`]: "https://stockage.test/signe/logo" }, t0);
  assert.deepEqual(cheminsASigner([`${E}/logo.png`], t0 + 3600e3), [], "signée il y a une heure");
  assert.deepEqual(cheminsASigner([`${E}/logo.png`], t0 + 6.5 * 86400e3), [`${E}/logo.png`], "signée il y a plus de six jours");
  oublierAdresses();
});

// R395-01, R395-02 : un devis ou une facture fige la valeur enregistrée de son QR et le redessine avec l'adresse du jour.
test("R395-01 : un document figé avant le lot (« assets/qr-wise.png ») garde son QR et n'annonce pas de réglages changés", async () => {
  const { paiementDuDocument, reglagesChanges, figerReglages } = await import("../src/gestion/js/documents-calc.mjs");
  const { completerReglages } = await import("../src/gestion/js/defauts.mjs");
  const { completerZwald } = await import("../src/gestion/js/demo-anais.mjs");
  oublierAdresses();
  const brut = completerZwald({ ...apres171(), paiement: { texte: "IBAN fictif" } }, "ztp");
  // Ce que master figeait : les réglages complétés, sans résolution.
  const contenu = { paiement: "qr", fige: figerReglages(completerReglages(structuredClone(brut)), { devise: "EUR" }) };
  assert.equal(contenu.fige.paiement.qr_image, "assets/qr-wise.png");
  // État C : écran du lot, fichier pas téléversé.
  let ecran = resoudreImages(completerReglages(structuredClone(brut)));
  assert.equal(paiementDuDocument(ecran, contenu).qr_image, `${REPLI_ANCIENS}qr-wise.png`);
  assert.equal(reglagesChanges(ecran, contenu), false);
  // État D : fichier téléversé, adresse signée.
  noterAdresses({ [`${E}/qr-wise.png`]: "https://stockage.test/signe/qr?token=A" });
  ecran = resoudreImages(completerReglages(structuredClone(brut)));
  assert.equal(paiementDuDocument(ecran, contenu).qr_image, "https://stockage.test/signe/qr?token=A");
  assert.equal(reglagesChanges(ecran, contenu), false);
  oublierAdresses();
});

test("R395-02 : l'envoi fige la valeur enregistrée, jamais une adresse signée ni le repli, et le QR reste servi au 8e jour", async () => {
  const { patchEnvoi, paiementDuDocument, reglagesChanges } = await import("../src/gestion/js/documents-calc.mjs");
  const { completerReglages } = await import("../src/gestion/js/defauts.mjs");
  const { completerZwald } = await import("../src/gestion/js/demo-anais.mjs");
  oublierAdresses();
  const brut = completerZwald({ ...apres171(), paiement: { texte: "IBAN fictif" } }, "ztp");
  const doc = { type: "devis", contenu: { paiement: "qr", lignes: [] } };
  // État C : le repli est affiché, la valeur enregistrée est figée.
  const enC = patchEnvoi(doc, resoudreImages(completerReglages(structuredClone(brut))), { date: "2026-12-01" });
  assert.equal(enC.contenu.fige.paiement.qr_image, "assets/qr-wise.png");
  // État D : adresse signée affichée, la valeur enregistrée est figée.
  noterAdresses({ [`${E}/qr-wise.png`]: "https://stockage.test/signe/qr?token=A" });
  const enD = patchEnvoi(doc, resoudreImages(completerReglages(structuredClone(brut))), { date: "2026-12-01" });
  assert.equal(enD.contenu.fige.paiement.qr_image, "assets/qr-wise.png");
  assert.ok(!JSON.stringify(enD.contenu).includes("stockage.test") && !JSON.stringify(enD.contenu).includes(REPLI_ANCIENS));
  // Huit jours plus tard, nouvelle session, nouvelle adresse signée : le QR est servi et aucun changement n'est annoncé.
  oublierAdresses();
  noterAdresses({ [`${E}/qr-wise.png`]: "https://stockage.test/signe/qr?token=B" });
  const ecran = resoudreImages(completerReglages(structuredClone(brut)));
  assert.equal(paiementDuDocument(ecran, enD.contenu).qr_image, "https://stockage.test/signe/qr?token=B");
  assert.equal(reglagesChanges(ecran, enD.contenu), false);
  // Une image en data: reste telle quelle.
  const data = completerReglages({ apparence: { qr_image: "data:image/png;base64,AAAA" }, paiement: { texte: "x" } });
  assert.equal(patchEnvoi(doc, resoudreImages(data), { date: "2026-12-01" }).contenu.fige.paiement.qr_image, "data:image/png;base64,AAAA");
  oublierAdresses();
});

test("R395-01 : une facture fiduciaire figée avec « assets/… » imprime son QR par l'adresse du jour", async () => {
  const { reglagesFiduciaire } = await import("../src/gestion/js/fiduciaire-calc.mjs");
  oublierAdresses();
  const r = reglagesFiduciaire({ emetteur: {}, apparence: {}, paiement: {} }, { emetteur: { paiement: { qr_image: "assets/qr-wise.png", texte: "x" } } });
  assert.equal(r.apparence.qr_image, `${REPLI_ANCIENS}qr-wise.png`);
  resoudreImages(apres171());
  noterAdresses({ [`${E}/qr-wise.png`]: "https://stockage.test/signe/qr" });
  resoudreImages(apres171());
  assert.equal(reglagesFiduciaire({ emetteur: {}, apparence: {}, paiement: {} }, { emetteur: { paiement: { qr_image: "assets/qr-wise.png" } } }).apparence.qr_image, "https://stockage.test/signe/qr");
  oublierAdresses();
});

test("R395-07 : l'ouverture n'attend pas la signature des images (repli d'abord, adresse signée en tâche de fond)", () => {
  const src = fs.readFileSync(new URL("../src/gestion/js/etat.mjs", import.meta.url), "utf8");
  const corps = src.slice(src.indexOf("export async function recharger()"), src.indexOf("\n}\n", src.indexOf("export async function recharger()")));
  assert.ok(corps.includes("signerImages()"), "recharger signe les images");
  assert.ok(!/await\s+signerImages\(/.test(corps), "sans attendre le réseau");
  // Depuis le 02.12.2026, apresSignature refait etat.db puis prévient la coque (tests/gestion-logo-coque.test.js).
  assert.match(corps, /signerImages\(\)\.then\(apresSignature\)/);
  assert.match(src, /const apresSignature = \(signees\) => signees && etat\.entiteId && \(rebatir\(\)/);
});
