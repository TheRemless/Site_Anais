// Module « Salaires » (01.12.2026, migrations 211 et 212) : logique de l'écran et démonstration. La base est contrôlée par
// docs/gestion/verif-salaires.mjs. Toutes les données sont inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  BORNES_MODELE, MESSAGES_REFUS, MODELE_DEFAUT, compteImprime, controlerFiche, dateImprimee, employeurDe, fichesDuMois, grouperParMois,
  lireParametres, mentionsManquantes, moisImprime, moisSuivant, montantImprime, montantSaisi, nomFichierFiche, refusDe, reglagesSalaires,
} from "../src/gestion/js/salaires-calc.mjs";
import { salairesLocaux, salairesDemo } from "../src/gestion/js/salaires-local.mjs";
import { DEPENDANCES, TOUTES_PERMISSIONS, ROLES_SYSTEME } from "../src/gestion/js/defauts.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const MOUVEMENT = "11111111-2222-4333-8444-555555555555";

test("droits : deux droits, gérer suppose voir, aucun rôle de départ autre que l'Administrateur ne les reçoit", () => {
  assert.ok(TOUTES_PERMISSIONS.includes("salaires.voir") && TOUTES_PERMISSIONS.includes("salaires.gerer"));
  assert.deepEqual(DEPENDANCES["salaires.gerer"], ["salaires.voir"]);
  for (const r of ROLES_SYSTEME.filter((x) => !x.tous_droits)) assert.ok(!r.permissions.some((p) => p.startsWith("salaires.")), r.nom);
});

test("route du module Banque : paramètres lus, valeurs illisibles ignorées et signalées", () => {
  const r = lireParametres(`#/salaires/nouveau?mouvement=${MOUVEMENT}&date=2026-11-30&montant=1234.56&frais=5`);
  assert.deepEqual(r, { mouvement: MOUVEMENT, date: "2026-11-30", montant: 1234.56, frais: 5, devise: null, remplace: null, ignores: [] });
  assert.equal(lireParametres("#/salaires/nouveau?montant=-1234.5").montant, 1234.5, "une sortie d'argent écrite en négatif");
  assert.deepEqual(lireParametres("#/salaires/nouveau"), { mouvement: null, date: null, montant: null, frais: null, devise: null, remplace: null, ignores: [] });
  const faux = lireParametres("#/salaires/nouveau?mouvement=abc&date=2026-02-30&montant=0&frais=x");
  assert.deepEqual(faux.ignores.sort(), ["date", "frais", "montant", "mouvement"]);
  assert.ok(faux.mouvement === null && faux.date === null && faux.montant === null);
});

test("montants tapés et imprimés", () => {
  for (const [t, n] of [["12 430", 12430], ["12430,50", 12430.5], ["12,430.00", 12430], ["12.430,25", 12430.25], ["12'430", 12430], ["0", 0]]) assert.equal(montantSaisi(t), n, t);
  for (const t of ["", "abc", "-4", "1.234.5", "10.555", "1e5"]) assert.equal(montantSaisi(t), null, t);
  assert.equal(montantImprime(1234.5, "EUR"), "EUR 1,234.50");
  assert.equal(dateImprimee("2026-11-30"), "30 November 2026");
  assert.equal(moisImprime("2026-11-01"), "November 2026");
  assert.equal(moisSuivant("2026-12-01"), "2027-01-01");
});

test("compte bancaire imprimé : masqué par défaut", () => {
  assert.equal(reglagesSalaires({}).modele.afficher_compte, "masque");
  assert.equal(compteImprime("123-4-56789-0", "masque"), "•••• 7890");
  assert.equal(compteImprime("12", "masque"), "••••");
  assert.equal(compteImprime("123-4-56789-0", "complet"), "123-4-56789-0");
  assert.equal(compteImprime("123-4-56789-0", "non"), "");
});

test("réglages : textes de départ neutres, devise de l'entreprise, employeur avec repli sur les informations légales", () => {
  const r = reglagesSalaires({ devise: "eur", salaires: { titre: "  ", mention: "" } });
  assert.equal(r.devise, "EUR");
  assert.equal(r.modele.titre, MODELE_DEFAUT.titre, "un titre vide reprend le titre de départ");
  assert.equal(r.modele.mention, "", "une mention vidée reste vide");
  assert.equal(r.prefixe, "PAY");
  assert.doesNotMatch(JSON.stringify(MODELE_DEFAUT), /Thai|Lanta|THB|Zwald|50 bis|payslip tax 0/i, "rien d'un pays ni d'une agence");
  const e = employeurDe({ emetteur: { nom: "Marque", adresse: "1 Road", numero_fiscal: "42", licence: "L-1", licence_libelle: "Licence", licence_libelle_en: "Tour licence" }, salaires: { employeur_nom: "Example Co., Ltd." } });
  assert.deepEqual([e.nom, e.adresse, e.numero_fiscal, e.licence_libelle], ["Example Co., Ltd.", "1 Road", "42", "Tour licence"]);
  assert.deepEqual(mentionsManquantes(e, { adresse: "", numero_fiscal: "9" }).map((m) => m.champ), ["adresse"]);
});

