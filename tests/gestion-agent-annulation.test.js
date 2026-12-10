// La carte « Annulation » de l'Assistant (refonte du 06.12.2026) : ce qu'elle calcule (agent-annulation-calc.mjs) et la copie « démonstration » de
// agent_annulation (agent-annulation-local.mjs), qui appelle les gestes de la fiche (services_annuler, annulation_defaire, annulation_prevenue : store-local-fiche.mjs). La base la prouve sur Postgres (docs/gestion/verif-annulation-groupee.mjs) et le navigateur sur la démo.
// Données inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planAnnulation, messageAnnulation, DELAI_DEFAIRE_MIN } from "../src/gestion/js/agent-annulation-calc.mjs";
import { agentAnnulationLocal, agentAnnulationMessageLocal } from "../src/gestion/js/agent-annulation-local.mjs";
import { totaux } from "../src/gestion/js/calc.mjs";
import { methodesFiche } from "../src/gestion/js/store-local-fiche.mjs";

const D = { id: "d1", entite_id: "e1", ref: "EX-1", client_id: "c1", annule: false, date_depart: "2026-12-10", date_retour: "2026-12-12" };
const ligne = (id, libelle, prix) => ({ id, kind: "ligne", libelle, unite: prix, qte: 1 });
const res = (id, libelle, date, ligneId, plus = {}) => ({ id, dossier_id: "d1", entite_id: "e1", libelle, date_service: date, statut: "confirme", ligne_id: ligneId, updated_at: `2026-12-01T10:00:0${id.slice(1)}.000+00:00`, details: {}, ...plus });
const RES = [res("r1", "Koh Rok", "2026-12-10", "l1"), res("r2", "Transfer", "2026-12-11", "l2"), res("r3", "Sunset", "2026-12-12", "l3")];
const doc = (plus = {}) => ({ id: "f1", dossier_id: "d1", entite_id: "e1", type: "facture", envoye_le: null, updated_at: "2026-12-01T10:00:00.000+00:00", contenu: { devise: "THB", lignes: [ligne("l1", "Koh Rok", 2500), ligne("l2", "Transfer", 800), ligne("l3", "Sunset", 1200)] }, ...plus });
const lu = (plus = {}) => ({ dossier: D, reservations: RES, documents: [doc()], recu: 1000, modeTaxi: false, modeExcursions: true, peutDocuments: true, nomPartenaire: () => "", devise: "THB", ...plus });

test("annulation : un service sur trois, facture allégée, dossier ouvert, reste recalculé", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu());
  assert.equal(p.erreur, undefined);
  // Le geste de services_annuler (267) : le service avec sa version et la ligne qu'il laisse (place comprise, pour « Rétablir »), le document réécrit.
  assert.equal(p.geste.services.length, 1);
  assert.deepEqual([p.geste.services[0].id, p.geste.services[0].vu], ["r1", RES[0].updated_at]);
  assert.deepEqual(Object.keys(p.geste.services[0].lignes), ["f1"]);
  assert.deepEqual(p.geste.services[0].lignes.f1.map((l) => [l.id, l._rang]), [["l1", 0]]);
  assert.equal(p.geste.documents.length, 1);
  assert.deepEqual(p.geste.documents[0].contenu.lignes.map((l) => l.id), ["l2", "l3"]);
  assert.equal(p.finDossier, false, "il reste deux services : le dossier reste ouvert");
  assert.ok(!("dossier" in p.geste) && !("dates" in p.geste) && !("reservations" in p.geste), "le dossier et ses dates ne sont pas dans le geste : la fiche décide, l'écran suit les dates après");
  assert.equal(p.facture.avant, 4500);
  assert.equal(p.facture.apres, 2000);
  assert.equal(p.reste, 1000);
  assert.equal(p.aRembourser, 0);
  assert.equal(p.lignes, 1);
  assert.equal(p.restants, 2);
});

test("annulation : les trois services, le dossier est annulé aussi, le trop-perçu est à rembourser", () => {
  const p = planAnnulation({ ids: ["r1", "r2", "r3"], retirer: true }, lu({ recu: 2000 }));
  assert.equal(p.facture.apres, 0);
  assert.equal(p.reste, 0);
  assert.equal(p.aRembourser, 2000);
  assert.equal(p.finDossier, true);
  assert.equal(totaux(p.geste.documents[0].contenu).net, 0);
});

test("annulation : facture gardée telle quelle, le client reste redevable", () => {
  const p = planAnnulation({ ids: ["r1", "r2"], retirer: false }, lu({ recu: 0 }));
  assert.deepEqual(p.geste.documents, []);
  assert.ok(p.geste.services.every((x) => Object.keys(x.lignes).length === 0), "facture gardée : aucune ligne à rétablir");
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
  assert.deepEqual(p.geste.documents, []);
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
});

