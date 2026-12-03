// tests/gestion-paiements-partenaire.test.js : payer les partenaires (01.12.2026, migration 236).
// Le cas type, avec des montants inventés : une cliente paie chez nous 1 000, le net de 700 est dû au partenaire. Le dossier doit le
// montrer, le paiement se note avec sa date, son moyen et sa référence, et la sortie du compte se retrouve par son montant.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ligneAPayer, payable, dejaNote, noterSortie, reponsesSortie, MOYEN_SORTIE_BANQUE, sortisParNet, netAvecBanque, versementsDe, valeursSansLots, vuPourAnnuler, refusPerime, reponsePerdue, ecrituresPaiement, ecrituresAnnulation, REFUS_BASE, refusBase, conflitPassager, aPayerDuDossier, erreurPaiement, valeursPaiement, totalAPayer, paiementsFaits, paiementsDansPeriode, chercherPaiements, montantCherche, detailDu, VALEURS_ANNULATION_PAIEMENT, NOTE_PAIEMENT_MAX } from "../src/gestion/js/paiements-partenaire-calc.mjs";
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

test("fiche du service : le net payé s'y lit, il ne s'y saisit plus (R404-14) ; des versements dont la somme diffère ne font pas foi", () => {
  const fiche = lire("src/gestion/js/views/reservations.mjs");
  assert.doesNotMatch(fiche, /id: "r-paye"|id: "r-paye-le"|net_paye: nb\(/, "plus de champ ni d'écriture du net payé dans « Modifier »");
  assert.match(fiche, /valeur-lue/);
  assert.deepEqual(versementsDe({ net_paye: 600, paye_versements: [{ date: "2026-11-23", montant: 700 }] }), [], "somme différente du net payé");
  assert.equal(versementsDe({ net_paye: 700, paye_versements: [{ date: "2026-11-23", montant: 250 }, { date: "2026-11-30", montant: 450 }] }).length, 2);
});

test("R404-14 : annuler porte sur ce que la personne a vu, jamais sur tout ce qui est en base", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 600 };
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 250 }], lot: "A", date: "2026-11-28", note: "V-250" }));
  // L'écran de la personne affiche « payé 250 » (un versement, lot A). Un collègue paie le solde de 350.
  const vue = ligneAPayer(b.reservations[0], structuredClone(b.table.m1));
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1" }], lot: "B", date: "2026-11-30", note: "V-350" }));
  assert.equal(b.table.m1.net_paye, 600);
  const envoi = vuPourAnnuler(vue);
  assert.deepEqual(envoi, { reservation_id: "m1", vu: 250, lots: ["A"] }, "l'écran envoie le net payé vu et les versements vus");
  assert.throws(() => ecrituresAnnulation([envoi], outils(b)), new RegExp(REFUS_BASE.change), "le service a changé : refus");
  assert.deepEqual([b.table.m1.net_paye, b.table.m1.paye_versements.length], [600, 2], "les 600 sont intacts");
  assert.equal(refusPerime(REFUS_BASE.change), true);
  // Écran relu : il voit 600 et deux versements. Depuis « Paiements faits », il annule le lot A seul.
  const relu = ligneAPayer(b.reservations[0], b.table.m1);
  b.appliquer(ecrituresAnnulation([vuPourAnnuler(relu, "A")], outils(b)));
  assert.deepEqual([b.table.m1.net_paye, b.table.m1.paye_note, b.table.m1.paye_versements.map((v) => v.lot)], [350, "V-350", ["B"]]);
  // Depuis le dossier relu : les versements affichés (ici B). Jamais un « tout » implicite.
  assert.deepEqual(vuPourAnnuler(ligneAPayer(b.reservations[0], b.table.m1)).lots, ["B"]);
  assert.deepEqual(vuPourAnnuler({ reservation: { id: "x" }, paye: 100, versements: [], lot: null }).lots, [null], "ancien net payé sans versement : désigné par null");
  const sql = lire("docs/gestion/migration-236-paiements-partenaires.sql");
  assert.match(sql, /function nets_annuler_paiement\(p_vus jsonb\)/);
  assert.doesNotMatch(sql.replace(/^\s*--.*$/gm, ""), /create or replace function nets_annuler_paiement\(p_reservations/);
  assert.match(lire("src/gestion/js/views/paiement-partenaire.mjs"), /const vus = liste\.map\(\(l\) => vuPourAnnuler\(l, versement \? lot : undefined\)\);/);
});

