// Agent de l'onglet « Assistant » : les trois cartes de groupe (migration 270, 06.12.2026) : proposer_annulation (plusieurs services d'un dossier
// d'un coup), proposer_avis_meteo (prévenir ceux qui partent en bateau un jour donné) et proposer_rappels (qui part demain). Lecture seule côté
// fonction : l'outil rend une carte, rien n'est écrit. Données inventées, aucun appel réseau.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { OUTILS, OUTILS_GROUPES, OUTILS_GROUPES_UNIFIES, OUTILS_PROPOSITION, collecterInternes, executer, memoDepuis, normaliserEntree, outilsDuContexte, outilsPour, refDe } from "../supabase/functions/agent/outils.js";
import { CRITERE_BATEAU, GENRES_GROUPES, NOMS_OUTILS_GROUPES, SERVICES_METEO_MAX, choisirServices, dateDuJour, modeTrajet, serviceEnBateau } from "../supabase/functions/agent/groupes.js";
import { modeTrajet as modeTrajetEcran } from "../src/gestion/js/operations-calc.mjs";
import { modeUnifie } from "../supabase/functions/agent/unifie.js";
import { consignes } from "../supabase/functions/agent/prompt.js";
import { outilsWhatsapp } from "../supabase/functions/whatsapp/proposer.js";

const { NOMS_OUTILS_CORRECTIONS } = await import("../supabase/functions/agent/corrections.js");
const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const u = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const SECRET = { id: u(100), slug: "secret", nom: "Secret Exemple", organisation_id: u(1) };
const TAXI = { id: u(200), slug: "taxi", nom: "Taxi Exemple", organisation_id: u(1) };
const ECRIRE = ["dossiers.lire", "dossiers.ecrire"];
// Le mode unifié demande aussi « partenaires.lire » dans l'autre entreprise (unifie.js, DROITS_UNIFIE).
const ECRIRE_U = [...ECRIRE, "partenaires.lire"];
const AUJOURDHUI = "2026-12-06";
const JOUR = "2026-12-07";

// ---- Un dossier de trois services ------------------------------------------------------------------------------------------------------
const CLIENT = { id: u(10), prenom: "Claire", nom: "Martin", telephone: "+41 79 000 00 00", entite_id: SECRET.id };
const D1 = { id: u(20), ref: "2026-0142", client_id: CLIENT.id, date_depart: "2026-12-05", date_retour: "2026-12-12", annule: false, entite_id: SECRET.id };
const res = (n, o = {}) => ({ id: u(n), dossier_id: D1.id, libelle: `Service ${n}`, date_service: JOUR, heure_pickup: "08:00", lieu_pickup: "Hotel Exemple", personnes: { adultes: 2 }, statut: "confirme", montant_vente: 4321, partenaire_id: u(900), entite_id: SECRET.id, ...o });
const R1 = res(31, { libelle: "Koh Rok", heure_pickup: "07:30" });
const R2 = res(32, { libelle: "Transfert aéroport", date_service: "2026-12-12", heure_pickup: "10:00" });
const R3 = res(33, { libelle: "Koh Ngai", date_service: "2026-12-08", heure_pickup: "08:30" });
const autre = { ...res(34, { libelle: "Service d'un autre dossier" }), dossier_id: u(21) };
const donneesBase = { clients: [CLIENT], dossiers: [D1], reservations: [R1, R2, R3, autre], prestations: [], trajets: [], partenaires: [{ id: u(900), nom: "Blue Ocean Speedboat", actif: true, regles: { points_embarquement: ["Pier 1"] }, entite_id: SECRET.id }] };
const ctxDe = (o = {}) => {
  const donnees = { ...donneesBase, ...(o.donnees || {}) };
  const { donnees: _, ...reste } = o;
  return { permissions: ECRIRE, reglages: { fonctionnement: "excursions" }, aujourdhui: AUJOURDHUI, entiteId: SECRET.id, charger: async (t) => donnees[t] || [], ...reste };
};
const unifie = (permSecret = ECRIRE_U, permTaxi = ECRIRE_U, active = SECRET, autreE = TAXI) => ({ permissions: permSecret, ...modeUnifie({ active, autre: autreE, permissions: permSecret, permissionsAutre: permTaxi, reglagesAutre: { agent_ia: true }, interrupteur: "1" }) });
const memoNeuf = () => memoDepuis([]);
const annulation = (ctx, e = {}) => executer("proposer_annulation", { titre: "Annulation Koh Rok", dossier: refDe("D", D1.id), services: [], raison: "Le client annule", ...e }, ctx, memoNeuf());
const meteo = (ctx, e = {}) => executer("proposer_avis_meteo", { titre: "Avis météo", date: "", raison: "Tempête annoncée", ...e }, ctx, memoNeuf());
const rappels = (ctx, e = {}) => executer("proposer_rappels", { titre: "Rappels", date: "", ...e }, ctx, memoNeuf());
const TEL = /\+\d|79 000|\d{2} \d{2} \d{2}/;

// ---- Annulation -----------------------------------------------------------------------------------------------------------------------

