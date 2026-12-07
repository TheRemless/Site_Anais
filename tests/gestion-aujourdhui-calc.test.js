// tests/gestion-aujourdhui-calc.test.js : l'écran Aujourd'hui refait (06.12.2026). Journée en créneaux, passé replié, bande des sept jours,
// « Préparé pour vous » et groupes de « À faire ». Logique dans src/gestion/js/aujourdhui-calc.mjs. Noms inventés : le dépôt est public.
const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../src/gestion/js/aujourdhui-calc.mjs");
const AJD = "2026-12-06";
const resa = (id, x = {}) => ({ id, dossier_id: `d-${id}`, date_service: AJD, heure_pickup: "09:00", statut: "confirme", libelle: `Service ${id}`, ...x });
const min = (h, m = 0) => h * 60 + m;

test("jourChoisi : un jour de la semaine ou « semaine », sinon aujourd'hui (un choix d'hier ne reste pas)", async () => {
  const { jourChoisi } = await load();
  assert.equal(jourChoisi(null, AJD), AJD);
  assert.equal(jourChoisi("2026-12-08", AJD), "2026-12-08");
  assert.equal(jourChoisi("2026-12-12", AJD), "2026-12-12");
  assert.equal(jourChoisi("2026-12-13", AJD), AJD, "le huitième jour n'est pas dans la bande");
  assert.equal(jourChoisi("2026-12-05", AJD), AJD, "hier n'est plus dans la bande");
  assert.equal(jourChoisi("semaine", AJD), "semaine");
  assert.equal(jourChoisi("n'importe quoi", AJD), AJD);
});

