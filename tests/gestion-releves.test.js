// Relevés mensuels par partenaire (migration 207) : calcul, état, écarts avec ce qui est parti, démonstration, tableur.
// Jeux d'essai inventés. La base est contrôlée par docs/gestion/verif-releves-fiduciaire.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { calculerLigne, totaux, comparer, etatReleve, relevesDuMois, moisVoisin, relevesAllumes, totauxSynthese, dateCommission } from "../src/gestion/js/releves-calc.mjs";
import { releveLignesLocales, preparerReleveLocal, envoyerRelevesLocal, retirerEnvoiLocal, relevesListe } from "../src/gestion/js/releves-local.mjs";
import { feuillesDuMois, classeur, csv, crc32 } from "../src/gestion/js/releves-tableur.mjs";
import { changementsEn, notesLigne, moisEn, montantEn } from "../src/gestion/js/releves-textes.mjs";
import { construirePdf } from "../src/gestion/js/pdf-simple.mjs";

const facture = (numero, montant, type = "facture") => ({ numero, type, date: "2026-11-12", montant, devise: "EUR" });
const surPlace = (extra = {}) => ({ cle: "p1", partenaire: "Example Boats", adresse: "1 Example Road", reservation_id: "r1", origine: "service", dossier: "EX-1", client: "J.E.", libelle: "Boat tour", date_service: "2026-11-10", annule: false, sur_place: true, vente: 3000, remise: 0, net_prevu: null, net_paye: null, paye_le: null, versements: null, commission_prevue: 300, commission_recue: 300, commission_recue_le: "2026-11-12", client_regle: false, client_regle_le: null, factures: [facture("COM-1", 300)], ...extra });
const chezNous = (extra = {}) => surPlace({ reservation_id: "r2", dossier: "EX-2", sur_place: false, vente: 2000, net_prevu: 1500, net_paye: 1500, paye_le: "2026-11-11", commission_prevue: null, commission_recue: null, commission_recue_le: null, client_regle: true, client_regle_le: "2026-11-09", factures: [facture("COM-2", 500)], ...extra });

test("une ligne : entrée, sortie et part de l'agence, comme les factures", () => {
  const a = calculerLigne(surPlace());
  assert.deepEqual([a.entree, a.sortie, a.part, a.facture, a.signal], [300, 0, 300, 300, null]);
  const b = calculerLigne(chezNous());
  assert.deepEqual([b.entree, b.sortie, b.part, b.facture, b.signal], [0, 1500, 500, 500, null]);
  assert.equal(calculerLigne(chezNous({ remise: 100, factures: [facture("COM-2", 400)] })).part, 400, "la remise baisse la marge");
});

test("services sans facture et écarts signalés", () => {
  const rien = calculerLigne(chezNous({ factures: [], client_regle: false }));
  assert.equal(rien.signal, "sans_facture");
  assert.equal(rien.part, null);
  assert.deepEqual(rien.manque, ["client_non_solde"]);
  assert.equal(calculerLigne(surPlace({ factures: [] })).signal, "sans_facture", "prêt mais pas facturé");
  assert.equal(calculerLigne(surPlace({ factures: [facture("COM-1", 250)] })).signal, "ecart");
  const avoir = calculerLigne(chezNous({ annule: true, factures: [facture("COM-2", 500), facture("CN-1", -500, "avoir")] }));
  assert.deepEqual([avoir.part, avoir.facture, avoir.signal, avoir.sortie], [0, 0, null, 1500]);
  assert.equal(calculerLigne(surPlace({ origine: "autre" })).signal, "ecart", "un ancien prestataire encore facturé");
});

test("totaux : solde = reçu moins payé, le reste dû à part", () => {
  const t = totaux([
    surPlace(),
    chezNous(),
    chezNous({ reservation_id: "r3", net_prevu: 800, net_paye: 300, factures: [] }),
    surPlace({ reservation_id: "r4", commission_prevue: 90, commission_recue: null, commission_recue_le: null, factures: [] }),
  ].map(calculerLigne));
  assert.deepEqual([t.entrees, t.sorties, t.solde], [300, 1800, -1500]);
  assert.equal(t.reste_net, 500);
  assert.equal(t.reste_commission, 90);
  assert.equal(t.sans_facture, 2);
});