test("annulation : un dossier à trois services, liste vide = tous les services actifs, une seule carte", async () => {
  const r = await annulation(ctxDe());
  assert.equal(r.erreur, undefined);
  assert.equal(r.carte.genre, "annulation");
  assert.deepEqual(r.carte.donnees, {
    dossier_id: D1.id,
    dossier_ref: "2026-0142",
    entite_id: SECRET.id,
    client: "Claire Martin",
    reservation_ids: [R1.id, R3.id, R2.id],
    services: [
      { id: R1.id, libelle: "Koh Rok", date: JOUR, heure: "07:30" },
      { id: R3.id, libelle: "Koh Ngai", date: "2026-12-08", heure: "08:30" },
      { id: R2.id, libelle: "Transfert aéroport", date: "2026-12-12", heure: "10:00" },
    ],
    tous: true,
    raison: "Le client annule",
  });
  assert.equal(r.carte.titre, "Annulation Koh Rok");
  assert.equal(r.carte.retour, undefined, "le retour au modèle ne part pas dans la carte gardée");
  assert.deepEqual(r.contenu, { carte_affichee: true, etat: "en attente de validation par la personne", services: ["Koh Rok", "Koh Ngai", "Transfert aéroport"], nombre_services: 3, tous: true });
});

test("annulation : deux services sur trois par leur référence R-… : tous est faux", async () => {
  const r = await annulation(ctxDe(), { services: [refDe("R", R3.id), refDe("R", R1.id), refDe("R", R1.id)] });
  assert.equal(r.erreur, undefined);
  assert.deepEqual(r.carte.donnees.reservation_ids, [R1.id, R3.id], "dans l'ordre des dates, sans doublon");
  assert.equal(r.carte.donnees.tous, false);
  assert.equal(r.contenu.tous, false);
  assert.deepEqual(r.contenu.services, ["Koh Rok", "Koh Ngai"]);
  // Les trois cités un par un : tous, comme la liste vide.
  const trois = await annulation(ctxDe(), { services: [R1, R2, R3].map((x) => refDe("R", x.id)) });
  assert.equal(trois.carte.donnees.tous, true);
});

test("annulation : un service déjà annulé dans la liste est refusé et nommé, jamais ignoré en silence", async () => {
  const deja = { ...R2, statut: "annule" };
  const ctx = ctxDe({ donnees: { reservations: [R1, deja, R3] } });
  const r = await annulation(ctx, { services: [refDe("R", R1.id), refDe("R", deja.id)] });
  assert.equal(r.erreur, true);
  assert.equal(r.contenu.erreur, "deja_annule");
  assert.deepEqual(r.contenu.services, ["Transfert aéroport"]);
  assert.equal(r.carte, undefined);
  // Liste vide : les services déjà annulés ne comptent pas, « tous » = les services encore actifs.
  const tous = await annulation(ctx);
  assert.deepEqual(tous.carte.donnees.reservation_ids, [R1.id, R3.id]);
  assert.equal(tous.carte.donnees.tous, true);
});

test("annulation : aucun service actif, dossier annulé, dossier introuvable, référence d'un autre dossier ou illisible", async () => {
  const toutAnnule = ctxDe({ donnees: { reservations: [R1, R2, R3].map((x) => ({ ...x, statut: "annule" })) } });
  assert.equal((await annulation(toutAnnule)).contenu.erreur, "aucun_service_actif");
  assert.equal((await annulation(toutAnnule, { services: [refDe("R", R1.id)] })).contenu.erreur, "aucun_service_actif");
  const dossierAnnule = ctxDe({ donnees: { dossiers: [{ ...D1, annule: true }] } });
  assert.equal((await annulation(dossierAnnule)).contenu.erreur, "dossier_deja_annule");
  assert.equal((await annulation(ctxDe(), { dossier: "2099-0001" })).contenu.erreur, "dossier_introuvable");
  const etranger = await annulation(ctxDe(), { services: [refDe("R", R1.id), refDe("R", autre.id)] });
  assert.equal(etranger.contenu.erreur, "service_inconnu");
  assert.deepEqual(etranger.contenu.references, [refDe("R", autre.id)]);
  assert.equal(etranger.carte, undefined, "rien n'est proposé à moitié");
  assert.equal((await annulation(ctxDe(), { services: ["Koh Rok"] })).contenu.erreur, "service_inconnu");
  // Par le numéro du dossier aussi.
  assert.equal((await annulation(ctxDe(), { dossier: "2026-0142" })).carte.donnees.dossier_id, D1.id);
});

test("annulation : deux dossiers de même numéro (deux clients du même nom) : plusieurs_dossiers, rien n'est choisi au hasard", async () => {
  const D2 = { ...D1, id: u(22), client_id: u(11) };
  const D3 = { ...D1, id: u(23), client_id: u(12) };
  const ctx = { ...unifie(), charger: async (t) => ({ dossiers: [D2, D3], clients: [CLIENT], reservations: [] })[t] || [] };
  const r = await annulation(ctx, { dossier: "2026-0142" });
  assert.equal(r.erreur, true);
  assert.equal(r.contenu.erreur, "plusieurs_dossiers");
  assert.deepEqual(r.contenu.dossiers.map((d) => d.dossier), [refDe("D", D2.id), refDe("D", D3.id)]);
  assert.equal(r.carte, undefined);
  // Un seul dossier de l'entreprise active : lui, même si l'autre entreprise a le même numéro.
  const dTaxi = { ...D1, id: u(24), entite_id: TAXI.id };
  const ici = { ...unifie(), charger: async (t) => ({ dossiers: [dTaxi, D1], clients: [CLIENT], reservations: [R1, R3] })[t] || [] };
  assert.equal((await annulation(ici, { dossier: "2026-0142" })).carte.donnees.dossier_id, D1.id);
});

