// D17 (refonte, lot Listes, 06.12.2026) : payer depuis la fiche du partenaire, et ne cocher d'office que les services PASSÉS.
// Le calcul (paiements-partenaire-calc.mjs) sans navigateur ; puis les vrais écrans de la démo avec un DOM minimal (aides-dom.mjs) : la fiche du
// partenaire, la fenêtre « Payer » de l'écran Dû, le paiement jusqu'à l'écriture. Données inventées de la démo.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";
import { ligneAPayer, detailDu } from "../src/gestion/js/paiements-partenaire-calc.mjs";
import { servicePasse, cocheesParDefaut, totauxParDevise, etatSelection, servicesADuPartenaire, gesteDu } from "../src/gestion/js/paiement-selection-calc.mjs";
import fs from "node:fs";
import { TOUTES_PERMISSIONS } from "../src/gestion/js/defauts.mjs";
const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

const AJD = "2026-12-06";
const resa = (id, date, extra = {}) => ({ id, dossier_id: `D-${id}`, partenaire_id: "P1", date_service: date, statut: "confirme", montant_vente: 1000, libelle: `Service ${id}`, ...extra });
const ligne = (id, date, net = { net_prevu: 500 }, extra = {}) => ligneAPayer(resa(id, date, extra), { id: `N-${id}`, ...net });

// ---- Le calcul ----------------------------------------------------------------------------------------------------------------------------
test("un service est passé quand sa date est strictement avant aujourd'hui", () => {
  assert.equal(servicePasse({ date_service: "2026-12-05" }, AJD), true);
  assert.equal(servicePasse({ date_service: "2025-01-01" }, AJD), true);
  assert.equal(servicePasse({ date_service: "2026-12-06" }, AJD), false, "aujourd'hui : pas encore passé");
  assert.equal(servicePasse({ date_service: "2026-12-07" }, AJD), false);
  assert.equal(servicePasse({ date_service: "2026-12-05T08:00:00Z" }, AJD), true, "une date avec heure se lit par son jour");
  for (const vide of [null, undefined, "", "pas une date", "05.12.2026"]) assert.equal(servicePasse({ date_service: vide }, AJD), false, `sans date lisible : ${vide}`);
  assert.equal(servicePasse(null, AJD), false);
  for (const ajd of ["", null, undefined, "demain"]) assert.equal(servicePasse({ date_service: "2026-12-05" }, ajd), false, "sans jour de référence, rien n'est coché d'avance");
});

test("un service de plusieurs jours est passé à sa FIN : location de 5 jours commencée hier non cochée, terminée hier cochée", () => {
  const loc = (id, date, details) => ligne(id, date, { net_prevu: 500 }, { details });
  const enCours = loc("encours", "2026-12-05", { retour_date: "2026-12-10" });
  const rendue = loc("rendue", "2026-12-01", { retour_date: "2026-12-05" });
  const avantHier = loc("avant", "2026-12-04", { retour_date: "2026-12-04" });
  const parJours = loc("jours", "2026-12-05", { jours: 5 });
  const parJoursFinis = loc("joursfinis", "2026-12-01", { jours: 3 });
  const retourAvantPrise = loc("erreur", "2026-12-05", { retour_date: "2026-12-01" });
  assert.deepEqual([servicePasse(enCours.reservation, AJD), servicePasse(rendue.reservation, AJD), servicePasse(avantHier.reservation, AJD)], [false, true, true]);
  assert.deepEqual([servicePasse(parJours.reservation, AJD), servicePasse(parJoursFinis.reservation, AJD), servicePasse(retourAvantPrise.reservation, AJD)], [false, true, true], "sans retour : la prise plus les jours moins un ; un retour avant la prise est une erreur de saisie et ne compte pas");
  assert.equal(servicePasse(loc("jour", "2026-12-06", { retour_date: "2026-12-06" }).reservation, AJD), false, "le jour du retour, elle court encore");
  assert.deepEqual([...cocheesParDefaut([enCours, rendue, avantHier, parJours], AJD)], ["rendue", "avant"]);
});

test("cochés d'office : seulement les services à payer ET passés, les plus anciens d'abord", () => {
  const lignes = [
    ligne("passe-a", "2026-11-20"),
    ligne("passe-b", "2026-12-05", { net_prevu: 500, net_paye: 200 }),
    ligne("aujourdhui", "2026-12-06"),
    ligne("futur", "2026-12-20"),
    ligne("sans-date", null),
    ligne("solde", "2026-11-01", { net_prevu: 500, net_paye: 500 }),
    ligne("sans-net", "2026-11-02", {}),
    ligne("sortie", "2026-11-03", { net_prevu: 500, sorti_banque: 500 }),
  ];
  assert.deepEqual([...cocheesParDefaut(lignes, AJD)], ["passe-a", "passe-b"], "ni futur, ni aujourd'hui, ni sans date, ni soldé, ni sans net, ni sortie en banque à noter");
  assert.deepEqual([...cocheesParDefaut(lignes, AJD, 1)], ["passe-a"], "la limite d'un paiement");
  assert.deepEqual([...cocheesParDefaut(lignes.slice(2, 5), AJD)], [], "aucun service passé : rien de coché");
  assert.deepEqual([...cocheesParDefaut([], AJD)], []);
  assert.deepEqual([...cocheesParDefaut(null, AJD)], []);
});

