// Module Banque : lecture de la grille d'un relevé (format de l'export Krungthai Business) et contrôles faits par le code (releve.js).
// Données inventées : numéros, noms et montants n'existent pas.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const charger = () => import("../supabase/functions/banque/releve.js");

// Un relevé de mars 2026 : départ 1 000,00 ; trois entrées (2 450,00) ; trois sorties (1 205,00 dont 5,00 de frais) ; fin 2 245,00.
function grille({ debut = "1,000.00", fin = "2,245.00", periode = "03/2026", demande = "01/04/2026  08:00", numero = "XXX-X-XX123-4", lignes = null, totaux = true } = {}) {
  const mv = lignes || [
    ["02/03/2026  09:10", "IORSDT", "014-7000000001", "1,500.00", "2,500.00", "-"],
    ["05/03/2026  18:40", "XBSDT", "Transfer From Personne Essai", "800.00", "3,300.00", "-"],
    ["06/03/2026  10:02", "IORSWT", "TR to 7000000002 BATEAU ESSAI 20260306005000000001", "-1,000.00", "2,300.00", "Krungthai Business"],
    ["06/03/2026  10:02", "IORSFE", "Transaction Fee", "-5.00", "2,295.00", "Krungthai Business"],
    ["09/03/2026  12:00", "NBSDT", "TR fr 9000000003", "150.00", "2,445.00", "KTB netbank"],
    ["30/03/2026  17:20", "IORSWT", "TR to 7000000004 Personne Salaire 20260330005000000002", "-200.00", "2,245.00", "Krungthai Business"],
  ];
  return [
    ["Account Statement"],
    ["Account Name", "SOCIETE ESSAI"],
    ["Account Number", numero],
    ["Account Type", "Savings"],
    ["Currency", "THB"],
    ["Statement Period", periode],
    ["Request Date", demande],
    ["Date/ Time", "Transaction Code", "Description", "Cheque No.", "Withdrawal / Deposit", "Tax", "Balance", "Channel"],
    ["", "", "BEGINNING BALANCE", "", "", "", debut, ""],
    ...mv.map(([d, c, desc, m, s, canal]) => [d, c, desc, "", m, "0.00", s, canal]),
    ["", "", "ENDING BALANCE", "", "", "", fin, ""],
    ...(totaux ? [["", "", "Total Withdrawal 3 items", "", "1,205.00", "", "", ""], ["", "", "Total Deposit 3 items", "", "2,450.00", "", "", ""]] : []),
  ];
}
const COMPTE = { numero: "111-1-11123-4", devise: "THB" };
const etats = (controles) => Object.fromEntries(controles.map((c) => [c.code, c.etat]));

test("les deux copies du relevé (fonction et écran) sont identiques", () => {
  const a = fs.readFileSync(path.join(__dirname, "../supabase/functions/banque/releve.js"), "utf8");
  const b = fs.readFileSync(path.join(__dirname, "../src/gestion/js/banque-releve.mjs"), "utf8");
  assert.equal(a, b);
});

test("montants : séparateurs de milliers, signe, centièmes entiers", async () => {
  const { centiemes, lireDateHeure } = await charger();
  assert.equal(centiemes("-3,300.00"), -330000);
  assert.equal(centiemes("2,070.17"), 207017);
  assert.equal(centiemes("5"), 500);
  assert.equal(centiemes("(1,000.00)"), -100000);
  assert.equal(centiemes(""), null);
  assert.ok(Number.isNaN(centiemes("1.2.3")));
  assert.deepEqual(lireDateHeure("08/11/2026  21:28"), { date: "2026-11-08", heure: "21:28" });
  assert.equal(lireDateHeure("31/02/2026  10:00"), null);
});