test("semaine : sept jours, aujourd'hui en tête, y compris à cheval sur deux mois et sur l'année", async () => {
  const { semaine } = await load();
  assert.deepEqual(semaine("2026-12-29"), ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"]);
});

test("servicesDuJour : trié par heure vraie, annulés gardés et marqués, frais de parc écartés, jour sans départ vide", async () => {
  const { servicesDuJour } = await load();
  const rs = [
    resa("a", { heure_pickup: "10:30" }),
    resa("b", { heure_pickup: "8h" }),
    resa("c", { heure_pickup: "" }),
    resa("d", { statut: "annule", heure_pickup: "07:00" }),
    resa("e", { dossier_id: "d-annule", heure_pickup: "09:00" }),
    resa("parc", { libelle: "Frais de parc", partenaire_id: null, heure_pickup: "" }),
    resa("autre", { date_service: "2026-12-07" }),
  ];
  const l = servicesDuJour(rs, AJD, { ecartes: new Set(["d-annule"]) });
  assert.deepEqual(l.map((x) => x.r.id), ["d", "b", "e", "a", "c"]);
  assert.deepEqual(l.map((x) => x.annule), [true, false, true, false, false]);
  assert.deepEqual(servicesDuJour(rs, "2026-12-20"), [], "un jour sans départ");
  assert.equal(servicesDuJour([], AJD).length, 0);
});

test("marquerJournee : le passé, le prochain départ, rien de tel un autre jour ; un service sans heure n'est ni passé ni prochain", async () => {
  const { servicesDuJour, marquerJournee } = await load();
  const rs = [resa("a", { heure_pickup: "08:00" }), resa("b", { heure_pickup: "10:30" }), resa("c", { heure_pickup: "10:30" }), resa("d", { heure_pickup: "15:00" }), resa("e", { heure_pickup: "" }), resa("f", { heure_pickup: "11:00", statut: "annule" })];
  const items = servicesDuJour(rs, AJD);
  const m = marquerJournee(items, { jour: AJD, ajd: AJD, minutesMaintenant: min(9, 50) });
  assert.deepEqual(m.filter((x) => x.passe).map((x) => x.r.id), ["a"]);
  assert.deepEqual(m.filter((x) => x.prochain).map((x) => x.r.id), ["b"], "un seul prochain, le premier non annulé à venir");
  const demain = marquerJournee(servicesDuJour([resa("z", { date_service: "2026-12-07" })], "2026-12-07"), { jour: "2026-12-07", ajd: AJD, minutesMaintenant: min(23) });
  assert.ok(demain.every((x) => !x.passe && !x.prochain), "un autre jour : ni passé, ni prochain");
  const finie = marquerJournee(items, { jour: AJD, ajd: AJD, minutesMaintenant: min(23, 59) });
  assert.ok(!finie.some((x) => x.prochain), "journée finie : plus de prochain");
  const pile = marquerJournee(items, { jour: AJD, ajd: AJD, minutesMaintenant: min(10, 30) });
  assert.deepEqual(pile.filter((x) => x.passe).map((x) => x.r.id), ["a", "b", "c"], "à l'heure pile, le départ est parti");
});

test("creneaux : deux départs à la même heure sous une seule heure, « proche » sur celui du prochain", async () => {
  const { servicesDuJour, marquerJournee, creneaux } = await load();
  const rs = [resa("a", { heure_pickup: "08:00" }), resa("b", { heure_pickup: "10:30" }), resa("c", { heure_pickup: "10:30" })];
  const c = creneaux(marquerJournee(servicesDuJour(rs, AJD), { jour: AJD, ajd: AJD, minutesMaintenant: min(9) }));
  assert.equal(c.length, 2);
  assert.deepEqual(c.map((g) => [g.heure, g.items.length, g.passe, g.proche]), [["08:00", 1, true, false], ["10:30", 2, false, true]]);
});

test("resumeJour : départs et annulés comptés à part", async () => {
  const { servicesDuJour, resumeJour } = await load();
  const l = servicesDuJour([resa("a"), resa("b", { statut: "annule" }), resa("c", { statut: "annule" })], AJD);
  assert.deepEqual(resumeJour(l), { departs: 1, annules: 2 });
});

test("dans : minutes, puis heures et minutes ; jamais négatif", async () => {
  const { dans } = await load();
  assert.deepEqual(dans(min(10, 30), min(9, 50)), { h: 0, min: 40 });
  assert.deepEqual(dans(min(10, 30), min(9, 15)), { h: 1, min: 15 });
  assert.deepEqual(dans(min(12), min(10)), { h: 2, min: 0 });
  assert.deepEqual(dans(min(8), min(9)), { h: 0, min: 0 });
});

test("repliPasses : combien de passés, combien à encaisser, un dossier compté une fois, annulés exclus, rien sans le droit", async () => {
  const { servicesDuJour, marquerJournee, repliPasses } = await load();
  const rs = [resa("a", { heure_pickup: "07:00", dossier_id: "d1" }), resa("b", { heure_pickup: "07:30", dossier_id: "d1" }), resa("c", { heure_pickup: "08:00", dossier_id: "d2" }), resa("d", { heure_pickup: "08:30", dossier_id: "d3", statut: "annule" }), resa("e", { heure_pickup: "14:00", dossier_id: "d4" })];
  const m = marquerJournee(servicesDuJour(rs, AJD), { jour: AJD, ajd: AJD, minutesMaintenant: min(12) });
  const reste = { d1: { reste: 1500, devise: "THB" }, d2: { reste: 0, devise: "THB" }, d3: { reste: 900, devise: "THB" }, d4: { reste: 400, devise: "THB" } };
  const p = repliPasses(m, (id) => reste[id] || null);
  assert.equal(p.n, 4);
  assert.equal(p.nActifs, 3);
  assert.deepEqual(p.dus, [{ dossierId: "d1", reste: 1500, devise: "THB" }], "d1 une fois ; d2 soldé ; d3 annulé ; d4 pas encore passé");
  assert.deepEqual(repliPasses(m).dus, [], "sans le droit de voir l'argent : aucune somme");
});

test("bande : un compte par jour, sans les annulés ni les frais, et seulement les sept jours", async () => {
  const { bande } = await load();
  const rs = [resa("a"), resa("b"), resa("c", { statut: "annule" }), resa("d", { date_service: "2026-12-08" }), resa("e", { dossier_id: "d-an", date_service: "2026-12-08" }), resa("f", { date_service: "2026-12-30" }), resa("g", { date_service: "2026-12-05" })];
  const b = bande(rs, AJD, { ecartes: new Set(["d-an"]) });
  assert.equal(b.length, 7);
  assert.deepEqual(b.map((x) => x.n), [2, 0, 1, 0, 0, 0, 0]);
});

test("rappelsDeDemain : un client par dossier, éteint par la trace d'annonce, annulés et dossiers annulés exclus", async () => {
  const { rappelsDeDemain } = await load();
  const D = "2026-12-07";
  const rs = [
    resa("a", { date_service: D, dossier_id: "d1" }),
    resa("b", { date_service: D, dossier_id: "d1" }),
    resa("c", { date_service: D, dossier_id: "d2", details: { pickup_annonce: { le: "2026-12-06T10:00:00Z", par: "lien" } } }),
    resa("d", { date_service: D, dossier_id: "d3", statut: "annule" }),
    resa("e", { date_service: D, dossier_id: "d4" }),
    resa("f", { date_service: D, dossier_id: "d5", details: { pickup_annonce: { le: "x", par: "lien" } } }),
    resa("g", { date_service: D, dossier_id: "d5" }),
  ];
  const l = rappelsDeDemain(rs, D, { ecartes: new Set(["d4"]) });
  assert.deepEqual(l.map((x) => x.dossierId).sort(), ["d1", "d5"], "d5 : un service annoncé, un autre pas, le rappel reste à faire");
});

test("preparePourVous : rappels, vouchers, factures ; rien de vide ; Taxi seulement les confirmations", async () => {
  const { preparePourVous } = await load();
  assert.deepEqual(preparePourVous({}), []);
  const l = preparePourVous({ rappels: 4, vouchers: [{ dossierId: "d1" }, { dossierId: "d2" }], factures: [{ dossierId: "d3" }] });
  assert.deepEqual(l.map((x) => [x.cle, x.n, x.cible, x.un || null]), [["rappels", 4, "soir", null], ["vouchers", 2, "afaire", null], ["factures", 1, "afaire", "d3"]]);
  assert.deepEqual(preparePourVous({ taxi: true, confirmations: 3, rappels: 9, vouchers: [{}] }).map((x) => x.cle), ["confirmations"]);
  assert.deepEqual(preparePourVous({ taxi: true }), []);
  // Agence : les soldes en retard à relancer, vers « À faire ».
  assert.deepEqual(preparePourVous({ relances: 2 }).map((x) => [x.cle, x.n, x.cible]), [["relances", 2, "afaire"]]);
});

test("groupesAFaire : un groupe par geste, dans l'ordre d'une journée, un groupe vide n'existe pas", async () => {
  const { groupesAFaire } = await load();
  assert.deepEqual(groupesAFaire({}), []);
  const g = groupesAFaire({ encaissements: [1, 2, 3], vouchers: [1], commissions: [1, 2], remboursements: [] });
  assert.deepEqual(g.map((x) => [x.cle, x.items.length]), [["vouchers", 1], ["encaissements", 3], ["commissions", 2]]);
  // Les rappels avant le départ (deux prochaines heures) passent en tête : c'est le plus pressé.
  assert.deepEqual(groupesAFaire({ vouchers: [1], rappelsDepart: [1, 2] }).map((x) => x.cle), ["rappelsDepart", "vouchers"]);
});

test("encaissementsDus : un reste dont le premier service est aujourd'hui ou avant ; l'annulé, le soldé et le futur n'y sont pas", async () => {
  const { encaissementsDus, premiersJours } = await load();
  const rs = [
    resa("a", { dossier_id: "d1", date_service: "2026-12-04" }),
    resa("b", { dossier_id: "d1", date_service: "2026-12-09" }),
    resa("c", { dossier_id: "d2", date_service: AJD }),
    resa("d", { dossier_id: "d3", date_service: "2026-12-10" }),
    resa("e", { dossier_id: "d4", date_service: AJD }),
    resa("f", { dossier_id: "d5", date_service: AJD, statut: "annule" }),
  ];
  const premier = premiersJours(rs);
  const r = (id, reste, statut = "acompte") => ({ dossier: { id }, reste, statut });
  const l = encaissementsDus([r("d1", 800), r("d2", 2500), r("d3", 900), r("d4", 0), r("d5", 700), r("d6", 100), r("d2b", 50, "annule")], AJD, premier);
  assert.deepEqual(l.map((x) => x.resume.dossier.id), ["d1", "d2"], "d1 (4 déc.) avant d2 (aujourd'hui) ; d3 futur, d4 soldé, d5 sans service actif, d6 sans service");
});

test("remboursementsDus : ce que la base compte au-delà du dû", async () => {
  const { remboursementsDus } = await load();
  const l = remboursementsDus([{ dossier: { id: "a", a_rembourser: 1200 } }, { dossier: { id: "b", a_rembourser: 0 } }, { dossier: { id: "c" } }, { dossier: { id: "d", a_rembourser: "300" } }]);
  assert.deepEqual(l.map((x) => x.dossier.id), ["a", "d"]);
});

test("encaisseDuJour : les paiements du jour par devise, sans les remboursements ni les autres jours", async () => {
  const { encaisseDuJour } = await load();
  const ps = [{ date: AJD, montant: 1000, dossier_id: "a" }, { date: AJD, montant: 500, dossier_id: "a" }, { date: AJD, montant: -200, dossier_id: "a" }, { date: AJD, montant: 30, dossier_id: "b" }, { date: "2026-12-05", montant: 999, dossier_id: "a" }];
  const r = encaisseDuJour(ps, AJD, (id) => (id === "a" ? "THB" : "EUR"));
  assert.equal(r.n, 3);
  assert.deepEqual(r.sommes, [{ devise: "THB", montant: 1500 }, { devise: "EUR", montant: 30 }]);
  assert.deepEqual(encaisseDuJour([], AJD, () => "THB"), { n: 0, sommes: [] });
});

test("partenairesEchus : seulement les contrats terminés, pas ceux qui finissent bientôt", async () => {
  const { partenairesEchus } = await load();
  const s = partenairesEchus([{ partenaire: { id: "p1" }, passe: true }, { partenaire: { id: "p2" }, passe: false }]);
  assert.ok(s.has("p1") && !s.has("p2"));
  // La date de fin accompagne l'alerte du départ (« Contrat échu le 30 nov. »).
  assert.equal(partenairesEchus([{ partenaire: { id: "p1" }, passe: true, fin: "2026-11-30" }]).get("p1"), "2026-11-30");
  assert.equal(partenairesEchus(null).size, 0);
});