test("le total se calcule par devise, jamais additionné entre devises", () => {
  const eur = ligne("e", "2026-11-20", { net_prevu: 300 });
  const thb = ligne("t", "2026-11-21", { net_prevu: 1200 });
  const thb2 = ligne("t2", "2026-11-22", { net_prevu: 800.5, net_paye: 100 });
  const deviseDe = (l) => (l.reservation.id === "e" ? "EUR" : "THB");
  assert.deepEqual(totauxParDevise([eur, thb, thb2], deviseDe), [{ devise: "EUR", total: 300 }, { devise: "THB", total: 1900.5 }]);
  assert.deepEqual(totauxParDevise([thb, thb2], deviseDe), [{ devise: "THB", total: 1900.5 }]);
  assert.deepEqual(totauxParDevise([], deviseDe), []);
  assert.deepEqual(totauxParDevise([thb], () => undefined), [{ devise: "", total: 1200 }], "devise inconnue : une seule ligne, sans mélange");
});

test("sélection : ce qui est éteint dit pourquoi", () => {
  const passe = ligne("p", "2026-11-20");
  const futur = ligne("f", "2026-12-20");
  const eur = ligne("e", "2026-11-21");
  const deviseDe = (l) => (l.reservation.id === "e" ? "EUR" : "THB");
  const sel = (lignes, coches, plus = {}) => etatSelection(lignes, new Set(coches), { ajd: AJD, deviseDe, ...plus });
  // Cochés d'office : le passé.
  assert.deepEqual([sel([passe, futur], ["p"]).raison, sel([passe, futur], ["p"]).actif, sel([passe, futur], ["p"]).aPayerAVenir], [null, true, 1]);
  // Aucun service passé : rien de coché, bouton éteint, phrase « aucun passé ».
  assert.deepEqual([sel([futur], []).raison, sel([futur], []).actif], ["aucun_passe", false]);
  assert.equal(sel([], []).raison, "aucun_passe");
  // La personne coche un service à venir : le bouton s'allume.
  assert.deepEqual([sel([futur], ["f"]).raison, sel([futur], ["f"]).parDevise], [null, [{ devise: "THB", total: 500 }]]);
  // Des services passés, tout décoché : autre phrase.
  assert.equal(sel([passe, futur], []).raison, "aucune_case");
  // Devises mélangées : un virement n'a qu'une devise.
  const mixte = sel([passe, eur], ["p", "e"]);
  assert.deepEqual([mixte.raison, mixte.actif, mixte.parDevise], ["devises", false, [{ devise: "THB", total: 500 }, { devise: "EUR", total: 500 }]]);
  // Trop de services pour un paiement.
  assert.equal(sel([passe, futur], ["p", "f"], { max: 1 }).raison, "trop");
});

test("services d'un partenaire : annulés, sur place, dossier annulé et autres partenaires écartés ; une sortie en banque à départager reste", () => {
  const reservations = [
    resa("a", "2026-11-20"),
    resa("annule", "2026-11-20", { statut: "annule" }),
    resa("place", "2026-11-20", { paye_sur_place: true }),
    resa("dossier-annule", "2026-11-20", { dossier_id: "DX" }),
    resa("autre", "2026-11-20", { partenaire_id: "P2" }),
    resa("solde", "2026-11-20"),
    resa("question", "2026-11-20"),
  ];
  const nets = { a: { net_prevu: 500 }, annule: { net_prevu: 500 }, place: { net_prevu: 500 }, "dossier-annule": { net_prevu: 500 }, autre: { net_prevu: 500 }, solde: { net_prevu: 500, net_paye: 500 }, question: { net_prevu: 500, net_paye: 100, sorti_banque: 300 } };
  const lignes = servicesADuPartenaire(reservations, (r) => ({ id: `N-${r.id}`, ...nets[r.id] }), "P1", new Set(["DX"]));
  assert.deepEqual(lignes.map((l) => l.reservation.id).sort(), ["a", "question"]);
  assert.equal(lignes.find((l) => l.reservation.id === "question").question, true);
  assert.deepEqual([servicesADuPartenaire([], () => null, "P1").length, servicesADuPartenaire(null, () => null, "P1").length], [0, 0]);
});

test("le geste d'un ensemble : payer, répondre, détail, ou rien", () => {
  const a = ligne("a", "2026-11-20");
  const question = ligne("q", "2026-11-20", { net_prevu: 500, net_paye: 100, sorti_banque: 300 });
  const aNoter = ligne("n", "2026-11-20", { net_prevu: 500, sorti_banque: 500 });
  assert.equal(question.question, true);
  assert.equal(gesteDu([a, question]), "payer");
  assert.equal(gesteDu([question]), "repondre");
  assert.equal(gesteDu([aNoter]), "detail");
  assert.equal(gesteDu([]), null);
  assert.equal(gesteDu(null), null);
  assert.equal(gesteDu(detailDu([resa("s", "2026-11-20")], () => ({ net_prevu: 500, net_paye: 500 }))), null, "tout payé : rien n'attend");
});