test("R404-15 et R404-16 : lot rejoué avec un autre montant refusé ; fenêtre rouverte après une réponse perdue, le versement ne s'ajoute pas", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 600 };
  // Premier envoi passé en base, réponse perdue : l'écran croit toujours « payé 0 ».
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 250, vu: 0 }], lot: "CLE", date: "2026-11-28" }));
  // R404-15 : même fenêtre (même clé), montant corrigé à 350, ou date corrigée : refusé, pas « enregistré ».
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 350, vu: 0 }], lot: "CLE", date: "2026-11-28" }), new RegExp(REFUS_BASE.autre));
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 250, vu: 0 }], lot: "CLE", date: "2026-11-29" }), new RegExp(REFUS_BASE.autre));
  assert.deepEqual(payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 250, vu: 0 }], lot: "CLE", date: "2026-11-28" }), [], "le même envoi rejoué reste sans effet");
  // R404-16 : fenêtre fermée puis rouverte, clé neuve, l'écran affiche encore « payé 0 » : les 250 ressaisis sont refusés.
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 250, vu: 0 }], lot: "NEUVE", date: "2026-11-28" }), new RegExp(REFUS_BASE.change));
  assert.deepEqual([b.table.m1.net_paye, b.table.m1.paye_versements.length], [250, 1], "250 en base pour 250 sortis");
  const sansVu = { lignes: [{ reservation_id: "m1", montant: 100 }], lot: "SANS-VU", date: "2026-11-28" };
  assert.throws(() => ecrituresPaiement(sansVu, outils(b)), new RegExp(REFUS_BASE.change), "sans « vu », la base refuse");
  // Écran relu (payé 250) : le solde passe.
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1", vu: 250 }], lot: "SOLDE", date: "2026-11-30" }));
  assert.equal(b.table.m1.net_paye, 600);
  assert.equal(reponsePerdue(new TypeError("Failed to fetch")), true);
  assert.equal(reponsePerdue(new Error(REFUS_BASE.trop)), false);
  assert.equal(reponsePerdue(Object.assign(new Error("deadlock detected"), { code: "40P01" })), false);
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /reservation_id: l\.reservation\.id, vu: l\.paye,/, "payer envoie le net payé affiché");
  assert.match(vue, /ferme: \(\) => \{ if \(aRelire\) relireNets\(ids\)\.then\(apres\); \}/, "après une erreur, la fermeture relit les services");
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
  assert.match(lire("src/gestion/js/views/du.mjs"), /texteTrop\(g\.trop, g\.payeSansNet, cx\)/);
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
// `vu` : le net payé que l'écran afficherait au moment de l'appel (lecture fraîche), pour les essais qui ne portent pas sur un écran périmé.
const vuFrais = (b, lignes) => lignes.map((x) => ("vu" in x ? x : { ...x, vu: (b.table[x.reservation_id] || {}).net_paye || 0 }));
const payerEnBase = (b, { lignes, ...reste }, extra) => ecrituresPaiement({ lignes: vuFrais(b, lignes), ...reste }, outils(b, extra));
const annulerEnBase = (b, ids, lots) => ecrituresAnnulation(ids.map((id) => ({ reservation_id: id, vu: (b.table[id] || {}).net_paye || 0, lots })), outils(b));
const outils = (b, extra = {}) => ({ reservationDe: (id) => b.reservations.find((r) => r.id === id) || null, netDe: b.netDe, ajd: AJD, lotAncien: () => "ANCIEN", ...extra });

test("annuler UN paiement de la liste : seuls les versements de ce lot s'en vont, l'autre garde sa date et sa référence", () => {
  const b = jeu();
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "b1", montant: 30 }], lot: "L1", date: "2026-11-28", moyen: "especes", note: "PARTIEL" }));
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "b1" }, { reservation_id: "b2" }], lot: "L2", date: "2026-11-30", note: "LOT" }));
  const lot = paiementsFaits(b.reservations, b.netDe).find((p) => p.lot === "L2");
  assert.equal(lot.montant, 670.5);
  b.appliquer(annulerEnBase(b, lot.lignes.map((l) => l.reservation.id), [lot.lot]));
  assert.deepEqual([b.table.b1.net_paye, b.table.b1.paye_le, b.table.b1.paye_note, b.table.b1.paye_lot, b.table.b1.paye_versements.length], [30, "2026-11-28", "PARTIEL", "L1", 1]);
  assert.deepEqual([b.table.b2.net_paye, b.table.b2.paye_le, b.table.b2.paye_versements], [null, null, null]);
  assert.deepEqual(paiementsFaits(b.reservations, b.netDe).map((p) => [p.montant, p.note]), [[30, "PARTIEL"]]);
  // R404-01 : annuler une seconde fois, ou depuis une liste périmée, est sans effet.
  assert.deepEqual(annulerEnBase(b, ["b1", "b2"], ["L2"]), []);
  // Un ancien net payé sans versement noté se désigne par un lot null ; un lot inconnu, ou rien de payé : sans effet.
  assert.deepEqual(valeursSansLots({ paye: 100, versements: [], lot: null }, [null]), VALEURS_ANNULATION_PAIEMENT);
  assert.equal(valeursSansLots({ paye: 100, versements: [], lot: null }, ["L9"]), null);
  assert.equal(valeursSansLots({ paye: 0, versements: [], lot: null }, [null]), null);
  assert.equal(valeursSansLots({ paye: 100, versements: [{ montant: 100, lot: "A" }], lot: "A" }, []), null, "jamais « tout » : sans lot désigné, rien ne s'annule");
});

