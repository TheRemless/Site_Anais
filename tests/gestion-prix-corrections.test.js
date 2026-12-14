// tests/gestion-prix-corrections.test.js : six défauts trouvés à la relecture du lot « prix » (14.12.2026). Chacun a son cas chiffré.
// Données inventées. La base (migration 350) est contrôlée par docs/gestion/verif-350-tarifs-saisons.mjs.
const test = require("node:test");
const assert = require("node:assert/strict");

const charge = (f) => import(`../src/gestion/js/${f}`);

// 1500 la place (net 800) ; aux fêtes 2000 (net 1200) ; à partir de 6 personnes 1100 (net 600).
const FETES = { id: "f", nom: "Fêtes", du: "12-15", au: "01-15", annuel: true, prix: 2000, enfant: 1000 };
const TOUR = { id: "t", entite_id: "e", partenaire_id: "pa", famille: "excursion", groupe: "Lac", libelle: "Tour du lac", unite: "pp", actif: true, sur_place: false, prix_vente: 1500, details: { saisons: [FETES], paliers: [{ de: 6, prix: 1100 }] } };
const NET = { prestation_id: "t", net: 800, net_enfant: 400, details: { saisons: [{ id: "f", net: 1200, net_enfant: 700 }], paliers: [{ de: 6, net: 600 }] } };
const netDe = () => NET;

const resa = (v = {}) => ({ id: "r", entite_id: "e", dossier_id: "d", prestation_id: "t", ligne_id: "a", date_service: "2026-10-15", personnes: { adultes: 2 }, details: {}, statut: "a_reserver", ...v });
const ligne = (v = {}) => ({ id: "a", kind: "ligne", prestation_id: "t", libelle: "Tour du lac", intro: "", unite: 1500, qte: 2, montant: null, net: 800, date_service: "2026-10-15", ...v });
const total = (l) => l.net * l.qte;

test("1. le net de la ligne suit la date et le palier, un net tapé reste", async () => {
  const { contenuAvecReservation } = await charge("operations-calc.mjs");
  const { netCatalogueLigne } = await charge("nets-base-local.mjs");
  const db = { prestations: [TOUR], prestations_nets: [NET], trajets: [], trajets_nets: [] };
  const netDuTarif = (l, quand) => netCatalogueLigne(l, db, "e", quand);
  const aller = (l, apres) => contenuAvecReservation({ lignes: [l] }, resa(), { date_service: "2026-10-15", personnes: { adultes: 2 } }, apres, { netDuTarif }).contenu.lignes[0];
  const fetes = aller(ligne(), { date_service: "2026-12-20", personnes: { adultes: 2 } });
  assert.equal(total(fetes), 2400, "15.10 au 20.12 : 2 × 1200 et non 1600");
  const groupe = aller(ligne(), { date_service: "2026-10-15", personnes: { adultes: 6 } });
  assert.equal(total(groupe), 3600, "2 à 6 personnes : 6 × 600 et non 4800");
  assert.equal(aller(ligne({ net: 850 }), { date_service: "2026-12-20", personnes: { adultes: 2 } }).net, 850);
});

test("1. démo : la réservation changée fait suivre le net écrit, sauf net tapé ou déjà payé", async () => {
  const { suivreNetsReservation, calculerNets, netPaye } = await charge("nets-base-local.mjs");
  const base = (net, nets = []) => ({ prestations: [TOUR], prestations_nets: [NET], trajets: [], trajets_nets: [], reservations_nets: nets, dossiers: [], partenaires_prives: [], reglages: {}, excursions: () => true, documents: [{ id: "doc", dossier_id: "d", type: "facture", contenu: { lignes: [ligne({ net })] } }] });
  const avant = resa();
  const apres = resa({ date_service: "2026-12-20" });
  const db = base(800);
  assert.equal(suivreNetsReservation(avant, apres, db), true);
  assert.equal(calculerNets(apres, null, db).net_prevu, 2400);
  const tape = base(850);
  assert.equal(suivreNetsReservation(avant, apres, tape), false);
  assert.equal(calculerNets(apres, null, tape).net_prevu, 1700);
  const paye = base(800, [{ reservation_id: "r", net_paye: 1600, paye_le: "2026-10-01" }]);
  assert.equal(netPaye(paye.reservations_nets, "r"), true);
  assert.equal(suivreNetsReservation(avant, apres, paye), false);
  assert.equal(paye.documents[0].contenu.lignes[0].net, 800);
});

