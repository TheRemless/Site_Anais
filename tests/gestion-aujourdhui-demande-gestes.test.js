// tests/gestion-aujourdhui-demande-gestes.test.js : la demande dépliée d'Aujourd'hui offre les mêmes gestes que sa ligne de « Demandes du site »
// (menu « … », message du client, lieu manquant, dossier récent du même numéro). Signalé par Jérémy le 07.12.2026. Sur la démo et un DOM minimal.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
document.baseURI = "http://127.0.0.1/gestion/";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { vueDemandesSite } = await import("../src/gestion/js/views/demandes-site.mjs");
const { monterCote } = await import("../src/gestion/js/views/aujourdhui-cote.mjs");
const { aTraiter, trierDemandes } = await import("../src/gestion/js/demandes-site-calc.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const attendre = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const secret = () => etat.brut.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
const COMPTES = new Map(etat.brut.profils.map((p) => [p.nom, p.user_id]));
const premiere = () => trierDemandes(aTraiter(etat.db.demandes_site || []))[0];

async function aujourdhui() {
  document.body.replaceChildren();
  const cote = document.createElement("div");
  document.body.append(cote);
  await monterCote({ liste: [], cote, prepTel: null, memoire: { rappels: [], alertes: new Map() }, rafraichir: () => {}, redessinerJour: () => {}, compteurs: () => {}, choisirOnglet: () => {} });
  await attendre();
  return cote.querySelector(".aj-demandes");
}
// Les entrées du menu « … » : en feuille (pas de souris dans ce DOM), puis refermée en vidant la page.
async function entreesDuMenu(bouton) {
  bouton.click();
  await attendre();
  return document.body.querySelectorAll(".dsite-menu button").map((b) => b.textContent.trim());
}
async function menuDeLaLigne(d) {
  location.hash = "#/demandes?onglet=a_traiter";
  document.body.replaceChildren(await vueDemandesSite());
  await attendre();
  const ligne = [...document.body.querySelectorAll(".dsite-carte")].find((c) => c.getAttribute("data-id") === d.id);
  return entreesDuMenu(ligne.querySelector(".dsite-plus-gestes"));
}

test("le menu « … » d'Aujourd'hui propose les mêmes gestes que la ligne de la demande, avec et sans numéro", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const d = premiere();
  const numero = { telephone: d.telephone, telephone_saisi: d.telephone_saisi };
  for (const [cas, attendu] of [
    [{ telephone: "+447700900999", telephone_saisi: null }, ["Modifier", "Refuser", "Il n'a pas écrit", "Classer"]],
    [{ telephone: null, telephone_saisi: null }, ["Modifier", "Refuser", "Classer"]],
  ]) {
    Object.assign(d, cas);
    const bloc = await aujourdhui();
    const surAujourdhui = await entreesDuMenu(bloc.querySelector(".aj-dem-plus"));
    assert.deepEqual(surAujourdhui, attendu);
    assert.deepEqual(await menuDeLaLigne(d), surAujourdhui, "les deux écrans disent la même chose");
  }
  Object.assign(d, numero);
});

test("Aujourd'hui montre le message du client, et le lieu qui manque seulement quand il manque", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const d = premiere();
  const lieu = d.pickup;
  d.pickup = "";
  let bloc = await aujourdhui();
  assert.match(bloc.querySelector(".dsite-lieu-manque").textContent, /Pas d'hôtel ni de lieu de pickup/);
  // L'alerte arrive après le premier affichage : placée sous les gestes, elle ne fait pas descendre « Confirmer ».
  const enfants = [...bloc.querySelector(".aj-dem").childNodes];
  assert.ok(enfants.indexOf(bloc.querySelector(".aj-dem-act")) < enfants.indexOf(bloc.querySelector(".dsite-lieu-manque")));
  d.pickup = "Lanta Sand Resort";
  bloc = await aujourdhui();
  assert.equal(bloc.querySelector(".dsite-lieu-manque"), null);
  [...bloc.querySelectorAll("button")].find((b) => b.textContent === "Voir le message du client").click();
  await attendre();
  assert.ok(document.body.querySelector(".dsite-message"), "la fenêtre du message s'ouvre");
  d.pickup = lieu;
});

test("Aujourd'hui prévient quand le même numéro a déjà un dossier récent", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const d = premiere();
  const numero = d.telephone;
  const dossier = etat.db.dossiers.filter((x) => x.entite_id === secret().id && !x.sans_suite_le).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const client = etat.db.clients.find((c) => c.id === dossier.client_id);
  const avant = { cree: dossier.created_at, tel: client.telephone };
  dossier.created_at = new Date().toISOString();
  client.telephone = "+447700900888";
  d.telephone = "+447700900888";
  const bloc = await aujourdhui();
  assert.match(bloc.querySelector(".dsite-deja").textContent, new RegExp(dossier.ref));
  d.telephone = numero;
  dossier.created_at = avant.cree;
  client.telephone = avant.tel;
});

test("« Classer » depuis Aujourd'hui classe la demande après confirmation, et la suivante prend sa place", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const d = premiere();
  const bloc = await aujourdhui();
  await entreesDuMenu(bloc.querySelector(".aj-dem-plus"));
  [...document.body.querySelectorAll(".dsite-menu button")].find((b) => b.textContent === "Classer").click();
  await attendre();
  [...document.body.querySelectorAll("button")].filter((b) => b.textContent === "Classer").at(-1).click();
  await attendre(300);
  assert.equal(etat.db.demandes_site.find((x) => x.id === d.id).statut, "classee");
  assert.notEqual(premiere().id, d.id);
});

test("compte en lecture seule : ni « Confirmer » ni « … » sur Aujourd'hui, mais le message du client se lit", async () => {
  const avant = etat.store.utilisateurDemo();
  etat.store.changerUtilisateurDemo(COMPTES.get("Accueil WhatsApp démo"));
  await E.init();
  await E.changerEntite(secret().id, { naviguer: false });
  try {
    const bloc = await aujourdhui();
    assert.equal(bloc.querySelector(".aj-dem-act"), null);
    assert.ok([...bloc.querySelectorAll("button")].some((b) => b.textContent === "Voir le message du client"));
  } finally {
    etat.store.changerUtilisateurDemo(avant);
    await E.init();
  }
});

test("à la souris, un bouton « … » remplacé pendant le chargement ouvre quand même le menu, en feuille", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const { gestesDemande } = await import("../src/gestion/js/views/demandes-site.mjs");
  const avant = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  try {
    document.body.replaceChildren();
    await gestesDemande.menu(document.createElement("button"), premiere());
    await attendre();
    assert.ok(document.body.querySelector(".dsite-menu"), "la feuille s'ouvre");
    assert.equal(document.body.querySelector(".wa-menu-ancre"), null);
  } finally {
    globalThis.matchMedia = avant;
  }
});
