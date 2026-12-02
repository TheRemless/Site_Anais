// tests/gestion-paiements-partenaire.test.js : payer les partenaires (01.12.2026, migration 236).
// Le cas type, avec des montants inventés : une cliente paie chez nous 1 000, le net de 700 est dû au partenaire. Le dossier doit le
// montrer, le paiement se note avec sa date, son moyen et sa référence, et la sortie du compte se retrouve par son montant.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ligneAPayer, versementsDe, viderPaiementCorrige, valeursSansLot, ecrituresPaiement, ecrituresAnnulation, REFUS_BASE, refusBase, conflitPassager, aPayerDuDossier, erreurPaiement, valeursPaiement, totalAPayer, paiementsFaits, paiementsDansPeriode, chercherPaiements, montantCherche, detailDu, VALEURS_ANNULATION_PAIEMENT, NOTE_PAIEMENT_MAX } from "../src/gestion/js/paiements-partenaire-calc.mjs";
import { duParPartenaire } from "../src/gestion/js/operations-calc.mjs";

const AJD = "2026-12-01";
const resa = (id, dossier, partenaire, date, extra = {}) => ({ id, dossier_id: dossier, partenaire_id: partenaire, date_service: date, statut: "confirme", montant_vente: 1000, libelle: `Service ${id}`, ...extra });
const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

function base(reservations, nets) {
  const table = structuredClone(nets);
  return { reservations, table, netDe: (r) => table[r.id] || null, appliquer: (e) => e.forEach((x) => (table[x.reservation_id] = { ...(table[x.reservation_id] || {}), ...x.valeurs })) };
}

const jeu = () =>
  base(
    [
      resa("m1", "D47", "minibus", "2026-11-25"),
      resa("m0", "D46", "minibus", "2026-11-24", { statut: "annule" }),
      resa("b1", "D50", "minibus", "2026-11-28"),
      resa("b2", "D50", "minibus", "2026-11-29"),
      resa("b3", "D50", "bateau", "2026-11-29"),
      resa("s1", "D50", "minibus", "2026-11-30", { paye_sur_place: true }),
      resa("x1", "D50", null, "2026-11-30"),
      resa("n1", "D51", "bateau", "2026-12-02"),
    ],
    { m1: { net_prevu: 700 }, m0: { net_prevu: 700 }, b1: { net_prevu: 400 }, b2: { net_prevu: 300.5 }, b3: { net_prevu: 1200 }, s1: { commission_prevue: 200 }, x1: { net_prevu: 100 } }
  );