test("1. sans net sur la ligne, la date de la réservation passe avant celle de la ligne", async () => {
  const { netReservationCalcule } = await charge("nets-base-local.mjs");
  const db = { prestations: [TOUR], prestations_nets: [NET], documents: [{ dossier_id: "d", type: "facture", contenu: { lignes: [ligne({ net: null })] } }] };
  assert.equal(netReservationCalcule(resa({ date_service: "2026-12-20" }), db).net, 2400);
});

test("1. démo : un devis sans réservation dont la ligne change de date fait suivre son net", async () => {
  const { suivreNetsDocument } = await charge("nets-base-local.mjs");
  const doc = { dossier_id: "d", entite_id: "e", contenu: { lignes: [ligne({ date_service: "2026-12-20" })] } };
  suivreNetsDocument({ lignes: [ligne()] }, doc, { prestations: [TOUR], prestations_nets: [NET], reservations: [] });
  assert.equal(doc.contenu.lignes[0].net, 1200);
});

test("2. un service ajouté sans date prend le prix de la date saisie ensuite, un prix tapé reste", async () => {
  const { redaterLignes } = await charge("redatage-calc.mjs");
  const { ligneDepuisPrestation } = await charge("partenaires-calc.mjs");
  const creer = (v = {}) => [{ ...ligneDepuisPrestation(TOUR, NET, { qte: 2, personnes: 2 }), ...v }];
  const dater = (lignes, opts = {}) => {
    const avant = lignes.map((l) => ({ ...l }));
    lignes[0].date_service = "2026-12-20";
    return redaterLignes(avant, lignes, { prestations: [TOUR], netDe, ...opts });
  };
  const l = creer();
  assert.equal(l[0].unite * l[0].qte, 3000);
  dater(l);
  assert.equal(l[0].unite * l[0].qte, 4000, "2 × 2000 et non 2 × 1500");
  assert.equal(total(l[0]), 2400);
  const tape = creer({ unite: 1400 });
  dater(tape);
  assert.equal(tape[0].unite, 1400);
  assert.equal(tape[0].net, 1200, "le net, lui, venait du catalogue");
  // Document envoyé : le prix ne change pas seul, il est proposé.
  const envoye = creer();
  const [fait] = dater(envoye, { prixSuit: false });
  assert.equal(envoye[0].unite, 1500);
  assert.equal(fait.propose, 2000);
});

test("2. la quantité d'un tarif par personne choisit le palier, ligne enfant comprise", async () => {
  const { redaterLignes } = await charge("redatage-calc.mjs");
  const lignes = [ligne({ qte: 4 }), ligne({ id: "b", qte: 1, libelle: "Tour du lac, enfant", intro: "(par enfant)", unite: null, net: 400 })];
  const tarif = { ...TOUR, details: { ...TOUR.details, enfant: 700 } };
  lignes[1].unite = 700;
  const avant = lignes.map((l) => ({ ...l }));
  lignes[0].qte = 5;
  redaterLignes(avant, lignes, { prestations: [tarif], netDe });
  assert.deepEqual(lignes.map((l) => [l.unite, l.net]), [[1100, 600], [700, 400]], "6 personnes : palier adulte à 1100");
});

