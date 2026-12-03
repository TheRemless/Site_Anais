// Les questions de la comptabilité (03.12.2026) : controles-compta-calc.mjs part de la fiche et cherche le mouvement. Les trois cas d'acceptation, la couverture
// des relevés (une fausse alerte tue l'écran), chaque sorte de question, et deux propriétés jouées sur la démo avec les vraies fonctions d'écriture :
// aucune réponse n'écrit dans une autre entreprise que celle de la fiche, et une réponse fait disparaître sa question sans en créer une autre.
import { test } from "node:test";
import assert from "node:assert/strict";

const stock = new Map();
globalThis.localStorage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) };
globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location ??= { hash: "", search: "?demo", href: "http://x/gestion/?demo" };
globalThis.window ??= { addEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
const C = await import("../src/gestion/js/controles-compta-calc.mjs");

const NOV = "2026-11";
// Une fiche de commission : le service, puis sa ligne privée.
const svc = (id, x = {}, net = {}) => ({ r: { id, dossier_id: `D-${id}`, partenaire_id: "P1", libelle: id, date_service: "2026-11-21", statut: "confirme", paye_sur_place: true, montant_vente: 2000, ...x }, n: { id: `N-${id}`, ...net } });
const recue = (m, le, moyen = "virement", x = {}) => ({ commission_prevue: m, commission_recue: m, commission_recue_le: le, commission_recue_moyen: moyen, ...x });
const mvt = (id, date, montant, x = {}) => ({ id, date, montant, statut: "a_expliquer", contrepartie: {}, description: "", ...x });
const part = (mouvement_id, cible, cible_id, montant, libelle = "") => ({ id: `${mouvement_id}-${cible}-${cible_id}-${montant}`, mouvement_id, cible, cible_id, montant, libelle, statut: "valide" });
const COMPTE = (mouvements = [], x = {}) => ({ id: "B", entite_id: "ZTP", devise: "THB", banque: "Banque", libelle: "Courant", rapproche: true, imports: [{ periode: "2026-10" }, { periode: NOV }], mouvements, ...x });
const monde = ({ services = [], mouvements = [], parts = [], comptes = null, paiements = [], factures = [], reponses = [], peut = () => true, mois = NOV, ajd = "2026-12-03", reglages = {}, devise = "THB" } = {}) =>
  C.constats({ mois, ajd, paiements, parts, factures, reponses, comptes: comptes || [COMPTE(mouvements)], entreprises: [{ id: "SECRET", devise, reglages, reservations: services.map((s) => s.r), netDe: (r) => (services.find((s) => s.r.id === r.id) || {}).n || null, ecartees: new Set(), partenaires: [{ id: "P1", nom: "Grottes Exemple" }, { id: "P2", nom: "Lagon Bleu" }], peut }] });
const codes = (c) => c.solutions.map((s) => s.code);

// ---- Les trois cas d'acceptation ---------------------------------------------------------------------------------------------------------------
const GROTTES = mvt("M1600", "2026-11-22", 1600, { statut: "rapproche", contrepartie: { nom: "GROTTES EXEMPLE CO" } });
const AUTRE = part("M1600", "autre", null, 1600, "remboursement à reverser au client");
test("cas 1 : 600 notés par virement et facturés, 1 600 du même partenaire expliqués « autre » : proposer 600 de commission et garder 1 000", () => {
  const [c, ...reste] = monde({ services: [svc("a", {}, recue(600, "2026-11-22"))], mouvements: [GROTTES], parts: [AUTRE], factures: [{ reservation_id: "a", numero: "COM-1", montant: 600 }] });
  assert.equal(reste.length, 0);
  assert.deepEqual([c.type, c.id, c.entite_id, c.montant, c.devise], ["facture_introuvable", "SECRET:commission:N-a", "SECRET", 600, "THB"]);
  assert.deepEqual(codes(c), ["rattacher", "autrement", "pas_recu", "normal"]);
  const s = c.solutions[0];
  assert.deepEqual(s.parts.map((p) => [p.cible, p.cible_id, p.montant, p.libelle]), [["commission", "N-a", 600, ""], ["autre", null, 1000, "remboursement à reverser au client"]]);
  assert.deepEqual([s.rouvrir, s.mouvement_id, s.compte_entite_id, s.periode], [true, "M1600", "ZTP", NOV], "le compte est rangé sous une autre entreprise que la fiche");
  assert.match(s.raison.texte, /semble venir.*peut-être/, "jamais affirmé");
  assert.match(c.solutions[2].raison.texte, /avoir/, "la facture émise se corrige par un avoir");
  // Sans facture, la même question sans parler de facture.
  assert.equal(monde({ services: [svc("a", {}, recue(600, "2026-11-22"))], mouvements: [GROTTES], parts: [AUTRE] })[0].type, "introuvable");
  // Une facture annulée par son avoir ne compte plus.
  assert.equal(monde({ services: [svc("a", {}, recue(600, "2026-11-22"))], factures: [{ reservation_id: "a", numero: "COM-1", montant: 600 }, { reservation_id: "a", numero: "CN-1", montant: -600 }] })[0].type, "introuvable");
});

test("cas 1 bis : 600 notés la veille, l'entrée de 1 600 du même partenaire n'est pas expliquée : 600 dedans, 1 000 restent à expliquer", () => {
  const [c, ...reste] = monde({ services: [svc("a", {}, recue(600, "2026-11-21"))], mouvements: [{ ...GROTTES, statut: "a_expliquer" }] });
  assert.deepEqual([reste.length, c.type, codes(c)[0]], [0, "introuvable", "rattacher"]);
  const s = c.solutions[0];
  assert.deepEqual([s.rouvrir, s.parts, s.raison.vars.reste], [false, [{ cible: "commission", cible_id: "N-a", montant: 600, libelle: "" }], { montant: 1000, devise: "THB" }], "rien à rouvrir, et le reste n'est pas inventé");
});

test("cas 2 : 400 attendus pour le service du 23, rien de noté, aucun mouvement : relancer, en espèces, pas encore", () => {
  const b = svc("b", { date_service: "2026-11-23" }, { commission_prevue: 400 });
  const [c] = monde({ services: [b], mouvements: [GROTTES], parts: [AUTRE] });
  assert.deepEqual([c.type, codes(c)], ["attendue", ["relancer", "recu_especes", "attendre"]], "le mouvement du 22 est d'avant le service");
  assert.deepEqual(monde({ services: [b], ajd: "2026-11-29" }), [], "dans le délai : rien à demander");
  assert.equal(monde({ services: [b], reglages: { comptabilite: { delai_commission: 20 } } }).length, 0, "délai réglé à 20 jours : le relevé ne couvre pas encore");
});

test("cas 3 : 1 000 notés par virement le 1er du mois suivant, relevé arrêté au 30 : aucune question, ni ce mois-ci ni le suivant", () => {
  const services = [svc("c", { date_service: "2026-11-28" }, recue(1000, "2026-12-01"))];
  assert.deepEqual([monde({ services }), monde({ services, mois: "2026-12" })], [[], []]);
});

// ---- Ce que les relevés couvrent -------------------------------------------------------------------------------------------------------------------
test("couverture : délai avant et après, relevé demandé avant la fin du mois, mois manquant, deux comptes, autre devise, aucun compte", () => {
  const q = (le, comptes) => monde({ services: [svc("a", {}, recue(600, le))], comptes }).length;
  assert.deepEqual([q("2026-11-26"), q("2026-11-27"), q("2026-11-30")], [1, 0, 0], "quatre jours pour arriver");
  assert.equal(q("2026-11-02", [COMPTE([], { imports: [{ periode: NOV }] })]), 0, "octobre manque : le virement a pu partir le 30");
  assert.equal(q("2026-11-02"), 1);
  assert.deepEqual(["2026-11-25", "2026-11-26"].map((demande_le) => q("2026-11-21", [COMPTE([], { imports: [{ periode: NOV, demande_le }] })])), [0, 1], "un fichier demandé le 25 s'arrête au 24");
  assert.equal(q("2026-11-22", [COMPTE(), COMPTE([], { id: "B2", imports: [] })]), 0, "l'argent a pu arriver sur l'autre compte");
  assert.equal(q("2026-11-22", [COMPTE([], { devise: "CHF" })]), 0);
  assert.equal(q("2026-11-22", [COMPTE([], { imports: [{ periode: "2026-10" }, { periode: NOV, statut: "remplace" }] })]), 0, "un relevé remplacé ne couvre rien");
  assert.equal(q("2026-11-22", []) + q("2026-11-22", [COMPTE([], { actif: false })]), 0);
});

test("espèces : jamais cherchées en banque ; Wise : seulement si un compte Wise est suivi", () => {
  const q = (moyen, comptes) => monde({ services: [svc("a", {}, recue(600, "2026-11-22", moyen))], comptes }).map((c) => c.type);
  assert.deepEqual([q("especes"), q("paypal"), q("autre"), q("wise")], [[], [], [], []]);
  const wise = COMPTE([], { id: "W", banque: "Wise" });
  assert.deepEqual(q("wise", [COMPTE([], { imports: [] }), wise]), ["introuvable"], "le compte Wise couvre, l'autre n'a pas à couvrir");
  assert.deepEqual(q("virement", [COMPTE(), { ...wise, imports: [] }]), ["introuvable"], "et un virement ne se cherche pas sur Wise");
});

// ---- Chaque sorte de question ------------------------------------------------------------------------------------------------------------------------
test("rattaché et au bon montant : rien ; montant différent : le reste à trouver, ou le montant de la banque", () => {
  const a = svc("a", {}, recue(600, "2026-11-22"));
  const m = mvt("M", "2026-11-22", 350, { statut: "rapproche" });
  assert.deepEqual(monde({ services: [a], mouvements: [{ ...m, montant: 600 }], parts: [part("M", "commission", "N-a", 600)] }), []);
  const [c] = monde({ services: [a], mouvements: [m], parts: [part("M", "commission", "N-a", 350)] });
  assert.deepEqual([c.type, c.montant, codes(c)], ["montant", 250, ["corriger_montant", "normal"]]);
  assert.deepEqual(C.valeursSolution(c.solutions[0], c), { commission_recue: 350 });
  const [d] = monde({ services: [a], mouvements: [m, mvt("M2", "2026-11-24", 250, { contrepartie: { nom: "Grottes Exemple" } })], parts: [part("M", "commission", "N-a", 350)] });
  assert.deepEqual([codes(d), d.solutions[0].parts[0].montant], [["rattacher", "corriger_montant", "normal"], 250]);
  assert.ok(!codes(monde({ services: [a], mouvements: [m], parts: [part("M", "commission", "N-a", 350)], factures: [{ reservation_id: "a", numero: "C", montant: 600 }] })[0]).includes("corriger_montant"), "déjà facturé : le montant ne se corrige pas d'ici");
  // Rapproché dans un mois qui n'est pas affiché : la preuve compte quand même.
  assert.deepEqual(monde({ services: [a], parts: [part("M-ancien", "commission", "N-a", 600)] }), []);
});

test("mouvement libre : même montant, ou même partenaire avec un reste ; jamais un mouvement expliqué par une vraie fiche", () => {
  const a = svc("a", {}, recue(600, "2026-11-22"));
  const premiere = (mouvements, parts) => monde({ services: [a], mouvements, parts })[0].solutions[0];
  assert.deepEqual([premiere([mvt("M", "2026-11-23", 600)]).code, premiere([mvt("M", "2026-11-23", 600)]).rouvrir], ["rattacher", false]);
  assert.equal(premiere([mvt("M", "2026-11-23", 900, { contrepartie: { nom: "GROTTES EXEMPLE" } })]).parts.length, 1, "le reste attend une explication");
  for (const [m, p, pourquoi] of [
    [mvt("M", "2026-11-23", 900), [], "un autre montant de quelqu'un d'inconnu"],
    [mvt("M", "2026-11-23", -600), [], "une sortie"],
    [mvt("M", "2026-11-29", 600), [], "trop tard"],
    [mvt("M", "2026-11-23", 600, { masque: true }), [], "une ligne masquée"],
    [mvt("M", "2026-11-23", 600, { statut: "ignore" }), [], "une ligne ignorée"],
    [mvt("M", "2026-11-23", 600, { statut: "rapproche", contrepartie: { nom: "GROTTES EXEMPLE" } }), [part("M", "commission", "N-z", 600)], "déjà une autre commission"],
    [mvt("M", "2026-11-23", 600, { statut: "rapproche" }), [part("M", "autre", null, 600, "divers")], "« autre » de quelqu'un d'inconnu"],
    [mvt("M", "2026-11-23", 600, { statut: "rapproche", contrepartie: { nom: "GROTTES EXEMPLE" } }), [part("M", "apport", null, 600)], "un apport de l'associée"],
  ]) assert.notEqual(premiere([m], p).code, "rattacher", pourquoi);
  assert.notEqual(premiere([mvt("M", "2026-11-23", 600), mvt("M2", "2026-11-23", 600)]).code, "rattacher", "deux mouvements aussi probables : la personne choisit dans Banque");
  // Le compte d'un partenaire se reconnaît aux fiches déjà rapprochées avec lui, et écarte celui d'un autre.
  const deja = svc("z", { partenaire_id: "P1" }, recue(50, "2026-11-10"));
  const connu = (compteDe) => monde({ services: [a, deja], mouvements: [mvt("M0", "2026-11-10", 50, { contrepartie: { compte: "123" } }), mvt("M", "2026-11-23", 900, { contrepartie: { compte: compteDe } })], parts: [part("M0", "commission", "N-z", 50)] })[0].solutions[0].code;
  assert.deepEqual([connu("123"), connu("456")], ["rattacher", "autrement"]);
});

test("rien de noté mais un mouvement du partenaire : proposer de noter la réception, même avant le délai", () => {
  const b = svc("b", { date_service: "2026-11-20" }, { commission_prevue: 400 });
  const m = mvt("M", "2026-11-22", 400, { contrepartie: { nom: "GROTTES EXEMPLE" } });
  assert.deepEqual(monde({ services: [b], mouvements: [m], ajd: "2026-11-24" }).map((c) => c.type), ["mouvement"]);
  assert.deepEqual(monde({ services: [b], mouvements: [{ ...m, contrepartie: {} }], ajd: "2026-11-24" }), [], "sans le nom du partenaire, on attend le délai");
  const [d] = monde({ services: [b], mouvements: [m], ajd: "2026-12-03" });
  assert.deepEqual([d.type, codes(d)[0], d.solutions[0].valeurs], ["mouvement", "rattacher", { commission_recue: 400, commission_recue_le: "2026-11-22", commission_recue_moyen: "virement", commission_partielle_le: null }]);
});

test("moyen vide : une proposition ou « en espèces », jamais une question sans réponse utile", () => {
  const a = svc("a", {}, recue(600, "2026-11-22", ""));
  assert.deepEqual(monde({ services: [a] }).map((c) => [c.type, codes(c)]), [["moyen", ["moyen_especes", "normal"]]]);
  assert.deepEqual(codes(monde({ services: [a], mouvements: [mvt("M", "2026-11-22", 600)] })[0]), ["rattacher", "moyen_especes", "normal"]);
  const net = svc("n", { paye_sur_place: false }, { net_prevu: 700, net_paye: 700, paye_le: "2026-11-22" });
  assert.deepEqual(monde({ services: [net] }), [], "un net sans moyen et sans mouvement : rien d'utile à demander");
  assert.deepEqual(monde({ services: [net], mouvements: [mvt("M", "2026-11-22", -700)] })[0].solutions[0].parts, [{ cible: "net", cible_id: "N-n", montant: 700, libelle: "" }]);
});

test("net payé par virement sans sortie ; versements de moyens différents : pas de question", () => {
  const net = (x) => svc("n", { paye_sur_place: false }, { net_prevu: 700, net_paye: 700, paye_le: "2026-11-22", paye_moyen: "virement", ...x });
  const [c] = monde({ services: [net()] });
  assert.deepEqual([c.type, codes(c)], ["introuvable", ["pas_paye", "normal"]]);
  const v = (montant, moyen) => ({ date: "2026-11-22", montant, moyen, lot: moyen });
  assert.deepEqual(monde({ services: [net({ paye_versements: [v(300, "especes"), v(400, "virement")] })] }), []);
});

test("paiement d'un client : introuvable, dans la devise où il a été payé, noté deux fois", () => {
  const p = (id, x = {}) => ({ id, entite_id: "SECRET", dossier_id: "D", montant: 500, date: "2026-11-12", moyen: "virement", ...x });
  const types = (paiements, x = {}) => monde({ paiements, ...x }).map((c) => [c.type, c.fiche_id]);
  assert.deepEqual(types([p("1")]), [["introuvable", "1"]]);
  assert.deepEqual(types([p("1", { montant: -500 })]), [], "un remboursement n'est pas cherché ici");
  assert.deepEqual(types([p("1", { origine_montant: 13, origine_devise: "USD" })]), [], "payé en dollars : aucun compte en dollars");
  const double = [p("1"), p("2", { date: "2026-11-13" })];
  assert.deepEqual(types(double), [["doublon", "2"], ["introuvable", "1"]]);
  assert.deepEqual(types(double, { parts: [part("M", "paiement", "2", 500)] }), [["doublon", "1"]], "la banque prouve le second : c'est le premier qui est en trop");
  assert.deepEqual(types(double, { parts: [part("M", "paiement", "1", 500), part("M2", "paiement", "2", 500)] }), [], "la banque en prouve deux");
  assert.deepEqual(types([p("1"), p("2", { date: "2026-11-20" })], {}).map(([t]) => t), ["introuvable", "introuvable"], "huit jours d'écart : deux paiements");
});

// ---- Réponses et droits ---------------------------------------------------------------------------------------------------------------------------------
test("une réponse tient tant que la fiche dit la même chose ; « pas encore » revient à l'échéance ; sans la table, ni l'une ni l'autre", () => {
  const a = svc("a", {}, recue(600, "2026-11-22"));
  const [c] = monde({ services: [a] });
  const rep = (x) => [{ entite_id: "SECRET", cle: "commission:N-a", empreinte: c.empreinte, reponse: "normal", jusqua: null, ...x }];
  const reste = (reponses, services = [a], parts = []) => monde({ services, reponses, parts }).length;
  assert.equal(reste(rep()), 0);
  assert.equal(reste(rep(), [svc("a", {}, recue(650, "2026-11-22"))]), 1, "le montant a changé");
  assert.equal(reste(rep(), [svc("a", {}, recue(600, "2026-11-23"))]), 1, "la date aussi");
  assert.equal(reste(rep(), [a], [part("M", "commission", "N-a", 100)]), 1, "la banque en prouve une partie");
  assert.equal(reste(rep({ entite_id: "ZTP" })), 1, "la réponse d'une autre entreprise ne vaut pas");
  assert.deepEqual(["2026-12-03", "2026-12-02"].map((jusqua) => reste(rep({ reponse: "attendre", jusqua }))), [0, 1]);
  assert.deepEqual(codes(monde({ services: [a], reponses: null })[0]), ["autrement", "pas_recu"]);
  assert.equal(C.empreinteAttendue(400), monde({ services: [svc("b", { date_service: "2026-11-23" }, { commission_prevue: 400 })] })[0].empreinte, "« pas encore reçu » garde sa réponse sur la commission redevenue attendue");
});

test("droits : on ne propose que ce que la personne peut faire", () => {
  const x = { services: [svc("a", {}, recue(600, "2026-11-22"))], mouvements: [mvt("M", "2026-11-22", 600)] };
  assert.deepEqual(codes(monde({ ...x, peut: (c) => c !== "dossiers.ecrire" })[0]), ["rattacher"]);
  assert.deepEqual(codes(monde({ ...x, comptes: [COMPTE(x.mouvements, { rapproche: false })] })[0]), ["autrement", "pas_recu", "normal"], "sans « banque.rapprocher » dans l'entreprise du compte");
});

test("un relevé, un service annulé, un dossier annulé ou un service sans date ne font pas poser de question sur ce qui n'est pas noté", () => {
  for (const x of [{ statut: "annule" }, { date_service: null }, { paye_sur_place: false }]) assert.deepEqual(monde({ services: [svc("b", x, { commission_prevue: 400 })] }), []);
  assert.deepEqual(monde({ services: [svc("b", { date_service: "2026-11-10" }, { commission_prevue: 0 })] }), []);
});

// ---- Sur la démo, avec les vraies fonctions d'écriture --------------------------------------------------------------------------------------------------------
const { etat, recharger } = await import("../src/gestion/js/etat.mjs");
const { creer } = await import("../src/gestion/js/store-local.mjs");
const { accesDeLaPersonne } = await import("../src/gestion/js/comptabilite-personne.mjs");
const { chargerMois, chargerQuestions } = await import("../src/gestion/js/comptabilite-donnees.mjs");
const { executer } = await import("../src/gestion/js/controles-compta-actions.mjs");
const CLE = "gestion-zwald-demo-v13";
const AJD = new Date().toISOString().slice(0, 10);
const MOIS = new Date(Date.UTC(+AJD.slice(0, 4), +AJD.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
async function ouvrir(donnees = null) {
  if (donnees) stock.set(CLE, donnees);
  etat.store = await creer({});
  etat.session = await etat.store.session();
  await recharger();
}
const questions = async () => (await chargerQuestions(await chargerMois({ acces: accesDeLaPersonne(), mois: MOIS, ajd: AJD }))).constats;
const lire = () => JSON.parse(stock.get(CLE));
const SAISIE = { moyen: "especes", montant: 1, date: AJD, motif: "Compensé avec un autre service" };

// Le mois de la démo, puis des variantes : moyens, dates et montants changés, mouvements expliqués vaguement, paiements en double.
function variante(brut, graine) {
  if (!graine) return JSON.stringify(brut);
  let g = graine * 7919;
  const hasard = (n) => (g = (g * 1103515245 + 12345) % 2147483648) % n;
  const d = structuredClone(brut);
  const jour = () => `${MOIS}-${String(1 + hasard(26)).padStart(2, "0")}`;
  const moyen = () => ["virement", "virement", "", "especes"][hasard(4)];
  const siens = d.reservations_nets.filter((n) => (d.reservations.find((r) => r.id === n.reservation_id) || {}).date_service?.startsWith(MOIS));
  for (const n of siens) {
    const r = d.reservations.find((x) => x.id === n.reservation_id);
    if (r.paye_sur_place) Object.assign(n, { commission_prevue: 100 * (1 + hasard(8)), commission_recue_le: null, commission_recue: null, commission_recue_moyen: null });
    if (r.paye_sur_place && hasard(3)) Object.assign(n, { commission_recue: n.commission_prevue, commission_recue_le: jour(), commission_recue_moyen: moyen() });
    if (!r.paye_sur_place && n.net_paye) Object.assign(n, { paye_le: jour(), paye_moyen: moyen() });
  }
  const noms = d.partenaires.map((p) => p.nom.toUpperCase());
  for (const m of d.banque_mouvements.filter((x) => !x.frais_de)) {
    if (hasard(2)) m.contrepartie = { nom: noms[hasard(noms.length)] };
    if (!hasard(3)) {
      d.banque_rapprochements = d.banque_rapprochements.filter((p) => p.mouvement_id !== m.id);
      d.banque_rapprochements.push({ id: crypto.randomUUID(), organisation_id: m.organisation_id, entite_id: m.entite_id, mouvement_id: m.id, lot: crypto.randomUUID(), cible: "autre", cible_id: null, montant: Math.abs(m.montant), categorie: "", libelle: "divers", apprendre: {}, origine: "personne", statut: "valide" });
      m.statut = "rapproche";
    }
  }
  const p = d.paiements.find((x) => x.entite_id === d.entites.find((e) => e.slug === "excursions").id && Number(x.montant) > 0);
  if (p) (Object.assign(p, { date: `${MOIS}-12`, moyen: "virement" }), d.paiements.push({ ...p, id: crypto.randomUUID(), date: `${MOIS}-13` }));
  // Des mouvements libres qui correspondent à une fiche, et une fiche rattachée pour moins que son montant.
  const libres = (sens) => d.banque_mouvements.filter((m) => !m.frais_de && m.statut !== "rapproche" && Math.sign(m.montant) === sens && +m.date.slice(8) > 5 && +m.date.slice(8) < 26);
  const surPlace = siens.filter((n) => d.reservations.find((r) => r.id === n.reservation_id).paye_sur_place);
  const chezNous = siens.filter((n) => !d.reservations.find((r) => r.id === n.reservation_id).paye_sur_place && n.net_paye);
  libres(1).slice(0, 2).forEach((m, i) => surPlace[i] && Object.assign(surPlace[i], { commission_prevue: m.montant, commission_recue: m.montant, commission_recue_le: m.date, commission_recue_moyen: i ? "" : "virement" }));
  const sortie = libres(-1)[0];
  if (sortie && chezNous[0]) Object.assign(chezNous[0], { net_prevu: -sortie.montant, net_paye: -sortie.montant, paye_le: sortie.date, paye_moyen: "virement", paye_versements: null });
  const partiel = libres(1)[2];
  if (partiel && surPlace[2]) {
    Object.assign(surPlace[2], { commission_prevue: partiel.montant + 25, commission_recue: partiel.montant + 25, commission_recue_le: partiel.date, commission_recue_moyen: "virement" });
    d.banque_rapprochements = d.banque_rapprochements.filter((x) => x.mouvement_id !== partiel.id);
    d.banque_rapprochements.push({ id: crypto.randomUUID(), organisation_id: partiel.organisation_id, entite_id: partiel.entite_id, mouvement_id: partiel.id, lot: crypto.randomUUID(), cible: "commission", cible_id: surPlace[2].id, montant: partiel.montant, categorie: "", libelle: "", apprendre: {}, origine: "personne", statut: "valide" });
    partiel.statut = "rapproche";
  }
  return JSON.stringify(d);
}

test("propriétés : une réponse écrit dans l'entreprise de la fiche, fait disparaître sa question et n'en crée aucune autre", { timeout: 240000 }, async () => {
  await ouvrir();
  const depart = lire();
  // Le compte bancaire rangé sous une autre entreprise que les services : le cas réel.
  const agence = depart.entites.find((e) => e.slug === "agence").id;
  for (const t of ["banque_comptes", "banque_imports", "banque_mouvements", "banque_rapprochements", "banque_questions"]) for (const x of depart[t]) x.entite_id = agence;
  const vues = new Map();
  for (let graine = 0; graine < 6; graine++) {
    const brut = variante(depart, graine);
    await ouvrir(brut);
    const avant = await questions();
    for (const c of avant) for (const s of c.solutions) {
      const cle = `${c.type}/${c.cible}/${s.code}${s.rouvrir ? "+" : ""}`;
      if ((vues.get(cle) || 0) >= 2) continue;
      vues.set(cle, (vues.get(cle) || 0) + 1);
      await ouvrir(brut);
      const menu = etat.entiteId;
      assert.notEqual(menu, c.entite_id, "le menu est sur l'agence");
      const ici = (await questions()).find((x) => x.id === c.id);
      await executer(ici, ici.solutions.find((x) => x.code === s.code), { saisie: { ...SAISIE, montant: c.montant }, ajd: AJD });
      const apres = await questions();
      const d = lire();
      const b = JSON.parse(brut);
      for (const t of ["reservations", "reservations_nets", "paiements", "dossiers", "documents", "fiduciaire_factures", "comptabilite_reponses"]) {
        const anciennes = new Map((b[t] || []).map((x) => [x.id, JSON.stringify(x)]));
        for (const x of d[t] || []) if (anciennes.get(x.id) !== JSON.stringify(x)) assert.equal(x.entite_id, c.entite_id, `${cle} : ${t} écrit dans une autre entreprise`);
        for (const x of (b[t] || []).filter((y) => !(d[t] || []).some((z) => z.id === y.id))) assert.equal(x.entite_id, c.entite_id, `${cle} : ${t} effacé dans une autre entreprise`);
      }
      assert.equal(etat.entiteId, menu, "le menu n'a pas bougé");
      assert.ok(!apres.some((x) => x.id === c.id), `${cle} : la question est toujours là`);
      assert.deepEqual(apres.filter((x) => !avant.some((y) => y.id === x.id)).map((x) => [x.type, x.id]), [], `${cle} : une autre question est apparue`);
      // Le relevé reste juste : aucun mouvement n'est expliqué au-delà de son montant.
      for (const m of d.banque_mouvements) assert.ok(d.banque_rapprochements.filter((p) => p.mouvement_id === m.id && p.statut === "valide").reduce((t, p) => t + Math.round(p.montant * 100), 0) <= Math.abs(Math.round(m.montant * 100)));
    }
  }
  const couverts = new Set([...vues.keys()].map((k) => k.split("/")[2]));
  for (const code of ["rattacher", "rattacher+", "corriger_montant", "autrement", "pas_recu", "pas_paye", "moyen_especes", "recu_especes", "relancer", "attendre", "normal", "supprimer_paiement"]) assert.ok(couverts.has(code), `${code} jamais essayé`);
});

test("redécouper un mouvement : tout ou rien, et rien si quelqu'un a bougé entre-temps", async () => {
  await ouvrir();
  stock.delete(CLE);
  await ouvrir();
  const c = (await questions()).find((x) => x.type === "facture_introuvable");
  const s = c.solutions[0];
  const parts = () => lire().banque_rapprochements.filter((p) => p.mouvement_id === s.mouvement_id && p.statut === "valide").map((p) => [p.cible, p.montant, p.libelle]).sort();
  const origine = parts();
  // La base refuse le reclassement : l'ancienne explication revient.
  const rpc = etat.store.banqueRpc;
  let refus = 1;
  etat.store.banqueRpc = (nom, args) => (nom === "banque_classer" && refus-- > 0 ? Promise.reject(new Error("Cette fiche est déjà rapprochée pour tout son montant")) : rpc.call(etat.store, nom, args));
  await assert.rejects(executer(c, s, { ajd: AJD }), /déjà rapprochée/);
  assert.deepEqual(parts(), origine);
  etat.store.banqueRpc = rpc;
  // Le mouvement ou la fiche a changé depuis l'affichage : rien ne s'écrit.
  await assert.rejects(executer(c, { ...s, avant: [{ ...s.avant[0], montant: 1500 }] }, { ajd: AJD }), /vient de changer/);
  await assert.rejects(executer({ ...c, empreinte: c.empreinte.replace(/^\d+/, "1") }, s, { ajd: AJD }), /vient de changer/);
  assert.deepEqual(parts(), origine);
  await executer(c, s, { ajd: AJD });
  assert.deepEqual(parts(), [["autre", 1000, "remboursement à reverser au client"], ["commission", 600, ""]]);
  await assert.rejects(executer(c, s, { ajd: AJD }), /vient de changer/, "un second clic n'écrit rien");
});