// ---- Les écrans, sur la démo ----------------------------------------------------------------------------------------------------------
installerDom();
document.baseURI = "https://essai.invalid/gestion/";
{
  // La fiche du partenaire n'a pas besoin de plus que le DOM minimal ; la fenêtre non plus.
  let proto = Object.getPrototypeOf(document.createElement("div"));
  while (!Object.hasOwn(proto, "querySelectorAll")) proto = Object.getPrototypeOf(proto);
  const tous = proto.querySelectorAll;
  proto.querySelectorAll = function (sel) {
    if (!sel.includes(":scope")) return tous.call(this, sel);
    return sel.split(",").flatMap((chemin) => chemin.trim().replace(/^:scope\s*>\s*/, "").split(/\s*>\s*/).reduce((niveau, c) => niveau.flatMap((e) => e.children.filter((x) => x.matches(c))), [this]));
  };
}
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { fichePartenaire } = await import("../src/gestion/js/views/partenaires.mjs");
const { ouvrirDetailDu } = await import("../src/gestion/js/views/du-fenetre.mjs");
const P = await import("../src/gestion/js/views/paiement-partenaire.mjs");
const { contexteEntreprise } = await import("../src/gestion/js/contexte-entreprise.mjs");
const { jourLocal } = await import("../src/gestion/js/contexte-org.mjs");
const { ajouterJours } = await import("../src/gestion/js/calc.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const attendre = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const $ = (s, racine = document.body) => racine.querySelector(s);
const $$ = (s, racine = document.body) => [...racine.querySelectorAll(s)];
const aujourdhui = () => jourLocal();
const jours = (n) => ajouterJours(aujourdhui(), n);
const texte = (n) => (n ? n.textContent.replace(/\s+/g, " ").trim() : "");
const cliquer = (n) => n.dispatchEvent(new Event("click", { bubbles: true }));
const fenetre = () => $$("[role=dialog]").at(-1);

async function allerA(slug) {
  const e = etat.brut.entites.find((x) => x.slug === slug);
  await E.changerEntite(e.id, { naviguer: false });
  document.body.replaceChildren();
  return e;
}
// Les droits de la personne dans l'entreprise active : tout, sauf `sans`.
const roleInitial = { moi: etat.moi, roles: etat.brut.roles, membres: etat.brut.membres };
async function droits(sans = []) {
  etat.moi = { ...roleInitial.moi, super_admin: false, actif: true };
  const entite = etat.entiteId;
  etat.brut.roles = [{ id: "r-essai", nom: "Essai", tous_droits: false, portee: "toute", permissions: TOUTES_PERMISSIONS.filter((p) => !sans.includes(p)) }];
  etat.brut.membres = [{ user_id: etat.moi.user_id, entite_id: entite, role_id: "r-essai" }];
  await E.changerEntite(entite, { naviguer: false });
  document.body.replaceChildren();
}
async function toutesLesDroits() {
  etat.moi = roleInitial.moi;
  etat.brut.roles = roleInitial.roles;
  etat.brut.membres = roleInitial.membres;
  await E.changerEntite(etat.entiteId, { naviguer: false });
  document.body.replaceChildren();
}

// Un partenaire de la démo avec au moins `n` services à payer.
function partenaireAvecDu(n = 5) {
  const nets = etat.db.reservations_nets;
  const par = new Map();
  for (const r of etat.db.reservations) {
    const net = nets.find((x) => x.reservation_id === r.id);
    if (r.partenaire_id && r.statut !== "annule" && !r.paye_sur_place && net && net.net_prevu > 0 && !(net.net_paye > 0) && !(etat.db.dossiers.find((d) => d.id === r.dossier_id) || {}).annule) par.set(r.partenaire_id, [...(par.get(r.partenaire_id) || []), r]);
  }
  const [id, services] = [...par].sort((a, b) => b[1].length - a[1].length).find(([, l]) => l.length >= n);
  return { partenaire: etat.db.partenaires.find((p) => p.id === id), services };
}
// Pose des dates connues sur des services du partenaire, et rend leurs numéros.
function poserDates(services, dates) {
  services.forEach((r, i) => (r.date_service = dates[i] === undefined ? r.date_service : dates[i]));
  return services.map((r) => r.id);
}
// Les autres services du partenaire passent à venir : seuls ceux qu'on a posés comptent comme passés. Rend de quoi tout remettre.
function ecarterLesAutres(partenaire, gardes) {
  const autres = etat.db.reservations.filter((r) => r.partenaire_id === partenaire.id && !gardes.includes(r));
  const copies = autres.map((r) => r.date_service);
  autres.forEach((r) => (r.date_service = jours(60)));
  return () => autres.forEach((r, i) => (r.date_service = copies[i]));
}
const nomsBoutons = (racine = document.body) => $$("button", racine).map((b) => texte(b));
const coches = (racine) => $$("input[type=checkbox]", racine).filter((c) => c.checked).length;
const boutonSelection = (racine) => $$("button", racine).find((b) => /^Payer la sélection/.test(texte(b)));
const nettoyer = (services, copies) => services.forEach((r, i) => (r.date_service = copies[i]));

test("fiche du partenaire : « Payer » avec le dû par devise, pour qui a le droit de payer, et seulement s'il y a du dû", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu();
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  const bloc = $(".pf-du");
  assert.ok(bloc, "le bloc « Dû à ce partenaire » est là");
  assert.match(texte(bloc), /Dû à ce partenaire/);
  // Le titre est le dû passé, l'à venir dessous (audit argent n° 18) : les deux comptes réunis font tous les services à payer.
  // Chaque compte se lit dans sa propre ligne : le texte du bloc colle le montant au compte (« 17'500 » puis « 10 services » se lisait 50 010).
  const lu = (selecteur, motif) => Number((($(selecteur, bloc) ? texte($(selecteur, bloc)) : "").match(motif) || [])[1] || 0);
  const passes = lu(".pf-du-sous", /(\d+) services? passés? à payer/);
  const venir = lu(".pf-du-venir", /pour (\d+) services? à venir/);
  assert.equal(passes + venir, services.length, texte(bloc));
  assert.match(texte(bloc), /THB/);
  const payer = $$("button", bloc).find((b) => texte(b) === "Payer");
  assert.ok(payer, "bouton « Payer »");
  assert.match(payer.getAttribute("aria-label"), new RegExp(`Payer, ${partenaire.nom}`));

  // Sans droit d'écrire les dossiers : le dû se voit, « Payer » devient « Détail » (rien ne s'écrit, rien ne se coche).
  await droits(["dossiers.ecrire"]);
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  assert.deepEqual($$("button", $(".pf-du")).map(texte), ["Détail"]);
  cliquer($$("button", $(".pf-du"))[0]);
  await attendre();
  const f = fenetre();
  assert.ok(f, "la fenêtre du dû s'ouvre en lecture");
  assert.equal($$("input[type=checkbox]", f).length, 0, "sans le droit, aucune case");
  assert.equal(boutonSelection(f), undefined);
  document.body.replaceChildren();

  // Sans le droit des nets : ni dû ni bouton, aucun montant net.
  await droits(["partenaires.nets"]);
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  assert.equal($(".pf-du"), null);
  assert.doesNotMatch(texte(document.body), /Dû à ce partenaire/);
  await toutesLesDroits();
});

