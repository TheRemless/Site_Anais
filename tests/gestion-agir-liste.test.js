// Audit argent du 07.12.2026, lot « Agir depuis la liste » (08.12.2026) : l'échéance d'À encaisser et les listes derrière les chiffres de
// « Toutes les entreprises ». Les dates sont fixes : rien ne dépend du jour où l'essai tourne.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { echeanceClient } from "../src/gestion/js/messages-calc.mjs";
import { analyserLocal, faitsLocal } from "../src/gestion/js/analyses.mjs";
import { lignesGroupe, partDuClassement } from "../src/gestion/js/groupe.mjs";

const AGENCE = { fonctionnement: "sur_mesure", devise: "CHF", conditions: { acompte_pct: 50, delai_jours: 10, solde_jours: 30 } };
const resume = (dossier, plus = {}) => ({ dossier: { id: "d", ...dossier }, total: 1000, recu: 0, pct: 50, ...plus });

test("échéance : l'acompte tant qu'il n'est pas couvert, puis le solde, et le solde d'abord quand sa date tombe avant", () => {
  const loin = { accepte_le: "2026-01-01", date_depart: "2026-06-30" };
  assert.deepEqual(echeanceClient(resume(loin), AGENCE), { date: "2026-01-11", nature: "acompte" });
  assert.deepEqual(echeanceClient(resume(loin, { recu: 500 }), AGENCE), { date: "2026-05-31", nature: "solde" });
  // Départ proche : tout est dû avant que l'acompte le soit.
  assert.deepEqual(echeanceClient(resume({ accepte_le: "2026-01-01", date_depart: "2026-02-05" }), AGENCE), { date: "2026-01-06", nature: "solde" });
  // Sans départ ni acceptation : aucune date inventée.
  assert.equal(echeanceClient(resume({}), AGENCE), null);
});

test("échéance : les excursions se règlent au plus tard le jour du premier service", () => {
  const secret = { ...AGENCE, fonctionnement: "excursions" };
  assert.deepEqual(echeanceClient(resume({ accepte_le: "2026-01-01" }), secret, { depart: "2026-03-04" }), { date: "2026-03-04", nature: "service" });
  assert.equal(echeanceClient(resume({}), secret), null);
});

// Un jeu avec ce qui trompe : un dossier annulé, un devis sans réponse, un écart soldé, une autre devise, deux fiches clients du même nom.
const jour = "2026-03-31";
const ligne = (montant) => ({ id: `l${montant}`, designation: "Service", qte: 1, unite: montant });
const doc = (id, dossier_id, type, date_emission, montant, devise = "CHF") => ({ id, dossier_id, type, date_emission, created_at: `${date_emission}T00:00:00Z`, contenu: { devise, lignes: [ligne(montant)] } });
const base = {
  reglages: { devise: "CHF" },
  profils: [],
  clients: [{ id: "c1", prenom: "Alex", nom: "Doublon" }, { id: "c2", prenom: "Alex", nom: "Doublon" }, { id: "c3", prenom: "Sam", nom: "Seul" }],
  dossiers: [
    { id: "d1", ref: "A", client_id: "c1", accepte_le: "2026-02-01", pays: "Thaïlande" },
    { id: "d2", ref: "B", client_id: "c2", accepte_le: "2026-02-02" },
    { id: "d3", ref: "C", client_id: "c3", accepte_le: "2026-02-03", annule: true },
    { id: "d4", ref: "D", client_id: "c3" },
    { id: "d5", ref: "E", client_id: "c1", accepte_le: "2026-03-05", pays: "Thaïlande" },
  ],
  documents: [doc("f1", "d1", "facture", "2026-02-10", 900), doc("f2", "d2", "facture", "2026-02-11", 400), doc("f3", "d3", "facture", "2026-02-12", 700), doc("v4", "d4", "devis", "2026-02-13", 250), doc("f5", "d5", "facture", "2026-03-06", 100, "EUR")],
  paiements: [{ id: "p1", dossier_id: "d1", date: "2026-02-15", montant: 300, type: "acompte" }, { id: "p2", dossier_id: "d1", date: "2026-02-20", montant: 12, type: "ecart" }, { id: "p3", dossier_id: "d2", date: "2026-02-21", montant: 400, type: "solde" }],
};
const periode = { du: "2026-01-01", au: jour, jour };
const faits = faitsLocal(base, { debut: periode.du, fin: periode.au, jour, nets: false });
const chiffres = analyserLocal(base, periode.du, periode.au, jour);
const parDevise = (lignes) => Object.fromEntries([...lignes.reduce((m, l) => m.set(l.devise, Math.round(((m.get(l.devise) || 0) + Number(l.montant)) * 100) / 100), new Map())].sort());

