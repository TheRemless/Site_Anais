// tests/gestion-paiements-partenaire.test.js : payer les partenaires (01.12.2026, migration 236).
// Le cas type, avec des montants inventés : une cliente paie chez nous 1 000, le net de 700 est dû au partenaire. Le dossier doit le
// montrer, le paiement se note avec sa date, son moyen et sa référence, et la sortie du compte se retrouve par son montant.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ligneAPayer, payable, dejaNote, noterSortie, reponsesSortie, MOYEN_SORTIE_BANQUE, attentesParNet, reponseSortie, reponseSortieFaite, ecrituresReponseSortie, sortisParNet, netAvecBanque, versementsDe, valeursSansLots, vuPourAnnuler, refusPerime, reponsePerdue, ecrituresPaiement, ecrituresAnnulation, REFUS_BASE, refusBase, conflitPassager, aPayerDuDossier, erreurPaiement, valeursPaiement, totalAPayer, paiementsFaits, paiementsDansPeriode, chercherPaiements, montantCherche, detailDu, VALEURS_ANNULATION_PAIEMENT, NOTE_PAIEMENT_MAX } from "../src/gestion/js/paiements-partenaire-calc.mjs";
import { duParPartenaire } from "../src/gestion/js/operations-calc.mjs";
import { actionsManque, avecMotifSortie, MOTIFS_AVEC_ACTION } from "../src/gestion/js/fiduciaire-actions-calc.mjs";
import { cibleAgence } from "../src/gestion/js/fiduciaire-calc.mjs";
import { MANQUE } from "../src/gestion/js/fiduciaire-textes.mjs";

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
  assert.match(vue, /if \(!entite \|\| !voitAPayer\(\) \|\| typeof etat\.store\.banqueNetsSortis !== "function"\) return;/, "sans le droit sur les nets, rien n'est demandé");
  assert.match(vue, /reservation_id: l\.reservation\.id, vu: l\.paye,/, "payer envoie toujours le net NOTÉ, pas le plus grand");
  assert.match(lire("src/gestion/js/views/du.mjs"), /duParPartenaire\(etat\.db\.reservations, netAvecSortie, dossiersAnnules\(\)\)/);
});