test("dossier : un service réglé chez nous montre son net à payer, pas les annulés, les sur place ni les services sans partenaire", () => {
  const b = jeu();
  const d47 = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D47"), b.netDe);
  assert.equal(d47.lignes.length, 1);
  assert.deepEqual([d47.prevu, d47.paye, d47.reste, d47.lignes[0].etat], [700, 0, 700, "a_payer"]);
  assert.equal(aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D46"), b.netDe).lignes.length, 0, "service annulé");
  const d50 = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D50"), b.netDe);
  assert.deepEqual(d50.lignes.map((l) => l.reservation.id), ["b1", "b2", "b3"], "par date, sans s1 (sur place) ni x1 (sans partenaire)");
  assert.equal(d50.reste, 1900.5);
  assert.equal(aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D50"), b.netDe, { dossierAnnule: true }).lignes.length, 0, "dossier annulé");
});

test("dossier : un service sans net est signalé, il ne compte pas dans le reste et ne se paie pas", () => {
  const b = jeu();
  const d51 = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D51"), b.netDe);
  assert.deepEqual([d51.sansNet, d51.reste, d51.aPayer.length, d51.lignes[0].etat], [1, 0, 0, "sans_net"]);
  assert.deepEqual(erreurPaiement(d51.lignes, { montant: 100, date: AJD }, AJD), { champ: "montant", code: "rien" });
});

test("payer un service : montant, date, moyen, référence et lot s'écrivent, le dossier et le dû disent payé", () => {
  const b = jeu();
  const l = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D47"), b.netDe).aPayer;
  assert.equal(erreurPaiement(l, { montant: 700, date: "2026-11-23", note: "REF-0001" }, AJD), null);
  const e = valeursPaiement(l, { montant: 700, date: "2026-11-23", moyen: "virement", note: "  REF-0001 ", lot: "L1" });
  assert.deepEqual(e, [{ reservation_id: "m1", valeurs: { net_paye: 700, paye_le: "2026-11-23", paye_moyen: "virement", paye_note: "REF-0001", paye_lot: "L1", paye_versements: [{ date: "2026-11-23", montant: 700, moyen: "virement", note: "REF-0001", lot: "L1" }] } }]);
  b.appliquer(e);
  const apres = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D47"), b.netDe);
  assert.deepEqual([apres.reste, apres.paye, apres.lignes[0].etat, apres.lignes[0].moyen, apres.lignes[0].note], [0, 700, "paye", "virement", "REF-0001"]);
  const du = duParPartenaire(b.reservations, b.netDe).find((g) => g.partenaire_id === "minibus" && g.mois === "2026-11");
  assert.deepEqual([du.net_prevu, du.net_paye, du.reste], [1400.5, 700, 700.5], "le dû lit le même net payé");
});

test("versement partiel : le montant s'ajoute, le reste baisse, un second versement solde", () => {
  const b = jeu();
  const ligne = () => aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D47"), b.netDe).lignes;
  b.appliquer(valeursPaiement(ligne(), { montant: 250, date: "2026-11-23", moyen: "especes", lot: "L1" }));
  assert.deepEqual([ligne()[0].etat, ligne()[0].paye, ligne()[0].reste], ["partiel", 250, 450]);
  assert.deepEqual(erreurPaiement(ligne(), { montant: 450.01, date: AJD }, AJD), { champ: "montant", code: "trop" });
  b.appliquer(valeursPaiement(ligne(), { montant: 450, date: "2026-11-30", moyen: "virement", lot: "L2" }));
  assert.deepEqual([ligne()[0].etat, ligne()[0].paye, ligne()[0].paye_le, ligne()[0].lot], ["paye", 700, "2026-11-30", "L2"]);
  // Revue du 01.12.2026 : chaque versement reste une sortie du compte, retrouvable par SON montant et SA date.
  const faits = paiementsFaits(b.reservations, b.netDe);
  assert.deepEqual(faits.map((p) => [p.date, p.montant, p.moyen]), [["2026-11-30", 450, "virement"], ["2026-11-23", 250, "especes"]]);
  assert.deepEqual(chercherPaiements(faits, "250").map((p) => p.date), ["2026-11-23"]);
  assert.equal(chercherPaiements(faits, "700").length, 0, "700 n'est jamais sorti d'un coup");
});

test("un net déjà payé en partie par l'ancienne saisie devient le premier versement ; un lot ne compte que ce qu'il a versé", () => {
  const b = jeu();
  b.table.b1 = { net_prevu: 400, net_paye: 100, paye_le: "2026-11-20" };
  const l = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D50"), b.netDe).aPayer.filter((x) => x.partenaire_id === "minibus");
  assert.equal(totalAPayer(l), 600.5);
  b.appliquer(valeursPaiement(l, { date: "2026-11-30", moyen: "virement", lot: "L9" }));
  const faits = paiementsFaits(b.reservations, b.netDe);
  assert.deepEqual(faits.map((p) => [p.date, p.montant, p.lignes.length]), [["2026-11-30", 600.5, 2], ["2026-11-20", 100, 1]], "le lot vaut 600,50, pas 700,50");
});

test("net payé corrigé dans la fiche du service : les versements ne font plus foi, moyen, référence et lot sont à vider", () => {
  assert.deepEqual(viderPaiementCorrige({ net_paye: 600 }), { paye_moyen: null, paye_note: null, paye_lot: null, paye_versements: null });
  assert.deepEqual(viderPaiementCorrige({ paye_le: "2026-11-24" }), { paye_moyen: null, paye_note: null, paye_lot: null, paye_versements: null });
  assert.deepEqual(viderPaiementCorrige({ net_prevu: 700 }), {});
  assert.deepEqual(versementsDe({ net_paye: 600, paye_versements: [{ date: "2026-11-23", montant: 700 }] }), [], "somme différente du net payé");
  assert.equal(versementsDe({ net_paye: 700, paye_versements: [{ date: "2026-11-23", montant: 250 }, { date: "2026-11-30", montant: 450 }] }).length, 2);
  assert.match(lire("src/gestion/js/views/reservations.mjs"), /viderPaiementCorrige\(netsChanges\)/);
});

test("service annulé, dossier annulé ou passé sur place APRÈS un paiement : la ligne reste dans le dossier, sans rien à payer", () => {
  const b = jeu();
  b.table.m0 = { net_prevu: 700, net_paye: 700, paye_le: "2026-11-20" };
  const d46 = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D46"), b.netDe);
  assert.deepEqual([d46.lignes.length, d46.lignes[0].horsDu, d46.lignes[0].etat, d46.reste, d46.paye, d46.prevu, d46.aPayer.length], [1, true, "paye", 0, 700, 0, 0]);
  b.table.m1 = { net_prevu: 700, net_paye: 250, paye_le: "2026-11-23" };
  const d47 = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D47"), b.netDe, { dossierAnnule: true });
  assert.deepEqual([d47.lignes.length, d47.lignes[0].horsDu, d47.reste], [1, true, 0], "dossier annulé : plus rien à payer, le versé se voit");
  b.table.s1 = { commission_prevue: 200, net_paye: 50, paye_le: "2026-11-21" };
  const d50 = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D50"), b.netDe);
  assert.ok(d50.lignes.find((l) => l.reservation.id === "s1" && l.horsDu), "service passé sur place après un net payé");
});

test("R404-03 : le payé en trop et le payé sans net prévu se montrent à part, sur le service, le dossier et la ligne du dû", () => {
  const b = jeu();
  b.table.b1 = { net_prevu: 450.5, net_paye: 500, paye_le: "2026-11-20" };
  b.table.b2 = { net_prevu: null, net_paye: 300, paye_le: "2026-11-21" };
  const d50 = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D50"), b.netDe);
  assert.deepEqual(d50.lignes.map((l) => [l.reservation.id, l.reste, l.trop, l.sansPrevu]), [["b1", 0, 49.5, 0], ["b2", 0, 0, 300], ["b3", 1200, 0, 0]]);
  assert.deepEqual([d50.reste, d50.trop, d50.sansPrevu], [1200, 49.5, 300]);
  const g = duParPartenaire(b.reservations.filter((r) => ["b1", "b2"].includes(r.id)), b.netDe)[0];
  assert.deepEqual([g.net_prevu, g.net_paye, g.reste, g.trop, g.payeSansNet], [450.5, 800, 0, 49.5, 300]);
  // Un service hors du dû (annulé) n'est pas « payé en trop » : il est à se faire rendre en entier.
  b.table.m0 = { net_prevu: 700, net_paye: 700, paye_le: "2026-11-20" };
  assert.deepEqual([aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D46"), b.netDe).trop], [0]);
  assert.match(lire("src/gestion/js/views/du.mjs"), /texteTrop\(g\.trop, g\.payeSansNet\)/);
  assert.match(lire("src/gestion/js/views/paiement-partenaire.mjs"), /Payé en trop \{montant\}/);
});

test("net prévu de 0 : rien à payer, jamais « payé »", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 0 };
  const d = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D47"), b.netDe);
  assert.deepEqual([d.lignes[0].etat, d.reste, d.paye, d.aPayer.length], ["rien", 0, 0, 0]);
});

test("dû : le reste d'une ligne est la somme des restes par service, un trop-payé ne masque pas un autre service", () => {
  const b = jeu();
  b.table.b1 = { net_prevu: 400, net_paye: 700, paye_le: "2026-11-29" };
  const g = duParPartenaire(b.reservations.filter((r) => ["b1", "b2"].includes(r.id)), b.netDe)[0];
  assert.deepEqual([g.net_prevu, g.net_paye, g.reste], [700.5, 700, 300.5]);
  assert.equal(detailDu(g.reservations, b.netDe).reduce((s, l) => s + l.reste, 0), g.reste);
});

test("contrôles : montant vide, nul, date absente ou future, référence trop longue", () => {
  const b = jeu();
  const l = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D47"), b.netDe).aPayer;
  assert.equal(erreurPaiement(l, { montant: null, date: AJD }, AJD).code, "vide");
  assert.equal(erreurPaiement(l, { montant: 0, date: AJD }, AJD).code, "nul");
  assert.equal(erreurPaiement(l, { montant: 0.004, date: AJD }, AJD).code, "nul", "R404-04 : nul après arrondi");
  assert.equal(erreurPaiement(l, { montant: 0.005, date: AJD }, AJD), null, "0,005 s'arrondit à 0,01");
  assert.equal(erreurPaiement(l, { montant: 700, date: "" }, AJD).code, "date");
  assert.equal(erreurPaiement(l, { montant: 700, date: "2026-12-02" }, AJD).code, "futur");
  assert.equal(erreurPaiement(l, { montant: 700, date: AJD, note: "x".repeat(NOTE_PAIEMENT_MAX + 1) }, AJD).code, "long");
  assert.equal(erreurPaiement([], { montant: 700, date: AJD }, AJD).code, "rien");
  const plein = [{ ...l[0], versements: Array.from({ length: 50 }, () => ({ montant: 0.01, lot: "x" })) }];
  assert.deepEqual(erreurPaiement(plein, { montant: 1, date: AJD }, AJD), { champ: "montant", code: "max" }, "R404-05 : 51e versement refusé à l'écran");
});

test("plusieurs services d'un coup : chacun est soldé, un seul lot, le total est celui du virement", () => {
  const b = jeu();
  const l = aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D50"), b.netDe).aPayer.filter((x) => x.partenaire_id === "minibus");
  assert.equal(totalAPayer(l), 700.5);
  assert.equal(erreurPaiement(l, { date: AJD }, AJD), null, "pas de montant à saisir pour plusieurs services");
  b.appliquer(valeursPaiement(l, { date: "2026-11-30", moyen: "virement", note: "Lot nov.", lot: "L9" }));
  const faits = paiementsFaits(b.reservations, b.netDe);
  assert.equal(faits.length, 1);
  assert.deepEqual([faits[0].montant, faits[0].date, faits[0].moyen, faits[0].note, faits[0].lignes.length, faits[0].partenaire_id], [700.5, "2026-11-30", "virement", "Lot nov.", 2, "minibus"]);
});

test("paiements faits : un ancien net payé sans lot fait sa ligne ; un service annulé ou passé sur place y reste, signalé", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 700, net_paye: 700, paye_le: "2026-11-23" };
  b.table.m0 = { net_prevu: 700, net_paye: 700, paye_le: "2026-11-20" };
  b.table.s1 = { commission_prevue: 200, net_paye: 50, paye_le: "2026-11-21" };
  const faits = paiementsFaits(b.reservations, b.netDe);
  assert.deepEqual(faits.map((p) => [p.cle, p.montant, p.aRevoir]), [["res:m1", 700, false], ["res:s1", 50, true], ["res:m0", 700, true]]);
  assert.deepEqual(paiementsDansPeriode(faits, "2026-11-22", "2026-11-30").map((p) => p.cle), ["res:m1"]);
  assert.equal(paiementsDansPeriode(faits).length, 3);
  assert.equal(paiementsFaits(b.reservations, b.netDe, new Set(["D47"])).find((p) => p.cle === "res:m1").aRevoir, true, "dossier annulé");
});

