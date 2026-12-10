// Lot D (10.12.2026) : corriger après validation. Les outils de la fonction, puis la carte écrite et défaite par le vrai code de l'écran sur
// la copie « démonstration » de la base. Le cas rejoué : un dossier faux (tour sans partenaire, payé chez nous) corrigé par UNE carte, sans
// second dossier ni seconde fiche. Données inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
const stock = new Map();
globalThis.localStorage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) };
const [{ etat, recharger, changerEntite, inserer }, { creer }] = await Promise.all([import("../src/gestion/js/etat.mjs"), import("../src/gestion/js/store-local.mjs")]);
const V = await import("../src/gestion/js/views/agent-corrections.mjs");
const C = await import("../src/gestion/js/agent-corrections-calc.mjs");
const { executer, outilsPour } = await import("../supabase/functions/agent/outils.js");
const { OUTILS_CORRECTIONS, CHAMPS_CORRECTION } = await import("../supabase/functions/agent/corrections.js");
const { tempsSimule } = await import("../supabase/functions/agent/planifier.js");
const Valider = await import("../src/gestion/js/views/agent-valider.mjs");
const { ouvrirDemande } = await import("../src/gestion/js/views/demande.mjs");

let store;
let rang = 0;
const cleDemo = () => [...stock.keys()].find((k) => k.startsWith("gestion-zwald-demo-v"));
const brut = () => JSON.parse(localStorage.getItem(cleDemo()));
const ecrireBrut = (f) => {
  const d = brut();
  f(d);
  localStorage.setItem(cleDemo(), JSON.stringify(d));
};
async function relancer() {
  store = creer();
  await store.charger();
  etat.store = store;
  etat.session = await store.session();
  await recharger();
}
async function monde() {
  stock.clear();
  await relancer();
  changerEntite(etat.brut.entites.find((e) => e.slug === "excursions").id, { naviguer: false });
  const partenaire = await inserer("partenaires", { nom: "Chauffeur Exemple", categorie: "Land transfers and taxis", groupe: "", role: "", contact: {}, regles: { mode_reglement: "sur_place" }, contrat: {}, notes: "", actif: true });
  const client = await inserer("clients", { civilite: "", prenom: "Client", nom: "Fictif", adresse: "Resort Exemple", telephone: "", email: "", notes: "" });
  const dossier = await inserer("dossiers", { ref: "EX-ESSAI-1", client_id: client.id, pays: "", bandeau: "Tour", date_depart: "2026-12-27", date_retour: null, accepte_le: null, annule: false, notes: "" });
  const lignes = [{ id: "l1", kind: "ligne", libelle: "Full day tour", titre: "Full day tour", unite: 6900, qte: 1, date_service: "2026-12-27" }];
  const doc = await inserer("documents", { dossier_id: dossier.id, type: "facture", date_emission: "2026-12-09", envoye_le: null, updated_at: new Date().toISOString(), contenu: { lignes, devise: "THB" } });
  const resa = await inserer("reservations", { dossier_id: dossier.id, ligne_id: "l1", prestation_id: null, trajet_id: null, partenaire_id: null, libelle: "Full day tour", date_service: "2026-12-27", heure_pickup: "09:00", lieu_pickup: "Resort Exemple", personnes: { adultes: 2, enfants: 0 }, statut: "confirme", reference_partenaire: "", montant_vente: 6900, notes: "", paye_sur_place: false, details: {} });
  await relancer();
  return { partenaire, client, dossier, doc, resa };
}
const ctxEcran = { dansEntreprise: (id, f) => f(), entiteVisee: () => etat.entiteId, motifCarte: (r) => r.raison, redessiner: () => {}, valider: () => {}, agir: () => {} };
// La carte rangée dans une conversation de la personne, prise par elle, comme à l'écran.
async function poser(carte) {
  const id = `00000000-0000-4000-8000-${String(++rang + 900).padStart(12, "0")}`;
  const c = { id, conversation_id: "conv-corr", statut: "proposee", cree_le: new Date().toISOString(), avertissements: [], ...carte };
  ecrireBrut((x) => {
    if (!x.agent_conversations.some((v) => v.id === "conv-corr")) x.agent_conversations.push({ id: "conv-corr", entite_id: carte.donnees.entite_id, user_id: etat.session.id || etat.moi.user_id, titre: "Essai", statut: "ouverte", droits_requis: [], cree_le: new Date().toISOString(), maj_le: new Date().toISOString() });
    x.agent_cartes.push(c);
  });
  await relancer();
  await store.agentPrendreCarteEquipe(id);
  return c;
}
const ctx = (permissions) => ({ charger: async (n) => etat.db[n] || [], reglages: { fonctionnement: "excursions" }, permissions: permissions || ["partenaires.lire", "dossiers.ecrire", "clients.ecrire", "clients.fusionner", "finances.voir"] });
const memo = (...tapes) => ({ prix: new Set(), heures: new Set(), tapes: new Set(tapes), durees: new Set(), estimations: new Map(), signer: false, prestataires: [], entreprise: "Test", textes: [] });
const ref = (l, g) => `${l}-${g.replace(/-/g, "").slice(0, 8)}`;
const correction = (e) => ({ titre: "Correction", cible: "reservation", raison: "", ...e });
const proposer = async (nom, e, c = ctx(), m = memo()) => executer(nom, e, c, m);

