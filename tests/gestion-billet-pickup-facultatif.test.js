// Billet de bateau (Jérémy, 14.12.2026) : le pickup à l'hôtel n'est pas forcément compris ; le quai et l'heure de départ du bateau se saisissent.
import test from "node:test";
import assert from "node:assert/strict";
import { controlesVoucher, voucherBloque, estLieuDEmbarquement, champsVoucherDe } from "../src/gestion/js/operations-calc.mjs";
import { pickupDuVoucher } from "../src/gestion/js/message-voucher-calc.mjs";
import { lieuxExiges } from "../src/gestion/js/agent-calc.mjs";
import { aVerifier } from "../src/gestion/js/a-verifier-calc.mjs";

const billet = { statut: "confirme", date_service: "2026-12-20", heure_pickup: "", lieu_pickup: "", details: {} };

test("billet : ni heure ni lieu de pickup, rien ne manque et le voucher part", () => {
  assert.deepEqual(controlesVoucher(billet, {}, "billet"), []);
  assert.equal(voucherBloque(billet, {}, "billet"), false);
  assert.equal(pickupDuVoucher(billet, { type: "billet", trajet: true }), null);
});

test("un hôtel n'est jamais pris pour le quai", () => {
  for (const quai of ["Saladan Pier", "Nathon pier", "Pakbara Jetty", "Port de Koh Exemple", "Quai 2", "Embarcadère principal"]) assert.ok(estLieuDEmbarquement(quai), quai);
  for (const autre of ["Lanta Cottage", "no pick up needed", "Airport arrivals", "Portofino Resort", ""]) assert.ok(!estLieuDEmbarquement(autre), autre);
});

test("le quai et l'heure de départ se demandent avec un trajet du catalogue", () => {
  const c = champsVoucherDe("billet", { trajet: true });
  for (const k of ["embarquement", "depart", "arrivee"]) assert.ok(c.includes(k), k);
});

test("Assistant : un billet de bateau n'exige ni pickup ni dépose ; l'offre changée, la règle habituelle revient", () => {
  const service = { billet: true, offre: { genre: "trajet", id: "t1" } };
  assert.deepEqual(lieuxExiges(service), { pickup: false, dropoff: false });
  assert.deepEqual(lieuxExiges({ ...service, offre: null }), { pickup: true, dropoff: true });
});

test("« À vérifier » ne réclame rien à un billet sans pickup, mais signale un lieu sans heure", () => {
  const trajet = { id: "t1", de: "Koh Lanta", vers: "Koh Phi Phi", mode: "Speedboat", depart: "08:00" };
  const r = (id, o) => ({ id, dossier_id: "d1", trajet_id: "t1", libelle: "Speedboat", statut: "confirme", date_service: "2026-12-15", personnes: {}, montant_vente: 500, heure_pickup: "", lieu_pickup: "", details: {}, ...o });
  const db = { dossiers: [{ id: "d1", ref: "INV-1", client_id: "c1" }], clients: [{ id: "c1", nom: "Essai" }], trajets: [trajet], prestations: [], partenaires: [], documents: [], reservations: [r("sans", {}), r("lieu", { lieu_pickup: "Lanta Cottage" })] };
  const controles = aVerifier(db, { aujourdhui: "2026-12-14", droits: { dossiers: true } });
  const ids = (cle) => ((controles.find((x) => x.cle === cle) || {}).elements || []).map((e) => e.id);
  assert.deepEqual(ids("services_sans_heure"), ["lieu"]);
  assert.deepEqual(ids("services_sans_lieu"), []);
});
