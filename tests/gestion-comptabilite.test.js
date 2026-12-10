// Écran Comptabilité (03.12.2026) : qui le voit, ce que dit la clôture d'un mois, le passage « du service à la banque », et deux propriétés : chaque total
// égale celui de l'écran d'origine filtré sur la même entreprise, chaque écriture porte l'entreprise de sa ligne.
import { test } from "node:test";
import assert from "node:assert/strict";

const stock = new Map();
globalThis.localStorage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.location ??= { hash: "", search: "?demo", href: "http://x/gestion/?demo" };
globalThis.window ??= { addEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

const { ongletsDe, accesComptables, ongletsReunis } = await import("../src/gestion/js/comptabilite-acces.mjs");
const C = await import("../src/gestion/js/comptabilite-calc.mjs");
const { aRecevoirParPartenaire, sommeRestes } = await import("../src/gestion/js/encaisser-calc.mjs");
const { duParPartenaire } = await import("../src/gestion/js/operations-calc.mjs");
const { TOUTES_PERMISSIONS } = await import("../src/gestion/js/defauts.mjs");

const MOIS = "2026-11";
const AJD = "2026-12-03";
const BANQUE = ["banque"];
const r = (id, x = {}) => ({ id, entite_id: "S", dossier_id: `D-${id}`, partenaire_id: "P1", libelle: id, date_service: "2026-11-10", statut: "confirme", paye_sur_place: true, montant_vente: 1000, ...x });
const n = (id, x = {}) => ({ id: `N-${id}`, reservation_id: id, entite_id: "S", ...x });
const par = (nets) => {
  const m = new Map(nets.map((x) => [x.reservation_id, x]));
  return (x) => m.get(x.id) || null;
};
const services = (reservations, nets) => reservations.map((x) => ({ reservation: x, net: par(nets)(x), annule: x.statut === "annule" }));
const boucle = (x) => Math.round((x.prevu + x.postes.reduce((t, p) => t + p.montant, 0)) * 100) === Math.round(x.total * 100);

// ---- Qui voit quoi ------------------------------------------------------------------------------------------------------------------------
const ZTP = { reglages: { fonctionnement: "sur_mesure", devise: "CHF" }, options: BANQUE, voitTout: true };
const SECRET = { reglages: { fonctionnement: "excursions", devise: "THB", fiduciaire: { releves: true } }, options: BANQUE, voitTout: true };
const TAXI = { reglages: { fonctionnement: "taxi", devise: "THB", fiduciaire: { releves: true } }, options: BANQUE, voitTout: true };

test("une entreprise, trois entreprises : chacune n'a que ses onglets, Taxi n'a jamais la fiduciaire ni les relevés ni le dû", () => {
  const tous = { permissions: TOUTES_PERMISSIONS };
  assert.deepEqual(ongletsDe({ ...ZTP, ...tous }), ["banque", "encaisser"]);
  assert.deepEqual(ongletsDe({ ...SECRET, ...tous }), ["banque", "fiduciaire", "releves", "encaisser", "du"]);
  assert.deepEqual(ongletsDe({ ...TAXI, ...tous }), ["banque", "encaisser", "commissions"]);
  const acces = accesComptables([{ id: "Z", ...ZTP, ...tous }, { id: "S", ...SECRET, ...tous }, { id: "T", ...TAXI, ...tous }]);
  assert.deepEqual(acces.map((a) => a.id), ["Z", "S", "T"]);
  assert.deepEqual(ongletsReunis(acces), ["banque", "fiduciaire", "releves", "encaisser", "commissions", "du"]);
  assert.deepEqual(ongletsReunis(accesComptables([{ id: "Z", ...ZTP, ...tous }])), ["banque", "encaisser"]);
});

test("l'onglet Commissions : Taxi seulement, et seulement avec le droit de voir les nets", () => {
  const sansNets = TOUTES_PERMISSIONS.filter((p) => p !== "partenaires.nets");
  assert.ok(ongletsDe({ ...TAXI, permissions: TOUTES_PERMISSIONS }).includes("commissions"));
  assert.ok(!ongletsDe({ ...TAXI, permissions: sansNets }).includes("commissions"), "sans le droit des nets, ni onglet ni chiffre de commission");
  assert.ok(!ongletsDe({ ...SECRET, permissions: TOUTES_PERMISSIONS }).includes("commissions"), "les autres entreprises gardent À encaisser");
  assert.ok(!ongletsDe({ ...ZTP, permissions: TOUTES_PERMISSIONS }).includes("commissions"));
});

test("droits dans une seule entreprise, personne sans droit, module éteint, option absente, salaires seuls", () => {
  assert.deepEqual(accesComptables([{ id: "Z", ...ZTP, permissions: [] }, { id: "S", ...SECRET, permissions: ["fiduciaire.preparer"] }, { id: "T", ...TAXI, permissions: ["dossiers.lire", "clients.lire"] }]), [{ id: "S", onglets: ["fiduciaire"] }], "la personne qui prépare les factures n'a que cet onglet");
  assert.deepEqual(accesComptables([{ id: "Z", ...ZTP, permissions: ["dossiers.lire", "dossiers.ecrire", "partenaires.lire"] }]), [], "aucun droit comptable : pas d'entrée au menu");
  const lecture = ["banque.voir", "finances.voir", "partenaires.lire", "partenaires.nets", "fiduciaire.preparer", "fiduciaire.gerer"];
  assert.deepEqual(ongletsDe({ ...SECRET, permissions: lecture }), ["banque", "fiduciaire", "releves", "encaisser", "du"], "comptable en lecture : tous les onglets, sans « dossiers.ecrire » ni « banque.rapprocher » aucun geste");
  assert.ok(!ongletsDe({ ...SECRET, permissions: lecture, voitTout: false }).includes("releves"), "les relevés demandent de voir tous les dossiers, comme la base");
  assert.ok(!ongletsDe({ ...SECRET, options: [], permissions: lecture }).includes("banque"), "sans l'option Banque");
  const eteint = { ...SECRET, reglages: { ...SECRET.reglages, modules: { du: false }, fiduciaire: { actif: false, releves: true } }, permissions: lecture };
  assert.deepEqual(ongletsDe(eteint), ["banque", "encaisser"], "module Dû éteint et fiduciaire arrêtée");
  const paie = { ...ZTP, reglages: { ...ZTP.reglages, modules: { salaires: true } }, permissions: ["salaires.voir"] };
  assert.deepEqual(ongletsDe(paie), ["salaires"]);
  assert.deepEqual(accesComptables([{ id: "Z", ...paie }]), [], "les salaires ont leur propre entrée");
});

// ---- Les étapes -----------------------------------------------------------------------------------------------------------------------------
test("mois vide : rien n'est « à faire » ni « fait »", () => {
  const base = { reservations: [], netDe: () => null, mois: MOIS, devise: "THB" };
  for (const e of [C.etapeServices(base), C.etapeCommissions(base), C.etapeDu(base), C.etapeClients({ resumes: [], mois: MOIS, devise: "CHF" }), C.etapeFactures({ preparer: [], id: "S", mois: MOIS }), C.etapeEnvoi({ factures: [], id: "S", mois: MOIS }), C.etapeReleves({ releves: [] }), C.etapeSalaires({ employes: [], fiches: [], mois: MOIS })]) assert.equal(e.etat, "rien", e.cle);
  assert.deepEqual(C.duServiceALaBanque({ sens: "commission", mois: MOIS, services: [], parts: [] }).postes, []);
});

test("services sans prestataire, sans prix, sans net ; annulés écartés ; le net ne manque qu'à qui voit les nets", () => {
  const rs = [r("a", { partenaire_id: null }), r("b", { montant_vente: null }), r("c", { paye_sur_place: false }), r("d", { statut: "annule", partenaire_id: null }), r("e", { date_service: "2026-10-31", partenaire_id: null })];
  const e = C.etapeServices({ reservations: rs, netDe: () => null, mois: MOIS, voitNets: true });
  assert.deepEqual([e.etat, e.n, e.total], ["a_faire", 3, 3]);
  assert.deepEqual(e.lignes.map((l) => l.manques), [["prestataire"], ["prix"], ["net"]]);
  assert.equal(C.etapeServices({ reservations: [rs[2]], netDe: () => null, mois: MOIS, voitNets: false }).etat, "fait");
});

test("commissions et dû : jusqu'à la fin du mois, les mois d'avant compris et dits à part, les mois d'après jamais", () => {
  const rs = [r("a"), r("b", { date_service: "2026-10-05" }), r("c", { date_service: "2026-12-01" }), r("d", { paye_sur_place: false }), r("e", { paye_sur_place: false, date_service: "2026-09-02" })];
  const nets = par([n("a", { commission_prevue: 200, commission_recue: 50, commission_partielle_le: "2026-11-12" }), n("b", { commission_prevue: 100 }), n("c", { commission_prevue: 999 }), n("d", { net_prevu: 700, net_paye: 300, paye_le: "2026-11-11" }), n("e", { net_prevu: 60 })]);
  const c = C.etapeCommissions({ reservations: rs, netDe: nets, mois: MOIS, devise: "THB", ajd: AJD });
  assert.deepEqual([c.n, c.montants, c.montantsAvant], [2, [{ montant: 250, devise: "THB" }], [{ montant: 100, devise: "THB" }]], "commission partielle : le reste seul");
  const d = C.etapeDu({ reservations: rs, netDe: nets, mois: MOIS, devise: "THB" });
  assert.deepEqual([d.montants[0].montant, d.montantsAvant[0].montant], [460, 60], "net payé en partie");
});

test("factures : ce qui se crée, ce qui bloque, l'avoir ; les autres entreprises et les mois d'après n'y sont pas", () => {
  const l = (x) => ({ entite_id: "S", date_service: "2026-11-03", type: "facture", destinataire_nom: "P", destinataire_adresse: "A", montant: 100, devise: "THB", manque: [], ...x });
  const preparer = [l({}), l({ destinataire_adresse: "" }), l({ destinataire_nom: null }), l({ type: "avoir", montant: 30 }), l({ type: null, a_revoir: true, manque: ["partenaire_change"] }), l({ type: null, a_revoir: true, date_service: null, manque: ["service_supprime"] }), l({ entite_id: "T" }), l({ date_service: "2026-12-02" })];
  const e = C.etapeFactures({ preparer, id: "S", mois: MOIS });
  assert.deepEqual([e.n, e.pretes, e.bloquees], [6, 1, 5]);
  assert.deepEqual(e.lignes.map((x) => x.cause), [null, "sans_adresse", "sans_prestataire", "avoir", "partenaire_change", "service_supprime"]);
  assert.deepEqual(e.montants, [{ montant: 100, devise: "THB" }], "seules les factures prêtes comptent dans le montant");
  assert.equal(C.etapeFactures({ preparer, id: "S", mois: MOIS, responsable: false }).n, 3, "sans « gérer » : les factures seulement");
});

test("facture créée le mois suivant : elle compte pour le mois de son service", () => {
  const f = (id, x = {}) => ({ id, entite_id: "S", reservation_id: id, date_facture: "2026-12-02", montant: 10, devise: "THB", envoyee_le: null, ...x });
  const dates = { a: "2026-11-20", b: "2026-12-01", c: null };
  const e = (factures) => C.etapeEnvoi({ factures, id: "S", mois: MOIS, dateService: (id) => dates[id] });
  assert.deepEqual([e([f("a"), f("b"), f("c")]).n, e([f("a", { envoyee_le: "2026-12-03" })]).etat], [1, "fait"]);
  assert.equal(C.etapeEnvoi({ factures: [f("a")], id: "S", mois: "2026-12", dateService: (id) => dates[id] }).n, 1, "encore à envoyer : elle reste due le mois d'après");
});

test("banque : pas de relevé, relevé demandé avant la fin du mois, mois en cours, lecture en échec", () => {
  const compte = { id: "B", entite_id: "Z", devise: "THB" };
  const d = (imp, mouvements = []) => ({ imp, mouvements });
  const e = (x, ajd = AJD, mois = MOIS) => C.etapesCompte({ compte, d: x, mois, ajd }).map((y) => [y.cle, y.etat, y.n]);
  assert.deepEqual(e(d(null)), [["import", "a_faire", 1]]);
  assert.deepEqual(e(d(null), "2026-11-20"), [["import", "attente", 1]], "mois en cours : rien à reprocher");
  assert.deepEqual(e(d({ controles: [{ code: "mois_complet", etat: "alerte" }] }, [{ statut: "rapproche" }])), [["import", "a_faire", 1], ["expliquer", "fait", 0]]);
  assert.deepEqual(e(d({ controles: [] }, [{ statut: "propose" }, { statut: "a_expliquer" }, { statut: "ignore" }])), [["import", "fait", 0], ["expliquer", "a_faire", 2]]);
  assert.deepEqual(e(null), [["import", "illisible", 0]]);
  assert.equal(C.resteAFaire([{ etat: "illisible" }, { etat: "attente" }, { etat: "fait" }]).length, 1, "une lecture en échec n'est jamais « faite »");
});

test("salaires : un salarié en poste sans fiche émise pour le mois", () => {
  const employes = [{ id: 1, actif: true }, { id: 2, actif: true }, { id: 3, actif: false }, { id: 4, actif: true, date_entree: "2026-12-01" }];
  const fiches = [{ employe_id: 1, periode: "2026-11-01", statut: "emise" }, { employe_id: 2, periode: "2026-11-01", statut: "annulee" }];
  const e = C.etapeSalaires({ employes, fiches, mois: MOIS });
  assert.deepEqual([e.n, e.total, e.lignes.map((x) => x.id)], [1, 2, [2]]);
});

// ---- Du service à la banque ---------------------------------------------------------------------------------------------------------------------
test("commissions : partielle, reçue le mois suivant, reçue d'avance, d'un autre mois, écart, annulée, sans date ; le compte tombe juste au centime", () => {
  const rs = [r("partielle"), r("apres"), r("avant"), r("autre", { date_service: "2026-09-01" }), r("plus"), r("annulee", { statut: "annule" }), r("sansdate"), r("rien"), r("chez-nous", { paye_sur_place: false })];
  const nets = [
    n("partielle", { commission_prevue: 100.1, commission_recue: 40.05, commission_partielle_le: "2026-11-15" }),
    n("apres", { commission_prevue: 200, commission_recue: 200, commission_recue_le: "2026-12-01" }),
    n("avant", { commission_prevue: 30, commission_recue: 30, commission_recue_le: "2026-10-30" }),
    n("autre", { commission_prevue: 70, commission_recue: 70, commission_recue_le: "2026-11-02" }),
    n("plus", { commission_prevue: 50, commission_recue: 45, commission_recue_le: "2026-11-20" }),
    n("annulee", { commission_prevue: 80, commission_recue: 20, commission_recue_le: "2026-11-21" }),
    n("sansdate", { commission_prevue: 10, commission_recue: 10 }),
    n("rien", { commission_prevue: 90 }),
    n("chez-nous", { net_prevu: 600 }),
  ];
  const x = C.duServiceALaBanque({ sens: "commission", mois: MOIS, services: services(rs, nets), parts: null });
  assert.equal(x.prevu, 480.1);
  assert.deepEqual(Object.fromEntries(x.postes.map((p) => [p.cle, p.montant])), { pas_encore: -150.05, ecarts: -5, annules: 20, avant: -30, apres: -200, sans_date: -10, autres_mois: 70 });
  assert.equal(x.total, 175.05);
  assert.ok(boucle(x));
  assert.equal(x.banque, null, "sans relevé importé, rien n'est comparé");
});

test("nets : payé en deux fois sur deux mois, payé en trop, payé sans net prévu", () => {
  const rs = ["deux", "trop", "sans"].map((id) => r(id, { paye_sur_place: false }));
  const nets = [
    n("deux", { net_prevu: 600, net_paye: 600, paye_le: "2026-12-02", paye_versements: [{ date: "2026-11-12", montant: 250, lot: "1" }, { date: "2026-12-02", montant: 350, lot: "2" }] }),
    n("trop", { net_prevu: 100, net_paye: 120, paye_le: "2026-11-30" }),
    n("sans", { net_prevu: null, net_paye: 40, paye_le: "2026-11-30" }),
  ];
  const x = C.duServiceALaBanque({ sens: "net", mois: MOIS, services: services(rs, nets), parts: [{ cible: "net", cible_id: "N-deux", montant: 250 }] });
  assert.deepEqual([x.prevu, x.total], [700, 410]);
  assert.deepEqual(Object.fromEntries(x.postes.map((p) => [p.cle, p.montant])), { ecarts: 60, apres: -350 });
  assert.ok(boucle(x));
  assert.deepEqual([x.banque, x.ecart, x.lignes.map((l) => [l.type, l.ecart])], [250, -160, [["pas_vu", -120], ["pas_vu", -40]]]);
});

test("banque : un mouvement couvre plusieurs services, un autre n'est pas noté, un montant diffère ; l'écart est la somme de ses lignes", () => {
  const rs = [r("a"), r("b"), r("c"), r("d", { date_service: "2026-10-01" })];
  const nets = [n("a", { commission_prevue: 100, commission_recue: 100, commission_recue_le: "2026-11-10" }), n("b", { commission_prevue: 60, commission_recue: 60, commission_recue_le: "2026-11-10" }), n("c", { commission_prevue: 225, commission_recue: 200, commission_recue_le: "2026-11-12" }), n("d", { commission_prevue: 80 })];
  const part = (id, montant, mouvement_id = "M1", cible = "commission") => ({ cible, cible_id: `N-${id}`, montant, mouvement_id });
  const x = C.duServiceALaBanque({ sens: "commission", mois: MOIS, services: services(rs, nets), parts: [part("a", 100), part("b", 60), part("c", 225, "M2"), part("d", 80, "M3"), part("a", 999, "M4", "net")] });
  assert.deepEqual([x.total, x.banque, x.ecart], [360, 465, 105]);
  assert.deepEqual(x.lignes.map((l) => [l.reservation.id, l.type, l.ecart]), [["d", "pas_note", 80], ["c", "different", 25]]);
  assert.equal(x.lignes.reduce((t, l) => t + l.ecart, 0), x.ecart);
});

test("au hasard : le passage tombe juste et l'écart est la somme de ses lignes, quels que soient les cas", () => {
  let graine = 7;
  const hasard = (k) => (graine = (graine * 1103515245 + 12345) % 2147483648) % k;
  const date = () => [null, "2026-09-30", "2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"][hasard(6)];
  const montant = () => [null, 0, 0.1, 33.33, 100, 250.05][hasard(6)];
  for (let essai = 0; essai < 300; essai++) {
    const rs = Array.from({ length: 12 }, (_, i) => r(`x${i}`, { date_service: date(), statut: hasard(5) ? "confirme" : "annule", paye_sur_place: !!hasard(2) }));
    const nets = rs.map((x) => { const recu = montant(); const le = date(); return n(x.id, { commission_prevue: montant(), commission_recue: recu, commission_recue_le: hasard(2) ? le : null, commission_partielle_le: le, net_prevu: montant(), net_paye: montant(), paye_le: date() }); });
    const parts = rs.filter(() => hasard(2)).map((x) => ({ cible: hasard(2) ? "net" : "commission", cible_id: `N-${x.id}`, montant: montant() || 1 }));
    for (const sens of ["commission", "net"]) {
      const x = C.duServiceALaBanque({ sens, mois: MOIS, services: services(rs, nets), parts });
      assert.ok(boucle(x), JSON.stringify(x));
      assert.equal(Math.round(x.lignes.reduce((t, l) => t + l.ecart * 100, 0)), Math.round(x.ecart * 100));
      for (const p of x.postes) assert.equal(Math.round(p.lignes.reduce((t, l) => t + l.signe * l.montant * 100, 0)), p.centimes);
    }
  }
});

// ---- Adresses ---------------------------------------------------------------------------------------------------------------------------------------
test("adresses : les nouvelles, les anciennes, un mois impossible", () => {
  const lu = (h) => { const { ancienne, mois, onglet, detail, entite } = C.lireAdresse(h); return [ancienne, mois, onglet, detail, entite]; };
  assert.deepEqual(lu("#/comptabilite"), [false, null, null, null, null]);
  assert.deepEqual(lu("#/comptabilite/2026-11/releves/nom%3AA%2FB?e=S"), [false, "2026-11", "releves", "nom:A/B", "S"]);
  assert.deepEqual(lu("#/comptabilite/2026-13"), [false, null, null, null, null]);
  assert.deepEqual(lu("#/banque?compte=1&mois=2026-10&vue=mois"), [true, "2026-10", "banque", null, null]);
  assert.deepEqual(lu("#/fiduciaire/releves/2026-10/P1"), [true, "2026-10", "releves", "P1", null]);
  for (const [h, o] of [["#/fiduciaire", "fiduciaire"], ["#/encaisser", "encaisser"], ["#/du", "du"]]) assert.deepEqual(lu(h), [true, null, o, null, null]);
  const a = C.adresseCompta({ mois: MOIS, onglet: "releves", detail: "nom:A/B", entite: "S", extra: { tout: 1, vide: "" } });
  assert.equal(a, "#/comptabilite/2026-11/releves/nom%3AA%2FB?e=S&tout=1");
  assert.deepEqual(lu(a), [false, MOIS, "releves", "nom:A/B", "S"]);
});

// ---- Sur la démo entière : trois entreprises, l'écran comme les écrans d'origine --------------------------------------------------------------------------
const { etat, recharger } = await import("../src/gestion/js/etat.mjs");
const { creer } = await import("../src/gestion/js/store-local.mjs");
const { contexteEntreprise, contexteDeLaLigne } = await import("../src/gestion/js/contexte-entreprise.mjs");
const { accesDeLaPersonne } = await import("../src/gestion/js/comptabilite-personne.mjs");
const D = await import("../src/gestion/js/comptabilite-donnees.mjs");
async function demo() {
  if (etat.brut) return;
  etat.store = await creer({});
  etat.session = await etat.store.session();
  await recharger();
}

test("propriété : chaque total du mois égale celui de l'écran d'origine filtré sur la même entreprise, dans la devise de l'entreprise", async () => {
  await demo();
  const ajd = new Date().toISOString().slice(0, 10);
  const mois = C.moisDe(new Date(Date.UTC(+ajd.slice(0, 4), +ajd.slice(5, 7) - 2, 1)).toISOString());
  const acces = accesDeLaPersonne();
  assert.equal(acces.length, 3);
  const d = await D.chargerMois({ acces, mois, ajd });
  const c = D.cloture(d);
  const dans = C.jusquA(mois);
  let vus = 0;
  for (const e of c.entreprises) {
    const db = { ...etat.brut, reservations: etat.brut.reservations.filter((x) => x.entite_id === e.id), dossiers: etat.brut.dossiers.filter((x) => x.entite_id === e.id) };
    const ecartees = new Set(db.dossiers.filter((x) => x.annule).map((x) => x.id));
    const netDe = (x) => etat.brut.reservations_nets.find((y) => y.reservation_id === x.id) || null;
    const de = (cle) => e.etapes.find((x) => x.cle === cle);
    for (const x of e.etapes) for (const m of x.montants) assert.ok(m.devise, `${x.cle} : une devise par montant`);
    if (de("commissions")) (vus++, assert.equal(de("commissions").montants[0].montant, sommeRestes(aRecevoirParPartenaire(db.reservations.filter((x) => dans(x.date_service)), netDe, { ecartees, ajd }).flatMap((p) => p.dossiers))));
    if (de("du")) (vus++, assert.equal(de("du").montants[0].montant, Math.round(duParPartenaire(db.reservations, netDe, ecartees).filter((g) => g.mois !== "sans-date" && g.mois <= mois).reduce((t, g) => t + g.reste, 0) * 100) / 100));
    if (de("factures")) (vus++, assert.equal(de("factures").n, (await etat.store.fiduciaireAPreparer()).filter((x) => x.entite_id === e.id && (!x.date_service || x.date_service.slice(0, 7) <= mois)).length));
    if (de("clients")) (vus++, assert.ok(de("clients").montants.every((m) => m.devise)));
  }
  assert.ok(vus >= 5, "des étapes ont été comparées");
  // Les sections « Toutes » sont la somme des sections par entreprise : rien n'est compté deux fois ni perdu.
  for (const e of c.entreprises) {
    const seule = D.cloture(await D.chargerMois({ acces: acces.filter((a) => a.id === e.id), mois, ajd })).entreprises[0];
    assert.deepEqual(seule.etapes.map((x) => [x.cle, x.etat, x.n, x.montants]), e.etapes.map((x) => [x.cle, x.etat, x.n, x.montants]), e.nom);
  }
  for (const g of D.recoupements(d, acces.map((a) => a.id))) {
    assert.ok(boucle(g.commission) && boucle(g.net), g.devise);
    for (const id of g.ids) assert.equal(contexteEntreprise(id).devise(), g.devise, "jamais deux devises dans un même tableau");
  }
  const taxi = c.entreprises.find((e) => contexteEntreprise(e.id).modeTaxi());
  assert.ok(taxi && !taxi.etapes.some((x) => ["factures", "envoi", "releves", "du"].includes(x.cle)), "Taxi : ni fiduciaire, ni relevé, ni dû");
});

test("deux comptes, deux devises, un compte rangé sous une autre entreprise : seul le compte de la devise compte, pour les services où qu'ils soient", async () => {
  await demo();
  const acces = accesDeLaPersonne();
  const [agence, excursions] = ["agence", "excursions"].map((s) => etat.brut.entites.find((e) => e.slug === s).id);
  const net = etat.brut.reservations_nets.find((x) => x.entite_id === excursions && Number(x.commission_recue) > 0);
  const compte = (id, devise) => ({ compte: { id, entite_id: agence, devise }, valeur: { imp: { controles: [] }, mouvements: [{ id: `m${id}`, montant: 40, statut: "rapproche" }, { id: `r${id}`, montant: -5, statut: "a_expliquer" }], rapprochements: [{ cible: "commission", cible_id: net.id, montant: 40, statut: "valide", mouvement_id: `m${id}` }, { cible: "commission", cible_id: net.id, montant: 7, statut: "propose", mouvement_id: `m${id}` }] } });
  const d = { ...(await D.chargerMois({ acces, mois: MOIS, ajd: AJD })), comptes: { valeur: [compte("1", "THB"), compte("2", "CHF")] } };
  const x = D.recoupements(d, acces.map((a) => a.id)).find((g) => g.devise === "THB");
  assert.deepEqual([x.comptes.map((c) => c.id), x.commission.banque, x.aExpliquer], [["1"], 40, { entrees: 0, sorties: 1 }], "le compte en francs ne s'additionne pas, la proposition non validée non plus");
  // Les étapes du compte se lisent sous l'entreprise qui le porte, et nulle part ailleurs.
  const c = D.cloture(d);
  assert.deepEqual(c.entreprises.map((e) => e.etapes.filter((y) => y.compte).length), [4, 0, 0]);
  // Sans droit sur la banque, pas de comparaison ; avec une seule entreprise filtrée, les parts des autres ne comptent pas.
  assert.deepEqual(D.recoupements(d, [agence]), [], "l'agence n'a ni commission ni net");
});

test("propriété : une écriture porte l'entreprise de sa ligne, même quand le menu en montre une autre", async () => {
  await demo();
  const autre = etat.brut.entites.find((e) => e.slug === "excursions");
  assert.notEqual(etat.entiteId, autre.id, "le menu est sur l'agence");
  const menu = etat.entiteId;
  const cx = contexteEntreprise(autre.id);
  assert.equal(cx.devise(), "THB");
  assert.match(cx.prix(1200), /THB/);
  assert.notEqual(etat.db.reglages.devise, "THB");
  const avecNet = cx.db.reservations.find((x) => cx.netReservation(x));
  assert.equal(contexteDeLaLigne(avecNet).id, autre.id);
  await cx.enregistrerLie("reservations_nets", "reservation_id", avecNet.id, { commission_recue: 12 });
  assert.equal(etat.brut.reservations_nets.filter((x) => x.reservation_id === avecNet.id).length, 1);
  assert.equal(etat.brut.reservations_nets.find((x) => x.reservation_id === avecNet.id).entite_id, autre.id);
  assert.equal(cx.netReservation(avecNet).commission_recue, 12, "le contexte gardé par une fenêtre ouverte lit ce qui vient d'être écrit");
  const sansNet = { ...avecNet, id: crypto.randomUUID() };
  await cx.inserer("reservations", { ...sansNet, entite_id: undefined });
  const creee = etat.brut.reservations.find((x) => x.id === sansNet.id);
  assert.equal(creee.entite_id, autre.id, "une ligne neuve aussi, sans entreprise dans ses valeurs");
  await cx.enregistrerLie("reservations_nets", "reservation_id", sansNet.id, { commission_prevue: 5 });
  assert.equal(etat.brut.reservations_nets.find((x) => x.reservation_id === sansNet.id).entite_id, autre.id);
  const reglages = structuredClone(etat.brut.reglages[menu]);
  await cx.enregistrerReglages({ ...structuredClone(cx.reglages()), fiduciaire: { actif: true, releves: false } });
  assert.equal(etat.brut.reglages[autre.id].fiduciaire.releves, false);
  assert.deepEqual(etat.brut.reglages[menu], reglages, "les réglages de l'entreprise du menu n'ont pas bougé");
  assert.equal(etat.entiteId, menu, "le menu n'a pas changé");
  assert.equal(etat.db.reglages.devise, "CHF");
});

test("factures : deux motifs au plus à l'écran, le reste se déplie, et un service déjà facturé ne se lit pas comme une attente", async () => {
  const { precisions, motifsReplies } = await import("../src/gestion/js/comptabilite-textes.mjs");
  const causes = [...Array(3).fill("sans_adresse"), "sans_prestataire", "sans_prestataire", "client_non_solde", null];
  const e = { cle: "factures", etat: "a_faire", lignes: causes.map((cause) => ({ cause })), attente: [{ code: "prestataire_partiel", n: 1 }, { code: "client_non_solde", n: 2 }] };
  assert.deepEqual(precisions(e), ["Bloquées : 3 sans l'adresse du prestataire, 2 sans prestataire"]);
  assert.deepEqual(motifsReplies(e), ["1 déjà facturé, à revoir (le client n'a pas encore tout payé)", "2 attendent le paiement du client", "1 avec un prestataire payé en partie"]);
  assert.deepEqual([motifsReplies({ ...e, etat: "fait" }), motifsReplies({ ...e, cle: "envoi" })], [[], []]);
});

// ---- Relectures de la PR 472 (03.12.2026) ------------------------------------------------------------------------------------------------------------
test("banque : une lecture en échec n'est jamais « pas importé », un compte qui manque rend la différence provisoire, sans Banque rien ne se dit", async () => {
  await demo();
  const acces = accesDeLaPersonne();
  const ids = acces.map((a) => a.id);
  const excursions = etat.brut.entites.find((e) => e.slug === "excursions").id;
  const base = await D.chargerMois({ acces, mois: MOIS, ajd: AJD });
  const compte = (id, x, devise = "THB") => ({ compte: { id, entite_id: ids[0], devise, libelle: id }, valeur: { imp: { controles: [] }, mouvements: [], rapprochements: [] }, erreur: null, ...x });
  const lu = (comptes, x = {}) => {
    const g = D.recoupements({ ...base, banque: true, comptes: { valeur: comptes }, ...x }, ids).find((y) => y.devise === "THB");
    return [g.banque, g.manquants.map((m) => `${m.compte.id} ${m.pourquoi}`), g.commission.banque === null];
  };
  const echec = { valeur: null, erreur: "Failed to fetch" };
  const absent = { valeur: { imp: null, mouvements: [], rapprochements: [] } };
  assert.deepEqual(lu([compte("A", echec)]), ["illisible", ["A illisible"], true]);
  assert.deepEqual(lu([compte("A", absent)]), ["absente", ["A absent"], true]);
  assert.deepEqual(lu([compte("A", absent), compte("B", echec)]), ["illisible", ["A absent", "B illisible"], true], "on ne sait pas tout : on ne dit pas « pas importé »");
  assert.deepEqual(lu([compte("A", {}), compte("B", absent)]), ["lue", ["B absent"], false]);
  assert.deepEqual(lu([compte("A", {}), compte("B", echec)]), ["lue", ["B illisible"], false]);
  assert.deepEqual(lu([compte("A", { valeur: { imp: { controles: [{ code: "mois_complet", etat: "alerte" }] }, mouvements: [], rapprochements: [] } })]), ["lue", ["A partiel"], false]);
  assert.deepEqual(lu([compte("A", {}), compte("F", absent, "CHF")]), ["lue", [], false], "un compte d'une autre devise ne manque pas");
  assert.deepEqual(lu([compte("F", {}, "CHF")]), ["sans_compte", [], true]);
  assert.deepEqual(lu([], { comptes: { valeur: null, erreur: "Failed to fetch" } }), ["illisible", [], true]);
  assert.deepEqual(lu([], { banque: false }), ["sans", [], true]);
  // L'entreprise filtrée n'a pas la Banque, la personne l'a ailleurs : les comptes se lisent quand même.
  const seule = acces.filter((a) => a.id === excursions).map((a) => ({ ...a, onglets: a.onglets.filter((o) => o !== "banque") }));
  assert.ok((await D.chargerMois({ acces: seule, mois: MOIS, ajd: AJD, banque: true })).comptes.valeur.length, "lus selon la personne");
  assert.deepEqual((await D.chargerMois({ acces: seule, mois: MOIS, ajd: AJD })).comptes.valeur, []);
  // Sans aucun droit Banque alors que le module est allumé, rien n'est vérifiable : jamais « aucun compte caché » (R477-04).
  assert.equal((await D.chargerMois({ acces: seule, mois: MOIS, ajd: AJD })).cachees, null);
  // Une part validée sur un service supprimé depuis reste comptée, et se montre à part ; celle d'une entreprise qu'on ne regarde pas, non.
  const part = (id, entite, montant) => ({ id, mouvement_id: id, statut: "valide", cible: "commission", cible_id: `disparue-${id}`, cible_entite_id: entite, montant });
  const g = D.recoupements({ ...base, banque: true, comptes: { valeur: [compte("A", { valeur: { imp: { controles: [] }, mouvements: [], rapprochements: [part("1", excursions, 1200), part("2", "ailleurs", 70)] } })] } }, ids).find((y) => y.devise === "THB");
  assert.equal(g.commission.banque, 1200);
  assert.deepEqual(g.commission.lignes.filter((l) => !l.reservation).map((l) => [l.type, l.banque]), [["pas_note", 1200]]);
});

test("sorties de la banque illisibles : l'étape Dû le dit, au lieu de montrer un partenaire déjà payé", async () => {
  await demo();
  const acces = accesDeLaPersonne();
  const base = await D.chargerMois({ acces, mois: MOIS, ajd: AJD });
  const excursions = etat.brut.entites.find((e) => e.slug === "excursions").id;
  const du = (d) => D.cloture(d).entreprises.find((e) => e.id === excursions).etapes.find((x) => x.cle === "du");
  assert.notEqual(du(base).etat, "illisible");
  assert.equal(du({ ...base, sortis: new Map([[excursions, { valeur: null, erreur: "coupure" }]]) }).etat, "illisible");
});

test("sans date : ce qui attend de l'argent se rappelle chaque mois, un devis en cours non", () => {
  const reservations = [r("a", { date_service: null }), r("b", { date_service: null }), r("c", { date_service: null, paye_sur_place: false }), r("d", { date_service: null, paye_sur_place: false }), r("e", { date_service: null, statut: "annule" }), r("f")];
  const nets = [n("a", { commission_prevue: 400 }), n("b", { commission_prevue: 400, commission_recue: 400, commission_recue_le: "2026-11-02" }), n("c", { net_prevu: 900, net_paye: 300 }), n("d"), n("e", { commission_prevue: 400 }), n("f", { commission_prevue: 400 })];
  const resumes = [{ statut: "accepte", reste: 500, dossier: { id: "X", date_depart: null } }, { statut: "brouillon", reste: 500, dossier: { id: "Y", date_depart: null } }, { statut: "acompte", reste: 500, dossier: { id: "Z", date_depart: "2026-12-01" } }, { statut: "acompte", reste: 500, depart: "2026-11-05", dossier: { id: "W", date_depart: null } }];
  const e = C.etapeSansDate({ reservations, netDe: par(nets), resumes, commissions: true, nets: true });
  assert.deepEqual([e.etat, e.lignes.map((l) => (l.reservation || l.dossier).id)], ["a_faire", ["a", "c", "X"]]);
  assert.deepEqual(C.etapeClients({ resumes, mois: MOIS, devise: "THB" }).lignes.map((l) => l.dossier.id), ["W"], "pas de date de départ mais un premier service en novembre : il compte en novembre");
  assert.equal(C.etapeSansDate({ reservations, netDe: par(nets) }).n, 0, "sans les droits sur ces montants, rien");
});

test("les nets d'un service se rangent dans l'entreprise du service, même si le menu a changé pendant l'enregistrement", async () => {
  await demo();
  const { enregistrerLie } = await import("../src/gestion/js/etat.mjs");
  const excursions = etat.brut.entites.find((e) => e.slug === "excursions").id;
  assert.notEqual(etat.entiteId, excursions);
  const avec = etat.brut.reservations.find((x) => x.entite_id === excursions && etat.brut.reservations_nets.some((y) => y.reservation_id === x.id));
  const nb = etat.brut.reservations_nets.length;
  const ligne = await enregistrerLie("reservations_nets", "reservation_id", avec.id, { net_prevu: 123 });
  assert.deepEqual([ligne.entite_id, etat.brut.reservations_nets.length], [excursions, nb], "la ligne existante, pas une seconde");
  const neuve = await etat.store.inserer("reservations", { ...avec, id: crypto.randomUUID(), entite_id: excursions, libelle: "Service neuf" });
  etat.brut.reservations.push(neuve);
  assert.equal((await enregistrerLie("reservations_nets", "reservation_id", neuve.id, { net_prevu: 5 })).entite_id, excursions);
});

// Les écrans montrés pour plusieurs entreprises à la fois ne lisent jamais « l'entreprise du menu ». Une autre PR peut en rajouter sans conflit Git : le bouton
// « Ouvrir le service » disparaissait ainsi pour une entreprise quand le menu était sur une autre. Règles durcies après RC-A20 (treize détournements passaient).
const DU_MENU = new Set(["peut", "reglages", "enregistrerReglages", "entiteActive", "netReservation", "nomPartenaire", "partenaireDe", "privePartenaire", "dossierDe", "clientDe", "modeExcursions", "modeTaxi", "voitNets", "moduleActif", "dossiersAnnules", "resumes", "resumeDossier", "netDe", "inserer", "enregistrerLie", "equipe"]);
function lecturesDuMenu(code) {
  const sans = code.replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "").replace(/"(?:[^"\\\n]|\\.)*"(?=\s*[,)\]])/g, '""');
  const vues = [];
  const noter = (quoi) => vues.push(quoi);
  for (const m of code.matchAll(/^import\s+([\s\S]*?)\s+from\s+"([^"]+)";/gm)) {
    const module = m[2].split("/").pop();
    if (!["etat.mjs", "prix.mjs", "mode-reglement.mjs", "calc.mjs"].includes(module)) continue;
    if (m[1].startsWith("*")) { noter(`import * de ${module}`); continue; }
    for (const x of m[1].replace(/[{}]/g, "").split(",").map((y) => y.trim().split(" as ")[0]).filter(Boolean)) if ((module === "etat.mjs" && DU_MENU.has(x)) || ["prix.mjs", "mode-reglement.mjs"].includes(module) || (module === "calc.mjs" && x === "formatMontant")) noter(`${x} de ${module}`);
  }
  const corps = sans.replace(/^import[\s\S]*?;$/gm, "");
  for (const m of corps.matchAll(/\betat\s*\??\.\s*(db|entiteId)\b/g)) noter(`etat.${m[1]}`);
  // « etat » passé ou défait en entier : ({ db }) => db)(etat), const { db } = etat, etat["db"].
  for (const _ of corps.matchAll(/(?<![.\w"'`-])etat\b(?!\s*(\??\.|:|["'`=-]|\w))/g)) noter("etat en entier");
  // L'entreprise active n'est permise que comme valeur par défaut d'un paramètre.
  for (const m of corps.matchAll(/(.{0,40})\bcontexteEntreprise\(\s*\)(.?)/g)) if (!/(\bcx|\}) = $/.test(m[1]) || !/[,)} ]/.test(m[2])) noter("contexteEntreprise()");
  return vues;
}
// Ce qui reste permis, compté, et pourquoi. Une lecture de plus fait échouer l'essai.
const PERMIS = {
  "encaisser-commissions": ["etat.entiteId"], // hors de la Comptabilité, l'écran seul se sait périmé quand le menu change
  banque: Array(6).fill("etat.entiteId"), // toutes derrière « integre ? … : » ou « !integre && » : l'écran Banque ouvert seul, sous l'entreprise du menu
  comptabilite: ["etat.entiteId"], // Argent suit l'entreprise du menu (maquette D, 07.12.2026) : lue une fois, puis passée aux vues
  "fiduciaire-pdf": ["etat.db", "etat.entiteId"], // ouvrir l'aperçu d'une facture sans émetteur figé : repli sur les réglages de l'organisation, puis le masque du numéro
  // L'aperçu du prix, le rattachement d'une course et les dates du dossier passent par l'entreprise de la ligne ; le reste ne s'ouvre que depuis la fiche du service.
  "suivi-facture": ["contexteEntreprise()", "etat.db", "etat.db", "etat.db", "formatMontant de calc.mjs", "inserer de etat.mjs", "modeExcursions de etat.mjs", "modeTaxi de etat.mjs", "nomPartenaire de etat.mjs", "peut de etat.mjs", "reglages de etat.mjs"],
};
const SURVEILLEES = ["fiduciaire", "fiduciaire-actions", "comptabilite-questions", "releves", "encaisser", "encaisser-commissions", "du", "paiement-partenaire", "recalcul-commission", "releves-changements", "comptabilite-mois", "comptabilite-noms", "comptabilite-gestes", "banque", "comptabilite", "fiduciaire-pdf", "suivi-facture"];
test("aucune lecture de l'entreprise du menu dans les vues de la Comptabilité", async () => {
  const { readFileSync } = await import("node:fs");
  for (const nom of SURVEILLEES) {
    const code = readFileSync(new URL(`../src/gestion/js/views/${nom}.mjs`, import.meta.url), "utf8");
    assert.deepEqual(lecturesDuMenu(code).sort(), [...(PERMIS[nom] || [])].sort(), `${nom}.mjs lit l'entreprise du menu : passer par cx ou contexteDeLaLigne`);
  }
  // L'essai lui-même : les quinze détournements de la relecture.
  for (const faute of ["const x = etat.db.a;", "const x = etat?.db;", "const x = (({ db }) => db)(etat);", "const { db } = etat;", "const cx = contexteEntreprise();", "vue(contexteEntreprise());", "const e = etat.entiteId;", 'import * as E from "../etat.mjs";', 'import { netReservation as n } from "../etat.mjs";', 'import { inserer } from "../etat.mjs";', 'import { prix } from "./prix.mjs";', 'import { voitNets } from "./prix.mjs";', 'import { formatMontant } from "../calc.mjs";', 'import { regleCommissionDe } from "../mode-reglement.mjs";', "f({ cx: contexteEntreprise() });"]) assert.ok(lecturesDuMenu(faute).length, faute);
  for (const bon of ["export function v({ cx = contexteEntreprise(), integre = null } = {}) {}", "const p = (m, { prix } = contexteEntreprise()) => prix(m);", "etat.store.lire();", "const e = libelleEtat(r); // etat", "etatEcran.db = 1;", "const r = { etat: 1 }; if (l.etat === 2) x();"]) assert.deepEqual(lecturesDuMenu(bon), [], bon);
});

