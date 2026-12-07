// La carte « Rappels de demain » (refonte du 06.12.2026) : le résumé d'un jour suit le Point du soir. agent-rappels-calc.mjs copie quelques fonctions de point-soir-calc.mjs
// (budget de vitesse) : ce test les compare sur une matrice de cas, et le résumé sur des fiches inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resumeDepart, servicesDuJour, heureNormalisee, minutesDe, annonceDe } from "../src/gestion/js/agent-rappels-calc.mjs";
import * as P from "../src/gestion/js/point-soir-calc.mjs";

const HEURES = ["8h", "08:00", "9.30", "09:30", "14h05", "23:59", "24:00", "7:75", "", null, undefined, "abc", " 7 ", "7h", "12:5", "8h30"];
test("rappels : les heures se lisent comme au Point du soir", () => {
  for (const h of HEURES) {
    assert.equal(heureNormalisee(h), P.heureNormalisee(h), String(h));
    assert.equal(minutesDe(h), P.minutesDe(h), String(h));
  }
});

const res = (id, plus = {}) => ({ id, dossier_id: `d-${id}`, date_service: "2026-12-07", statut: "confirme", heure_pickup: "08:00", libelle: `Service ${id}`, details: {}, ...plus });
const MATRICE = [res("1"), res("2", { heure_pickup: "7h30" }), res("3", { statut: "annule" }), res("4", { dossier_id: "d-annule" }), res("5", { heure_pickup: "" }), res("6", { date_service: "2026-12-08" }), res("7", { prestation_id: "frais" }), res("8", { heure_pickup: "pas une heure" }), res("9", { details: { pickup_annonce: { le: "2026-12-06T10:00:00Z", par: "lien" } } }), null];
const prestationDe = (id) => (id === "frais" ? { id: "frais", famille: "frais", unite: "ch", libelle: "National park fee" } : null);

test("rappels : les services du jour sont ceux du Point du soir, dans le même ordre", () => {
  const ecartes = new Set(["d-annule"]);
  const mien = servicesDuJour(MATRICE, "2026-12-07", { ecartes, prestationDe });
  const leur = P.pickupsDuPoint(MATRICE, ["2026-12-07"], { ecartes, prestationDe, ajd: "2026-12-06", minuteMaintenant: 0 });
  assert.deepEqual(mien.map((r) => r.id), leur.map((r) => r.id));
  assert.deepEqual(mien.map((r) => r.id), ["2", "1", "9", "8", "5"].sort((a, b) => leur.map((r) => r.id).indexOf(a) - leur.map((r) => r.id).indexOf(b)));
  const sans = resumeDepart("2026-12-07", { reservations: MATRICE, ecartes, prestationDe });
  assert.equal(sans.sansHeure, P.servicesSansHeure(MATRICE, ["2026-12-07"], { ecartes, prestationDe }).length);
  assert.equal(annonceDe(MATRICE[8]) !== null, P.annonceDe(MATRICE[8]) !== null);
  assert.equal(annonceDe(MATRICE[0]), P.annonceDe(MATRICE[0]));
});

test("rappels : un client par dossier, déjà annoncés, sans numéro, sans heure", () => {
  const dossiers = new Map([["d-1", { id: "d-1", client_id: "c1" }], ["d-2", { id: "d-2", client_id: "c2" }], ["d-9", { id: "d-9", client_id: "c1" }], ["d-5", { id: "d-5", client_id: "c3" }], ["d-8", { id: "d-8", client_id: "c3" }]]);
  const clients = new Map([["c1", { prenom: "Ana", nom: "Exemple", telephone: "+41790000001" }], ["c2", { prenom: "Bo", nom: "Essai", telephone: "" }], ["c3", { prenom: "Cy", nom: "Test", telephone: "+41790000003" }]]);
  const r = resumeDepart("2026-12-07", { reservations: MATRICE, ecartes: new Set(["d-annule"]), prestationDe, dossierDe: (id) => dossiers.get(id), clientDe: (d) => clients.get(d.client_id) });
  assert.equal(r.services, 5);
  assert.equal(r.clients.length, 5, "un dossier, un client");
  assert.deepEqual(r.clients.map((c) => c.nom), ["Bo Essai", "Ana Exemple", "Ana Exemple", "Cy Test", "Cy Test"].sort((a, b) => r.clients.map((c) => c.nom).indexOf(a) - r.clients.map((c) => c.nom).indexOf(b)));
  assert.equal(r.sansNumero, 1);
  assert.equal(r.deja, 1);
  assert.equal(r.aEnvoyer, 3);
  assert.equal(r.sansHeure, 2);
  assert.equal(r.clients[0].premier, "07:30");
  // Aucun départ : rien d'inventé.
  const vide = resumeDepart("2027-01-01", { reservations: MATRICE });
  assert.deepEqual([vide.services, vide.clients.length, vide.sansHeure], [0, 0, 0]);
});
