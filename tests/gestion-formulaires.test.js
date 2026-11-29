// MR-15 (audit du 29.11.2026) : libellés par modèle métier.
const test = require("node:test");
const assert = require("node:assert/strict");

const libelles = () => import("../src/gestion/js/libelles-modele.mjs");

test("libellés par modèle métier : ils suivent la façon de travailler des modèles, jamais une entreprise", async () => {
  const { libellesDossier, LIBELLES_DOSSIER } = await libelles();
  const { departModele } = await import("../src/gestion/js/modeles-metier.mjs");
  const excursions = libellesDossier(departModele("tour_agency", { nom: "Agence Bleue" }).reglages);
  const transferts = libellesDossier(departModele("transfers", { nom: "Agence Bleue" }).reglages);
  assert.notEqual(excursions, transferts);
  assert.deepEqual(Object.keys(excursions), Object.keys(transferts), "les mêmes clés dans chaque modèle");
  assert.equal(excursions.serviceManquant, "Ajoutez au moins un service.");
  assert.equal(transferts.serviceManquant, "Ajoutez au moins une course.");
  assert.equal(transferts.services, "Courses");
  assert.equal(transferts.hotel, "Hôtel ou adresse");
  // Aucun mot d'un modèle dans l'autre.
  for (const [k, v] of Object.entries(transferts)) if (typeof v === "string") assert.doesNotMatch(v, /facture|voucher|excursion/i, k);
  for (const [k, v] of Object.entries(excursions)) if (typeof v === "string") assert.doesNotMatch(v, /Booking confirmation|chauffeur|course/i, k);
  for (const mots of Object.values(LIBELLES_DOSSIER)) for (const v of Object.values(mots)) assert.doesNotMatch(String(v), /Lanta|Klong|Saladan|Krabi|Phuket|Zwald|Secret|\bTHB\b/);
});

test("libellés : chaque mot d'écran a son anglais, « Last name » pour le nom de famille, « Due date » pour l'échéance", async () => {
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");
  const { LIBELLES_DOSSIER } = await libelles();
  for (const mots of Object.values(LIBELLES_DOSSIER)) for (const v of Object.values(mots)) if (typeof v === "string") assert.ok(EN[v], v);
  assert.equal(EN["Nom de famille"], "Last name");
  assert.equal(EN["Pour le"], "Due date");
  assert.equal(EN["Pour le {date}"], "Due {date}");
});