test("recherche : un montant du relevé retrouve le paiement, un nom de client aussi, sans accent ni casse", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 700, net_paye: 700, paye_le: "2026-11-23", paye_note: "REF-0001" };
  b.appliquer(valeursPaiement(aPayerDuDossier(b.reservations.filter((r) => r.dossier_id === "D50"), b.netDe).aPayer.filter((x) => x.partenaire_id === "minibus"), { date: "2026-11-30", lot: "L9" }));
  const faits = paiementsFaits(b.reservations, b.netDe);
  const clients = { D47: "Anna Keller", D50: "Zoé Bérard" };
  const texteDe = (p) => `${p.lignes.map((l) => clients[l.reservation.dossier_id]).join(" ")} ${p.note}`;
  assert.deepEqual(chercherPaiements(faits, "700", texteDe).map((p) => p.cle), ["res:m1"]);
  assert.deepEqual(chercherPaiements(faits, "700,00", texteDe).map((p) => p.cle), ["res:m1"]);
  assert.deepEqual(chercherPaiements(faits, "700.5", texteDe).map((p) => p.lignes.length), [2], "le total d'un lot");
  assert.deepEqual(chercherPaiements(faits, "300,50", texteDe).map((p) => p.lignes.length), [2], "le net d'un service du lot");
  assert.deepEqual(chercherPaiements(faits, "keller", texteDe).map((p) => p.cle), ["res:m1"]);
  assert.deepEqual(chercherPaiements(faits, "ZOE berard", texteDe).length, 1);
  assert.deepEqual(chercherPaiements(faits, "0001", texteDe).map((p) => p.cle), ["res:m1"], "une référence chiffrée se cherche aussi comme texte");
  assert.equal(chercherPaiements(faits, "", texteDe).length, 2);
  assert.equal(chercherPaiements(faits, "999", texteDe).length, 0);
  // R404-06 : un montant ne cherche pas dans les dates ni dans les noms.
  const avecDate = (p) => `${texteDe(p)} ${p.date || ""} 30/11/2026`;
  assert.equal(chercherPaiements(faits, "30", avecDate).length, 0, "« 30 » ne ramène pas les paiements du 30 du mois");
  assert.equal(chercherPaiements(faits, "2026", avecDate).length, 0);
  assert.equal(chercherPaiements(faits, "30/11", avecDate).length, 2, "une date se cherche comme un texte");
  assert.deepEqual(["1.000", "1,000", "1'000", "1 000,00", "12.500", "1.200,50", "700,5", "1.5", "abc", ""].map(montantCherche), [1000, 1000, 1000, 1000, 12500, null, 700.5, 1.5, null, null]);
});