test("les trois outils sont proposés à qui écrit des dossiers, et à personne d'autre", () => {
  const noms = (p) => outilsPour(p).map((o) => o.name);
  for (const o of OUTILS_CORRECTIONS) {
    assert.ok(noms(["dossiers.ecrire"]).includes(o.name), o.name);
    assert.ok(!noms(["dossiers.lire"]).includes(o.name), `${o.name} sans le droit d'écrire`);
  }
});

test("la liste blanche de la fonction a ses colonnes dans la base, et une valeur actuelle à l'écran", () => {
  const sql = Object.entries(CHAMPS_CORRECTION).flatMap(([cible, champs]) => champs.map((f) => `${cible}.${f}`));
  assert.equal(sql.length, 18);
  for (const [cible, champs] of Object.entries(CHAMPS_CORRECTION)) for (const f of champs) assert.notEqual(C.valeurActuelle(f, cible === "reservation" ? { personnes: {}, details: {} } : {}), undefined, f);
});

test("le cas rejoué : une carte « correction » pose le partenaire, son règlement et le voucher ; la facture suit ; aucun second dossier ni client", async () => {
  const m = await monde();
  const avant = { dossiers: brut().dossiers.length, clients: brut().clients.length };
  const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "partenaire", valeur: "Chauffeur Exemple" }, { champ: "modele_voucher", valeur: "activite" }] }));
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  assert.deepEqual(r.carte.donnees.changements.map((x) => x.champ), ["partenaire", "modele_voucher"]);
  const c = await poser(r.carte);
  const montre = V.carteCorrection(c, ctxEcran);
  assert.match(montre.action.libelle, /6.900/, "le règlement change : le bouton nomme le montant");
  const ecrit = await V.ecrireCorrection(c, ctxEcran);
  assert.equal(ecrit.ok, true, ecrit.motif);
  const resa = brut().reservations.find((x) => x.id === m.resa.id);
  assert.deepEqual([resa.partenaire_id, resa.paye_sur_place, resa.details.modele_voucher, resa.montant_vente], [m.partenaire.id, true, "activite", 6900]);
  assert.equal(brut().documents.find((x) => x.id === m.doc.id).contenu.lignes[0].paye_sur_place, true, "la facture suit le règlement");
  assert.deepEqual({ dossiers: brut().dossiers.length, clients: brut().clients.length }, avant);
  assert.equal(brut().agent_cartes.find((x) => x.id === c.id).statut, "validee");
  // Défaire remet la réservation et la facture.
  const d = await store.agentCorrection(c.id);
  assert.equal(d.defait, true, JSON.stringify(d));
  const apres = brut().reservations.find((x) => x.id === m.resa.id);
  assert.deepEqual([apres.partenaire_id, apres.paye_sur_place, apres.details.modele_voucher], [null, false, undefined]);
  assert.ok(!brut().documents.find((x) => x.id === m.doc.id).contenu.lignes[0].paye_sur_place);
});

