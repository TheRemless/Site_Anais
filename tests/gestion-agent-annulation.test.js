// La carte « Annulation » de l'Assistant (refonte du 06.12.2026) : ce qu'elle calcule (agent-annulation-calc.mjs) et la copie « démonstration » de
// agent_annulation (agent-annulation-local.mjs). La base la prouve sur Postgres (docs/gestion/verif-annulation-groupee.mjs) et le navigateur sur la démo.
// Données inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planAnnulation, messageAnnulation, DELAI_DEFAIRE_MIN } from "../src/gestion/js/agent-annulation-calc.mjs";
import { agentAnnulationLocal, agentAnnulationMessageLocal } from "../src/gestion/js/agent-annulation-local.mjs";
import { totaux } from "../src/gestion/js/calc.mjs";

const D = { id: "d1", entite_id: "e1", ref: "EX-1", client_id: "c1", annule: false, date_depart: "2026-12-10", date_retour: "2026-12-12" };
const ligne = (id, libelle, prix) => ({ id, kind: "ligne", libelle, unite: prix, qte: 1 });
const res = (id, libelle, date, ligneId, plus = {}) => ({ id, dossier_id: "d1", entite_id: "e1", libelle, date_service: date, statut: "confirme", ligne_id: ligneId, updated_at: `2026-12-01T10:00:0${id.slice(1)}.000+00:00`, details: {}, ...plus });
const RES = [res("r1", "Koh Rok", "2026-12-10", "l1"), res("r2", "Transfer", "2026-12-11", "l2"), res("r3", "Sunset", "2026-12-12", "l3")];
const doc = (plus = {}) => ({ id: "f1", dossier_id: "d1", entite_id: "e1", type: "facture", envoye_le: null, updated_at: "2026-12-01T10:00:00.000+00:00", contenu: { devise: "THB", lignes: [ligne("l1", "Koh Rok", 2500), ligne("l2", "Transfer", 800), ligne("l3", "Sunset", 1200)] }, ...plus });
const lu = (plus = {}) => ({ dossier: D, reservations: RES, documents: [doc()], recu: 1000, modeTaxi: false, modeExcursions: true, peutDocuments: true, nomPartenaire: () => "", devise: "THB", ...plus });

test("annulation : un service sur trois, facture allégée, dossier ouvert, reste recalculé", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu());
  assert.equal(p.erreur, undefined);
  assert.deepEqual(p.geste.reservations, [{ id: "r1", vu: { updated_at: RES[0].updated_at } }]);
  assert.equal(p.geste.documents.length, 1);
  assert.deepEqual(p.geste.documents[0].contenu.lignes.map((l) => l.id), ["l2", "l3"]);
  assert.equal(p.geste.dossier, undefined, "il reste deux services : le dossier reste ouvert");
  assert.equal(p.facture.avant, 4500);
  assert.equal(p.facture.apres, 2000);
  assert.equal(p.reste, 1000);
  assert.equal(p.aRembourser, 0);
  assert.equal(p.lignes, 1);
  assert.equal(p.restants, 2);
  // Les dates du dossier suivent les services restants (mode excursions).
  assert.deepEqual(p.geste.dates, { vu: { date_depart: "2026-12-10", date_retour: "2026-12-12" }, date_depart: "2026-12-11", date_retour: "2026-12-12" });
});

test("annulation : les trois services, le dossier est annulé aussi, le trop-perçu est à rembourser", () => {
  const p = planAnnulation({ ids: ["r1", "r2", "r3"], retirer: true }, lu({ recu: 2000 }));
  assert.deepEqual(p.geste.dossier, { annuler: true, vu: { annule: false } });
  assert.equal(p.facture.apres, 0);
  assert.equal(p.reste, 0);
  assert.equal(p.aRembourser, 2000);
  assert.equal(p.finDossier, true);
  assert.equal(totaux(p.geste.documents[0].contenu).net, 0);
});

test("annulation : facture gardée telle quelle, le client reste redevable", () => {
  const p = planAnnulation({ ids: ["r1", "r2"], retirer: false }, lu({ recu: 0 }));
  assert.equal(p.geste.documents, undefined);
  assert.equal(p.gardee, true);
  assert.equal(p.facture.apres, 4500);
  assert.equal(p.reste, 4500);
});

test("annulation : montants partiels, plusieurs versements, reçu supérieur au total restant", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ recu: 2300 }));
  assert.equal(p.reste, 0);
  assert.equal(p.aRembourser, 300);
  const q = planAnnulation({ ids: ["r1"], retirer: true }, lu({ recu: 0.5 }));
  assert.equal(q.reste, 1999.5);
});