test("annulation : en espace unifié, la carte porte son entreprise ; sans « dossiers.ecrire » dans CETTE entreprise, refus", async () => {
  const dT = { ...D1, id: u(25), entite_id: TAXI.id, client_id: null };
  const rT = { ...R1, id: u(35), dossier_id: dT.id, entite_id: TAXI.id };
  const donnees = { dossiers: [D1, dT], clients: [CLIENT], reservations: [R1, R3, rT] };
  const charger = async (t) => donnees[t] || [];
  const ok = await annulation({ ...unifie(), charger }, { dossier: refDe("D", dT.id) });
  assert.equal(ok.carte.donnees.entreprise, "taxi");
  assert.equal(ok.carte.donnees.entite_id, TAXI.id);
  assert.equal(ok.carte.donnees.client, "");
  assert.equal((await annulation({ ...unifie(), charger }, { dossier: refDe("D", D1.id) })).carte.donnees.entreprise, "secret");
  // Droit d'écriture retiré dans Taxi : refusé pour un dossier de Taxi seulement.
  const lectureTaxi = { permissions: ECRIRE, entites: unifie().entites, permissionsPar: { [SECRET.id]: ECRIRE, [TAXI.id]: ["dossiers.lire"] }, charger };
  const refus = await annulation(lectureTaxi, { dossier: refDe("D", dT.id) });
  assert.equal(refus.contenu.erreur, "outil_non_permis");
  assert.equal(refus.carte, undefined);
  assert.equal((await annulation(lectureTaxi, { dossier: refDe("D", D1.id) })).carte.genre, "annulation");
});

test("annulation : ni montant, ni net, ni téléphone, ni partenaire, ni pour le modèle ni dans la carte", async () => {
  const r = await annulation(ctxDe());
  const tout = JSON.stringify({ contenu: r.contenu, carte: r.carte });
  assert.doesNotMatch(tout, /4321|montant|prix|net|commission|marge|Blue Ocean|partenaire|telephone|\+41/i);
  assert.equal(collecterInternes(r.contenu).size, 0);
  assert.doesNotMatch(JSON.stringify(r.carte.donnees), TEL);
  // Les erreurs non plus.
  const e = await annulation(ctxDe(), { services: [refDe("R", autre.id)] });
  assert.doesNotMatch(JSON.stringify(e.contenu), /4321|Blue Ocean|\+41/);
});

test("annulation : choisirServices (pure) garde l'ordre des dates et dit lesquels sont déjà annulés", () => {
  const l = [R2, { ...R3, statut: "annule" }, R1];
  assert.deepEqual(choisirServices(l, []).visees.map((r) => r.id), [R1.id, R2.id]);
  assert.equal(choisirServices(l, []).tous, true);
  assert.equal(choisirServices(l, [refDe("R", R1.id)]).tous, false);
  assert.deepEqual(choisirServices(l, [refDe("R", R3.id), refDe("R", R1.id)]).services, ["Koh Ngai"]);
  assert.equal(choisirServices([], []).erreur, "aucun_service_actif");
});

// ---- Avis météo : les données d'un jour ----------------------------------------------------------------------------------------------

const P = (n, famille, groupe, libelle = `Prestation ${n}`) => ({ id: u(n), famille, groupe, libelle, actif: true, entite_id: SECRET.id });
const PRESTATIONS = [
  P(401, "excursion", "4 Islands", "4 îles en speedboat"),
  P(402, "transfert", "Airport", "Speedboat to Phi Phi (le mot est dans le libellé seulement)"),
  P(403, "activite", "Snorkeling", "Boat trip snorkeling"),
  P(404, "excursion", "Private Taxi", "Excursion en taxi privé"),
  P(405, "transfert", "Speedboat", "Aller Lanta"),
  P(406, "location", "Scooter"),
  P(407, "frais", "Parc"),
  P(408, "excursion", "Minivan tours"),
  P(409, "option", "Lunch"),
];
const T = (n, mode) => ({ id: u(n), de: "A", vers: "B", mode, actif: true, entite_id: SECRET.id });
const TRAJETS = [T(501, "Speedboat"), T(502, "Minivan"), T(503, "Shared van + speedboat"), T(504, ""), T(505, "Ferry")];
const CLIENTS = [
  { id: u(10), prenom: "Claire", nom: "Martin", telephone: "+41 79 000 00 00", entite_id: SECRET.id },
  { id: u(11), prenom: "Paul", nom: "Durand", telephone: "", entite_id: SECRET.id },
  { id: u(12), prenom: "Rose", nom: "Blanc", telephone: "+33 6 12 34 56 78", entite_id: SECRET.id },
];
const DOS = [
  { id: u(21), ref: "2026-0201", client_id: u(10), annule: false, entite_id: SECRET.id },
  { id: u(22), ref: "2026-0202", client_id: u(11), annule: false, entite_id: SECRET.id },
  { id: u(23), ref: "2026-0203", client_id: u(12), annule: true, entite_id: SECRET.id },
  { id: u(24), ref: "2026-0204", client_id: u(12), annule: false, entite_id: SECRET.id },
];
const S = (n, dossier, o = {}) => ({ id: u(n), dossier_id: u(dossier), prestation_id: null, trajet_id: null, libelle: `Sortie ${n}`, date_service: JOUR, heure_pickup: "08:00", statut: "confirme", entite_id: SECRET.id, partenaire_id: u(900), montant_vente: 9999, ...o });
const SERVICES = [
  S(601, 21, { prestation_id: u(401), heure_pickup: "08:30" }), // excursion : oui
  S(602, 21, { prestation_id: u(402), libelle: "Speedboat vers Phi Phi" }), // transfert « Airport » : non, même avec « speedboat » dans les libellés
  S(603, 22, { prestation_id: u(403), libelle: "Boat trip" }), // activité : non
  S(604, 22, { libelle: "Bateau pour Koh Rok", heure_pickup: "09:15" }), // hors catalogue : inconnu, malgré « Bateau »
  S(605, 22, { trajet_id: u(501), heure_pickup: "09:00" }), // trajet bateau : oui (Paul, sans numéro)
  S(606, 22, { trajet_id: u(502) }), // route : non
  S(607, 21, { trajet_id: u(503), heure_pickup: "07:30" }), // mixte : oui
  S(608, 24, { prestation_id: u(402), details: { modele_voucher: "billet" }, heure_pickup: "10:00" }), // modèle choisi : oui, devant la prestation
  S(609, 21, { prestation_id: u(401), modele_voucher: "aucun" }), // « aucun » : non
  S(610, 21, { prestation_id: u(401), statut: "annule" }), // annulé : exclu
  S(611, 23, { prestation_id: u(401) }), // dossier annulé : exclu
  S(612, 24, { trajet_id: u(504) }), // mode du trajet illisible : inconnu
  S(613, 24, { prestation_id: u(405), heure_pickup: "11:00" }), // transfert dont le groupe est Speedboat : oui
  S(614, 24, { prestation_id: u(404) }), // excursion en taxi : non
  S(615, 24, { prestation_id: u(401), date_service: "2026-12-08" }), // un autre jour
  S(616, 24, { prestation_id: u(409) }), // famille « option » : inconnu, jamais pris
  S(617, 24, { trajet_id: u(505), heure_pickup: "" }), // ferry, sans heure : oui, en dernier
];
const donneesJour = { reservations: SERVICES, dossiers: DOS, clients: CLIENTS, prestations: PRESTATIONS, trajets: TRAJETS, partenaires: donneesBase.partenaires };

