// Le relevé des mouvements pour la fiduciaire (releve-banque-calc.mjs) : le format validé, sur des données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const charger = () => import("../src/gestion/js/releve-banque-calc.mjs");

const brut = {
  partenaires: [
    { id: "p1", nom: "Beta Kayak", contact: { adresse: "1 Moo 1\nKoh Lanta" } },
    { id: "p2", nom: "Alpha Boat", contact: {} },
  ],
  reservations: [
    { id: "r1", partenaire_id: "p1", dossier_id: "d1", montant_vente: 1000 },
    { id: "r2", partenaire_id: "p1", dossier_id: "d1", montant_vente: 1000 },
    { id: "r3", partenaire_id: "p2", dossier_id: "d1", montant_vente: 900 },
    { id: "r4", partenaire_id: "p2", dossier_id: "d1", montant_vente: null },
  ],
  reservations_nets: [
    { id: "n1", reservation_id: "r1" },
    { id: "n2", reservation_id: "r2" },
    { id: "n3", reservation_id: "r3", net_prevu: 700 },
    { id: "n4", reservation_id: "r4", net_prevu: 100 },
  ],
  dossiers: [{ id: "d1", ref: "INV-2026-001", client_id: "c1" }],
  clients: [{ id: "c1", prenom: "élise", nom: "martin" }],
};
const categories = [
  { cle: "frais_bancaires", libelle: "Frais bancaires", libelle_en: "Bank fees" },
  { cle: "honoraires_fiduciaire", libelle: "Honoraires", libelle_en: "Accountant fees" },
  { cle: "perso", libelle: "Eau du bureau", libelle_en: "" },
];
const mv = (id, rang, montant, plus = {}) => ({ id, rang, date: `2026-11-${String(rang).padStart(2, "0")}`, montant, statut: "rapproche", ...plus });
const part = (mouvement_id, cible, montant, plus = {}) => ({ mouvement_id, cible, montant, statut: "valide", ...plus });

async function releve({ mouvements, rapprochements, solde_fin, depenses = [], parts = new Map([["n3", 200]]), solde_debut = 1000 }) {
  const C = await charger();
  const fiches = C.fichesDepuis({ brut, paiements: [{ id: "pay1", dossier_id: "d1" }], parts });
  return C.releveMouvements({ imp: { solde_debut, solde_fin }, mouvements, rapprochements, depenses, categories, fiches });
}

test("les sections, les partenaires triés, les commissions et le solde de la banque", async () => {
  const r = await releve({
    mouvements: [mv("a", 1, 500), mv("b", 2, 300), mv("c", 3, -700), mv("d", 4, -7400), mv("e", 5, -5, { frais_de: "c" }), mv("f", 6, 4000), mv("g", 7, -900, { masque: true })],
    rapprochements: [
      part("a", "commission", 200, { cible_id: "n1" }), part("a", "commission", 300, { cible_id: "n2" }),
      part("b", "commission", 300, { cible_id: "n3" }),
      part("c", "net", 700, { cible_id: "n3" }),
      part("d", "depense", 7400, { cible_id: "x1", categorie: "honoraires_fiduciaire" }),
      part("e", "depense", 5, { categorie: "frais_bancaires" }),
      part("f", "paiement", 4000, { cible_id: "pay1" }),
    ],
    depenses: [{ id: "x1", fournisseur: "Cabinet X" }],
    solde_fin: 1000 + 500 + 300 - 700 - 7400 - 5 + 4000 - 900,
  });
  assert.deepEqual(r.sections.map((s) => s.cle), ["commissions", "clients", "partenaires", "depenses", "salaires"]);
  const [commissions, clients, partenaires, depenses, salaires] = r.sections;
  assert.deepEqual(commissions.groupes.map((g) => [g.nom, g.lignes.length, g.lignes[0].montant]), [["Alpha Boat", 1, 300], ["Beta Kayak", 1, 500]], "deux services d'un même virement font une ligne");
  assert.equal(commissions.groupes[1].adresse, "1 Moo 1, Koh Lanta");
  assert.equal(clients.lignes[0].libelle, "Client É.M., invoice INV-2026-001");
  assert.equal(partenaires.commission, 200);
  assert.deepEqual(depenses.lignes.map((l) => l.libelle), ["Accountant fees, Cabinet X", "Bank transfer fee"]);
  assert.equal(salaires.lignes[0].libelle, "Salary");
  assert.equal(r.entrees, 4800);
  assert.equal(r.sorties, 9005);
  assert.equal(r.commissions, 1000);
  assert.equal(r.definitif, true);
  assert.deepEqual(r.manques.map((x) => [x.type, x.nom]), [["adresse", "Alpha Boat"]]);
});

