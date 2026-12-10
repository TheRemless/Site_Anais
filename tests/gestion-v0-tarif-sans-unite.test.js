// V-12 (audit du 02.12.2026) : un tarif importé avec « Adult price » et sans colonne d'unité facturait UN adulte pour deux au dossier.
// Le chemin entier : fichier lu, ligne préparée, import de la démo (les règles de la base), ligne de facture au choix de la prestation.
import test from "node:test";
import assert from "node:assert/strict";
import { devinerCorrespondance, preparerLignes, UNITES_IMPORT, uniteProposee, uniteDeLEntete, lireUnite } from "../src/gestion/js/import-calc.mjs";
import { ligneDepuisPrestation, quantiteParDefaut } from "../src/gestion/js/partenaires-calc.mjs";
import { totaux } from "../src/gestion/js/calc.mjs";

const ENTETES = ["Partner", "Tour", "Adult price", "Child price", "Net"];
const DONNEES = [["Rio Boats", "Douro cruise, 6 bridges", "18.50", "9", "12.50"]];
const prepare = (options = {}, entetes = ENTETES, donnees = DONNEES) => preparerLignes(donnees, devinerCorrespondance(entetes, "tarifs"), "tarifs", options);
// Ce que fait « Ajouter un service » (views/choix-prestation.mjs, qteDefaut) pour deux adultes au dossier.
const facture = (v, p = { adultes: 2, enfants: 0 }) => totaux({ lignes: [ligneDepuisPrestation({ id: "x", ...v }, null, { qte: quantiteParDefaut(v.unite, p) })] }).net;

test("V-12 : « Adult price » sans colonne d'unité, deux adultes sont facturés deux fois", () => {
  const [l] = prepare({ uniteDefaut: uniteProposee() });
  assert.deepEqual(l.erreurs, []);
  assert.equal(facture(l.valeurs), 37);
  assert.equal(facture(l.valeurs, { adultes: 3, enfants: 0 }), 55.5);
});

test("V-12, R445-04 : rien ne tranche, l'unité se demande ; sans réponse, jamais « une fois pour tout le monde »", () => {
  const [l] = prepare();
  assert.equal(l.uniteADemander, true, "l'écran n'importe pas tant que la personne n'a pas répondu");
  assert.doesNotMatch(l.resume, /par personne|per person/, "l'aperçu n'affiche pas une réponse que personne n'a donnée");
  assert.equal(prepare({ uniteDefaut: "pp" })[0].uniteADemander, undefined);
  assert.equal(prepare({}, ENTETES, [["Rio Boats", "Private boat", "300", "", ""]])[0].uniteADemander, undefined, "le nom tranche");
  assert.equal(l.valeurs.unite, "pp");
  assert.equal(l.uniteSupposee, "personne");
  assert.equal(uniteProposee(), "pp");
});

test("V-12 : la réponse de l'aperçu s'applique aux lignes sans unité, pas aux autres", () => {
  const entetes = [...ENTETES, "Unit"];
  const lignes = prepare({ uniteDefaut: "boat" }, entetes, [["Rio Boats", "Sunset boat", "300", "", "", ""], ["Rio Boats", "Walking tour", "20", "", "", "per adult"]]);
  assert.deepEqual(lignes.map((l) => l.valeurs.unite), ["boat", "ad"]);
  assert.deepEqual(lignes.map((l) => !!l.uniteSupposee), [true, false]);
  assert.equal(facture(lignes[0].valeurs), 300, "un bateau privé reste un prix de bateau");
});

test("V-12 : chaque unité proposée est une unité de la base, et l'aperçu l'écrit sur la ligne", () => {
  for (const u of UNITES_IMPORT) {
    const [l] = prepare({ uniteDefaut: u });
    assert.equal(l.valeurs.unite, u);
    assert.match(l.resume, /18\.50 (par|per) /, l.resume);
  }
  assert.equal(prepare({ uniteDefaut: "n'importe quoi" })[0].valeurs.unite, "pp");
});