test("annulation : facture déjà envoyée, la carte le dit", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [doc({ envoye_le: "2026-12-02" })] }));
  assert.deepEqual(p.factureEnvoyee, [{ id: "f1", type: "facture", envoye_le: "2026-12-02" }]);
});

test("annulation : Taxi, la course sort du prix interne sans question ; sans facture, rien à retirer", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ modeTaxi: true, modeExcursions: false }));
  assert.equal(p.geste.documents.length, 1);
  const sans = planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations: RES.map((r) => ({ ...r, ligne_id: "" })), documents: [] }));
  assert.deepEqual(sans.geste.documents, []);
  assert.equal(sans.facture, null);
  assert.equal(sans.peutRetirer, false);
});

test("annulation : un devis seul n'est jamais touché, la facture locale part avec la facture", () => {
  const devis = doc({ id: "q1", type: "devis" });
  const locale = doc({ id: "fl1", type: "facture_locale" });
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [devis, doc(), locale] }));
  assert.deepEqual(p.geste.documents.map((x) => x.id).sort(), ["f1", "fl1"]);
  const t = planAnnulation({ ids: ["r1"], retirer: true }, lu({ modeTaxi: true, documents: [devis, doc(), locale] }));
  assert.deepEqual(t.geste.documents.map((x) => x.id).sort(), ["f1", "fl1"], "comme l'annulation de la fiche : la facture et sa copie locale, jamais le devis");
});

test("annulation : les nets ne sont jamais écrits dans le contenu d'un document (ils vivent dans documents_nets)", () => {
  const avecNets = doc({ contenu: { devise: "THB", lignes: [{ ...ligne("l1", "Koh Rok", 2500), net: 2000 }, { ...ligne("l2", "Transfer", 800), net: 600 }, { ...ligne("l3", "Sunset", 1200), net: 900 }] } });
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [avecNets] }));
  assert.deepEqual(p.geste.documents[0].contenu.lignes.map((l) => l.id), ["l2", "l3"]);
  // Les nets des lignes retirées ne sont pas gardés dans la réservation (ils restent dans documents_nets : ils reviennent avec la ligne) ; le contenu des documents est
  // débarrassé de ses nets par le magasin avant l'envoi (store-supabase : agentAnnulation).
  assert.ok(Object.values(p.geste.services[0].lignes).flat().every((l) => !("net" in l)), "aucun net gardé dans la réservation");
  const demo = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [avecNets], enDemo: true }));
  assert.ok(Object.values(demo.geste.services[0].lignes).flat().every((l) => l.net === 2000), "la démonstration garde le net avec la ligne (rien n'y est confidentiel)");
  assert.equal(p.facture.apres, 2000);
});

test("annulation : le remboursement suit dossiers_resume : le reçu passe d'abord aux services sur place encore actifs", () => {
  const reservations = [res("r1", "Service 1", "2026-12-10", "l1", { montant_vente: 1000 }), res("r2", "Service 2", "2026-12-11", "l2", { montant_vente: 1500, paye_sur_place: true }), res("r3", "Service 3", "2026-12-12", "l3", { montant_vente: 1200 })];
  const d = doc({ contenu: { devise: "THB", lignes: [ligne("l1", "Service 1", 1000), ligne("l3", "Service 3", 1200)] } });
  // Reçu 1 800 ; on annule le service 1 : le total tombe à 1 200 ; 600 de trop, dont 1 500 de « sur place » restent à imputer au service 2 : tout y passe.
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations, documents: [d], recu: 1800 }));
  assert.equal(p.facture.apres, 1200);
  assert.equal(p.aRembourser, 0, "les 600 de trop vont au service sur place encore actif");
  // Reçu 3 000 : 1 800 de trop, 1 500 imputés au service sur place, 300 à rendre.
  assert.equal(planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations, documents: [d], recu: 3000 })).aRembourser, 300);
  // Le dossier se ferme (tous les services visés) : plus rien n'est imputé, tout le trop-perçu est à rendre.
  const tout = planAnnulation({ ids: ["r1", "r2", "r3"], retirer: true }, lu({ reservations, documents: [d], recu: 3000 }));
  assert.equal(tout.finDossier, true);
  assert.equal(tout.aRembourser, 3000 - tout.facture.apres);
});