test("un virement partagé le dit, un remboursement de partenaire a sa section, un texte libre est signalé", async () => {
  const r = await releve({
    mouvements: [mv("a", 22, 1600)],
    rapprochements: [part("a", "commission", 600, { cible_id: "n1" }), part("a", "rembourse_recu", 1000, { cible_id: "n1" })],
    solde_fin: 2600,
  });
  assert.deepEqual(r.sections.map((s) => s.cle), ["commissions", "remboursements_partenaires"]);
  assert.equal(r.sections[0].groupes[0].lignes[0].partie, 1600);
  assert.equal(r.sections[1].lignes[0].libelle, "Refund of a service, Beta Kayak");
  assert.deepEqual(r.manques, []);
  const libre = await releve({ mouvements: [mv("a", 1, 100)], rapprochements: [part("a", "autre", 100, { libelle: "Cadeau" })], solde_fin: 1100 });
  assert.deepEqual(libre.manques.map((x) => [x.type, x.texte]), [["texte", "Cadeau"]]);
});

test("ce qui n'est pas expliqué rend un brouillon, jamais un total faux ; un solde qui ne retombe pas aussi", async () => {
  const r = await releve({ mouvements: [mv("a", 1, 500, { statut: "a_expliquer" })], rapprochements: [part("a", "commission", 200, { cible_id: "n1" }), { mouvement_id: "a", cible: "commission", montant: 300, statut: "propose", cible_id: "n2" }], solde_fin: 1500 });
  assert.equal(r.definitif, false);
  assert.deepEqual(r.sections.map((s) => [s.cle, s.total]), [["commissions", 200], ["inexplique_entrees", 300]]);
  assert.equal(r.entrees, 500);
  const faux = await releve({ mouvements: [mv("a", 1, 500)], rapprochements: [part("a", "commission", 500, { cible_id: "n1" })], solde_fin: 1400 });
  assert.equal(faux.definitif, false);
  assert.deepEqual(faux.manques[0], { type: "ecart", mouvement: null, montant: -100 });
});

test("un net payé en deux fois répartit la part de l'agence ; sans prix de vente la commission reste vide, jamais zéro", async () => {
  const deux = await releve({ mouvements: [mv("a", 1, -350), mv("b", 2, -350)], rapprochements: [part("a", "net", 350, { cible_id: "n3" }), part("b", "net", 350, { cible_id: "n3" })], solde_fin: 300 });
  assert.deepEqual(deux.sections[0].groupes[0].lignes.map((l) => l.commission), [100, 100]);
  const sans = await releve({ mouvements: [mv("a", 1, -100)], rapprochements: [part("a", "net", 100, { cible_id: "n4" })], parts: new Map([["n4", null]]), solde_fin: 900 });
  assert.equal(sans.sections[0].groupes[0].lignes[0].commission, null);
  assert.ok(sans.manques.some((x) => x.type === "commission" && x.reservationId === "r4"));
});

test("la part de l'agence : la marge vérifiée, sinon les montants d'aujourd'hui, jamais une vieille facture ni une devise non convertie", async () => {
  const { partAgence } = await charger();
  assert.equal(partAgence({ pret: true, cible: 250 }), 250);
  assert.equal(partAgence({ montant_vente: 1000, remise: 50, net_prevu: 700, net_paye: 720 }), 230);
  assert.equal(partAgence({ montant_vente: 2000, net_prevu: 1700, net_paye: 1500, deja_facture: 500, a_revoir: true }), 300);
  assert.equal(partAgence({ montant_vente: 54, devise_vente: "EUR", vente_convertie: null, net_prevu: 1500 }), null);
  assert.equal(partAgence({ montant_vente: 54, devise_vente: "EUR", vente_convertie: 2000, remise: 100, net_prevu: 1500 }), 500);
  assert.equal(partAgence({ montant_vente: 54, devise_vente: "EUR", vente_convertie: 2000, vente_convertie_perimee: true, net_prevu: 1500 }), null);
  assert.equal(partAgence({ montant_vente: 1000, net_prevu: 1200 }), -200, "vendu sous le net : la perte se dit");
  assert.equal(partAgence({ cas: "sur_place", montant_vente: 1000 }), null);
  assert.equal(partAgence({ montant_vente: null, net_prevu: 700 }), null);
  assert.equal(partAgence({ montant_vente: 1000 }, true), 0);
  assert.equal(partAgence(null), null);
});

