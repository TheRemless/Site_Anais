// Les questions de la comptabilité (03.12.2026) : controles-compta-calc.mjs part de la fiche et cherche le mouvement. Les trois cas d'acceptation, la couverture
// des relevés (une fausse alerte tue l'écran), chaque sorte de question, et deux propriétés jouées sur la démo avec les vraies fonctions d'écriture :
// aucune réponse n'écrit dans une autre entreprise que celle de la fiche, et une réponse fait disparaître sa question sans en créer une autre.
import { test, mock } from "node:test";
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
const monde = ({ services = [], mouvements = [], parts = [], comptes = null, paiements = [], factures = [], reponses = [], peut = () => true, contreparties = [], disparues = [], orphelines = [], mois = NOV, ajd = "2026-12-03", reglages = {}, devise = "THB" } = {}) =>
  C.constats({ cachees: [], mois, ajd, paiements, parts, factures, reponses, contreparties, disparues, orphelines, comptes: comptes || [COMPTE(mouvements)], entreprises: [{ id: "SECRET", devise, reglages, reservations: services.map((s) => s.r), netDe: (r) => (services.find((s) => s.r.id === r.id) || {}).n || null, ecartees: new Set(), partenaires: [{ id: "P1", nom: "Grottes Exemple" }, { id: "P2", nom: "Lagon Bleu" }], peut }] });
const codes = (c) => c.solutions.map((s) => s.code);
const principal = (c) => (c.solutions.find((s) => s.principal) || {}).code || null;
const relier = (c) => c.solutions.find((s) => s.code === "rattacher");

// ---- Les trois cas d'acceptation ---------------------------------------------------------------------------------------------------------------
const GROTTES = mvt("M1600", "2026-11-22", 1600, { statut: "rapproche", contrepartie: { nom: "GROTTES EXEMPLE CO" } });
const AUTRE = part("M1600", "autre", null, 1600, "remboursement à reverser au client");
test("cas 1 : 600 notés par virement et facturés, 1 600 du même partenaire expliqués « autre » : proposer 600 de commission et garder 1 000", () => {
  const [c, ...reste] = monde({ services: [svc("a", {}, recue(600, "2026-11-22"))], mouvements: [GROTTES], parts: [AUTRE], factures: [{ reservation_id: "a", numero: "COM-1", montant: 600 }] });
  assert.equal(reste.length, 0);
  assert.deepEqual([c.type, c.id, c.entite_id, c.montant, c.devise], ["facture_introuvable", "SECRET:commission:N-a", "SECRET", 600, "THB"]);
  assert.deepEqual([codes(c), principal(c)], [["rattacher", "banque", "autrement", "pas_recu", "normal"], null], "une piste, pas une preuve : la première réponse, jamais mise en avant");
  const [m] = relier(c).mouvements;
  assert.deepEqual([m.mouvement_id, m.compte_entite_id, m.periode, m.rouvrir], ["M1600", "ZTP", NOV, true], "le compte est rangé sous une autre entreprise que la fiche");
  assert.deepEqual([m.vu, m.parts], [[{ id: AUTRE.id, montant: 1600, prendre: 600 }], [{ cible: "commission", cible_id: "N-a", montant: 600 }]], "600 pris sur la part « autre », rien d'autre");
  assert.deepEqual(m.apres.map((p) => [p.cible, p.montant, p.libelle]), [["commission", 600, ""], ["autre", 1000, "remboursement à reverser au client"]]);
  assert.match(relier(c).raison.texte, /peut-être/, "jamais affirmé");
  assert.match(c.solutions.find((s) => s.code === "pas_recu").raison.texte, /avoir/, "la facture émise se corrige par un avoir");
  assert.equal(monde({ services: [svc("a", {}, recue(600, "2026-11-22"))], mouvements: [GROTTES], parts: [AUTRE] })[0].type, "introuvable", "sans facture, la même question sans parler de facture");
  assert.equal(monde({ services: [svc("a", {}, recue(600, "2026-11-22"))], factures: [{ reservation_id: "a", numero: "COM-1", montant: 600 }, { reservation_id: "a", numero: "CN-1", montant: -600 }] })[0].type, "introuvable", "une facture annulée par son avoir ne compte plus");
});

test("cas 1 bis : 600 notés la veille, l'entrée de 1 600 du même partenaire n'est pas expliquée : 600 dedans, 1 000 restent à expliquer", () => {
  const [c, ...reste] = monde({ services: [svc("a", {}, recue(600, "2026-11-21"))], mouvements: [{ ...GROTTES, statut: "a_expliquer" }] });
  assert.deepEqual([reste.length, c.type, principal(c)], [0, "introuvable", null]);
  const [m] = relier(c).mouvements;
  assert.deepEqual([m.rouvrir, m.parts, m.vu, relier(c).raison.vars.reste], [false, [{ cible: "commission", cible_id: "N-a", montant: 600 }], [], { montant: 1000, devise: "THB" }], "rien à redécouper, et le reste n'est pas inventé");
});

test("cas 2 : 400 attendus pour le service du 23, rien de noté, aucun mouvement : attendre, écrire, en espèces, aucune en bouton principal", () => {
  const b = svc("b", { date_service: "2026-11-22" }, { commission_prevue: 400 });
  const [c] = monde({ services: [b] });
  assert.deepEqual([c.type, codes(c), principal(c)], ["attendue", ["banque", "recu_especes", "attendre", "relancer", "normal"], null]);
  assert.deepEqual(monde({ services: [b], ajd: "2026-11-29" }), [], "dans le délai : rien à demander");
  assert.equal(monde({ services: [b], reglages: { comptabilite: { delai_commission: 20 } } }).length, 0, "délai réglé à 20 jours : la question viendra en décembre");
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
  assert.deepEqual(["2026-11-25", "2026-11-26"].map((demande_le) => q("2026-11-21", [COMPTE([], { imports: [{ periode: "2026-10" }, { periode: NOV, demande_le }] })])), [0, 1], "un fichier demandé le 25 s'arrête au 24");
  assert.equal(q("2026-11-22", [COMPTE(), COMPTE([], { id: "B2", imports: [] })]), 0, "l'argent a pu arriver sur l'autre compte");
  assert.equal(q("2026-11-22", [COMPTE([], { devise: "CHF" })]), 0);
  assert.equal(q("2026-11-22", [COMPTE([], { imports: [{ periode: "2026-10" }, { periode: NOV, statut: "remplace" }] })]), 0, "un relevé remplacé ne couvre rien");
  assert.equal(q("2026-11-22", []) + q("2026-11-22", [COMPTE([], { actif: false })]), 0);
});