test("météo : bateaux, transferts et activités mélangés ; seul le catalogue décide, triés par heure", async () => {
  const r = await meteo(ctxDe({ donnees: donneesJour }));
  assert.equal(r.erreur, undefined, JSON.stringify(r.contenu));
  assert.equal(r.carte.genre, "meteo");
  const d = r.carte.donnees;
  assert.equal(d.date, JOUR, "demain par défaut");
  assert.equal(d.entite_id, SECRET.id);
  assert.equal(d.raison, "Tempête annoncée");
  assert.equal(d.critere, CRITERE_BATEAU);
  assert.deepEqual(d.services.map((s) => s.reservation_id), [u(607), u(601), u(605), u(608), u(613), u(617)], "par heure, sans heure en dernier");
  assert.deepEqual(d.services[2], { reservation_id: u(605), dossier_id: u(22), libelle: "Sortie 605", heure: "09:00", client: "Paul Durand", a_numero: false });
  assert.equal(d.services[0].client, "Claire Martin");
  assert.equal(d.services[0].a_numero, true);
  assert.deepEqual(d.exclus, { sans_numero: 1, inconnus: 4 }, "Paul n'a pas de numéro ; hors catalogue, trajet illisible, option et transfert sans mot de bateau ni de route : inconnus");
  assert.deepEqual(Object.keys(d).sort(), ["critere", "date", "entite_id", "exclus", "raison", "services"]);
  assert.deepEqual(Object.keys(d.services[0]).sort(), ["a_numero", "client", "dossier_id", "heure", "libelle", "reservation_id"]);
  assert.deepEqual(r.contenu, { carte_affichee: true, etat: "en attente de validation par la personne", date: JOUR, services: 6, clients: 3, sans_numero: 1, inconnus: 4, critere: CRITERE_BATEAU });
});

test("météo : aucun téléphone, partenaire ni montant dans la carte ni dans ce qui repart chez le modèle", async () => {
  const r = await meteo(ctxDe({ donnees: donneesJour }));
  const tout = JSON.stringify({ contenu: r.contenu, carte: r.carte });
  assert.doesNotMatch(tout, /9999|montant|telephone|\+41|\+33|Blue Ocean|partenaire|commission|marge|\bnet\b/i);
  assert.equal(collecterInternes(r.contenu).size, 0);
});

test("météo : le libellé ne décide jamais ; sans catalogue, c'est « inconnu », même avec un partenaire de bateaux", () => {
  const horsCatalogue = { libelle: "Speedboat to Koh Rok", date_service: JOUR };
  assert.equal(serviceEnBateau(horsCatalogue), "inconnu");
  assert.equal(serviceEnBateau(horsCatalogue, { partenaire: { nom: "Blue Ocean Speedboat", regles: { points_embarquement: ["Pier 1"] } } }), "inconnu", "un partenaire ne suffit pas seul");
  assert.equal(serviceEnBateau({ prestation_id: "p", libelle: "Boat trip" }, { prestation: { famille: "activite", groupe: "Boat", libelle: "Boat trip" } }), "non");
  assert.equal(serviceEnBateau({ prestation_id: "p" }, { prestation: { famille: "transfert", groupe: "Airport", libelle: "Speedboat to Phi Phi" } }), "inconnu", "le groupe, pas le libellé : un groupe qui ne dit ni bateau ni route ne se devine pas");
  assert.equal(serviceEnBateau({ prestation_id: "p" }, { prestation: { famille: "transfert", groupe: "Private Minivan", libelle: "Speedboat to Phi Phi" } }), "non", "un groupe qui dit la route : non");
  assert.equal(serviceEnBateau({ prestation_id: "p" }, {}), "inconnu", "prestation non retrouvée");
});