// ---- Seconde relecture de la PR 472 (RC-C01 à C08, RD-06, RC-A19) --------------------------------------------------------------------------------------
const { classeMoyen } = await import("../src/gestion/js/moyens-banque.mjs");
const COMPTES = [{ id: "B", devise: "THB", banque: "Krungthai", libelle: "Courant" }, { id: "W", devise: "THB", banque: "Wise" }];
const passage = (nets, parts, toutes = parts, sens = "commission") => {
  const rs = nets.map((x) => r(x.reservation_id, { paye_sur_place: sens === "commission" }));
  return C.duServiceALaBanque({ sens, mois: MOIS, services: services(rs, nets), parts: parts.map(([id, montant]) => ({ cible: sens, cible_id: `N-${id}`, montant })), toutes: new Map(toutes.map(([id, montant]) => [`${sens}:N-${id}`, montant * 100])), classe: (m) => classeMoyen(m, "THB", COMPTES) });
};
const recue = (id, montant, le, moyen = "virement", x = {}) => n(id, { commission_prevue: montant, commission_recue: montant, commission_recue_le: le, commission_recue_moyen: moyen, ...x });
const aPart = (x) => Object.fromEntries(x.apart.map((p) => [p.cle, p.montant]));
const tombeJuste = (x) => Math.round(x.total * 100) + x.apart.reduce((t, p) => t + Math.round(p.montant * 100), 0) === Math.round(x.aRetrouver * 100) && Math.round((x.banque - x.aRetrouver) * 100) === Math.round(x.ecart * 100);