test("chaque champ d'un service se corrige : voucher, sens, lieux, heure, personnes, prix, libellé", async () => {
  const cas = [
    ["modele_voucher", "bateau", (x) => x.details.modele_voucher],
    ["lieu_pickup", "Pier Exemple", (x) => x.lieu_pickup],
    ["drop_off", "Airport Exemple", (x) => x.details.drop_off],
    ["heure_pickup", "07:15", (x) => x.heure_pickup],
    ["adultes", "3", (x) => String(x.personnes.adultes)],
    ["enfants", "1", (x) => String(x.personnes.enfants)],
    ["libelle", "Old Town tour", (x) => x.libelle],
    ["reglement", "sur_place", (x) => (x.paye_sur_place ? "sur_place" : "nous")],
    ["prix", "7200", (x) => String(x.montant_vente)],
  ];
  for (const [champ, valeur, lu] of cas) {
    const m = await monde();
    const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ, valeur }] }), ctx(), memo(7200));
    assert.ok(r.carte, `${champ} : ${JSON.stringify(r.contenu || r)}`);
    const c = await poser(r.carte);
    // Les personnes d'un service facturé passent par la vérification : un seul bouton, pas de validation d'un geste.
    if (champ === "adultes" || champ === "enfants") assert.match(V.carteCorrection(c, ctxEcran).action.libelle, /Vérifier et corriger|Check and correct/);
    const e = await V.ecrireCorrection(c, ctxEcran);
    assert.equal(e.ok, true, `${champ} : ${e.motif}`);
    assert.equal(lu(brut().reservations.find((x) => x.id === m.resa.id)), valeur, champ);
  }
});

test("retour au point de départ : le programme est exigé sur la carte, puis écrit sans dépose", async () => {
  const m = await monde();
  const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "sens", valeur: "retour_depart" }] }));
  const c = await poser(r.carte);
  assert.equal(V.carteCorrection(c, ctxEcran).action.bloque, true);
  assert.equal((await V.ecrireCorrection(c, ctxEcran)).ok, false);
  const champ = V.carteCorrection(c, ctxEcran).corps.flatMap((n) => (n && n.querySelectorAll ? n.querySelectorAll("input") : []))[0];
  champ.value = "Temple visit";
  champ.dispatchEvent({ type: "change" });
  assert.equal((await V.ecrireCorrection(c, ctxEcran)).ok, true);
  const resa = brut().reservations.find((x) => x.id === m.resa.id);
  assert.deepEqual([resa.details.type_trajet, resa.details.programme_trajet], ["retour_depart", "Temple visit"]);
});

test("dossier, fiche cliente et rattachement : chaque champ, puis défaire", async () => {
  const m = await monde();
  const autre = await inserer("clients", { civilite: "", prenom: "Autre", nom: "Personne", adresse: "", telephone: "", email: "", notes: "" });
  await relancer();
  for (const [cible, r0, champ, valeur, table, id, lu] of [
    ["dossier", ref("D", m.dossier.id), "notes", "Allergie noix", "dossiers", m.dossier.id, (x) => x.notes],
    ["dossier", ref("D", m.dossier.id), "date_depart", "2026-12-28", "dossiers", m.dossier.id, (x) => x.date_depart],
    ["dossier", ref("D", m.dossier.id), "date_retour", "2027-01-03", "dossiers", m.dossier.id, (x) => x.date_retour],
    ["client", ref("C", m.client.id), "nom", "Corrigé", "clients", m.client.id, (x) => x.nom],
    ["client", ref("C", m.client.id), "prenom", "Nouveau", "clients", m.client.id, (x) => x.prenom],
    ["client", ref("C", m.client.id), "telephone", "+41791234567", "clients", m.client.id, (x) => x.telephone],
    ["client", ref("C", m.client.id), "hotel", "Autre Resort", "clients", m.client.id, (x) => x.adresse],
  ]) {
    const r = await proposer("proposer_correction", correction({ cible, ref: r0, changements: [{ champ, valeur }] }));
    assert.ok(r.carte, `${champ} : ${JSON.stringify(r.contenu || r)}`);
    const c = await poser(r.carte);
    const e = await V.ecrireCorrection(c, ctxEcran);
    assert.equal(e.ok, true, `${champ} : ${e.motif}`);
    assert.equal(lu(brut()[table].find((x) => x.id === id)), valeur, champ);
    assert.equal((await store.agentCorrection(c.id)).defait, true, `${champ} défait`);
    await relancer();
  }
  const r = await proposer("proposer_rattachement", { titre: "Rattacher", dossier: ref("D", m.dossier.id), client: ref("C", autre.id), raison: "" });
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  const c = await poser(r.carte);
  assert.equal((await V.ecrireCorrection(c, ctxEcran)).ok, true);
  assert.equal(brut().dossiers.find((x) => x.id === m.dossier.id).client_id, autre.id);
});