test("lecture : en-tête, période, soldes, totaux, mouvements signés et contreparties", async () => {
  const { lireReleve } = await charger();
  const r = lireReleve(grille());
  assert.equal(r.periode, "2026-03");
  assert.equal(r.demande_le, "2026-04-01");
  assert.equal(r.compte.devise, "THB");
  assert.equal(r.solde_debut, 100000);
  assert.equal(r.solde_fin, 224500);
  assert.deepEqual(r.totaux, { retraits: { nombre: 3, montant: 120500 }, depots: { nombre: 3, montant: 245000 } });
  assert.equal(r.mouvements.length, 6);
  assert.deepEqual(r.mouvements[0].contrepartie, { banque: "014", compte: "7000000001", nom: "", reference: "", frais: false });
  assert.equal(r.mouvements[1].contrepartie.nom, "Personne Essai");
  assert.deepEqual(r.mouvements[2].contrepartie, { banque: "", compte: "7000000002", nom: "BATEAU ESSAI", reference: "20260306005000000001", frais: false });
  assert.equal(r.mouvements[4].contrepartie.compte, "9000000003");
  // Les frais suivent le virement de la même minute.
  assert.equal(r.mouvements[3].frais_de, 3);
  assert.equal(r.mouvements[5].frais_de, undefined);
});

test("lecture : une description sur deux lignes (PDF) se recolle au mouvement", async () => {
  const { lireReleve } = await charger();
  const g = grille();
  g.splice(12, 0, ["", "", "SUITE DE REFERENCE", "", "", "", "", ""]);
  const r = lireReleve(g);
  assert.match(r.mouvements[2].description, /SUITE DE REFERENCE$/);
  assert.equal(r.illisibles.length, 0);
});

test("contrôles : un relevé juste passe tout", async () => {
  const { lireReleve, controlerReleve, bloquants } = await charger();
  const c = controlerReleve(lireReleve(grille()), { compte: COMPTE, precedent: { periode: "2026-02", solde_fin: 100000 }, connues: new Set(), aujourdhui: "2026-04-02" });
  assert.deepEqual(bloquants(c), []);
  assert.deepEqual(etats(c), { compte: "ok", lignes_lues: "ok", equation: "ok", solde_courant: "ok", totaux: "ok", doublons: "ok", reimport: "ok", continuite: "ok", mois_complet: "ok", codes: "ok" });
});

test("contrôles : solde final faux, solde courant cassé, totaux qui ne tombent pas", async () => {
  const { lireReleve, controlerReleve } = await charger();
  const faux = controlerReleve(lireReleve(grille({ fin: "2,345.00" })), { compte: COMPTE });
  assert.equal(etats(faux).equation, "bloquant");
  assert.equal(faux.find((x) => x.code === "equation").valeurs.ecart, 10000);
  const g = grille();
  g[11][6] = "3,301.00";
  const cour = controlerReleve(lireReleve(g), { compte: COMPTE });
  assert.equal(etats(cour).solde_courant, "bloquant");
  const t = grille();
  t[t.length - 1][2] = "Total Deposit 4 items";
  assert.equal(etats(controlerReleve(lireReleve(t), { compte: COMPTE })).totaux, "bloquant");
  assert.equal(etats(controlerReleve(lireReleve(grille({ totaux: false })), { compte: COMPTE })).totaux, "alerte");
});

test("contrôles : fichier d'un autre compte ou d'une autre devise refusé ; numéro masqué accepté", async () => {
  const { lireReleve, controlerReleve, memeCompte } = await charger();
  assert.equal(memeCompte("XXX-X-XX123-4", "111-1-11123-4"), true);
  assert.equal(memeCompte("XXX-X-XX124-4", "111-1-11123-4"), false);
  assert.equal(memeCompte("XXX-X-XXXX3-4", "111-1-11123-4"), false, "trop peu de chiffres visibles");
  const c = controlerReleve(lireReleve(grille({ numero: "222-2-22222-2" })), { compte: COMPTE });
  assert.equal(etats(c).compte, "bloquant");
  assert.equal(c.find((x) => x.code === "compte").valeurs.fichier, "…2222");
  assert.equal(etats(controlerReleve(lireReleve(grille()), { compte: { ...COMPTE, devise: "EUR" } })).compte, "bloquant");
});