test("passage à la banque : les espèces et le moyen vide sont à part, la différence peut tomber à zéro (RC-C01)", () => {
  assert.deepEqual(["especes", "carte", "autre", "virement", "@banque", "wise", "", null].map((m) => classeMoyen(m, "THB", COMPTES)), ["hors", "hors", "hors", "banque", "banque", "banque", "sans", "sans"]);
  assert.equal(classeMoyen("wise", "THB", COMPTES.slice(0, 1)), "hors", "pas de compte Wise suivi : rien à y chercher");
  const x = passage([recue("cash", 500, "2026-11-04", "especes"), recue("vide", 70, "2026-11-05", ""), recue("ok", 600, "2026-11-06")], [["ok", 600]]);
  assert.deepEqual([x.total, aPart(x), x.aRetrouver, x.banque, x.ecart, x.lignes], [1170, { hors: -500, sans: -70 }, 600, 600, 0, []]);
  const y = passage([recue("cash", 500, "2026-11-04", "especes")], [["cash", 500]]);
  assert.deepEqual([y.ecart, aPart(y)], [0, {}], "noté en espèces mais la banque le prouve : retrouvé");
});

test("passage à la banque : un virement du mois suivant, une commission en deux virements, un montant faux (RC-C02)", () => {
  const apres = passage([recue("a", 600, "2026-11-29")], [], [["a", 600]]);
  assert.deepEqual([apres.ecart, aPart(apres)], [0, { ailleurs: -600 }], "noté en novembre, passé en décembre");
  // 300 le 5 novembre, 300 le 2 décembre, une seule date gardée. Vu des deux mois.
  const deux = { commission_partielle_le: "2026-11-05" };
  const nov = passage([recue("d", 600, "2026-12-02", "virement", deux)], [["d", 300]], [["d", 600]]);
  assert.deepEqual([nov.total, nov.ecart, nov.lignes, aPart(nov)], [0, 0, [], { ailleurs: 300 }], "les deux versements sont en banque : rien à dire");
  const pasTout = passage([recue("d", 600, "2026-12-02", "virement", deux)], [["d", 300]], [["d", 300]]);
  assert.deepEqual([pasTout.ecart, pasTout.lignes, aPart(pasTout)], [0, [], { plusieurs: 300 }], "décembre pas importé : on ne conclut pas, et jamais « pas noté reçu »");
  const faux = passage([recue("f", 600, "2026-11-10")], [["f", 350]]);
  assert.deepEqual([faux.ecart, faux.lignes.map((l) => [l.type, l.manque])], [-250, [["different", 250]]]);
  assert.ok([apres, nov, pasTout, faux].every(tombeJuste));
  // Un net garde chaque versement : espèces d'un côté, virement de l'autre.
  const v = (date, montant, moyen) => ({ date, montant, moyen, lot: moyen });
  const net = passage([n("n", { net_prevu: 600, net_paye: 600, paye_le: "2026-11-20", paye_versements: [v("2026-11-10", 250, "especes"), v("2026-11-20", 350, "virement")] })], [["n", 350]], [["n", 350]], "net");
  assert.deepEqual([net.ecart, aPart(net), net.lignes], [0, { hors: -250 }, []]);
});