test("Fiduciaire : chaque motif « sans facture » a son action, aucun n'en est dépourvu", () => {
  // Tous les motifs que l'écran sait dire ont une action.
  assert.deepEqual(Object.keys(MANQUE).filter((code) => !MOTIFS_AVEC_ACTION.includes(code)), [], "un motif sans action est un défaut");
  const ctx = { dossierId: "D1", nets: true, ecrit: true, reste: 1400, banque: true, sortiBanque: 0, sortiLe: null };
  const une = (code, c = ctx) => actionsManque({ reservation_id: "R1", manque: [code], date_service: "2026-11-20" }, c);
  assert.deepEqual(une("prestataire_non_paye").map((a) => [a.type, a.href || "", a.libelle]), [["payer", "", "Noter le paiement du prestataire"], ["lien", "#/banque?mois=2026-11", "Chercher la sortie dans la Banque"]]);
  assert.deepEqual(une("prestataire_partiel").map((a) => [a.type, a.href || "", a.libelle]), [["payer", "", "Noter le solde du prestataire"], ["lien", "#/dossier/D1?services=1", "Corriger le net prévu"], ["lien", "#/banque?mois=2026-11", "Chercher la sortie dans la Banque"]]);
  assert.deepEqual(une("client_non_solde").map((a) => [a.type, a.href]), [["lien", "#/dossier/D1?paiement=1"]]);
  assert.deepEqual(une("commission_non_recue").map((a) => [a.type, a.href]), [["lien", "#/encaisser"]]);
  assert.deepEqual(une("date_reception").map((a) => [a.type, a.href]), [["lien", "#/encaisser"]]);
  assert.deepEqual(une("prix_vente").map((a) => [a.type, a.href]), [["lien", "#/dossier/D1"]]);
  assert.deepEqual(une("marge_nulle").map((a) => [a.type, a.href]), [["lien", "#/dossier/D1"]]);
  assert.deepEqual(une("service_supprime").map((a) => [a.type, a.href]), [["lien", "#/fiduciaire"]]);
  assert.deepEqual(une("partenaire_change").map((a) => [a.type, a.href]), [["lien", "#/fiduciaire"]]);
  for (const code of MOTIFS_AVEC_ACTION) assert.ok(une(code).length >= 1, code);
  // La banque a déjà sorti l'argent : le lien y mène, au mois de la sortie.
  assert.deepEqual(une("prestataire_non_paye", { ...ctx, sortiBanque: 1400, sortiLe: "2026-12-01", reste: 0 }).map((a) => [a.type, a.href, a.libelle]), [["lien", "#/dossier/D1", "Voir le service dans le dossier"], ["lien", "#/banque?mois=2026-12", "Voir la sortie dans la Banque"]]);
  // Sans le droit sur les nets, ou sans net prévu (rien à payer) : pas de fenêtre de paiement, le dossier.
  assert.deepEqual(une("prestataire_non_paye", { ...ctx, nets: false, banque: false }).map((a) => [a.type, a.href]), [["lien", "#/dossier/D1"]]);
  assert.deepEqual(une("prestataire_non_paye", { ...ctx, reste: 0, banque: false }).map((a) => [a.type, a.libelle]), [["lien", "Compléter le net dans le dossier"]]);
  // Sans écran Banque : aucun lien vers elle. Service non chargé : pas de lien de dossier inventé.
  assert.ok(une("prestataire_non_paye", { ...ctx, banque: false }).every((a) => !String(a.href || "").startsWith("#/banque")));
  assert.deepEqual(une("client_non_solde", { ...ctx, dossierId: null }), []);
  // Deux motifs qui mènent au même écran : un seul bouton.
  assert.equal(actionsManque({ reservation_id: "R1", manque: ["prix_vente", "marge_nulle"] }, ctx).length, 1);
  assert.equal(actionsManque({ reservation_id: "R1", manque: ["client_non_solde", "prestataire_non_paye"] }, ctx).length, 3);
  assert.deepEqual(actionsManque({ reservation_id: "R1", manque: [] }, ctx), []);
  // Relevés : prête mais pas facturée, et facturée mais à revoir, ont aussi leur action.
  assert.deepEqual(actionsManque({ reservation_id: "R1", manque: [], signal: "sans_facture" }, ctx).map((x) => [x.href, x.libelle]), [["#/fiduciaire", "Créer la facture"]]);
  assert.deepEqual(actionsManque({ reservation_id: "R1", manque: [], signal: "ecart" }, ctx).map((x) => [x.href, x.libelle]), [["#/fiduciaire", "Revoir les factures de ce service"]]);
  assert.equal(actionsManque({ reservation_id: "R1", manque: ["client_non_solde"], signal: "sans_facture" }, ctx).some((x) => x.code === "facture_a_creer"), false);
  for (const f of ["views/releves.mjs", "views/fiduciaire.mjs"]) assert.match(lire(`src/gestion/js/${f}`), /boutonsManque\(/, f);
  assert.match(lire("src/gestion/css/app.css"), /\.fid-actions > \.principal, \.fid-actions > \.bouton \{ min-height: var\(--cible\)/, "cibles de 44 px");
});

test("Fiduciaire : payé en partie n'est pas payé ; le cas trouvé en production, de la Banque jusqu'à « prêt »", () => {
  const chezNous = { statut: "confirme", paye_sur_place: false, montant_vente: 2000, remise: 0 };
  const client = { regle: true, date: "2026-11-18" };
  // Avant : virement validé dans Banque, net payé resté vide.
  assert.deepEqual(cibleAgence(chezNous, { net_prevu: 1400, net_paye: null, paye_le: null }, client).manque, ["prestataire_non_paye"]);
  // Après la 255 : la validation écrit le versement, le net payé et sa date suivent.
  const note = cibleAgence(chezNous, { net_prevu: 1400, net_paye: 1400, paye_le: "2026-11-20" }, client);
  assert.deepEqual([note.pret, note.cible, note.date, note.manque], [true, 600, "2026-11-20", []]);
  // Rapprochement rouvert : le versement est retiré, de nouveau « pas encore payé ».
  assert.deepEqual(cibleAgence(chezNous, { net_prevu: 1400, net_paye: null, paye_le: null }, client).manque, ["prestataire_non_paye"]);
  // Double virement partiel : rien ne se facture au premier (avant : prêt, avec 1 300 de marge au lieu de 600).
  const moitie = cibleAgence(chezNous, { net_prevu: 1400, net_paye: 700, paye_le: "2026-11-20" }, client);
  assert.deepEqual([moitie.pret, moitie.manque], [false, ["prestataire_partiel"]]);
  assert.equal(cibleAgence(chezNous, { net_prevu: 1400, net_paye: 1400, paye_le: "2026-11-24" }, client).cible, 600);
  // Le prestataire a coûté moins, net prévu corrigé : soldé. Payé au-delà du prévu, ou sans net prévu connu : comme avant.
  assert.equal(cibleAgence(chezNous, { net_prevu: 1300, net_paye: 1300, paye_le: "2026-11-20" }, client).cible, 700);
  assert.equal(cibleAgence(chezNous, { net_prevu: 1400, net_paye: 1500, paye_le: "2026-11-20" }, client).cible, 500);
  assert.equal(cibleAgence(chezNous, { net_paye: 1400, paye_le: "2026-11-20" }, client).pret, true);
  const sql = lire("docs/gestion/migration-255-nets-suivi-banque.sql");
  assert.match(sql, /jouer d''abord la migration 222/);
  assert.match(lire("docs/gestion/retour-255-nets-suivi-banque.sql"), /replace\(pg_get_functiondef\([^\n]+, v_attend \|\| chr\(10\), ''\)/, "le retour retire la règle et rien d'autre (R404-23)");
  assert.ok(MANQUE.prestataire_partiel);
});

test("un versement rapproché en banque ne s'annule pas à la main : il n'est ni proposé ni envoyé", () => {
  const r = { id: "R1", partenaire_id: "p", statut: "confirme" };
  const n = { net_prevu: 600, net_paye: 600, paye_le: "2026-11-30", paye_lot: "B", paye_versements: [{ date: "2026-11-20", montant: 250, lot: "A" }, { date: "2026-11-30", montant: 350, lot: "B", moyen: "@banque" }], paye_liens: [{ rapprochement: "B", mouvement: "M", montant: 350, date: "2026-11-30", mode: "ajoute" }] };
  const l = ligneAPayer(r, n);
  assert.deepEqual([l.annulable, l.rapproche, l.paye], [250, 350, 600]);
  assert.deepEqual(vuPourAnnuler(l), { reservation_id: "R1", vu: 600, lots: ["A"] }, "seul le versement libre est envoyé à l'annulation");
  const tout = ligneAPayer(r, { ...n, paye_versements: [{ date: "2026-11-30", montant: 600, lot: "B", moyen: "@banque" }], paye_liens: [{ rapprochement: "B", montant: 600, mode: "ajoute" }] });
  assert.deepEqual([tout.annulable, tout.rapproche, vuPourAnnuler(tout).lots], [0, 600, []], "tout est rapproché : rien à annuler ici");
  const ancien = ligneAPayer(r, { net_prevu: 600, net_paye: 600, paye_le: "2026-11-01" });
  assert.deepEqual([ancien.annulable, ancien.rapproche], [600, 0], "ancien net payé sans versement noté : annulable comme avant");
  // Un paiement noté à la main qu'une sortie reliée prouve : tenu lui aussi, reconnu par son montant comme la garde de la base.
  const main = { net_prevu: 600, net_paye: 600, paye_versements: [{ date: "2026-11-20", montant: 250, lot: "A" }, { date: "2026-11-25", montant: 350, lot: "C" }] };
  const relie = ligneAPayer(r, { ...main, paye_liens: [{ rapprochement: "X", montant: 250, mode: "relie" }] });
  assert.deepEqual([relie.annulable, relie.rapproche, vuPourAnnuler(relie).lots], [350, 250, ["C"]], "sortie de 250 reliée : les 250 sont tenus, les 350 s'annulent");
  const decoupe = ligneAPayer(r, { ...main, paye_liens: [{ rapprochement: "X", montant: 200, mode: "relie" }, { rapprochement: "Y", montant: 50, mode: "relie" }] });
  assert.deepEqual([decoupe.annulable, decoupe.rapproche, vuPourAnnuler(decoupe).lots], [0, 600, []], "sorties reliées d'un autre découpage : on ne sait pas lequel elles prouvent, rien ne s'annule ici");
  assert.equal(JSON.stringify(main.paye_versements).includes("rapprochement"), false, "les versements enregistrés ne portent aucune clé de la banque (R404-28)");
  const cumul = ligneAPayer(r, { net_prevu: 600, net_paye: 600, paye_le: "2026-11-01", paye_liens: [{ rapprochement: "X", montant: 600, mode: "relie" }] });
  assert.deepEqual([cumul.annulable, cumul.rapproche], [0, 600], "ancien net payé relié à une sortie : tenu en entier");
  const faits = paiementsFaits([r], () => n);
  assert.deepEqual(faits.map((p) => [p.montant, p.rapproche]), [[350, true], [250, false]]);
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /l\.annulable > 0 && !l\.question && !l\.perime \? h\("button"/);
  assert.match(vue, /if \(id === MOYEN_SORTIE_BANQUE\) return tr\("Banque"\);/);
  assert.match(lire("src/gestion/js/views/du.mjs"), /p\.rapproche \? h\("span", \{ class: "carte-actions" \}, lienBanque\(p\.date\)\)/);
});

// La démonstration rejoue nets_trancher_sorties : `sortis` tient lieu de banque_nets_sortis.
const repondre = (b, sortis, l, meme, id = "RAPPRO") => b.appliquer(ecrituresReponseSortie(reponseSortie(l, meme), { ...outils(b), sortieDe: (n) => sortis.get(n.id) || null, identifiant: () => id }));

test("R404-19 : une sortie en banque non notée se note d'abord, puis le solde se paie, et il ne reste rien", () => {
  const b = jeu();
  b.table.m1 = { id: "net-m1", net_prevu: 600 };
  b.table.b1 = { id: "net-b1", net_prevu: 400 };
  const sortis = sortisParNet([{ net_id: "net-m1", montant: 250, dernier: "2026-11-28" }]);
  const netDe = (r) => netAvecBanque(b.netDe(r), sortis);
  const ligne = (id) => ligneAPayer(b.reservations.find((r) => r.id === id), netDe(b.reservations.find((r) => r.id === id)));
  // Net de 600, 250 sortis en banque, rien de noté : l'écran montre 350 à payer, mais on ne paie pas avant d'avoir noté la sortie.
  let l = ligne("m1");
  assert.deepEqual([l.montre, l.reste, l.aNoter, l.question, payable(l)], [250, 350, 250, false, false]);
  assert.deepEqual(erreurPaiement([l], { montant: 350, date: "2026-11-30" }, AJD), { champ: "montant", code: "sortie" }, "la fenêtre Payer refuse");
  assert.deepEqual(reponseSortie(l, false), { reservation_id: "m1", vu: 0, meme: false }, "la réponse porte le net noté affiché");
  repondre(b, sortis, l, false);
  l = ligne("m1");
  assert.deepEqual([l.paye, l.montre, l.reste, l.aNoter, payable(l)], [250, 250, 350, 0, true], "sortie notée : 250 notés, 350 restent, payable");
  assert.deepEqual(b.table.m1.paye_versements, [{ date: "2026-11-28", montant: 250, moyen: "@banque", note: null, lot: "RAPPRO" }], "à la date de la sortie, sans clé de la banque dans le versement");
  assert.deepEqual(b.table.m1.paye_liens, [{ rapprochement: "RAPPRO", mouvement: null, montant: 250, date: "2026-11-28", mode: "ajoute" }]);
  assert.deepEqual(ecrituresReponseSortie(reponseSortie(l, false), { ...outils(b), sortieDe: (n) => sortis.get(n.id) || null }), [], "réponse rejouée : sans effet");
  b.appliquer(payerEnBase(b, { lignes: [{ reservation_id: "m1" }], lot: "SOLDE", date: "2026-11-30" }));
  l = ligne("m1");
  assert.deepEqual([l.paye, l.montre, l.reste, l.aNoter, l.etat], [600, 600, 0, 0, "paye"], "solde payé : reste zéro, plus rien n'est réclamé (avant : encore 250)");
  assert.deepEqual(b.table.m1.paye_versements.map((v) => [v.montant, v.moyen]), [[250, "@banque"], [350, null]]);
  assert.deepEqual([l.annulable, l.rapproche], [350, 250], "le versement de la banque ne s'annule pas à la main, le solde oui");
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
  assert.match(lire("src/gestion/js/views/du.mjs"), /new Set\(lignes\.filter\(payable\)\.map/);
  assert.match(lire("src/gestion/js/store-supabase.mjs"), /rpc\("nets_trancher_sorties", \{ p_reservation: reservation_id, p_vu: vu, p_meme: !!meme, p_rapprochement: rapprochement \}\)/);
});

test("quatrième relecture (R404-21, R404-22) : un paiement noté à la main et une sortie en banque, l'écran demande, il n'additionne jamais", () => {
  const cas = (net, sorti) => {
    const b = jeu();
    b.table.m1 = { id: "net-m1", ...net };
    const sortis = sortisParNet(sorti ? [{ net_id: "net-m1", montant: sorti, dernier: "2026-11-28" }] : []);
    const ligne = () => ligneAPayer(b.reservations.find((r) => r.id === "m1"), netAvecBanque(b.netDe(b.reservations.find((r) => r.id === "m1")), sortis));
    return { b, sortis, ligne };
  };
  // 400 notés, 420 sortis : « le même argent ». Règle de l'orchestration du 03.12.2026 (R462-01) : ce que la banque a sorti pour ce net
  // est ce qui a été payé. La sortie est reliée, les 20 qui manquent au noté s'écrivent, 580 restent à payer (avant : 600, soit 1 020).
  let x = cas({ net_prevu: 1000, net_paye: 400, paye_le: "2026-11-27", paye_lot: "A", paye_versements: [{ date: "2026-11-27", montant: 400, lot: "A" }] }, 420);
  let l = x.ligne();
  assert.deepEqual([l.montre, l.reste, l.sortiBanque, l.ouiNote, l.nonNote, l.question, payable(l)], [420, 580, 420, 20, 420, true, false], "sans réponse l'écran compte le plus grand des deux (420, pas 820) et ne laisse rien payer");
  repondre(x.b, x.sortis, l, true);
  l = x.ligne();
  assert.deepEqual([l.paye, l.reste, l.sortiBanque, l.question, payable(l), l.annulable, l.rapproche], [420, 580, 0, false, true, 0, 420], "« le même argent » : 420 payés, la sortie reliée tient les versements, le solde de 580 se paie");
  assert.deepEqual(x.b.table.m1.paye_versements, [{ date: "2026-11-27", montant: 400, lot: "A" }, { date: "2026-11-28", montant: 20, moyen: "@banque", note: null, lot: "RAPPRO" }], "le versement noté à la main n'est pas touché, la différence s'écrit en versement « banque »");
  assert.deepEqual(x.b.table.m1.paye_liens.map((k) => [k.montant, k.mode]), [[420, "relie"]]);
  // Sortie plus petite que le noté : reliée, rien ne s'ajoute.
  x = cas({ net_prevu: 1000, net_paye: 600, paye_le: "2026-11-27", paye_lot: "A", paye_versements: [{ date: "2026-11-27", montant: 600, lot: "A" }] }, 250);
  repondre(x.b, x.sortis, x.ligne(), true);
  assert.deepEqual([x.b.table.m1.net_paye, x.b.table.m1.paye_versements.length, x.b.table.m1.paye_liens.map((k) => k.mode).join()], [600, 1, "relie"]);
  l = x.ligne();
  assert.deepEqual([l.reste, l.question, payable(l)], [400, false, true], "la réponse est enregistrée : la question ne revient pas, le solde se paie");
  // Service soldé dont le paiement est simplement vu en banque : rien à demander, comme en base (nets_sorties_libres).
  x = cas({ net_prevu: 600, net_paye: 600, paye_le: "2026-11-27", paye_lot: "A", paye_versements: [{ date: "2026-11-27", montant: 600, lot: "A" }] }, 600);
  l = x.ligne();
  assert.deepEqual([l.question, l.sortiBanque, l.reste, l.etat], [false, 0, 0, "paye"]);
  // 250 notés en espèces, 350 sortis en banque : autre paiement. La sortie s'ajoute en entier (350, pas la différence de 100).
  x = cas({ net_prevu: 600, net_paye: 250, paye_le: "2026-11-10", paye_lot: "A", paye_versements: [{ date: "2026-11-10", montant: 250, lot: "A", moyen: "especes" }] }, 350);
  l = x.ligne();
  assert.deepEqual([l.nonNote, l.ouiNote, l.question, l.depasse], [350, 100, true, false]);
  repondre(x.b, x.sortis, l, false);
  l = x.ligne();
  assert.deepEqual([l.paye, l.reste, l.aNoter, l.etat], [600, 0, 0, "paye"], "« autre paiement » : 250 + 350, soldé");
  assert.deepEqual([x.b.table.m1.paye_le, x.b.table.m1.paye_moyen], ["2026-11-28", "@banque"], "payé le jour du versement le plus récent");
  // Sortie plus ancienne que le paiement noté : la date affichée reste celle du plus récent (R404-24).
  x = cas({ net_prevu: 1000, net_paye: 700, paye_le: "2026-11-29", paye_moyen: "virement", paye_lot: "A", paye_versements: [{ date: "2026-11-29", montant: 700, lot: "A", moyen: "virement" }] }, 300);
  repondre(x.b, x.sortis, x.ligne(), false);
  assert.deepEqual([x.b.table.m1.net_paye, x.b.table.m1.paye_le, x.b.table.m1.paye_moyen], [1000, "2026-11-29", "virement"]);
  // La sortie ajoutée dépasserait le net prévu : seul « oui » est offert (ce qui manque, plafonné au net prévu), « en plus » est refusé comme en base.
  x = cas({ net_prevu: 600, net_paye: 100, paye_le: "2026-11-27" }, 900);
  l = x.ligne();
  assert.deepEqual([l.nonNote, l.ouiNote, l.question, l.reste], [0, 500, true, 0]);
  assert.throws(() => repondre(x.b, x.sortis, l, false), new RegExp(REFUS_BASE.trop));
  // Écran périmé, net prévu absent, « même paiement » sans rien de noté : refusés comme en base.
  assert.throws(() => repondre(x.b, x.sortis, { ...l, paye: 0 }, true), new RegExp(REFUS_BASE.change));
  x = cas({ net_prevu: null }, 300);
  l = x.ligne();
  assert.deepEqual([l.aNoter, l.sortiBanque, l.question, payable(l)], [0, 300, false, false], "sans net prévu : la sortie se montre, rien ne se note ni ne se paie avant le net prévu (R404-25)");
  assert.throws(() => repondre(x.b, x.sortis, l, false), new RegExp(REFUS_BASE.sans_net));
  assert.throws(() => repondre(x.b, x.sortis, l, true), new RegExp(REFUS_BASE.sans_main));
  // Les refus de la base sont reconnus et traduits.
  assert.equal(refusBase("ERREUR: Une sortie en banque attend sur ce service : dites d'abord si elle est déjà notée"), REFUS_BASE.attend);
  // L'écran : deux boutons quand la question se pose, un seul sinon, aucun geste d'ajout quand le net prévu serait dépassé.
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /tr\("Oui, c'est le même argent"\)/);
  assert.match(vue, /return l\.depasse \? null : h\("button"/);
  const sql = lire("docs/gestion/migration-255-nets-suivi-banque.sql");
  assert.match(sql, /if nets_libre\(n\) > 0 or n\.net_prevu is null or coalesce\(n\.net_paye, 0\) \+ p_montant > n\.net_prevu/, "la base n'ajoute rien tant qu'un versement à la main n'est pas prouvé");
  assert.match(sql, /order by \(t\.x ->> .date.\)::date desc nulls last, t\.o desc limit 1/, "payé le jour du versement le plus récent (R404-24)");
  assert.match(sql, /jouer d''abord les migrations de la Banque, jusqu''à la 217/);
  assert.match(sql, /jouer d''abord la migration 236/);
  assert.doesNotMatch(sql, /create or replace function fiduciaire_cible/, "fiduciaire_cible n'est plus réécrite depuis la 36 (R404-23)");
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
  // Avec la migration 255 la réponse s'enregistre en base (nets_trancher_sorties) : « oui » relie la sortie et note ce qui manque,
  // « non » la note en entier. Les deux boutons sont toujours là, de même poids, avec leur montant (R462-05, R462-07, R462-08).
  assert.match(vue, /const reponses = reponsesSortie\(l\);\s+if \(reponses\) \{/);
  assert.match(vue, /h\("button", \{ class: "secondaire petit"/, "R462-07 : deux boutons de même poids");
  assert.match(vue, /tr\("Oui, noter les \{montant\} qui manquent"/);
  assert.match(vue, /tr\("Non, noter \{montant\} en plus"/);
  assert.match(vue, /\(\) => repondreSortieBanque\(l, true, \{ apres \}\)\)/);
  assert.match(vue, /\? repondreSortieBanque\(l, false, \{ apres \}\)/);
  assert.doesNotMatch(vue, /sortieDejaNotee: true/);
  assert.match(vue, /c'est plus que le net prévu de \{prevu\}\. Corrigez d'abord le net prévu du service\."/);
  assert.match(vue, /if \(id === MOYEN_SORTIE_BANQUE\) return tr\("Banque"\);/);
  assert.match(vue, /map\(\(l\) => \(sortieDejaNotee \? dejaNote\(l\) : l\)\)\.filter\(payable\)/);
  assert.match(lire("src/gestion/js/views/du.mjs"), /ecrit && \(l\.aNoter > 0 \|\| l\.question\)/);
  assert.match(lire("src/gestion/js/operations-calc.mjs"), /const sb = sortieBanque\(n\);/);
  // R462-04 : noter une sortie se rejoue après un interblocage, avec la même clé, et relit après une réponse perdue.
  assert.match(vue, /const lus = await trancherSortiesNets\(reponseSortie\(l, meme\)\);/);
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
  // Les refus viennent de la 236 et de la 255 (qui redéfinit nets_payer avec le refus « une sortie attend » et ajoute la réponse).
  const sql = lire("docs/gestion/migration-236-paiements-partenaires.sql") + lire("docs/gestion/migration-255-nets-suivi-banque.sql");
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

test("Fiduciaire : aucune facture tant qu'une sortie en banque attend sa réponse, et le motif a son bouton", () => {
  const chezNous = { statut: "confirme", paye_sur_place: false, montant_vente: 2000, remise: 0 };
  const client = { regle: true, date: "2026-11-18" };
  // Net soldé à la main, une sortie validée attend : avant, « prêt » avec 600 de marge alors que « autre paiement » peut encore changer le net payé.
  const solde = { net_prevu: 1400, net_paye: 1400, paye_le: "2026-11-20" };
  assert.deepEqual([cibleAgence(chezNous, solde, client).pret, cibleAgence(chezNous, solde, client).cible], [true, 600]);
  const attend = cibleAgence(chezNous, { ...solde, sortie_attend: true }, client);
  assert.deepEqual([attend.pret, attend.cible, attend.manque], [false, 0, ["sortie_banque_attend"]]);
  // Rien de noté et une sortie en attente (net prévu inconnu) : les deux motifs se disent. Payé en partie aussi.
  assert.deepEqual(cibleAgence(chezNous, { net_prevu: null, net_paye: null, sortie_attend: true }, client).manque, ["prestataire_non_paye", "sortie_banque_attend"]);
  assert.deepEqual(cibleAgence(chezNous, { net_prevu: 1400, net_paye: 700, paye_le: "2026-11-20", sortie_attend: true }, client).manque, ["prestataire_partiel", "sortie_banque_attend"]);
  // Payé sur place (commission) et service annulé : la règle ne s'applique pas, comme en base.
  assert.deepEqual(cibleAgence({ ...chezNous, paye_sur_place: true }, { commission_recue: 100, commission_recue_le: "2026-11-20", sortie_attend: true }, client).manque, []);
  // Le texte, sa traduction pour le relevé, et son action : un motif sans action est un défaut.
  assert.ok(MANQUE.sortie_banque_attend && MOTIFS_AVEC_ACTION.includes("sortie_banque_attend"));
  assert.match(lire("src/gestion/js/releves-textes.mjs"), /sortie_banque_attend: "/);
  const ctx = { dossierId: "D1", nets: true, ecrit: true, reste: 420, aNoter: 420, banque: true, sortiBanque: 420, sortiLe: "2026-11-28" };
  const une = (c, manque = ["sortie_banque_attend"]) => actionsManque({ reservation_id: "R1", manque, date_service: "2026-11-20" }, c).map((a) => [a.type, a.href || "", a.libelle]);
  assert.deepEqual(une(ctx), [["payer", "", "Répondre pour la sortie en banque"], ["lien", "#/banque?mois=2026-11", "Voir la sortie dans la Banque"]], "avec les droits : les boutons de réponse, et la Banque au mois de la sortie");
  assert.deepEqual(une({ ...ctx, nets: false, banque: false }), [["lien", "#/dossier/D1?apayer=1", "Voir la sortie en attente dans le dossier"]], "sans le droit sur les nets : le dossier, à la section « À payer aux partenaires »");
  assert.deepEqual(une({ ...ctx, aNoter: 0, question: true, banque: false }).map((x) => x[0]), ["payer"], "question ouverte : les deux réponses ici, sans lien en double vers le dossier");
  assert.match(lire("src/gestion/js/views/fiduciaire-actions.mjs"), /fid-question[^\n]*texteSortieEnAttente\(ligne\)/, "et la question s'écrit au-dessus des réponses");
  assert.deepEqual(une({ ...ctx, aNoter: 0, banque: false }), [["lien", "#/dossier/D1?apayer=1", "Voir la sortie en attente dans le dossier"]], "net prévu inconnu : rien à répondre ici, le dossier");
  assert.deepEqual(une({ ...ctx, dossierId: null, nets: false, banque: false }), [], "service non chargé : pas de lien inventé");
  assert.equal(une(ctx, ["prestataire_non_paye", "sortie_banque_attend"]).filter((a) => a[0] === "payer").length, 1, "avec « pas encore payé » : un seul geste de paiement");
  assert.match(lire("src/gestion/js/views/fiduciaire-actions.mjs"), /aNoter: ligne \? ligne\.aNoter : 0/);
  // Les boutons se redessinent sur place quand les sorties arrivent : `apres` (qui ferme « Revoir le calcul ») ne sert qu'après un geste.
  assert.match(lire("src/gestion/js/views/fiduciaire-actions.mjs"), /if \(nets\) chargerSortisBanque\(remplir\);/);
  assert.doesNotMatch(lire("src/gestion/js/views/fiduciaire-actions.mjs"), /chargerSortisBanque\(apres\)/);
  assert.match(lire("src/gestion/js/views/paiement-partenaire.mjs"), /lecture\.promesse\.then\(\(change\) => \{ if \(change\) apres\(\); \}\);/, "un seul appel en cours, tous les demandeurs prévenus");
  // Relevés : la ligne est calculée par l'écran sur le contenu du relevé, sans les sorties de banque. Le motif s'ajoute à l'affichage.
  const ligne = { reservation_id: "R1", signal: "sans_facture", manque: [] };
  assert.deepEqual(avecMotifSortie(ligne, true).manque, ["sortie_banque_attend"], "ligne prête, une sortie attend : plus de « Créer la facture »");
  assert.deepEqual(actionsManque({ ...avecMotifSortie(ligne, true), date_service: "2026-11-20" }, ctx).map((x) => x.code), ["sortie_banque_attend", "sortie_banque_attend"]);
  assert.equal(avecMotifSortie(ligne, false), ligne);
  assert.deepEqual(avecMotifSortie({ ...ligne, manque: ["prestataire_partiel"] }, true).manque, ["prestataire_partiel", "sortie_banque_attend"]);
  assert.equal(avecMotifSortie(avecMotifSortie(ligne, true), true).manque.length, 1, "jamais deux fois");
  for (const autre of [{ signal: null }, { signal: "ecart" }, { annule: true }, { sur_place: true }]) assert.deepEqual(avecMotifSortie({ ...ligne, ...autre }, true).manque, [], JSON.stringify(autre));
  assert.equal(ligne.manque.length, 0, "la ligne du relevé n'est pas modifiée : son contenu envoyé ne change pas (R404-28)");
  assert.match(lire("src/gestion/js/views/releves.mjs"), /const l = avecSortieEnAttente\(brute\);/);
  // Les liens vers la fiche du dossier passent par un paramètre que la route accepte : « #/dossier/<id>#services » ne menait à aucun écran.
  const route = /^#\/dossier\/([\w-]+)(?:\?.*)?$/;
  assert.match(lire("src/gestion/js/app.mjs"), /\[\/\^#\\\/dossier\\\/\(\[\\w-\]\+\)\(\?:\\\?\.\*\)\?\$\/, "dossiers"/, "la route du dossier est toujours celle-ci");
  for (const lien of ["#/dossier/D1?services=1", "#/dossier/D1?apayer=1", "#/dossier/D1?paiement=1"]) assert.match(lien, route);
  assert.doesNotMatch("#/dossier/D1#services", route);
  for (const f of ["fiduciaire-actions-calc.mjs", "views/fiduciaire-actions.mjs"]) assert.doesNotMatch(lire(`src/gestion/js/${f}`), /#services/, f);
  assert.match(lire("src/gestion/js/views/dossier.mjs"), /\[\?&\]services=1\(&\|\$\)\/\.test\(location\.hash\) \? services : \/\[\?&\]apayer=1/);
  // La base : la règle est dans fiduciaire_cible, par une fonction interne fermée aux connectés.
  const sql = lire("docs/gestion/migration-255-nets-suivi-banque.sql");
  assert.match(sql, /if nets_sortie_attend\(n\.id\) then manque := array_append\(manque, 'sortie_banque_attend'\); end if;/);
  assert.match(sql, /revoke all on function nets_sortie_attend\(uuid\) from public, anon, authenticated;/);
});

test("deux onglets : une réponse restée sans effet n'est pas annoncée comme notée", () => {
  const r = { id: "R1", partenaire_id: "p", statut: "confirme" };
  const net = { id: "n", net_prevu: 1000, net_paye: 400, paye_le: "2026-11-27", paye_lot: "A", paye_versements: [{ date: "2026-11-27", montant: 400, lot: "A" }], sorti_banque: 420, sorti_banque_le: "2026-11-28" };
  const l = ligneAPayer(r, net);
  assert.deepEqual([l.sortiBanque, l.question, l.relies], [420, true, 0]);
  const lien = (mode) => ({ rapprochement: "X", mouvement: "M", montant: 420, date: "2026-11-28", mode });
  // La réponse a écrit : « autre paiement » monte le net payé, « même paiement » relie une sortie de plus.
  assert.equal(reponseSortieFaite(l, { ...net, net_paye: 820, paye_liens: [lien("ajoute")] }, false), true);
  assert.equal(reponseSortieFaite(l, { ...net, paye_liens: [lien("relie")] }, true), true);
  // L'autre onglet a déjà répondu « même paiement », celui-ci répond « autre paiement » : la base ne fait rien (plus rien n'attend), le net
  // payé rendu est le même. Avant : « Sortie en banque notée » quand même.
  assert.equal(reponseSortieFaite(l, { ...net, paye_liens: [lien("relie")] }, false), false);
  // La sortie a été rouverte dans Banque entre-temps : la ligne rendue n'a aucun lien de plus.
  assert.equal(reponseSortieFaite(l, { ...net }, true), false);
  assert.equal(reponseSortieFaite(l, { ...net }, false), false);
  // Un net qui avait déjà une sortie reliée : seule une sortie reliée DE PLUS compte.
  const deja = ligneAPayer(r, { ...net, paye_liens: [{ rapprochement: "W", montant: 100, mode: "relie" }], sorti_banque: 520 });
  assert.equal(deja.relies, 1);
  assert.equal(reponseSortieFaite(deja, { ...net, paye_liens: [{ rapprochement: "W", montant: 100, mode: "relie" }] }, true), false);
  assert.equal(reponseSortieFaite(deja, { ...net, paye_liens: [{ rapprochement: "W", montant: 100, mode: "relie" }, lien("relie")] }, true), true);
  assert.equal(reponseSortieFaite(l, undefined, true), false, "aucune ligne rendue : rien n'est annoncé");
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /const fait = reponseSortieFaite\(l, lus\.find\(\(x\) => x\.reservation_id === l\.reservation\.id\), meme\);/);
  assert.match(vue, /else toast\(tr\("Rien n'a été noté : /);
  // Interblocage avec la Banque (rouvrir ou valider au même moment) : rien n'est écrit, le geste se rejoue.
  assert.match(vue, /if \(conflitPassager\(err\)\) return toast\(tr\("Un autre enregistrement touchait ce service au même moment\. Rien n'a été noté\."\), true, \{ action: tr\("Réessayer"\), faire \}\);/);
  assert.match(lire("src/gestion/js/etat.mjs"), /const lus = await etat\.store\.netsTrancherSorties\(reponse\);\s+poserNets\(lus\);\s+return lus \|\| \[\];/);
});

test("lot B de la PR 404 : la 236 ne porte rien du suivi de la Banque, la 255 le porte et se garde", () => {
  const m236 = lire("docs/gestion/migration-236-paiements-partenaires.sql");
  const r236 = lire("docs/gestion/retour-236-paiements-partenaires.sql");
  for (const mot of ["paye_liens", "nets_trancher_sorties", "nets_sorties_a_trancher", "nets_suivre_rapprochement", "nets_recalculer", "prestataire_partiel", "fiduciaire_cible"]) {
    assert.equal(m236.includes(mot), false, `la migration 236 ne contient pas « ${mot} »`);
    assert.equal(r236.includes(mot), false, `son retour non plus (« ${mot} »)`);
  }
  const m255 = lire("docs/gestion/migration-255-nets-suivi-banque.sql");
  const r255 = lire("docs/gestion/retour-255-nets-suivi-banque.sql");
  // nets_payer de la 236 est redéfinie en entier dans la 255, et remise mot pour mot par son retour. La garde de la 236 n'est pas touchée.
  const corps = (sql, nom) => { const i = sql.indexOf(`create or replace function ${nom}(`); return sql.slice(i, sql.indexOf("\n$$", i)); };
  assert.ok(corps(r255, "nets_payer") === corps(m236, "nets_payer") && corps(m236, "nets_payer").length > 500, "retour-255 remet nets_payer de la 236, mot pour mot");
  assert.notEqual(corps(m255, "nets_payer"), corps(m236, "nets_payer"));
  for (const x of [m255, r255]) assert.doesNotMatch(x, /create or replace function nets_garde_rapprochement/);
  // Elle n'est levée que pour la reprise, dans la même transaction.
  assert.ok(m255.indexOf("disable trigger garde_rapprochement") > 0 && m255.indexOf("enable trigger garde_rapprochement") > m255.indexOf("disable trigger garde_rapprochement") && m255.lastIndexOf("commit;") > m255.indexOf("enable trigger garde_rapprochement"));
  const sansLignes = (t, lignes) => t.split("\n").filter((x) => !lignes.some((re) => re.test(x))).join("\n");
  assert.equal(sansLignes(corps(m255, "nets_payer"), [/Une sortie validée dans Banque attend sur ce service/, /if exists \(select 1 from nets_sorties_a_trancher/, /Une sortie en banque attend sur ce service/, /^    end if;$/, /code des versements que la Banque écrit/, /Moyen de paiement inconnu/]), sansLignes(corps(m236, "nets_payer"), [/^    end if;$/, /Moyen de paiement inconnu/]), "nets_payer de la 255 est celle de la 236, le refus en plus");
  // paye_liens ne s'écrit que par les fonctions de la 255 : chaque écriture ouvre puis referme le passage.
  assert.match(m255, /create trigger garde_liens before insert or update of paye_liens on reservations_nets/);
  assert.equal((m255.match(/set_config\('gestion\.nets_liens', '1', true\)/g) || []).length, 3, "noter, retirer et trancher ouvrent le passage");
  assert.equal((m255.match(/set_config\('gestion\.nets_liens', '', true\)/g) || []).length, 3, "et le referment");
  assert.match(r255, /drop trigger if exists garde_liens on reservations_nets;/);
  // fiduciaire_cible : jamais réécrite, insérée en place ; le retour ne fait que l'inverse.
  assert.doesNotMatch(m255, /create (or replace )?function fiduciaire_cible/, "fiduciaire_cible n'est pas réécrite depuis la 36 (R404-23)");
  assert.match(m255, /execute replace\(v_def, v_pret, v_attend \|\| chr\(10\) \|\| v_pret\);/);
  // Contrôle demandé par l'orchestration : une migration qui définit fiduciaire_cible en entier. Avant la 255 (la 222 de la PR 446), elle
  // doit garder les lignes où la 255 s'insère, sinon la 255 s'arrête ; après la 255, elle doit porter les deux règles.
  for (const f of fs.readdirSync("docs/gestion").filter((x) => /^migration-\d+-.*\.sql$/.test(x))) {
    const num = parseInt(f.split("-")[1], 10);
    const sql = lire(`docs/gestion/${f}`);
    if (num <= 36 || !/create (or replace )?function fiduciaire_cible\(/.test(sql)) continue;
    // La 255 exige « payé en partie » (la 222) et ajoute « une sortie attend » avant l'unique test de `manque`.
    if (num < 255) assert.ok(sql.includes("'prestataire_partiel'") && sql.split("    if cardinality(manque) = 0 then").length === 2, `${f} réécrit fiduciaire_cible : la 255 n'y trouverait plus sa place`);
    else assert.ok(sql.includes("'prestataire_partiel'") && sql.includes("'sortie_banque_attend'"), `${f} réécrit fiduciaire_cible après la 255 : elle doit reprendre « prestataire_partiel » et « sortie_banque_attend »`);
  }
  // Le contrôle de la base (toutes migrations jouées) le vérifie aussi sur la fonction réellement en place.
  assert.match(lire("docs/gestion/verif-nets-suivi-banque-255.mjs"), /base d'aujourd'hui : fiduciaire_cible porte « payé en partie » et « sortie en attente »/);
});

test("R462-09 : la question se pose sortie par sortie quand la base les donne une à une, chaque sortie a sa bonne réponse", () => {
  // 250 en espèces et 350 par virement notés, net de 1 200. La banque montre ces 350 puis 400 nouveaux. Avec le seul total (750), « oui »
  // menait à 750 payés et « non » était refusé (1 350 pour 1 200) : aucune réponse ne donnait les 1 000 réellement sortis.
  const r = { id: "R1", partenaire_id: "p", statut: "confirme" };
  const net = { id: "n", net_prevu: 1200, net_paye: 600, paye_le: "2026-11-12", paye_lot: "B", paye_versements: [{ date: "2026-11-10", montant: 250, lot: "A", moyen: "especes" }, { date: "2026-11-12", montant: 350, lot: "B", moyen: "virement" }] };
  const attentes = attentesParNet([{ net_id: "n", rapprochement: "X1", montant: 350, date_sortie: "2026-11-12" }, { net_id: "n", rapprochement: "X2", montant: 400, date_sortie: "2026-11-20" }]);
  const sortis = sortisParNet([{ net_id: "n", montant: 750, dernier: "2026-11-20" }]);
  let l = ligneAPayer(r, netAvecBanque(net, sortis, attentes));
  assert.deepEqual([l.question, l.sortieQuestion, l.sortieQuestionLe, l.sortieRapprochement, l.sortiesApres, l.sortiBanque], [true, 350, "2026-11-12", "X1", 1, 750], "la première sortie seule est en question, la seconde attend son tour");
  assert.deepEqual(reponsesSortie(l), { oui: { geste: "payer", montant: l.reste }, non: { geste: "noter", montant: 350 } }, "pour les 350 : « oui » n'ajoute rien, « non » les ajouterait");
  assert.deepEqual(reponseSortie(l, true), { reservation_id: "R1", vu: 600, meme: true, rapprochement: "X1" }, "la réponse désigne la sortie");
  // « Oui » pour les 350 : reliée. La base ne rend plus que la seconde.
  const apres = { ...net, paye_liens: [{ rapprochement: "X1", mouvement: "M1", montant: 350, date: "2026-11-12", mode: "relie", sur: ["B", "A"] }] };
  l = ligneAPayer(r, netAvecBanque(apres, sortis, attentesParNet([{ net_id: "n", rapprochement: "X2", montant: 400, date_sortie: "2026-11-20" }])));
  assert.deepEqual([l.question, l.sortieQuestion, l.sortieRapprochement, l.sortiesApres, l.noteMain], [true, 400, "X2", 0, 250], "il reste 250 notés que rien ne prouve, face à 400");
  assert.deepEqual(reponsesSortie(l).non, { geste: "noter", montant: 400 }, "« non, en plus » est offert pour les 400 : 600 + 400 = 1 000, sous le net prévu (avant : refusé)");
  // Sans la liste (base sans la 255, démonstration) : comme avant, sur le total.
  l = ligneAPayer(r, netAvecBanque(net, sortis));
  assert.deepEqual([l.sortieQuestion, l.sortieRapprochement, reponseSortie(l, false).rapprochement], [750, null, undefined]);
  // La liste de la base fait foi : vide, rien n'attend, même si le total sorti dépasse le noté (service soldé, règle appliquée en base).
  l = ligneAPayer(r, netAvecBanque({ ...net, net_prevu: 600 }, sortis, new Map()));
  assert.deepEqual([l.question, l.sortiBanque, l.reste], [false, 0, 0]);
  const sql = lire("docs/gestion/migration-255-nets-suivi-banque.sql");
  assert.match(sql, /create or replace function nets_sorties_en_attente\(p_entite uuid\)/);
  assert.match(sql, /where p_rapprochement is null or t\.rapprochement = p_rapprochement loop/);
  assert.match(lire("src/gestion/js/views/paiement-partenaire.mjs"), /sortis\.entite === etat\.entiteId \? sortis\.attentes : null\)/);
});

test("relecture indépendante du lot B : la différence d'un « oui » compte une fois, un service soldé vu en banque ne s'annule pas à la main", () => {
  const r = { id: "R1", partenaire_id: "p", statut: "confirme" };
  // 400 notés, 420 sortis, « oui » : lien « relie » de 420 sur les 400, et 20 écrits par la banque. Puis 300 payés à la main, vus en
  // banque : il reste 300 à prouver, pas 280 (avant : les 20 étaient retirés deux fois, « oui » notait 20 de trop).
  const net = { id: "n", net_prevu: 1000, net_paye: 720, paye_le: "2026-11-25", paye_lot: "C", paye_versements: [{ date: "2026-11-10", montant: 400, lot: "A" }, { date: "2026-11-11", montant: 20, moyen: "@banque", note: null, lot: "X1" }, { date: "2026-11-25", montant: 300, lot: "C" }], paye_liens: [{ rapprochement: "X1", mouvement: "M1", montant: 420, date: "2026-11-11", mode: "relie", sur: ["A"] }] };
  let l = ligneAPayer(r, netAvecBanque(net, sortisParNet([{ net_id: "n", montant: 720, dernier: "2026-11-25" }]), attentesParNet([{ net_id: "n", rapprochement: "X2", montant: 300, date_sortie: "2026-11-25" }])));
  assert.deepEqual([l.question, l.noteMain, l.sortieQuestion, l.ouiNote, reponsesSortie(l).oui.geste], [true, 300, 300, 0, "payer"], "300 à prouver face à 300 sortis : « oui » n'ajoute rien");
  // La démonstration écrit la réponse comme la base : ce que la sortie peut prouver, jamais un montant dérivé.
  const b = jeu();
  b.table.m1 = { id: "net-m1", net_prevu: 1000, net_paye: 400, paye_le: "2026-11-10", paye_lot: "A", paye_versements: [{ date: "2026-11-10", montant: 400, lot: "A" }] };
  const sortis = sortisParNet([{ net_id: "net-m1", montant: 420, dernier: "2026-11-11" }]);
  repondre(b, sortis, ligneAPayer(b.reservations.find((x) => x.id === "m1"), netAvecBanque(b.netDe(b.reservations.find((x) => x.id === "m1")), sortis)), true);
  assert.deepEqual(b.table.m1.paye_liens.map((k) => [k.montant, k.mode, k.sur]), [[420, "relie", ["A"]]]);
  // Service soldé, paiement simplement vu en banque : aucun lien, mais la garde de la base tient le versement. « Annuler » n'est plus proposé.
  l = ligneAPayer(r, netAvecBanque({ id: "n", net_prevu: 600, net_paye: 600, paye_le: "2026-11-20", paye_lot: "A", paye_versements: [{ date: "2026-11-20", montant: 600, lot: "A" }] }, sortisParNet([{ net_id: "n", montant: 600, dernier: "2026-11-21" }]), new Map()));
  assert.deepEqual([l.question, l.annulable, l.rapproche], [false, 0, 600]);
  // Sans net prévu et rien de noté : la sortie se montre et l'écran dit de saisir le net prévu.
  l = ligneAPayer(r, netAvecBanque({ id: "n", net_prevu: null }, sortisParNet([{ net_id: "n", montant: 300, dernier: "2026-11-21" }])));
  assert.equal(l.sansPrevuSortie, true);
  const sql = lire("docs/gestion/migration-255-nets-suivi-banque.sql");
});

test("R465-02 : juste après une validation dans Banque, une ligne de nets d'avant ne propose jamais « Payer »", () => {
  const r = { id: "R1", partenaire_id: "p", statut: "confirme" };
  const sortis = sortisParNet([{ net_id: "n", montant: 3200, dernier: "2026-12-02" }]);
  // La Banque a noté 3 200 en base. L'écran a la liste des sorties en attente, vide et à jour, mais le net d'avant (avant : « Reste 3 200 », « Payer »).
  const vieux = { id: "n", net_prevu: 3200, net_paye: null };
  let l = ligneAPayer(r, netAvecBanque(vieux, sortis, new Map()));
  assert.deepEqual([l.perime, l.relire, l.reste, payable(l), l.question, l.aNoter], [true, true, 0, false, false, 0]);
  // Service payé en deux fois : la première sortie est connue, la seconde vient d'être notée.
  l = ligneAPayer(r, netAvecBanque({ ...vieux, net_prevu: 5000, net_paye: 1000, paye_versements: [{ date: "2026-11-30", montant: 1000, moyen: "@banque", lot: "X" }], paye_liens: [{ rapprochement: "X", montant: 1000, date: "2026-11-30", mode: "ajoute" }] }, sortis, new Map()));
  assert.deepEqual([l.perime, payable(l)], [true, false]);
  // Une fois relue : plus rien à relire, soldé.
  const neuf = { id: "n", net_prevu: 3200, net_paye: 3200, paye_le: "2026-12-02", paye_versements: [{ date: "2026-12-02", montant: 3200, moyen: "@banque", lot: "X" }], paye_liens: [{ rapprochement: "X", montant: 3200, date: "2026-12-02", mode: "ajoute" }] };
  l = ligneAPayer(r, netAvecBanque(neuf, sortis, new Map()));
  assert.deepEqual([l.perime, l.relire, l.reste, l.etat], [false, false, 0, "paye"]);
  // Dans l'autre sens, la sortie vient d'être rouverte : la ligne est à relire, sans proposer de repayer.
  l = ligneAPayer(r, netAvecBanque(neuf, new Map(), new Map()));
  assert.deepEqual([l.perime, l.relire, payable(l)], [false, true, false]);
  // Un service soldé à la main et vu en banque n'est pas périmé, une sortie en attente non plus.
  l = ligneAPayer(r, netAvecBanque({ id: "n", net_prevu: 3200, net_paye: 3200, paye_le: "2026-12-01", paye_versements: [{ date: "2026-12-01", montant: 3200, lot: "A" }] }, sortis, new Map()));
  assert.deepEqual([l.perime, l.relire, l.question], [false, false, false]);
  l = ligneAPayer(r, netAvecBanque({ id: "n", net_prevu: 5000, net_paye: 400, paye_versements: [{ date: "2026-12-01", montant: 400, lot: "A" }] }, sortis, attentesParNet([{ net_id: "n", rapprochement: "X", montant: 3200, date_sortie: "2026-12-02" }])));
  assert.deepEqual([l.perime, l.relire, l.question], [false, false, true]);
  // L'écran relit ces nets avant d'afficher, après chaque geste dans Banque, et le service avant d'ouvrir la fenêtre « Payer ».
  const vue = lire("src/gestion/js/views/paiement-partenaire.mjs");
  assert.match(vue, /return relirePerimes\(\)\.then\(\(\) => true\);/);
  assert.match(vue, /if \(l\.perime\) return null;/);
  for (const f of ["views/paiement-partenaire.mjs", "views/du.mjs"]) assert.doesNotMatch(lire(`src/gestion/js/${f}`), /onclick: \(\) => (\{[^}]*)?ouvrirPaiementPartenaire\(/, f);
  assert.match(lire("src/gestion/js/views/banque.mjs"), /if \(changes\.size\) await relireNets\(/);
});

test("R465-C02 : un service soldé en montants à centimes n'est jamais dit périmé", () => {
  // 250 et 33,33 écrits par la Banque, 300 notés à la main et vus en banque : soldé à 583,33, la base n'attend rien.
  const n = {
    id: "N", net_prevu: 583.33, net_paye: 583.33, paye_le: "2026-11-20",
    paye_versements: [{ date: "2026-11-01", montant: 300, moyen: "especes", lot: "M" }, { date: "2026-11-10", montant: 250, moyen: "@banque", lot: "A" }, { date: "2026-11-20", montant: 33.33, moyen: "@banque", lot: "B" }],
    paye_liens: [{ rapprochement: "A", montant: 250, date: "2026-11-10", mode: "ajoute" }, { rapprochement: "B", montant: 33.33, date: "2026-11-20", mode: "ajoute" }],
    sorti_banque: 583.33, sorties_attente: [],
  };
  const l = ligneAPayer({ id: "R", partenaire_id: "P", statut: "confirme" }, n);
  assert.deepEqual([l.perime, l.relire, l.question, l.reste, l.etat], [false, false, false, 0, "paye"]);
  // Toutes les coupes à centimes de cette forme.
  for (let c = 1; c < 4000; c += 7) {
    const total = c2r(c / 100 + 550);
    const x = { ...n, net_prevu: total, net_paye: total, sorti_banque: total, paye_versements: [n.paye_versements[0], n.paye_versements[1], { ...n.paye_versements[2], montant: c / 100 }], paye_liens: [n.paye_liens[0], { ...n.paye_liens[1], montant: c / 100 }] };
    assert.equal(ligneAPayer({ id: "R", partenaire_id: "P", statut: "confirme" }, x).perime, false, `${total}`);
  }
});
const c2r = (x) => Math.round(x * 100) / 100;

test("R465-C07 : « Payer » ouvre sa fenêtre seulement après avoir relu le service et les sorties, jamais sur une lecture ratée", () => {
  const src = lire("src/gestion/js/views/paiement-partenaire.mjs");
  const corps = src.slice(src.indexOf("async function relirePuisPayer"), src.indexOf("// Le net d'un service, complété"));
  assert.ok(corps.indexOf("relireNets(") < corps.indexOf("if (!lu) return") && corps.indexOf("if (!lu) return") < corps.indexOf("ouvrirPaiementPartenaire("), "relire, refuser si la lecture a raté, puis ouvrir");
  assert.equal(src.split("ouvrirPaiementPartenaire(").length, 3, "la fenêtre ne s'ouvre que par là (sa définition et cet appel)");
  for (const f of ["du", "fiduciaire-actions", "dossier", "releves"]) assert.doesNotMatch(lire(`src/gestion/js/views/${f}.mjs`), /ouvrirPaiementPartenaire\(/, f);
});
