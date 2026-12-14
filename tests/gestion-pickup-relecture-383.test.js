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
// Des textes de voucher réglés pour Secret le temps d'un essai : les réglages enregistrés de l'entreprise, relus à chaque changement d'entreprise.
async function avecTextes(textes, fn) {
  const id = E.etat.brut.entites.find((e) => e.slug === "excursions").id;
  const regl = E.etat.brut.reglages[id];
  const avant = regl.voucher;
  regl.voucher = { ...(avant || {}), textes: { ...((avant && avant.textes) || {}), ...textes } };
  try {
    return await fn();
  } finally {
    regl.voucher = avant;
  }
}

// ---- R383-09 ----
test("R383-09 : privé et partagé se lisent sur des mots entiers, jamais « non-private », « not private », « Privilege » ni « non-shared »", () => {
  const prive = (libelle) => O.estPrive({ groupe: "", libelle }, null);
  for (const l of ["Private charter", "PRIVATE longtail", "Excursion privée", "Tour privé", "Bateau privatisé", "Privatisation Koh Exemple", "Transfert privatif", "Bateau privative", "Chartered longtail", "PrivateTour", "Charter", "Semi-private tour"]) assert.equal(prive(l), true, l);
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

// ---- R383-02 ----
test("R383-02 : sans lieu de ramassage, ou au quai, l'heure reste ferme (billet compris)", async () => {
  const sans = await rendre("excursions", "billet_partage_sans_pickup");
  assert.ok(!autour(sans), JSON.stringify(lignesPickup(sans)));
  // Billet sans lieu de pickup (14.12.2026) : aucune ligne pickup.
  assert.ok(!sans.voucher.some((l) => l.startsWith("Hotel Pickup")), sans.voucher.join(" | "));
  for (const quai of ["Saladan Pier", "Quai de Koh Exemple", "Exemple Jetty", "Port de Koh Exemple"]) {
    const r = await rendre("excursions", "billet_partage_pickup", { lieu_pickup: quai });
    assert.ok(!autour(r), `${quai} : ${JSON.stringify(lignesPickup(r))}`);
  }
  const tourSansLieu = await rendre("excursions", "tour_bateau", { lieu_pickup: "" });
  assert.ok(!autour(tourSansLieu), "sans lieu saisi sur la réservation, rien d'approximatif");
  assert.equal(O.ramassagePartage({ type: "bateau", prestation: { groupe: "Join tour" }, reservation: { lieu_pickup: "  " } }), false);
});

// ---- R383-01 ----
test("R383-01 : un billet n'est partagé que par le mode de son trajet du catalogue ; privé ou hors catalogue, l'heure reste ferme", async () => {
  const partage = await rendre("excursions", "billet_partage_pickup");
  assert.ok(partage.voucher.includes(`Hotel Pickup: ${HOTEL} at around 08:00`), partage.voucher.join(" | "));
  for (const cas of ["billet_prive", "combine_prive"]) {
    const r = await rendre("excursions", cas);
    assert.ok(!autour(r), `${cas} : ${JSON.stringify(lignesPickup(r))}`);
  }
  // Hors catalogue : ni trajet ni champ « Shared / Private » sur un billet, on ne devine pas sur le titre.
  const hors = await rendre("excursions", "tour_bateau", { prestation_id: null, libelle: "Speedboat to Koh Exemple" });
  assert.equal(hors.type, "billet");
  assert.ok(!autour(hors), JSON.stringify(lignesPickup(hors)));
  const charter = await rendre("excursions", "tour_bateau", { details: { modele_voucher: "billet" } });
  assert.equal(charter.type, "billet");
  assert.ok(!autour(charter), "un tour forcé en billet sans trajet : heure ferme");
});

// ---- R383-04 ----
test("R383-04 : sous la Booking confirmation de Secret (taxi indépendant), le message garde l'heure ferme comme l'image", async () => {
  for (const extra of [{ paye_sur_place: true, partenaire_id: null }, { paye_sur_place: true, partenaire_id: null, trajet_id: null, libelle: "Shared minivan transfer to Ville Exemple" }]) {
    const r = await rendre("excursions", "transfert_partage", extra);
    assert.ok(r.voucher.includes("PICK UP TIME"), "c'est bien la Booking confirmation");
    assert.ok(!autour(r), JSON.stringify(lignesPickup(r)));
  }
});

// ---- R383-05 ----
test("R383-05 : le modèle « activité » propose le type de tour, une activité privée sans « private » dans son nom revient à l'heure ferme", async () => {
  assert.ok(O.CHAMPS_VOUCHER.activite.includes("type_tour"));
  const prive = await rendre("excursions", "tour_bateau", { prestation_id: null, libelle: "Cooking class", details: { modele_voucher: "activite", type_tour: "prive" } });
  assert.equal(prive.type, "activite");
  assert.ok(!autour(prive), JSON.stringify(lignesPickup(prive)));
});

// ---- R383-07 ----
test("R383-07 : le mot réglable dans Réglages > Vouchers vaut aussi pour le message", async () => {
  await avecTextes({ environ: "approx." }, async () => {
    const r = await rendre("excursions", "tour_bateau");
    assert.ok(r.voucher.includes("Pickup Time: approx. 08:00"), r.voucher.join(" | "));
    assert.match(r.message, /Your pickup will be approx\. 08:00 at Test Beach Hotel\./);
    assert.doesNotMatch(r.message, /around/);
  });
  assert.equal(M.lignePickup({ heure: "08:00", lieu: "" }, { partage: true, mot: "approx." }), `Your pickup will be approx. 08:00. ${PHRASE}`);
});

// ---- R383-08 ----
test("R383-08 : la phrase sur le chauffeur se règle comme les autres textes, la phrase de Jérémy par défaut", async () => {
  assert.equal(T.DEFAUTS_TEXTES.phrase_ramassage, PHRASE, "mot pour mot");
  assert.equal(M.PHRASE_RAMASSAGE, PHRASE);
  await avecTextes({ phrase_ramassage: "Other guests share the ride." }, async () => {
    const r = await rendre("excursions", "tour_bateau");
    assert.match(r.message, /Your pickup will be around 08:00 at Test Beach Hotel\. Other guests share the ride\./);
  });
});

// ---- R383-12 ----
test("R383-12 : « around » seulement devant une heure HH:MM ; espaces, « around 07:15 », plage ou « TBC » restent tels quels", async () => {
  const cas = [["   ", "Pickup Time:"], ["around 07:15", "Pickup Time: around 07:15"], ["07:15 - 07:30", "Pickup Time: 07:15 - 07:30"], ["TBC", "Pickup Time: TBC"], ["7:15", "Pickup Time: around 7:15"], ["08:00:00", "Pickup Time: around 08:00:00"]];
  for (const [heure, attendu] of cas) {
    const r = await rendre("excursions", "tour_bateau", { heure_pickup: heure });
    assert.ok(r.voucher.includes(attendu), `${JSON.stringify(heure)} : ${r.voucher.filter((l) => l.startsWith("Pickup Time")).join(" | ")}`);
    assert.doesNotMatch(r.message, /around around/);
  }
  assert.equal(M.lignePickup({ heure: "TBC", lieu: "" }, { partage: true }), "Your pickup will be at TBC.");
  assert.equal(M.heureAutour("around 07:15", true), "around 07:15");
  assert.equal(M.heureAutour("07:15", false), "07:15");
});

// ---- R383-10 ----
// Chaque cas par le vrai message (messageClientVoucher) et le vrai voucher. Secret : around seulement pour le tour, le transfert partagé et le
// billet partagé avec pickup. ZTP et Taxi : jamais.
const ATTENDU_SECRET = {
  tour_bateau: true,
  transfert_partage: true,
  transfert_prive: false,
  billet_partage_pickup: true,
  billet_partage_sans_pickup: false,
  billet_prive: false,
  combine_prive: false,
};
test("R383-10 : la matrice par le vrai message et le vrai voucher, Secret, ZTP et Taxi", async () => {
  for (const cas of CAS) {
    const r = await rendre("excursions", cas);
    assert.equal(autour(r), ATTENDU_SECRET[cas], `Secret ${cas} : ${JSON.stringify(lignesPickup(r))}`);
    if (ATTENDU_SECRET[cas]) {
      assert.ok(r.message.includes(PHRASE), `Secret ${cas} : la phrase de Jérémy mot pour mot`);
      assert.ok(r.voucher.some((l) => /around 08:00/.test(l)), `Secret ${cas} : la ligne du voucher dit la même chose`);
    } else assert.ok(!r.message.includes(PHRASE));
    for (const slug of ["agence", "taxi"]) {
      const z = await rendre(slug, cas);
      assert.ok(!autour(z), `${slug} ${cas} : ${JSON.stringify(lignesPickup(z))}`);
    }
  }
});

// ---- R383-11 ----
test("R383-11 : la consigne de hall dit « a few minutes », comme le message (Jérémy, 29.11.2026)", async () => {
  assert.equal(T.DEFAUTS_TEXTES.lobby, "Please be ready in your hotel lobby a few minutes before the pickup time, with this voucher and your passport or ID.");
  // Billet avec un lieu de pickup et sans point d'embarquement : la consigne de hall s'imprime.
  const r = await rendre("excursions", "tour_bateau", { prestation_id: null, libelle: "Speedboat to Koh Exemple" });
  assert.equal(r.type, "billet");
  assert.ok(r.voucher.some((l) => /hotel lobby a few minutes before/.test(l)), r.voucher.join(" | "));
  assert.ok(!r.voucher.some((l) => /15 minutes/.test(l)));
});
