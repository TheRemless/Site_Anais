// tests/gestion-liste-filtrable.test.js : le calcul commun des listes filtrables (recherche, puces, mois, filtres libres, comptes, totaux).
import test from "node:test";
import assert from "node:assert/strict";
import { filtrer, comptes, etatVide, filtresActifs, moisDesLignes, somme, parMois } from "../src/gestion/js/liste-filtrable-calc.mjs";

const lignes = [
  { id: 1, date: "2026-11-03", nom: "Élodie Martin", statut: "paye", montant: 100.1, par: "A" },
  { id: 2, date: "2026-11-18", nom: "Sara Conti", statut: "du", montant: 200.2, par: "B" },
  { id: 3, date: "2026-10-27", nom: "Sara Conti", statut: "du", montant: 50, par: "A" },
  { id: 4, date: "2026-12-01", nom: "Tom Becker", statut: "paye", montant: 0, par: "B" },
];
const def = {
  texte: (l) => `${l.nom} ${l.par}`,
  puces: [{ valeur: "paye", test: (l) => l.statut === "paye" }, { valeur: "du", test: (l) => l.statut === "du" }],
  date: (l) => l.date,
  extras: [{ cle: "par", test: (l, v) => l.par === v }],
};
const ids = (etat) => filtrer(lignes, def, { ...etatVide(def), ...etat }).map((l) => l.id);

test("recherche sans accents, mots dans le désordre, puce, mois et choix libre se cumulent", () => {
  assert.deepEqual(ids({}), [1, 2, 3, 4]);
  assert.deepEqual(ids({ recherche: "ELODIE" }), [1]);
  assert.deepEqual(ids({ recherche: "conti sara" }), [2, 3]);
  assert.deepEqual(ids({ recherche: "conti", puce: "du", mois: "2026-11" }), [2]);
  assert.deepEqual(ids({ extras: { par: "A" } }), [1, 3]);
  assert.deepEqual(ids({ recherche: "zzz" }), []);
});

test("le compte d'un choix est ce qu'il montrerait, les autres filtres restant ce qu'ils sont", () => {
  const etat = { ...etatVide(def), recherche: "sara", mois: "2026-11" };
  const c = comptes(lignes, def, etat, { par: ["A", "B"] });
  assert.equal(c.puces[""], 1);
  assert.equal(c.puces.du, 1);
  assert.equal(c.puces.paye, 0);
  assert.equal(c.mois[""], 2);
  assert.equal(c.mois["2026-11"], 1);
  assert.equal(c.mois["2026-10"], 1);
  assert.equal(c.mois["2026-12"], 0);
  assert.equal(c.extras.par.B, 1);
  // chaque compte égale la longueur de la liste qu'il ouvrirait
  for (const p of def.puces) assert.equal(c.puces[p.valeur], filtrer(lignes, def, { ...etat, puce: p.valeur }).length);
});

test("les mois, plus récent d'abord", () => {
  assert.deepEqual(moisDesLignes(lignes, def.date), ["2026-12", "2026-11", "2026-10"]);
});

test("filtres actifs : seulement ce qui s'écarte du départ", () => {
  assert.equal(filtresActifs(etatVide(def)), false);
  assert.equal(filtresActifs({ ...etatVide(def), recherche: "  " }), false);
  assert.equal(filtresActifs({ ...etatVide(def), mois: "2026-11" }), true);
  assert.equal(filtresActifs({ ...etatVide(def), extras: { par: "A" } }), true);
});

test("la somme est au centime et celle des mois égale celle de la liste", () => {
  assert.equal(somme(lignes, (l) => l.montant), 350.3);
  const mois = parMois(lignes, def.date, (l) => ({ total: somme(l, (x) => x.montant) }));
  assert.deepEqual(mois.map((m) => m.mois), ["2026-12", "2026-11", "2026-10"]);
  assert.equal(Math.round(mois.reduce((s, m) => s + m.total, 0) * 100) / 100, somme(lignes, (l) => l.montant));
  assert.equal(mois.reduce((s, m) => s + m.n, 0), lignes.length);
});