test("R404-01 : deux personnes paient le même service sur la même lecture, les deux versements restent et rien ne dépasse le net", () => {
  const b = jeu();
  b.table.m1 = { net_prevu: 600, net_paye: 250, paye_le: "2026-11-20" };
  // A et B ont l'écran ouvert sur « déjà payé 250 ». A paie 100, puis B paie 350 : la règle relit le net payé à chaque appel.
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 100 }], lot: "A", date: "2026-11-30" }));
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 350 }], lot: "B", date: "2026-11-30" }), new RegExp(REFUS_BASE.trop));
  assert.deepEqual([b.table.m1.net_paye, b.table.m1.paye_versements.map((v) => v.montant)], [350, [250, 100]], "les 100 de A sont gardés, B est refusé");
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 250 }], lot: "B2", date: "2026-11-30" }));
  assert.deepEqual([b.table.m1.net_paye, b.table.m1.paye_versements.map((v) => [v.montant, v.lot])], [600, [[250, "ANCIEN"], [100, "A"], [250, "B2"]]]);
  // Deux soldes simultanés : le second ne paie pas une seconde fois.
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "m1" }], lot: "C", date: "2026-11-30" }), new RegExp(REFUS_BASE.rien));
  // Le même lot rejoué (double envoi) : sans effet.
  assert.deepEqual(payerEnBase(b, { lignes: [{ reservation_id: "m1", montant: 250 }], lot: "B2", date: "2026-11-30" }), []);
});