test("fiche : rien à payer, rien à montrer ; Taxi n'a pas de bloc", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu();
  // Tout est payé : plus de bloc.
  const avant = services.map((r) => etat.db.reservations_nets.find((n) => n.reservation_id === r.id)).map((n) => ({ ...n }));
  for (const n of services.map((r) => etat.db.reservations_nets.find((x) => x.reservation_id === r.id))) n.net_paye = n.net_prevu;
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  assert.equal($(".pf-du"), null, "tout est réglé");
  services.forEach((r, i) => Object.assign(etat.db.reservations_nets.find((x) => x.reservation_id === r.id), avant[i]));
  document.body.replaceChildren();
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  assert.ok($(".pf-du"), "le dû est revenu");
  // Taxi : le chauffeur est payé par le client, jamais de bloc.
  await allerA("taxi");
  const chauffeur = etat.db.partenaires[0];
  document.body.append(fichePartenaire(chauffeur.id));
  await attendre();
  assert.equal($(".pf-du"), null);
});

test("la fenêtre : seuls les services passés sont cochés d'office, les autres se cochent à la main et le total suit", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu(5);
  const cinq = services.slice(0, 5);
  const copies = cinq.map((r) => r.date_service);
  const remettre = ecarterLesAutres(partenaire, cinq);
  poserDates(cinq, [jours(-10), jours(-1), aujourdhui(), jours(3), null]);
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
  await attendre();
  const f = fenetre();
  assert.ok(f, "fenêtre ouverte");
  const coche = (r) => $(`#du-coche-${r.id}`, f).checked;
  assert.deepEqual(cinq.map(coche), [true, true, false, false, false], "passé hier et il y a 10 jours : cochés ; aujourd'hui, à venir, sans date : non");
  const reste = (r) => { const n = etat.db.reservations_nets.find((x) => x.reservation_id === r.id); return Number(n.net_prevu) - Number(n.net_paye || 0); };
  const chiffres = (t) => t.replace(/\D/g, "");
  const montantDuBouton = () => chiffres(texte(boutonSelection(f)));
  assert.equal(boutonSelection(f).disabled, false);
  assert.equal(montantDuBouton(), String(reste(cinq[0]) + reste(cinq[1])), "le total est celui des deux services passés, pas des cinq");
  assert.match(texte(f), /Pas encore passé/, "les services à venir sont étiquetés");
  assert.match(texte(f), /ne sont jamais cochés d'avance/, "la phrase dit pourquoi");
  assert.equal(coches(f), 2);

  // La personne coche le service d'aujourd'hui : il rejoint la sélection, le total monte de son reste.
  const c = $(`#du-coche-${cinq[2].id}`, f);
  c.checked = true;
  c.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(montantDuBouton(), String(reste(cinq[0]) + reste(cinq[1]) + reste(cinq[2])));
  assert.equal(coches(f), 3);
  // Elle décoche un service passé : le total baisse.
  const d = $(`#du-coche-${cinq[0].id}`, f);
  d.checked = false;
  d.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(montantDuBouton(), String(reste(cinq[1]) + reste(cinq[2])));
  remettre();
  nettoyer(cinq, copies);
  document.body.replaceChildren();
});