// La base en mémoire vue comme le magasin local : les règles de nets_payer et de nets_annuler_paiement (migration 236).
const outils = (b, extra = {}) => ({ reservationDe: (id) => b.reservations.find((r) => r.id === id) || null, netDe: b.netDe, ajd: AJD, lotAncien: () => "ANCIEN", ...extra });

test("annuler UN paiement de la liste : seuls les versements de ce lot s'en vont, l'autre garde sa date et sa référence", () => {
  const b = jeu();
  b.appliquer(ecrituresPaiement({ lignes: [{ reservation_id: "b1", montant: 30 }], lot: "L1", date: "2026-11-28", moyen: "especes", note: "PARTIEL" }, outils(b)));
  b.appliquer(ecrituresPaiement({ lignes: [{ reservation_id: "b1" }, { reservation_id: "b2" }], lot: "L2", date: "2026-11-30", note: "LOT" }, outils(b)));
  const lot = paiementsFaits(b.reservations, b.netDe).find((p) => p.lot === "L2");
  assert.equal(lot.montant, 670.5);
  b.appliquer(ecrituresAnnulation(lot.lignes.map((l) => l.reservation.id), lot.lot, outils(b)));
  assert.deepEqual([b.table.b1.net_paye, b.table.b1.paye_le, b.table.b1.paye_note, b.table.b1.paye_lot, b.table.b1.paye_versements.length], [30, "2026-11-28", "PARTIEL", "L1", 1]);
  assert.deepEqual([b.table.b2.net_paye, b.table.b2.paye_le, b.table.b2.paye_versements], [null, null, null]);
  assert.deepEqual(paiementsFaits(b.reservations, b.netDe).map((p) => [p.montant, p.note]), [[30, "PARTIEL"]]);
  // R404-01 : annuler une seconde fois, ou depuis une liste périmée, est sans effet.
  assert.deepEqual(ecrituresAnnulation(["b1", "b2"], "L2", outils(b)), []);
  // Sans lot : tout ce qui est payé sur le service s'efface. Un ancien net payé sans versement noté n'a que le lot de sa colonne.
  assert.deepEqual(valeursSansLot(ligneAPayer(b.reservations[2], b.netDe(b.reservations[2]))), VALEURS_ANNULATION_PAIEMENT);
  assert.equal(valeursSansLot({ paye: 100, versements: [], lot: null }, "L9"), null);
  assert.equal(valeursSansLot({ paye: 0, versements: [], lot: null }), null);
});