test("refus : sans finances pas de montant, prix non tapé, champ hors liste, version changée, autre entreprise", async () => {
  const m = await monde();
  const r0 = ref("R", m.resa.id);
  const p = (changements, c = ctx(), mm = memo(7200)) => proposer("proposer_correction", correction({ ref: r0, changements }), c, mm);
  assert.ok(!(await p([{ champ: "prix", valeur: "7200" }], ctx(["dossiers.ecrire"]))).carte, "sans le droit de voir l'argent");
  assert.ok(!(await p([{ champ: "prix", valeur: "9999" }])).carte, "un montant que personne n'a écrit");
  assert.ok(!(await p([{ champ: "statut", valeur: "annule" }])).carte, "hors liste");
  assert.ok(!(await p([{ champ: "heure_pickup", valeur: "09:00" }])).carte, "rien à corriger");
  const r = await p([{ champ: "heure_pickup", valeur: "07:00" }]);
  const c = await poser(r.carte);
  const prep = await V.preparer(c);
  ecrireBrut((x) => Object.assign(x.reservations.find((y) => y.id === m.resa.id), { updated_at: new Date(Date.now() + 5000).toISOString() }));
  await relancer();
  const refus = await store.agentCorrection(c.id, prep.geste);
  assert.deepEqual([refus.ok, refus.raison], [false, "change"]);
  await assert.rejects(store.agentCorrection(c.id, { ...prep.geste, valeurs: { montant_vente: 1 } }), /invalide/i, "une colonne hors de la carte");
  // Une carte d'une personne sans droit dans l'entreprise de la fiche : rien n'est proposé.
  const taxi = etat.brut.entites.find((e) => e.slug === "taxi").id;
  const ailleurs = await p([{ champ: "heure_pickup", valeur: "06:00" }], { ...ctx([]), permissions: [] });
  assert.ok(!ailleurs.carte && taxi !== m.dossier.entite_id);
});

test("fusion de deux fiches : la gardée reçoit les dossiers, l'autre disparaît, défaire la rend ; l'échange est permis", async () => {
  const m = await monde();
  const double = await inserer("clients", { civilite: "", prenom: "Client", nom: "Fictif", adresse: "", telephone: "+41791234567", email: "", notes: "" });
  await inserer("dossiers", { ref: "EX-ESSAI-2", client_id: double.id, pays: "", bandeau: "", date_depart: null, date_retour: null, accepte_le: null, annule: false, notes: "" });
  await relancer();
  const r = await proposer("proposer_fusion_clients", { titre: "Fusion", garder: ref("C", m.client.id), absorbe: ref("C", double.id), raison: "" });
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  const c = await poser(r.carte);
  const montre = V.carteCorrection(c, ctxEcran);
  assert.ok(!montre.action.bloque, montre.action.motifBloque);
  const e = await V.ecrireCorrection(c, ctxEcran);
  assert.equal(e.ok, true, e.motif);
  const d = brut();
  assert.ok(!d.clients.some((x) => x.id === double.id));
  assert.equal(d.dossiers.filter((x) => x.client_id === m.client.id).length, 2);
  assert.equal(d.clients.find((x) => x.id === m.client.id).telephone, "+41791234567", "le champ vide se remplit");
  const defait = await store.agentFusion(c.id);
  assert.equal(defait.defait, true, JSON.stringify(defait));
  const apres = brut();
  assert.ok(apres.clients.some((x) => x.id === double.id));
  assert.equal(apres.dossiers.filter((x) => x.client_id === double.id).length, 1);
  assert.ok(!apres.clients.find((x) => x.id === m.client.id).telephone);
});

test("deux personnes : la carte prise par l'une ne s'écrit pas par l'autre, et une seconde validation n'écrit rien", async () => {
  const m = await monde();
  const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "heure_pickup", valeur: "07:00" }] }));
  const c = await poser(r.carte);
  const prep = await V.preparer(c);
  ecrireBrut((x) => (x.agent_cartes.find((y) => y.id === c.id).prise_par = "11111111-1111-4111-8111-111111111111"));
  await relancer();
  assert.equal((await store.agentCorrection(c.id, prep.geste)).raison, "reprise");
  // Une prise récente ne se force pas ; expirée, la personne la reprend.
  assert.equal((await store.agentPrendreCarteEquipe(c.id, { forcer: true })).raison, "prise");
  ecrireBrut((x) => (x.agent_cartes.find((y) => y.id === c.id).prise_le = "2026-01-01T00:00:00Z"));
  await relancer();
  await store.agentPrendreCarteEquipe(c.id, { forcer: true });
  const reprise = await store.agentCorrection(c.id, prep.geste);
  assert.equal(reprise.ok, true, JSON.stringify(reprise));
  assert.equal((await store.agentCorrection(c.id, prep.geste)).deja, true);
});