test("météo : modele_voucher passe devant le trajet et la prestation, dans les deux écritures de la colonne", () => {
  const speed = { prestation_id: "p", trajet_id: "t" };
  const p = { famille: "excursion", groupe: "4 Islands" };
  for (const m of ["billet", "bateau"]) {
    assert.equal(serviceEnBateau({ trajet_id: "t", details: { modele_voucher: m } }, { trajet: { mode: "Minivan" } }), "oui", m);
    assert.equal(serviceEnBateau({ prestation_id: "p", modele_voucher: m }, { prestation: { famille: "transfert", groupe: "Airport" } }), "oui", m);
  }
  for (const m of ["transfert", "activite", "location", "aucun"]) {
    assert.equal(serviceEnBateau({ ...speed, details: { modele_voucher: m } }, { prestation: p, trajet: { mode: "Speedboat" } }), "non", m);
    assert.equal(serviceEnBateau({ prestation_id: "p", modele_voucher: m }, { prestation: p }), "non", m);
  }
  // Un modèle vide ou inconnu laisse le catalogue décider.
  assert.equal(serviceEnBateau({ prestation_id: "p", modele_voucher: "" }, { prestation: p }), "oui");
  assert.equal(serviceEnBateau({ prestation_id: "p", modele_voucher: "autre" }, { prestation: p }), "oui");
});

test("météo : trajet route, bateau, mixte et illisible ; famille et groupe de la prestation", () => {
  const t = (mode) => serviceEnBateau({ trajet_id: "t" }, { trajet: { mode } });
  assert.deepEqual(["Speedboat", "Ferry", "Express boat"].map(t), ["oui", "oui", "oui"]);
  assert.deepEqual(["Minivan", "Shared van", "Bus", "Taxi"].map(t), ["non", "non", "non", "non"]);
  assert.deepEqual(["Shared van + speedboat", "Minivan + ferry"].map(t), ["oui", "oui"]);
  assert.equal(t(""), "inconnu");
  assert.equal(serviceEnBateau({ trajet_id: "t" }, {}), "inconnu", "trajet non retrouvé");
  const p = (famille, groupe) => serviceEnBateau({ prestation_id: "p" }, { prestation: { famille, groupe } });
  assert.equal(p("excursion", "4 Islands"), "oui");
  assert.equal(p("excursion", ""), "oui");
  assert.deepEqual([p("excursion", "Private Taxi"), p("excursion", "Minivan tour"), p("excursion", "Van"), p("activite", "Boat"), p("location", "Boat"), p("frais", "Boat"), p("transfert", "Minivan")], ["non", "non", "non", "non", "non", "non", "non"]);
  assert.deepEqual([p("transfert", "Airport"), p("transfert", "Lanta - Phi Phi"), p("transfert", "Donsak"), p("transfert", "")], ["inconnu", "inconnu", "inconnu", "inconnu"], "un transfert sans mot de bateau ni de route : à vérifier");
  assert.deepEqual([p("transfert", "Speedboat"), p("transfert", "Ferry"), p("transfert", "Bateau"), p("transfert", "Longtail boat")], ["oui", "oui", "oui", "oui"]);
  assert.equal(p("excursion", "Vanilla Island"), "oui", "un mot entier : « Vanilla » n'est pas un van");
  assert.equal(p("option", "Lunch"), "inconnu");
  assert.equal(p("", ""), "inconnu");
});

test("météo : modeTrajet est la recopie exacte de celui de l'écran", () => {
  const modes = ["Speedboat", "Ferry", "Minivan", "Minivan + minivan (departs Krabi Town at 11:30)", "Shared van + speedboat", "Bus", "Taxi", "Longtail", "Catamaran", "Songthaew", "Express boat", "Voiture", "Bateau", "Pick-up", "", "Hélicoptère", "Car", "Cargo ship", "mini bus"];
  for (const mode of modes) assert.equal(modeTrajet({ mode }), modeTrajetEcran({ mode }), mode);
  assert.equal(modeTrajet(null), modeTrajetEcran(null));
  assert.equal(modeTrajet({}), modeTrajetEcran({}));
});

test("météo : aucun bateau ce jour-là : pas de carte, de quoi le dire honnêtement", async () => {
  const seulement = { ...donneesJour, reservations: [SERVICES[1], SERVICES[2], SERVICES[3], SERVICES[5], SERVICES[8], SERVICES[9]] };
  const r = await meteo(ctxDe({ donnees: seulement }));
  assert.ok(!r.erreur, "ce n'est pas une erreur : le modèle doit pouvoir le dire");
  assert.equal(r.carte, undefined);
  assert.equal(r.contenu.aucun_bateau, true);
  assert.equal(r.contenu.date, JOUR);
  assert.equal(r.contenu.services_ce_jour, 5, "le service annulé ne compte pas");
  assert.equal(r.contenu.inconnus, 2, "le transfert sans mot de bateau ni de route est à vérifier, comme l'option");
  assert.equal(r.contenu.critere, CRITERE_BATEAU);
  const vide = await meteo(ctxDe({ donnees: { ...donneesJour, reservations: [] } }));
  assert.deepEqual([vide.contenu.aucun_bateau, vide.contenu.services_ce_jour, vide.contenu.inconnus], [true, 0, 0]);
});