test("R404-01 : deux personnes paient le même service sur la même lecture, les deux versements restent et rien ne dépasse le net", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 600, net_paye: 250, paye_le: "2026-11-20" };
  // A et B ont l'écran ouvert sur « déjà payé 250 ». A paie 100, puis B paie 350 : la règle relit le net payé à chaque appel.
  b.appliquer(ecrituresPaiement({ lignes: [{ reservation_id: "m1", montant: 100 }], lot: "A", date: "2026-11-30" }, outils(b)));
  assert.throws(() => ecrituresPaiement({ lignes: [{ reservation_id: "m1", montant: 350 }], lot: "B", date: "2026-11-30" }, outils(b)), new RegExp(REFUS_BASE.trop));
  assert.deepEqual([b.table.m1.net_paye, b.table.m1.paye_versements.map((v) => v.montant)], [350, [250, 100]], "les 100 de A sont gardés, B est refusé");
  b.appliquer(ecrituresPaiement({ lignes: [{ reservation_id: "m1", montant: 250 }], lot: "B2", date: "2026-11-30" }, outils(b)));
  assert.deepEqual([b.table.m1.net_paye, b.table.m1.paye_versements.map((v) => [v.montant, v.lot])], [600, [[250, "ANCIEN"], [100, "A"], [250, "B2"]]]);
  // Deux soldes simultanés : le second ne paie pas une seconde fois.
  assert.throws(() => ecrituresPaiement({ lignes: [{ reservation_id: "m1" }], lot: "C", date: "2026-11-30" }, outils(b)), new RegExp(REFUS_BASE.rien));
  // Le même lot rejoué (double envoi) : sans effet.
  assert.deepEqual(ecrituresPaiement({ lignes: [{ reservation_id: "m1", montant: 250 }], lot: "B2", date: "2026-11-30" }, outils(b)), []);
});

