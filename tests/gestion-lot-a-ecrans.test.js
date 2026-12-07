// Lot A (07.12.2026), le vrai écran « Nouveau dossier » de la démo avec un DOM minimal : le brouillon pendant un envoi lent et après un
// échec. Données inventées de la démo.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, "\\$&") };
document.baseURI = "https://essai.invalid/gestion/";
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { nouveauDossier } = await import("../src/gestion/js/views/dossiers.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const attendre = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.body.querySelector(s);
const brouillons = () => Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i)).filter((k) => k.startsWith("gestion-brouillon:ecran:"));
const lireBrouillon = () => (brouillons().length ? JSON.parse(sessionStorage.getItem(brouillons()[0])).valeurs : null);
function taper(champ, valeur) {
  champ.value = valeur;
  champ.dispatchEvent(new Event("input", { bubbles: true }));
}
async function ouvrir() {
  document.body.replaceChildren();
  document.body.append(nouveauDossier());
  await attendre();
}
async function nouveauClient(prenom, nom) {
  $("#client").dispatchEvent(new Event("focus"));
  await attendre(200);
  $("#client-nouveau").dispatchEvent(new Event("mousedown", { bubbles: true }));
  taper($("#prenom"), prenom);
  taper($("#nom"), nom);
}
const envoyer = () => $("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

test("envoi lent puis refusé : aucun brouillon pendant l'envoi, il revient avec le client déjà créé, jamais en double", async () => {
  await E.changerEntite(etat.brut.entites.find((x) => x.slug === "agence").id, { naviguer: false });
  sessionStorage.clear();
  await ouvrir();
  await nouveauClient("Essai", "Doublon");
  assert.equal(lireBrouillon().nom, "Doublon", "gardé pendant la saisie");
  const inserer = etat.store.inserer.bind(etat.store);
  let refuser;
  etat.store.inserer = (table, ligne) => (table === "dossiers" ? new Promise((_, rejet) => (refuser = rejet)) : inserer(table, ligne));
  envoyer();
  await attendre(200);
  assert.ok(refuser, "le dossier est en cours d'écriture");
  assert.deepEqual(brouillons(), [], "revenir maintenant donne un écran vide");
  refuser(new Error("Failed to fetch"));
  await attendre(200);
  etat.store.inserer = inserer;
  const fiches = etat.db.clients.filter((c) => c.nom === "Doublon");
  assert.equal(fiches.length, 1);
  assert.equal(lireBrouillon().client, fiches[0].id, "le brouillon désigne la fiche déjà écrite");
  assert.equal(lireBrouillon().nouveau, false);
  envoyer();
  await attendre(300);
  assert.equal(etat.db.clients.filter((c) => c.nom === "Doublon").length, 1, "le nouvel essai ne recrée pas le client");
  assert.equal(etat.db.dossiers.filter((d) => d.client_id === fiches[0].id).length, 1);
  assert.deepEqual(brouillons(), [], "créé : plus de brouillon");
});

test("reprise après un détour : les champs reviennent, « Repartir de zéro » les efface", async () => {
  sessionStorage.clear();
  await ouvrir();
  await nouveauClient("Jeanne", "Reprise");
  taper($("#tel"), "+41 79 000 00 99");
  await ouvrir();
  assert.equal($("#nom").value, "Reprise");
  assert.equal($("#tel").value, "+41 79 000 00 99");
  assert.ok($(".brouillon-note"));
  $(".brouillon-note button").dispatchEvent(new Event("click", { bubbles: true }));
  await attendre();
  assert.deepEqual(brouillons(), []);
});