test("V-12 : clients et partenaires ne reçoivent pas d'unité", () => {
  assert.equal("unite" in preparerLignes([["Costa", ""]], ["nom", "prenom"], "clients", { uniteDefaut: "pp" })[0].valeurs, false);
});

// ---- Relecture de la PR 445 (R445-03, R445-04, R445-08) ----
test("R445-04 : l'en-tête du prix dit l'unité, et « Prix par groupe » est un prix, pas la colonne Groupe", () => {
  const cas = { "Price per boat": ["boat", 3500], "Prix par groupe": ["grp", 3500], "Price per vehicle": ["veh", 3500], "Adult price": ["pp", 7000], "Prix par personne": ["pp", 7000], "Price": ["", 7000], "Price per day": ["day", 3500],
    "Day tour price": ["", 7000], "Full day price": ["", 7000], "Boat trip price": ["", 7000], "Prix pour 2 personnes": ["", 7000], "Price per boat (all persons)": ["", 7000], "Price per group of persons": ["", 7000], "Price/boat (all pax)": ["", 7000] };
  for (const [entete, [unite, total]] of Object.entries(cas)) {
    const entetes = ["Partner", "Tour", entete, "Child price", "Net price"];
    const choix = devinerCorrespondance(entetes, "tarifs");
    assert.deepEqual(choix, ["partenaire", "libelle", "prix_vente", "prix_enfant", "net"], entete);
    assert.equal(uniteDeLEntete(entete), unite, entete);
    const [l] = preparerLignes([["Rio Boats", "Sunset cruise", "3500", "", ""]], choix, "tarifs", { uniteDefaut: uniteDeLEntete(entete) });
    assert.equal(facture(l.valeurs), total, entete);
  }
  assert.deepEqual(devinerCorrespondance(["Partner", "Tour", "Group", "Price", "Basis"], "tarifs"), ["partenaire", "libelle", "groupe", "prix_vente", "unite"], "une vraie colonne Groupe le reste");
});

test("un en-tête qui nomme les personnes et le bateau ou le groupe ne décide de rien", () => {
  for (const e of ["Boat price (all persons)", "Price/boat (all pax)", "Price per car, up to 4 persons"]) assert.equal(uniteDeLEntete(e), "", e);
  assert.equal(uniteDeLEntete("Adult price"), "pp");
});

test("R445-04 : un nom qui annonce un groupe ou un privé a sa propre réponse, par groupe d'office", () => {
  const unite = (libelle, o) => prepare(o, ENTETES, [["Rio Boats", libelle, "3500", "", ""]])[0];
  for (const l of ["Private boat, 1 to 8 people", "Boat 1-8 pax", "Bateau jusqu'à 8 personnes", "Visite privée de Porto", "Charter day", "Van up to 6", "Speedboat (1-8)", "Boat up to 12 guests",
    "Longtail boat up to 6 - Hong Islands", "Speedboat up to 10 - 4 Islands", "Longtail 1-6 Hong Islands", "Longtail boat 1 to 6 half day", "Bateau jusqu'à 8 - Phi Phi", "Van up to 6 / Krabi airport", "Boat 1-8 ppl",
    "Speedboat up to 10 - Day trip", "Longtail up to 6 - Island hopping", "Longtail 1-6 - Beach tour", "Longtail up to 6 Island hopping"]) {
    assert.equal(unite(l).valeurs.unite, "grp", l);
    assert.equal(unite(l).uniteSupposee, "groupe", l);
    assert.equal(facture(unite(l).valeurs), 3500, l);
    assert.equal(facture(unite(l, { uniteGroupe: "pp", uniteDefaut: "boat" }).valeurs), 7000, `${l} : la réponse donnée l'emporte`);
  }
  for (const l of ["Douro cruise, 6 bridges", "Boat trip to the island", "Small group walking tour, max 8", "Day 1 city tour",
    "Snorkelling, 1 to 2 hours", "Kayak 1-2 h", "Trek 1 à 3 jours", "Boat trip, 1 to 3 islands", "Longtail 1-2h", "Up to 6 hours on the river", "Boat tour up to 5 km",
    "Longtail 1 to 2 hours", "Speedboat 1-2 days", "Boat 1 to 2.5 hours", "Van up to 500 m walk", "Longtail 1 to 2-hour ride", "Boat 1-3 isles"]) assert.equal(unite(l).valeurs.unite, "pp", l);
});