test("les textes du modèle : mêmes clés et mêmes bornes à l'écran et en base", () => {
  const sql = lire("docs/gestion/migration-212-salaires-emettre.sql");
  const cles = sql.match(/foreach cle in array array\[([^\]]*)\]/)[1].split(",").map((x) => x.trim().replace(/'/g, ""));
  assert.deepEqual(cles.sort(), Object.keys(BORNES_MODELE).sort());
  assert.deepEqual(Object.keys(BORNES_MODELE).sort(), Object.keys(MODELE_DEFAUT).filter((k) => typeof MODELE_DEFAUT[k] === "string" && k !== "afficher_compte").sort());
  for (const [k, v] of Object.entries(BORNES_MODELE)) assert.equal(v, ["attestation", "mention"].includes(k) ? 600 : 120, k);
  for (const code of new Set([...sql.matchAll(/paie_refus:(\w+)/g)].map((m) => m[1]).filter((c) => c !== "code"))) assert.ok(MESSAGES_REFUS[code], `message pour ${code}`);
});

test("aucun calcul de retenue : ni brut, ni impôt, ni cotisation dans le schéma", () => {
  assert.doesNotMatch(lire("docs/gestion/migration-211-salaires.sql").replace(/--.*$/gm, ""), /\bbrut\b|impot|retenue|cotisation/i);
});

function monter(perms = ["salaires.voir", "salaires.gerer"]) {
  let n = 0;
  // La ligne du relevé citée par les fiches : une sortie d'un compte de l'organisation (R406-04).
  const data = {
    banque_imports: [{ id: "i1", statut: "garde" }, { id: "i0", statut: "annule" }],
    banque_mouvements: [{ id: MOUVEMENT, import_id: "i1", organisation_id: "org", montant: -1501 }, { id: "entree", import_id: "i1", organisation_id: "org", montant: 1501 }, { id: "ailleurs", import_id: "i1", organisation_id: "org-2", montant: -1501 }, { id: "annule", import_id: "i0", organisation_id: "org", montant: -1501 }],
  };
  const reglages = { devise: "EUR", emetteur: { nom: "Example Agency", adresse: "1 Road" }, salaires: {} };
  const droits = { e1: perms, e2: perms };
  const base = salairesLocaux({ data, permsDe: (e) => droits[e] || [], reglagesDe: () => reglages, organisationDe: () => "org", userId: () => "u1", uid: () => `id-${++n}`, aujourdhui: () => "2026-12-01", maintenant: () => "2026-12-01T10:00:00Z" });
  return { data, base, droits };
}
const fiche = (employe, plus = {}) => ({ id: crypto.randomUUID(), entite_id: "e1", employe_id: employe, periode: "2026-11-01", date_paiement: "2026-11-30", net: "1500", devise: "eur", moyen: "virement", frais: "1", modele: reglagesSalaires({}).modele, ...plus });

test("démonstration : droits, numéro, copie figée, double envoi, mouvement unique, annulation et réémission", () => {
  const { base, data, droits } = monter();
  const s = base.enregistrerEmploye({ entite_id: "e1", nom: "Alex Sample", compte: "000111222" });
  const p = fiche(s.id, { mouvement_bancaire_id: MOUVEMENT });
  base.emettre(p);
  base.emettre(p);
  assert.equal(data.paie_fiches.length, 1);
  assert.equal(data.paie_fiches[0].numero, "PAY-2026-0001");
  assert.equal(data.paie_fiches[0].emise_le, "2026-12-01", "le jour, pas la date UTC d'un instant");
  assert.throws(() => base.emettre({ ...p, net: "999" }), (e) => refusDe(e).code === "deja_emise" && refusDe(e).detail === "PAY-2026-0001");
  base.enregistrerEmploye({ id: s.id, nom: "Alex Renamed" });
  assert.equal(base.fiches("e1")[0].salarie.nom, "Alex Sample");
  assert.throws(() => base.emettre(fiche(s.id, { mouvement_bancaire_id: MOUVEMENT })), (e) => refusDe(e).code === "mouvement_pris" && refusDe(e).detail === "PAY-2026-0001");
  assert.throws(() => base.supprimerEmploye(s.id), /paie_refus:utilise/);
  assert.throws(() => base.emettre(fiche(s.id, { remplace_id: p.id })), /paie_refus:remplace/);
  assert.throws(() => base.annuler(p.id, " "), /paie_refus:motif/);
  base.annuler(p.id, "Montant erroné");
  assert.throws(() => base.annuler(p.id, "Encore"), /paie_refus:deja_annulee/);
  const p2 = fiche(s.id, { mouvement_bancaire_id: MOUVEMENT, remplace_id: p.id });
  base.emettre(p2);
  assert.equal(data.paie_fiches[1].numero, "PAY-2026-0002");
  assert.equal(data.paie_fiches[0].motif_annulation, "Montant erroné");
  for (const [plus, code] of [[{ net: "0" }, "montant"], [{ net: "1.234" }, "montant"], [{ frais: "-1" }, "frais"], [{ date_paiement: "2026-12-02" }, "date"], [{ periode: "2027-02-01" }, "periode"], [{ devise: "euros" }, "devise"], [{ moyen: "troc" }, "moyen"], [{ employe_id: "x" }, "salarie"]]) {
    assert.throws(() => base.emettre(fiche(s.id, plus)), new RegExp(`paie_refus:${code}`), code);
  }
  droits.e1 = ["salaires.voir"];
  assert.equal(base.employes("e1").length, 1);
  assert.throws(() => base.emettre(fiche(s.id)), /paie_refus:droit/);
  assert.throws(() => base.annuler(p2.id, "Essai"), /paie_refus:droit/);
  droits.e1 = [];
  assert.deepEqual([base.employes("e1"), base.fiches("e1")], [[], []]);
});

test("liste par mois : totaux par devise sans les annulées ni les frais ; doublon du mois repéré", () => {
  const f = (numero, periode, net, devise, statut = "emise") => ({ numero, periode, net, devise, statut, employe_id: "a", date_paiement: periode.replace(/01$/, "28") });
  const liste = [f("1", "2026-10-01", 100, "EUR"), f("2", "2026-11-01", 0.1, "EUR"), f("3", "2026-11-01", 0.2, "EUR"), f("4", "2026-11-01", 50, "USD"), f("5", "2026-11-01", 999, "EUR", "annulee")];
  const g = grouperParMois(liste);
  assert.deepEqual(g.map((x) => x.periode), ["2026-11-01", "2026-10-01"]);
  assert.deepEqual(g[0].totaux, { EUR: 0.3, USD: 50 });
  assert.equal(grouperParMois(liste, { annulees: false })[0].fiches.length, 3);
  assert.equal(fichesDuMois(liste, "a", "2026-11-01").length, 3);
});

test("contrôle de saisie, nom du fichier PDF, données de démonstration", () => {
  const e = controlerFiche({ employe_id: "", date_paiement: "2026-12-02", periode: "2027-03-01", net: "", frais: "x", devise: "e" }, { aujourdhui: "2026-12-01" });
  assert.deepEqual(Object.keys(e).sort(), ["date_paiement", "devise", "employe_id", "frais", "net", "periode"]);
  assert.equal(nomFichierFiche({ numero: "A/B-2026-0001", salarie: { nom: "Zoé Éxample" } }), "A-B-2026-0001_Zoe-Example.pdf");
  assert.equal(nomFichierFiche({ numero: "PAY-1", salarie: { nom: "สมชาย" } }), "PAY-1_salary.pdf");
  let n = 0;
  const d = salairesDemo({ entiteId: "e1", devise: "EUR", uid: () => `d${++n}`, aujourdhui: "2026-02-10", reglages: {} });
  assert.deepEqual(d.paie_fiches.map((x) => x.numero), ["PAY-2025-0001", "PAY-2026-0001"]);
  assert.equal(new Set(d.paie_fiches.map((x) => x.numero)).size, 2);
});

// ---- Relecture de la PR 406 (01.12.2026) ------------------------------------------------------------------------------
test("R406-02 : la fiche se contrôle et s'affiche au jour de l'organisation, pas à celui de l'appareil", () => {
  const vue = lire("src/gestion/js/views/salaires.mjs");
  assert.doesNotMatch(vue, /aujourdhui\(\)/);
  assert.match(vue, /import \{ jourLocal \} from "\.\.\/contexte-org\.mjs"/);
  assert.match(vue, /const jour = jourLocal\(\);/);
  assert.match(vue, /controlerFiche\(v, \{ aujourdhui: jour \}\)/);
});

test("R406-04 et R406-05 (démonstration) : mouvement qui n'est pas une sortie de l'organisation, remplaçante d'un autre salarié", () => {
  const { base } = monter();
  const s = base.enregistrerEmploye({ entite_id: "e1", nom: "Alex Sample" });
  const autre = base.enregistrerEmploye({ entite_id: "e1", nom: "Sam Sample" });
  for (const id of ["inconnu", "entree", "ailleurs", "annule"]) assert.throws(() => base.emettre(fiche(s.id, { mouvement_bancaire_id: id })), (e) => refusDe(e)?.code === "mouvement", id);
  const p = fiche(s.id);
  base.emettre(p);
  base.annuler(p.id, "Montant erroné");
  assert.throws(() => base.emettre(fiche(autre.id, { remplace_id: p.id })), /paie_refus:remplace/);
  base.emettre(fiche(s.id, { remplace_id: p.id }));
});

test("R406-07 : « Créer la fiche de salaire » seulement avec le module Salaires allumé et « salaires.gerer »", () => {
  const vue = lire("src/gestion/js/views/banque.mjs");
  assert.match(vue, /\.filter\(\(x\) => x\.moduleActif\("salaires"\) && x\.peut\("salaires\.gerer"\)\)/);
  assert.match(vue, /salaire \? paies\.map\(\(paie\) => h\("a", \{ class: "bouton secondaire", href: \(integre \? integre\.lien : \(_, a\) => a\)\(paie, lienSalaire\(/);
});