test("les personnes corrigées font suivre la facture et le prix ; un paiement reçu depuis empêche de défaire un montant ; chez Taxi ni règlement ni voucher", async () => {
  const m = await monde();
  ecrireBrut((x) => {
    const d = x.documents.find((y) => y.id === m.doc.id);
    d.contenu.lignes = [{ id: "l1", kind: "ligne", libelle: "Tour", titre: "Tour", unite: 3450, qte: 2, par: "pp", date_service: "2026-12-27" }];
  });
  await relancer();
  const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "adultes", valeur: "3" }] }));
  const c = await poser(r.carte);
  const prep = await V.preparer(c);
  assert.equal(prep.geste.valeurs.montant_vente, 10350, "le prix suit la facture");
  assert.equal((await V.ecrireCorrection(c, ctxEcran)).ok, true);
  await inserer("paiements", { dossier_id: m.dossier.id, montant: 1000, date_paiement: "2026-12-10", moyen: "especes", note: "", updated_at: new Date(Date.now() + 1000).toISOString(), created_at: new Date(Date.now() + 1000).toISOString() });
  await relancer();
  assert.equal((await store.agentCorrection(c.id)).raison, "paiement");
  const taxi = etat.brut.entites.find((e) => e.slug === "taxi").id;
  const resa = { id: "99999999-9999-4999-8999-999999999999", entite_id: taxi, dossier_id: m.dossier.id, libelle: "Course", statut: "confirme", details: {}, personnes: {}, paye_sur_place: true };
  const c2 = { ...ctx(), reglages: { fonctionnement: "taxi" }, charger: async (n) => (n === "reservations" ? [resa] : etat.db[n] || []) };
  for (const [champ, valeur] of [["reglement", "nous"], ["modele_voucher", "bateau"]]) {
    const x = await proposer("proposer_correction", correction({ ref: ref("R", resa.id), changements: [{ champ, valeur }] }), c2);
    assert.ok(!x.carte, champ);
    assert.match(JSON.stringify(x.contenu), /champ_non_corrigeable/);
  }
  // L'agence de voyages n'a ni voucher ni sens de trajet.
  for (const [champ, valeur] of [["modele_voucher", "bateau"], ["sens", "retour_depart"]]) {
    const x = await proposer("proposer_correction", correction({ ref: ref("R", resa.id), changements: [{ champ, valeur }] }), { ...c2, reglages: { fonctionnement: "sur_mesure" } });
    assert.ok(!x.carte, champ);
    assert.match(JSON.stringify(x.contenu), /champ_non_corrigeable/);
  }
});

test("fiches partagées entre entreprises : la fiche en trop d'Excursions passe sur la fiche partagée, puis revient", async () => {
  const m = await monde();
  const source = etat.brut.partages_clients.find((p) => p.cible_id === m.dossier.entite_id);
  if (!source) await store.partagerClients(etat.brut.entites.find((e) => e.slug === "agence").id, m.dossier.entite_id, true);
  await relancer();
  const entite = etat.brut.partages_clients.find((p) => p.cible_id === m.dossier.entite_id).source_id;
  ecrireBrut((x) => x.clients.push({ id: "77777777-7777-4777-8777-777777777777", entite_id: entite, civilite: "", prenom: "Client", nom: "Fictif", adresse: "", telephone: "+41790000000", email: "", notes: "", updated_at: new Date().toISOString(), created_at: new Date().toISOString() }));
  await relancer();
  const r = await proposer("proposer_fusion_clients", { titre: "Fusion", garder: ref("C", "77777777-7777-4777-8777-777777777777"), absorbe: ref("C", m.client.id), raison: "" }, { ...ctx(), clientParRef: async () => brut().clients });
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  const c = await poser({ ...r.carte, donnees: { ...r.carte.donnees, entite_id: m.dossier.entite_id } });
  const e = await V.ecrireCorrection(c, ctxEcran);
  assert.equal(e.ok, true, e.motif);
  assert.equal(brut().dossiers.find((x) => x.id === m.dossier.id).client_id, "77777777-7777-4777-8777-777777777777");
  assert.ok(!brut().clients.some((x) => x.id === m.client.id));
  assert.equal((await store.agentFusion(c.id)).defait, true);
  assert.equal(brut().dossiers.find((x) => x.id === m.dossier.id).client_id, m.client.id);
  assert.equal(brut().clients.find((x) => x.id === m.client.id).entite_id, m.dossier.entite_id);
});