test("la fenêtre : aucun service passé, rien de coché, « Payer la sélection » éteint avec sa phrase, puis allumé en cochant un service à venir", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu(2);
  const tous = etat.db.reservations.filter((r) => r.partenaire_id === partenaire.id);
  const copies = tous.map((r) => r.date_service);
  poserDates(tous, tous.map((_, i) => (i % 2 ? jours(5 + i) : null)));
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
  await attendre();
  const f = fenetre();
  assert.equal(coches(f), 0, "aucun service passé : aucune case cochée");
  const bouton = boutonSelection(f);
  assert.equal(texte(bouton), "Payer la sélection");
  assert.equal(bouton.disabled, true);
  assert.match(texte($("#du-pourquoi", f)), /Aucun service passé à payer pour l'instant/);
  assert.equal(bouton.getAttribute("aria-describedby"), "du-pourquoi", "la phrase est liée au bouton");
  // Cliquer un bouton éteint n'ouvre aucune fenêtre de paiement.
  cliquer(bouton);
  await attendre();
  assert.equal($$("[role=dialog]").length, 1);
  // La personne coche un service à venir : le bouton s'allume, la phrase s'efface.
  const premiere = $$("input[type=checkbox]", f)[0];
  premiere.checked = true;
  premiere.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(boutonSelection(f).disabled, false);
  assert.match(texte(boutonSelection(f)), /^Payer la sélection \(.*THB.*\)$/);
  assert.equal(texte($("#du-pourquoi", f)), "");
  // Elle la décoche : de nouveau éteint, sans « aucun passé » puisqu'aucun passé n'existe : même phrase.
  premiere.checked = false;
  premiere.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(boutonSelection(f).disabled, true);
  tous.forEach((r, i) => (r.date_service = copies[i]));
  document.body.replaceChildren();
});

test("la fenêtre : tout décocher à la main dit « Cochez au moins un service à payer »", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu(2);
  const deux = services.slice(0, 2);
  const copies = deux.map((r) => r.date_service);
  const remettre = ecarterLesAutres(partenaire, deux);
  poserDates(deux, [jours(-3), jours(-2)]);
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
  await attendre();
  const f = fenetre();
  assert.equal(coches(f), 2);
  for (const c of $$("input[type=checkbox]", f).filter((x) => x.checked)) {
    c.checked = false;
    c.dispatchEvent(new Event("change", { bubbles: true }));
  }
  assert.equal(boutonSelection(f).disabled, true);
  assert.match(texte($("#du-pourquoi", f)), /Cochez au moins un service à payer/);
  remettre();
  nettoyer(deux, copies);
  document.body.replaceChildren();
});

test("du début à la fin : seuls les services passés cochés sont payés, le futur reste dû, un paiement daté dans le futur reste refusé", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu(3);
  const trois = services.slice(0, 3);
  const copies = trois.map((r) => r.date_service);
  const remettre = ecarterLesAutres(partenaire, trois);
  poserDates(trois, [jours(-20), jours(-2), jours(9)]);
  etat.store.banqueNetsSortis = async () => [];
  etat.store.netsSortiesEnAttente = async () => [];
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
  await attendre();
  const f = fenetre();
  cliquer(boutonSelection(f));
  await attendre(120);
  // La fenêtre du paiement lui-même : les deux services passés, pas le futur.
  const paiement = fenetre();
  assert.match(texte(paiement), /Payer /);
  const lignes = $$(".pp-services li", paiement);
  assert.equal(lignes.length, 2, "les deux services passés, pas celui du mois prochain");
  // Une date dans le futur est refusée et rien n'est écrit.
  const netDe = (r) => etat.db.reservations_nets.find((n) => n.reservation_id === r.id);
  const avant = trois.map((r) => netDe(r).net_paye || 0);
  $("#pp-date", paiement).value = jours(2);
  $("form", paiement).requestSubmit();
  await attendre(80);
  assert.match(texte(paiement), /La date du paiement ne peut pas être dans le futur/);
  assert.deepEqual(trois.map((r) => netDe(r).net_paye || 0), avant, "rien d'écrit");
  // Une date du jour : les deux services passés sont payés, le troisième (à venir) reste dû.
  $("#pp-date", paiement).value = aujourdhui();
  $("form", paiement).requestSubmit();
  await attendre(150);
  assert.ok(netDe(trois[0]).net_paye > 0 && netDe(trois[1]).net_paye > 0, "les deux services passés sont payés");
  assert.ok(!(netDe(trois[2]).net_paye > 0), "le service à venir n'est pas payé");
  assert.equal(netDe(trois[0]).net_paye, netDe(trois[0]).net_prevu, "payé en entier");
  remettre();
  nettoyer(trois, copies);
  document.body.replaceChildren();
});

