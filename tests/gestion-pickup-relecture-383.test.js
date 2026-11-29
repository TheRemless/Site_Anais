// tests/gestion-pickup-relecture-383.test.js : les constats de la relecture indépendante de la PR 383 (29.11.2026), un bloc par constat.
// Règle : « around » et la phrase validée par Jérémy seulement chez Secret, pour un ramassage partagé, avec un lieu de ramassage renseigné.
// Jamais ZTP ni Taxi. Par le vrai code : la démo, le vrai voucher (la même page que l'image PNG) et le vrai message (banc-pickup.mjs).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rendre, lignesPickup, CAS, HOTEL, E } from "./banc-pickup.mjs";

const O = await import("../src/gestion/js/operations-calc.mjs");
const M = await import("../src/gestion/js/message-voucher-calc.mjs");
const T = await import("../src/gestion/js/textes-voucher.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const PHRASE = "The driver picks up other guests along the way and may come a little earlier or later, so please be ready a few minutes before.";
const autour = (r) => r.voucher.some((l) => /around/.test(l)) || /around|other guests/.test(r.message);

// ---- R383-09 ----
test("R383-09 : privé et partagé se lisent sur des mots entiers, jamais « non-private », « not private », « Privilege » ni « non-shared »", () => {
  const prive = (libelle) => O.estPrive({ groupe: "", libelle }, null);
  for (const l of ["Private charter", "PRIVATE longtail", "Excursion privée", "Tour privé", "Bateau privatisé", "Privatisation Koh Exemple", "Charter", "Semi-private tour"]) assert.equal(prive(l), true, l);
  for (const l of ["Non-private longtail tour", "Join tour, not privately operated", "Privilege Islands", "Join tour", "Island tour", "non private tour"]) assert.equal(prive(l), false, l);
  const type = (libelle, trajet = null) => O.typeTransfert({ groupe: "", libelle: "" }, { libelle, trajet_id: trajet ? "T" : null }, trajet);
  assert.equal(type("Non-shared minivan"), "minivan");
  assert.equal(type("Not shared minivan"), "minivan");
  assert.equal(type("Shared minivan"), "partage");
  assert.equal(type("Joint transfer to the pier"), "partage");
  assert.equal(type("Navette partagée"), "partage");
  assert.equal(type("x", { mode: "Non-private minivan" }), "partage");
  assert.equal(type("x", { mode: "Private minivan" }), "minivan");
  assert.equal(type("x", { mode: "Private taxi" }), "taxi");
});
