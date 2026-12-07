// D15 (refonte, lot Listes, 06.12.2026) : prévenir à la saisie, sans jamais bloquer. Service daté d'avant aujourd'hui, net au-dessus du prix de
// vente, contrat du partenaire échu. Le calcul (avertissements-saisie-calc.mjs, etatContratCalc) sans navigateur ; puis le vrai écran « Nouveau
// dossier » de la démo avec un DOM minimal (aides-dom.mjs). Données inventées de la démo.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installerDom } from "./aides-dom.mjs";
import { datePassee, netTotalLigne, netAuDessus, avertissementContrat, avertissementsLignes } from "../src/gestion/js/avertissements-saisie-calc.mjs";
import { etatContratCalc, ajouterJoursIso } from "../src/gestion/js/contrat-calc.mjs";
import { TOUTES_PERMISSIONS } from "../src/gestion/js/defauts.mjs";

const AJD = "2026-12-06";
const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const ligne = (id, extra = {}) => ({ id, kind: "ligne", partenaire_id: "P1", date_service: "2026-12-20", unite: 1200, qte: 2, net: 800, ...extra });

// ---- Le calcul ----------------------------------------------------------------------------------------------------------------------------
test("date passée : strictement avant aujourd'hui ; date absente ou illisible, rien à dire", () => {
  assert.equal(datePassee("2026-12-05", AJD), true);
  assert.equal(datePassee("2026-12-06", AJD), false, "aujourd'hui n'est pas passé");
  assert.equal(datePassee("2026-12-07", AJD), false);
  for (const v of [null, undefined, "", "bientôt", "06.12.2026"]) assert.equal(datePassee(v, AJD), false, String(v));
  assert.equal(datePassee("2026-12-05", ""), false, "sans jour de référence, aucun avertissement inventé");
});

test("net au-dessus du prix : le total de la ligne, dans la même devise seulement", () => {
  assert.equal(netTotalLigne({ net: 800, qte: 2 }), 1600);
  assert.equal(netTotalLigne({ net: "800", qte: null }), 800, "sans quantité, une unité (comme le net prévu du service)");
  assert.equal(netTotalLigne({ net: 33.33, qte: 3 }), 99.99);
  assert.equal(netTotalLigne({ qte: 2 }), null, "net absent");
  assert.equal(netTotalLigne({ net: null }), null);
  assert.equal(netTotalLigne({ net: "abc" }), null);
  // 2 × 800 = 1 600 contre 2 × 1 200 = 2 400 : rien. 2 × 1 300 = 2 600 contre 2 400 : à dire.
  assert.equal(netAuDessus(ligne("a"), { deviseVente: "THB", deviseNet: "THB" }), null);
  assert.deepEqual(netAuDessus(ligne("a", { net: 1300 }), { deviseVente: "THB", deviseNet: "THB" }), { net: 2600, vente: 2400 });
  assert.equal(netAuDessus(ligne("a", { net: 1200 }), { deviseVente: "THB", deviseNet: "THB" }), null, "net égal au prix : pas au-dessus");
  assert.equal(netAuDessus(ligne("a", { net: 1200.01 }), { deviseVente: "THB", deviseNet: "THB" })?.net, 2400.02);
  // Devises différentes, ou inconnue d'un seul côté : jamais comparées.
  assert.equal(netAuDessus(ligne("a", { net: 99999 }), { deviseVente: "EUR", deviseNet: "THB" }), null);
  assert.equal(netAuDessus(ligne("a", { net: 99999 }), { deviseVente: "EUR", deviseNet: "" }), null);
  assert.deepEqual(netAuDessus(ligne("a", { net: 1300 }), { deviseVente: "", deviseNet: "" }), { net: 2600, vente: 2400 }, "aucune devise des deux côtés : même monnaie");
  // Sans net, sans prix, offert, texte : rien à comparer.
  assert.equal(netAuDessus(ligne("a", { net: null }), { deviseVente: "THB", deviseNet: "THB" }), null);
  assert.equal(netAuDessus(ligne("a", { unite: null, net: 500 }), { deviseVente: "THB", deviseNet: "THB" }), null, "prix pas encore saisi");
  assert.equal(netAuDessus(ligne("a", { unite: 0, net: 500 }), { deviseVente: "THB", deviseNet: "THB" }), null, "prix à 0");
  assert.equal(netAuDessus(ligne("a", { offert: true, unite: 0, net: 500 }), { deviseVente: "THB", deviseNet: "THB" }), null, "service offert : son net est normal");
  assert.equal(netAuDessus({ kind: "texte", net: 5000 }, { deviseVente: "THB", deviseNet: "THB" }), null);
  assert.equal(netAuDessus(null), null);
  // Prix donné en montant fixe, sans quantité.
  assert.deepEqual(netAuDessus({ kind: "ligne", montant: 1000, unite: null, qte: null, net: 1100 }, { deviseVente: "THB", deviseNet: "THB" }), { net: 1100, vente: 1000 });
});

