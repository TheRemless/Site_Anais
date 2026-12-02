// tests/gestion-vouchers-instantane.test.js : l'instantané de référence des vouchers de Zwald (V3, 02.12.2026).
// Le fichier tests/fixtures/vouchers-instantane.json a été produit AVANT le lot « langue des vouchers » sur origin/master : tant que personne
// ne choisit le français, chaque voucher, chaque Booking confirmation et chaque variable de message sort identique octet pour octet.
// Jeu fictif (enfant, bébé, siège bébé, pickup « around », aller-retour, payé sur place, acompte, option, passeport, parc national).
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T08:00:00Z") });
const { instantane, CAS, personnalise } = await import("./aides-voucher-instantane.mjs");
const reference = JSON.parse(readFileSync(new URL("./fixtures/vouchers-instantane.json", import.meta.url), "utf8"));

test("instantané : tous les cas de référence existent encore", () => {
  assert.deepEqual(Object.keys(reference), CAS.map((c) => c[0]));
});

test("instantané : sans langue choisie, chaque voucher et chaque message sort comme avant le lot, octet pour octet", () => {
  const maintenant = instantane();
  for (const nom of Object.keys(reference)) {
    assert.equal(maintenant[nom].html, reference[nom].html, `${nom} : HTML`);
    assert.equal(maintenant[nom].message, reference[nom].message, `${nom} : variables du message`);
  }
});

test("instantané personnalisé : avec CHAQUE texte et libellé modifiable personnalisé, l'anglais sort comme sur master, octet pour octet (R447-18)", () => {
  const ref = JSON.parse(readFileSync(new URL("./fixtures/vouchers-instantane-personnalise.json", import.meta.url), "utf8"));
  const maintenant = instantane(CAS, ([n, regl, ...reste]) => [n, personnalise(regl), ...reste], { textesDeReglages: true });
  for (const nom of Object.keys(ref)) {
    assert.equal(maintenant[nom].html, ref[nom].html, `${nom} : HTML`);
    assert.equal(maintenant[nom].message, ref[nom].message, `${nom} : variables du message`);
  }
  assert.match(ref["secret-location-jours"].html, /P:lieu_pickup/, "le jeu personnalisé imprime bien l'intitulé de l'agence sur la location");
});