test("écarts : avoir, net corrigé, service ajouté et retiré ; rien quand seul le nom change", () => {
  assert.deepEqual(comparer([surPlace()], [surPlace({ partenaire: "Renamed", client: "X.Y." })]), []);
  const c = comparer([surPlace(), chezNous()], [chezNous({ net_paye: 1600, factures: [facture("COM-2", 500), facture("CN-1", -100, "avoir")] }), surPlace({ reservation_id: "r9" })]);
  assert.deepEqual(c.map((x) => x.type).sort(), ["ajoute", "modifie", "retire"]);
  const m = c.find((x) => x.type === "modifie");
  assert.deepEqual(m.champs.map((x) => x.champ), ["net_paye", "paiements", "part", "factures"]);
  const texte = changementsEn([m])[0].texte;
  assert.match(texte, /Net paid: 1,500\.00 > 1,600\.00/);
  assert.match(texte, /COM-2 \(500\.00\) \+ CN-1 \(-100\.00\)/);
});

test("état : à préparer, préparé, envoyé, modifié, nouvelle version prête", () => {
  const l = [surPlace()];
  const v = (version, envoye_le, lignes = l) => ({ version, envoye_le, contenu: { lignes } });
  assert.equal(etatReleve(l, []).code, "a_preparer");
  assert.equal(etatReleve(l, [v(1, null)]).code, "prepare");
  assert.equal(etatReleve([surPlace({ commission_recue: 310 })], [v(1, null)]).code, "perime");
  assert.equal(etatReleve([surPlace({ client_regle: true })], [v(1, null)]).code, "perime", "la base refuserait de l'envoyer : il se refait");
  assert.equal(etatReleve([surPlace({ client_regle: true })], [v(1, "2026-12-01")]).code, "envoye", "rien qui compte n'a changé");
  assert.equal(etatReleve(l, [v(1, "2026-12-01")]).code, "envoye");
  const change = [surPlace({ factures: [facture("COM-1", 300), facture("CN-1", -300, "avoir")] })];
  const e = etatReleve(change, [v(1, "2026-12-01")]);
  assert.equal(e.code, "modifie");
  assert.equal(e.pret, null);
  const e2 = etatReleve(change, [v(2, null, change), v(1, "2026-12-01")]);
  assert.equal(e2.code, "modifie", "tant que la version 2 n'est pas partie");
  assert.equal(e2.pret.version, 2);
});

test("un partenaire qui n'a plus de service mais un relevé envoyé reste listé ; les services sans prestataire à la fin", () => {
  const versions = [{ partenaire_cle: "p9", version: 1, envoye_le: "2026-12-01", contenu: { partenaire: { nom: "Gone Co" }, lignes: [surPlace({ cle: "p9" })] } }];
  const r = relevesDuMois([surPlace({ cle: "", partenaire: "" }), surPlace()], versions);
  assert.deepEqual(r.map((x) => [x.cle, x.etat.code]), [["p1", "a_preparer"], ["p9", "modifie"], ["", "sans_partenaire"]]);
});

test("un brouillon vidé de ses services disparaît de la liste (il bloquerait le PDF du mois)", () => {
  const versions = [{ partenaire_cle: "p9", version: 1, envoye_le: null, contenu: { partenaire: { nom: "Moved Co" }, lignes: [surPlace({ cle: "p9" })] } }];
  assert.deepEqual(relevesDuMois([surPlace()], versions).map((x) => x.cle), ["p1"]);
});

