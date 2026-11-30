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