test("contrat : la règle de la fiche partenaire, et le contrat qui finit avant le service", () => {
  const p = (contrat) => ({ id: "P1", nom: "Longtail démo", categorie: "operateur", contrat });
  // La règle de la fiche (etatContrat) : fini quand la fin est avant aujourd'hui, bientôt dans les 30 jours.
  assert.deepEqual(etatContratCalc(p({ fin: "2026-12-05" }), AJD), { fin: "2026-12-05", fini: true, bientot: false, code: "fini" });
  assert.deepEqual(etatContratCalc(p({ fin: "2026-12-06" }), AJD), { fin: "2026-12-06", fini: false, bientot: true, code: "attention" }, "le jour même : pas encore fini");
  assert.equal(etatContratCalc(p({ fin: ajouterJoursIso(AJD, 30) }), AJD).bientot, true);
  assert.equal(etatContratCalc(p({ fin: ajouterJoursIso(AJD, 31) }), AJD).code, "ok");
  assert.equal(etatContratCalc(p({ fin: "2027-06-01", etat: "attention" }), AJD).code, "attention", "« À surveiller » posé à la main");
  assert.deepEqual([etatContratCalc(p({}), AJD).fin, etatContratCalc({ id: "x" }, AJD).code, etatContratCalc(null, AJD).code], [null, "ok", "ok"]);
  assert.equal(ajouterJoursIso("2026-12-31", 1), "2027-01-01");

  assert.deepEqual(avertissementContrat(p({ fin: "2026-11-30" }), "2026-12-20", AJD), { code: "contrat_echu", partenaire_id: "P1", nom: "Longtail démo", fin: "2026-11-30" });
  assert.equal(avertissementContrat(p({ fin: "2026-11-30" }), "", AJD).code, "contrat_echu", "échu, même sans date de service");
  assert.equal(avertissementContrat(p({ fin: "2026-11-30" }), "2026-11-20", AJD), null, "service daté pendant le contrat : couvert, même si le contrat a pris fin depuis");
  assert.equal(avertissementContrat(p({ fin: "2026-11-30" }), "2026-11-30", AJD), null, "le dernier jour du contrat est couvert");
  assert.equal(avertissementContrat(p({ fin: "2026-11-30" }), "2026-12-01", AJD).code, "contrat_echu", "le lendemain ne l'est plus");
  assert.deepEqual(avertissementContrat(p({ fin: "2027-01-20" }), "2027-02-15", AJD), { code: "contrat_avant_service", partenaire_id: "P1", nom: "Longtail démo", fin: "2027-01-20" });
  assert.equal(avertissementContrat(p({ fin: "2027-01-20" }), "2027-01-20", AJD), null, "le dernier jour du contrat est couvert");
  assert.equal(avertissementContrat(p({ fin: "2027-01-20" }), "", AJD), null, "date absente : rien à comparer");
  assert.equal(avertissementContrat(p({ fin: "2027-01-20" }), "2026-12-20", AJD), null);
  assert.equal(avertissementContrat(p({}), "2027-02-15", AJD), null, "contrat sans date de fin");
  assert.equal(avertissementContrat(null, "2027-02-15", AJD), null);
  assert.equal(avertissementContrat({ id: "A", nom: "Apporteur", categorie: "apporteur", contrat: { fin: "2020-01-01" } }, "", AJD), null, "un apporteur n'a pas de contrat de partenaire");
});