test("annulation : sans le droit de modifier les documents, la facture reste et rien n'est retiré", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ peutDocuments: false }));
  assert.equal(p.geste.documents, undefined);
  assert.equal(p.peutRetirer, false);
  assert.equal(p.gardee, true);
});

test("annulation : service déjà annulé, dossier annulé, service d'un autre dossier : la carte n'est plus d'actualité", () => {
  const annule = RES.map((r) => (r.id === "r2" ? { ...r, statut: "annule" } : r));
  assert.equal(planAnnulation({ ids: ["r1", "r2"], retirer: true }, lu({ reservations: annule })).erreur, "plus_concerne");
  assert.equal(planAnnulation({ ids: ["r1"], retirer: true }, lu({ dossier: { ...D, annule: true } })).erreur, "plus_concerne");
  assert.equal(planAnnulation({ ids: ["r9"], retirer: true }, lu()).erreur, "plus_concerne");
  assert.equal(planAnnulation({ ids: [], retirer: true }, lu()).erreur, "plus_concerne");
});

test("annulation : deux services sur le dernier restant, un service déjà annulé laisse le dossier se fermer", () => {
  const annule = RES.map((r) => (r.id === "r3" ? { ...r, statut: "annule" } : r));
  const p = planAnnulation({ ids: ["r1", "r2"], retirer: true }, lu({ reservations: annule }));
  assert.equal(p.finDossier, true);
  assert.equal(p.geste.dates && p.geste.dates.date_depart, null, "plus aucun service actif : plus de dates");
});

test("annulation : facture déjà envoyée, la carte le dit", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [doc({ envoye_le: "2026-12-02" })] }));
  assert.deepEqual(p.factureEnvoyee, [{ id: "f1", type: "facture", envoye_le: "2026-12-02" }]);
});

test("annulation : Taxi, la course sort du prix interne sans question ; sans facture, rien à retirer", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ modeTaxi: true, modeExcursions: false }));
  assert.equal(p.geste.documents.length, 1);
  assert.equal(p.geste.dates, undefined, "Taxi : pas de dates de dossier à suivre");
  const sans = planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations: RES.map((r) => ({ ...r, ligne_id: "" })), documents: [] }));
  assert.equal(sans.geste.documents, undefined);
  assert.equal(sans.facture, null);
  assert.equal(sans.peutRetirer, false);
});

test("annulation : un devis seul n'est jamais touché, la facture locale part avec la facture (hors Taxi)", () => {
  const devis = doc({ id: "q1", type: "devis" });
  const locale = doc({ id: "fl1", type: "facture_locale" });
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [devis, doc(), locale] }));
  assert.deepEqual(p.geste.documents.map((x) => x.id).sort(), ["f1", "fl1"]);
  const t = planAnnulation({ ids: ["r1"], retirer: true }, lu({ modeTaxi: true, documents: [devis, doc(), locale] }));
  assert.deepEqual(t.geste.documents.map((x) => x.id), ["f1"]);
});

test("message au client : anglais sans signature chez Secret et Taxi, français signé à l'agence, aucun montant", () => {
  const services = [{ libelle: "Koh Rok", date_service: "2026-12-10" }, { libelle: "Sunset", date_service: "2026-12-12" }];
  const client = { prenom: "Zoé", nom: "Exemple" };
  const en = messageAnnulation({ services, client, dossier: D, entreprise: { nom: "Secret Essai" }, langue: "en", signer: false });
  assert.match(en, /^Hello Zoé,/);
  assert.doesNotMatch(en, /Secret Essai/);
  assert.doesNotMatch(en, /Bonjour/);
  assert.doesNotMatch(en, /\d\s?(THB|CHF|€)/);
  const fr = messageAnnulation({ services, client, dossier: D, entreprise: { nom: "Agence Essai" }, langue: "fr", signer: true });
  assert.match(fr, /^Bonjour Zoé,/);
  assert.match(fr, /Agence Essai$/);
  assert.match(fr, /les services suivants/);
  const un = messageAnnulation({ services: [services[0]], client, dossier: D, entreprise: {}, langue: "fr" });
  assert.match(un, /le service suivant/);
  const sansNom = messageAnnulation({ services, client: {}, dossier: D, entreprise: {}, langue: "en" });
  assert.match(sansNom, /^Hello,/);
});

