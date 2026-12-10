// Les documents ne se chargent pas avec les listes (07.12.2026) : une option vendue (extension, lunch box) n'est écrite que sur la facture. La
// liste des réservations, la feuille du jour et le voucher doivent la montrer sans que le dossier ait été ouvert, par le vrai chemin de la démo.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { creerDossierExcursions, refProposee } = await import("../src/gestion/js/views/creation-excursions.mjs");
const { vouchersDuDossier, renderVoucher } = await import("../src/gestion/js/views/voucher.mjs");
const { listeReservations, vueReservations } = await import("../src/gestion/js/views/reservations.mjs");
const { vueFeuilleDuJour } = await import("../src/gestion/js/views/feuille-jour.mjs");
const { noterEnvoi } = await import("../src/gestion/js/views/envois-vouchers.mjs");
const { blocOptionsReservation } = await import("../src/gestion/js/views/options-reservation.mjs");
const { ligneDepuisPrestation, ligneOption, peutPorterOptions } = await import("../src/gestion/js/partenaires-calc.mjs");
const { aujourdhui } = await import("../src/gestion/js/calc.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const dans = () => E.changerEntite(E.etat.brut.entites.find((e) => e.slug === "excursions").id, { naviguer: false });
const plusJours = (n) => new Date(Date.parse(`${aujourdhui()}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const attendre = () => new Promise((r) => setTimeout(r, 30));
// Rouvrir l'outil : les listes sont relues, aucun document n'est en mémoire.
async function rouvrir() {
  await E.recharger();
  dans();
  assert.equal(E.etat.db.documents.length, 0, "la démo ne charge pas les documents avec les listes");
}

let n = 0;
async function dossierAvecOption() {
  dans();
  const rok = E.etat.db.prestations.find((p) => p.libelle === "Koh Rok by private longtail, 1 to 6 people" && p.entite_id === E.etat.entiteId);
  const extension = E.etat.db.prestations.find((p) => (p.option_de || []).includes(rok.id) && /Koh Ha/.test(p.libelle));
  const jour = plusJours(2);
  const parent = ligneDepuisPrestation(rok, null, { date: jour, qte: 1 });
  Object.assign(parent, { personnes: { adultes: 2, enfants: 0 } });
  const option = ligneOption(extension, parent, null, { personnes: parent.personnes });
  const d = await creerDossierExcursions({ client: { prenom: "Jane", nom: `Option ${++n}`, telephone: `+4477009003${10 + n}`, hotel: "Resort Exemple" }, lignes: [parent, option], ref: refProposee(), silencieux: true });
  const r = E.etat.db.reservations.find((x) => x.dossier_id === d.id);
  return { d, r, jour };
}

test("une option ne peut se cacher que sur un service lié à des lignes : à plusieurs lignes, ou dont le tarif a des options", () => {
  const prestations = [{ id: "opt", option_de: ["rok"] }, { id: "rok" }, { id: "taxi" }];
  assert.equal(peutPorterOptions({ ligne_id: "a", prestation_id: "rok" }, prestations), true);
  assert.equal(peutPorterOptions({ ligne_id: "a", details: { lignes_ids: ["a", "b"] }, prestation_id: "taxi" }, prestations), true);
  assert.equal(peutPorterOptions({ ligne_id: "a", details: { lignes_ids: ["a"] }, prestation_id: "taxi" }, prestations), false);
  assert.equal(peutPorterOptions({ prestation_id: "rok" }, prestations), false, "sans ligne : les options sont sur la réservation");
});

test("liste des réservations : l'option s'affiche sans que le dossier ait été ouvert, et les totaux ne bougent pas", async () => {
  const { d } = await dossierAvecOption();
  await rouvrir();
  const avant = E.resumeDossier(d.id);
  const r = E.etat.db.reservations.find((x) => x.dossier_id === d.id);
  const ul = listeReservations([r]);
  await attendre();
  assert.match(ul.textContent, /\+ Koh Ha extension/);
  const apres = E.resumeDossier(d.id);
  assert.deepEqual([apres.total, apres.recu, apres.reste, apres.statut], [avant.total, avant.recu, avant.reste, avant.statut]);
});

test("feuille du jour : l'option figure sans que le dossier ait été ouvert", async () => {
  const { jour } = await dossierAvecOption();
  await rouvrir();
  const ecran = vueFeuilleDuJour();
  ecran.querySelector(`button[data-jour="${jour}"]`).click();
  await attendre();
  assert.match(ecran.textContent, /\+ Koh Ha extension/);
});

test("voucher envoyé depuis la liste : la trace figée est celle du voucher complet, sans fausse alerte « modifié » ensuite", async () => {
  const { d, r } = await dossierAvecOption();
  await rouvrir();
  assert.equal(await noterEnvoi(r, "client"), true);
  await E.chargerDossier(d.id);
  const [x] = vouchersDuDossier(d.id);
  assert.match(renderVoucher(x).textContent, /Koh Ha extension/);
  assert.equal(x.envoi.modifie, false);
  // Et l'inverse : rouvert sans dossier, la carte ne demande pas de renvoyer.
  await rouvrir();
  const ul = listeReservations([E.etat.db.reservations.find((y) => y.id === r.id)]);
  await attendre();
  assert.doesNotMatch(ul.textContent, /modifié depuis l'envoi|changed since/i);
});

test("une seule lecture pour plusieurs dossiers, aucune quand rien ne peut porter d'option", async () => {
  const a = await dossierAvecOption();
  const b = await dossierAvecOption();
  await rouvrir();
  const appels = [];
  const vrai = E.etat.store.documentsDesDossiers;
  E.etat.store.documentsDesDossiers = (ids) => (appels.push(ids), vrai.call(E.etat.store, ids));
  try {
    const rs = [a.d.id, b.d.id].map((id) => E.etat.db.reservations.find((x) => x.dossier_id === id));
    listeReservations(rs);
    listeReservations(rs);
    await attendre();
    listeReservations(rs);
    await attendre();
    assert.equal(appels.length, 1);
    assert.deepEqual([...appels[0]].sort(), [a.d.id, b.d.id].sort());
    listeReservations([{ ...rs[0], id: "sans", dossier_id: "autre", ligne_id: null, details: {} }]);
    await attendre();
    assert.equal(appels.length, 1);
  } finally {
    E.etat.store.documentsDesDossiers = vrai;
  }
});

test("écran Réservations : une seule lecture pour toute la liste, pas une par jour ; lecture ratée, rien ne casse", async () => {
  await dossierAvecOption();
  await dossierAvecOption();
  await rouvrir();
  const appels = [];
  const vrai = E.etat.store.documentsDesDossiers;
  E.etat.store.documentsDesDossiers = (ids) => (appels.push(ids), vrai.call(E.etat.store, ids));
  try {
    const ecran = vueReservations();
    await attendre();
    assert.equal(appels.length, 1);
    assert.match(ecran.textContent, /\+ Koh Ha extension/);
    await rouvrir();
    E.etat.store.documentsDesDossiers = async () => { throw new Error("réseau coupé"); };
    const { jour } = await dossierAvecOption();
    await rouvrir();
    const feuille = vueFeuilleDuJour();
    feuille.querySelector(`button[data-jour="${jour}"]`).click();
    await attendre();
    assert.match(feuille.textContent, /options n'ont pas pu être lues|options could not be read/);
  } finally {
    E.etat.store.documentsDesDossiers = vrai;
  }
});

test("voucher sous l'autre logo : changer d'entreprise pendant la lecture ne perd pas la trace d'envoi", async () => {
  const { r } = await dossierAvecOption();
  await rouvrir();
  const secret = E.etat.entiteId;
  const taxi = E.etat.brut.entites.find((e) => e.slug === "taxi").id;
  const note = noterEnvoi(r, "client");
  E.changerEntite(taxi, { naviguer: false });
  assert.equal(await note, true);
  assert.equal(E.etat.entiteId, taxi, "l'écran reste où la personne est allée");
  const lue = E.etat.brut.reservations.find((x) => x.id === r.id);
  assert.ok(lue.details.voucher_fige && lue.details.voucher_fige.empreinte, "voucher figé");
  E.changerEntite(secret, { naviguer: false });
});

test("un paiement supprimé pendant la lecture ne réapparaît pas", async () => {
  const { d } = await dossierAvecOption();
  await E.inserer("paiements", { dossier_id: d.id, date: aujourdhui(), montant: 100, type: "acompte", moyen: "virement", note: "" });
  await rouvrir();
  const vrai = E.etat.store.documentsDesDossiers;
  let lacher;
  const porte = new Promise((ok) => (lacher = ok));
  let lectures = 0;
  E.etat.store.documentsDesDossiers = async (ids) => {
    const lu = await vrai.call(E.etat.store, ids);
    if (++lectures === 1) await porte;
    return lu;
  };
  try {
    const attente = E.chargerDocumentsDe(E.etat.db.reservations.filter((x) => x.dossier_id === d.id));
    await attendre();
    await E.chargerDossier(d.id);
    const paiement = E.etat.db.paiements.find((p) => p.dossier_id === d.id);
    await E.supprimer("paiements", paiement.id);
    lacher();
    await attente;
    assert.equal(E.etat.brut.paiements.some((p) => p.id === paiement.id), false);
  } finally {
    E.etat.store.documentsDesDossiers = vrai;
  }
});

test("avant de réécrire une facture en supprimant un service, le dossier est relu : la copie lue pour les listes peut dater", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/reservations.mjs", import.meta.url), "utf8");
  assert.match(vue, /async function supprimerReservation\(r\) \{[\s\S]{0,400}await chargerDossier\(r\.dossier_id\)/);
});

test("une copie lue pour les listes n'est pas un dossier ouvert : le formulaire la relit ; dossier ouvert, il est prêt tout de suite", async () => {
  const { d } = await dossierAvecOption();
  const vente = document.createElement("input");
  const service = () => E.etat.db.reservations.find((x) => x.dossier_id === d.id);
  await rouvrir();
  await E.chargerDocumentsDe([service()]);
  assert.equal(E.dossierCharge(d.id), false);
  const bloc = blocOptionsReservation(service(), { vente });
  assert.equal(bloc.pret(), false);
  await attendre();
  assert.equal(bloc.pret(), true);
  // L'Assistant charge le dossier puis enregistre aussitôt sa fenêtre cachée : les options doivent être prêtes, sinon celle ajoutée se perd.
  await rouvrir();
  await E.chargerDocumentsDe([service()]);
  await E.chargerDossier(d.id);
  assert.equal(blocOptionsReservation(service(), { vente }).pret(), true);
});