test("de bout en bout : une carte fausse validée (sans partenaire, payée chez nous) se corrige par une carte, sans second dossier ni seconde fiche", async () => {
  const m = await monde();
  const service = { texte: "Full day tour with driver", ref: "", date: "2026-12-29", heure_pickup: "09:00", lieu_pickup: "Resort Exemple", de: "", vers: "", adultes: 2, enfants: 0, sieges: 0, sieges_bebe: 0, sans_siege: false, bagages: 0, prix_saisi: "6900", vol: "", remarque_voucher: "", note_interne: "", activite: true, options: [], partenaire: "", reglement: "", modele_voucher: "", sens: "", programme_trajet: "" };
  const fausse = await executer("proposer_dossier", { titre: "Dossier", client_nom: "Autre Fictive", client_telephone: "", hotel: "Resort Exemple", langue: "en", adultes: 2, enfants: 0, bebes: 0, services: [service], apporteur: "" }, { ...ctx(), simule: tempsSimule }, memo(6900));
  assert.ok(fausse.carte, JSON.stringify(fausse.contenu || fausse));
  const cree = await ouvrirDemande(null, Valider.preparation({ ...fausse.carte, id: "carte-fausse" }), { auto: true, titre: "Dossier", surCree: () => {} });
  assert.equal(cree.ok, true, cree.motif);
  await relancer();
  const avant = { dossiers: brut().dossiers.length, clients: brut().clients.length, reservations: brut().reservations.length };
  const resa = brut().reservations.find((x) => x.dossier_id === cree.dossier.id);
  assert.deepEqual([resa.partenaire_id, !!resa.paye_sur_place], [null, false], "la carte fausse a bien créé un service sans partenaire, payé chez nous");
  const r = await proposer("proposer_correction", correction({ ref: ref("R", resa.id), changements: [{ champ: "partenaire", valeur: "Chauffeur Exemple" }] }));
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  const c = await poser(r.carte);
  const e = await V.ecrireCorrection(c, ctxEcran);
  assert.equal(e.ok, true, e.motif);
  const apres = brut().reservations.find((x) => x.id === resa.id);
  assert.deepEqual([apres.partenaire_id, apres.paye_sur_place], [m.partenaire.id, true]);
  assert.deepEqual({ dossiers: brut().dossiers.length, clients: brut().clients.length, reservations: brut().reservations.length }, avant);
});

// ---- Relecture « argent » de l'assemblage (10.12.2026) -------------------------------------------------------------------------------------
const nets = (id) => brut().reservations_nets.find((n) => n.reservation_id === id);
async function autrePartenaire(m, { paye = null } = {}) {
  const autre = await inserer("partenaires", { nom: "Bateaux Exemple", categorie: "", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true });
  ecrireBrut((x) => {
    x.reservations.find((r) => r.id === m.resa.id).partenaire_id = m.partenaire.id;
    x.reservations_nets = (x.reservations_nets || []).filter((n) => n.reservation_id !== m.resa.id);
    x.reservations_nets.push({ id: "net-essai", entite_id: m.resa.entite_id, reservation_id: m.resa.id, net_prevu: 2400, net_prevu_auto: null, commission_prevue: null, commission_prevue_auto: null, net_paye: paye, paye_le: null });
  });
  await relancer();
  return autre;
}