test("3. « Vendre à » compte le supplément et la quantité", async () => {
  const { valeurDesLignes, valeurSansLigne, quantiteIncertaine } = await charge("redatage-calc.mjs");
  const base = { id: "g", partenaire_id: "pa", famille: "excursion", groupe: "Peche", libelle: "Pêche, Base 1-2 pers", unite: "grp", prix_vente: 4000, details: { saisons: [{ ...FETES, prix: 5000, enfant: null }] } };
  const sup = { id: "u", partenaire_id: "pa", famille: "excursion", groupe: "Peche", libelle: "Pêche, Personne supplémentaire", unite: "sup", prix_vente: 1200, details: {} };
  const van = { id: "v", partenaire_id: "pa", famille: "transfert", groupe: "", libelle: "Van", unite: "veh", prix_vente: 2000, details: { saisons: [{ ...FETES, prix: 2500 }] } };
  const prestations = [base, sup, van];
  const quand = { date: "2026-12-20", personnes: 4 };
  assert.equal(valeurDesLignes([{ prestation_id: "g", qte: 1, unite: 4000 }, { prestation_id: "u", qte: 2, unite: 1200 }], quand, { prestations }), 7400);
  assert.equal(valeurSansLigne(base, { date: "2026-12-20", adultes: 4 }, prestations), 7400);
  assert.equal(valeurDesLignes([{ prestation_id: "v", qte: 2, unite: 2000 }], quand, { prestations }), 5000, "deux véhicules");
  assert.equal(valeurDesLignes([{ libre: true, qte: 1, unite: 900 }], quand, { prestations }), null);
  assert.equal(quantiteIncertaine(van), true);
  assert.equal(quantiteIncertaine(base), false);
});

test("4. sans date ni période, la demande ne dit pas que la date est passée", async () => {
  const { alertesDeDate } = await charge("tarif-infos-calc.mjs");
  const offre = { genre: "prestation", source: { prix_vente: 100, details: {} } };
  assert.deepEqual(alertesDeDate({ date: "", offre, aujourdhui: "2026-12-14" }), ["Date à préciser."]);
  assert.deepEqual(alertesDeDate({ date: "", offre: null, aujourdhui: "2026-12-14" }), ["Date à préciser."]);
  assert.deepEqual(alertesDeDate({ date: "2026-12-01", offre, aujourdhui: "2026-12-14" }), ["La date du service est passée."]);
  // Une date passée dans une période garde les deux alertes.
  assert.equal(alertesDeDate({ date: "2025-12-20", offre: { genre: "prestation", source: TOUR }, aujourdhui: "2026-12-14" }).length, 2);
});

test("5. Assistant : prix, net, marge et options à la date demandée", async () => {
  const { executer, memoDepuis } = await import("../supabase/functions/agent/outils.js");
  const P = "a1000000-0000-4000-8000-000000000001";
  const PA = "aaaaaaaa-0000-4000-8000-000000000001";
  // La fonction lit les périodes en colonnes.
  const donnees = {
    partenaires: [{ id: PA, nom: "Bateau Exemple", actif: true, regles: {} }],
    partenaires_prives: [],
    prestations: [
      { id: P, famille: "excursion", groupe: "Lac", libelle: "Tour du lac", unite: "pp", prix_vente: 1500, partenaire_id: PA, actif: true, saisons: [FETES] },
      { id: "a2000000-0000-4000-8000-000000000002", famille: "autre", groupe: "", libelle: "Repas", unite: "pp", prix_vente: 200, partenaire_id: PA, actif: true, option_de: [P], saisons: [{ ...FETES, prix: 300 }] },
    ],
    prestations_nets: [{ prestation_id: P, net: 800, saisons: [{ id: "f", net: 1200 }] }],
    trajets: [],
    trajets_nets: [],
  };
  const ctx = { permissions: ["partenaires.lire", "partenaires.nets"], charger: async (n) => donnees[n] || [], reglages: {} };
  const lire = async (e) => (await executer("chercher_catalogue", { recherche: "tour du lac", famille: "tout", ...e }, ctx, memoDepuis([], {}))).contenu.lignes[0];
  const fetes = await lire({ date: "2026-12-20", personnes: 2 });
  assert.deepEqual([fetes.prix_vente, fetes.prix_habituel, fetes.net, fetes.marge], [2000, 1500, 1200, 800]);
  assert.deepEqual([fetes.options[0].prix_vente, fetes.options[0].periodes[0].prix], [300, 300]);
  const sans = await lire({ date: "", personnes: 0 });
  assert.deepEqual([sans.prix_vente, sans.net, sans.marge], [1500, 800, 700]);
});