test("mois voisins et réglage éteint par défaut", () => {
  assert.equal(moisVoisin("2026-01", -1), "2025-12");
  assert.equal(moisVoisin("2026-12", 1), "2027-01");
  assert.equal(relevesAllumes({}), false);
  assert.equal(relevesAllumes({ fiduciaire: { actif: true } }), false);
  assert.equal(relevesAllumes({ fiduciaire: { releves: true } }), true);
});

// ---- Démonstration --------------------------------------------------------------------------------------------------
function base() {
  return {
    reglages: { e1: { devise: "EUR", emetteur: { nom: "Example Agency" }, fiduciaire: { disponible: true, releves: true } } },
    partenaires: [{ id: "p1", entite_id: "e1", nom: "Example Boats", contact: { adresse: "1 Example Road" } }, { id: "p2", entite_id: "e1", nom: "Other Co", contact: {} }],
    clients: [{ id: "c1", prenom: "Jane", nom: "Example" }],
    dossiers: [{ id: "d1", ref: "EX-1", client_id: "c1" }],
    reservations: [
      { id: "r1", entite_id: "e1", dossier_id: "d1", partenaire_id: "p1", libelle: "Boat tour", date_service: "2026-11-10", montant_vente: 3000, paye_sur_place: true, statut: "confirme" },
      { id: "r2", entite_id: "e1", dossier_id: "d1", partenaire_id: "p1", libelle: "December", date_service: "2026-12-01", montant_vente: 100, paye_sur_place: true, statut: "confirme" },
      { id: "r3", entite_id: "e1", dossier_id: "d1", partenaire_id: "p1", libelle: "Cancelled, no money", date_service: "2026-11-11", montant_vente: 100, paye_sur_place: true, statut: "annule" },
    ],
    reservations_nets: [{ reservation_id: "r1", commission_prevue: 300, commission_recue: 300, commission_recue_le: "2026-11-12" }],
    documents: [],
    paiements: [],
    fiduciaire_factures: [{ entite_id: "e1", reservation_id: "r1", destinataire_id: "p1", destinataire: { nom: "Example Boats" }, numero: "COM-1", type: "facture", date_facture: "2026-11-12", montant: 300, devise: "EUR", cas: "sur_place", libelle: "x" }],
  };
}
const ctx = (droits = true, voit = true) => ({ droit: () => droits, voitTout: () => voit, resumeDe: () => ({ total: 0, recu: 0 }), utilisateurId: "u1", aujourdhui: "2026-12-02", maintenant: "2026-12-02T10:00:00Z" });

test("démonstration : les lignes du mois, sans les annulés sans argent", () => {
  const l = releveLignesLocales(base(), ctx(), "e1", "2026-11");
  assert.deepEqual(l.map((x) => [x.reservation_id, x.client, x.factures.map((f) => f.numero)]), [["r1", "J.E.", ["COM-1"]]]);
});

test("démonstration : un prestataire changé garde ses factures sur son relevé", () => {
  const d = base();
  d.reservations[0].partenaire_id = "p2";
  const l = releveLignesLocales(d, ctx(), "e1", "2026-11");
  assert.deepEqual(l.map((x) => [x.cle, x.origine, x.factures.length]), [["p1", "autre", 1], ["p2", "service", 0]]);
  d.reservations = d.reservations.filter((r) => r.id !== "r1");
  assert.deepEqual(releveLignesLocales(d, ctx(), "e1", "2026-11").map((x) => [x.cle, x.origine]), [["p1", "supprime"]]);
});