test("l'écran Dû ouvre la même fenêtre : passé coché, futur non, et plus rien n'est coché d'avance", async () => {
  await allerA("excursions");
  const { vueDu } = await import("../src/gestion/js/views/du.mjs");
  const { partenaire, services } = partenaireAvecDu(2);
  const deux = services.slice(0, 2);
  const copies = deux.map((r) => r.date_service);
  const remettre = ecarterLesAutres(partenaire, deux);
  poserDates(deux, [jours(-30), jours(30)]);
  // Vue « ensemble » de la Comptabilité : un seul paiement par partenaire, tous mois confondus.
  document.body.append(vueDu({ integre: { mois: null, lien: (a) => a } }));
  await attendre();
  const li = $$(".du-ensemble li").find((x) => texte(x).includes(partenaire.nom));
  assert.ok(li, "la ligne du partenaire");
  cliquer($$("button", li).find((b) => texte(b) === "Payer"));
  await attendre();
  const f = fenetre();
  assert.deepEqual(deux.map((r) => $(`#du-coche-${r.id}`, f).checked), [true, false], "le passé est coché, celui du mois prochain non");
  assert.match(texte(f), /Pas encore passé/);
  // Écran Dû seul (un mois d'un partenaire) : le bouton « Payer » existe toujours.
  document.body.replaceChildren();
  document.body.append(vueDu());
  await attendre();
  assert.ok($$("button").some((b) => /^Payer$/.test(texte(b)) && /Détail et paiement/.test(b.getAttribute("aria-label") || "")), "l'écran Dû garde son bouton « Payer »");
  remettre();
  nettoyer(deux, copies);
  document.body.replaceChildren();
});

test("la fenêtre sans services passés ni futurs à payer ne propose pas de bouton de paiement (rien qui attend)", async () => {
  await allerA("excursions");
  const { partenaire } = partenaireAvecDu(1);
  const cx = contexteEntreprise();
  const f = ouvrirDetailDu({ lignes: [], titre: "Vide", cx, ecrit: true });
  assert.ok(f);
  const w = fenetre();
  assert.equal(boutonSelection(w), undefined);
  f();
  document.body.replaceChildren();
});

test("la fenêtre : plus de 200 services passés, les 200 plus anciens sont cochés et la phrase le dit ; devises mélangées, le bouton reste éteint avec sa phrase", async () => {
  await allerA("excursions");
  const cx = contexteEntreprise();
  const agence = etat.brut.entites.find((x) => x.slug === "agence");
  const fausses = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `F${extra.entite_id ? "a" : "x"}${i}`, dossier_id: `DF${i}`, partenaire_id: "PX", date_service: jours(-1 - i), statut: "confirme", libelle: `Faux ${i}`, ...extra }));
  // 205 services passés : 200 cochés, les plus anciens d'abord (detailDu les trie par date).
  const lignes = detailDu(fausses(205), (r) => ({ id: `N${r.id}`, net_prevu: 10 }));
  const f = ouvrirDetailDu({ lignes, titre: "Beaucoup", cx, ecrit: true });
  const w = fenetre();
  assert.equal(coches(w), 200);
  assert.match(texte(w), /Un paiement compte 200 services au plus : les plus anciens sont cochés/);
  assert.equal(boutonSelection(w).disabled, false);
  f();
  document.body.replaceChildren();

  // Deux devises dans la sélection : le total est dit par devise, le bouton reste éteint et la phrase dit de payer en deux fois.
  const thb = detailDu(fausses(2), (r) => ({ id: `N${r.id}`, net_prevu: 1000 }));
  const chf = detailDu(fausses(1, { entite_id: agence.id }), (r) => ({ id: `N${r.id}`, net_prevu: 500 }));
  const g = ouvrirDetailDu({ lignes: [...thb, ...chf], titre: "Deux devises", cx, ecrit: true });
  const x = fenetre();
  assert.equal(boutonSelection(x).disabled, true);
  assert.match(texte(boutonSelection(x)), /CHF.*500.*THB.*2.?000|THB.*2.?000.*CHF.*500/);
  assert.match(texte($("#du-pourquoi", x)), /plusieurs devises/);
  // On décoche la ligne de l'autre devise : le paiement redevient possible, dans une seule devise.
  const coche = $$("input[type=checkbox]", x).find((c) => c.id.includes("Fa0"));
  coche.checked = false;
  coche.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(boutonSelection(x).disabled, false);
  assert.doesNotMatch(texte(boutonSelection(x)), /CHF/);
  g();
  document.body.replaceChildren();
});

