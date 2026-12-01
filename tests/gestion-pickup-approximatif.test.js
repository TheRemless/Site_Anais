// tests/gestion-pickup-approximatif.test.js : l'heure de pickup approximative d'un ramassage partagé chez Secret (Jérémy, 29.11.2026).
// Le chauffeur prend d'autres clients en route : « Pickup Time: around 08:00 » sur le voucher et la phrase sur le chauffeur dans le message
// qui l'accompagne. Un tour privé, un taxi ou un minivan privé et une location gardent l'heure ferme. Rien ne change pour ZTP ni pour Taxi.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Un DOM minimal : de quoi rendre le voucher et la Booking confirmation (même principe que gestion-retour-depart.test.js).
class Node {}
class Texte extends Node {
  constructor(t) {
    super();
    this.t = t;
  }
  get textContent() {
    return this.t;
  }
}
class El extends Node {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.className = "";
  }
  append(...xs) {
    this.children.push(...xs);
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  get textContent() {
    return this.children.map((c) => c.textContent).join("");
  }
  get lignes() {
    return ["p", "h1", "h2"].includes(this.tag) ? [this.textContent] : this.children.flatMap((c) => (c instanceof El ? c.lignes : []));
  }
}
globalThis.Node = Node;
globalThis.document = { createElement: (t) => new El(t), createTextNode: (t) => new Texte(t) };

const { renderVoucher } = await import("../src/gestion/js/views/voucher.mjs");
const { ramassagePartage } = await import("../src/gestion/js/operations-calc.mjs");
const { lignePickup, variablesVoucher, PHRASE_RAMASSAGE, sansLignesVides } = await import("../src/gestion/js/message-voucher-calc.mjs");
const { DEFAUTS_TEXTES } = await import("../src/gestion/js/textes-voucher.mjs");