test("vue d'ensemble : la somme de chaque liste est le chiffre, devise par devise", () => {
  const liste = (mesure) => parDevise(lignesGroupe(mesure, faits, { ...periode, mode: "sur_mesure" }));
  assert.deepEqual(liste("facture"), parDevise(chiffres.facture_par_mois));
  assert.deepEqual(liste("encaisse"), parDevise(chiffres.encaisse_par_mois));
  assert.deepEqual(liste("ecarts"), parDevise(chiffres.ecart_par_mois));
  assert.deepEqual(liste("impayes"), parDevise(chiffres.impayes));
  assert.deepEqual(liste("pipeline"), parDevise(chiffres.pipeline));
  assert.equal(lignesGroupe("vendu", faits, { ...periode, mode: "sur_mesure" }).length, chiffres.activite.dossiers);
  assert.equal(lignesGroupe("devis", faits, { ...periode, mode: "sur_mesure" }).length, chiffres.devis.emis);
});

test("vue d'ensemble : ni facture en Taxi, ni devis hors de l'agence", () => {
  for (const mesure of ["facture", "impayes"]) assert.deepEqual(lignesGroupe(mesure, faits, { ...periode, mode: "taxi" }), []);
  for (const mesure of ["pipeline", "devis"]) assert.deepEqual(lignesGroupe(mesure, faits, { ...periode, mode: "excursions" }), []);
});

test("meilleurs clients : seuls les rangs de la barre comptent, l'autre fiche du même nom se montre à part", () => {
  const lignes = lignesGroupe("vendu", faits, { ...periode, mode: "sur_mesure", filtre: { client: "Alex Doublon" } });
  assert.equal(lignes.length, 3);
  // La barre n'a additionné que la fiche c1 en francs : ni l'homonyme, ni le dossier en euros.
  const { comptees, autres } = partDuClassement(lignes, [{ devise: "CHF", montant: 900, nombre: 1 }]);
  assert.deepEqual(comptees.map((l) => l.ref), ["A"]);
  assert.deepEqual(autres.map((l) => l.ref).sort(), ["B", "E"]);
  assert.equal(partDuClassement(lignes, null).comptees.length, 3);
});

test("destinations : le filtre par pays reprend les dossiers de la barre", () => {
  const lignes = lignesGroupe("vendu", faits, { ...periode, mode: "sur_mesure", filtre: { pays: "Thaïlande" } });
  assert.deepEqual(lignes.map((l) => l.ref).sort(), ["A", "E"]);
});

test("commissions de Taxi : les gestes des lignes réutilisent les feuilles existantes, sans nouvelle écriture", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/commissions.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(vue, /enregistrerLie|modifier\(|inserer\(/, "aucune écriture propre à cet écran");
  assert.match(vue, /gestesSeuls: true/);
  // La note de retour d'À encaisser n'est ni lue ni écrite depuis un autre écran.
  const feuilles = fs.readFileSync(new URL("../src/gestion/js/views/encaisser-commissions.mjs", import.meta.url), "utf8");
  assert.match(feuilles, /const retour = gestesSeuls \? null : lireRetour\(cx\.id\);/);
  assert.match(feuilles, /if \(!gestesSeuls\) noterRetour\(null, coches, cx\.id\);/);
});