test("5. Assistant : lire_donnees dit les nets par période à qui les voit", async () => {
  const { TABLES, SELECTS } = await import("../supabase/functions/agent/lecture.js");
  assert.match(SELECTS.prestations_nets, /saisons:details->saisons/);
  const col = TABLES.prestations.colonnes.net_periodes;
  assert.equal(col.classe, "net");
});

test("6. une période annuelle de plus de six mois est signalée", async () => {
  const { periodeTropLongue } = await charge("tarif-infos-calc.mjs");
  assert.equal(periodeTropLongue({ du: "04-30", au: "04-01", annuel: true }), true, "30.04 au 01.04 : onze mois");
  assert.equal(periodeTropLongue({ du: "05-01", au: "10-31", annuel: true }), false);
  assert.equal(periodeTropLongue({ du: "11-01", au: "04-30", annuel: true }), false);
  assert.equal(periodeTropLongue({ du: "2026-01-01", au: "2026-12-31", annuel: false }), false);
});

test("4. éditeur : le net d'un service payé ne bouge pas, sinon la date de la réservation passe avant celle de la ligne", async () => {
  const { redaterLignes } = await charge("redatage-calc.mjs");
  const dater = (service) => {
    const lignes = [ligne()];
    const avant = lignes.map((l) => ({ ...l }));
    lignes[0].date_service = "2026-12-20";
    redaterLignes(avant, lignes, { prestations: [TOUR], netDe, serviceDe: () => service });
    return lignes[0];
  };
  assert.deepEqual([dater({ paye: true, date: "2026-10-15" }).net, dater({ paye: true, date: "" }).net], [800, 800]);
  assert.equal(dater({ paye: false, date: "2026-10-15" }).net, 800, "la réservation reste au 15.10");
  assert.equal(dater({ paye: false, date: "2026-10-15" }).unite, 2000, "le prix de vente suit la ligne");
  assert.equal(dater({ paye: false, date: "" }).net, 1200);
  assert.equal(dater(null).net, 1200);
  // La quantité change le palier : le net d'un service non payé suit, à la date de la réservation.
  const lignes = [ligne({ qte: 2 })];
  const avant = lignes.map((l) => ({ ...l }));
  lignes[0].qte = 6;
  redaterLignes(avant, lignes, { prestations: [TOUR], netDe, serviceDe: () => ({ paye: true, date: "2026-10-15" }) });
  assert.deepEqual([lignes[0].unite, lignes[0].net], [1100, 800]);
});

test("6. un tarif sans prix habituel qui sort de sa période garde le prix de la ligne", async () => {
  const { redaterLignes } = await charge("redatage-calc.mjs");
  const tarif = { ...TOUR, prix_vente: null, details: { saisons: [FETES] } };
  const lignes = [ligne({ date_service: "2026-12-20", unite: 2000, net: 1200 })];
  const avant = lignes.map((l) => ({ ...l }));
  lignes[0].date_service = "2027-02-10";
  const [fait] = redaterLignes(avant, lignes, { prestations: [tarif], netDe });
  assert.equal(lignes[0].unite, 2000);
  assert.equal(fait.garde, true, "l'écran le signale");
});

test("4. le net laissé à la réservation suit quand elle prend la date de la ligne", async () => {
  const { suivreNetsReservation } = await charge("nets-base-local.mjs");
  const l = ligne({ date_service: "2026-12-20", unite: 2000 });
  const db = { prestations: [TOUR], prestations_nets: [NET], reservations_nets: [], documents: [{ dossier_id: "d", entite_id: "e", type: "facture", contenu: { lignes: [l] } }] };
  assert.equal(suivreNetsReservation(resa(), resa({ date_service: "2026-12-20" }), db), true);
  assert.equal(db.documents[0].contenu.lignes[0].net, 1200);
});