const SECRET = { fonctionnement: "excursions", emetteur: { nom: "Secret Travel & Tour", adresse: "", telephone: "+66 00" }, apparence: {}, voucher: {}, devise: "THB" };
const ZTP = { ...SECRET, fonctionnement: "sur_mesure", emetteur: { nom: "Agence Test", adresse: "", telephone: "+41 00" } };
const resa = (extra = {}) => ({ id: "R1", dossier_id: "D1", entite_id: "E", libelle: "Island tour", date_service: "2026-12-10", heure_pickup: "08:00", lieu_pickup: "Test Beach Hotel", personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", montant_vente: 3000, notes: "", details: {}, ...extra });
const lignes = (r, { type = "bateau", prestation = null, regl = SECRET, trajet = null } = {}) =>
  renderVoucher({ reservation: r, prestation, type, index: 1 }, { reglages: regl, dossier: { ref: "INV-2026-099" }, client: { prenom: "Test", nom: "Client" }, resume: { total: 3000, recu: 3000 }, trajet }).lignes;
const JOIN = { famille: "excursion", groupe: "Join tour", libelle: "Island tour" };
const PRIVE = { famille: "excursion", groupe: "Private longtail", libelle: "Island tour by private longtail" };

test("règle : partagé comme les cases du voucher (Join Tour, Shared Minivan, billet), jamais une location", () => {
  assert.equal(ramassagePartage({ type: "bateau", prestation: JOIN, reservation: resa() }), true);
  assert.equal(ramassagePartage({ type: "bateau", prestation: PRIVE, reservation: resa() }), false);
  assert.equal(ramassagePartage({ type: "activite", prestation: JOIN, reservation: resa({ details: { type_tour: "prive" } }) }), false, "le choix posé sur la réservation passe avant");
  assert.equal(ramassagePartage({ type: "activite", prestation: PRIVE, reservation: resa({ details: { type_tour: "join" } }) }), true);
  assert.equal(ramassagePartage({ type: "excursion", prestation: null, reservation: resa({ libelle: "Cooking class" }) }), true);
  assert.equal(ramassagePartage({ type: "transfert", reservation: resa({ libelle: "Shared minivan: Koh Lanta → Krabi Airport" }) }), true);
  assert.equal(ramassagePartage({ type: "transfert", reservation: resa({ libelle: "Private minivan: Koh Lanta → Krabi Airport" }) }), false);
  assert.equal(ramassagePartage({ type: "transfert", reservation: resa({ libelle: "Private taxi to the pier" }) }), false);
  assert.equal(ramassagePartage({ type: "transfert", reservation: resa({ libelle: "Shared minivan", details: { type_transfert: "minivan" } }) }), false, "le type de transfert choisi passe avant");
  assert.equal(ramassagePartage({ type: "billet", reservation: resa({ trajet_id: "T1" }), trajet: { mode: "Speedboat" } }), true, "billet d'un trajet partagé du catalogue");
  assert.equal(ramassagePartage({ type: "billet", reservation: resa() }), false, "billet hors catalogue : heure ferme (R383-01)");
  assert.equal(ramassagePartage({ type: "location", reservation: resa() }), false);
  assert.equal(ramassagePartage({ type: "", reservation: resa() }), false);
});

test("voucher Secret : « around » sur la ligne de pickup d'un ramassage partagé, l'heure ferme pour un privé", () => {
  assert.ok(lignes(resa(), { prestation: JOIN }).includes("Pickup Time: around 08:00"));
  assert.ok(lignes(resa(), { prestation: PRIVE }).includes("Pickup Time: 08:00"));
  assert.ok(lignes(resa({ libelle: "Cooking class" }), { type: "activite" }).includes("Pickup Time: around 08:00"));
  assert.ok(lignes(resa({ libelle: "Cooking class", details: { type_tour: "prive" } }), { type: "activite" }).includes("Pickup Time: 08:00"));
  assert.ok(lignes(resa({ libelle: "Shared minivan: Koh Lanta → Krabi Airport", details: { drop_off: "Krabi Airport" } }), { type: "transfert" }).includes("Pickup Time: around 08:00"));
  assert.ok(lignes(resa({ libelle: "Private minivan: Koh Lanta → Krabi Airport", details: { drop_off: "Krabi Airport" } }), { type: "transfert" }).includes("Pickup Time: 08:00"));
  const billet = lignes(resa({ id: undefined, libelle: "Speedboat ticket", trajet_id: "T1" }), { type: "billet", trajet: { de: "Koh Lanta", vers: "Koh Phi Phi", depart: "10:30", arrivee: "12:00", mode: "Speedboat" } });
  assert.ok(billet.includes("Hotel Pickup: Test Beach Hotel at around 08:00"), billet.join("\n"));
  assert.ok(billet.includes("Departure Time: 10:30Arrival Time: 12:00") || billet.some((l) => l.startsWith("Departure Time: 10:30")), "l'heure de départ du bateau reste ferme");
  const loc = lignes(resa({ libelle: "Scooter rental" }), { type: "location", prestation: { famille: "location", groupe: "Scooters", libelle: "Scooter" } });
  assert.ok(!loc.some((l) => /around/.test(l)), loc.join("\n"));
  // Sans heure saisie : la ligne reste vide, pas de « around » seul.
  assert.ok(lignes(resa({ heure_pickup: "" }), { prestation: JOIN }).includes("Pickup Time: "));
});

test("ZTP : rien ne change, même pour un tour partagé", () => {
  assert.ok(lignes(resa(), { prestation: JOIN, regl: ZTP }).includes("Pickup Time: 08:00"));
  assert.equal(DEFAUTS_TEXTES.environ, "around", "le mot se règle dans Réglages > Vouchers comme les autres libellés");
  const vue = readFileSync(new URL("../src/gestion/js/views/voucher-envoi.mjs", import.meta.url), "utf8");
  // Lot L7 : la règle est le réglage `voucher.pickup_environ` (repli d'avant la migration 190 : les entreprises d'excursions).
  assert.match(vue, /const partage = pickupEnviron\(reglages\(\)\) && !estBookingSecret\(r, x\.type, reglages\(\)\) && ramassagePartage\(/, "le message suit la même règle, Secret seulement, jamais sous une Booking confirmation");
});

test("message sous le voucher : « around » et la phrase sur le chauffeur pour un partagé, l'heure ferme sinon", () => {
  const p = { heure: "08:00", lieu: "Test Beach Hotel" };
  assert.equal(lignePickup(p), "Your pickup will be at 08:00 at Test Beach Hotel.");
  assert.equal(lignePickup(p, { partage: true }), `Your pickup will be around 08:00 at Test Beach Hotel. ${PHRASE_RAMASSAGE}`);
  assert.equal(PHRASE_RAMASSAGE, "The driver picks up other guests along the way and may come a little earlier or later, so please be ready a few minutes before.");
  assert.equal(lignePickup({ heure: "", lieu: "Saladan Pier" }, { partage: true }), "Your pickup will be at Saladan Pier.", "sans heure, rien d'approximatif à dire");
  assert.equal(lignePickup({ heure: "08:00", lieu: "" }, { partage: true }), `Your pickup will be around 08:00. ${PHRASE_RAMASSAGE}`);
  assert.equal(variablesVoucher({ reservation: { heure_pickup: "08:00", lieu_pickup: "Test Beach Hotel" }, type: "bateau", trajet: true, partage: true }).pickup, `Your pickup will be around 08:00 at Test Beach Hotel. ${PHRASE_RAMASSAGE}`);
  assert.equal(variablesVoucher({ reservation: { heure_pickup: "08:00", lieu_pickup: "Test Beach Hotel" }, type: "location", partage: true }).pickup, "", "location : jamais de ligne");
  assert.ok(!/[—–]/.test(PHRASE_RAMASSAGE));
});