test("contrôles : doublons, réimport, continuité, mois incomplet, ligne hors période, code inconnu", async () => {
  const { lireReleve, controlerReleve, empreinteMouvement } = await charger();
  const r = lireReleve(grille());
  const double = grille();
  double.splice(10, 0, double[9].slice());
  // La ligne doublée casse aussi le solde courant ; c'est le doublon qu'on vérifie ici.
  assert.equal(etats(controlerReleve(lireReleve(double), { compte: COMPTE })).doublons, "bloquant");
  assert.equal(etats(controlerReleve(r, { compte: COMPTE, connues: new Set([empreinteMouvement(r.mouvements[0])]) })).doublons, "alerte");
  assert.equal(etats(controlerReleve(r, { compte: COMPTE, dejaImporte: { id: "x", importe_le: "2026-04-02" } })).reimport, "bloquant");
  assert.equal(etats(controlerReleve(r, { compte: COMPTE, precedent: { periode: "2026-02", solde_fin: 99000 } })).continuite, "alerte");
  assert.equal(etats(controlerReleve(r, { compte: COMPTE })).continuite, "sans_objet");
  assert.equal(etats(controlerReleve(lireReleve(grille({ demande: "20/03/2026  08:00" })), { compte: COMPTE })).mois_complet, "alerte");
  const hors = grille();
  hors[9][0] = "28/02/2026  09:10";
  assert.equal(etats(controlerReleve(lireReleve(hors), { compte: COMPTE })).mois_complet, "bloquant");
  const code = grille();
  code[10][1] = "ZZZZ";
  assert.equal(etats(controlerReleve(lireReleve(code), { compte: COMPTE })).codes, "alerte");
});

test("lecture : fichier sans titres de colonnes ou sans période, refus nommé", async () => {
  const { lireReleve } = await charger();
  assert.throws(() => lireReleve([["Bonjour"], ["rien"]]), (e) => e.code === "titres_absents");
  const g = grille();
  g[5] = ["Statement Period", ""];
  assert.throws(() => lireReleve(g), (e) => e.code === "periode_absente");
});

test("totaux : le montant vient de la colonne des montants, jamais d'un nombre d'éléments écrit dans sa propre cellule", async () => {
  const { lireReleve } = await charger();
  const g = grille();
  g[g.length - 2] = ["", "", "Total Withdrawal", "3", "1,205.00", "", "", ""];
  g[g.length - 1] = ["", "", "Total Deposit 3 items", "", "", "", "", "2,450.00"];
  const r = lireReleve(g);
  assert.deepEqual(r.totaux.depots, { nombre: 3, montant: 245000 });
  // « Total Withdrawal » sans « items » n'est pas une ligne de total : elle est signalée illisible plutôt que mal lue.
  assert.equal(r.totaux.retraits, null);
});

