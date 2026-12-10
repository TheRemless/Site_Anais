// Lot D (10.12.2026) : une carte « dossier » ou « reservation » porte toutes les décisions d'un service (partenaire, règlement, modèle de
// voucher, sens du trajet) et l'écran écrit exactement ce qu'elle montre. De la fonction (executer) à la réservation, sur la démo.
// Données inventées : aucun client, hôtel ni partenaire réel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { executer } = await import("../supabase/functions/agent/outils.js");
const { tempsSimule } = await import("../supabase/functions/agent/planifier.js");
const F = await import("../supabase/functions/agent/decisions-service.js");
const C = await import("../src/gestion/js/decisions-champs.mjs");
const K = await import("../src/gestion/js/decisions-service-calc.mjs");
const O = await import("../src/gestion/js/operations-calc.mjs");
const Calc = await import("../src/gestion/js/calc.mjs");
const V = await import("../src/gestion/js/views/agent-valider.mjs");
const D = await import("../src/gestion/js/views/agent-decisions.mjs");
const { ouvrirDemande } = await import("../src/gestion/js/views/demande.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const entite = (slug) => E.etat.brut.entites.find((e) => e.slug === slug).id;
const SECRET = entite("excursions");
E.changerEntite(SECRET, { naviguer: false });

const partenaire = (nom, o = {}) => E.inserer("partenaires", { nom, categorie: "", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true, ...o });
const SUR_PLACE = await partenaire("Chauffeur Sur Place", { categorie: "Land transfers and taxis", regles: { mode_reglement: "sur_place" } });
const CHEZ_NOUS = await partenaire("Bateaux Chez Nous", { categorie: "Excursions bateaux" });
const TARIF = await E.inserer("prestations", { partenaire_id: CHEZ_NOUS.id, famille: "excursion", groupe: "Join-in tours", libelle: "Tour des iles Exemple by speedboat", libelle_en: "Example islands by speedboat", unite: "pp", prix_vente: 1500, actif: true });
const TRANSFERT = await E.inserer("prestations", { partenaire_id: CHEZ_NOUS.id, famille: "transfert", groupe: "Private", libelle: "Private minivan Pier to Resort", libelle_en: "Private minivan Pier to Resort", unite: "veh", prix_vente: 2000, actif: true });

const memo = () => ({ prix: new Set(), heures: new Set(), tapes: new Set([6900, 2000]), durees: new Set(), estimations: new Map(), signer: false, prestataires: [], entreprise: "Test", textes: ["6900 THB 2000 THB"] });
const ctx = () => ({ charger: async (n) => E.etat.db[n] || [], reglages: E.reglages(), simule: tempsSimule, permissions: ["partenaires.lire"] });
const ref = (p) => `P-${p.id.replace(/-/g, "").slice(0, 8)}`;
const service = (o = {}) => ({ programme_trajet: "", texte: "Full day tour", ref: "", date: "2026-12-27", heure_pickup: "09:00", lieu_pickup: "Resort Exemple", de: "", vers: "", adultes: 2, enfants: 0, sieges: 0, sieges_bebe: 0, sans_siege: false, bagages: 0, prix_saisi: "6900", vol: "", remarque_voucher: "", note_interne: "", activite: true, options: [], partenaire: "", reglement: "", modele_voucher: "", sens: "", ...o });
let n = 0;
const carte = async (services, contexte = ctx()) => {
  const r = await executer("proposer_dossier", { titre: "Dossier", client_nom: `Client Fictif ${++n}`, client_telephone: "", hotel: "Resort Exemple", langue: "en", adultes: 2, enfants: 0, bebes: 0, services, apporteur: "" }, contexte, memo());
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  return { id: `carte-decisions-${++n}`, ...r.carte, statut: "proposee" };
};
const creer = (c, donnees = c.donnees) => ouvrirDemande(null, V.preparation({ ...c, donnees }), { auto: true, titre: c.titre, surCree: () => {} });
const resas = (dossierId) => E.etat.brut.reservations.filter((r) => r.dossier_id === dossierId).sort((a, b) => String(a.date_service).localeCompare(String(b.date_service)));
const lignesFacture = (dossierId) => E.etat.brut.documents.find((d) => d.dossier_id === dossierId).contenu.lignes.filter((l) => l.kind !== "texte");

test("les listes de la fonction, de l'écran et des vouchers sont les mêmes", () => {
  const { CHEZ_NOUS: NOUS, SUR_PLACE: SP } = Calc;
  assert.deepEqual(F.REGLEMENTS, C.REGLEMENTS);
  assert.deepEqual(C.REGLEMENTS, [SP, NOUS]);
  assert.deepEqual(F.SENS, C.SENS);
  assert.deepEqual(F.MODELES_CARTE, C.MODELES_CARTE);
  assert.deepEqual(C.MODELES_CARTE, [...O.MODELES_VOUCHER, O.SANS_VOUCHER]);
});

test("défauts affichés : partenaire de la ligne, règlement de sa fiche, voucher déduit, sens aller simple", () => {
  const ctxCarte = V.contexteDecisions();
  const excursion = K.valeursService({ offre: { genre: "prestation", id: TARIF.id } }, ctxCarte);
  assert.deepEqual([excursion.partenaire_id, excursion.reglement, excursion.modele_voucher, excursion.sens_possibles.length], [CHEZ_NOUS.id, "nous", "bateau", 0]);
  const libre = K.valeursService({ offre: null, activite: true, texte: "Island tour by van", partenaire_id: SUR_PLACE.id }, ctxCarte);
  assert.deepEqual([libre.partenaire_id, libre.reglement, libre.modele_voucher], [SUR_PLACE.id, "sur_place", "activite"]);
  const transfert = K.valeursService({ offre: null, lieu_pickup: "Pier", vers: "Resort Exemple" }, ctxCarte);
  assert.deepEqual([transfert.sens, transfert.modele_voucher, transfert.sens_possibles], ["aller_simple", "transfert", ["aller_simple", "aller_retour", "retour_depart"]]);
  // Une décision l'emporte, une valeur inconnue est ignorée, « Sans partenaire » est une décision.
  const choisi = K.valeursService({ offre: { genre: "prestation", id: TARIF.id }, reglement: "sur_place", modele_voucher: "inconnu" }, ctxCarte, { partenaire_id: "" });
  assert.deepEqual([choisi.partenaire_id, choisi.reglement, choisi.modele_voucher], [null, "sur_place", "bateau"]);
});

test("la fonction pose règlement, voucher, sens et le partenaire nommé d'un service du catalogue", async () => {
  const c = await carte([service({ ref: ref(TARIF), activite: false, prix_saisi: "", partenaire: "Chauffeur Sur Place", reglement: "sur_place", modele_voucher: "activite" })]);
  const s = c.donnees.services[0];
  assert.deepEqual([s.partenaire_id, s.partenaire_nom, s.reglement, s.modele_voucher, s.sens], [SUR_PLACE.id, "Chauffeur Sur Place", "sur_place", "activite", undefined]);
  // Le partenaire de la ligne nommé : rien à décider. Un nom introuvable est dit.
  const meme = await carte([service({ ref: ref(TARIF), activite: false, prix_saisi: "", partenaire: "Bateaux Chez Nous" })]);
  assert.equal(meme.donnees.services[0].partenaire_id, undefined);
  const inconnu = await carte([service({ ref: ref(TARIF), activite: false, prix_saisi: "", partenaire: "Personne Exemple" })]);
  assert.ok(inconnu.donnees.services[0].avertissements.includes("partenaire_a_verifier"));
});

test("dossier : la réservation et la facture portent exactement ce que la carte montre", async () => {
  const c = await carte([service({ texte: "Full day tour", reglement: "nous", modele_voucher: "bateau" })]);
  // La personne change le partenaire et le règlement sur la carte.
  const donnees = { ...c.donnees, services: c.donnees.services.map((s) => ({ ...s, partenaire_id: SUR_PLACE.id, reglement: "sur_place", modele_voucher: "location" })) };
  const r = await creer(c, donnees);
  assert.equal(r.ok, true, r.motif);
  const [resa] = resas(r.dossier.id);
  assert.deepEqual([resa.partenaire_id, resa.paye_sur_place, resa.details.modele_voucher], [SUR_PLACE.id, true, "location"]);
  assert.equal(lignesFacture(r.dossier.id)[0].paye_sur_place, true);
});

test("dossier : un autre partenaire que celui du tarif détache le tarif, sans le net de l'ancien", async () => {
  const c = await carte([service({ ref: ref(TARIF), activite: false, prix_saisi: "" })]);
  const donnees = { ...c.donnees, services: c.donnees.services.map((s) => ({ ...s, partenaire_id: SUR_PLACE.id })) };
  const r = await creer(c, donnees);
  assert.equal(r.ok, true, r.motif);
  const [resa] = resas(r.dossier.id);
  assert.equal(resa.partenaire_id, SUR_PLACE.id);
  assert.ok(!resa.prestation_id, "le tarif d'un autre partenaire ne reste pas attaché");
  assert.equal(resa.paye_sur_place, true, "le règlement suit le nouveau partenaire");
  assert.equal(resa.montant_vente, 3000, "le prix montré reste");
  assert.equal(lignesFacture(r.dossier.id)[0].net, undefined);
});

test("dossier : sans changement, le tarif reste attaché et le voucher écrit est celui montré", async () => {
  const c = await carte([service({ ref: ref(TARIF), activite: false, prix_saisi: "" })]);
  const r = await creer(c);
  assert.equal(r.ok, true, r.motif);
  const [resa] = resas(r.dossier.id);
  assert.deepEqual([resa.prestation_id, resa.partenaire_id, resa.paye_sur_place, resa.details.modele_voucher], [TARIF.id, CHEZ_NOUS.id, false, "bateau"]);
});

test("retour au point de départ : pas de dépose, libellé « Round trip », type de trajet écrit", async () => {
  const sans = await carte([service({ texte: "Driver for the temple visit", activite: false, vers: "", sens: "retour_depart", prix_saisi: "2000" })]);
  assert.equal(C.sansProgramme(sans.donnees.services).length, 1, "la carte demande le programme avant de valider");
  const c = await carte([service({ texte: "Driver for the temple visit", activite: false, vers: "", sens: "retour_depart", programme_trajet: "Temple visit", prix_saisi: "2000" })]);
  assert.equal(C.sansProgramme(c.donnees.services).length, 0);
  const s = c.donnees.services[0];
  assert.equal(s.sens, "retour_depart");
  const r = await creer(c);
  assert.equal(r.ok, true, r.motif);
  const [resa] = resas(r.dossier.id);
  assert.equal(resa.details.type_trajet, "retour_depart");
  assert.ok(!resa.details.drop_off);
  assert.equal(resa.libelle, "Round trip from Resort Exemple: Temple visit");
  assert.equal(resa.details.programme_trajet, "Temple visit");
});

test("aller-retour choisi sur la carte : un second service inversé, sans date ni prix repris de l'aller", async () => {
  const c = await carte([service({ texte: "Transfer Pier to Resort", activite: false, lieu_pickup: "Pier Exemple", vers: "Resort Exemple", prix_saisi: "2000" })]);
  // Le geste de l'écran : « Aller-retour » sur le premier service.
  const s0 = { ...c.donnees.services[0], sens: "aller_retour" };
  const retour = K.retourDuService(s0, V.contexteDecisions());
  assert.deepEqual([retour.lieu_pickup, retour.vers, retour.date, retour.prix, retour.origine_prix, retour.sens], ["Resort Exemple", "Pier Exemple", "", null, "a_fixer", "aller_retour"]);
  const donnees = { ...c.donnees, services: [s0, { ...retour, date: "2027-01-03", prix: 2500, origine_prix: "saisi" }] };
  const r = await creer(c, donnees);
  assert.equal(r.ok, true, r.motif);
  const [aller, ret] = resas(r.dossier.id);
  assert.deepEqual([aller.lieu_pickup, aller.details.drop_off, aller.montant_vente], ["Pier Exemple", "Resort Exemple", 2000]);
  assert.deepEqual([ret.lieu_pickup, ret.details.drop_off, ret.montant_vente, ret.date_service], ["Resort Exemple", "Pier Exemple", 2500, "2027-01-03"]);
});

test("aller-retour : un tarif de transfert vaut dans les deux sens, un trajet prend le trajet inverse de la même compagnie", async () => {
  const ctxCarte = V.contexteDecisions();
  const tarif = K.retourDuService({ offre: { genre: "prestation", id: TRANSFERT.id }, lieu_pickup: "Pier", vers: "Resort", adultes: 2, prix: 9999 }, ctxCarte);
  assert.deepEqual([tarif.offre.id, tarif.prix], [TRANSFERT.id, 2000]);
  const aller = { id: "t-aller", partenaire_id: CHEZ_NOUS.id, de: "Koh Lanta", vers: "Phi Phi", actif: true };
  const inverse = { id: "t-retour", partenaire_id: CHEZ_NOUS.id, de: "Phi Phi Island", vers: "Lanta", actif: true, prix_adulte: 500 };
  const x = K.retourDuService({ offre: { genre: "trajet", id: "t-aller" }, adultes: 2, vers: "" }, { ...ctxCarte, trajets: [aller, inverse] });
  assert.deepEqual([x.offre.id, x.prix], ["t-retour", 1000]);
  const sans = K.retourDuService({ offre: { genre: "trajet", id: "t-aller" }, adultes: 2 }, { ...ctxCarte, trajets: [aller] });
  assert.deepEqual([sans.offre, sans.prix], [null, null]);
});

test("carte « reservation » : la réservation prend les décisions, l'aller-retour en écrit deux", async () => {
  const dossier = (await creer(await carte([service({ ref: ref(TARIF), activite: false, prix_saisi: "" })]))).dossier;
  const r = await executer("proposer_reservation", { titre: "Ajout", dossier: `D-${dossier.id.replace(/-/g, "").slice(0, 8)}`, service: service({ texte: "Transfer Pier to Resort", activite: false, lieu_pickup: "Pier Exemple", vers: "Resort Exemple", prix_saisi: "2000", partenaire: "Chauffeur Sur Place", sens: "aller_retour", date: "2026-12-28" }) }, { ...ctx(), charger: async (nom) => E.etat.db[nom] || [] }, memo());
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  const c = { id: "carte-resa-ar", ...r.carte, statut: "proposee" };
  const s = c.donnees.service;
  assert.equal(s.sens, "aller_retour");
  // L'Assistant n'a donné qu'un trajet : le geste « Ajouter le retour » de la carte.
  const ret = { ...K.retourDuService(s, V.contexteDecisions()), date: "2027-01-04", prix: 2000, origine_prix: "saisi" };
  const ecrite = await V.ajouterParCarte({ ...c, donnees: { ...c.donnees, retour: ret } }, "ok");
  assert.equal(ecrite.ok, true, ecrite.motif);
  assert.ok(!ecrite.retourManquant);
  const toutes = resas(dossier.id).filter((x) => /Pier/.test(x.lieu_pickup + (x.details || {}).drop_off));
  assert.equal(toutes.length, 2);
  assert.deepEqual(toutes.map((x) => [x.partenaire_id, x.paye_sur_place, x.details.modele_voucher]), [[SUR_PLACE.id, true, "transfert"], [SUR_PLACE.id, true, "transfert"]]);
});

test("les choix faits sur la carte : retour ajouté puis retiré, lignes d'origine intactes", async () => {
  const c = await carte([service({ texte: "Transfer Pier to Resort", activite: false, lieu_pickup: "Pier Exemple", vers: "Resort Exemple", prix_saisi: "2000" })]);
  assert.equal(D.donneesDossier(c, c.donnees), c.donnees, "sans choix, la carte telle quelle");
  const racine = document.createElement("div");
  const dessiner = () => {
    const vu = D.donneesDossier(c, c.donnees);
    racine.replaceChildren(...vu.services.map((s, i) => D.blocService(c, i, s, { services: vu.services, devise: "THB", redessiner: dessiner })));
    return vu;
  };
  dessiner();
  const liste = (cle) => racine.querySelector(`select[data-decision="${cle}"]`);
  // Chaque liste montre une valeur : une valeur absente de ses options laisserait une case vide à l'écran.
  for (const x of racine.querySelectorAll("select[data-decision]")) assert.ok(x.querySelectorAll("option").some((o) => o.value === x.value && x.value !== undefined), `${x.getAttribute("data-decision")} : « ${x.value} » est proposée`);
  const sens = liste("sens");
  sens.value = "aller_retour";
  sens.dispatchEvent({ type: "change" });
  let vu = D.donneesDossier(c, c.donnees);
  assert.equal(vu.services.length, 2);
  assert.equal(vu.services[1].retour_de, 0);
  assert.equal(c.donnees.services.length, 1, "la carte enregistrée n'est pas modifiée");
  D.oublierChoix(c);
  assert.equal(D.donneesDossier(c, c.donnees).services.length, 1);
});

test("chez Taxi : tout se paie au chauffeur, aucun voucher, un nom lu hors catalogue ne remplace pas le chauffeur réglé", async () => {
  const TAXI = entite("taxi");
  E.changerEntite(TAXI, { naviguer: false });
  try {
    const chauffeur = await partenaire("Chauffeur Réglé", { taxi_defaut: true });
    await partenaire("Autre Chauffeur");
    const contexte = () => ({ ...ctx(), reglages: E.reglages() });
    const c = await carte([service({ texte: "Private transfer", activite: false, lieu_pickup: "Airport", vers: "Resort Exemple", prix_saisi: "2000", partenaire: "Autre Chauffeur", reglement: "nous", modele_voucher: "bateau" })], contexte());
    const s = c.donnees.services[0];
    assert.deepEqual([s.partenaire_id, s.reglement, s.modele_voucher], [undefined, undefined, undefined]);
    const v = K.valeursService(s, V.contexteDecisions());
    assert.deepEqual([v.partenaire_id, v.reglement, v.reglement_fixe, v.modele_voucher], [chauffeur.id, "sur_place", true, ""]);
    const r = await creer(c);
    assert.equal(r.ok, true, r.motif);
    const [resa] = resas(r.dossier.id);
    assert.deepEqual([resa.partenaire_id, resa.paye_sur_place], [chauffeur.id, true]);
    assert.ok(!(resa.details || {}).modele_voucher);
  } finally {
    E.changerEntite(SECRET, { naviguer: false });
  }
});

test("un service à plusieurs tarifs garde le partenaire et le net de chaque ligne ; une décision explicite s'impose", () => {
  const lignes = [{ id: "l1", kind: "ligne", prestation_id: "p1", partenaire_id: "a", net: 10 }, { id: "l2", kind: "ligne", prestation_id: "p2", partenaire_id: "b", net: 20 }];
  const v = K.valeursService({ offre: null }, { partenaires: [], prestations: [] });
  assert.deepEqual(K.appliquerAuxLignes(lignes, v).map((l) => [l.partenaire_id, l.net]), [["a", 10], ["b", 20]]);
  const decide = K.valeursService({ offre: null, partenaire_id: "a" }, { partenaires: [], prestations: [] });
  assert.deepEqual(K.appliquerAuxLignes(lignes, decide).map((l) => [l.partenaire_id, l.net]), [["a", 10], ["a", undefined]]);
});

test("deux allers-retours : retirer le premier retour ne déplace pas les choix du second ; une paire proposée n'est pas doublée", () => {
  const svc = (de, vers) => ({ offre: null, texte: `${de} ${vers}`, lieu_pickup: de, vers, adultes: 2, prix: 1000 });
  const c = { id: "carte-deux", statut: "proposee", donnees: { services: [svc("Pier A", "Resort"), svc("Pier B", "Resort")] } };
  const racine = document.createElement("div");
  const dessiner = () => {
    const vu = D.donneesDossier(c, c.donnees);
    racine.replaceChildren(...vu.services.map((s, i) => D.blocService(c, i, s, { services: vu.services, devise: "THB", redessiner: dessiner })));
  };
  dessiner();
  const choisirSens = (i, v) => {
    const x = racine.querySelectorAll('select[data-decision="sens"]')[i];
    x.value = v;
    x.dispatchEvent({ type: "change" });
  };
  choisirSens(0, "aller_retour");
  choisirSens(1, "aller_retour");
  const date = racine.querySelector("#d-carte-deux-3-date");
  date.value = "2027-02-02";
  date.dispatchEvent({ type: "change" });
  choisirSens(0, "aller_simple");
  const vu = D.donneesDossier(c, c.donnees);
  assert.deepEqual(vu.services.slice(2).map((s) => [s.lieu_pickup, s.date]), [["Resort", "2027-02-02"]]);
  D.oublierChoix(c);

  const paire = { id: "carte-paire", statut: "proposee", donnees: { services: [{ ...svc("Pier", "Resort"), sens: "aller_retour" }, { ...svc("Resort", "Pier"), sens: "aller_retour" }] } };
  const bloc = document.createElement("div");
  const redessiner = () => {
    const x = D.donneesDossier(paire, paire.donnees);
    bloc.replaceChildren(...x.services.map((s, i) => D.blocService(paire, i, s, { services: x.services, devise: "THB", redessiner })));
  };
  redessiner();
  for (const v of ["aller_simple", "aller_retour"]) {
    const x = bloc.querySelector('select[data-decision="sens"]');
    x.value = v;
    x.dispatchEvent({ type: "change" });
  }
  assert.equal(D.donneesDossier(paire, paire.donnees).services.length, 2);
});

test("agence de voyages (sur mesure) : ni voucher ni sens de trajet, ni sur la carte ni sur la réservation", async () => {
  const AGENCE = E.etat.brut.entites.find((e) => e.slug === "agence").id;
  const hors = V.contexteDecisions(AGENCE);
  assert.equal(hors.sur_mesure, true);
  const v = K.valeursService({ offre: null, lieu_pickup: "Pier", vers: "Resort" }, hors);
  assert.deepEqual([v.modele_voucher, v.sens, v.sens_possibles], ["", "", []]);
  assert.equal(V.contexteDecisions(SECRET).sur_mesure, false);
  E.changerEntite(AGENCE, { naviguer: false });
  try {
    assert.equal(V.contexteDecisions().sur_mesure, true);
    const c = await carte([service({ texte: "Private transfer", activite: false, lieu_pickup: "Pier Exemple", vers: "Resort Exemple", sens: "retour_depart", programme_trajet: "Visit", modele_voucher: "bateau" })], { ...ctx(), reglages: E.reglages() });
    const s = c.donnees.services[0];
    assert.deepEqual([s.sens, s.modele_voucher, s.programme_trajet], [undefined, undefined, undefined]);
  } finally {
    E.changerEntite(SECRET, { naviguer: false });
  }
});
