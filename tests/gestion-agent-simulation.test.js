// La simulation de l'Assistant (supabase/functions/agent/simulation-ecran.js) comparée à la réservation que l'écran écrit vraiment : chaque
// carte est faite par la fonction (executer), simulée, puis validée par le code de l'écran sur la démo (même banc que
// gestion-assistant-chemins.test.js). Données inventées : aucun client, hôtel ni partenaire réel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { executer, refDe } = await import("../supabase/functions/agent/outils.js");
const { tempsSimule } = await import("../supabase/functions/agent/planifier.js");
const { simulerCarte } = await import("../supabase/functions/agent/simulation-ecran.js");
const V = await import("../src/gestion/js/views/agent-valider.mjs");
const { ouvrirDemande } = await import("../src/gestion/js/views/demande.mjs");
const { typeVoucher } = await import("../src/gestion/js/operations-calc.mjs");
const { regrouper, SORTIE } = await import("../scripts/regrouper-simulation.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const entite = (slug) => E.etat.brut.entites.find((e) => e.slug === slug);
const dans = (slug) => E.changerEntite(entite(slug).id, { naviguer: false });
const ctx = () => ({ charger: async (n) => E.etat.db[n] || [], reglages: E.reglages(), simule: tempsSimule, permissions: ["partenaires.lire"] });
const PRIX = 3000;
const memo = () => ({ prix: new Set(), heures: new Set(), tapes: new Set([PRIX, 6900]), durees: new Set(), estimations: new Map(), signer: false, prestataires: [], entreprise: "Test", textes: ["3000 THB, 6900 THB"] });
const simuler = (c) => simulerCarte(c, { catalogue: { prestations: E.etat.db.prestations, trajets: E.etat.db.trajets, partenaires: E.etat.db.partenaires }, reglagesDe: (id) => E.etat.brut.reglages[id], entiteId: E.etat.entiteId });

const catalogue = {};
async function catalogueDe(slug) {
  dans(slug);
  if (catalogue[slug]) return catalogue[slug];
  const surPlace = await E.inserer("partenaires", { nom: "Chauffeur Exemple", categorie: "Land transfers and taxis", groupe: "", role: "", contact: {}, regles: { mode_reglement: "sur_place" }, contrat: {}, notes: "", actif: true });
  const bateaux = await E.inserer("partenaires", { nom: "Bateaux Exemple", categorie: "Excursions bateaux", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true });
  const p = (famille, libelle, o = {}) => E.inserer("prestations", { famille, groupe: "", libelle, libelle_en: libelle, prix_vente: 1500, unite: "pp", actif: true, ...o });
  return (catalogue[slug] = {
    surPlace,
    bateaux,
    transfert: await p("transfert", "Ao Nang", { groupe: "Private Taxi", prix_vente: 2500, unite: "veh" }),
    bateau: await p("excursion", "4 Islands by longtail boat", { partenaire_id: bateaux.id }),
    route: await p("excursion", "Island Day Tour by private Songthaew", { partenaire_id: surPlace.id }),
    activite: await p("activite", "Cooking class", { partenaire_id: surPlace.id }),
  });
}
const service = (o = {}) => ({ texte: "Service", ref: "", date: "2026-12-27", heure_pickup: "09:00", lieu_pickup: "Resort Exemple", de: "", vers: "", adultes: 2, enfants: 0, sieges: 0, sieges_bebe: 0, sans_siege: false, bagages: 0, prix_saisi: "", vol: "", remarque_voucher: "", note_interne: "", activite: false, options: [], ...o });
let n = 0;
const carte = async (outil, e) => {
  const r = await executer(outil, e, ctx(), memo());
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  return { id: `carte-${++n}`, ...r.carte, statut: "proposee" };
};
const dossierCarte = (services, o = {}) => carte("proposer_dossier", { titre: "Dossier", client_nom: `Cliente Exemple ${++n}`, client_telephone: `+4179000${1000 + n}`, hotel: "Resort Exemple", langue: "en", adultes: 2, enfants: 0, bebes: 0, services, apporteur: "", ...o });

// Ce que la réservation écrite dit, dans les clés de la simulation.
function deLaReservation(r) {
  const prestation = r.prestation_id ? E.etat.db.prestations.find((p) => p.id === r.prestation_id) || null : null;
  const trajet = r.trajet_id ? E.etat.db.trajets.find((t) => t.id === r.trajet_id) || null : null;
  const partenaire = r.partenaire_id ? E.etat.db.partenaires.find((p) => p.id === r.partenaire_id) || null : null;
  return { voucher: typeVoucher(r, prestation, partenaire, trajet), libelle: r.libelle, date: r.date_service || "", heure_pickup: r.heure_pickup || "", partenaire_id: r.partenaire_id || null, reglement: r.paye_sur_place ? "sur_place" : "chez_nous", montant: r.montant_vente ?? null };
}
const vu = (s) => ({ voucher: s.voucher, libelle: s.libelle, date: s.date, heure_pickup: s.heure_pickup, partenaire_id: s.partenaire_id, reglement: s.reglement, montant: s.montant });

async function valider(c, quoi = "") {
  const r = c.genre === "dossier" ? await ouvrirDemande(null, V.preparation(c), { auto: true, titre: c.titre, surCree: () => {} }) : await V.ajouterParCarte(c, "Service ajouté au dossier.");
  assert.equal(r.ok, true, `${quoi} : ${r.motif}`);
  if (c.genre !== "dossier") return [E.etat.brut.reservations.find((x) => x.id === r.reservation.id)];
  // Sans nom, le numéro « initiales » est celui du jour : une dizaine de suffixes au plus. L'essai en crée davantage, il renomme.
  const cree = E.etat.db.dossiers.find((d) => d.id === r.dossier.id);
  if (cree) cree.ref = `ESSAI-${++n}`;
  return E.etat.brut.reservations.filter((x) => x.dossier_id === r.dossier.id);
}
async function comparer(c, quoi) {
  const sim = simuler(c);
  const ecrites = await valider(c, quoi);
  assert.equal(sim.services.length, ecrites.length, `${quoi} : nombre de réservations`);
  const tri = (a, b) => `${a.date}${a.libelle}`.localeCompare(`${b.date}${b.libelle}`);
  const attendu = ecrites.map(deLaReservation).sort(tri);
  assert.deepEqual(sim.services.map(vu).sort(tri), attendu, quoi);
  // Les lieux : le pickup et la dépose écrits, quand l'écran en écrit un.
  for (const [i, r] of ecrites.entries()) {
    const s = sim.services.find((x) => x.libelle === r.libelle && x.date === (r.date_service || "")) || sim.services[i];
    if (r.lieu_pickup) assert.equal(s.lieu_pickup, r.lieu_pickup, `${quoi} : pickup`);
    if ((r.details || {}).drop_off) assert.equal(s.depose, r.details.drop_off, `${quoi} : dépose`);
  }
  return sim;
}

test("simulation : le fichier regroupé est à jour (node scripts/regrouper-simulation.mjs)", async () => {
  assert.equal(fs.readFileSync(SORTIE, "utf8"), await regrouper());
});

for (const slug of ["excursions", "taxi", "agence"]) {
  test(`simulation = écriture, carte « dossier » du catalogue (${slug}) : transfert, bateau, tour par la route, activité`, async () => {
    const c = await catalogueDe(slug);
    const vers = slug === "taxi" ? { vers: "Resort Exemple" } : {};
    for (const [nom, cle, o] of [["transfert", "transfert", { lieu_pickup: "Villa Exemple", vers: "Hotel Plage Exemple" }], ["bateau", "bateau", vers], ["route", "route", vers], ["activité", "activite", vers], ["prix tapé", "bateau", { prix_saisi: String(PRIX), ...vers }]]) {
      dans(slug);
      await comparer(await dossierCarte([service({ ref: refDe("P", c[cle].id), ...o })]), `${slug} ${nom}`);
    }
  });
  test(`simulation = écriture, services hors catalogue (${slug}) : activité avec chauffeur nommé, transfert au prix convenu`, async () => {
    await catalogueDe(slug);
    await comparer(await dossierCarte([service({ texte: "Full day tour with Chauffeur Exemple, 09h-16h", prix_saisi: "6900", partenaire: "Chauffeur Exemple" })]), `${slug} activité hors catalogue`);
    dans(slug);
    await comparer(await dossierCarte([service({ texte: "Private transfer from Krabi Airport", lieu_pickup: "Krabi Airport", vers: "Resort Exemple", prix_saisi: String(PRIX) })]), `${slug} transfert hors catalogue`);
  });
  test(`simulation = écriture, carte « reservation » (${slug}) : service du catalogue et hors catalogue`, async () => {
    const c = await catalogueDe(slug);
    const client = await E.inserer("clients", { civilite: "", prenom: "Client", nom: `Exemple ${++n}`, adresse: "Resort Exemple", telephone: `+4179002${1000 + n}`, email: "", notes: "" });
    const dossier = await E.inserer("dossiers", { ref: `SIM-${++n}`, client_id: client.id, pays: "", bandeau: "", accepte_le: "2026-12-01", annule: false, notes: "" });
    for (const s of [service({ ref: refDe("P", c.bateau.id) }), service({ ref: refDe("P", c.route.id) }), service({ texte: "Private transfer from Krabi Airport", lieu_pickup: "Krabi Airport", vers: "Resort Exemple", prix_saisi: String(PRIX) })]) {
      dans(slug);
      await comparer(await carte("proposer_reservation", { titre: "Ajout", dossier: refDe("D", dossier.id), service: s }), `${slug} reservation ${s.ref || s.texte}`);
    }
  });
}

test("simulation : ce qui arrêterait la création est dit comme l'écran l'arrête (Taxi sans dépose, sièges à choisir)", async () => {
  const c = await catalogueDe("taxi");
  const k = await dossierCarte([service({ ref: refDe("P", c.transfert.id), vers: "" })]);
  assert.equal(simuler(k).services[0].bloque, "dropoff_a_verifier");
  assert.equal((await ouvrirDemande(null, V.preparation(k), { auto: true, titre: k.titre, surCree: () => {} })).ok, false);
  const s = await catalogueDe("excursions");
  const enfant = await dossierCarte([service({ ref: refDe("P", s.transfert.id), lieu_pickup: "Villa Exemple", vers: "Hotel Plage Exemple", enfants: 1 })], { enfants: 1 });
  assert.equal(simuler(enfant).services[0].bloque, "sieges_a_choisir");
  assert.equal((await ouvrirDemande(null, V.preparation(enfant), { auto: true, titre: enfant.titre, surCree: () => {} })).ok, false);
});

test("simulation : un prix absent et une offre disparue sont dits, rien n'est inventé", async () => {
  const c = await catalogueDe("excursions");
  const sans = simuler(await dossierCarte([service({ texte: "Full day tour" })]));
  assert.equal(sans.services[0].montant, null);
  assert.equal(sans.services[0].bloque, "prix_a_fixer");
  const k = await dossierCarte([service({ ref: refDe("P", c.bateau.id) })]);
  k.donnees.services[0].offre = { genre: "prestation", id: "00000000-0000-0000-0000-000000000000" };
  assert.equal(simuler(k).services[0].bloque, "offre_introuvable");
  assert.equal(simulerCarte({ genre: "reponse", donnees: {} }), null);
});

// Le cas du 09.12.2026 sur une carte « reservation » (ajout à un dossier existant) : le même service que sur une carte « dossier » doit garder son
// partenaire, son règlement et son voucher.
test("carte « reservation » : partenaire du catalogue ou nommé, règlement de sa fiche, voucher d'activité, comme une carte « dossier »", async () => {
  const c = await catalogueDe("excursions");
  const client = await E.inserer("clients", { civilite: "", prenom: "Client", nom: "Exemple Ajout", adresse: "Resort Exemple", telephone: "+41790030001", email: "", notes: "" });
  const dossier = await E.inserer("dossiers", { ref: "SIM-AJOUT", client_id: client.id, pays: "", bandeau: "", accepte_le: "2026-12-01", annule: false, notes: "" });
  for (const [quoi, s] of [["catalogue", service({ ref: refDe("P", c.route.id) })], ["hors catalogue, chauffeur nommé", service({ texte: "Full day tour en taxi privé, 09h-16h", prix_saisi: "6900", partenaire: "Chauffeur Exemple" })]]) {
    dans("excursions");
    const k = await carte("proposer_reservation", { titre: "Ajout", dossier: refDe("D", dossier.id), service: s });
    await comparer(k, quoi);
    const r = E.etat.brut.reservations.filter((x) => x.dossier_id === dossier.id).at(-1);
    assert.equal(r.partenaire_id, c.surPlace.id, `${quoi} : partenaire`);
    assert.equal(r.paye_sur_place, true, `${quoi} : règlement de sa fiche`);
    assert.equal(deLaReservation(r).voucher, "activite", `${quoi} : voucher`);
  }
});

// Les décisions de la carte (règlement, voucher, sens, autre partenaire) : la simulation doit annoncer ce que l'écran écrit, par les mêmes
// fonctions (decisions-service-calc.mjs).
const decisions = (c) => [
  ["règlement « nous » dit par la conversation", [service({ ref: refDe("P", c.route.id), reglement: "nous" })]],
  ["règlement « sur place » dit pour un partenaire payé chez nous", [service({ ref: refDe("P", c.bateau.id), reglement: "sur_place" })]],
  ["voucher choisi", [service({ ref: refDe("P", c.bateau.id), modele_voucher: "activite" })]],
  ["aucun voucher", [service({ ref: refDe("P", c.activite.id), modele_voucher: "aucun", vers: "Resort Exemple" })]],
  ["autre partenaire que celui de la ligne", [service({ ref: refDe("P", c.route.id), partenaire: "Bateaux Exemple" })]],
  ["retour au point de départ avec programme", [service({ texte: "Private car, Old Town and back", lieu_pickup: "Resort Exemple", sens: "retour_depart", programme_trajet: "Old Town visit", prix_saisi: String(PRIX) })]],
  ["aller-retour en deux services", [service({ texte: "Private transfer to Hotel Plage Exemple", lieu_pickup: "Villa Exemple", vers: "Hotel Plage Exemple", sens: "aller_retour", prix_saisi: String(PRIX) }), service({ texte: "Private transfer back to Villa Exemple", date: "2026-12-30", lieu_pickup: "Hotel Plage Exemple", vers: "Villa Exemple", sens: "aller_retour", prix_saisi: String(PRIX) })]],
];
for (const slug of ["excursions", "taxi", "agence"]) {
  test(`simulation = écriture, décisions de la carte « dossier » (${slug})`, async () => {
    const c = await catalogueDe(slug);
    for (const [nom, services] of decisions(c)) {
      dans(slug);
      const sim = await comparer(await dossierCarte(services), `${slug} ${nom}`);
      if (nom.startsWith("retour au point") && slug !== "agence") assert.equal(sim.services[0].sens, "retour_depart", `${slug} ${nom}`);
      if (nom.startsWith("aller-retour") && slug !== "agence") assert.deepEqual(sim.services.map((s) => s.sens), ["aller_retour", "aller_retour"], `${slug} ${nom}`);
    }
  });
  test(`simulation = écriture, décisions de la carte « reservation » (${slug})`, async () => {
    const c = await catalogueDe(slug);
    const client = await E.inserer("clients", { civilite: "", prenom: "Client", nom: `Exemple ${++n}`, adresse: "Resort Exemple", telephone: `+4179004${1000 + n}`, email: "", notes: "" });
    const dossier = await E.inserer("dossiers", { ref: `SIM-DEC-${++n}`, client_id: client.id, pays: "", bandeau: "", accepte_le: "2026-12-01", annule: false, notes: "" });
    for (const [nom, services] of decisions(c).slice(0, 6)) {
      dans(slug);
      await comparer(await carte("proposer_reservation", { titre: "Ajout", dossier: refDe("D", dossier.id), service: services[0] }), `${slug} reservation ${nom}`);
    }
  });
}