test("démonstration : préparer, envoyer, figer, nouvelle version après un changement, retirer l'envoi", () => {
  const d = base();
  const v1 = preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11");
  assert.equal(preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11"), v1, "pas encore envoyée : remplacée");
  assert.throws(() => envoyerRelevesLocal(d, ctx(), [v1], "2026-12-09"), /futur/);
  assert.equal(envoyerRelevesLocal(d, ctx(), [v1], "2026-12-02"), 1);
  assert.equal(preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11"), v1, "rien n'a changé : la version envoyée");
  d.reservations_nets[0].commission_recue = 350;
  const v2 = preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11");
  assert.notEqual(v2, v1);
  const liste = relevesListe(d, ctx(), "e1", "2026-11");
  assert.equal(liste.find((x) => x.id === v1).contenu.lignes[0].commission_recue, 300, "la version envoyée ne bouge pas");
  assert.equal(liste.find((x) => x.id === v2).version, 2);
  assert.throws(() => retirerEnvoiLocal(d, ctx(), v1), /plus récente/);
  d.reservations_nets[0].commission_recue = 360;
  assert.throws(() => envoyerRelevesLocal(d, ctx(), [v2], "2026-12-02"), /changé depuis sa préparation/);
});

test("démonstration : droits, case éteinte, rien à mettre", () => {
  const d = base();
  assert.throws(() => releveLignesLocales(d, ctx(false), "e1", "2026-11"), /Droit insuffisant/);
  assert.throws(() => releveLignesLocales(d, ctx(true, false), "e1", "2026-11"), /Droit insuffisant/);
  assert.deepEqual(relevesListe(d, ctx(false), "e1", "2026-11"), []);
  assert.throws(() => preparerReleveLocal(d, ctx(), "e1", "p2", "2026-11"), /Rien à mettre/);
  d.reglages.e1.fiduciaire.releves = false;
  assert.throws(() => preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11"), /pas allumés/);
});

// ---- Sorties ----------------------------------------------------------------------------------------------------------
test("tableur : trois feuilles, montants en nombres, CSV sans formule", () => {
  const releves = relevesDuMois([surPlace({ libelle: "=HYPERLINK(\"x\")" }), chezNous()], []);
  const f = feuillesDuMois({ releves, devise: "EUR", mois: "2026-11", etat: () => "Not prepared" });
  assert.deepEqual(f.map((x) => x.nom), ["Summary", "Services", "Invoices"]);
  assert.equal(f[0].lignes.length, 3, "titres, un partenaire, total");
  assert.equal(f[2].lignes.length, 3);
  const texte = csv(f[1].lignes);
  assert.ok(texte.includes("\"'=HYPERLINK(\"\"x\"\")\""));
  assert.ok(texte.includes(";2026-11-10;"));
  const octets = classeur(f);
  assert.deepEqual([...octets.slice(0, 4)], [0x50, 0x4b, 3, 4]);
  const contenu = new TextDecoder().decode(octets);
  for (const nom of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet3.xml"]) assert.ok(contenu.includes(nom), nom);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("textes anglais des documents", () => {
  assert.equal(moisEn("2026-11-01"), "November 2026");
  assert.equal(montantEn(-1234.5), "-1,234.50");
  assert.deepEqual(notesLigne(calculerLigne(chezNous({ factures: [], client_regle: false }))), ["No invoice yet: client has not paid in full"]);
});

test("PDF : une page en paysage quand le relevé le demande, en portrait sinon", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const lire = (p) => new TextDecoder("latin1").decode(construirePdf([p]));
  assert.match(lire({ jpeg, largeur: 794, hauteur: 1123 }), /MediaBox \[0 0 595\.28 841\.89\]/);
  assert.match(lire({ jpeg, largeur: 1123, hauteur: 794, format: { largeur: 841.89, hauteur: 595.28 } }), /MediaBox \[0 0 841\.89 595\.28\]/);
});

test("synthèse du PDF : le même total que l'écran et le tableur, services sans prestataire compris", () => {
  const releves = relevesDuMois([surPlace(), chezNous({ reservation_id: "r8", cle: "", partenaire: "" })], []);
  const versions = releves.filter((r) => r.cle).map((r) => ({ contenu: { lignes: r.brutes } }));
  const { sans, total } = totauxSynthese(versions, releves.find((r) => !r.cle).brutes);
  const ecran = totaux(releves.flatMap((r) => r.lignes));
  assert.deepEqual(total, ecran);
  assert.deepEqual([total.entrees, total.sorties, sans.sorties], [300, 1500, 1500]);
  assert.equal(totauxSynthese(versions).sans, null);
});

// ---- Relecture de la PR 405 (01.12.2026) ------------------------------------------------------------------------------
test("R405-01 : un service sans date est rangé au mois de sa première facture, sinon de son paiement, sur le relevé de son partenaire", () => {
  const d = base();
  d.reservations.push(
    { id: "r4", entite_id: "e1", dossier_id: "d1", partenaire_id: "p1", libelle: "Undated, invoiced", date_service: null, montant_vente: 500, paye_sur_place: true, statut: "confirme" },
    { id: "r5", entite_id: "e1", dossier_id: "d1", partenaire_id: "p2", libelle: "Undated, net paid", date_service: null, montant_vente: 800, paye_sur_place: false, statut: "confirme" },
    { id: "r6", entite_id: "e1", dossier_id: "d1", partenaire_id: "p2", libelle: "Undated, commission", date_service: null, montant_vente: 100, paye_sur_place: true, statut: "confirme" }
  );
  d.fiduciaire_factures.push({ entite_id: "e1", reservation_id: "r4", destinataire_id: "p1", destinataire: { nom: "Example Boats" }, numero: "COM-4", type: "facture", date_facture: "2026-11-25", montant: 50, devise: "EUR", cas: "sur_place", libelle: "x" });
  d.reservations_nets.push({ reservation_id: "r4", commission_prevue: 50, commission_recue: 50, commission_recue_le: "2026-12-03" });
  d.reservations_nets.push({ reservation_id: "r5", net_prevu: 600, net_paye: 600, paye_le: "2026-11-05" });
  d.reservations_nets.push({ reservation_id: "r6", commission_prevue: 20, commission_recue: 20, commission_recue_le: "2026-12-04" });
  const nov = releveLignesLocales(d, ctx(), "e1", "2026-11").map((x) => [x.cle, x.reservation_id]);
  assert.deepEqual(nov, [["p1", "r1"], ["p1", "r4"], ["p2", "r5"]], "facture de novembre avant la commission de décembre ; net payé en novembre");
  assert.deepEqual(releveLignesLocales(d, ctx(), "e1", "2026-12").filter((x) => !x.date_service).map((x) => x.reservation_id), ["r6"], "sans facture ni net : la commission reçue");
});

test("R405-02 : une version téléchargée n'est plus réécrite ; préparer à nouveau crée la version suivante", async () => {
  const L = await import("../src/gestion/js/releves-local.mjs");
  const d = base();
  const v1 = preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11");
  assert.equal(typeof L.noterTelechargementLocal, "function");
  L.noterTelechargementLocal(d, ctx(), v1);
  assert.equal(preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11"), v1, "rien n'a changé : la version téléchargée");
  d.reservations_nets[0].commission_recue = 350;
  const v2 = preparerReleveLocal(d, ctx(), "e1", "p1", "2026-11");
  assert.notEqual(v2, v1, "une version 2, la 1 reste le PDF parti");
  assert.equal(relevesListe(d, ctx(), "e1", "2026-11").find((x) => x.id === v1).contenu.lignes[0].commission_recue, 300);
  assert.throws(() => L.noterTelechargementLocal(d, ctx(false), v2), /Droit insuffisant/);
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  assert.equal((vue.match(/await noterTelecharges\(/g) || []).length, 2, "le PDF d'un partenaire, et le mois (PDF ou archive) par « figer »");
});

test("R405-05 : l'onglet et l'écran demandent aussi la vue de tous les dossiers et l'écran Fiduciaire disponible", async () => {
  const { peutVoirReleves } = await import("../src/gestion/js/releves-calc.mjs");
  const tout = () => true;
  const dispo = { fiduciaire: { disponible: true } };
  assert.equal(peutVoirReleves(tout, { voitTout: true, reglages: dispo }), true);
  assert.equal(peutVoirReleves(tout, { voitTout: false, reglages: dispo }), false, "ses dossiers seulement : pas de relevés");
  assert.equal(peutVoirReleves(tout, { voitTout: true, reglages: { fiduciaire: { disponible: false } } }), false, "fiduciaire non disponible");
  assert.equal(peutVoirReleves(tout), false, "sans contexte : non");
  assert.equal(peutVoirReleves((c) => c !== "partenaires.nets", { voitTout: true, reglages: dispo }), false);
  const onglets = fs.readFileSync(new URL("../src/gestion/js/views/fiduciaire-onglets.mjs", import.meta.url), "utf8");
  assert.match(onglets, /peutVoirReleves\(peut, \{ voitTout: voitToutDans\(etat\.entiteId\), reglages: reglages\(\) \}\)/);
});

test("R409-08 : les textes du mois disent aussi la règle des services sans date, en français et en anglais", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  const en = fs.readFileSync(new URL("../src/gestion/js/i18n-en-releves.mjs", import.meta.url), "utf8");
  assert.match(vue, /un service sans date suit sa première facture, sinon son paiement/);
  assert.match(vue, /sans date : la première facture, sinon le paiement/);
  assert.match(en, /a service without a date follows its first invoice, otherwise its payment/);
  assert.match(en, /without a date: the first invoice, otherwise the payment/);
});

test("R405-06 : la date d'envoi et le mois proposés suivent le jour de l'organisation, pas l'appareil", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(vue, /aujourdhui\(/);
  assert.match(vue, /import \{ jourLocal \} from "\.\.\/contexte-org\.mjs"/);
  assert.match(vue, /const courant = jourLocal\(\)\.slice\(0, 7\)/);
  assert.match(vue, /value: jour, max: jour/);
});

test("commission partielle datée par son dernier versement : le relevé la compte et ne la signale pas en écart", () => {
  // Un encaissement partiel ou un virement validé dans Banque note commission_partielle_le, jamais commission_recue_le (migration 222).
  const l = calculerLigne(surPlace({ commission_prevue: 400, commission_recue: 200, commission_recue_le: null, commission_partielle_le: "2026-11-20", factures: [facture("COM-1", 200)] }));
  assert.deepEqual([l.entree, l.part, l.facture, l.signal], [200, 200, 200, null]);
  assert.equal(l.reste_commission, 200, "il reste 200 à recevoir tant que le solde n'est pas noté");
  const sans = calculerLigne(surPlace({ commission_prevue: 400, commission_recue: 200, commission_recue_le: null, factures: [facture("COM-1", 200)] }));
  assert.equal(sans.signal, "ecart", "sans aucune date, rien ne se date : un écart est signalé");
});


test("net payé en partie : le relevé le dit avec le reste, à l'écran comme dans le PDF, sans part de l'agence", () => {
  const l = calculerLigne(chezNous({ vente: 3000, net_prevu: 2500, net_paye: 1000, paye_le: "2026-11-11", factures: [] }));
  assert.deepEqual([l.signal, l.part, l.manque, l.reste_net, l.sortie], ["sans_facture", null, ["prestataire_partiel"], 1500, 1000]);
  assert.deepEqual(notesLigne(l), ["No invoice yet: provider recorded as paid in part, 1,500.00 not recorded as paid"]);
  // Versement annulé après la facture : la ligne est à revoir, jamais une part inventée.
  const apres = calculerLigne(chezNous({ vente: 3000, net_prevu: 2500, net_paye: 1000, paye_le: "2026-11-11" }));
  assert.deepEqual([apres.signal, apres.part, apres.facture], ["ecart", null, 500]);
});

test("R446-01 : sans versement partiel, la ligne n'a pas la clé commission_partielle_le, un relevé déjà préparé reste le même", () => {
  const sans = releveLignesLocales(base(), ctx(), "e1", "2026-11");
  assert.ok(sans.length > 0 && sans.every((l) => !("commission_partielle_le" in l)));
  const data = base();
  data.reservations_nets[0] = { ...data.reservations_nets[0], commission_partielle_le: "2026-11-20" };
  const avec = releveLignesLocales(data, ctx(), "e1", "2026-11").filter((l) => "commission_partielle_le" in l);
  assert.deepEqual(avec.map((l) => l.commission_partielle_le), ["2026-11-20"]);
});

test("R446-04 : facture annulée par un avoir sur un net payé en partie, le motif reste écrit", () => {
  const l = calculerLigne(chezNous({ vente: 3000, net_prevu: 2500, net_paye: 1000, paye_le: "2026-11-11", factures: [facture("COM-2", 500), facture("CN-1", -500, "avoir")] }));
  assert.deepEqual([l.signal, l.part, l.facture, l.manque], ["sans_facture", null, 0, ["prestataire_partiel"]]);
  // Annulé et ramené à zéro : plus rien à dire.
  assert.equal(calculerLigne(chezNous({ annule: true, factures: [facture("COM-2", 500), facture("CN-1", -500, "avoir")] })).signal, null);
});

test("R446-05 : net prévu à 0 sans rien de noté, le relevé dit quoi corriger", () => {
  const l = calculerLigne(chezNous({ net_prevu: 0, net_paye: null, paye_le: null, factures: [] }));
  assert.deepEqual(l.manque, ["prestataire_non_paye"]);
  assert.deepEqual(notesLigne(l), ["No invoice yet: net agreed is 0, to be confirmed"]);
});

test("R446-B01 et B02 : partiel puis soldé, la clé reste absente ; solde daté avant le partiel, elle est là et la date est la plus tardive", () => {
  const ligne = (extra) => {
    const data = base();
    data.reservations_nets[0] = { ...data.reservations_nets[0], commission_recue_le: "2026-11-12", ...extra };
    return releveLignesLocales(data, ctx(), "e1", "2026-11").find((l) => l.reservation_id === data.reservations_nets[0].reservation_id);
  };
  assert.ok(!("commission_partielle_le" in ligne({ commission_partielle_le: "2026-11-05" })));
  assert.ok(!("commission_partielle_le" in ligne({ commission_partielle_le: "2026-11-12" })));
  const desordre = ligne({ commission_partielle_le: "2026-11-20" });
  assert.equal(desordre.commission_partielle_le, "2026-11-20");
  assert.equal(dateCommission(desordre), "2026-11-20");
  assert.equal(dateCommission({ commission_recue_le: "2026-11-12" }), "2026-11-12");
  assert.equal(dateCommission({ commission_partielle_le: "2026-11-20" }), "2026-11-20");
});

test("relevé révisé : la liste des changements dit la même date de commission que la ligne (R446-B16)", () => {
  const base = { reservation_id: "r1", origine: "service", sur_place: true, commission_prevue: 400, commission_recue: 200, commission_recue_le: null, commission_partielle_le: "2026-11-20", factures: [], manque: [] };
  const solde = { ...base, commission_recue: 400, commission_recue_le: "2026-11-10" };
  const dates = (a, b) => comparer([a], [b]).flatMap((x) => x.champs).filter((c) => c.champ === "commission_recue_le");
  assert.deepEqual(dates(base, solde), [], "la date montrée est restée le 20.11");
  assert.deepEqual(dates({ ...solde, commission_partielle_le: undefined }, solde), [{ champ: "commission_recue_le", avant: "2026-11-10", apres: "2026-11-20" }]);
});

test("net prévu à 0 : le motif demande le net seulement si rien n'est noté payé (R446-B14)", async () => {
  const { netAZero } = await import("../src/gestion/js/fiduciaire-textes.mjs");
  assert.equal(netAZero({ net_prevu: 0, net_paye: null }), true);
  assert.equal(netAZero({ net_prevu: "0", net_paye: 0 }), true);
  assert.equal(netAZero({ net_prevu: 0, net_paye: 300 }), false);
  assert.equal(netAZero({ net_prevu: null }), false);
  assert.equal(netAZero(null), false);
});