test("une autre entreprise : la fiche d'un partenaire de l'agence ne montre jamais le dû ni la devise d'une autre entreprise", async () => {
  await allerA("excursions");
  const { partenaire } = partenaireAvecDu();
  await allerA("agence");
  // Le partenaire d'Excursions n'existe pas dans l'agence : aucun dû d'une autre entreprise n'apparaît.
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  assert.equal($(".pf-du"), null);
  assert.doesNotMatch(texte(document.body), /THB/);
  document.body.replaceChildren();
  for (const p of etat.db.partenaires) {
    document.body.append(fichePartenaire(p.id));
    await attendre();
    assert.doesNotMatch(texte(document.body), /THB/, `${p.nom} : jamais la devise d'une autre entreprise`);
    document.body.replaceChildren();
  }
});

test("la phrase « pourquoi » n'existe que pour qui peut payer et quand un service se paie", async () => {
  await allerA("excursions");
  const cx = contexteEntreprise();
  const passe = detailDu([{ id: "S1", dossier_id: "D1", partenaire_id: "PX", date_service: jours(-3), statut: "confirme", libelle: "S" }], () => ({ id: "N1", net_prevu: 100 }));
  // Sans le droit d'écrire : ni case, ni bouton, ni phrase.
  let f = ouvrirDetailDu({ lignes: passe, titre: "Lecture", cx, ecrit: false });
  assert.equal($("#du-pourquoi", fenetre()), null);
  assert.equal(boutonSelection(fenetre()), undefined);
  f();
  document.body.replaceChildren();
  // Avec le droit mais seulement une sortie en banque à répondre : rien à payer, pas de phrase.
  const question = detailDu([{ id: "S2", dossier_id: "D2", partenaire_id: "PX", date_service: jours(-3), statut: "confirme", libelle: "S" }], () => ({ id: "N2", net_prevu: 500, net_paye: 100, sorti_banque: 300 }));
  assert.equal(question[0].question, true);
  f = ouvrirDetailDu({ lignes: question, titre: "Réponse", cx, ecrit: true });
  assert.equal($("#du-pourquoi", fenetre()), null);
  assert.equal(boutonSelection(fenetre()), undefined);
  f();
  document.body.replaceChildren();
  // Avec le droit et un service payable : la phrase existe (vide tant que le bouton est allumé).
  f = ouvrirDetailDu({ lignes: passe, titre: "Écriture", cx, ecrit: true });
  assert.ok($("#du-pourquoi", fenetre()));
  f();
  document.body.replaceChildren();
});

test("un second appui sur « Payer » pendant le chargement n'ouvre pas une deuxième fenêtre (fiche et écran Dû)", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu(2);
  const copies = services.map((r) => r.date_service);
  const remettre = ecarterLesAutres(partenaire, []);
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  const payer = $$("button", $(".pf-du")).find((b) => texte(b) === "Payer");
  cliquer(payer);
  cliquer(payer);
  cliquer(payer);
  await attendre(80);
  assert.equal($$("[role=dialog]").length, 1, "une seule fenêtre");
  assert.equal($$("[id=du-pourquoi]").length, 1, "pas d'identifiant en double");
  assert.equal(new Set($$("input[type=checkbox]").map((c) => c.id)).size, $$("input[type=checkbox]").length);
  remettre();
  nettoyer(services, copies);
  document.body.replaceChildren();
  // Écran Dû : trois appuis rapprochés, une fenêtre.
  const { vueDu } = await import("../src/gestion/js/views/du.mjs");
  document.body.append(vueDu());
  await attendre();
  const bouton = $$("button").find((b) => /^Payer$/.test(texte(b)) && /Détail et paiement/.test(b.getAttribute("aria-label") || ""));
  cliquer(bouton);
  cliquer(bouton);
  await attendre(80);
  assert.equal($$("[role=dialog]").length, 1);
  document.body.replaceChildren();
});