test("météo : un jour donné, aujourd'hui permis, demain par défaut même en fin d'année, date passée ou illisible refusée", async () => {
  const donnees = { ...donneesJour, reservations: [...SERVICES, S(701, 21, { prestation_id: u(401), date_service: "2027-01-01" }), S(702, 21, { prestation_id: u(401), date_service: AUJOURDHUI })] };
  assert.equal((await meteo(ctxDe({ donnees }), { date: "2026-12-08" })).carte.donnees.services.length, 1);
  assert.equal((await meteo(ctxDe({ donnees }), { date: AUJOURDHUI })).carte.donnees.services[0].reservation_id, u(702));
  assert.deepEqual((await meteo(ctxDe({ donnees, aujourdhui: "2026-12-31" }))).carte.donnees.services.map((s) => s.reservation_id), [u(701)]);
  const passee = await meteo(ctxDe({ donnees }), { date: "2026-12-05" });
  assert.equal(passee.erreur, true);
  assert.equal(passee.contenu.erreur, "date_passee");
  assert.equal(passee.carte, undefined);
  for (const date of ["demain", "2026-13-01", "2026-02-30", "07/12/2026"]) assert.equal((await meteo(ctxDe({ donnees }), { date })).contenu.erreur, "date_invalide", date);
  assert.deepEqual(dateDuJour("", "2026-02-28"), { date: "2026-03-01", par_defaut: true });
  assert.equal(dateDuJour("", "").erreur, "date_du_jour_inconnue");
});

test("météo : une entreprise de taxi n'a pas de bateau ; rien n'est lu", async () => {
  let lectures = 0;
  const r = await meteo(ctxDe({ donnees: donneesJour, reglages: { fonctionnement: "taxi" }, servicesDuJour: async () => (lectures++, {}) }));
  assert.equal(r.erreur, true);
  assert.equal(r.contenu.erreur, "taxi_sans_bateau");
  assert.match(r.contenu.conseil, /taxi/i);
  assert.equal(lectures, 0);
  // Une entreprise sur mesure (ZTP) a des bateaux.
  assert.equal((await meteo(ctxDe({ donnees: donneesJour, reglages: { fonctionnement: "sur_mesure" } }))).carte.genre, "meteo");
});

test("météo : en espace unifié, seules les lignes de Secret, même depuis une conversation de Taxi", async () => {
  const taxiLigne = S(801, 21, { prestation_id: u(401), entite_id: TAXI.id });
  const demandes = [];
  const servicesDuJour = async (date, entites) => (demandes.push([date, entites]), { ...donneesJour, reservations: [...SERVICES, taxiLigne] });
  for (const [active, autreE] of [[SECRET, TAXI], [TAXI, SECRET]]) {
    demandes.length = 0;
    const r = await meteo({ ...unifie(ECRIRE_U, ECRIRE_U, active, autreE), reglages: { fonctionnement: active === TAXI ? "taxi" : "excursions" }, aujourdhui: AUJOURDHUI, servicesDuJour, charger: async () => [] });
    assert.equal(r.carte.donnees.entreprise, "secret", active.slug);
    assert.equal(r.carte.donnees.entite_id, SECRET.id);
    assert.deepEqual(demandes, [[JOUR, [SECRET.id]]], "la lecture ne demande que Secret");
    assert.ok(!r.carte.donnees.services.some((s) => s.reservation_id === taxiLigne.id), "la ligne de Taxi est écartée même si la lecture la rend");
    assert.equal(r.carte.donnees.services.length, 6);
  }
  // Pas le droit d'écrire dans Secret : refus (même avec ce droit dans Taxi).
  const sansEcrireSecret = { ...unifie(), permissionsPar: { [SECRET.id]: ["dossiers.lire"], [TAXI.id]: ECRIRE_U } };
  const sans = await meteo({ ...sansEcrireSecret, aujourdhui: AUJOURDHUI, servicesDuJour, charger: async () => [] });
  assert.equal(sans.contenu.erreur, "outil_non_permis");
});

test("météo : la lecture ciblée est bornée à la date et à l'entreprise ; trop de services = refus, jamais une liste coupée", async () => {
  const appels = [];
  const servicesDuJour = async (date, entites) => (appels.push([date, entites]), donneesJour);
  const r = await meteo(ctxDe({ servicesDuJour, charger: async () => { throw new Error("aucune table entière"); } }), { date: "2026-12-09" });
  assert.deepEqual(appels, [["2026-12-09", [SECRET.id]]]);
  assert.ok(!r.erreur, "aucune ligne de ce jour dans ce que la lecture a rendu");
  assert.equal(r.contenu.aucun_bateau, true, "une lecture qui rend d'autres jours n'est pas crue");
  const trop = await meteo(ctxDe({ servicesDuJour: async () => ({ ...donneesJour, limite: true }) }));
  assert.equal(trop.contenu.erreur, "trop_de_services");
  assert.equal(trop.carte, undefined);
});

test("météo : 40 services au plus dans la carte, le reste est dit", async () => {
  const beaucoup = Array.from({ length: 45 }, (_, i) => S(900 + i, 21, { prestation_id: u(401), heure_pickup: `${String(6 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}` }));
  const r = await meteo(ctxDe({ donnees: { ...donneesJour, reservations: beaucoup } }));
  assert.equal(r.carte.donnees.services.length, SERVICES_METEO_MAX);
  assert.equal(r.carte.donnees.exclus.au_dela, 5);
  assert.equal(r.contenu.au_dela, 5);
  assert.equal(r.contenu.services, 40);
  const heures = r.carte.donnees.services.map((s) => s.heure);
  assert.deepEqual(heures, [...heures].sort());
});

test("météo : un service dont le dossier n'est pas lu n'est jamais pris", async () => {
  const r = await meteo(ctxDe({ donnees: { ...donneesJour, dossiers: DOS.filter((d) => d.id !== u(21)) } }));
  assert.ok(!r.carte.donnees.services.some((s) => [u(601), u(607)].includes(s.reservation_id)));
  assert.equal(r.carte.donnees.exclus.inconnus >= 3, true);
});

// ---- Rappels ---------------------------------------------------------------------------------------------------------------------------