test("R404-02 : un lot est tout ou rien, un service refusé n'en laisse aucun payé", () => {
  const b = jeu();
  b.table.b2 = { net_prevu: 300.5, net_paye: 300.5, paye_le: "2026-11-29" };
  assert.throws(() => ecrituresPaiement({ lignes: [{ reservation_id: "b1" }, { reservation_id: "b2" }], lot: "L", date: "2026-11-30" }, outils(b)), new RegExp(REFUS_BASE.rien));
  assert.equal(b.table.b1.net_paye, undefined, "b1 n'est pas payé seul");
  assert.throws(() => ecrituresPaiement({ lignes: [{ reservation_id: "b1" }, { reservation_id: "s1" }], lot: "L", date: "2026-11-30" }, outils(b)), new RegExp(REFUS_BASE.hors_du));
  assert.throws(() => ecrituresPaiement({ lignes: [{ reservation_id: "b1" }, { reservation_id: "zz" }], lot: "L", date: "2026-11-30" }, outils(b)), new RegExp(REFUS_BASE.introuvable));
  assert.throws(() => ecrituresPaiement({ lignes: [{ reservation_id: "b1" }], lot: "L", date: "2026-12-02" }, outils(b)), new RegExp(REFUS_BASE.futur));
  assert.throws(() => ecrituresPaiement({ lignes: [{ reservation_id: "n1", montant: 5 }], lot: "L", date: "2026-11-30" }, outils(b)), new RegExp(REFUS_BASE.introuvable), "sans ligne de nets");
  assert.equal(refusBase(`Erreur 22023 : ${REFUS_BASE.rapproche}`), REFUS_BASE.rapproche);
  assert.equal(refusBase("panne du réseau"), null);
});

