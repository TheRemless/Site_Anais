// Lot A de l'audit du quotidien (07.12.2026) : ne rien perdre (saisie, place, provenance) et retrouver un client par son numéro.
// Données fictives seulement.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { clientCorrespond } from "../src/gestion/js/dossiers-recherche-calc.mjs";
import { origineRetenue, rangDeRetour } from "../src/gestion/js/fiche-origine.mjs";
import { brouillonEcran } from "../src/gestion/js/brouillon-ecran.mjs";

const lire = (f) => fs.readFileSync(`src/gestion/js/${f}`, "utf8");

const marc = { nom: "Marc Exemple", telephone: "+41 79 000 00 04", autres: ["marc@exemple.test", "Rue de l'Exemple 8\n1700 Ville"] };
const helene = { nom: "Hélène Exemple", telephone: "+41 79 000 00 01", autres: ["", "1204 Ville"] };

test("recherche d'un client : le numéro entier désigne une seule personne, quelle que soit l'écriture", () => {
  for (const q of ["79 000 00 04", "+41 79 000 00 04", "0790000004", "41790000004", "079 000 00 04"]) {
    assert.equal(clientCorrespond(marc, q), true, q);
    assert.equal(clientCorrespond(helene, q), false, `${q} ne désigne pas Hélène`);
  }
});

test("recherche d'un client : nom, e-mail et ville restent trouvés, accents et ordre des mots libres", () => {
  assert.equal(clientCorrespond(helene, "helene"), true);
  assert.equal(clientCorrespond(marc, "exemple marc"), true);
  assert.equal(clientCorrespond(marc, "marc@exemple.test"), true);
  assert.equal(clientCorrespond(helene, "1204"), true);
  assert.equal(clientCorrespond(marc, "marc 079 000 00 04"), true);
  assert.equal(clientCorrespond(marc, ""), true);
  assert.equal(clientCorrespond(marc, "zoé"), false);
});

test("recherche d'un client : une fiche sans téléphone ni autres champs ne casse rien", () => {
  assert.equal(clientCorrespond({ nom: "Sans Numéro" }, "numero"), true);
  assert.equal(clientCorrespond({ nom: "Sans Numéro", telephone: null }, "0790000004"), false);
});

test("la palette, le choix du client et l'écran Clients utilisent la même recherche", () => {
  assert.match(lire("coque-recherche.mjs"), /clientCorrespond/);
  assert.match(lire("coque-recherche.mjs"), /lignesTrouvees/);
  assert.match(lire("etat.mjs"), /clientCorrespond/);
  assert.match(lire("views/clients.mjs"), /clientCorrespond/);
});

const liste = { libelle: "Aujourd'hui", href: "#/", ids: ["a", "b", "c"] };
const autreListe = { libelle: "Fiche client", href: "#/client/x", ids: ["b"] };

test("provenance d'une fiche : ce que l'entrée d'historique sait déjà passe avant la dernière liste affichée", () => {
  assert.equal(origineRetenue({ memo: liste, heritee: null, verifiee: autreListe, id: "b" }), liste);
  assert.equal(origineRetenue({ memo: null, heritee: liste, verifiee: autreListe, id: "b" }), liste, "flèche précédent ou suivant");
  assert.equal(origineRetenue({ memo: null, heritee: null, verifiee: autreListe, id: "b" }), autreListe);
  assert.equal(origineRetenue({ memo: liste, heritee: liste, verifiee: null, id: "z" }), null, "une liste qui ne contient pas le dossier ne vaut rien");
  assert.equal(origineRetenue({ memo: { href: "#/" }, heritee: null, verifiee: null, id: "a" }), null, "état abîmé");
});

test("retour : les entrées du même dossier (fenêtre fermée) sont sautées", () => {
  const pile = ["#/", "#/dossier/a", "#/dossier/a", "#/dossier/a"];
  assert.equal(rangDeRetour(pile, 3, "#/"), 0);
  assert.equal(rangDeRetour(pile, 1, "#/"), 0);
  assert.equal(rangDeRetour(["#/reservations?periode=passees", "#/dossier/a"], 1, "#/reservations"), 0, "les filtres de l'adresse ne comptent pas");
  assert.equal(rangDeRetour(["#/clients", "#/dossier/a"], 1, "#/"), null, "l'écran d'avant n'est pas l'origine");
  assert.equal(rangDeRetour(["#/dossier/a"], 0, "#/"), null);
});

const memoire = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), cles: () => [...m.keys()] };
};

test("brouillon d'écran : gardé quand la saisie diffère du départ, effacé quand elle y revient", () => {
  const s = memoire();
  const b = brouillonEcran("nouveau:u1:e1:", "", () => s);
  const depart = { nom: "", lignes: [] };
  assert.equal(b.lire(), null);
  b.garder({ nom: "Jean", lignes: [] }, depart);
  assert.deepEqual(b.lire(), { nom: "Jean", lignes: [] });
  assert.ok(s.cles()[0].startsWith("gestion-brouillon:"), "effacé à la déconnexion par purgerBrouillons");
  b.garder({ nom: "", lignes: [] }, depart);
  assert.equal(b.lire(), null);
});

test("brouillon d'écran : une autre personne, une autre entreprise ou une autre demande collée ne le reprend pas", () => {
  const s = memoire();
  brouillonEcran("nouveau:u1:e1:?demande=1", "demande A", () => s).garder({ nom: "A" }, { nom: "" });
  assert.equal(brouillonEcran("nouveau:u2:e1:?demande=1", "demande A", () => s).lire(), null);
  assert.equal(brouillonEcran("nouveau:u1:e2:?demande=1", "demande A", () => s).lire(), null);
  assert.equal(brouillonEcran("nouveau:u1:e1:?demande=1", "demande B", () => s).lire(), null);
  assert.deepEqual(brouillonEcran("nouveau:u1:e1:?demande=1", "demande A", () => s).lire(), { nom: "A" });
});

test("brouillon d'écran : un stockage refusé ou abîmé ne casse pas l'écran", () => {
  const refuse = () => {
    throw new Error("SecurityError");
  };
  const b = brouillonEcran("x", "", refuse);
  assert.equal(b.lire(), null);
  b.garder({ a: 1 }, { a: 0 });
  b.oublier();
  const s = memoire();
  s.setItem("gestion-brouillon:ecran:x", "{pas du json");
  assert.equal(brouillonEcran("x", "", () => s).lire(), null);
});

test("recherche d'un client : trois ou quatre chiffres isolés retrouvent le numéro, sans rouvrir la recherche morceau par morceau", () => {
  const thai = { nom: "Somchai Exemple", telephone: "+66812345678" };
  for (const q of ["5678", "812", "somchai 5678"]) assert.equal(clientCorrespond(thai, q), true, q);
  assert.equal(clientCorrespond(thai, "9999"), false);
  assert.equal(clientCorrespond(helene, "79 000 00 04"), false);
  assert.equal(clientCorrespond(helene, "000 00 04"), false);
});

test("Nouveau dossier : le brouillon est suspendu pendant l'envoi, aux deux écrans", () => {
  for (const f of ["views/dossiers.mjs", "views/nouveau-excursions.mjs"]) {
    assert.match(lire(f), /suspendreBrouillon\(\);/, f);
    assert.match(lire(f), /reprendreLaGarde\(\)/, f);
  }
  assert.match(lire("views/dossiers.mjs"), /if \(clientCree\) selClient\.choisirId\(clientCree\);/);
});