test("rappels : la date seule (demain par défaut), rien d'autre n'est lu, date passée refusée", async () => {
  const sansLecture = ctxDe({ charger: async () => { throw new Error("rien à lire"); }, dossierPour: async () => { throw new Error("rien à lire"); } });
  const r = await rappels(sansLecture, { titre: "Qui part demain ?" });
  assert.equal(r.erreur, undefined);
  assert.deepEqual(r.carte, { genre: "rappels", titre: "Qui part demain ?", donnees: { date: JOUR } });
  assert.deepEqual(r.contenu, { carte_affichee: true, etat: "en attente de validation par la personne", date: JOUR });
  assert.deepEqual((await rappels(sansLecture, { date: "2026-12-20" })).carte.donnees, { date: "2026-12-20" });
  assert.equal((await rappels(sansLecture, { date: AUJOURDHUI })).carte.donnees.date, AUJOURDHUI);
  const passee = await rappels(sansLecture, { date: "2026-12-05" });
  assert.equal(passee.erreur, true);
  assert.equal(passee.contenu.erreur, "date_passee");
  assert.equal(passee.carte, undefined);
  assert.equal((await rappels(sansLecture, { date: "bientôt" })).contenu.erreur, "date_invalide");
  assert.equal((await rappels(ctxDe({ aujourdhui: "2026-12-31" }), {})).carte.donnees.date, "2027-01-01");
  assert.equal((await rappels(sansLecture, { titre: "" })).carte.titre, `Rappels du ${JOUR}`);
});

// ---- Droits, listes d'outils, entrées --------------------------------------------------------------------------------------------------

test("droits : sans « dossiers.ecrire », les trois outils ne sont ni proposés ni exécutés ; avec, ils s'ajoutent après la liste de base", async () => {
  const noms = (l) => l.map((o) => o.name);
  for (const droits of [[], ["dossiers.lire"], ["dossiers.lire", "partenaires.lire", "partenaires.nets"]]) {
    assert.ok(!outilsPour(droits).some((o) => NOMS_OUTILS_GROUPES.includes(o.name)), droits.join());
    if (!droits.includes("partenaires.lire")) assert.deepEqual(outilsPour(droits), OUTILS, droits.join());
    assert.ok(!outilsPour(droits, { unifie: true }).some((o) => NOMS_OUTILS_GROUPES.includes(o.name)));
    assert.ok(!noms(outilsDuContexte({ permissions: droits })).some((n) => NOMS_OUTILS_GROUPES.includes(n)));
    for (const nom of NOMS_OUTILS_GROUPES) {
      const r = await executer(nom, nom === "proposer_annulation" ? { titre: "", dossier: refDe("D", D1.id), services: [], raison: "" } : { titre: "", date: "", raison: "" }, ctxDe({ permissions: droits }), memoNeuf());
      assert.equal(r.erreur, true, nom);
      assert.equal(r.contenu.erreur, "outil_non_permis", nom);
    }
  }
  assert.deepEqual(noms(outilsPour(["dossiers.ecrire"])), [...noms(OUTILS), ...NOMS_OUTILS_GROUPES, ...NOMS_OUTILS_CORRECTIONS]);
  assert.deepEqual(noms(outilsDuContexte({ permissions: ECRIRE })), [...noms(OUTILS), ...NOMS_OUTILS_GROUPES, ...NOMS_OUTILS_CORRECTIONS]);
  // Avant les autres outils qui s'ajoutent (vouchers, WhatsApp, mémoire).
  assert.deepEqual(noms(outilsPour(["dossiers.ecrire"], { vouchers: true, whatsapp: true, memoire: true })).slice(OUTILS.length, OUTILS.length + 3), NOMS_OUTILS_GROUPES);
  assert.equal(noms(outilsPour(["dossiers.ecrire"], { memoire: true })).at(-1), "retenir");
  // Espace unifié : le droit tenu dans l'une des deux entreprises suffit pour proposer ; l'écriture se contrôle ensuite par entreprise.
  assert.deepEqual(noms(outilsDuContexte(unifie(["dossiers.lire"], ECRIRE_U))).slice(-6), [...NOMS_OUTILS_GROUPES, ...NOMS_OUTILS_CORRECTIONS]);
  assert.match(outilsDuContexte(unifie()).find((o) => o.name === "proposer_avis_meteo").description, /Secret seulement/);
  assert.match(outilsPour(ECRIRE, { unifie: true }).find((o) => o.name === "proposer_annulation").description, /Secret ou de Taxi/);
  assert.equal(OUTILS_GROUPES_UNIFIES.length, 3);
});

test("listes : OUTILS, ses instantanés et la boîte WhatsApp ne changent pas ; les trois outils sont des propositions", () => {
  for (const nom of NOMS_OUTILS_GROUPES) {
    assert.ok(!OUTILS.some((o) => o.name === nom), `${nom} : hors de OUTILS (instantané L5, outilsPour par droit)`);
    assert.ok(OUTILS_PROPOSITION.includes(nom), nom);
    assert.ok(OUTILS_GROUPES.some((o) => o.name === nom));
    for (const unifieOuPas of [false, true]) assert.ok(!outilsWhatsapp({ unifie: unifieOuPas }).some((o) => o.name === nom), `${nom} : pas dans la boîte WhatsApp`);
  }
  assert.deepEqual(GENRES_GROUPES, ["annulation", "meteo", "rappels"]);
  const migration = lire("docs/gestion/migration-270-annulation-groupee.sql");
  for (const g of GENRES_GROUPES) assert.match(migration, new RegExp(`'${g}'`));
});

