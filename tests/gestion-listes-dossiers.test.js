// Liste des dossiers (refonte, D13 et D16) : recherche par mots, téléphone et hôtel, totaux du pied de liste, voisins du panneau.
import test from "node:test";
import assert from "node:assert/strict";
import { motsRecherche, fondDeRecherche, dossierCorrespond } from "../src/gestion/js/dossiers-recherche-calc.mjs";
import { totauxListe, voisinDansListe } from "../src/gestion/js/dossiers-liste-calc.mjs";
import { demandesPourPalette } from "../src/gestion/js/palette-demandes-calc.mjs";

const fond = fondDeRecherche({
  nom: "Élodie Test-Martin", ref: "EX-2026-0136", pays: "Thaïlande", bandeau: "KOH LANTA - mars 2027",
  services: ["Discover Scuba Diving, two dives", "4 Islands by longtail"], hotels: ["Baiyok Hotel", "Pier 3"], telephones: ["+41 79 123 45 67"],
});
const trouve = (q) => dossierCorrespond(fond, motsRecherche(q));

test("recherche : les mots se retrouvent dans n'importe quel ordre, sans accents ni majuscules", () => {
  assert.ok(trouve("elodie scuba"));
  assert.ok(trouve("scuba ELODIE"));
  assert.ok(trouve("longtail baiyok martin"));
  assert.ok(trouve("thailande 0136"));
  assert.ok(!trouve("elodie plongee"));
});

test("recherche : un mot absent écarte le dossier, une recherche vide les garde tous", () => {
  assert.ok(!trouve("elodie zzz"));
  assert.ok(trouve(""));
  assert.ok(trouve("   "));
});

test("recherche : le téléphone se trouve par ses chiffres, écrit comme on veut", () => {
  assert.ok(trouve("79 123"));
  assert.ok(trouve("+41 79 123 45 67"));
  assert.ok(trouve("0791234567"));
  assert.ok(trouve("079 123"));
  assert.ok(trouve("34567 elodie"));
  assert.ok(trouve("+41"));
  assert.ok(trouve("elodie +41 79"));
  assert.ok(!trouve("+33"));
  assert.ok(!trouve("79 999"));
  assert.ok(!trouve("+33 6 12"));
});

test("recherche : deux chiffres seuls ne cherchent pas dans les téléphones (trop de faux résultats)", () => {
  assert.ok(!trouve("45"));
  // Un bout de référence à quatre chiffres ne remonte pas les clients dont le téléphone le contient.
  const autre = fondDeRecherche({ nom: "Paul Test", ref: "EX-2026-0999", telephones: ["+41 79 136 45 67"] });
  assert.ok(!dossierCorrespond(autre, motsRecherche("0136")));
  assert.ok(!dossierCorrespond(autre, motsRecherche("2026 0136")));
  assert.ok(dossierCorrespond(autre, motsRecherche("136 45 67")));
});

test("recherche : un dossier sans téléphone ni hôtel ne plante pas et ne répond que par ses mots", () => {
  const nu = fondDeRecherche({ nom: "Marc Dupont", ref: "AG-1" });
  assert.ok(dossierCorrespond(nu, motsRecherche("dupont marc")));
  assert.ok(!dossierCorrespond(nu, motsRecherche("079 123")));
});

test("pied de liste : les totaux se font par devise, jamais additionnés entre devises", () => {
  const lignes = [
    { statut: "acompte", devise: "THB", total: 1000, reste: 400 },
    { statut: "solde", devise: "THB", total: 2000, reste: 0 },
    { statut: "accepte", devise: "CHF", total: 300.5, reste: 300.5 },
  ];
  const t = totauxListe(lignes);
  assert.deepEqual(t.find((x) => x.devise === "THB"), { devise: "THB", total: 3000, reste: 400, dossiers: 2 });
  assert.deepEqual(t.find((x) => x.devise === "CHF"), { devise: "CHF", total: 300.5, reste: 300.5, dossiers: 1 });
});

test("pied de liste : un dossier annulé ou sans suite ne compte pas dans les sommes, un reste négatif non plus", () => {
  const t = totauxListe([
    { statut: "annule", devise: "THB", total: 5000, reste: 5000 },
    { statut: "sans_suite", devise: "THB", total: 800, reste: 800 },
    { statut: "solde", devise: "THB", total: 100, reste: -20 },
    { statut: "brouillon", devise: "THB", total: 0, reste: 0 },
  ]);
  assert.deepEqual(t, [{ devise: "THB", total: 100, reste: 0, dossiers: 1 }]);
  assert.deepEqual(totauxListe([]), []);
});

test("pied de liste : les centimes ne dérivent pas", () => {
  const t = totauxListe([0.1, 0.2, 0.3].map((total) => ({ statut: "accepte", devise: "EUR", total, reste: total })));
  assert.equal(t[0].total, 0.6);
  assert.equal(t[0].reste, 0.6);
});

test("panneau : précédent et suivant suivent la liste affichée et s'arrêtent aux bouts", () => {
  const ids = ["a", "b", "c"];
  assert.equal(voisinDansListe(ids, "b", 1), "c");
  assert.equal(voisinDansListe(ids, "b", -1), "a");
  assert.equal(voisinDansListe(ids, "a", -1), null);
  assert.equal(voisinDansListe(ids, "c", 1), null);
  assert.equal(voisinDansListe(ids, "absent", 1), null);
  assert.equal(voisinDansListe([], "a", 1), null);
});

test("palette : les demandes du site se trouvent par nom, produit ou téléphone, les « à traiter » d'abord", () => {
  const demandes = [
    { id: "1", nom: "Ana Test", produit: "4 Islands", statut: "confirmee", created_at: "2026-12-03", telephone: "+66 81 000 11 22" },
    { id: "2", nom: "Ana Autre", produit: "Koh Ha", statut: "nouvelle", created_at: "2026-12-01" },
    { id: "3", nom: "Paul Test", produit: "4 Islands", statut: "nouvelle", created_at: "2026-12-05" },
  ];
  const ids = (q) => demandesPourPalette(demandes, motsRecherche(q)).map((d) => d.id);
  assert.deepEqual(ids("ana"), ["2", "1"]);
  assert.deepEqual(ids("islands test"), ["3", "1"]);
  assert.deepEqual(ids("81 000"), ["1"]);
  assert.deepEqual(ids(""), []);
  assert.deepEqual(demandesPourPalette(null, ["x"]), []);
});