test("plusieurs services : chaque ligne a ses avertissements, le contrat se dit une fois par partenaire", () => {
  const partenaires = { P1: { id: "P1", nom: "Longtail démo", contrat: { fin: "2026-11-01" } }, P2: { id: "P2", nom: "Speedboat démo", contrat: { fin: "2027-06-01" } } };
  const contexte = { ajd: AJD, partenaireDe: (id) => partenaires[id] || null, voitNets: true, taxi: false, deviseVente: "THB", deviseNet: "THB" };
  const lignes = [
    ligne("a", { date_service: "2026-12-01" }),
    ligne("b", { net: 1300 }),
    ligne("c", { partenaire_id: "P2", date_service: "2026-12-02", net: 100 }),
    ligne("d", { partenaire_id: "P2", date_service: "2026-12-30", net: 100 }),
    { id: "t", kind: "texte", libelle: "Note", partenaire_id: "P1" },
    ligne("e", { partenaire_id: null, date_service: null, net: null }),
  ];
  const r = avertissementsLignes(lignes, contexte);
  assert.deepEqual(r.get("a").map((x) => x.code), ["date_passee", "contrat_echu"], "date passée et contrat échu, sur la première ligne du partenaire");
  assert.deepEqual(r.get("b").map((x) => x.code), ["net_superieur"], "le contrat n'est pas répété sur la seconde ligne du même partenaire");
  assert.deepEqual(r.get("c").map((x) => x.code), ["date_passee"]);
  assert.equal(r.has("d"), false);
  assert.equal(r.has("t"), false, "une note n'a rien à vérifier");
  assert.equal(r.has("e"), false, "sans date, sans net, sans partenaire : rien");
  assert.deepEqual(avertissementsLignes([], contexte).size, 0);
  assert.deepEqual(avertissementsLignes(null, contexte).size, 0);
  // Sans le droit des nets : jamais d'avertissement sur le net.
  assert.deepEqual(avertissementsLignes(lignes, { ...contexte, voitNets: false }).get("b"), undefined);
  // Taxi : ni net ni contrat, seule la date.
  const taxi = avertissementsLignes(lignes, { ...contexte, taxi: true });
  assert.deepEqual([...taxi].map(([id, a]) => [id, a.map((x) => x.code)]), [["a", ["date_passee"]], ["c", ["date_passee"]]]);
  // Le contrat du premier service est valable, celui du second tombe après la fin : l'avertissement va sur la seconde ligne.
  const v = avertissementsLignes([ligne("x", { partenaire_id: "P2", date_service: "2026-12-30" }), ligne("y", { partenaire_id: "P2", date_service: "2027-07-01" })], contexte);
  assert.deepEqual([v.has("x"), v.get("y").map((a) => a.code)], [false, ["contrat_avant_service"]]);
  // Une devise différente pour la vente : le net n'est pas comparé.
  assert.equal(avertissementsLignes([ligne("b", { net: 99999, partenaire_id: null })], { ...contexte, deviseVente: "EUR" }).has("b"), false);
});

test("la fiche partenaire et l'écran de saisie utilisent le même calcul du contrat (pas de copie)", () => {
  const fiche = lire("src/gestion/js/views/partenaires.mjs");
  assert.match(fiche, /etatContratCalc\(p, jourLocal\(\)\)/, "le jour de l'organisation, comme les avertissements de saisie");
  assert.doesNotMatch(fiche, /aujourdhui/);
  assert.doesNotMatch(fiche, /const ajouterJours/, "plus de seconde définition de « dans trente jours »");
  assert.match(lire("src/gestion/js/avertissements-saisie-calc.mjs"), /etatContratCalc\(partenaire, ajd\)/);
});