test("au hasard : total, lignes à part, banque et différence tombent juste au centime", () => {
  let g = 11;
  const h = (k) => { g = (g + 0x6d2b79f5) | 0; let t = Math.imul(g ^ (g >>> 15), 1 | g); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % k; };
  const jour = () => [null, "2026-10-31", "2026-11-01", "2026-11-28", "2026-12-02"][h(5)];
  const argent = () => [0.1, 33.33, 100, 250.05, 600][h(5)];
  for (let k = 0; k < 400; k++) for (const sens of ["commission", "net"]) {
    const nets = Array.from({ length: 8 }, (_, i) => {
      const m = argent();
      const moyen = ["virement", "especes", "", "wise"][h(4)];
      return sens === "commission" ? recue(`x${i}`, m, jour(), moyen, h(3) ? {} : { commission_partielle_le: jour() }) : n(`x${i}`, { net_prevu: m, net_paye: m, paye_le: jour(), paye_moyen: moyen });
    });
    const parts = nets.filter(() => h(2)).map((x) => [x.reservation_id, h(2) ? Number(x.commission_recue || x.net_paye) : argent()]);
    const toutes = parts.map(([id, m]) => [id, h(2) ? m : Math.round((m + argent()) * 100) / 100]);
    const x = passage(nets, parts, toutes, sens);
    assert.ok(tombeJuste(x), JSON.stringify([nets, parts, toutes, x]));
    assert.equal(Math.round(x.lignes.reduce((t, l) => t + l.ecart * 100, 0)), Math.round(x.ecart * 100));
  }
});