test("fin de mois : ce qui n'est pas encore couvert se dit, puis se demande le mois suivant, jamais dans un mois fermé (RC-B07)", () => {
  const services = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`).map((d, i) => svc(`r${i}`, { date_service: d, partenaire_id: `X${i}` }, recue(600 + i, d)));
  const voir = (mois, periodes, ajd) => C.controler({ cachees: [], mois, ajd, paiements: [], parts: [], factures: [], reponses: [], comptes: [COMPTE([], { imports: periodes.map((periode) => ({ periode })) })], entreprises: [{ id: "SECRET", devise: "THB", reglages: {}, reservations: services.map((s) => s.r), netDe: (r) => services.find((s) => s.r.id === r.id).n, ecartees: new Set(), partenaires: [], peut: () => true }] });
  const nov = voir(NOV, ["2026-10", NOV], "2026-12-03");
  assert.deepEqual([nov.constats.length, nov.plusTard.map((l) => [l.reservation_id, l.montant, l.date, l.releve]), nov.bloques], [26, [26, 27, 28, 29].map((i) => [`r${i}`, 600 + i, `2026-11-${i + 1}`, "2026-12"]), []], "lesquels, et quel relevé suffira");
  assert.equal(voir("2026-12", ["2026-10", NOV, "2026-12"], "2027-01-05").constats.length, 4, "les quatre derniers jours remontent en décembre");
  assert.equal(voir(NOV, ["2026-10", NOV, "2026-12"], "2027-01-05").constats.length, 26, "novembre ne change pas après coup");
  assert.deepEqual(voir(NOV, ["2026-10"], "2026-12-03").bloques, [{ compte_id: "B", periode: NOV }], "le relevé du mois manque : il se nomme");
  assert.deepEqual(voir(NOV, [NOV], "2026-12-03").bloques, [{ compte_id: "B", periode: "2026-10", debut: true }], "le compte commence en novembre : ce n'est pas un oubli");
  assert.deepEqual(voir(NOV, ["2026-09", NOV], "2026-12-03").bloques, [{ compte_id: "B", periode: "2026-10" }], "un trou, lui, se comble");
});

test("un compte échappe à la personne : aucune question sur l'argent de cette devise, « non vérifiable avec vos droits » (RD-06)", () => {
  const services = [svc("note", {}, recue(600, "2026-11-22")), svc("attendue", { date_service: "2026-11-10" }, { commission_prevue: 400 }), svc("vide", {}, recue(300, "2026-11-12", "")), svc("cash", {}, recue(200, "2026-11-12", "especes")), svc("prouve", {}, recue(500, "2026-11-12")), svc("rattachee", {}, { commission_prevue: 700 })];
  const parts = [part("M500", "commission", "N-prouve", 500), part("M700", "commission", "N-rattachee", 700)];
  const mouvements = [mvt("M500", "2026-11-12", 500, { statut: "rapproche" }), mvt("M700", "2026-11-13", 700, { statut: "rapproche" }), mvt("M600", "2026-11-22", 600, { contrepartie: { nom: "GROTTES EXEMPLE" } })];
  const voir = (cachees, comptes = [COMPTE(mouvements)]) => C.controler({ cachees, mois: NOV, ajd: "2026-12-03", paiements: [], parts, factures: [], reponses: [], comptes, entreprises: [{ id: "SECRET", devise: "THB", reglages: {}, reservations: services.map((x) => x.r), netDe: (r) => services.find((x) => x.r.id === r.id).n, ecartees: new Set(), partenaires: [{ id: "P1", nom: "Grottes Exemple" }], peut: () => true }] });
  const tout = voir([]);
  assert.ok(tout.constats.length >= 3 && !tout.bloques.length);
  for (const cachees of [["THB"], ["thb"], null, undefined]) {
    const x = voir(cachees);
    assert.deepEqual([x.constats.map((c) => c.type), x.bloques], [["pas_note"], [{ devise: "THB", droits: true }]], "seul ce que la banque prouve déjà se dit");
  }
  assert.deepEqual(voir(["EUR"]), tout, "une autre devise n'y change rien");
  // Membre de Secret seul, le compte est rangé sous ZTP : elle ne voit aucun compte, et la phrase est la même.
  assert.deepEqual([voir(["THB"], []).constats, voir(["THB"], []).bloques], [[], [{ devise: "THB", droits: true }]]);
});

test("une réponse gardée se retrouve avec son motif, et plus du tout quand la fiche change", () => {
  const b = svc("b", { date_service: "2026-11-20" }, { commission_prevue: 400 });
  const args = (reponses, mois = NOV) => ({ cachees: [], mois, ajd: "2026-12-03", paiements: [], parts: [], factures: [], reponses, comptes: [COMPTE()], entreprises: [{ id: "SECRET", devise: "THB", reglages: {}, reservations: [b.r], netDe: () => b.n, ecartees: new Set(), partenaires: [], peut: () => true }] });
  const [q] = C.controler(args([])).constats;
  const rep = { entite_id: "SECRET", cle: q.fiches[0].cle, empreinte: q.fiches[0].empreinte, reponse: "normal", jusqua: null, motif: "Compensé avec un autre service" };
  const x = C.controler(args([rep]));
  assert.deepEqual([x.constats, x.repondues.map((l) => [l.cle, l.reservation_id, l.montant, l.date, l.reponse, l.motif])], [[], [["commission:N-b", "b", 400, "2026-11-20", "normal", "Compensé avec un autre service"]]]);
  assert.deepEqual([C.controler(args([{ ...rep, reponse: "attendre", jusqua: "2026-12-05" }])).repondues[0].jusqua, C.controler(args([{ ...rep, reponse: "attendre", jusqua: "2026-12-01" }])).repondues.length], ["2026-12-05", 0], "« pas encore » se montre tant que la question attend");
  assert.equal(C.controler(args([{ ...rep, empreinte: "1" }])).repondues.length, 0);
  assert.equal(C.controler(args([rep], "2026-10")).repondues.length, 0, "sous son mois seulement");
});

test("message au partenaire : anglais, date, service, référence, prénom et initiale, jamais le nom entier", async () => {
  const { messagePartenaire } = await import("../src/gestion/js/comptabilite-textes.mjs");
  const l = { date: "2026-11-03", service: "Mangrove kayaking, half day", client: { prenom: "Alba", nom: "Exemple" }, ref: "EX-12", montant: 1405.5 };
  assert.equal(messagePartenaire({ partenaire: "Kayak démo", devise: "THB", lignes: [l] }), "Hello Kayak démo, we have not received this commission yet:\n\n- 3 Nov 2026, Mangrove kayaking, half day, guest Alba E., booking EX-12: THB 1,405.50\n\nCould you please tell us when it was or will be paid? Thank you.");
  const deux = messagePartenaire({ partenaire: "", devise: "THB", lignes: [l, { date: "2026-11-25", service: "Sunset", client: null, ref: null, montant: 270 }] });
  assert.match(deux, /^Hello, we have not received these commissions yet:[\s\S]*- 25 Nov 2026, Sunset: THB 270\n\nTotal: THB 1,675\.50/);
  assert.doesNotMatch(deux, /Exemple/);
});

test("espèces : jamais cherchées en banque ; Wise : seulement si un compte Wise est suivi, et la phrase nomme Wise", () => {
  const q = (moyen, comptes) => monde({ services: [svc("a", {}, recue(600, "2026-11-22", moyen))], comptes });
  assert.deepEqual([q("especes"), q("paypal"), q("autre"), q("wise")], [[], [], [], []]);
  const wise = COMPTE([], { id: "W", banque: "Wise" });
  const [c] = q("wise", [COMPTE([], { imports: [] }), wise]);
  assert.deepEqual([c.type, c.pourquoi.vars.compte, /par virement/.test(c.pourquoi.texte)], ["introuvable", "Wise", false], "le compte Wise couvre, l'autre n'a pas à couvrir");
  assert.equal(q("virement", [COMPTE(), { ...wise, imports: [] }]).length, 1, "et un virement ne se cherche pas sur Wise");
});

// ---- La preuve, la piste, rien -------------------------------------------------------------------------------------------------------------------------
const NOM = { contrepartie: { nom: "GROTTES EXEMPLE CO" } };
test("preuve : montant exact et nom reconnu, une seule façon d'y arriver ; sinon aucun bouton principal", () => {
  const a = svc("a", {}, recue(600, "2026-11-22"));
  const voir = (mouvements, x = {}) => monde({ services: [a, ...(x.services || [])], mouvements, parts: x.parts || [], contreparties: x.contreparties });
  const [c] = voir([mvt("M", "2026-11-23", 600, NOM)]);
  assert.deepEqual([c.type, principal(c), relier(c).mouvements[0].mouvement_id, c.solutions.slice(1).map((s) => s.code)], ["mouvement", "rattacher", "M", ["banque", "normal"]]);
  for (const [mouvements, x, pourquoi] of [
    [[mvt("M", "2026-11-23", 600)], {}, "personne de nommé"],
    [[mvt("M", "2026-11-23", 900, NOM)], {}, "un autre montant"],
    [[mvt("M", "2026-11-23", 600, NOM), mvt("M2", "2026-11-23", 600, NOM)], {}, "deux virements pareils"],
    [[mvt("M", "2026-11-23", 600, NOM)], { services: [svc("b", {}, recue(600, "2026-11-22"))] }, "deux services pareils"],
    [[mvt("M", "2026-11-22", 600, NOM)], { services: [svc("b", {}, recue(200, "2026-11-22")), svc("c", {}, recue(400, "2026-11-22"))] }, "600 ou 200 et 400"],
    [[mvt("M", "2026-11-23", 600, { statut: "rapproche", ...NOM })], { parts: [part("M", "autre", null, 600, "divers")] }, "déjà expliqué par quelqu'un"],
  ]) assert.ok(voir(mouvements, x).every((q) => !principal(q)), pourquoi);
  // Le compte d'un partenaire se reconnaît aux fiches déjà rapprochées avec lui, ou à ce que la Banque a appris.
  const deja = { services: [svc("z", {}, recue(50, "2026-11-10"))], parts: [part("M0", "commission", "N-z", 50)] };
  const connu = (compte) => voir([mvt("M0", "2026-11-10", 50, { contrepartie: { compte: "123" } }), mvt("M", "2026-11-23", 600, { contrepartie: { compte, nom: "MR X" } })], deja)[0];
  assert.deepEqual([principal(connu("123")), principal(connu("456"))], ["rattacher", null]);
  const appris = (k) => voir([mvt("M", "2026-11-23", 600, { contrepartie: { compte: "77", nom: "นาย สมชาย" } })], { contreparties: [{ compte: "77", banque: "", nom_cle: "", genre: "partenaire", partenaire_id: "P1", ...k }] })[0];
  assert.deepEqual([principal(appris({})), codes(appris({ partenaire_id: "P2" })).includes("rattacher"), codes(appris({ genre: "client", client_id: "C" })).includes("rattacher")], ["rattacher", false, false], "un nom thaï se reconnaît par le compte appris, et celui d'un autre n'est jamais proposé");
});

test("jamais proposé : un autre partenaire connu, un mot courant, un mouvement pris par une vraie fiche, masqué, ignoré, du mauvais sens (RC-B03, RC-B04)", () => {
  const a = svc("a", {}, recue(600, "2026-11-22"));
  for (const [m, p, pourquoi] of [
    [mvt("M", "2026-11-23", 600, { contrepartie: { nom: "LAGON BLEU CO LTD" } }), [], "le virement d'un autre partenaire connu"],
    [mvt("M", "2026-11-23", 900), [], "un autre montant de quelqu'un d'inconnu"],
    [mvt("M", "2026-11-23", -600, NOM), [], "une sortie"],
    [mvt("M", "2026-11-29", 600), [], "trop tard, sans nom"],
    [mvt("M", "2026-11-23", 600, { masque: true, ...NOM }), [], "une ligne masquée"],
    [mvt("M", "2026-11-23", 600, { statut: "ignore", ...NOM }), [], "une ligne ignorée"],
    [mvt("M", "2026-11-23", 600, { statut: "rapproche", ...NOM }), [part("M", "commission", "N-z", 600)], "déjà une autre commission"],
    [mvt("M", "2026-11-23", 600, { statut: "rapproche" }), [part("M", "autre", null, 600, "divers")], "« autre » de quelqu'un d'inconnu"],
    [mvt("M", "2026-11-23", 600, { statut: "rapproche", ...NOM }), [part("M", "apport", null, 600)], "un apport de l'associée"],
    [mvt("M", "2026-11-23", 600, NOM), [{ ...part("M", "commission", "N-z", 600), statut: "propose" }], "la Banque le propose à une autre fiche"],
  ]) assert.ok(!codes(monde({ services: [a], mouvements: [m], parts: p })[0]).includes("rattacher"), pourquoi);
  const noms = (nom, banque) => C.constats({ cachees: [], mois: NOV, ajd: "2026-12-03", paiements: [], parts: [], factures: [], reponses: [], comptes: [COMPTE([mvt("M", "2026-11-23", 600, { contrepartie: { nom: banque } })])], entreprises: [{ id: "SECRET", devise: "THB", reglages: {}, reservations: [a.r], netDe: () => a.n, ecartees: new Set(), partenaires: [{ id: "P1", nom }, { id: "P3", nom: "Blue Horizon Resort" }], peut: () => true }] })[0];
  for (const [nom, banque, vu] of [["JP Boat", "LONGTAIL BOAT PHUKET", false], ["Blue Planet", "BLUE HORIZON RESORT", false], ["Lanta Diving Center", "SIAM DIVING", false], ["Lanta Diving Center", "LANTA DIVING CENTER CO LTD", true], ["JP Boat", "JP BOAT", true], ["Blue Planet", "BLUE PLANET CO", true], ["Siam Pearl Tour", "SIAM PEA", true], ["Koh Lanta Travel", "LANTA TRAVEL AGENCY", false]])
    assert.equal(principal(noms(nom, banque)) === "rattacher", vu, `${nom} / ${banque}`);
  // Une fiche que la Banque propose déjà ne se demande pas deux fois.
  assert.deepEqual(monde({ services: [a], mouvements: [mvt("M", "2026-11-22", 600, { statut: "propose", ...NOM })], parts: [{ ...part("M", "commission", "N-a", 600), statut: "propose" }] }), []);
});

test("payé des semaines plus tard, frais retenus, arrondi, en deux virements (RC-B02, B06, B08)", () => {
  const tard = monde({ services: [svc("a", { date_service: "2026-11-05" }, { commission_prevue: 600 })], mouvements: [mvt("M", "2026-11-19", 600, NOM)] })[0];
  assert.deepEqual([tard.type, principal(tard), relier(tard).valeurs], ["mouvement", "rattacher", [{ cle: "commission:N-a", valeurs: { commission_recue: 600, commission_recue_le: "2026-11-19", commission_recue_moyen: "virement", commission_partielle_le: null } }]]);
  const a = svc("a", {}, recue(600, "2026-11-11"));
  const [f] = monde({ services: [a], mouvements: [mvt("M", "2026-11-11", 595, NOM)] });
  assert.deepEqual([principal(f), relier(f).ecart, relier(f).mouvements[0].parts[0].montant], [null, 5, 595], "l'écart se montre");
  assert.ok(!codes(monde({ services: [a], mouvements: [mvt("M", "2026-11-11", 500, NOM)] })[0]).includes("rattacher"), "100 d'écart ne sont pas des frais");
  const apres = monde({ services: [a], mouvements: [mvt("M", "2026-11-11", 595, NOM)], parts: [part("M", "commission", "N-a", 595)] })[0];
  assert.deepEqual([apres.type, codes(apres), apres.empreinte], ["montant", ["banque", "corriger_montant", "normal"], C.empreinteAvecEcart(f, relier(f))], "la réponse gardée vaut pour la fiche telle qu'elle sera");
  assert.ok(!codes(monde({ services: [a], mouvements: [mvt("M", "2026-11-11", 300, NOM)], parts: [part("M", "commission", "N-a", 300)] })[0]).includes("corriger_montant"), "la moitié ne s'efface pas d'ici");
  const b = svc("a", { date_service: "2026-11-03" }, recue(600, "2026-11-20"));
  const deux = [mvt("M1", "2026-11-05", 300, NOM), mvt("M2", "2026-11-20", 300, NOM)];
  const [d] = monde({ services: [b], mouvements: deux });
  assert.deepEqual([principal(d), relier(d).mouvements.map((m) => [m.mouvement_id, m.parts[0].montant])], [null, [["M1", 300], ["M2", 300]]]);
  const [e] = monde({ services: [b], mouvements: deux, parts: [part("M2", "commission", "N-a", 300)] });
  assert.deepEqual([principal(e), relier(e).mouvements[0].mouvement_id], ["rattacher", "M1"], "le second déjà relié : l'autre complète");
});

test("une question par partenaire, pas par service ; le virement groupé se propose d'un bloc (RC-B05)", () => {
  const trois = ["a", "b", "c"].map((i) => svc(i, {}, recue(600, "2026-11-11")));
  const [c, ...reste] = monde({ services: trois, mouvements: [mvt("M", "2026-11-11", 1800, NOM)] });
  assert.deepEqual([reste.length, principal(c), c.fiches.length, c.montant, relier(c).mouvements[0].parts.length], [0, "rattacher", 3, 1800, 3]);
  const [inconnu, ...plus] = monde({ services: trois, mouvements: [mvt("M", "2026-11-11", 1800, { contrepartie: { nom: "MR SOMCHAI J" } })] });
  assert.deepEqual([plus.length, principal(inconnu), relier(inconnu).mouvements[0].parts.length, relier(inconnu).raison.vars.nom], [0, null, 3, "MR SOMCHAI J"]);
  const nets = ["a", "b", "c"].map((i) => svc(i, { paye_sur_place: false }, { net_prevu: 700, net_paye: 700, paye_le: "2026-11-11", paye_moyen: "virement", paye_lot: "L" }));
  const [n] = monde({ services: nets, mouvements: [mvt("M", "2026-11-11", -2100)] });
  assert.deepEqual([codes(n), principal(n)], [["rattacher", "banque", "paye_especes", "normal"], null], "« pas encore payé » n'est pas une réponse pour trois services");
  const douze = Array.from({ length: 12 }, (_, i) => svc(`s${i}`, { date_service: `2026-11-${String(i + 3).padStart(2, "0")}` }, { commission_prevue: 300 + i }));
  const r = monde({ services: douze });
  assert.deepEqual([r.length, r[0].type, r[0].fiches.length, codes(r[0]).filter((x) => x === "relancer").length], [1, "attendue", 12, 1], "une relance, douze services");
  assert.equal(new Set(monde({ services: [svc("a", {}, recue(600, "2026-11-11")), svc("b", { partenaire_id: "P2" }, recue(600, "2026-11-11"))] }).map((x) => x.id)).size, 2);
});

// ---- Les autres questions ------------------------------------------------------------------------------------------------------------------------------
test("rattaché et au bon montant : rien ; en banque sans rien de noté : noter la réception ; déjà facturé : le montant ne se corrige pas d'ici", () => {
  const a = svc("a", {}, recue(600, "2026-11-22"));
  const m = mvt("M", "2026-11-22", 600, { statut: "rapproche" });
  assert.deepEqual(monde({ services: [a], mouvements: [m], parts: [part("M", "commission", "N-a", 600)] }), []);
  assert.deepEqual(monde({ services: [a], parts: [part("M-ancien", "commission", "N-a", 600)] }), [], "rapproché dans un mois qui n'est pas affiché : la preuve compte quand même");
  assert.ok(!codes(monde({ services: [a], mouvements: [m], parts: [part("M", "commission", "N-a", 595)], factures: [{ reservation_id: "a", numero: "C", montant: 600 }] })[0]).includes("corriger_montant"));
  const [p] = monde({ services: [svc("a", {}, { commission_prevue: 600 })], mouvements: [m], parts: [part("M", "commission", "N-a", 600)] });
  assert.deepEqual([p.type, codes(p), p.solutions[0].valeurs[0].valeurs.commission_recue_le], ["pas_note", ["noter", "normal"], "2026-11-22"]);
  const [q] = monde({ services: [svc("a", {}, { commission_prevue: 600 })], mouvements: [m], parts: [part("M", "commission", "N-a", 200)] });
  assert.deepEqual(q.solutions[0].valeurs[0].valeurs, { commission_recue: 200, commission_partielle_le: "2026-11-22", commission_recue_moyen: "virement" }, "200 sur 600 : le reste est encore attendu");
});

test("moyen vide : « en espèces » ou une piste, jamais une question sans réponse utile", () => {
  const a = svc("a", {}, recue(600, "2026-11-22", ""));
  assert.deepEqual(monde({ services: [a] }).map((c) => [c.type, codes(c)]), [["moyen", ["moyen_especes", "banque", "normal"]]]);
  const [c] = monde({ services: [a], mouvements: [mvt("M", "2026-11-22", 600)] });
  assert.deepEqual([codes(c), relier(c).valeurs], [["rattacher", "moyen_especes", "banque", "normal"], [{ cle: "commission:N-a", valeurs: { commission_recue_moyen: "virement" } }]]);
  const net = svc("n", { paye_sur_place: false }, { net_prevu: 700, net_paye: 700, paye_le: "2026-11-22" });
  assert.deepEqual(monde({ services: [net] }), [], "un net sans moyen et sans mouvement : rien d'utile à demander");
  assert.deepEqual(relier(monde({ services: [net], mouvements: [mvt("M", "2026-11-22", -700)] })[0]).mouvements[0].parts, [{ cible: "net", cible_id: "N-n", montant: 700 }]);
});

test("net payé par virement sans sortie ; versements de moyens différents ; sortie plus grande que le noté ; déjà un autre net dans le mouvement", () => {
  const net = (x) => svc("n", { paye_sur_place: false }, { net_prevu: 700, net_paye: 700, paye_le: "2026-11-22", paye_moyen: "virement", ...x });
  const [c] = monde({ services: [net()] });
  assert.deepEqual([c.type, codes(c), principal(c)], ["introuvable", ["banque", "paye_especes", "pas_paye", "normal"], null]);
  const v = (montant, moyen) => ({ date: "2026-11-22", montant, moyen, lot: moyen });
  assert.deepEqual(monde({ services: [net({ paye_versements: [v(300, "especes"), v(400, "virement")] })] }), []);
  assert.deepEqual(monde({ services: [net()], mouvements: [mvt("S", "2026-11-22", -720)], parts: [part("S", "net", "N-n", 720)] }), [], "l'écran Dû pose déjà cette question (migration 255)");
  const s = mvt("S", "2026-11-22", -1600, NOM);
  const [d] = monde({ services: [net()], mouvements: [s], parts: [part("S", "autre", null, 1000, "divers"), part("S", "net", "N-autre", 600)] });
  assert.deepEqual(relier(d).mouvements[0].vu.map((x) => [x.montant, x.prendre]), [[1000, 700], [600, 0]], "la part de l'autre net n'est pas touchée");
});

test("paiement d'un client : reconnu à son nom ; deux virements du même montant sont deux paiements (RC-B01) ; converti (RC-A09)", () => {
  const p = (id, x = {}) => ({ id, entite_id: "SECRET", dossier_id: "D", montant: 500, date: "2026-11-12", moyen: "virement", client: "John Smith", ...x });
  const voir = (paiements, x = {}) => monde({ paiements, ...x });
  const types = (...a) => voir(...a).map((c) => [c.type, c.fiche_id]);
  assert.deepEqual(types([p("1")]), [["introuvable", "1"]]);
  assert.equal(principal(voir([p("1")], { mouvements: [mvt("M", "2026-11-12", 500, { contrepartie: { nom: "MR JOHN SMITH" } })] })[0]), "rattacher");
  assert.ok(!codes(voir([p("1")], { mouvements: [mvt("M", "2026-11-12", 500, { contrepartie: { nom: "LAGON BLEU CO" } })] })[0]).includes("rattacher"), "le virement d'un partenaire n'est pas celui d'un client");
  assert.deepEqual(types([p("1", { montant: -500 })]), [], "un remboursement n'est pas cherché ici");
  assert.deepEqual(types([p("1", { origine_montant: 13, origine_devise: "USD" })]), [], "payé en dollars : aucun compte en dollars");
  const [k] = voir([p("1", { montant: 100, devise: "CHF", origine_montant: 4000, origine_devise: "THB" })], { mouvements: [mvt("M", "2026-11-12", 4000)] });
  assert.deepEqual([k.montant, codes(k)], [4000, ["banque", "autrement", "normal"]], "dossier en francs payé en bahts : la Banque refuserait, on ne le propose pas");
  const double = [p("1"), p("2", { date: "2026-11-13" })];
  const un = [mvt("M", "2026-11-12", 500)];
  const [d, ...reste] = voir(double, { mouvements: un });
  assert.deepEqual([reste.length, d.type, d.fiche_id, d.autre.fiche_id, codes(d), principal(d)], [0, "doublon", "2", "1", ["normal", "supprimer_paiement", "banque"], null], "effacer n'est ni le premier geste ni le principal");
  assert.equal(voir(double, { mouvements: un, parts: [part("M", "paiement", "2", 500)] })[0].fiche_id, "1", "la banque prouve le second : c'est le premier qui est en trop");
  const deux = [mvt("M", "2026-11-12", 500, { contrepartie: { nom: "MR JOHN SMITH" } }), mvt("M2", "2026-11-13", 500, { contrepartie: { nom: "MRS JANE SMITH" } })];
  const couple = voir(double, { mouvements: deux });
  const quoi = (l) => l.map((q) => [q.type, q.fiches.length, relier(q).mouvements.map((m) => [m.mouvement_id, m.parts[0].cible_id])]);
  assert.deepEqual(quoi(couple), [["introuvable", 2, [["M", "1"], ["M2", "2"]]]], "deux virements pareils, un chacun");
  assert.deepEqual(types(double, { mouvements: deux, parts: [part("M", "paiement", "1", 500)] }).filter(([t]) => t === "doublon"), []);
  assert.deepEqual(types(double), [["introuvable", "1"]], "aucun virement : rien ne dit que c'est un doublon");
  assert.deepEqual(types(double.map((x) => ({ ...x, moyen: "especes" }))), [], "des espèces ne s'accusent pas");
});

test("doublon répondu ou retiré : le premier paiement, retenu pendant la question, retrouve la sienne avec le seul virement à rattacher", () => {
  const p = (id, date) => ({ id, entite_id: "SECRET", dossier_id: "D", montant: 500, date, moyen: "virement", client: "John Smith" });
  const paiements = [p("1", "2026-11-12"), p("2", "2026-11-13")];
  const mouvements = [mvt("M", "2026-11-12", 500)];
  const [d] = monde({ paiements, mouvements });
  assert.deepEqual([d.type, d.fiche_id, d.autre.fiche_id], ["doublon", "2", "1"]);
  const deux = { entite_id: "SECRET", cle: d.fiches[0].cle, empreinte: d.empreinte, reponse: "normal" };
  for (const apres of [{ paiements, mouvements, reponses: [deux] }, { paiements: [paiements[0]], mouvements }]) {
    const [c, ...reste] = monde(apres);
    assert.deepEqual([reste.length, c.type, c.fiche_id, relier(c).mouvements[0].mouvement_id, principal(c)], [0, "introuvable", "1", "M", null]);
    assert.deepEqual(monde({ ...apres, parts: [part("M", "paiement", "1", 500)] }), [], "le virement rattaché, plus rien n'est demandé");
  }
});

test("une facture dont le dossier est supprimé, une part qui a perdu sa fiche : « rien à faire » se retient", () => {
  const base = { orphelines: [{ entite_id: "SECRET", reservation_id: "R0", libelle: "Tour", deja_facture: 600, devise: "THB" }], factures: [{ id: "F", entite_id: "SECRET", reservation_id: "R0", numero: "COM-9", montant: 600, date_facture: "2026-11-04" }] };
  const [c] = monde(base);
  assert.deepEqual([c.type, c.fiches[0].cle, codes(c), principal(c), c.pourquoi.vars.numeros], ["facture_orpheline", "facture:R0", ["normal", "avoir"], null, "COM-9"]);
  const rep = { entite_id: "SECRET", cle: "facture:R0", empreinte: c.empreinte, reponse: "normal" };
  assert.deepEqual([monde({ ...base, reponses: [rep] }).length, monde({ ...base, reponses: [{ ...rep, empreinte: "1" }] }).length, monde({ ...base, mois: "2026-10" }).length], [0, 1, 0]);
  const perdue = { ...part("M", "commission", "N-partie", 600), cible_entite_id: "SECRET" };
  const x = { mouvements: [mvt("M", "2026-11-12", 600, { statut: "rapproche", ...NOM })], parts: [perdue], disparues: [perdue.id] };
  const [d] = monde(x);
  assert.deepEqual([d.type, d.fiches[0].cle, codes(d)], ["disparue", `part:${perdue.id}`, ["banque", "normal"]]);
  const avec = monde({ ...x, services: [svc("a", {}, recue(600, "2026-11-12"))] });
  assert.deepEqual([avec.length, avec[0].type, relier(avec[0]).mouvements[0].vu, principal(avec[0])], [1, "introuvable", [{ id: perdue.id, montant: 600, prendre: 600 }], null], "une autre fiche du même partenaire colle : elle la reprend, une seule question");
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
  assert.deepEqual(codes(monde({ services: [a], reponses: null })[0]), ["banque", "autrement", "pas_recu"]);
  assert.equal(C.empreinteAttendue(400), monde({ services: [svc("b", { date_service: "2026-11-20" }, { commission_prevue: 400 })] })[0].empreinte, "« pas encore reçu » garde sa réponse sur la commission redevenue attendue");
});

test("droits : on ne propose que ce que la personne peut faire ; en lecture, le message se copie sans rien enregistrer (RC-B21)", () => {
  const x = { services: [svc("a", {}, recue(600, "2026-11-22"))], mouvements: [mvt("M", "2026-11-22", 600, NOM)] };
  assert.deepEqual(codes(monde({ ...x, peut: (c) => c !== "dossiers.ecrire" })[0]), ["banque"]);
  assert.deepEqual(codes(monde({ ...x, comptes: [COMPTE(x.mouvements, { rapproche: false })] })[0]), ["banque", "autrement", "pas_recu", "normal"], "sans « banque.rapprocher » dans l'entreprise du compte");
  const lecture = monde({ services: [svc("b", {}, { commission_prevue: 400 })], peut: (c) => c !== "dossiers.ecrire" })[0];
  assert.deepEqual([codes(lecture), lecture.solutions[1].copie], [["banque", "relancer"], true]);
});

test("reçu en espèces : moins que prévu reste à recevoir, ou se solde avec un motif (RC-A07) ; pas encore reçu garde le montant (RC-B20)", () => {
  const [c] = monde({ services: [svc("b", {}, { commission_prevue: 405 })] });
  const s = c.solutions.find((x) => x.code === "recu_especes");
  const v = (saisie) => (C.valeursSolution(s, c, { date: "2026-11-25", ...saisie }) || [{ valeurs: null }])[0].valeurs;
  assert.deepEqual(v({ montant: 100, suite: "plus_tard" }), { commission_recue: 100, commission_partielle_le: "2026-11-25", commission_recue_moyen: "especes" });
  assert.equal(v({ montant: 100, suite: "solder" }), null, "solder sans dire pourquoi : refusé");
  assert.deepEqual([v({ montant: 100, suite: "solder", motif_ecart: "rabais" }).commission_ecart_motif, v({ montant: 405 }).commission_recue_le, v({ montant: 500 })], ["rabais", "2026-11-25", null]);
  const [d] = monde({ services: [svc("a", {}, { commission_recue: 600, commission_recue_le: "2026-11-11", commission_recue_moyen: "virement" })] });
  assert.equal(C.valeursSolution(d.solutions.find((x) => x.code === "pas_recu"), d)[0].valeurs.commission_prevue, 600);
});

test("un service annulé, un dossier annulé ou un service sans date ne font pas poser de question sur ce qui n'est pas noté", () => {
  for (const x of [{ statut: "annule" }, { date_service: null }, { paye_sur_place: false }]) assert.deepEqual(monde({ services: [svc("b", x, { commission_prevue: 400 })] }), []);
  assert.deepEqual(monde({ services: [svc("b", { date_service: "2026-11-10" }, { commission_prevue: 0 })] }), []);
});

test("commission soldée avec une date antérieure au versement partiel : la plus tardive compte, comme pour la facture", () => {
  assert.deepEqual([C.recueLe({ commission_recue_le: "2026-11-10", commission_partielle_le: "2026-11-20" }), C.recueLe({ commission_recue_le: "2026-11-21", commission_partielle_le: null }), C.recueLe(null)], ["2026-11-20", "2026-11-21", null]);
});

test("façons d'arriver à une somme : aucune, une, plusieurs", () => {
  assert.deepEqual([C.facons([600, 400, 200], 1000), C.facons([600, 400], 700).n, C.facons([600, 400, 200], 600).n, C.facons([], 5).n, C.facons([100, 100], 100).n], [{ n: 1, choisis: [1, 0] }, 0, 2, 0, 2]);
});

// ---- Sur la démo, avec les vraies fonctions d'écriture --------------------------------------------------------------------------------------------------------
const { etat, recharger } = await import("../src/gestion/js/etat.mjs");
const { creer } = await import("../src/gestion/js/store-local.mjs");
const { accesDeLaPersonne } = await import("../src/gestion/js/comptabilite-personne.mjs");
const { chargerMois, chargerQuestions } = await import("../src/gestion/js/comptabilite-donnees.mjs");
const { executer } = await import("../src/gestion/js/controles-compta-actions.mjs");
const { contexteEntreprise } = await import("../src/gestion/js/contexte-entreprise.mjs");
const CLE = "gestion-zwald-demo-v13";
// La démo se date par rapport à aujourd'hui et le tirage des variantes suit : sans jour fixe, le calendrier décidait de ce que ces essais jouaient, et la suite
// tombait certains jours seulement. Début, milieu et fin de mois, changement d'année.
const JOURS = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-31", "2027-01-01"];
let AJD, MOIS;
function leJour(jour) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: new Date(`${jour}T10:00:00Z`) });
  AJD = jour;
  MOIS = new Date(Date.UTC(+jour.slice(0, 4), +jour.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
}
async function ouvrir(donnees = null) {
  if (donnees) stock.set(CLE, donnees);
  etat.store = await creer({});
  etat.session = await etat.store.session();
  await recharger();
}
const questions = async () => (await chargerQuestions(await chargerMois({ acces: accesDeLaPersonne(), mois: MOIS, ajd: AJD }))).constats;
const lire = () => JSON.parse(stock.get(CLE));
const SAISIE = { moyen: "especes", montant: 1, motif: "Compensé avec un autre service" };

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
  // Le versement noté deux fois : la banque n'en montre qu'un.
  const seul = libres(1)[3];
  if (seul && p) (Object.assign(seul, { montant: Number(p.montant), date: `${MOIS}-12`, contrepartie: {}, statut: "a_expliquer" }), (d.banque_rapprochements = d.banque_rapprochements.filter((x) => x.mouvement_id !== seul.id)));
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
  const couverts = new Set();
  for (const jour of JOURS) {
    leJour(jour);
    stock.delete(CLE);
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
        if (["banque", "avoir"].includes(s.code)) continue; // un lien, rien ne s'écrit
        const cle = `${c.type}/${c.cible}/${s.code}${(s.mouvements || []).some((m) => m.rouvrir) ? "+" : ""}`;
        if ((vues.get(cle) || 0) >= 2) continue;
        vues.set(cle, (vues.get(cle) || 0) + 1);
        await ouvrir(brut);
        const menu = etat.entiteId;
        assert.notEqual(menu, c.entite_id, "le menu est sur l'agence");
        const ici = (await questions()).find((x) => x.id === c.id);
        await executer(ici, ici.solutions.find((x) => x.code === s.code), { saisie: { ...SAISIE, date: AJD, montant: c.fiches[0].attendu || c.montant }, ajd: AJD });
        const apres = await questions();
        const d = lire();
        const b = JSON.parse(brut);
        for (const t of ["reservations", "reservations_nets", "paiements", "dossiers", "documents", "fiduciaire_factures", "comptabilite_reponses"]) {
          const anciennes = new Map((b[t] || []).map((x) => [x.id, JSON.stringify(x)]));
          for (const x of d[t] || []) if (anciennes.get(x.id) !== JSON.stringify(x)) assert.equal(x.entite_id, c.entite_id, `${cle} : ${t} écrit dans une autre entreprise`);
          for (const x of (b[t] || []).filter((y) => !(d[t] || []).some((z) => z.id === y.id))) assert.equal(x.entite_id, c.entite_id, `${cle} : ${t} effacé dans une autre entreprise`);
        }
        assert.equal(etat.entiteId, menu, "le menu n'a pas bougé");
        const demandees = (l) => new Set(l.flatMap((x) => x.fiches.map((f) => f.cle)));
        assert.ok(!c.fiches.some((f) => demandees(apres).has(f.cle)), `${cle} : la question est toujours là`);
        // Une question de doublon porte DEUX paiements : l'autre, retenu tant qu'elle était ouverte, retrouve ensuite la sienne. Elle seule, et pas un nouveau doublon.
        const rendue = c.autre ? `paiement:${c.autre.fiche_id}` : null;
        assert.deepEqual([...demandees(apres)].filter((x) => x !== rendue && !demandees(avant).has(x)), [], `${cle} (${jour}) : une autre question est apparue`);
        assert.ok(!apres.some((q) => q.type === "doublon" && q.fiches.some((f) => f.cle === rendue)), `${cle} (${jour}) : le doublon se repose à l'envers`);
        // Le relevé reste juste : aucun mouvement n'est expliqué au-delà de son montant.
        for (const m of d.banque_mouvements) assert.ok(d.banque_rapprochements.filter((p) => p.mouvement_id === m.id && p.statut === "valide").reduce((t, p) => t + Math.round(p.montant * 100), 0) <= Math.abs(Math.round(m.montant * 100)));
      }
    }
    for (const k of vues.keys()) couverts.add(k.split("/")[2]);
  }
  for (const code of ["rattacher", "rattacher+", "corriger_montant", "autrement", "pas_recu", "pas_paye", "moyen_especes", "recu_especes", "relancer", "attendre", "normal", "supprimer_paiement"]) assert.ok(couverts.has(code), `${code} jamais essayé`);
});

