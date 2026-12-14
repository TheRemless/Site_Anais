// tests/gestion-atelier.test.js : l'atelier des vouchers, le modèle choisi au catalogue et les messages types de l'agence (14.12.2026).
// Données fictives seulement. Sans aucun réglage, les vouchers sortent comme avant : c'est l'instantané de gestion-vouchers-instantane.
import test, { mock } from "node:test";
import assert from "node:assert/strict";

mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T08:00:00Z") });
const { CAS, SECRET, TAXI } = await import("./aides-voucher-instantane.mjs");
const A = await import("../src/gestion/js/atelier-calc.mjs");
const V = await import("../src/gestion/js/views/voucher.mjs");
const { etat } = await import("../src/gestion/js/etat.mjs");
const O = await import("../src/gestion/js/operations-calc.mjs");
const { genresService, MODELES_GENRE } = await import("../src/gestion/js/genres-service-calc.mjs");
const VA = await import("../src/gestion/js/variables-agence-calc.mjs");
const { apercuMessage } = await import("../src/gestion/js/messages-exemple-calc.mjs");

const texte = (n) => n.textContent;
const cas = (nom) => CAS.find(([n]) => n === nom);
const rendre = (regl, r, type, prestation, contexte = {}) => V.renderVoucher({ reservation: r, prestation, type, index: 1 }, { reglages: regl, dossier: { ref: "INV-2026-099" }, client: { prenom: "Test", nom: "Client" }, resume: { total: 3600, recu: 3600 }, ...contexte });
const avec = (regl, modele, couche, portee = { type: "entreprise" }) => A.avecCouche(regl, modele, portee, couche);
const [, , BATEAU, , JOIN] = cas("secret-bateau-join-around-parc");

test("atelier : une ligne masquée disparaît, les autres restent ; « comme au départ » retire tout", () => {
  const regl = avec(SECRET, "bateau", { masques: { horaires: true, passagers: true, statut_paiement: true, merci: true } });
  const html = texte(rendre(regl, BATEAU, "bateau", JOIN));
  assert.ok(!html.includes("Number of Passengers") && !html.includes("Payment Status") && !html.includes("wonderful day"));
  assert.match(html, /Pickup Location/);
  assert.deepEqual(avec(regl, "bateau", {}).voucher, SECRET.voucher, "plus rien de l'atelier dans les réglages");
});

test("atelier : une section entièrement masquée ne laisse pas son titre", () => {
  const tout = Object.fromEntries(A.sectionsDe("bateau").find((s) => s.id === "paiement").lignes.map((l) => [l.id, true]));
  assert.ok(!texte(rendre(avec(SECRET, "bateau", { masques: tout }), BATEAU, "bateau", JOIN)).includes("PAYMENT DETAILS"));
});

test("atelier : ordre choisi, intitulé renommé dans la langue du voucher seulement", () => {
  const regl = avec(SECRET, "bateau", { ordre: { reservation: ["lieu_pickup", "heure_pickup", "nom_tour"] }, libelles: { lieu_pickup: { en: "Meet us at" } } });
  const en = texte(rendre(regl, BATEAU, "bateau", JOIN));
  assert.ok(en.indexOf("Meet us at") < en.indexOf("Pickup Time") && en.indexOf("Pickup Time") < en.indexOf("Tour Name"), en);
  assert.ok(!texte(rendre(regl, BATEAU, "bateau", JOIN, { langue: "fr" })).includes("Meet us at"));
});