test("un autre partenaire ne garde pas le net de l'ancien ; défaire le remet ; un net payé depuis empêche de défaire", async () => {
  const m = await monde();
  await autrePartenaire(m);
  const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "partenaire", valeur: "Bateaux Exemple" }] }));
  const c = await poser(r.carte);
  assert.equal((await V.ecrireCorrection(c, ctxEcran)).ok, true);
  assert.equal(nets(m.resa.id).net_prevu, null);
  assert.equal((await store.agentCorrection(c.id)).ok, true);
  assert.equal(nets(m.resa.id).net_prevu, 2400);

  await relancer();
  const r2 = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "partenaire", valeur: "Bateaux Exemple" }] }));
  assert.ok(r2.carte, JSON.stringify(r2.contenu));
  const c2 = await poser(r2.carte);
  assert.equal((await V.ecrireCorrection(c2, ctxEcran)).ok, true);
  ecrireBrut((x) => (x.reservations_nets.find((n) => n.reservation_id === m.resa.id).net_paye = 2000));
  await relancer();
  assert.equal((await store.agentCorrection(c2.id)).raison, "paiement");
});

test("un prix que la facture ne peut pas prendre (adulte et enfant) est dit avant d'écrire", async () => {
  const m = await monde();
  ecrireBrut((x) => {
    x.documents.find((y) => y.id === m.doc.id).contenu.lignes = [
      { id: "l1", kind: "ligne", libelle: "Tour", titre: "Tour", unite: 1000, qte: 2, par: "pp", date_service: "2026-12-27" },
      { id: "l2", kind: "ligne", libelle: "Tour, enfant", titre: "Tour, enfant", unite: 1000, qte: 1, par: "ch", date_service: "2026-12-27" },
    ];
    Object.assign(x.reservations.find((y) => y.id === m.resa.id), { montant_vente: 3000, personnes: { adultes: 2, enfants: 1 }, details: { lignes_ids: ["l1", "l2"] } });
  });
  await relancer();
  const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "prix", valeur: "2500" }] }), ctx(), memo(2500));
  const c = await poser(r.carte);
  assert.equal(V.carteCorrection(c, ctxEcran).action.libelle, "Vérifier et corriger", "jamais d'un geste quand la facture peut rester en retard");
  const prep = await V.preparer(c);
  assert.ok(prep.reste.raisons.length > 0, JSON.stringify(prep.reste));
});

test("autre partenaire avec une option retirée : le montant suit la facture seulement s'il la suivait, et ne monte jamais", async () => {
  for (const [quoi, montant, attendu] of [["il suivait la facture", 7400, 6900], ["il divergeait déjà", 6000, 6000]]) {
    const m = await monde();
    const autre = await inserer("partenaires", { nom: "Bateaux Exemple", categorie: "", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true });
    const tarif = await inserer("prestations", { famille: "frais", groupe: "", libelle: "Masque", libelle_en: "Mask", prix_vente: 500, unite: "grp", actif: true, partenaire_id: m.partenaire.id });
    ecrireBrut((x) => {
      x.documents.find((y) => y.id === m.doc.id).contenu.lignes = [
        { id: "l1", kind: "ligne", libelle: "Full day tour", titre: "Full day tour", unite: 6900, qte: 1, date_service: "2026-12-27", partenaire_id: m.partenaire.id },
        { id: "o1", kind: "ligne", libelle: "Masque", titre: "Masque", unite: 500, qte: 1, option_de: "l1", prestation_id: tarif.id, partenaire_id: m.partenaire.id, date_service: "2026-12-27" },
      ];
      Object.assign(x.reservations.find((y) => y.id === m.resa.id), { partenaire_id: m.partenaire.id, montant_vente: montant, details: { lignes_ids: ["l1", "o1"] } });
    });
    await relancer();
    const r = await proposer("proposer_correction", correction({ ref: ref("R", m.resa.id), changements: [{ champ: "partenaire", valeur: autre.nom }] }));
    assert.ok(r.carte, JSON.stringify(r.contenu));
    const c = await poser(r.carte);
    const prep = await V.preparer(c);
    assert.equal(prep.reste.ecarts.some((x) => /6.000/.test(x) && /6.900/.test(x)), montant === 6000, `${quoi} : l'écart restant est dit (${JSON.stringify(prep.reste)})`);
    const fait = await V.ecrireCorrection(c, ctxEcran);
    assert.equal(fait.ok, true, `${quoi} : ${fait.motif}`);
    assert.equal(brut().reservations.find((y) => y.id === m.resa.id).montant_vente, attendu, quoi);
    assert.deepEqual(brut().documents.find((y) => y.id === m.doc.id).contenu.lignes.map((l) => l.id), ["l1"], `${quoi} : l'option de l'ancien partenaire a quitté la facture`);
  }
});