test("annulation : le montant gardé (« Garder le reste », 266) sort de ce qui est à rendre, comme la fiche", () => {
  const reservations = [res("r1", "Service 1", "2026-12-10", "l1", { montant_vente: 1000 }), res("r2", "Service 2", "2026-12-11", "l2"), res("r3", "Service 3", "2026-12-12", "l3")];
  const d = doc({ contenu: { devise: "THB", lignes: [ligne("l1", "Service 1", 1000), ligne("l2", "Transfer", 800), ligne("l3", "Sunset", 1200)] } });
  // Facture 3 000, reçu 3 500 ; on annule le service 1 (1 000) : total 2 000, trop-perçu 1 500, dont 500 gardés : 1 000 à rendre.
  const sans = planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations, documents: [d], recu: 3500 }));
  assert.equal(sans.aRembourser, 1500);
  const avec = planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations, documents: [d], recu: 3500, dossier: { ...D, garde: 500 } }));
  assert.equal(avec.aRembourser, 1000);
  assert.equal(planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations, documents: [d], recu: 3500, dossier: { ...D, garde: 5000 } })).aRembourser, 0, "jamais négatif");
});

test("annulation : sans le droit des documents, même en Taxi, la facture reste (la fiche l'exige aussi) et la carte le dit", () => {
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ modeTaxi: true, peutDocuments: false }));
  assert.equal(p.peutRetirer, false);
  assert.deepEqual(p.geste.documents, []);
  assert.equal(p.sansDroitFacture, true);
  assert.equal(planAnnulation({ ids: ["r1"], retirer: true }, lu({ modeTaxi: true })).sansDroitFacture, false);
});

test("annulation : le total suivi est celui de la dernière facture, sinon du dernier devis (la facture locale n'y compte pas)", () => {
  const ancienne = doc({ id: "f0", date_emission: "2026-11-01", created_at: "2026-11-01T10:00:00Z", contenu: { devise: "THB", lignes: [ligne("l1", "Koh Rok", 100)] } });
  const recente = doc({ id: "f2", date_emission: "2026-12-01", created_at: "2026-12-01T10:00:00Z" });
  const locale = doc({ id: "fl", type: "facture_locale", date_emission: "2026-12-05", created_at: "2026-12-05T10:00:00Z", contenu: { devise: "THB", lignes: [ligne("l1", "Koh Rok", 999)] } });
  const p = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [ancienne, recente, locale] }));
  assert.equal(p.facture.avant, 4500);
  assert.equal(p.facture.type, "facture");
  const devis = planAnnulation({ ids: ["r1"], retirer: false }, lu({ documents: [doc({ id: "q", type: "devis" }), locale] }));
  assert.equal(devis.facture.type, "devis");
});

test("annulation : une ligne que garde un autre service actif est signalée", () => {
  const partagee = RES.map((r) => (r.id === "r2" ? { ...r, ligne_id: "l1" } : r));
  const q = planAnnulation({ ids: ["r1"], retirer: true }, lu({ reservations: partagee }));
  assert.equal(q.partagees, 1);
  assert.equal(planAnnulation({ ids: ["r1"], retirer: true }, lu()).partagees, 0);
  // Les lignes comptées une seule fois, même retirées de la facture et de la facture locale.
  const deux = planAnnulation({ ids: ["r1"], retirer: true }, lu({ documents: [doc(), doc({ id: "fl", type: "facture_locale" })] }));
  assert.equal(deux.lignes, 1);
  assert.equal(deux.geste.documents.length, 2);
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
  const desordre = messageAnnulation({ services: [services[1], services[0]], client, dossier: D, entreprise: {}, langue: "en" });
  assert.ok(desordre.indexOf("Koh Rok") < desordre.indexOf("Sunset"), "les services dans l'ordre de leurs dates");
  const un = messageAnnulation({ services: [services[0]], client, dossier: D, entreprise: {}, langue: "fr" });
  assert.match(un, /le service suivant/);
  const sansNom = messageAnnulation({ services, client: {}, dossier: D, entreprise: {}, langue: "en" });
  assert.match(sansNom, /^Hello,/);
});

// ---- La copie « démonstration » de la base ---------------------------------------------------------------------------------------------
// Les gestes de la fiche (store-local-fiche.mjs) sur des données en mémoire, avec un `modifier` minimal : une version qui avance à chaque écriture.
function monde({ droit = () => true } = {}) {
  const data = { agent_cartes: [], reservations: RES.map((r) => ({ ...r })), documents: [doc()], dossiers: [{ ...D, updated_at: "2026-12-01T09:00:00.000+00:00" }], paiements: [], dossier_annulations: [], dossier_annulations_documents: [], paiements_retires: [], dossiers_gardes: [] };
  const c = { id: "k1", genre: "annulation", statut: "proposee", prise_le: "x", prise_par: "u1", donnees: { dossier_id: "d1", reservation_ids: ["r1", "r2", "r3"] }, conversation_id: "v" };
  data.agent_cartes.push(c);
  let n = 0;
  const store = {
    ...methodesFiche({ data: () => data, sauve: () => {}, droit, journaliser: () => {}, uid: () => `a${++n}`, utilisateur: () => ({ user_id: "u1" }) }),
    async modifier(table, id, patch) {
      Object.assign(data[table].find((x) => x.id === id), patch, { updated_at: new Date(Date.parse("2026-12-03T10:00:00Z") + ++n * 1000).toISOString() });
    },
    async rafraichirGarde() {},
  };
  const options = { carte: c, utilisateur: { user_id: "u1" }, sauve: () => {}, store };
  return { data, c, options, store };
}
const geste = (plus = {}) => planAnnulation({ ids: ["r1", "r2", "r3"], retirer: true }, lu({ recu: 0, enDemo: true, motif: "Essai", ...plus })).geste;