test("« Tout est fait » jamais au-dessus d'un montant introuvable ; non vérifiable quand un compte peut échapper à la personne (RC-C03, RD-06)", async () => {
  await demo();
  const acces = accesDeLaPersonne();
  const excursions = etat.brut.entites.find((e) => e.slug === "excursions").id;
  const base = await D.chargerMois({ acces, mois: MOIS, ajd: AJD });
  const compte = { compte: { id: "B", entite_id: acces[0].id, devise: "THB", libelle: "B" }, valeur: { imp: { controles: [] }, mouvements: [], rapprochements: [] }, erreur: null };
  const net = etat.brut.reservations_nets.find((x) => x.entite_id === excursions && Number(x.commission_recue) > 0 && etat.brut.reservations.some((y) => y.id === x.reservation_id && y.paye_sur_place));
  const garde = { ...net };
  const poser = (le, moyen = "virement") => Object.assign(net, { commission_recue_le: le, commission_partielle_le: null, commission_recue_moyen: moyen });
  const voir = (x = {}) => { const c = D.cloture({ ...base, banque: true, cachees: new Set(), parts: { valeur: [] }, comptes: { valeur: [compte] }, ...x }); const e = c.entreprises.find((y) => y.id === excursions); const i = e.etapes.find((y) => y.cle === "introuvables"); return { lignes: ((i || {}).lignes || []).map((l) => l.net.id), tard: c.plusTard, non: c.nonVerifiable }; };
  poser("2026-11-10");
  assert.ok(voir().lignes.includes(net.id));
  assert.ok(!voir({ parts: { valeur: [{ cible: "commission", cible_id: net.id, montant: net.commission_recue }] } }).lignes.includes(net.id), "prouvé par un autre relevé");
  poser("2026-11-10", "especes");
  assert.ok(!voir().lignes.includes(net.id), "des espèces ne se cherchent pas");
  poser("2026-11-10", "");
  assert.ok(voir().lignes.includes(net.id), "sans moyen de paiement : la personne doit dire lequel");
  poser("2026-11-28");
  assert.ok(!voir().lignes.includes(net.id) && voir().tard >= 1, "les quatre derniers jours attendent le relevé suivant");
  poser("2026-11-10");
  const aExpliquer = { ...compte, valeur: { ...compte.valeur, mouvements: [{ id: "m", montant: 5, statut: "a_expliquer" }] } };
  for (const [x, non, pourquoi] of [[{ cachees: null }, "droits", "on ne sait pas s'il existe un autre compte"], [{ cachees: new Set(["THB"]) }, "droits", "un compte en THB lui échappe"], [{ comptes: { valeur: [{ ...compte, valeur: null, erreur: "coupure" }] } }, "illisible", "lecture en échec"], [{ comptes: { valeur: [aExpliquer] } }, "lue", "des mouvements restent à expliquer"], [{ parts: { valeur: null, erreur: "coupure" } }, "illisible", "preuves illisibles"]])
    assert.deepEqual([voir(x).lignes, voir(x).non], [[], non], pourquoi);
  const g = D.recoupements({ ...base, banque: true, cachees: new Set(["THB"]), comptes: { valeur: [compte] } }, acces.map((a) => a.id)).find((y) => y.devise === "THB");
  assert.deepEqual([g.banque, g.commission.banque, g.commission.lignes], ["droits", null, []], "ni écart ni « introuvable »");
  Object.assign(net, garde);
  // Les questions ont été cherchées : elles remplacent l'étape. Leur recherche a échoué : l'étape revient, « Tout est fait » ne s'affiche pas au-dessus d'un trou.
  poser("2026-11-10");
  const etape = (questions) => D.cloture({ ...base, banque: true, cachees: new Set(), parts: { valeur: [] }, comptes: { valeur: [compte] } }, questions).entreprises.find((y) => y.id === excursions).etapes.some((y) => y.cle === "introuvables");
  assert.deepEqual([etape({ constats: [], reponses: [], erreur: null }), etape({ constats: [], reponses: null, erreur: "coupure" })], [false, true]);
  Object.assign(net, garde);
  // Membre de Secret seul, compte rangé sous ZTP : la base dit la devise, jamais le compte. Sans réponse de la base, on ne sait pas.
  const admin = etat.moi.super_admin;
  etat.moi.super_admin = false;
  const lire = async () => (await D.chargerMois({ acces: acces.filter((a) => a.id === excursions), mois: MOIS, ajd: AJD, banque: true })).cachees;
  const vraie = etat.store.banqueDevisesCachees;
  assert.deepEqual([...(await lire())], [], "elle lit tous les comptes");
  etat.store.banqueDevisesCachees = async () => ["THB"];
  assert.deepEqual([...(await lire())], ["THB"]);
  etat.store.banqueDevisesCachees = async () => null;
  assert.equal(await lire(), null);
  etat.store.banqueDevisesCachees = async () => { throw new Error("Failed to fetch"); };
  const coupee = await D.chargerMois({ acces: acces.filter((a) => a.id === excursions), mois: MOIS, ajd: AJD, banque: true });
  assert.equal(coupee.parts.erreur, "Failed to fetch", "une lecture ratée se dit, ce n'est pas un manque de droits");
  assert.equal((await D.chargerQuestions(coupee)).erreur, "Failed to fetch");
  etat.store.banqueDevisesCachees = vraie;
  etat.moi.super_admin = admin;
});