// Factures pour la fiduciaire : recherche et tri des factures émises.
import { rechercherFactures as filtrerFactures, trierFactures } from "../src/gestion/js/fiduciaire-liste-calc.mjs";
const factures = [
  { id: 1, numero: "COM-2026-0003", destinataire: { nom: "Élan Tours" }, date_facture: "2026-11-20", montant: 250, devise: "THB", envoyee_le: null },
  { id: 2, numero: "COM-2026-0001", destinataire: { nom: "Blue Pier" }, date_facture: "2026-10-05", montant: 1000, devise: "THB", envoyee_le: "2026-10-06" },
  { id: 3, numero: "CN-2026-0001", destinataire: { nom: "Élan Tours" }, date_facture: "2026-11-25", montant: -100, devise: "THB", envoyee_le: null },
];
test("factures : recherche sans accents, par numéro, destinataire ou date, avec mois et envoi", () => {
  const ids = (f) => filtrerFactures(factures, f).map((x) => x.id);
  assert.deepEqual(ids({}), [1, 2, 3]);
  assert.deepEqual(ids({ recherche: "elan" }), [1, 3]);
  assert.deepEqual(ids({ recherche: "cn 0001" }), [3]);
  assert.deepEqual(ids({ recherche: "2026-10" }), [2]);
  assert.deepEqual(ids({ recherche: "elan", envoyee: "non", mois: "2026-11" }), [1, 3]);
  assert.deepEqual(ids({ envoyee: "oui" }), [2]);
  assert.deepEqual(ids({ recherche: "zzz" }), []);
});
test("factures : tri sur chaque colonne, ordre d'origine sans clé, égalités stables", () => {
  const ids = (t) => trierFactures(factures, t).map((x) => x.id);
  assert.deepEqual(ids({}), [1, 2, 3]);
  assert.deepEqual(ids({ cle: "date", sens: -1 }), [3, 1, 2]);
  assert.deepEqual(ids({ cle: "numero", sens: 1 }), [3, 2, 1]);
  assert.deepEqual(ids({ cle: "montant", sens: -1 }), [2, 1, 3]);
  assert.deepEqual(ids({ cle: "destinataire", sens: 1 }), [2, 1, 3]);
  // le tri ne modifie pas la liste d'origine
  assert.deepEqual(factures.map((x) => x.id), [1, 2, 3]);
});

// Relevés par partenaire : recherche, puces d'état et tri.
import { filtrerReleves, trierReleves, puceDuReleve, PUCES_RELEVES } from "../src/gestion/js/releves-liste-calc.mjs";
const rel = (cle, nom, code, solde, services = 1, lignes = []) => ({ cle, nom, etat: { code }, totaux: { solde, part: solde / 2, services }, lignes });
const releves = [
  rel("a", "Blue Pier", "envoye", 100, 2, [{ libelle: "Speedboat Phi Phi", client: "Élodie Martin" }]),
  rel("b", "Élan Tours", "a_preparer", -50, 1),
  rel("c", "Coral Kayak", "modifie", 300, 3),
  rel("d", "Dune Taxi", "perime", 0, 1),
  rel("", "", "sans_partenaire", 10, 1),
];
test("relevés : chaque relevé est dans une seule puce, la somme des puces égale le mois", () => {
  const n = PUCES_RELEVES.map((p) => filtrerReleves(releves, { puce: p }).length);
  assert.equal(n.reduce((a, b) => a + b, 0), releves.length);
  assert.equal(puceDuReleve(releves[3]), "a_preparer");
  assert.equal(puceDuReleve(releves[4]), "a_revoir");
});
test("relevés : recherche par partenaire, service ou client, sans accents", () => {
  const cles = (q) => filtrerReleves(releves, { recherche: q }).map((r) => r.cle);
  assert.deepEqual(cles("elan"), ["b"]);
  assert.deepEqual(cles("speedboat elodie"), ["a"]);
  assert.deepEqual(cles("zzz"), []);
  assert.deepEqual(filtrerReleves(releves, { recherche: "pier", puce: "envoyes" }).map((r) => r.cle), ["a"]);
  assert.deepEqual(filtrerReleves(releves, { recherche: "pier", puce: "a_preparer" }), []);
});
test("relevés : tri, « sans prestataire » toujours en bas", () => {
  const cles = (t) => trierReleves(releves, t).map((r) => r.cle);
  assert.deepEqual(cles({ cle: "solde", sens: -1 }), ["c", "a", "d", "b", ""]);
  assert.deepEqual(cles({ cle: "nom", sens: 1 }), ["a", "c", "d", "b", ""]);
  assert.deepEqual(cles({ cle: "services", sens: 1 }), ["b", "d", "a", "c", ""]);
  assert.deepEqual(cles({}), ["a", "b", "c", "d", ""]);
});

test("tri décroissant : les valeurs vides restent à la fin, comme en croissant", () => {
  const sans = [...factures, { id: 4, numero: "COM-2026-0004", destinataire: { nom: "Zed" }, date_facture: null, montant: 5, devise: "THB" }];
  assert.deepEqual(trierFactures(sans, { cle: "date", sens: -1 }).map((x) => x.id), [3, 1, 2, 4]);
  assert.deepEqual(trierFactures(sans, { cle: "date", sens: 1 }).map((x) => x.id), [2, 1, 3, 4]);
  const r2 = [...releves, rel("e", "Eco", "envoye", null)];
  assert.deepEqual(trierReleves(r2, { cle: "solde", sens: -1 }).map((r) => r.cle), ["c", "a", "d", "b", "e", ""]);
});

test("durées de trajet : « 1 h 30 » vaut 90 minutes, sans durée lisible la ligne reste en bas", async () => {
  const { minutesDeDuree } = await import("../src/gestion/js/liste-filtrable-calc.mjs");
  assert.deepEqual(["1 h", "1 h 30", "45 min", "2h30", "3 h", "", "—", null].map(minutesDeDuree), [60, 90, 45, 150, 180, null, null, null]);
  assert.deepEqual(["1.5 h", "1,5 hrs", "1 hour 30", "30 minutes", "environ 2 h", "12"].map(minutesDeDuree), [90, 90, 90, 30, null, 12]);
});