test("Migration 360 : ce qui est annoncé avant de remplacer (même empreinte, sinon date, montant et solde, sinon sans le solde)", async () => {
  const { repriseAttendue, empreinteMouvement } = await import("../src/gestion/js/banque-releve.mjs");
  const neuf = (date, montant, solde, description, heure = "10:00") => ({ date, heure, code: "X", montant, solde, description });
  const vieux = (id, m, extra = {}) => ({ id, empreinte: empreinteMouvement(m), date: m.date, heure: m.heure, code: m.code, description: m.description, montant: m.montant / 100, solde: m.solde / 100, ...extra });
  const a = neuf("2026-12-02", -3000, 7000, "virement");
  const b = neuf("2026-12-03", 50000, 57000, "depot");
  const c = neuf("2026-12-04", -100, 56900, "disparue");
  const nouvelles = [a, { ...b, description: "DEPOT LU DU PDF", heure: "" }, neuf("2026-12-09", -500, 56400, "autre")];
  const anciennes = [vieux("a", a), vieux("b", b), vieux("c", c)];
  assert.deepEqual(repriseAttendue(anciennes, new Set(["a", "b", "c"]), nouvelles), { gardes: 2, perdus: 1 });
  assert.deepEqual(repriseAttendue(anciennes, new Set(), nouvelles), { gardes: 0, perdus: 0 });
  // Une opération ajoutée plus haut décale les soldes : la ligne se retrouve par la date, l'heure, le code, le montant et la description.
  assert.deepEqual(repriseAttendue([vieux("b", b)], new Set(["b"]), [neuf("2026-12-02", 700, 1, "ajoutee"), { ...b, solde: 57700 }]), { gardes: 1, perdus: 0 });
  // Soldes décalés, sans heure ni description commune : le solde ne doit pas désigner la ligne d'une autre opération.
  const alice = neuf("2026-12-05", -10000, 90000, "ALICE", "");
  const bob = neuf("2026-12-05", -10000, 80000, "BOB", "");
  const decales = [neuf("2026-12-04", 10000, 110000, "ajout", ""), { ...alice, solde: 100000 }, { ...bob, solde: 90000 }];
  assert.deepEqual(repriseAttendue([vieux("al", alice), vieux("bo", bob)], new Set(["al"]), decales), { gardes: 0, perdus: 1 });
  // Deux opérations pareilles (même date, montant et solde) sans empreinte commune : on ne devine pas.
  const jumelles = [neuf("2026-12-03", 50000, 57000, "x", "09:00"), neuf("2026-12-03", 50000, 57000, "y", "11:00")];
  assert.deepEqual(repriseAttendue([vieux("b", b)], new Set(["b"]), jumelles), { gardes: 0, perdus: 1 });
});

test("Comptes connus : reconnus par le numéro et la banque, sinon par le nom", async () => {
  const { contrepartieConnue, nomConnu } = await import("../src/gestion/js/banque-connus.mjs");
  const connues = [{ banque: "014", compte: "9990001111", nom: "ESSAI", clients: { prenom: "Cliente", nom: "Essai" } }, { banque: "", compte: "", nom_cle: "SOCIÉTÉ ESSAI", partenaires: { nom: "Partenaire Essai" } }];
  assert.equal(nomConnu(contrepartieConnue({ contrepartie: { banque: "014", compte: "999-000-1111" } }, connues)), "Cliente Essai");
  assert.equal(contrepartieConnue({ contrepartie: { banque: "006", compte: "9990001111" } }, connues), null);
  assert.equal(nomConnu(contrepartieConnue({ contrepartie: { nom: "Societe  Essai" } }, connues)), "Partenaire Essai");
  assert.equal(contrepartieConnue({ contrepartie: {} }, connues), null);
});

test("comptes connus : sans compte appris, le numéro de la fiche partenaire donne le nom, sauf doute entre deux partenaires", async () => {
  const { partenaireDuCompte } = await import("../src/gestion/js/banque-connus.mjs");
  const partenaires = [{ id: "a", nom: "Kayak exemple" }, { id: "b", nom: "Taxi exemple" }];
  const m = { contrepartie: { compte: "0147000123456" } };
  const fiche = (partenaire_id, numero) => ({ partenaire_id, banque: { banque: "KBANK", numero } });
  assert.equal(partenaireDuCompte(m, [fiche("a", "700-012345-6")], partenaires), "Kayak exemple");
  assert.equal(partenaireDuCompte(m, [fiche("a", "700-012345-6"), fiche("b", "7000123456")], partenaires), "", "deux fiches : on ne devine pas");
  assert.equal(partenaireDuCompte(m, [fiche("a", "12345")], partenaires), "", "moins de six chiffres");
  assert.equal(partenaireDuCompte({ contrepartie: {} }, [fiche("a", "7000123456")], partenaires), "");
});