test("R445-08 : les façons courantes d'écrire « par personne » sont lues", () => {
  for (const u of ["p.p.", "pp", "per pax", "/pers", "pers.", "par pers.", "PAX", "per person", "par tête"]) assert.equal(lireUnite(u), "pp", u);
  assert.equal(lireUnite("n'importe quoi"), null);
});

test("R445-03 : « À vérifier » montre les tarifs sans unité déjà là, sauf une location, un transfert, un frais ou un tarif archivé", async () => {
  const { aVerifier } = await import("../src/gestion/js/a-verifier-calc.mjs");
  const t = (id, o) => ({ id, libelle: id, famille: "excursion", prix_vente: 18.5, unite: "", actif: true, ...o });
  const prestations = [t("a"), t("b", { famille: "autre" }), t("c", { unite: "pp" }), t("d", { famille: "location" }), t("e", { famille: "transfert" }), t("f", { actif: false }), t("g", { prix_vente: null }), t("h", { sur_place: true, famille: "frais" })];
  const c = aVerifier({ prestations }, { droits: { partenaires: true } }).find((x) => x.cle === "prestations_sans_unite");
  assert.deepEqual(c.elements.map((x) => x.id), ["a", "b"]);
  const { uniteManquante } = await import("../src/gestion/js/partenaires-calc.mjs");
  assert.deepEqual(prestations.filter((x) => x.actif && uniteManquante(x)).map((x) => x.id), ["a", "b"], "« Ajouter un service » suit la même règle");
  assert.equal(aVerifier({ prestations }, { droits: { partenaires: true }, reglage: { desactives: ["prestations_sans_unite"] } }).some((x) => x.cle === "prestations_sans_unite"), false, "se coupe comme les autres");
});

test("R445-12 : dans un fichier mêlé, une location, un transfert ou un frais ne suit pas la réponse des excursions", () => {
  const entetes = ["Partner", "Tour", "Family", "Adult price"];
  const lignes = (o) => preparerLignes([["Rio", "Douro cruise", "excursion", "18.50"], ["Rio", "GoPro", "rental", "500"], ["Rio", "Airport to hotel", "transfer", "45"], ["Rio", "Private airport van", "transfer", "60"], ["Rio", "Bike", "rental", "10"]], devinerCorrespondance(entetes, "tarifs"), "tarifs", { uniteDefaut: "pp", ...o });
  const sans = lignes({});
  assert.deepEqual(sans.map((l) => !!l.uniteADemander), [false, true, true, false, true], "leur question attend une réponse, « Adult price » ne la donne pas");
  assert.deepEqual(sans.map((l) => facture(l.valeurs)), [37, 500, 45, 60, 10], "et sans réponse leur prix ne se multiplie jamais");
  const une = lignes({ uniteAutres: "une_fois" });
  assert.equal(une.some((l) => l.uniteADemander), false);
  assert.deepEqual(une.map((l) => l.valeurs.unite), ["pp", "", "", "grp", ""], "compté une fois : sans unité, comme les tarifs saisis à la main");
  assert.deepEqual(lignes({ uniteAutres: "day" }).map((l) => l.valeurs.unite), ["pp", "day", "day", "grp", "day"]);
});

test("un autre fichier repose les questions sur l'unité : les réponses du précédent sont oubliées", async () => {
  const { readFileSync } = await import("node:fs");
  const vue = readFileSync(new URL("../src/gestion/js/views/import.mjs", import.meta.url), "utf8");
  assert.match(vue, /s\.uniteDefaut = s\.uniteGroupe = s\.uniteAutres = "";\s+aller\(2\);/);
});