test("atelier : une ligne ajoutée et un texte à soi, avec variables ; sans valeur, rien ne s'imprime", () => {
  const regl = avec(SECRET, "bateau", { ajouts: [
    { id: "x_aaaa", section: "reservation", type: "ligne", libelle: { en: "Allergies" }, texte: { en: "{champ_allergies}" } },
    { id: "x_bbbb", section: "paiement", type: "texte", texte: { en: "Please pay {prix} on arrival, {prenom}." } },
  ] });
  const sans = texte(rendre(regl, BATEAU, "bateau", JOIN));
  assert.ok(!sans.includes("Allergies"), "champ vide : la ligne ne s'imprime pas");
  assert.match(sans, /Please pay .*3'600 on arrival, Test\./);
  const avecChamp = texte(rendre(regl, { ...BATEAU, champs: { allergies: "Peanuts" } }, "bateau", JOIN));
  assert.match(avecChamp, /Allergies: Peanuts/);
});

test("atelier : genre puis partenaire par-dessus l'entreprise, chacun ne garde que ses différences", () => {
  let regl = { ...SECRET, genres_service: [{ cle: "g_abcd", nom: "Cours", base: "activite" }] };
  regl = avec(regl, "bateau", { masques: { horaires: true }, ajouts: [{ id: "x_cccc", section: "fin", type: "texte", texte: { en: "Company note" } }] });
  regl = avec(regl, "bateau", { masques: { horaires: false } }, { type: "genre", id: "g_abcd" });
  regl = avec(regl, "bateau", { libelles: { nom_tour: { en: "Outing" } } }, { type: "partenaire", id: "P9" });
  const d = A.disposition(regl, "bateau", { genre: "g_abcd", partenaire: "P9" });
  assert.equal(d.masques.horaires, false);
  assert.equal(d.libelles.nom_tour.en, "Outing");
  assert.equal(d.ajouts.length, 1, "le texte de l'entreprise suit partout");
  assert.equal(A.disposition(regl, "bateau").masques.horaires, true);
  assert.deepEqual(A.porteesReglees(regl, "bateau").map((p) => p.type).sort(), ["genre", "partenaire"]);
});

test("atelier : « around » toujours ou jamais, sur le voucher", () => {
  const prive = cas("secret-bateau-prive-sur-place");
  assert.match(texte(rendre(avec(SECRET, "bateau", { environ: "toujours" }), prive[2], "bateau", prive[4])), /around 08:00/);
  assert.ok(!texte(rendre(avec(SECRET, "bateau", { environ: "jamais" }), BATEAU, "bateau", JOIN)).includes("around"));
});

test("atelier : la confirmation de réservation se compose aussi", () => {
  const [, , r] = cas("taxi-booking-standard");
  const regl = avec(TAXI, "confirmation", { masques: { dropoff: true, attente: true }, libelles: { pickup: { en: "MEETING POINT" } }, ordre: { reservation: ["pickup", "nom"] }, ajouts: [{ id: "x_dddd", section: "reservation", type: "ligne", libelle: { en: "Car" }, texte: { en: "White van" } }, { id: "x_eeee", section: "pied", type: "texte", texte: { en: "See you soon" } }] });
  const html = texte(rendre(regl, r, "transfert", null));
  assert.ok(!html.includes("DROP OFF") && !html.includes("waiting for you"));
  assert.ok(html.indexOf("MEETING POINT") < html.indexOf("NAME"));
  assert.match(html, /CARWhite van/);
  assert.match(html, /See you soon/);
  assert.match(html, /Payment will be collected/, "les autres consignes restent");
});

// ---- Voucher déjà envoyé -------------------------------------------------------------------------------------------------------------------
const installer = (resa, regl) => {
  etat.db = { reservations: [resa], dossiers: [{ id: "D1", ref: "INV-2026-099", client_id: "C1", entite_id: "E" }], clients: [{ id: "C1", prenom: "Test", nom: "Client", entite_id: "E" }], prestations: [], trajets: [], documents: [], paiements: [], partenaires: [], reglages: regl };
  return { reservation: resa, prestation: JOIN, type: "bateau", index: 1 };
};
const envoyer = (resa, regl) => {
  const trace = V.figerVoucher(installer(resa, regl), "2026-12-02");
  return { trace, parti: { ...resa, details: { ...resa.details, envois: { client: "2026-12-02" }, voucher_fige: trace } } };
};
const RESA = { ...BATEAU, id: "R1", entite_id: "E", dossier_id: "D1", prestation_id: "P1", champs: { allergies: "Peanuts" } };

test("envoyé sans réglage : changer l'atelier ensuite ne le change pas et ne le marque pas à renvoyer", () => {
  const { trace, parti } = envoyer(RESA, SECRET);
  assert.ok(!("mise_en_page" in trace.valeurs), "rien à garder sans réglage");
  const apres = avec(SECRET, "bateau", { masques: { horaires: true, lieu_pickup: true }, libelles: { nom_tour: { en: "Outing" } } });
  try {
    const x = installer(parti, apres);
    assert.equal(V.vouchersDuDossier("D1")[0].envoi.modifie, false, "pas « à renvoyer »");
    const html = texte(V.renderVoucher(x));
    assert.match(html, /Pickup Location/);
    assert.match(html, /Tour Name/);
    assert.deepEqual(V.textesPerimes(x, apres), ["mise_en_page"], "l'écran d'envoi propose de le reprendre");
    assert.match(texte(V.renderVoucher(x, { textesAJour: true })), /Outing/);
    assert.equal(V.figerVoucher(x, "2026-12-03").valeurs.mise_en_page, undefined, "un renvoi simple garde la forme d'alors");
    assert.ok(V.figerVoucher(x, "2026-12-03", { textesAJour: true }).valeurs.mise_en_page, "un renvoi à jour prend celle d'aujourd'hui");
  } finally {
    etat.db = null;
  }
});

test("envoyé avec réglage : la mise en page part avec lui ; un champ de l'agence imprimé qui change le marque à renvoyer", () => {
  const regl = avec(SECRET, "bateau", { ajouts: [{ id: "x_ffff", section: "reservation", type: "ligne", libelle: { en: "Allergies" }, texte: { en: "{champ_allergies}" } }] });
  const { trace, parti } = envoyer(RESA, regl);
  assert.equal(trace.valeurs.mise_en_page.ajouts.length, 1);
  try {
    installer(parti, SECRET);
    const [v] = V.vouchersDuDossier("D1");
    assert.equal(v.envoi.modifie, false, "réglage retiré : toujours pas à renvoyer");
    assert.match(texte(V.renderVoucher(v)), /Allergies: Peanuts/);
    installer({ ...parti, champs: { allergies: "Shellfish" } }, SECRET);
    assert.equal(V.vouchersDuDossier("D1")[0].envoi.modifie, true);
  } finally {
    etat.db = null;
  }
});

test("parti avant qu'on garde les envois : l'image et la trace gardent la même forme, celle du départ", () => {
  const vieux = { ...RESA, details: { ...RESA.details, envois: { client: "2026-11-01" } } };
  const regl = avec(SECRET, "bateau", { masques: { horaires: true } });
  try {
    const x = installer(vieux, regl);
    assert.match(texte(V.renderVoucher(x)), /Tour Name/);
    assert.equal(V.figerVoucher(x, "2026-12-02").valeurs.mise_en_page, undefined);
    assert.ok(V.figerVoucher(x, "2026-12-02", { textesAJour: true }).valeurs.mise_en_page);
  } finally {
    etat.db = null;
  }
});

// ---- Le modèle choisi au catalogue ---------------------------------------------------------------------------------------------------------
test("modèle de voucher : réservation, puis tarif, puis genre, puis la déduction d'avant", () => {
  const taxiTour = { famille: "excursion", groupe: "Day tour", libelle: "Island Day Tour by boat" };
  const genres = genresService({ genres_service: [{ cle: "g_abcd", nom: "Tour", base: "excursion", modele: "activite" }] });
  const resa = { libelle: taxiTour.libelle, details: {} };
  assert.equal(O.typeVoucher(resa, taxiTour), "bateau", "sans réglage, rien ne change");
  const genre = { ...taxiTour, details: { genre: "g_abcd" } };
  assert.equal(O.typeVoucher(resa, genre, null, null, genres), "activite");
  assert.equal(O.typeVoucher(resa, { ...genre, details: { genre: "g_abcd", modele_voucher: "transfert" } }, null, null, genres), "transfert");
  assert.equal(O.typeVoucher({ ...resa, details: { modele_voucher: "location" } }, { ...genre, details: { modele_voucher: "transfert" } }, null, null, genres), "location");
  assert.equal(O.typeVoucher(resa, { ...taxiTour, details: { modele_voucher: "aucun" } }), null);
  assert.equal(O.typeVoucher({ ...resa, trajet_id: "T" }, null, null, null, genres), "billet", "un trajet sans choix reste un billet");
  assert.deepEqual(MODELES_GENRE, [...O.MODELES_VOUCHER, O.SANS_VOUCHER]);
});

// ---- Messages ------------------------------------------------------------------------------------------------------------------------------
test("messages : un champ vide disparaît, les coordonnées et les champs de l'agence se remplissent", () => {
  assert.equal(O.remplirGabarit("A {champ_x} B {inconnu}", {}), "A  B {inconnu}");
  const vars = O.variablesMessage({ reservation: { champs: { taille: "M" } }, client: { champs: { regime: true } }, dossier: { champs: { vol: "2026-12-10" } }, entreprise: { nom: "Agence", email: "a@exemple.test" }, langue: "en" });
  assert.equal(vars.champ_taille, "M");
  assert.equal(vars.fiche_regime, "Yes");
  assert.equal(vars.dossier_vol, "10 December 2026");
  assert.equal(vars.email, "a@exemple.test");
  assert.ok(!("adresse" in vars), "non donnée : la variable reste visible plutôt que vide");
});

test("messages : usages à soi contrôlés, aperçu rempli d'un dossier d'exemple", () => {
  assert.deepEqual(VA.usagesPerso({ usages_messages: [{ cle: "u_abcd", libelle: " Visa " }, { cle: "mauvais", libelle: "x" }, { cle: "u_abcd", libelle: "double" }] }), [{ cle: "u_abcd", libelle: "Visa" }]);
  assert.equal(VA.erreurUsage("visa", ["Visa"]), "Un usage porte déjà ce nom.");
  assert.equal(VA.erreurUsage(" "), "Donnez un nom à cet usage.");
  assert.equal(VA.erreurUsage("Visa", ["Rappel"]), null);
  const lu = apercuMessage("Hello {prenom}, {champ_niveau} {hotel}\n{adresse}", { langue: "en", reglages: { emetteur: { adresse: "1 Beach Road" } }, defs: [{ objet: "reservation", cle: "niveau", libelle: "Level", type: "texte" }] });
  assert.equal(lu, "Hello Jane, Level Hotel Example\n1 Beach Road");
  assert.deepEqual(VA.variablesInconnues("{prenom} {prenm}", VA.variablesDeLUsage("rappel")), ["prenm"]);
});