test("ce qui manque ou se cache rend un brouillon : commission inconnue, partenaire, client, salaire masqué non expliqué", async () => {
  const commission = await releve({ mouvements: [mv("a", 1, -100)], rapprochements: [part("a", "net", 100, { cible_id: "n4" })], parts: new Map([["n4", null]]), solde_fin: 900 });
  assert.deepEqual([commission.definitif, commission.commissions, commission.sections[0].commission], [false, null, null]);
  const partenaire = await releve({ mouvements: [mv("a", 1, 100)], rapprochements: [part("a", "commission", 100, { cible_id: "inconnu" })], solde_fin: 1100 });
  assert.equal(partenaire.definitif, false);
  const client = await releve({ mouvements: [mv("a", 1, 100)], rapprochements: [part("a", "paiement", 100, { cible_id: "inconnu" })], solde_fin: 1100 });
  assert.equal(client.definitif, false);
  const masque = await releve({ mouvements: [mv("a", 1, -100, { masque: true, statut: "a_expliquer" })], rapprochements: [], solde_fin: 900 });
  assert.deepEqual([masque.definitif, masque.sections[0].cle], [false, "inexplique_sorties"]);
});

test("un salaire noté en dépense reste dans les salaires, sans nom", async () => {
  const r = await releve({ mouvements: [mv("a", 1, -100)], rapprochements: [part("a", "depense", 100, { cible_id: "x1", categorie: "salaires" })], depenses: [{ id: "x1", fournisseur: "Somchai" }], solde_fin: 900 });
  assert.deepEqual(r.sections.map((s) => [s.cle, s.lignes[0].libelle]), [["salaires", "Salary"]]);
});

test("un mouvement ignoré se range avec sa note, les natures de l'associée en phrases anglaises", async () => {
  const r = await releve({
    mouvements: [mv("a", 1, -50, { statut: "ignore", note: "Test transfer" }), mv("b", 2, 200), mv("c", 3, -100)],
    rapprochements: [part("b", "apport", 200), part("c", "retrait", 100)],
    solde_fin: 1050,
  });
  assert.deepEqual(r.sections.map((s) => [s.cle, s.lignes.map((l) => l.libelle)]), [["autres_entrees", ["Money added by the shareholder"]], ["autres_sorties", ["Test transfer", "Withdrawal by the shareholder"]]]);
  assert.equal(r.definitif, true);
});

test("une vente à zéro ne fait pas une commission négative ; une vraie perte se dit ; la raison d'une commission inconnue est gardée", async () => {
  const { partAgence, raisonSansPart } = await charger();
  assert.equal(partAgence({ montant_vente: 0, net_prevu: 500 }), null);
  assert.deepEqual([null, { cas: "sur_place" }, { devise_vente: "EUR" }, {}].map(raisonSansPart), ["droits", "sur_place", "devise", "prix"]);
  const perte = await releve({ mouvements: [mv("a", 1, -700)], rapprochements: [part("a", "net", 700, { cible_id: "n3" })], parts: new Map([["n3", -200]]), solde_fin: 300 });
  assert.deepEqual([perte.definitif, perte.commissions], [true, -200]);
  assert.deepEqual(perte.manques.map((x) => x.type).sort(), ["adresse", "perte"]);
});

test("un remboursement de partenaire sans nom visible reste un brouillon", async () => {
  const C = await charger();
  const fiches = C.fichesDepuis({ brut: { ...brut, partenaires: [] } });
  const r = C.releveMouvements({ imp: { solde_debut: 0, solde_fin: 100 }, mouvements: [mv("a", 1, 100)], rapprochements: [part("a", "rembourse_recu", 100, { cible_id: "n1" })], fiches });
  assert.equal(r.definitif, false);
});