// ---- La copie « démonstration » de la base ---------------------------------------------------------------------------------------------
function monde() {
  const data = { agent_cartes: [], reservations: RES.map((r) => ({ ...r })), documents: [doc()], dossiers: [{ ...D, updated_at: "2026-12-01T09:00:00.000+00:00" }] };
  const c = { id: "k1", genre: "annulation", statut: "proposee", prise_le: "x", prise_par: "u1", donnees: { dossier_id: "d1", reservation_ids: ["r1", "r2", "r3"] }, conversation_id: "v" };
  data.agent_cartes.push(c);
  const options = { carte: c, utilisateur: { user_id: "u1" }, droit: () => true, sauve: () => {} };
  return { data, c, options };
}
const geste = (plus = {}) => planAnnulation({ ids: ["r1", "r2", "r3"], retirer: true }, lu({ recu: 0, ...plus })).geste;

test("démonstration : tout s'écrit d'un coup, rejouée elle n'écrit rien, défaite elle remet comme avant", async () => {
  const { data, c, options } = monde();
  const avant = structuredClone(data);
  const r = await agentAnnulationLocal(data, options, geste());
  assert.equal(r.ok, true);
  assert.equal(c.statut, "validee");
  assert.ok(data.reservations.every((x) => x.statut === "annule"));
  assert.equal(data.dossiers[0].annule, true);
  assert.equal(data.documents[0].contenu.lignes.length, 0);
  assert.equal((await agentAnnulationLocal(data, options, geste())).deja, true);
  const x = await agentAnnulationLocal(data, options, null);
  assert.equal(x.ok, true);
  assert.equal(x.defait, true);
  assert.ok(data.reservations.every((y) => y.statut === "confirme"));
  assert.equal(data.dossiers[0].annule, false);
  assert.deepEqual(data.documents[0].contenu, avant.documents[0].contenu);
  assert.equal(String(data.dossiers[0].date_depart), String(avant.dossiers[0].date_depart));
  assert.equal((await agentAnnulationLocal(data, options, null)).deja, true);
});

test("démonstration : un service a bougé depuis l'affichage, rien n'est écrit, pas même les autres", async () => {
  const { data, c, options } = monde();
  const g = geste();
  data.reservations[2].updated_at = "2026-12-02T08:00:00.000+00:00";
  await assert.rejects(agentAnnulationLocal(data, options, g), /annulation_change/);
  assert.ok(data.reservations.every((x) => x.statut === "confirme"));
  assert.equal(data.documents[0].contenu.lignes.length, 3);
  assert.equal(c.statut, "proposee");
});

test("démonstration : défaire refuse si la facture a bougé, si le message est ouvert ou après une heure", async () => {
  let m = monde();
  await agentAnnulationLocal(m.data, m.options, geste());
  m.data.documents[0].updated_at = "2026-12-05T10:00:00.000+00:00";
  await assert.rejects(agentAnnulationLocal(m.data, m.options, null), /annulation_change/);
  assert.ok(m.data.reservations.every((x) => x.statut === "annule"), "rien n'est touché par le refus");
  m = monde();
  await agentAnnulationLocal(m.data, m.options, geste());
  assert.equal((await agentAnnulationMessageLocal(m.data, m.options)).ok, true);
  assert.equal((await agentAnnulationLocal(m.data, m.options, null)).raison, "message");
  m = monde();
  await agentAnnulationLocal(m.data, m.options, geste());
  m.c.resultat.fait_le = new Date(Date.now() - (DELAI_DEFAIRE_MIN + 1) * 60000).toISOString();
  assert.equal((await agentAnnulationLocal(m.data, m.options, null)).raison, "delai");
});

test("démonstration : carte non prise ou prise par une autre, geste hors carte, droits manquants", async () => {
  let m = monde();
  m.c.prise_le = null;
  assert.equal((await agentAnnulationLocal(m.data, m.options, geste())).raison, "libre");
  m = monde();
  m.c.prise_par = "u2";
  assert.equal((await agentAnnulationLocal(m.data, m.options, geste())).raison, "reprise");
  m = monde();
  m.c.donnees.reservation_ids = ["r1"];
  await assert.rejects(agentAnnulationLocal(m.data, m.options, geste()), /Réponse invalide/);
  m = monde();
  await assert.rejects(agentAnnulationLocal(m.data, { ...m.options, droit: (e, k) => k !== "dossiers.ecrire" }, geste()), /dossiers\.ecrire/);
  m = monde();
  await assert.rejects(agentAnnulationLocal(m.data, { ...m.options, droit: (e, k) => k !== "documents.ecrire" }, geste()), /documents\.ecrire/);
  assert.ok(m.data.reservations.every((x) => x.statut === "confirme"));
});