test("R404-02 : un lot est tout ou rien, un service refusé n'en laisse aucun payé", () => {
  const b = jeu();
  b.table.b2 = { net_prevu: 300.5, net_paye: 300.5, paye_le: "2026-11-29" };
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "b1" }, { reservation_id: "b2" }], lot: "L", date: "2026-11-30" }), new RegExp(REFUS_BASE.rien));
  assert.equal(b.table.b1.net_paye, undefined, "b1 n'est pas payé seul");
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "b1" }, { reservation_id: "s1" }], lot: "L", date: "2026-11-30" }), new RegExp(REFUS_BASE.hors_du));
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "b1" }, { reservation_id: "zz" }], lot: "L", date: "2026-11-30" }), new RegExp(REFUS_BASE.introuvable));
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "b1" }], lot: "L", date: "2026-12-02" }), new RegExp(REFUS_BASE.futur));
  assert.throws(() => payerEnBase(b, { lignes: [{ reservation_id: "n1", montant: 5 }], lot: "L", date: "2026-11-30" }), new RegExp(REFUS_BASE.introuvable), "sans ligne de nets");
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
  const essai = () => payerEnBase(b, { lignes: [{ reservation_id: "b1" }, { reservation_id: "b2" }], lot: "CLE", date: "2026-11-30" });
  const premier = essai(); // annulé par la base : rien n'est appliqué
  assert.equal(premier.length, 2);
  assert.equal(b.table.b1.net_paye, undefined);
  b.appliquer(essai()); // « Réessayer »
  assert.deepEqual([b.table.b1.net_paye, b.table.b2.net_paye], [400, 300.5]);
  assert.deepEqual(essai(), [], "un troisième envoi de la même clé n'écrit rien");
  assert.deepEqual([b.table.b1.paye_versements.length, b.table.b2.paye_versements.length], [1, 1]);
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /const lot = uid\(\);/, "la clé naît à l'ouverture de la fenêtre, pas à chaque envoi");
  assert.match(vue, /if \(conflitPassager\(err\) \|\| reponsePerdue\(err\)\) \{[\s\S]{0,260}alerte\.hidden = false;\s+bouton\.textContent = tr\("Réessayer"\);/);
  assert.match(vue, /\{ action: tr\("Réessayer"\), faire \}/, "l'annulation se rejoue aussi");
  assert.match(lire("src/gestion/js/store-supabase.mjs"), /verifieAvecCode\(await sb\.rpc\("nets_payer"/);
  const sql = lire("docs/gestion/migration-236-paiements-partenaires.sql");
  assert.equal((sql.match(/order by rn\.id for update;/g) || []).length, 2, "payer et annuler verrouillent dans l'ordre de reservations_nets.id");
});

test("RB-02 : le payé montré est le plus grand du net noté et de la sortie en banque, jamais leur somme", () => {
  const b = jeu();
  // Les lignes de nets ont un identifiant, comme en base : c'est lui que banque_nets_sortis rend.
  const net = (id, v) => (b.table[id] = { id: `net-${id}`, ...v });
  net("m1", { net_prevu: 600, net_paye: 250, paye_le: "2026-11-20" });
  net("b1", { net_prevu: 600, net_paye: 600, paye_le: "2026-11-21" });
  net("b2", { net_prevu: 600 });
  net("b3", { net_prevu: 600 });
  const sortis = sortisParNet([
    { net_id: "net-m1", montant: 350, dernier: "2026-11-30" },
    { net_id: "net-b1", montant: 350, dernier: "2026-11-30" },
    { net_id: "net-b2", montant: 600, dernier: "2026-11-29" },
    { net_id: "net-autre-entreprise", montant: 999, dernier: "2026-11-29" },
    { net_id: "net-b3", montant: 0, dernier: null },
  ]);
  const netDe = (r) => netAvecBanque(b.netDe(r), sortis);
  const l = (id) => ligneAPayer(b.reservations.find((r) => r.id === id), netDe(b.reservations.find((r) => r.id === id)));
  assert.deepEqual([l("m1").montre, l("m1").reste, l("m1").etat, l("m1").sortiBanque, l("m1").sortiLe, l("m1").paye], [350, 250, "partiel", 350, "2026-11-30", 250], "noté 250, sorti 350 : payé 350, pas 600 ; « vu » reste le noté");
  assert.deepEqual([l("m1").question, payable(l("m1")), l("m1").ouiNote, l("m1").nonNote], [true, false, 100, 350], "mais rien ne se paie sans dire si les 250 font partie des 350 : oui, 100 manquent ; non, 350 s'ajoutent");
  assert.deepEqual([l("b1").montre, l("b1").reste, l("b1").etat, l("b1").sortiBanque], [600, 0, "paye", 0], "noté 600, sorti 350 : payé 600, la sortie ne fait que le confirmer");
  assert.deepEqual([l("b1").question, l("b1").ouiNote, l("b1").nonNote, payable(l("b1"))], [false, 0, 0, false], "rien à noter ni à payer, quelle que soit la réponse : aucune question");
  assert.deepEqual([l("b2").montre, l("b2").reste, l("b2").etat, l("b2").sortiBanque, l("b2").paye], [600, 0, "paye", 600, 0], "rien de noté, sorti 600 : payé, plus de bouton Payer");
  assert.deepEqual([l("b3").montre, l("b3").reste, l("b3").etat, l("b3").sortiBanque], [0, 600, "a_payer", 0], "aucune sortie : comme avant");
  // La ligne du dû : payé = somme des plus grands, reste par service, et ce que la banque prouve au-delà du noté.
  const g = duParPartenaire(b.reservations.filter((r) => ["m1", "b1", "b2"].includes(r.id)), netDe)[0];
  assert.deepEqual([g.net_prevu, g.net_paye, g.reste, g.sorti_banque], [1800, 1550, 250, 950], "350 + 600 + 600 payés, 250 restent ; sorties à régler : 350 + 600");
  // Deux entreprises : seuls les nets de la liste rendue pour CETTE entreprise sont touchés ; une sortie d'ailleurs ne colle à rien.
  assert.equal(netAvecBanque({ id: "net-x", net_prevu: 100 }, sortis).sorti_banque, undefined);
  // Fonction absente, agence sans Banque, démonstration : liste vide, rien ne change.
  const vide = sortisParNet([]);
  const sans = duParPartenaire(b.reservations.filter((r) => ["m1", "b1", "b2"].includes(r.id)), (r) => netAvecBanque(b.netDe(r), vide))[0];
  assert.deepEqual([sans.net_paye, sans.reste, sans.sorti_banque], [850, 950, 0]);
  assert.deepEqual([sortisParNet(null).size, sortisParNet(undefined).size, netAvecBanque(null, sortis)], [0, 0, null]);
  const supa = lire("src/gestion/js/store-supabase.mjs");
  assert.match(supa, /rpc\("banque_nets_sortis", \{ p_entite: entiteId \}\);\s+if \(error\) \{\s+if \(!fonctionAbsente\(error\)\) console\.warn\("banque_nets_sortis", error\.message\);\s+return \[\];/, "fonction absente ou refus : aucune sortie, pas d'erreur à l'écran");
  assert.match(lire("src/gestion/js/store-local.mjs"), /async banqueNetsSortis\(\) \{\s+return \[\];/);
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /if \(!entite \|\| !voitAPayer\(cx\) \|\| typeof etat\.store\.banqueNetsSortis !== "function"\) return;/, "sans le droit sur les nets, rien n'est demandé");
  assert.match(vue, /reservation_id: l\.reservation\.id, vu: l\.paye,/, "payer envoie toujours le net NOTÉ, pas le plus grand");
  assert.match(lire("src/gestion/js/views/du.mjs"), /duParPartenaire\(cx\.db\.reservations, netAvecSortie, dossiersAnnules\(\)\)/);
});

test("R404-19 : une sortie en banque non notée se note d'abord, puis le solde se paie, et il ne reste rien", () => {
  const b = jeu();
  b.table.m1 = { id: "net-m1", net_prevu: 600 };
  b.table.b1 = { id: "net-b1", net_prevu: 400 };
  const sortis = sortisParNet([{ net_id: "net-m1", montant: 250, dernier: "2026-11-28" }]);
  const netDe = (r) => netAvecBanque(b.netDe(r), sortis);
  const ligne = (id) => ligneAPayer(b.reservations.find((r) => r.id === id), netDe(b.reservations.find((r) => r.id === id)));
  // Net de 600, 250 sortis en banque et non notés : l'écran montre 350 à payer, mais on ne paie pas avant d'avoir noté la sortie.
  let l = ligne("m1");
  assert.deepEqual([l.montre, l.reste, l.aNoter, payable(l)], [250, 350, 250, false]);
  assert.deepEqual(erreurPaiement([l], { montant: 350, date: "2026-11-30" }, AJD), { champ: "montant", code: "sortie" }, "la fenêtre Payer refuse");
  const envoi = noterSortie(l, "CLE-SORTIE", AJD);
  assert.deepEqual(envoi, { lignes: [{ reservation_id: "m1", vu: 0, montant: 250 }], lot: "CLE-SORTIE", date: "2026-11-28", moyen: "@banque", note: null }, "la différence, à la date de la sortie, vu = le net noté");
  b.appliquer(ecrituresPaiement(envoi, outils(b)));
  l = ligne("m1");
  assert.deepEqual([l.paye, l.montre, l.reste, l.aNoter, payable(l)], [250, 250, 350, 0, true], "sortie notée : 250 notés, 350 restent, payable");
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1" }], lot: "SOLDE", date: "2026-11-30" }));
  l = ligne("m1");
  assert.deepEqual([l.paye, l.montre, l.reste, l.aNoter, l.etat], [600, 600, 0, 0, "paye"], "solde payé : reste zéro, plus rien n'est réclamé (avant : encore 250)");
  assert.deepEqual(b.table.m1.paye_versements.map((v) => [v.montant, v.moyen]), [[250, "@banque"], [350, null]]);
  // R404-19 bis, paiement groupé : le service dont la sortie n'est pas notée est écarté, le total est celui des services réellement payés.
  const c = jeu();
  c.table.b1 = { id: "net-b1", net_prevu: 600 };
  c.table.b2 = { id: "net-b2", net_prevu: 400 };
  const sortisC = sortisParNet([{ net_id: "net-b1", montant: 250, dernier: "2026-11-28" }]);
  const du = aPayerDuDossier(c.reservations.filter((r) => ["b1", "b2"].includes(r.id)), (r) => netAvecBanque(c.netDe(r), sortisC));
  assert.deepEqual([du.aPayer.map((x) => x.reservation.id), du.aNoter.map((x) => x.reservation.id), totalAPayer(du.aPayer)], [["b2"], ["b1"], 400], "fenêtre 400, enregistré 400 (avant : fenêtre 750, enregistré 1 000)");
  // La banque prouve plus que le net prévu, ou le net prévu manque : on ne note jamais au-delà du net prévu.
  const plus = ligneAPayer({ id: "x", partenaire_id: "p", statut: "confirme" }, { id: "n", net_prevu: 600, net_paye: 100, sorti_banque: 900 });
  assert.deepEqual([plus.aNoter, plus.reste, plus.question, plus.ouiNote, plus.nonNote], [0, 0, true, 500, 0], "100 notés à la main, 900 sortis : rien à payer ; « oui » note jusqu'au net prévu, « en plus » dépasserait et n'est pas offert");
  const seule = ligneAPayer({ id: "x", partenaire_id: "p", statut: "confirme" }, { id: "n", net_prevu: 600, sorti_banque: 900 });
  assert.deepEqual([seule.aNoter, seule.reste, seule.question], [600, 0, false], "rien de noté, 900 sortis : on note au plus le net prévu");
  assert.equal(ligneAPayer({ id: "x", partenaire_id: "p", statut: "confirme" }, { id: "n", net_prevu: null, sorti_banque: 300 }).aNoter, 0);
  // Date de la sortie dans le futur (fuseau) ou absente : le jour de l'organisation.
  assert.equal(noterSortie({ reservation: { id: "x" }, paye: 0, aNoter: 10, sortiLe: null }, "L", AJD).date, AJD);
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(lire("src/gestion/js/views/du.mjs"), /new Set\(lignes\.filter\(payable\)\.slice\(0, LOT_MAX\)\.map/);
});

test("code-review de la PR 462 et R462-01 : un paiement noté à la main face à une sortie d'un autre montant, aucune réponse ne fait payer en trop", () => {
  const cas = (net, sorti) => {
    const b = jeu();
    b.table.m1 = { id: "net-m1", ...net };
    const sortis = sortisParNet(sorti ? [{ net_id: "net-m1", montant: sorti, dernier: "2026-11-28" }] : []);
    const ligne = () => ligneAPayer(b.reservations.find((r) => r.id === "m1"), netAvecBanque(b.netDe(b.reservations.find((r) => r.id === "m1")), sortis));
    const noter = (montant) => b.appliquer(ecrituresPaiement(noterSortie(ligne(), "SORTIE", AJD, montant), outils(b)));
    const solder = () => b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1" }], lot: "SOLDE", date: "2026-11-30" }));
    return { b, ligne, noter, solder };
  };
  const note = (montant, prevu = 600, moyen = "especes") => ({ net_prevu: prevu, net_paye: montant, paye_le: "2026-11-10", paye_moyen: moyen, paye_lot: "A", paye_versements: [{ date: "2026-11-10", montant, moyen, note: null, lot: "A" }] });
  const etat = (l) => [l.montre, l.reste, l.question, l.ouiNote, l.nonNote, payable(l)];

  // R462-01, le cas rouge : net 600, 250 notés, sorties de 250 et 350. Tout est payé. Avant : « payer le solde » de 350, 950 pour 600.
  let x = cas(note(250), 600);
  assert.deepEqual(etat(x.ligne()), [600, 0, true, 350, 0, false], "rien à payer ; « oui » note les 350 qui manquent, « en plus » n'est pas offert");
  assert.deepEqual(erreurPaiement([x.ligne()], { montant: 350, date: "2026-11-30" }, AJD), { champ: "montant", code: "rien" }, "la fenêtre Payer n'a rien à proposer");
  x.noter(x.ligne().ouiNote);
  assert.deepEqual([x.ligne().paye, x.ligne().reste, x.ligne().question, payable(x.ligne())], [600, 0, false, false], "oui : 600 payés pour 600 (avant : 950), plus rien à noter ni à payer, plus de question");
  assert.deepEqual([x.ligne().ouiNote, x.ligne().nonNote], [0, 0]);

  // Net 1 000, 250 notés, sorties 250 + 350. Oui : 600 payés, 400 restent. Non : 850 payés, 150 restent. (Avant : 1 350, ou 850 pour « autre ».)
  x = cas(note(250, 1000), 600);
  assert.deepEqual(etat(x.ligne()), [600, 400, true, 350, 600, false], "sans réponse : 400 affichés, le plus petit des deux restes, et rien ne se paie");
  x.noter(x.ligne().ouiNote);
  assert.deepEqual([x.ligne().paye, x.ligne().reste, x.ligne().question, payable(x.ligne())], [600, 400, true, false], "oui : 600 notés ; la question revient (la réponse ne s'enregistre pas avant la migration 255)");
  assert.deepEqual([x.ligne().ouiNote, payable(dejaNote(x.ligne())), dejaNote(x.ligne()).reste], [0, true, 400], "oui de nouveau : rien ne manque, le solde de 400 se paie");
  x.solder();
  assert.equal(x.ligne().paye, 1000, "1 000 payés pour 1 000");
  x = cas(note(250, 1000), 600);
  x.noter(x.ligne().nonNote);
  assert.deepEqual([x.ligne().paye, x.ligne().reste, x.ligne().question, payable(x.ligne())], [850, 150, false, true], "non, en plus : 250 + 600, 150 restent");

  // Net 2 250, 1 000 notés, 1 500 sortis, même paiement. Avant : 1 250 proposés, 2 750 pour 2 250.
  x = cas(note(1000, 2250, "virement"), 1500);
  assert.deepEqual(etat(x.ligne()), [1500, 750, true, 500, 0, false], "« en plus » dépasserait le net prévu ; « oui » note 500");
  x.noter(x.ligne().ouiNote);
  x.solder();
  assert.equal(x.ligne().paye, 2250, "2 250 payés pour 2 250");

  // Net 600, 250 notés, 350 sortis. Même paiement mal noté : oui, 350 puis 250 de solde. Espèces puis virement : non, 600.
  x = cas(note(250), 350);
  assert.deepEqual(etat(x.ligne()), [350, 250, true, 100, 350, false]);
  x.noter(x.ligne().ouiNote);
  assert.deepEqual([x.ligne().paye, x.ligne().reste, x.ligne().question, payable(x.ligne())], [350, 250, true, false], "oui : 350 payés, 250 restent (avant : 700 au bout)");
  assert.deepEqual([x.ligne().ouiNote, dejaNote(x.ligne()).reste], [0, 250]);
  x = cas(note(250), 350);
  x.noter(x.ligne().nonNote);
  assert.deepEqual([x.ligne().paye, x.ligne().reste, x.ligne().question, x.ligne().etat], [600, 0, false, "paye"], "non, en plus : 600 payés pour 600 (avant la code-review : 850)");
  assert.deepEqual(x.b.table.m1.paye_versements.map((v) => [v.montant, v.moyen, v.date]), [[250, "especes", "2026-11-10"], [350, "@banque", "2026-11-28"]]);

  // La sortie est plus petite que le noté (600 notés d'un coup, 350 vus en banque pour l'instant), net 1 000 : oui, rien ne manque,
  // le solde de 400 se paie ; non, 350 s'ajoutent.
  x = cas(note(600, 1000, "virement"), 350);
  let l = x.ligne();
  assert.deepEqual(etat(l), [600, 400, true, 0, 350, false]);
  assert.deepEqual([payable(dejaNote(l)), erreurPaiement([dejaNote(l)], { montant: 400, date: "2026-11-30" }, AJD)], [true, null], "oui : la fenêtre propose le solde de 400");

  // Le même montant noté et sorti : la question est posée quand même (250 en espèces puis 250 par virement sont deux paiements,
  // matrice des cas). Oui : rien ne manque, le solde de 350 se paie. Non : 250 s'ajoutent.
  x = cas(note(250), 250);
  assert.deepEqual(etat(x.ligne()), [250, 350, true, 0, 250, false]);
  assert.equal(dejaNote(x.ligne()).reste, 350);
  x = cas({ ...note(500), paye_versements: [{ date: "2026-11-10", montant: 200, lot: "A" }, { date: "2026-11-12", montant: 300, lot: "B" }] }, 500);
  assert.deepEqual(etat(x.ligne()), [500, 100, true, 0, 0, false], "200 et 300 notés, 500 sortis : la question, et « en plus » dépasserait");
  // Une sortie déjà notée d'un geste (moyen « banque ») n'est pas recomptée : seule la suivante attend, sans question.
  x = cas({ net_prevu: 900, net_paye: 250, paye_le: "2026-11-28", paye_moyen: "@banque", paye_lot: "S", paye_versements: [{ date: "2026-11-28", montant: 250, moyen: "@banque", note: null, lot: "S" }] }, 600);
  l = x.ligne();
  assert.deepEqual([l.montre, l.reste, l.sortiBanque, l.aNoter, l.question], [600, 300, 350, 350, false]);

  // R462-05 : net 600, 250 en espèces, 400 sortis EN PLUS. « Non » ne tient pas (650 pour 600) mais reste proposé : il n'écrit rien et
  // dit de corriger le net prévu. Avant, seul « oui » existait : 150 notés, 200 de solde, 850 sortis pour 600.
  x = cas(note(250), 400);
  l = x.ligne();
  assert.deepEqual(etat(l), [400, 200, true, 150, 0, false]);
  assert.deepEqual(reponsesSortie(l), { oui: { geste: "noter", montant: 150 }, non: { geste: "refus", total: 650, prevu: 600 } });
  // R462-06 : un moyen que l'agence a nommé « Banque » (identifiant « banque ») est un paiement noté à la main, pas une sortie déjà notée.
  x = cas(note(250, 600, "banque"), 350);
  assert.deepEqual(etat(x.ligne()), [350, 250, true, 100, 350, false], "la question est posée (avant : aucune, 850 payés)");
  assert.equal(MOYEN_SORTIE_BANQUE, "@banque");
  // L'écran : pas de « Payer » tant que la question se pose ; les deux réponses toujours là, avec leur montant, même apparence.
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /const reponses = reponsesSortie\(l\);\s+if \(reponses\) \{/);
  assert.match(vue, /h\("button", \{ class: "secondaire petit"/, "R462-07 : deux boutons de même poids");
  assert.match(vue, /tr\("Oui, noter les \{montant\} qui manquent"/);
  assert.match(vue, /tr\("Non, noter \{montant\} en plus"/);
  assert.match(vue, /oui\.geste === "noter"[\s\S]{0,900}sortieDejaNotee: true/);
  assert.match(vue, /c'est plus que le net prévu de \{prevu\}\. Corrigez d'abord le net prévu du service\."/);
  assert.match(vue, /if \(id === MOYEN_SORTIE_BANQUE\) return tr\("Banque"\);/);
  assert.match(vue, /map\(\(l\) => \(sortieDejaNotee \? dejaNote\(l\) : l\)\)\.filter\(payable\)/);
  assert.match(lire("src/gestion/js/views/du.mjs"), /ecrit && \(l\.aNoter > 0 \|\| l\.question\)/);
  assert.match(lire("src/gestion/js/operations-calc.mjs"), /const sb = sortieBanque\(n\);/);
  // R462-04 : noter une sortie se rejoue après un interblocage, avec la même clé, et relit après une réponse perdue.
  assert.match(vue, /const envoi = noterSortie\(l, uid\(\), jourLocal\(\), montant\);/);
  assert.match(vue, /Rien n'a été noté\."\), true, \{ action: tr\("Réessayer"\), faire \}\)/);
  // R462-03 : plus d'import inutile.
  assert.doesNotMatch(lire("src/gestion/js/views/partenaires.mjs"), /formatMontant/);
});

test("R404-20 : une annulation restée sans effet n'est pas annoncée comme faite", () => {
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /const lus = await annulerPaiementNets\(vus\);/);
  // R462-02 : comparé au net attendu après le retrait, pas à « moins qu'avant » (un collègue annule 250 puis resaisit 100).
  assert.match(vue, /const attendu = versement \? Math\.max\(0, Math\.round\(\(l\.paye - l\.verse\) \* 100\) \/ 100\) : 0;/);
  assert.match(vue, /return n && Math\.round\(Number\(n\.net_paye \|\| 0\) \* 100\) \/ 100 === attendu;/);
  assert.match(vue, /if \(annules < liste\.length\) await relireNets\(ids\)\.catch\(\(\) => \{\}\);/, "relu en base dès qu'un service n'a pas bougé");
  assert.match(vue, /annules === liste\.length\s+\? tr\("Paiement annulé\."\)/, "« Paiement annulé » seulement quand tous l'ont été");
  assert.match(vue, /tr\("Paiement annulé pour \{faits\} sur \{total\} services\./);
  assert.match(vue, /: tr\("Rien n'a été annulé : ce paiement l'était déjà/);
  // Le détail du dû : pas de bouton de paiement quand aucune ligne n'est payable (toutes attendent une sortie à noter).
  assert.match(lire("src/gestion/js/views/du.mjs"), /ecrit && lignes\.some\(payable\) \? bouton : null/);
  // Une seule définition du prix affiché : partenaires.mjs la réexporte.
  assert.match(lire("src/gestion/js/views/partenaires.mjs"), /import \{ prix, voitNets \} from "\.\/prix\.mjs";/);
  assert.doesNotMatch(lire("src/gestion/js/views/partenaires.mjs"), /export const prix = /);
  assert.match(lire("src/gestion/js/etat.mjs"), /const lus = await etat\.store\.netsAnnulerPaiement\(vus\);\s+poserNets\(lus\);\s+return lus \|\| \[\];/);
  // La règle rejouée : des versements vus qui n'existent plus ne changent rien.
  const b = jeu();
  b.table.m1 = { net_prevu: 600, net_paye: 250, paye_le: "2026-11-20", paye_lot: "NEUF", paye_versements: [{ date: "2026-11-20", montant: 250, lot: "NEUF" }] };
  assert.deepEqual(ecrituresAnnulation([{ reservation_id: "m1", vu: 250, lots: ["ANCIEN-LOT"] }], outils(b)), [], "sans effet : rien à écrire, le net payé reste 250");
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
  assert.match(sql, /function nets_annuler_paiement\(p_vus jsonb\)\s+returns setof reservations_nets language plpgsql security invoker/);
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
