// « Payer » un partenaire : la fenêtre ne s'ouvre qu'après avoir relu le service ET les sorties de banque (relectures R465-C07, D02 et D03). Une
// lecture ratée est une erreur, jamais une liste vide : sinon la personne refait un virement déjà parti. Les vrais écrans de la démo et un DOM
// minimal (aides-dom.mjs) ; le vrai stockage Supabase avec un client simulé. Données inventées.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const P = await import("../src/gestion/js/views/paiement-partenaire.mjs");
const { ligneAPayer } = await import("../src/gestion/js/paiements-partenaire-calc.mjs");
const { avecReprise, RELEVE_OCCUPE, RELEVE_PARTI } = await import("../src/gestion/js/banque-reprise.mjs");
const { creer } = await import("../src/gestion/js/store-supabase.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const nets = () => etat.brut.reservations_nets;
const secret = etat.brut.entites.find((e) => etat.brut.reservations.some((r) => r.entite_id === e.id && !r.paye_sur_place && nets().some((n) => n.reservation_id === r.id && Number(n.net_prevu) >= 500 && !n.net_paye)));
if (etat.entiteId !== secret.id) await E.changerEntite(secret.id);
const resa = etat.db.reservations.find((r) => r.partenaire_id && r.statut !== "annule" && !r.paye_sur_place && nets().some((n) => n.reservation_id === r.id && Number(n.net_prevu) >= 500 && !n.net_paye));
const net = () => nets().find((n) => n.reservation_id === resa.id);

const vrai = { nets: etat.store.netsReservations.bind(etat.store) };
const panne = async () => { throw new Error("Failed to fetch"); };
const fenetres = () => document.querySelectorAll("[role=dialog]").length + document.querySelectorAll("dialog").length;
const textes = () => document.body.textContent;
beforeEach(() => {
  document.body.replaceChildren();
  etat.store.netsReservations = vrai.nets;
  etat.store.banqueNetsSortis = async () => [];
  etat.store.netsSortiesEnAttente = async () => [];
});
const payer = async () => {
  let redessine = 0;
  await P.payerApresRelecture([ligneAPayer(resa, P.netAvecSortie(resa))], { apres: () => redessine++ });
  return redessine;
};

test("tout se lit : la fenêtre s'ouvre (témoin)", async () => {
  await payer();
  assert.equal(fenetres(), 1);
});
for (const [quoi, nom] of [["les nets", "netsReservations"], ["le total des sorties", "banqueNetsSortis"], ["les sorties en attente", "netsSortiesEnAttente"]])
  test(`${quoi} ne se lisent pas : la fenêtre ne s'ouvre pas et l'écran dit pourquoi`, async () => {
    etat.store[nom] = panne;
    await payer();
    assert.equal(fenetres(), 0, "aucune fenêtre de paiement");
    assert.match(textes(), /Impossible de vérifier si ce service est déjà payé/);
    // La panne passée, le même bouton ouvre la fenêtre.
    document.body.replaceChildren();
    etat.store.netsReservations = vrai.nets;
    etat.store.banqueNetsSortis = async () => [];
    etat.store.netsSortiesEnAttente = async () => [];
    await payer();
    assert.equal(fenetres(), 1);
  });
test("la relecture réussit sans rendre la ligne du service : on ne sait pas, la fenêtre ne s'ouvre pas (R465-E01)", async () => {
  const autre = etat.db.reservations.find((r) => r.id !== resa.id && nets().some((n) => n.reservation_id === r.id));
  for (const rendu of [[], null, nets().filter((n) => n.reservation_id === autre.id)]) {
    document.body.replaceChildren();
    etat.store.netsReservations = async () => structuredClone(rendu);
    await payer();
    assert.equal(fenetres(), 0);
    assert.match(textes(), /Impossible de vérifier si ce service est déjà payé/);
  }
});
test("une sortie attend sur ce service depuis l'affichage : pas de fenêtre, l'écran se redessine", async () => {
  const ligne = ligneAPayer(resa, P.netAvecSortie(resa));
  etat.store.banqueNetsSortis = async () => [{ net_id: net().id, montant: 300, dernier: "2026-12-02" }];
  etat.store.netsSortiesEnAttente = async () => [{ net_id: net().id, rapprochement: "X", montant: 300, date_sortie: "2026-12-02" }];
  let redessine = 0;
  await P.payerApresRelecture([ligne], { apres: () => redessine++ });
  assert.deepEqual([fenetres(), redessine], [0, 1]);
  assert.match(textes(), /Ce service vient de changer/);
});

// ---- Le stockage : seule l'absence de la fonction veut dire « rien » --------------------------------------------------------------------------
const requete = { select: () => requete, eq: () => requete, order: () => requete, then: (f) => Promise.resolve({ data: [], error: null }).then(f) };
const stockage = (error) => creer({ SUPABASE_URL: "https://essai.invalid", SUPABASE_ANON_KEY: "x" }, { client: { auth: { onAuthStateChange() {}, getSession: async () => ({ data: {} }) }, from: () => requete, rpc: async () => ({ data: null, error }) } });
test("stockage : une lecture ratée des sorties est une erreur, une fonction absente est une liste vide", async () => {
  for (const error of [{ message: "TypeError: Failed to fetch", code: "" }, { message: "canceling statement due to statement timeout", code: "57014" }, { message: "permission denied", code: "42501" }, { message: 'relation "banque_rapprochements" does not exist', code: "42P01" }, { message: "column x.montant does not exist", code: "42703" }, { message: "JWT expired", code: "PGRST301" }, { message: "Could not query the database for the schema cache", code: "PGRST002" }]) {
    await assert.rejects(stockage(error).banqueNetsSortis("e"), { message: error.message });
    await assert.rejects(stockage(error).netsSortiesEnAttente("e"), { message: error.message });
  }
  for (const code of ["PGRST202", "42883"]) {
    const absente = { message: "Could not find the function", code };
    assert.deepEqual(await stockage(absente).banqueNetsSortis("e"), []);
    assert.equal(await stockage(absente).netsSortiesEnAttente("e"), null);
  }
});
test("stockage : un geste de la Banque garde le code de l'erreur, qui dit s'il peut se rejouer", async () => {
  await assert.rejects(stockage({ message: "deadlock detected", code: "40P01" }).banqueRpc("banque_valider", {}), { code: "40P01" });
});

// ---- R465-D01 : deux gestes sur le même relevé ------------------------------------------------------------------------------------------------
const interbloque = () => Object.assign(new Error("deadlock detected"), { code: "40P01" });
const suite = (...reponses) => { const f = async () => { f.n++; const r = reponses.shift(); if (r instanceof Error) throw r; return r; }; f.n = 0; return f; };
test("interblocage : le geste se rejoue une fois, après relecture", async () => {
  const ordre = [];
  const g = suite(interbloque(), 3);
  assert.equal(await avecReprise(async () => { ordre.push("geste"); return g(); }, { relire: async () => ordre.push("relire") > 0 }), 3);
  assert.deepEqual(ordre, ["geste", "relire", "geste"]);
});
test("second interblocage, reprise sans effet, relevé parti : un message clair, jamais un succès", async () => {
  const deux = suite(interbloque(), interbloque(), 3);
  await assert.rejects(avecReprise(deux), { message: RELEVE_OCCUPE });
  assert.equal(deux.n, 2, "jamais une troisième fois");
  await assert.rejects(avecReprise(suite(interbloque(), 0), { vide: (n) => n === 0 }), { message: RELEVE_OCCUPE });
  const parti = suite(interbloque(), 3);
  await assert.rejects(avecReprise(parti, { relire: async () => false }), { message: RELEVE_PARTI });
  assert.equal(parti.n, 1, "relevé remplacé : rien n'est rejoué");
});
test("« Rouvrir » ne se rejoue jamais : l'écran se relit et la personne refait le geste (R465-E03)", async () => {
  const g = suite(interbloque(), 1);
  await assert.rejects(avecReprise(g, { rejouer: false }), (e) => e.message === RELEVE_OCCUPE && e.relu === true);
  assert.equal(g.n, 1);
});
test("toute autre erreur passe telle quelle, sans reprise", async () => {
  for (const err of [new Error("Failed to fetch"), Object.assign(new Error("Ce montant dépasse celui de la fiche"), { code: "22023" })]) {
    const g = suite(err, 1);
    await assert.rejects(avecReprise(g), { message: err.message });
    assert.equal(g.n, 1);
  }
});
