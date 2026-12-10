// Les écrans qui notent de l'argent (06.12.2026), sur la démo et un DOM minimal (aides-dom.mjs) : « 1.800 » s'enregistre mille huit
// cents, un montant illisible ou une date future n'écrivent rien et disent pourquoi. Données inventées de la démo.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installerDom } from "./aides-dom.mjs";

installerDom();
// La fiche du dossier cherche des enfants directs (« :scope > h2 »), que le DOM minimal ne connaît pas.
{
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
const { ficheDossier } = await import("../src/gestion/js/views/dossier.mjs");
const { noterPaiementWhatsApp } = await import("../src/gestion/js/views/whatsapp-paiement.mjs");
const { vueEncaisser } = await import("../src/gestion/js/views/encaisser.mjs");
const { formulaireReservation } = await import("../src/gestion/js/views/reservations.mjs");
const P = await import("../src/gestion/js/views/paiement-partenaire.mjs");
const { ligneAPayer } = await import("../src/gestion/js/paiements-partenaire-calc.mjs");
const { jourLocal } = await import("../src/gestion/js/contexte-org.mjs");
const { ajouterJours } = await import("../src/gestion/js/calc.mjs");
const { entreeMontant } = await import("../src/gestion/js/views/champ-montant.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const secret = etat.brut.entites.find((e) => e.slug === "excursions");
if (etat.entiteId !== secret.id) await E.changerEntite(secret.id, { naviguer: false });
beforeEach(() => document.body.replaceChildren());

const attendre = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.body.querySelector(s);
const taper = (champ, valeur) => {
  champ.value = valeur;
  champ.dispatchEvent(new Event("input", { bubbles: true }));
};
const envoyer = async (champ) => {
  champ.closest("form").requestSubmit();
  await attendre();
};
const erreurs = () => [...document.body.querySelectorAll(".erreur-champ")].map((e) => e.textContent);
const demain = () => ajouterJours(jourLocal(), 1);

// Un dossier de la démo avec au moins 2 000 à encaisser : 1.800 ne déclenche pas la confirmation de dépassement.
const aEncaisser = () => E.resumes().find((r) => !r.dossier.annule && r.reste >= 2000);
const paiementsDe = (id) => etat.brut.paiements.filter((p) => p.dossier_id === id);

test("fiche du dossier : date future et montant ambigu refusés sans rien écrire, « 1.800 » enregistré 1800", async () => {
  const { dossier } = aEncaisser();
  document.body.append(await ficheDossier(dossier.id));
  const montant = $("#p-montant");
  assert.equal(montant.getAttribute("type"), "text", "jamais type=number : il lisait 1.800 comme 1,8");
  assert.equal(montant.getAttribute("inputmode"), "decimal");
  assert.equal($("#p-date").getAttribute("max"), jourLocal());
  const avant = paiementsDe(dossier.id).length;

  taper(montant, "1.800");
  assert.match(montant.closest(".champ").textContent, /Compris : .*1.?800/);
  $("#p-date").value = demain();
  await envoyer(montant);
  assert.deepEqual(erreurs(), ["La date du paiement ne peut pas être dans le futur."]);
  assert.equal(paiementsDe(dossier.id).length, avant);

  $("#p-date").value = jourLocal();
  taper(montant, "1.80.5");
  await envoyer(montant);
  assert.match(erreurs().join(" "), /Montant ambigu/);
  assert.equal(paiementsDe(dossier.id).length, avant);

  // Un montant d'origine sans sa devise est refusé (refonte de la fiche, D10) : rien n'est prérempli, la devise et l'équivalent sont obligatoires.
  taper(montant, "1.800");
  taper($("#p-orig-m"), "12,50");
  await envoyer(montant);
  assert.match(erreurs().join(" "), /devise payée/);
  assert.equal(paiementsDe(dossier.id).length, avant);
  const devise = $("#p-orig-d");
  devise.value = [...devise.options].find((o) => o.value && o.value !== (E.etat.db.reglages || {}).devise).value;
  devise.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(montant.value, "", "autre devise : le montant n'est plus prérempli");
  await envoyer(montant);
  assert.match(erreurs().join(" "), /Indiquez ce que cela compte/, "autre devise : l'équivalent est obligatoire");
  assert.equal(paiementsDe(dossier.id).length, avant);
  taper(montant, "1.800");
  await envoyer(montant);
  const nouveaux = paiementsDe(dossier.id).slice(avant);
  assert.deepEqual(nouveaux.map((p) => [p.montant, p.origine_montant, p.date, p.origine_devise]), [[1800, 12.5, jourLocal(), devise.value]]);
});

test("paiement noté depuis WhatsApp : mêmes refus, « 1,800 » enregistré 1800", async () => {
  const { dossier } = aEncaisser();
  const avant = paiementsDe(dossier.id).length;
  await noterPaiementWhatsApp({ conversation: { id: "conv-exemple" }, dossier });
  const montant = $("#wap-montant");
  assert.equal(montant.getAttribute("type"), "text");
  taper(montant, "1,800");
  $("#wap-date").value = demain();
  await envoyer(montant);
  assert.deepEqual(erreurs(), ["La date du paiement ne peut pas être dans le futur."]);
  assert.equal(paiementsDe(dossier.id).length, avant);
  $("#wap-date").value = jourLocal();
  // Un montant différent de celui du test précédent : pas de question « second paiement identique ».
  taper(montant, "1,750");
  await envoyer(montant);
  assert.deepEqual(paiementsDe(dossier.id).slice(avant).map((p) => p.montant), [1750]);
});

test("paiement au partenaire : « 1.800 » payé 1800, un montant illisible refusé", async () => {
  const resa = etat.db.reservations.find((r) => r.partenaire_id && r.statut !== "annule" && !r.paye_sur_place && etat.brut.reservations_nets.some((n) => n.reservation_id === r.id && n.net_prevu > 0 && !n.net_paye));
  await E.enregistrerLie("reservations_nets", "reservation_id", resa.id, { net_prevu: 5000 });
  const net = () => etat.brut.reservations_nets.find((n) => n.reservation_id === resa.id);
  await P.payerApresRelecture([ligneAPayer(resa, P.netAvecSortie(resa))], { apres: () => {} });
  const montant = $("#pp-montant");
  assert.equal(montant.getAttribute("type"), "text");
  taper(montant, "1.80.5");
  await envoyer(montant);
  assert.match(erreurs().join(" "), /Montant ambigu/);
  assert.ok(!net().net_paye);
  taper(montant, "1.800");
  await envoyer(montant);
  assert.equal(net().net_paye, 1800);
});

test("commission encaissée : la feuille s'ouvre et « 1,100 » vaut 1100", async () => {
  document.body.append(vueEncaisser());
  const coche = $(".enc-liste input[type=checkbox]");
  coche.click();
  await attendre();
  const bouton = [...document.body.querySelectorAll("button")].find((b) => /^Encaisser/.test(b.textContent) && !b.closest("[hidden]"));
  bouton.click();
  await attendre();
  const montants = [...document.body.querySelectorAll(".enc-feuille-dossier input[inputmode=decimal]")];
  assert.ok(montants.length, "la feuille d'encaissement est ouverte");
  assert.ok(montants.every((m) => m.getAttribute("type") === "text"));
  montants.forEach((m) => taper(m, "1,100"));
  assert.match(montants[0].closest(".champ").textContent, /Compris : .*1.?100/);
  const total = Number($(".enc-total").textContent.replace(/[^\d]/g, ""));
  assert.equal(total, 1100 * montants.length);
  // Une date de réception future : rien ne s'écrit (le formulaire est en novalidate, le max du champ ne suffit pas).
  const recues = () => etat.brut.reservations_nets.filter((n) => n.commission_recue > 0).length;
  const avant = recues();
  $("#enc-date").value = demain();
  await envoyer(montants[0]);
  assert.match(erreurs().join(" "), /ne peut pas être dans le futur/);
  assert.equal(recues(), avant);
});

test("fiche d'une réservation : « 1.800 » vendu 1800, un montant illisible refusé", async () => {
  const r = etat.db.reservations.find((x) => x.statut !== "annule" && !x.ligne_id && !x.prestation_id && !x.trajet_id) || etat.db.reservations.find((x) => x.statut !== "annule" && !x.ligne_id);
  const dossier = aEncaisser().dossier;
  const neuve = await E.inserer("reservations", { dossier_id: dossier.id, ligne_id: "", libelle: "Sortie Exemple", date_service: r.date_service, personnes: { adultes: 2, enfants: 0 }, statut: "confirme", montant_vente: 900, paye_sur_place: false, details: {} });
  let fini = false;
  document.body.append(formulaireReservation(etat.db.reservations.find((x) => x.id === neuve.id), () => (fini = true)));
  const vente = $("#r-vente");
  taper(vente, "1.80.5");
  await envoyer(vente);
  assert.match(erreurs().join(" "), /Montant ambigu/);
  taper(vente, "1.800");
  await envoyer(vente);
  await attendre(100);
  assert.equal(fini, true);
  assert.equal(etat.brut.reservations.find((x) => x.id === neuve.id).montant_vente, 1800);
});

test("un nombre prérempli par le code n'est jamais relu mille fois trop grand", () => {
  assert.equal(entreeMontant({ value: 33.333 }).value, "33.33");
  assert.equal(entreeMontant({ value: 0.1 + 0.2 }).value, "0.3");
  assert.equal(entreeMontant({ value: "" }).value, "");
});

test("Comptabilité, « reçu en espèces » : montant relu sous le champ, illisible refusé avec sa raison", async () => {
  const { blocQuestions } = await import("../src/gestion/js/views/comptabilite-questions.mjs");
  const c = { id: "q-exemple", type: "attendue", entite_id: secret.id, devise: "THB", date: jourLocal(), partenaire_id: null, pourquoi: { texte: "Question Exemple", vars: {} }, fiches: [{ fiche_id: "f-exemple", attendu: 1800.5, dossier_id: null, reservation_id: null, libelle: "Sortie Exemple" }], solutions: [{ code: "recu_especes", titre: { texte: "Reçu en espèces" }, raison: { texte: "Raison Exemple" } }] };
  const [bloc] = [blocQuestions({ questions: { constats: [c], garde: null, erreur: null, plusTard: [], bloques: [], repondues: [] }, mois: jourLocal().slice(0, 7), ajd: jourLocal(), sortie: () => "#/", adresse: () => "#/", plusieurs: false, entier: false })].flat();
  document.body.append(bloc);
  [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Reçu en espèces").click();
  await attendre();
  const montant = $("#cq-montant");
  assert.equal(montant.getAttribute("type"), "text");
  assert.equal(montant.value, "1800.5");
  taper(montant, "1,750");
  assert.match(montant.closest(".champ").textContent, /Compris : .*1.?750/);
  taper(montant, "1.80.5");
  await envoyer(montant);
  assert.match(erreurs().join(" "), /Montant ambigu/);
});

test("brouillon repris puis « Repartir de zéro » : le montant compris suit le champ (R482-B2)", async () => {
  const { modal, h, champ } = await import("../src/gestion/js/ui.mjs");
  const { montrerCompris } = await import("../src/gestion/js/views/champ-montant.mjs");
  const cle = "gestion-brouillon:essai-montant";
  const { ecrireBrouillon } = await import("../src/gestion/js/mobile-calc.mjs");
  sessionStorage.setItem(cle, ecrireBrouillon(["9.999"]));
  const entree = entreeMontant({ id: "br-montant", value: "2400" });
  const form = h("form", null, champ("Vendu", entree));
  const { lireMontant } = await import("../src/gestion/js/montant-calc.mjs");
  montrerCompris(entree, "THB", lireMontant);
  modal("Essai", form, { brouillon: "essai-montant" });
  const ligne = () => entree.closest(".champ").textContent;
  assert.equal(entree.value, "9.999");
  assert.match(ligne(), /Compris : .*9.?999/);
  [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Repartir de zéro").click();
  assert.equal(entree.value, "2400");
  assert.match(ligne(), /Compris : .*2.?400/);
});

test("« solder l'écart » et commission Taxi datent du jour de l'organisation (R482-B7)", () => {
  const lire = (f) => fs.readFileSync(new URL(`../src/gestion/js/views/${f}`, import.meta.url), "utf8");
  assert.match(lire("dossier.mjs"), /inserer\("paiements", \{ dossier_id: d\.id, date: jourLocal\(\), montant: ecart\.montant/);
  assert.match(lire("taxi-hier.mjs"), /const jour = jourLocal\(\);/);
});

test("net d'une ligne : un texte refusé rend le net d'avant, aussi quand il n'y en avait pas (R482-C1)", async () => {
  // L'aperçu du document suit sa taille : rien à mesurer ici.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const { editeur } = await import("../src/gestion/js/views/editeur.mjs");
  const ligne = { id: "Lnet", kind: "ligne", libre: true, libelle: "Sortie Exemple", titre: "Sortie Exemple", intro: "", puces: [], unite: 900, qte: 1, montant: null, pct: null };
  const dossier = aEncaisser().dossier;
  for (const avant of [undefined, 700]) {
    document.body.replaceChildren();
    const doc = await E.inserer("documents", { dossier_id: dossier.id, type: "devis", date_emission: jourLocal(), envoye_le: null, updated_at: new Date().toISOString(), contenu: { langue: "fr", devise: "THB", lignes: [{ ...ligne, ...(avant === undefined ? {} : { net: avant }) }] } });
    document.body.append(await editeur(doc.id));
    const net = $("#lLnet-net");
    assert.ok(net, "le champ du net est à l'écran");
    net.dispatchEvent(new Event("focus"));
    for (const t of ["0", "0.", "0.8", "0.80", "0.800"]) taper(net, t);
    await attendre(900);
    const enregistre = etat.brut.documents.find((x) => x.id === doc.id).contenu.lignes[0].net;
    assert.equal(enregistre, avant, `net d'avant : ${avant}`);
  }
});

test("brochure : zéro est refusé avec sa raison, jamais ignoré (R482-C2)", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/brochure.mjs", import.meta.url), "utf8");
  assert.match(vue, /if \(texte && !\(lu\.valeur > 0\)\) return refuserMontant\(el, lu\.erreur \? refusMontant\(lu\.erreur\) : tr\("Indiquez un montant supérieur à zéro\."\)\);/);
});