test("schémas : champs fermés et tous requis, vides acceptés, valeur de mauvais type refusée", () => {
  for (const o of OUTILS_GROUPES) {
    assert.equal(o.input_schema.additionalProperties, false, o.name);
    assert.deepEqual(o.input_schema.required, Object.keys(o.input_schema.properties), o.name);
    assert.doesNotMatch(o.description, /\bmarges?\b|commission/i, o.name);
  }
  assert.deepEqual(normaliserEntree("proposer_rappels", {}), { titre: "", date: "" });
  assert.deepEqual(normaliserEntree("proposer_avis_meteo", { date: "2026-12-07", extra: 1 }), { titre: "", date: "2026-12-07", raison: "" });
  assert.deepEqual(normaliserEntree("proposer_annulation", { dossier: "D-12345678" }), { titre: "", dossier: "D-12345678", services: [], raison: "" });
  assert.equal(normaliserEntree("proposer_annulation", { dossier: "D-12345678", services: "R-12345678" }), null);
  assert.equal(normaliserEntree("proposer_annulation", { dossier: "D-12345678", services: Array.from({ length: 13 }, () => "R-12345678") }), null);
  assert.equal(normaliserEntree("proposer_rappels", { date: 20261207 }), null);
  assert.equal(normaliserEntree("proposer_avis_meteo", null), null);
});

test("entrée invalide : refus clair, rien n'est lu", async () => {
  const r = await executer("proposer_annulation", { dossier: "D-12345678", services: "R-12345678" }, ctxDe({ charger: async () => { throw new Error("rien à lire"); } }), memoNeuf());
  assert.equal(r.contenu.erreur, "entree_invalide");
});

test("consigne : une ligne dans « Actions » seulement quand les cartes sont proposées ; le reste du texte ne change pas", () => {
  const base = { entreprise: "Secret Exemple", reglages: { fonctionnement: "excursions" }, prenomEquipe: "Nani" };
  const sans = consignes(base);
  const avec = consignes({ ...base, groupes: true });
  assert.equal(consignes({ ...base, groupes: false }), sans);
  assert.doesNotMatch(sans, /proposer_annulation|proposer_avis_meteo|proposer_rappels/);
  assert.match(avec, /proposer_annulation, UNE carte[\s\S]*pas une proposer_modification par service/);
  assert.match(avec, /proposer_avis_meteo/);
  assert.match(avec, /proposer_rappels/);
  assert.equal(avec.replace(/\n- Annuler un ou plusieurs services[^\n]*/, "").replace(/\n- Ce qui est déjà créé se corrige[^\n]*/, ""), sans, "deux lignes ajoutées : l'annulation groupée et la correction (lot D)");
});

test("le contrôle de la réponse au client n'est pas touché : une carte de groupe n'ajoute aucun montant ni nom interne à la mémoire de l'échange", async () => {
  const memo = memoDepuis([], { prestataires: ["Blue Ocean Speedboat"], entreprise: "Secret Exemple" });
  const avant = { internes: [...memo.internes], prix: [...memo.prix], heures: [...memo.heures], refs: [...memo.refs], prestataires: [...memo.prestataires] };
  await executer("proposer_annulation", { titre: "", dossier: refDe("D", D1.id), services: [], raison: "" }, ctxDe(), memo);
  await executer("proposer_avis_meteo", { titre: "", date: "", raison: "" }, ctxDe({ donnees: donneesJour }), memo);
  await executer("proposer_rappels", { titre: "", date: "" }, ctxDe(), memo);
  assert.deepEqual({ internes: [...memo.internes], prix: [...memo.prix], heures: [...memo.heures], refs: [...memo.refs], prestataires: [...memo.prestataires] }, avant);
  assert.equal(memo.prixCarte.length, 0, "ces cartes n'ont pas de prix");
});

test("un outil de groupe appelé par la boucle sans être dans la liste passée (boîte WhatsApp) est refusé", () => {
  const boucle = lire("supabase/functions/agent/boucle.js");
  assert.match(boucle, /\(outils && !outils\.some\(\(o\) => o\.name === b\.name\)\)/);
});

// ---- Fonction (index.ts) et copie de l'écran -------------------------------------------------------------------------------------------

test("index.ts : lecture ciblée avec la session, bornée au jour, sans montant ni partenaire ; colonne modele_voucher ; consigne reliée", () => {
  const f = lire("supabase/functions/agent/index.ts");
  assert.match(f, /remarques_voucher:details->>remarques, modele_voucher:details->>modele_voucher",/);
  const bloc = f.slice(f.indexOf("const servicesDuJour = async"), f.indexOf("// ---- Boîte WhatsApp (PR A, migration 67)"));
  assert.match(bloc, /\.in\("entite_id", ids\)\.eq\("date_service", date\)\.neq\("statut", "annule"\)/);
  assert.match(bloc, /\.limit\(300\)/);
  assert.match(bloc, /idsEntites\.includes\(x\)/);
  assert.doesNotMatch(bloc, /admin\.|montant|partenaire_id|net_|commission/);
  assert.match(f, /servicesDuJour, entiteId, vouchers, aujourdhui, reglages,/);
  assert.match(f, /unifie: entreprisesUnifiees, groupes: droits\.includes\("dossiers\.ecrire"\), vouchers: avecVouchers,/);
});

test("la copie de l'écran est identique à la logique de la fonction", () => {
  assert.equal(lire("src/gestion/js/agent-groupes.mjs"), lire("supabase/functions/agent/groupes.js"), "cp supabase/functions/agent/groupes.js src/gestion/js/agent-groupes.mjs");
  assert.doesNotMatch(lire("supabase/functions/agent/groupes.js"), /^\s*import\s/m, "logique pure, sans dépendance");
});