test("R404-10 : le refus de la garde Banque se dit dans la langue de l'écran partout où il peut tomber, et la suppression est gardée", () => {
  for (const f of ["views/paiement-partenaire.mjs", "views/reservations.mjs", "views/dossier.mjs"]) assert.match(lire(`src/gestion/js/${f}`), /messageRefus\(err\)/, f);
  const sql = lire("docs/gestion/migration-236-paiements-partenaires.sql");
  assert.match(sql, /create trigger garde_suppression before delete on reservations_nets/);
  assert.match(sql, /if not exists \(select 1 from entites e where e\.id = old\.entite_id\) then return old; end if;/, "la suppression de toute l'entreprise passe");
});

test("interblocage avec la Banque (40P01) : reconnu, dit clairement, rejoué avec la même clé sans double paiement", () => {
  assert.equal(conflitPassager(Object.assign(new Error("deadlock detected"), { code: "40P01" })), true);
  assert.equal(conflitPassager(new Error("ERROR: deadlock detected\nDETAIL: Process 1 waits for ShareLock")), true);
  assert.equal(conflitPassager(Object.assign(new Error("could not serialize access due to concurrent update"), { code: "40001" })), true);
  assert.equal(conflitPassager(new Error(REFUS_BASE.trop)), false, "un refus métier n'est pas un conflit passager");
  assert.equal(conflitPassager(null), false);
  // Le second essai renvoie le même lot : écrit une fois quand le premier a été annulé par la base, sans effet s'il était passé.
  const b = jeu();
  const essai = () => ecrituresPaiement({ lignes: [{ reservation_id: "b1" }, { reservation_id: "b2" }], lot: "CLE", date: "2026-11-30" }, outils(b));
  const premier = essai(); // annulé par la base : rien n'est appliqué
  assert.equal(premier.length, 2);
  assert.equal(b.table.b1.net_paye, undefined);
  b.appliquer(essai()); // « Réessayer »
  assert.deepEqual([b.table.b1.net_paye, b.table.b2.net_paye], [400, 300.5]);
  assert.deepEqual(essai(), [], "un troisième envoi de la même clé n'écrit rien");
  assert.deepEqual([b.table.b1.paye_versements.length, b.table.b2.paye_versements.length], [1, 1]);
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /const lot = uid\(\);/, "la clé naît à l'ouverture de la fenêtre, pas à chaque envoi");
  assert.match(vue, /if \(conflitPassager\(err\)\) \{\s+alerte\.hidden = false;\s+bouton\.textContent = tr\("Réessayer"\);/);
  assert.match(vue, /\{ action: tr\("Réessayer"\), faire \}/, "l'annulation se rejoue aussi");
  assert.match(lire("src/gestion/js/store-supabase.mjs"), /verifieAvecCode\(await sb\.rpc\("nets_payer"/);
  const sql = lire("docs/gestion/migration-236-paiements-partenaires.sql");
  assert.equal((sql.match(/order by rn\.id for update;/g) || []).length, 2, "payer et annuler verrouillent dans l'ordre de reservations_nets.id");
});

test("R404-07 : la date proposée et la borne « pas dans le futur » suivent le fuseau de l'organisation", async () => {
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /const ajd = jourLocal\(\);/);
  assert.doesNotMatch(vue, /aujourdhui\(/);
  const { contexteDe, jourLocal } = await import("../src/gestion/js/defauts-organisation.mjs");
  // 20 h à Zurich le 1er décembre : il est 2 h le 2 décembre à Bangkok. Un virement daté du 2 est du jour, pas du futur.
  const instant = new Date("2026-12-01T19:00:00Z");
  assert.equal(jourLocal(contexteDe({ fuseau: "Asia/Bangkok" }), instant), "2026-12-02");
  assert.equal(jourLocal(contexteDe({ fuseau: "Europe/Zurich" }), instant), "2026-12-01");
  assert.equal(erreurPaiement([{ reste: 100, paye: 0, versements: [] }], { montant: 100, date: "2026-12-02" }, "2026-12-02"), null);
});

test("R404-01 : l'écran ne calcule plus le paiement lui-même, il appelle la base en une fois", () => {
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.doesNotMatch(vue, /enregistrerLie/);
  assert.match(vue, /await payerNets\(/);
  assert.match(vue, /await annulerPaiementNets\(/);
  const sql = lire("docs/gestion/migration-236-paiements-partenaires.sql");
  assert.match(sql, /function nets_payer\(p_lignes jsonb, p_lot uuid, p_date date, p_moyen text default null, p_note text default null\)\s+returns setof reservations_nets language plpgsql security invoker/);
  assert.match(sql, /from reservations_nets where reservation_id = \(l ->> 'reservation_id'\)::uuid for update/);
  assert.match(sql, /function nets_annuler_paiement\(p_reservations uuid\[\], p_lot uuid default null\)\s+returns setof reservations_nets language plpgsql security invoker/);
  for (const t of Object.values(REFUS_BASE)) assert.ok(sql.includes(t.replace(/'/g, "''")), `la base lève « ${t} »`);
  const supa = lire("src/gestion/js/store-supabase.mjs");
  assert.match(supa, /rpc\("nets_payer"/);
  assert.match(supa, /rpc\("nets_annuler_paiement"/);
});

test("annuler un paiement : le net prévu reste, tout ce qui dit payé s'efface", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 700, net_paye: 700, paye_le: "2026-11-23", paye_moyen: "virement", paye_note: "x", paye_lot: "L1" };
  b.appliquer([{ reservation_id: "m1", valeurs: VALEURS_ANNULATION_PAIEMENT }]);
  const l = ligneAPayer(b.reservations[0], b.netDe(b.reservations[0]));
  assert.deepEqual([l.etat, l.reste, l.paye_le, l.moyen, l.lot, l.versements.length], ["a_payer", 700, null, null, null, 0]);
});

test("détail d'une ligne du dû : les services à payer d'abord, puis par date", () => {
  const b = jeu();
  b.table.b1 = { net_prevu: 400, net_paye: 400, paye_le: "2026-11-29" };
  const d = detailDu(b.reservations.filter((r) => ["b1", "b2", "m1"].includes(r.id)), b.netDe);
  assert.deepEqual(d.map((l) => l.reservation.id), ["m1", "b2", "b1"]);
});

test("migration 236 : ajout seulement, idempotente, avec son retour ; les écrans l'utilisent", () => {
  const sql = lire("docs/gestion/migration-236-paiements-partenaires.sql");
  for (const c of ["paye_moyen", "paye_note", "paye_lot", "paye_versements"]) assert.match(sql, new RegExp(`add column if not exists ${c} `));
  // Hors du corps des fonctions (qui écrivent à l'appel, pas à la migration) : aucune donnée existante n'est touchée.
  assert.doesNotMatch(sql.replace(/^\s*--.*$/gm, "").replace(/\$\$[\s\S]*?\$\$/g, ""), /drop column|drop table|delete from|^\s*update /im);
  // Banque : un net payé ne baisse pas sous ce que la banque a rapproché de lui (annulation d'un seul côté).
  assert.match(sql, /create trigger garde_rapprochement before update of net_paye, paye_versements, paye_le, paye_lot on reservations_nets/);
  // RB-03 : la garde protège le versement que la banque prouve (même montant), pas seulement le total.
  assert.match(sql, /where m\.apres < least\(m\.rapproches, m\.avant\)/);
  assert.ok(sql.indexOf("function nets_versements") < sql.indexOf("function nets_garde_rapprochement"), "nets_versements est créée avant la garde qui l'appelle");
  assert.match(sql, /cible = 'net' and x\.cible_id = old\.id and x\.statut = 'valide'/);
  assert.match(sql, /revoke all on function nets_garde_rapprochement\(\) from public, anon, authenticated/);
  const retour = lire("docs/gestion/retour-236-paiements-partenaires.sql");
  assert.match(retour, /drop function if exists nets_garde_rapprochement\(\)/);
  for (const c of ["paye_moyen", "paye_note", "paye_lot", "paye_versements"]) assert.match(retour, new RegExp(`drop column if exists ${c}`));
  assert.match(lire("src/gestion/js/views/dossier.mjs"), /sectionAPayerDossier\(d\)/);
  const du = lire("src/gestion/js/views/du.mjs");
  assert.match(du, /paiementsFaits\(/);
  assert.doesNotMatch(du, /paye_le: aujourdhui\(\)/, "plus de « Marquer payé » daté d'office du jour du clic");
});