test("« Payer la sélection » : la liste ne se ferme qu'une fois la fenêtre du paiement ouverte ; relecture ratée, la sélection est gardée", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu(2);
  const deux = services.slice(0, 2);
  const copies = deux.map((r) => r.date_service);
  const remettre = ecarterLesAutres(partenaire, deux);
  poserDates(deux, [jours(-9), jours(-8)]);
  etat.store.banqueNetsSortis = async () => [];
  etat.store.netsSortiesEnAttente = async () => [];
  const vrai = etat.store.netsReservations.bind(etat.store);
  const ouvrirListe = async () => {
    document.body.replaceChildren();
    document.body.append(fichePartenaire(partenaire.id));
    await attendre();
    cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
    await attendre();
  };
  // Panne du réseau : la liste reste ouverte, les cases aussi, un message le dit.
  await ouvrirListe();
  etat.store.netsReservations = async () => { throw new Error("Failed to fetch"); };
  cliquer(boutonSelection(fenetre()));
  await attendre(80);
  assert.equal($$("[role=dialog]").length, 1, "la liste est toujours là");
  assert.equal(coches(fenetre()), 2, "la sélection est gardée");
  assert.match(texte(document.body), /Impossible de vérifier si ce service est déjà payé/);
  // Réseau revenu : la fenêtre du paiement s'ouvre et la liste se ferme.
  etat.store.netsReservations = vrai;
  cliquer(boutonSelection(fenetre()));
  await attendre(120);
  assert.equal($$("[role=dialog]").length, 1);
  assert.match(texte(fenetre()), /Enregistrer le paiement/);
  document.body.replaceChildren();
  remettre();
  nettoyer(deux, copies);
});

test("un service annulé depuis l'ouverture de la liste : la fenêtre du paiement ne s'ouvre pas, l'écran le dit", async () => {
  await allerA("excursions");
  const { partenaire, services } = partenaireAvecDu(2);
  const deux = services.slice(0, 2);
  const copies = deux.map((r) => r.date_service);
  const remettre = ecarterLesAutres(partenaire, deux);
  poserDates(deux, [jours(-9), jours(-8)]);
  etat.store.banqueNetsSortis = async () => [];
  etat.store.netsSortiesEnAttente = async () => [];
  const vraiEtat = etat.store.etatReservations.bind(etat.store);
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
  await attendre();
  assert.equal(coches(fenetre()), 2);
  // Un collègue annule le premier service : la base le dit à la relecture.
  etat.store.etatReservations = async (ids) => (await vraiEtat(ids)).map((x) => (x.id === deux[0].id ? { ...x, statut: "annule" } : x));
  cliquer(boutonSelection(fenetre()));
  await attendre(120);
  assert.equal($$("[role=dialog]").length, 0, "ni fenêtre de paiement, ni liste périmée");
  assert.match(texte(document.body), /Ce service vient d'être annulé ou passé sur place/);
  assert.equal(deux[0].statut, "annule", "l'écran a relu l'état du service");
  // Idem pour un dossier annulé et pour un service passé sur place.
  deux[0].statut = "confirme";
  etat.store.etatReservations = vraiEtat;
  for (const [champ, valeur] of [["paye_sur_place", true]]) {
    deux[1][champ] = false;
    document.body.replaceChildren();
    etat.store.etatReservations = async (ids) => (await vraiEtat(ids)).map((x) => (x.id === deux[1].id ? { ...x, [champ]: valeur } : x));
    document.body.append(fichePartenaire(partenaire.id));
    await attendre();
    cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
    await attendre();
    cliquer(boutonSelection(fenetre()));
    await attendre(120);
    assert.equal($$("[role=dialog]").length, 0, champ);
    deux[1][champ] = false;
  }
  const dossier = etat.db.dossiers.find((d) => d.id === deux[0].dossier_id);
  const annule = dossier.annule;
  etat.store.etatReservations = async (ids) => (await vraiEtat(ids)).map((x) => (x.dossier_id === dossier.id ? { ...x, dossier_annule: true } : x));
  document.body.replaceChildren();
  document.body.append(fichePartenaire(partenaire.id));
  await attendre();
  cliquer($$("button", $(".pf-du")).find((b) => texte(b) === "Payer"));
  await attendre();
  cliquer(boutonSelection(fenetre()));
  await attendre(120);
  assert.equal($$("[role=dialog]").length, 0, "dossier annulé");
  dossier.annule = annule;
  etat.store.etatReservations = vraiEtat;
  document.body.replaceChildren();
  remettre();
  nettoyer(deux, copies);
});

test("fiche : la zone du dû n'est remplie que si la fiche est encore à l'écran, et le chargement hors connexion ne casse rien", async () => {
  await allerA("excursions");
  const { partenaire } = partenaireAvecDu(1);
  const { remplirDuPartenaire } = await import("../src/gestion/js/views/partenaire-du.mjs");
  let lectures = 0;
  const avant = etat.store.banqueNetsSortis;
  etat.store.banqueNetsSortis = async () => (lectures++, []);
  const zone = document.createElement("div");
  let redessins = 0;
  // Zone jamais posée dans la page (la personne est partie) : rien n'est lancé.
  await remplirDuPartenaire(zone, partenaire, () => redessins++);
  assert.equal(zone.children.length, 0);
  assert.equal(lectures, 0, "aucune lecture de la banque");
  assert.equal(redessins, 0);
  etat.store.banqueNetsSortis = avant;
  const fiche = lire("src/gestion/js/views/partenaires.mjs");
  assert.match(fiche, /import\("\.\/partenaire-du\.mjs"\)\.then\(\(m\) => m\.remplirDuPartenaire\(zoneDu, p, rafraichir\), \(\) => \{\}\)/, "hors connexion : le bloc manque, sans message ni erreur");
});