test("démonstration : tout s'écrit d'un coup, rejouée elle n'écrit rien, défaite elle remet comme avant", async () => {
  const { data, c, options } = monde();
  const avant = structuredClone(data);
  const r = await agentAnnulationLocal(data, options, geste());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(c.statut, "validee");
  assert.ok(data.reservations.every((x) => x.statut === "annule"));
  assert.equal(data.dossiers[0].annule, true);
  assert.equal(data.documents[0].contenu.lignes.length, 0);
  assert.equal(c.resultat.defaire.annulation_id, data.dossier_annulations[0].id, "la carte retient l'annulation de la fiche");
  assert.ok(!/lignes|contenu/.test(JSON.stringify(c.resultat)), "la carte ne garde aucun contenu de facture");
  assert.equal((await agentAnnulationLocal(data, options, geste())).deja, true);
  assert.equal(data.dossier_annulations.length, 1, "rejouée : une seule trace");
  const x = await agentAnnulationLocal(data, options, null);
  assert.equal(x.ok, true, JSON.stringify(x));
  assert.equal(x.defait, true);
  assert.ok(data.reservations.every((y) => y.statut === "confirme"));
  assert.equal(data.dossiers[0].annule, false);
  assert.deepEqual(data.documents[0].contenu, avant.documents[0].contenu);
  assert.equal((await agentAnnulationLocal(data, options, null)).deja, true);
});

test("démonstration : un service a bougé depuis l'affichage, rien n'est écrit, pas même les autres", async () => {
  const { data, c, options } = monde();
  const g = geste();
  data.reservations[2].updated_at = "2026-12-02T08:00:00.000+00:00";
  const r = await agentAnnulationLocal(data, options, g);
  assert.deepEqual([r.ok, r.raison], [false, "change"]);
  assert.ok(data.reservations.every((x) => x.statut === "confirme"));
  assert.equal(data.documents[0].contenu.lignes.length, 3);
  assert.equal(c.statut, "proposee");
});

test("démonstration : défaire refuse si la facture a bougé, si le message est préparé ou après une heure", async () => {
  let m = monde();
  await agentAnnulationLocal(m.data, m.options, geste());
  m.data.documents[0].updated_at = "2026-12-05T10:00:00.000+00:00";
  const x = await agentAnnulationLocal(m.data, m.options, null);
  assert.deepEqual([x.ok, x.raison], [false, "change"]);
  assert.ok(m.data.reservations.every((y) => y.statut === "annule"), "rien n'est touché par le refus");
  m = monde();
  await agentAnnulationLocal(m.data, m.options, geste());
  assert.equal((await agentAnnulationMessageLocal(m.data, m.options)).ok, true);
  assert.equal((await agentAnnulationLocal(m.data, m.options, null)).raison, "message");
  assert.ok(m.data.dossier_annulations[0].prevenu_le, "préparer le message note « client prévenu » sur la trace de la fiche : elle non plus ne se défait plus");
  m = monde();
  await agentAnnulationLocal(m.data, m.options, geste());
  m.c.resultat.fait_le = new Date(Date.now() - (DELAI_DEFAIRE_MIN + 1) * 60000).toISOString();
  assert.equal((await agentAnnulationLocal(m.data, m.options, null)).raison, "delai");
  m = monde();
  await agentAnnulationLocal(m.data, m.options, geste());
  m.data.paiements.push({ id: "p1", dossier_id: "d1", created_at: new Date(Date.now() + 5000).toISOString(), montant: -500 });
  const y = await agentAnnulationLocal(m.data, m.options, null);
  assert.deepEqual([y.ok, y.raison], [false, "paiement"], "un remboursement noté depuis");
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
  m = monde({ droit: (e, k) => k !== "dossiers.ecrire" });
  assert.equal((await agentAnnulationLocal(m.data, m.options, geste())).raison, "droit");
  m = monde({ droit: (e, k) => k !== "documents.ecrire" });
  assert.equal((await agentAnnulationLocal(m.data, m.options, geste())).raison, "droit");
  assert.ok(m.data.reservations.every((x) => x.statut === "confirme"));
});