// ---- L'écran Nouveau dossier, sur la démo ---------------------------------------------------------------------------------------------
installerDom();
globalThis.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, "\\$&") };
document.baseURI = "https://essai.invalid/gestion/";
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { nouveauDossierExcursions } = await import("../src/gestion/js/views/nouveau-excursions.mjs");
const { jourLocal } = await import("../src/gestion/js/contexte-org.mjs");
const { ajouterJours } = await import("../src/gestion/js/calc.mjs");
const i18n = await import("../src/gestion/js/i18n.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const attendre = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const $ = (s, racine = document.body) => racine.querySelector(s);
const tous = (s, racine = document.body) => [...racine.querySelectorAll(s)];
const texte = (n) => (n ? n.textContent.replace(/\s+/g, " ").trim() : "");
const cliquer = (n) => n.dispatchEvent(new Event("click", { bubbles: true }));
const jours = (n) => ajouterJours(jourLocal(), n);

const roleInitial = { moi: etat.moi, roles: etat.brut.roles, membres: etat.brut.membres };
async function allerA(slug, sans = null) {
  const e = etat.brut.entites.find((x) => x.slug === slug);
  etat.entiteId = e.id;
  if (sans) {
    etat.moi = { ...roleInitial.moi, super_admin: false, actif: true };
    etat.brut.roles = [{ id: "r-essai", nom: "Essai", tous_droits: false, portee: "toute", permissions: TOUTES_PERMISSIONS.filter((p) => !sans.includes(p)) }];
    etat.brut.membres = [{ user_id: etat.moi.user_id, entite_id: e.id, role_id: "r-essai" }];
  } else {
    etat.moi = roleInitial.moi;
    etat.brut.roles = roleInitial.roles;
    etat.brut.membres = roleInitial.membres;
  }
  await E.changerEntite(e.id, { naviguer: false });
  document.body.replaceChildren();
  return e;
}
const prestation = (libelle) => etat.db.prestations.find((x) => x.libelle === libelle);
const net = (x) => etat.db.prestations_nets.find((n) => n.prestation_id === x.id);
const partenaireDe = (x) => etat.db.partenaires.find((p) => p.id === x.partenaire_id);

// Ouvre l'écran et y ajoute des services (libellé du tarif, date) par le vrai sélecteur. Rend l'écran.
async function ouvrirEcran(services) {
  document.body.replaceChildren();
  // Chaque scénario part d'un écran vide : sans cela, le brouillon du précédent reviendrait (lot A, 07.12.2026).
  sessionStorage.clear();
  document.body.append(nouveauDossierExcursions());
  for (const [libelle, date] of services) {
    cliquer($("#nd-ajouter"));
    await attendre();
    const dlg = tous("[role=dialog]").at(-1);
    const d = $("#cp-date", dlg);
    d.value = date || "";
    d.dispatchEvent(new Event("change", { bubbles: true }));
    const tete = tous("button.choix-tete", dlg).find((b) => texte(b).includes(libelle));
    assert.ok(tete, `tarif « ${libelle} » proposé`);
    cliquer(tete);
    const li = tete.closest("li") || tous("li.choix", dlg).find((x) => texte(x).includes(libelle));
    cliquer(tous("button.principal", tous("li.choix.deplie", dlg).find((x) => texte(x).includes(libelle)) || li)[0]);
    await attendre(60);
    const fini = tous("[role=dialog] button").find((b) => ["Terminé", "Done"].includes(texte(b)));
    if (fini) cliquer(fini);
    await attendre();
  }
  return $("#nouveau-dossier");
}
const cartes = () => tous(".carte-ligne");
const avertissements = (carte) => tous(".nd-avert li", carte).map(texte);
const TARIF = "4 Islands by longtail, full day";
const AUTRE = "One Day Trip Koh Rok + Koh Ha";

test("Nouveau dossier : service daté dans le passé, le message dit quoi faire à côté de la ligne", async () => {
  await allerA("excursions");
  await ouvrirEcran([[TARIF, jours(-3)]]);
  const [carte] = cartes();
  assert.deepEqual(avertissements(carte), ["Date passée. Vérifiez la date, ou gardez-la si le service a déjà eu lieu."]);
  assert.equal($("#s0-d").getAttribute("aria-describedby"), "s0-avert", "le champ date désigne le message");
  // La date est corrigée : le message s'en va.
  const d = $("#s0-d");
  d.value = jours(5);
  d.dispatchEvent(new Event("change", { bubbles: true }));
  await attendre(80);
  assert.deepEqual(avertissements(cartes()[0]), []);
  assert.equal($("#s0-d").getAttribute("aria-describedby"), null);
  // Date effacée : rien à dire non plus.
  const e = $("#s0-d");
  e.value = "";
  e.dispatchEvent(new Event("change", { bubbles: true }));
  await attendre(80);
  assert.deepEqual(avertissements(cartes()[0]), []);
});

test("Nouveau dossier : plusieurs services, l'avertissement va sur la ligne concernée seulement", async () => {
  await allerA("excursions");
  await ouvrirEcran([[TARIF, jours(-3)], [AUTRE, jours(10)]]);
  assert.equal(cartes().length, 2);
  assert.equal(avertissements(cartes()[0]).length, 1);
  assert.deepEqual(avertissements(cartes()[1]), []);
});

test("Nouveau dossier : net au-dessus du prix, dit avec les deux montants, seulement pour qui voit les nets", async () => {
  await allerA("excursions");
  const x = prestation(TARIF);
  const n = net(x);
  const avant = n.net;
  n.net = 1500;
  await ouvrirEcran([[TARIF, jours(4)]]);
  const phrases = avertissements(cartes()[0]);
  assert.equal(phrases.length, 1);
  assert.match(phrases[0], /^Net au-dessus du prix de vente\. Le net est de THB 1.?500 pour un prix de vente de THB 1.?200\. Vérifiez le prix ou le net\.$/);
  // Un net sous le prix : rien.
  n.net = 800;
  await ouvrirEcran([[TARIF, jours(4)]]);
  assert.deepEqual(avertissements(cartes()[0]), []);
  // Sans le droit des nets : le net n'est même pas chargé, jamais de phrase ; la date passée est dite quand même.
  n.net = 1500;
  await allerA("excursions", ["partenaires.nets"]);
  await ouvrirEcran([[TARIF, jours(-1)]]);
  const sans = avertissements(cartes()[0]);
  assert.equal(sans.length, 1);
  assert.match(sans[0], /^Date passée/);
  assert.ok(!texteEcran().includes("Net au-dessus"), "aucune trace du net");
  n.net = avant;
  await allerA("excursions");
});
const texteEcran = () => texte(document.body);

test("Nouveau dossier : contrat du partenaire échu, ou fini avant le service", async () => {
  await allerA("excursions");
  const x = prestation(TARIF);
  const p = partenaireDe(x);
  const contrat = p.contrat;
  p.contrat = { ...contrat, fin: jours(-10) };
  await ouvrirEcran([[TARIF, jours(4)]]);
  assert.equal(avertissements(cartes()[0]).length, 1);
  assert.match(avertissements(cartes()[0])[0], /^Contrat terminé\. Le contrat avec Longtail démo a pris fin le .+\. Vérifiez qu'il est renouvelé\.$/);
  // Le contrat est valable aujourd'hui mais finit avant le service.
  p.contrat = { ...contrat, fin: jours(20) };
  await ouvrirEcran([[TARIF, jours(10)], [TARIF, jours(40)]]);
  assert.deepEqual(avertissements(cartes()[0]), []);
  assert.match(avertissements(cartes()[1])[0], /^Contrat qui se termine avant ce service\. Le contrat avec Longtail démo se termine le .+\. Vérifiez qu'il est renouvelé\.$/);
  // Contrat sans date de fin : rien.
  p.contrat = { ...contrat, fin: null };
  await ouvrirEcran([[TARIF, jours(400)]]);
  assert.deepEqual(avertissements(cartes()[0]), []);
  // La même règle que la fiche : la fiche dit « terminé » dans les mêmes cas.
  p.contrat = { ...contrat, fin: jours(-10) };
  const { etatContrat } = await import("../src/gestion/js/views/partenaires.mjs");
  assert.match(texte(etatContrat(p)), /Contrat terminé le/);
  p.contrat = contrat;
});

test("Nouveau dossier : un avertissement ne bloque jamais, le dossier se crée avec ses trois avertissements", async () => {
  await allerA("excursions");
  const x = prestation(TARIF);
  const n = net(x);
  const p = partenaireDe(x);
  const [avantNet, avantContrat] = [n.net, p.contrat];
  n.net = 1500;
  p.contrat = { ...avantContrat, fin: jours(-10) };
  const client = etat.db.clients[0];
  globalThis.location.hash = `#/dossiers/nouveau?client=${client.id}`;
  const formulaire = await ouvrirEcran([[TARIF, jours(-2)]]);
  const trois = avertissements(cartes()[0]);
  assert.equal(trois.length, 3, "date passée, net au-dessus du prix, contrat échu");
  assert.ok(!formulaire.hasAttribute("aria-invalid") && tous('[aria-invalid="true"]').length === 0, "ce ne sont pas des erreurs de champ");
  const dossiers = etat.db.dossiers.length;
  const reservations = etat.db.reservations.length;
  formulaire.requestSubmit();
  await attendre(400);
  assert.equal(etat.db.dossiers.length, dossiers + 1, "le dossier est créé");
  assert.ok(etat.db.reservations.length > reservations, "avec sa réservation");
  const cree = etat.db.dossiers.at(-1);
  const r = etat.db.reservations.find((y) => y.dossier_id === cree.id);
  assert.equal(r.date_service, jours(-2), "la date passée est gardée telle quelle");
  assert.equal(r.statut, "confirme", "réservation saisie = confirmée");
  n.net = avantNet;
  p.contrat = avantContrat;
  globalThis.location.hash = "";
});

test("Nouveau dossier : en anglais, les phrases suivent la langue de l'interface", async () => {
  await allerA("excursions");
  const x = prestation(TARIF);
  const n = net(x);
  const p = partenaireDe(x);
  const [avantNet, avantContrat] = [n.net, p.contrat];
  n.net = 1500;
  p.contrat = { ...avantContrat, fin: jours(-10) };
  i18n.forcerLangue("en");
  await i18n.pretLangue();
  try {
    await ouvrirEcran([[TARIF, jours(-2)]]);
    const phrases = avertissements(cartes()[0]);
    assert.equal(phrases.length, 3);
    assert.match(phrases[0], /^Date in the past\. /);
    assert.match(phrases[1], /^Net price above the selling price\. /);
    assert.match(phrases[2], /^Contract ended\. The contract with Longtail démo ended on /);
    for (const f of phrases) assert.doesNotMatch(f, /Vérifiez|Date passée|Contrat|Net au-dessus/, `reste en français : ${f}`);
  } finally {
    i18n.forcerLangue("fr");
    n.net = avantNet;
    p.contrat = avantContrat;
  }
});

test("Taxi : seule la date se vérifie, le chauffeur n'a ni net ni contrat ; la phrase dit « course »", async () => {
  await allerA("taxi");
  const x = etat.db.prestations.find((y) => y.actif !== false && !y.sur_place && !(y.option_de || []).length);
  assert.ok(x, "un tarif de course dans la démo Taxi");
  const n = net(x);
  const p = partenaireDe(x);
  const [avantNet, avantContrat] = [n && n.net, p && p.contrat];
  if (n) n.net = 999999;
  if (p) p.contrat = { ...(p.contrat || {}), fin: jours(-30) };
  await ouvrirEcran([[x.libelle, jours(-1)]]);
  const phrases = avertissements(cartes()[0]);
  assert.deepEqual(phrases, ["Date passée. Vérifiez la date, ou gardez-la si la course a déjà eu lieu."]);
  if (n) n.net = avantNet;
  if (p) p.contrat = avantContrat;
});

test("l'écran de saisie charge ses styles à la demande et n'ajoute rien au premier écran", () => {
  const vue = lire("src/gestion/js/views/nouveau-excursions.mjs");
  // Le code des avertissements et leurs styles arrivent après l'ouverture de l'écran (import à la demande), jamais avec lui.
  assert.match(vue, /import\("\.\/avertissements-saisie\.mjs"\)\.then\(/);
  assert.match(lire("src/gestion/js/views/avertissements-saisie.mjs"), /^chargerListesCss\(\);$/m, "les styles viennent avec le module");
  assert.doesNotMatch(vue, /^import .*avertissements-saisie/m);
  assert.doesNotMatch(lire("src/gestion/js/views/prestataire.mjs"), /^import .*avertissements-saisie/m);
  assert.doesNotMatch(lire("src/gestion/js/views/partenaires.mjs"), /^import .*(paiement-partenaire|paiement-selection)/m);
  assert.doesNotMatch(lire("src/gestion/js/views/du.mjs"), /^import .*(paiement-selection|listes-css)/m);
  assert.doesNotMatch(lire("src/gestion/css/app.css"), /nd-avert/, "jamais dans la feuille du premier écran");
  assert.match(lire("src/gestion/css/listes.css"), /\.nd-avert \{/);
  // Les avertissements ne passent jamais par les erreurs qui bloquent l'envoi.
  assert.doesNotMatch(lire("src/gestion/js/views/avertissements-saisie.mjs"), /erreurChamp|suivreErreurs|aria-invalid|role: "alert"/);
});

test("Changer la date d'une réservation : prévenu seulement quand la date change, jamais bloqué", async () => {
  await allerA("excursions");
  const { changerReservation } = await import("../src/gestion/js/views/prestataire.mjs");
  const r = etat.db.reservations.find((x) => x.partenaire_id && x.statut !== "annule" && x.date_service && x.date_service < jourLocal());
  assert.ok(r, "une réservation passée dans la démo");
  const p = etat.db.partenaires.find((x) => x.id === r.partenaire_id);
  const contrat = p.contrat;
  p.contrat = { ...(contrat || {}), fin: jours(60) };
  changerReservation(r, () => {});
  const date = $("#ch-date");
  const zone = () => tous(".nd-avert li").map(texte);
  assert.deepEqual(zone(), [], "la date n'a pas changé : on ne rappelle pas qu'elle est passée");
  // Une autre date passée : prévenu.
  date.value = jours(-2);
  date.dispatchEvent(new Event("input", { bubbles: true }));
  await attendre();
  assert.deepEqual(zone(), ["Date passée. Vérifiez la date, ou gardez-la si le service a déjà eu lieu."]);
  // Une date après la fin du contrat : le contrat aussi.
  date.value = jours(90);
  date.dispatchEvent(new Event("input", { bubbles: true }));
  await attendre();
  assert.equal(zone().length, 1);
  assert.match(zone()[0], /^Contrat qui se termine avant ce service\./);
  // Une date sans problème : rien. Le bouton Enregistrer n'a jamais été éteint.
  date.value = jours(10);
  date.dispatchEvent(new Event("input", { bubbles: true }));
  await attendre();
  assert.deepEqual(zone(), []);
  assert.ok(tous("[role=dialog] button.principal").every((b) => !b.disabled));
  p.contrat = contrat;
  document.body.replaceChildren();
});