test("une course Taxi créée pendant le retour à la Comptabilité garde son prix interne (RC-A19)", async () => {
  await demo();
  const { rattacherCourseTaxi } = await import("../src/gestion/js/views/suivi-facture.mjs");
  const taxi = etat.brut.entites.find((e) => e.slug === "taxi").id;
  assert.notEqual(etat.entiteId, taxi);
  const modele = etat.brut.reservations.find((x) => x.entite_id === taxi);
  const course = await etat.store.inserer("reservations", { ...modele, id: crypto.randomUUID(), ligne_id: "", details: {}, libelle: "Course neuve", statut: "confirme" });
  etat.brut.reservations.push(course);
  await rattacherCourseTaxi(course);
  const apres = etat.brut.reservations.find((x) => x.id === course.id);
  const doc = etat.brut.documents.find((x) => x.dossier_id === course.dossier_id && x.type === "facture");
  assert.ok(apres.ligne_id && doc.entite_id === taxi && doc.contenu.lignes.some((l) => l.id === apres.ligne_id));
});

test("factures : les bloquées se disent au même niveau que celles à créer (RC-C08)", async () => {
  const { texteEtape } = await import("../src/gestion/js/comptabilite-textes.mjs");
  const t = (pretes, bloquees) => texteEtape({ cle: "factures", etat: "a_faire", pretes, bloquees });
  assert.deepEqual([t(2, 15), t(2, 0), t(0, 1), t(0, 3)], ["2 factures à créer, 15 bloquées", "2 factures à créer", "1 facture bloquée", "3 factures bloquées"]);
});