test("redécouper un mouvement : tout ou rien, et rien si quelqu'un a bougé entre-temps", async () => {
  leJour("2026-12-08");
  await ouvrir();
  stock.delete(CLE);
  await ouvrir();
  const c = (await questions()).find((x) => x.type === "facture_introuvable");
  const s = c.solutions.find((x) => x.code === "rattacher");
  const M = s.mouvements[0].mouvement_id;
  const parts = () => lire().banque_rapprochements.filter((p) => p.mouvement_id === M && p.statut === "valide").map((p) => [p.cible, p.montant, p.libelle]).sort();
  const origine = parts();
  const net = () => lire().reservations_nets.find((n) => n.id === c.fiche_id);
  // Une réponse = un seul appel.
  const vrai = etat.store.comptaRepondre;
  let appels = 0;
  etat.store.comptaRepondre = function (p) { appels++; return vrai.call(this, p); };
  for (const nom of ["banqueRpc", "modifier", "inserer", "supprimer"]) { const f = etat.store[nom]; etat.store[nom] = function (...a) { appels += 100; return f.apply(this, a); }; }
  // Le mouvement ou la fiche a changé depuis l'affichage : rien ne s'écrit.
  const autre = structuredClone(s);
  autre.mouvements[0].vu[0].montant = 1500;
  await assert.rejects(executer(c, autre, { ajd: AJD }), /vient de changer/);
  const fiche = structuredClone(c);
  fiche.fiches[0].vu.commission_recue = 1;
  await assert.rejects(executer(fiche, s, { ajd: AJD }), /vient de changer/);
  assert.deepEqual(parts(), origine);
  // La banque rattache cette commission pendant que « pas encore reçu » est affiché (RC-A08).
  appels = 0;
  await executer(c, s, { ajd: AJD });
  assert.equal(appels, 1, "une seule écriture");
  assert.deepEqual(parts(), [["autre", 1000, "remboursement à reverser au client"], ["commission", 600, ""]]);
  await assert.rejects(executer(c, s, { ajd: AJD }), /vient de changer/, "un second clic n'écrit rien");
  await assert.rejects(executer(c, c.solutions.find((x) => x.code === "pas_recu"), { ajd: AJD }), /vient de changer/);
  assert.equal(net().commission_recue, 600);
  // Interbloquée avec un geste de la Banque : une réponse qui touche un mouvement ne se rejoue pas, les questions se relisent ; « espèces » se rejoue une fois.
  const interbloque = () => Object.assign(new Error("deadlock detected"), { code: "40P01" });
  appels = 0;
  etat.store.comptaRepondre = async () => { appels++; throw interbloque(); };
  await assert.rejects(executer(c, s, { ajd: AJD }), (e) => e.perime === true && /rien n'a été enregistré/.test(e.message));
  assert.equal(appels, 1);
  appels = 0;
  await assert.rejects(executer(c, { code: "moyen_especes" }, { ajd: AJD }), (e) => !e.perime && /recommencez/.test(e.message));
  assert.equal(appels, 2);
  appels = 0;
  etat.store.comptaRepondre = async () => { if (!appels++) throw interbloque(); return { nets: [] }; };
  await executer(c, { code: "moyen_especes" }, { ajd: AJD });
  assert.equal(appels, 2);
  // Le service ne se relit pas : le paiement ne s'annule pas sur ce que l'écran avait.
  const nets = etat.store.netsReservations;
  etat.store.netsReservations = async () => [];
  await assert.rejects(executer({ ...c, cible: "net" }, { code: "pas_paye" }, { ajd: AJD }), /pas pu être relu/);
  etat.store.netsReservations = nets;
  // Réseau coupé : la personne sait que la réponse est passée en entier ou pas du tout.
  etat.store.comptaRepondre = () => Promise.reject(new TypeError("Failed to fetch"));
  await assert.rejects(executer(c, s, { ajd: AJD }), /en entier, ou pas du tout/);
});

test("paiement du client : retirer le second seulement si l'autre est encore là, et le total du dossier ne tombe pas à zéro (RC-A01, RC-A06)", async () => {
  leJour("2026-12-08");
  await ouvrir();
  stock.delete(CLE);
  await ouvrir();
  const d = lire();
  const p = d.paiements.find((x) => Number(x.montant) > 0 && d.documents.some((y) => y.dossier_id === x.dossier_id && y.type === "facture"));
  const jumeau = { ...p, id: crypto.randomUUID() };
  d.paiements.push(jumeau);
  await ouvrir(JSON.stringify(d));
  const vu = (x) => ({ montant: x.montant, date: x.date, moyen: x.moyen, dossier_id: x.dossier_id });
  const fiche = (x) => ({ cle: `paiement:${x.id}`, cible: "paiement", fiche_id: x.id, dossier_id: x.dossier_id, empreinte: "x", rattache: 0, vu: vu(x), lots: [null], date: x.date, montant: x.montant, attendu: 0 });
  const constat = { entite_id: p.entite_id, cible: "paiement", fiches: [fiche(jumeau)], autre: { fiche_id: p.id, vu: vu(p), rattache: 0 } };
  const resumeDe = () => contexteEntreprise(p.entite_id).resumes().find((r) => r.dossier.id === p.dossier_id);
  const total = resumeDe().total;
  await executer({ ...constat, fiches: [fiche(p)] }, { code: "autrement" }, { ajd: AJD, saisie: { moyen: "especes" } });
  assert.deepEqual([lire().paiements.find((x) => x.id === p.id).moyen, resumeDe().total], ["especes", total]);
  await assert.rejects(executer(constat, { code: "supprimer_paiement" }, { ajd: AJD }), /vient de changer/, "l'autre paiement a changé");
  const bon = { ...constat, autre: { fiche_id: p.id, vu: { ...vu(p), moyen: "especes" }, rattache: 0 } };
  const sans = lire();
  sans.paiements = sans.paiements.filter((x) => x.id !== p.id);
  const garde = JSON.stringify(lire());
  await ouvrir(JSON.stringify(sans));
  await assert.rejects(executer(bon, { code: "supprimer_paiement" }, { ajd: AJD }), /vient de changer/, "un collègue a déjà retiré l'autre");
  assert.ok(lire().paiements.some((x) => x.id === jumeau.id));
  await ouvrir(garde);
  await executer(bon, { code: "supprimer_paiement" }, { ajd: AJD });
  assert.deepEqual([lire().paiements.some((x) => x.id === jumeau.id), lire().paiements.some((x) => x.id === p.id), resumeDe().total], [false, true, total]);
});

test("RC-A21 : 200 déjà rattachés sans être notés, 400 arrivent sur 600 attendus : la réponse note 600 et solde", () => {
  const b = svc("b", { date_service: "2026-11-21" }, { commission_prevue: 600 });
  const questions = monde({ services: [b], mouvements: [mvt("M200", "2026-11-22", 200, { statut: "rapproche" }), mvt("M400", "2026-11-23", 400, { contrepartie: { nom: "GROTTES EXEMPLE CO" } })], parts: [part("M200", "commission", "N-b", 200)] });
  const c = questions.find((q) => relier(q) && JSON.stringify(relier(q)).includes("M400"));
  assert.ok(c, "le virement de 400 est proposé");
  const texte = JSON.stringify(relier(c));
  assert.match(texte, /"commission_recue":600/);
  assert.doesNotMatch(texte, /"commission_recue":400/);
  assert.match(texte, /"commission_recue_le":"2026-11-23"/);
});

// L'Assistant lit les services triés par identifiant, l'écran par date de création. La carte garde l'empreinte de l'Assistant et l'écran la recalcule au
// clic : un autre ordre la faisait refuser, « cette question a changé », alors que rien n'avait bougé (14.12.2026).
test("l'ordre de lecture ne change ni la question ni l'empreinte de sa carte : services, parts déjà là, plusieurs virements", async () => {
  const { empreinteQuestion } = await import("../src/gestion/js/agent-argent-questions.mjs");
  const vues = (entree) => monde(entree).map((c) => [c, c.solutions.filter((s) => s.code === "rattacher").map((s) => empreinteQuestion(c, s))]);
  const inverse = (e) => ({ ...e, services: [...e.services].reverse(), parts: [...(e.parts || [])].reverse(), mouvements: [...e.mouvements].reverse() });
  const trois = [["a", "2026-11-20", 300], ["b", "2026-11-21", 600], ["c", "2026-11-22", 400]].map(([id, d, m]) => svc(id, { date_service: d }, recue(m, "2026-11-22")));
  const preuve = { services: trois, mouvements: [mvt("M1300", "2026-11-23", 1300, NOM)] };
  assert.equal(relier(monde(preuve)[0]).mouvements[0].parts.length, 3, "le cas joué est bien celui d'un virement pour trois services");
  assert.deepEqual(vues(inverse(preuve)), vues(preuve));
  const vagues = [part("M2000", "autre", null, 700, "un"), part("M2000", "autre", null, 1300, "deux")];
  const redecoupe = { services: trois, mouvements: [mvt("M2000", "2026-11-23", 2000, { statut: "rapproche", ...NOM })], parts: vagues };
  assert.ok(relier(monde(redecoupe)[0]).mouvements[0].rouvrir, "le cas joué redécoupe bien des parts déjà là");
  assert.deepEqual(vues(inverse(redecoupe)), vues(redecoupe));
  const pareils = { services: ["d", "e"].map((id) => svc(id, {}, recue(500, "2026-11-22"))), mouvements: [mvt("M1", "2026-11-22", 500, NOM), mvt("M2", "2026-11-23", 500, NOM)] };
  assert.deepEqual(vues(inverse(pareils)), vues(pareils));
});
