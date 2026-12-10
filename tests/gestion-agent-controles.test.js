// Les contrôles automatiques d'une carte de l'Assistant (controles.js), la carte retenue pour correction (retenue.js) et la relecture par un
// second modèle (relecture.js), sur la démo, avec un faux modèle. Données inventées : aucun client, hôtel ni partenaire réel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { executer, refDe, memoDepuis, outilsDuContexte } = await import("../supabase/functions/agent/outils.js");
const { tempsSimule } = await import("../supabase/functions/agent/planifier.js");
const { tourner } = await import("../supabase/functions/agent/boucle.js");
const { simulateurDe } = await import("../supabase/functions/agent/simulation.js");
const { controler } = await import("../supabase/functions/agent/controles.js");
const { relire, requete, aRelire, sourceDeLEchange, MODELE_RELECTURE_DEFAUT } = await import("../supabase/functions/agent/relecture.js");
const { remplace } = await import("../supabase/functions/agent/retenue.js");
const { consignes, ligneJournal } = await import("../supabase/functions/agent/prompt.js");
const { texteControle } = await import("../src/gestion/js/agent-controles-textes.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

E.changerEntite(E.etat.brut.entites.find((e) => e.slug === "excursions").id, { naviguer: false });
const partenaire = (nom, o = {}) => E.inserer("partenaires", { nom, categorie: "Land transfers and taxis", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true, ...o });
const chauffeur = await partenaire("Mr Cocotier", { regles: { mode_reglement: "sur_place" } });
const bateaux = await partenaire("Bateaux Exemple", { categorie: "Excursions bateaux" });
const prestation = (famille, libelle, o = {}) => E.inserer("prestations", { famille, groupe: "", libelle, libelle_en: libelle, prix_vente: 1500, unite: "pp", actif: true, ...o });
const bateau = await prestation("excursion", "4 Islands by longtail boat", { partenaire_id: bateaux.id });
const vieilleVille = await prestation("excursion", "Old Town Tour", { partenaire_id: bateaux.id });
const transfert = await prestation("transfert", "Ao Nang", { groupe: "Private Taxi", prix_vente: 2500, unite: "veh" });
const client = await E.inserer("clients", { civilite: "", prenom: "Camille", nom: "Dupont-Exemple", adresse: "Resort Exemple", telephone: "+41790000042", email: "", notes: "" });

const charger = async (n) => E.etat.db[n] || [];
const simuler = simulateurDe({ charger, reglagesDe: (id) => E.etat.brut.reglages[id], entiteId: E.etat.entiteId });
const CAS = "Please book a full day tour with Mr Cocotier on 27.12, 09h to 16h, pickup and drop-off at Resort Exemple, 6900 THB, 2 adults";
const ctx = (o = {}) => ({ charger, reglages: E.reglages(), simule: tempsSimule, permissions: ["partenaires.lire", "dossiers.ecrire"], controles: true, simuler, demandePersonne: CAS, ...o });
const memo = (textes = [CAS]) => memoDepuis([{ role: "user", content: textes.map((t) => ({ type: "text", text: t })) }], { signer: false, prestataires: [], entreprise: "Test", prenoms: [] });
const service = (o = {}) => ({ texte: "Full day tour, 09h-16h", ref: "", date: "2026-12-27", heure_pickup: "09:00", lieu_pickup: "Resort Exemple", de: "", vers: "", adultes: 2, enfants: 0, sieges: 0, sieges_bebe: 0, sans_siege: false, bagages: 0, prix_saisi: "6900", vol: "", remarque_voucher: "", note_interne: "", activite: false, options: [], partenaire: "", ...o });
let n = 0;
const dossier = (services, o = {}) => ({ titre: "Dossier", client_nom: `Cliente Exemple ${++n}`, client_telephone: "", hotel: "Resort Exemple", langue: "en", adultes: 2, enfants: 0, bebes: 0, services, apporteur: "", ...o });
const propose = async (services, o = {}, c = ctx(), m = memo([c.demandePersonne])) => executer("proposer_dossier", dossier(services, o), c, m);
const codes = (r) => (r.contenu.controles || []).map((x) => x.code);
// Le service juste du cas : hors catalogue, activité, chauffeur nommé.
const juste = () => service({ texte: "Full day tour with Mr Cocotier, 09h-16h", activite: true, partenaire: "Mr Cocotier" });

// ---- Les contrôles, un par un ------------------------------------------------------------------------------------------------------
test("contrôle voucher_sans_rapport : le cas du 09.12.2026, un tour par la route sorti en bateau, est signalé avant d'arriver à la personne", async () => {
  const r = await propose([service({ ref: refDe("P", bateau.id), texte: "4 Islands boat tour" })]);
  assert.ok(codes(r).includes("voucher_sans_rapport"), JSON.stringify(r.contenu));
  assert.equal(r.verification.retenir, true);
  assert.ok(r.carte.avertissements.includes("voucher_sans_rapport:bateau"));
  assert.match(texteControle("voucher_sans_rapport", "bateau"), /Boat Tour Voucher/);
  assert.equal(r.contenu.simulation[0].voucher, "sortie en bateau");
  // Une excursion sans mot de bateau, avec un chauffeur de la route nommé : signalée aussi.
  assert.ok(codes(await propose([service({ ref: refDe("P", vieilleVille.id), texte: "Old Town tour" })])).includes("voucher_sans_rapport"));
});

test("contrôle voucher_sans_rapport : un vrai tour en bateau et la carte juste du cas ne signalent rien", async () => {
  const demande = "4 islands tour by longtail on 27.12 for 2, hotel pickup by van at 09:00";
  const r = await propose([service({ ref: refDe("P", bateau.id), texte: "4 islands tour", prix_saisi: "" })], {}, ctx({ demandePersonne: demande }));
  assert.deepEqual(codes(r), [], JSON.stringify(r.contenu.controles));
  const k = await propose([juste()]);
  assert.deepEqual(codes(k), [], JSON.stringify(k.contenu.controles));
  assert.equal(k.contenu.simulation[0].voucher, "activité");
  assert.equal(k.contenu.simulation[0].reglement, "sur place");
  assert.equal(k.contenu.simulation[0].partenaire, "Mr Cocotier");
  assert.equal(k.contenu.simulation[0].montant, 6900);
});

test("contrôle prestataire_non_pose : un chauffeur nommé dans le texte ou la demande, sans partenaire posé", async () => {
  const r = await propose([service({ texte: "Full day tour with Mr Cocotier", activite: true })]);
  assert.deepEqual(codes(r), ["prestataire_non_pose"]);
  assert.match(r.contenu.controles[0].message, /Mr Cocotier/);
  assert.equal(r.verification.retenir, true);
  // Dans la note interne seulement.
  assert.ok(codes(await propose([service({ note_interne: "driver Mr Cocotier", activite: true })], {}, ctx({ demandePersonne: "Full day tour, 09h" }))).includes("prestataire_non_pose"));
  // Une personne inconnue de la liste : dite, mais le modèle ne peut pas la poser.
  const inconnu = await propose([service({ texte: "Full day tour with Khun Inconnu", activite: true })], {}, ctx({ demandePersonne: "Full day tour with Khun Inconnu, 6900 THB" }));
  assert.deepEqual(codes(inconnu), ["prestataire_non_pose"]);
  assert.equal(inconnu.verification.retenir, false);
  // « avec 2 enfants » n'est pas une personne.
  assert.deepEqual(codes(await propose([service({ activite: true })], {}, ctx({ demandePersonne: "Full day tour with 2 children, 09h, 6900" }))), []);
});

test("contrôle prestataire_different : la ligne choisie est d'un autre prestataire que celui nommé", async () => {
  const r = await propose([service({ ref: refDe("P", bateau.id), texte: "4 islands boat tour" })], {}, ctx({ demandePersonne: "4 islands boat with Mr Cocotier, 6900" }));
  assert.ok(codes(r).includes("prestataire_different"), JSON.stringify(r.contenu.controles));
});

test("contrôle pickup_egal_depose : un transfert dont le départ est l'arrivée", async () => {
  const r = await propose([service({ texte: "Private transfer", lieu_pickup: "Resort Exemple", vers: "Resort Exemple", prix_saisi: "" , ref: refDe("P", transfert.id) })], {}, ctx({ demandePersonne: "Private transfer on 27.12" }));
  assert.ok(codes(r).includes("pickup_egal_depose"), JSON.stringify(r.contenu.controles));
  // Une activité a la même adresse aux deux bouts, c'est normal.
  assert.ok(!codes(await propose([juste()])).includes("pickup_egal_depose"));
});

test("contrôle reglement_fiche : une réservation payée chez nous alors que la fiche dit sur place", async () => {
  const carte = { genre: "dossier", donnees: { client: { nom: "Cliente Exemple" }, services: [service()] } };
  const simulation = { services: [{ index: 0, entite_id: E.etat.entiteId, voucher: "activite", sens: "activite", heure_pickup: "09:00", montant: 6900, reglement: "chez_nous", mode_fiche: "sur_place", partenaire_id: chauffeur.id }] };
  const faits = await controler(carte, simulation, ctx({ demandePersonne: "Full day tour" }), memo(["Full day tour"]));
  assert.deepEqual(faits.map((f) => f.code), ["reglement_fiche"]);
  assert.equal(faits[0].retenir, false);
});

test("contrôle prix_vide : dit, et à corriger seulement quand la personne a écrit un montant", async () => {
  const r = await propose([juste(), ].map((s) => ({ ...s, prix_saisi: "" })));
  assert.ok(codes(r).includes("prix_vide"), JSON.stringify(r.contenu.controles));
  assert.equal(r.verification.retenir, true, "la demande donne 6900");
  const sans = await propose([{ ...juste(), prix_saisi: "" }], {}, ctx({ demandePersonne: "Full day tour with Mr Cocotier at 09h" }));
  assert.ok(codes(sans).includes("prix_vide"));
  assert.equal(sans.verification.retenir, false);
});

test("contrôle tour_sans_heure : à corriger quand la demande donne l'heure", async () => {
  const r = await propose([{ ...juste(), heure_pickup: "" }]);
  assert.ok(codes(r).includes("tour_sans_heure"));
  assert.equal(r.verification.retenir, true);
  const sans = await propose([{ ...juste(), heure_pickup: "" }], {}, ctx({ demandePersonne: "Full day tour with Mr Cocotier, 6900" }));
  assert.equal(sans.verification.retenir, false);
});

test("contrôle client_existant : la fiche du même nom est dite ; le même téléphone la fait reprendre sans rien dire", async () => {
  const r = await propose([juste()], { client_nom: "camille Dupont-Exemple" });
  assert.deepEqual(codes(r), ["client_existant"]);
  assert.match(r.contenu.controles[0].message, /\+41790000042/);
  assert.equal(r.verification.retenir, true);
  assert.ok(r.carte.avertissements.includes("client_existant"));
  assert.deepEqual(codes(await propose([juste()], { client_nom: "Dupont-Exemple Camille", client_telephone: "+41 79 000 00 42" })), []);
});

test("contrôles : sans partenaires.lire, aucun nom de partenaire ne part au modèle ; jamais un net", async () => {
  await E.inserer("prestations_nets", { prestation_id: vieilleVille.id, net: 777, net_enfant: null }).catch(() => {});
  const c = ctx({ permissions: ["dossiers.ecrire"] });
  const r = await propose([service({ texte: "Full day tour with Mr Cocotier", activite: true })], {}, c);
  const vu = JSON.stringify([r.contenu.controles, r.contenu.simulation]);
  assert.match(vu, /un partenaire de la liste/);
  assert.doesNotMatch(vu.replaceAll("Full day tour with Mr Cocotier", ""), /Cocotier|Bateaux Exemple|777/);
});

test("contrôles : sans ctx.controles (boîte WhatsApp, essais), proposer_dossier rend exactement ce qu'il rendait", async () => {
  const r = await executer("proposer_dossier", dossier([service({ ref: refDe("P", bateau.id) })]), { charger, reglages: E.reglages(), permissions: ["partenaires.lire"] }, memo());
  assert.ok(r.carte && !r.verification && !r.contenu.controles && !r.contenu.simulation);
});

// ---- L'outil simuler_creation ------------------------------------------------------------------------------------------------------
test("outil simuler_creation : proposé avec un simulateur seulement, même entrée que proposer_dossier, rien n'est créé ni « sourcé »", async () => {
  const noms = outilsDuContexte(ctx()).map((o) => o.name);
  assert.equal(noms.indexOf("simuler_creation"), noms.indexOf("proposer_dossier") - 1);
  const outils = outilsDuContexte(ctx());
  assert.deepEqual(outils.find((o) => o.name === "simuler_creation").input_schema, outils.find((o) => o.name === "proposer_dossier").input_schema);
  assert.ok(!outilsDuContexte({ ...ctx(), simuler: undefined }).some((o) => o.name === "simuler_creation"));
  assert.equal((await executer("simuler_creation", dossier([juste()]), { ...ctx(), simuler: undefined }, memo())).contenu.erreur, "outil_non_permis");
  const avant = E.etat.brut.reservations.length;
  const r = await executer("simuler_creation", dossier([service({ ref: refDe("P", bateau.id), texte: "4 Islands boat tour", heure_pickup: "07:45" })]), ctx(), memo());
  assert.ok(!r.carte && r.contenu.rien_n_est_cree);
  assert.ok(codes(r).includes("voucher_sans_rapport"), "le cas du 09.12 est vu dès la simulation");
  assert.equal(E.etat.brut.reservations.length, avant);
  // Relu dans l'historique, le résultat ne donne ni prix « rendu par un outil » ni heure connue (sinon une réponse au client les reprendrait).
  const relu = memoDepuis([{ role: "assistant", content: [{ type: "tool_use", id: "t", name: "simuler_creation", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: JSON.stringify(r.contenu) }] }], { signer: false, prestataires: [], entreprise: "Test", prenoms: [] });
  assert.deepEqual([...relu.prix], []);
  assert.deepEqual([...relu.heures], []);
});

// ---- La boucle : carte retenue, corrigée, jamais empilée -------------------------------------------------------------------------
const appelOutil = (id, nom, input) => ({ type: "tool_use", id, name: nom, input });
const tourModele = (...contenu) => ({ content: contenu, stop_reason: contenu.some((c) => c.type === "tool_use") ? "tool_use" : "end_turn", usage: { input_tokens: 10, output_tokens: 5 }, model: "claude-opus-5-5" });
const dit = (t) => tourModele({ type: "text", text: t });
// `tours` : les réponses du modèle ; `verdicts` : celles du second modèle (une valeur JSON, une fonction, ou rien).
async function jouer(tours, { verdicts = null, demande = CAS, c = ctx({ demandePersonne: demande }), relecture = verdicts !== null, ...o } = {}) {
  const cartes = [];
  const evenements = [];
  const relus = [];
  const historique = [];
  const appels = [];
  const anthropic = { beta: { messages: {
    stream: () => { const r = tours.shift() || dit("fin"); if (r instanceof Error) throw r; return { async *[Symbol.asyncIterator]() {}, finalMessage: async () => r }; },
    create: async (p) => { relus.push(p); const v = verdicts.length > 1 ? verdicts.shift() : verdicts[0]; if (typeof v === "function") return v(); return { content: [{ type: "text", text: JSON.stringify(v) }], stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 20 }, model: MODELE_RELECTURE_DEFAUT }; },
  } } };
  const messages = [{ role: "user", content: [{ type: "text", text: demande }] }];
  let erreur = null;
  let statut = null;
  try {
    ({ statut } = await tourner({ anthropic, modele: "claude-opus-5-5", systeme: "s", contexte: "c", messages, ctx: c, memo: memo([demande]), garder: async (role, content) => (messages.push({ role, content }), historique.push({ role, content })), garderCarte: async (k) => (cartes.push(k), { id: `k${cartes.length}`, ...k }), envoyer: async (e) => evenements.push(e), appels, ...(relecture ? { relecture: { modele: MODELE_RELECTURE_DEFAUT, ...o.reglagesRelecture } } : {}), ...o.tourner }));
  } catch (err) {
    erreur = err;
  }
  const resultats = historique.filter((m) => m.role === "user").flatMap((m) => m.content).map((b) => JSON.parse(b.content));
  return { cartes, evenements, relus, resultats, appels, erreur, statut };
}
const faux = () => tourModele(appelOutil("a", "proposer_dossier", dossier([service({ ref: refDe("P", bateau.id), texte: "4 Islands boat tour" })], { client_nom: "Cliente Rejeu" })));
const corrige = () => tourModele(appelOutil("b", "proposer_dossier", dossier([juste()], { client_nom: "Cliente Rejeu" })));

test("rejeu du cas : la carte « boat tour » n'est pas montrée, le modèle la refait, une seule carte arrive, avec le bon voucher", async () => {
  const j = await jouer([faux(), corrige(), dit("Dossier prêt, à vérifier.")]);
  assert.equal(j.cartes.length, 1, "aucune carte empilée");
  assert.equal(j.cartes[0].donnees.services[0].partenaire_id, chauffeur.id);
  assert.equal(j.cartes[0].donnees.services[0].activite, true);
  assert.deepEqual(j.cartes[0].avertissements || [], []);
  assert.equal(j.resultats[0].carte_affichee, false);
  assert.ok(j.resultats[0].controles.some((x) => x.code === "voucher_sans_rapport"));
  assert.match(j.resultats[0].consigne, /rappelle le même outil/);
  assert.equal(j.resultats[1].carte_affichee, true);
});

test("carte retenue et jamais refaite : affichée à la fin avec ses points, rien n'est perdu", async () => {
  const j = await jouer([faux(), dit("Je n'ai pas pu corriger.")]);
  assert.equal(j.cartes.length, 1);
  assert.ok(j.cartes[0].avertissements.includes("voucher_sans_rapport:bateau"));
  assert.equal(j.evenements.filter((e) => e.t === "carte").length, 1);
});

test("une carte n'est retenue qu'une fois : sa remplaçante s'affiche même si elle reste fausse", async () => {
  const j = await jouer([faux(), faux(), dit("ok")]);
  assert.equal(j.cartes.length, 1);
  assert.match(j.resultats[1].consigne, /sans refaire la carte/);
});

test("deux dossiers pour deux clients, l'un corrigé : l'autre arrive aussi, aucun n'en efface un autre", async () => {
  const autre = appelOutil("c", "proposer_dossier", dossier([service({ ref: refDe("P", bateau.id), texte: "4 Islands boat tour" })], { client_nom: "Autre Rejeu" }));
  const premiers = faux();
  premiers.content.push(autre);
  const j = await jouer([premiers, corrige(), dit("ok")]);
  assert.deepEqual(j.cartes.map((k) => k.donnees.client.nom).sort(), ["Autre Rejeu", "Cliente Rejeu"]);
});

test("carte retenue : affichée aussi quand l'échange s'arrête (arrêt demandé, panne du modèle, limite de tours)", async () => {
  let lu = 0;
  const arrete = await jouer([faux()], { tourner: { arret: async () => ++lu > 1 } });
  assert.equal(arrete.statut, "arret");
  assert.equal(arrete.cartes.length, 1);
  const panne = await jouer([faux(), new Error("coupure")]);
  assert.match(panne.erreur.message, /coupure/);
  assert.equal(panne.cartes.length, 1);
  const lire = () => tourModele(appelOutil(`l${n++}`, "chercher_catalogue", { recherche: "boat", famille: "tout" }));
  const long = await jouer([faux(), ...Array.from({ length: 20 }, lire)]);
  assert.equal(long.cartes.length, 1);
});

test("carte retenue : plus de retenue quand le temps manque, la carte part tout de suite", async () => {
  const j = await jouer([faux(), dit("ok")], { tourner: { debut: Date.now() - 80_000 } });
  assert.equal(j.resultats[0].carte_affichee, true);
  assert.equal(j.cartes.length, 1);
});

test("carte retenue : seule sa correction la remplace ; dans le doute les deux s'affichent, jamais une carte perdue", () => {
  const s = (o = {}) => ({ date: "2026-12-27", heure_pickup: "09:00", texte: "Full day tour", ...o });
  const d = (nom, services = [s()], o = {}) => ({ genre: "dossier", donnees: { client: { nom, telephone: "", ...o }, services } });
  const r = (dossier_id, service = s()) => ({ genre: "reservation", donnees: { dossier_id, service } });
  assert.equal(remplace(d("Exemple Camille"), d("Camille Exemple")), true);
  assert.equal(remplace(d("Camille Exemple"), d("Camille")), true, "nom complété, même date");
  assert.equal(remplace(d("Camille Autre", [s()], { telephone: "+41 79 000 00 01" }), d("C. A.", [s()], { telephone: "0790000001" })), true);
  assert.equal(remplace(d("Une Autre"), d("Camille Exemple")), false, "un autre client, même seule retenue");
  assert.equal(remplace(r("x"), r("x")), true);
  assert.equal(remplace(r("x", s({ date: "2026-12-29" })), r("x")), false, "un autre jour du même dossier");
  assert.equal(remplace(r("x", s({ heure_pickup: "15:00", texte: "Transfer" })), r("x")), false, "un autre service du même jour");
  assert.equal(remplace(r("y"), r("x")), false);
  assert.equal(remplace(r("x"), d("Camille Exemple"), { dossierExistant: true }), true, "la fiche existait : refait en ajout au dossier");
  assert.equal(remplace(r("x"), d("Camille Exemple")), false);
});

test("cartes enregistrées dans l'ordre des appels, même quand la seconde est relue avant la première", async () => {
  const lent = () => new Promise((ok) => setTimeout(() => ok({ content: [{ type: "text", text: JSON.stringify({ ok: true, problemes: [] }) }], stop_reason: "end_turn", usage: {} }), 40));
  const vite = () => ({ content: [{ type: "text", text: JSON.stringify({ ok: true, problemes: [] }) }], stop_reason: "end_turn", usage: {} });
  const premier = seulJuste();
  premier.content.push(appelOutil("c", "proposer_dossier", dossier([juste()], { client_nom: "Seconde Cliente" })));
  const j = await jouer([premier, dit("ok")], { verdicts: [lent, vite] });
  assert.deepEqual(j.cartes.map((k) => k.donnees.client.nom), ["Cliente Relecture", "Seconde Cliente"]);
});

test("carte retenue que la base refuse à la fin : la personne en est avertie", async () => {
  const j = await jouer([faux(), dit("ok")], { tourner: { garderCarte: async () => null } });
  assert.ok(j.evenements.some((e) => e.t === "erreur" && e.erreur === "indisponible"));
});

test("contrôles : un vrai tour en bateau avec un message court, un hôtel au nom d'un partenaire, Taxi et agence : rien à tort", async () => {
  const court = await propose([service({ ref: refDe("P", bateau.id), texte: "4 islands boat tour, pickup by van" })], {}, ctx({ demandePersonne: "ok fais le dossier, 6900" }));
  assert.ok(!codes(court).includes("voucher_sans_rapport"), JSON.stringify(court.contenu.controles));
  await partenaire("Paradis Tours");
  const hotel = await propose([service({ ref: refDe("P", bateau.id), texte: "4 islands boat tour", lieu_pickup: "Paradis Resort" })], { hotel: "Paradis Resort" }, ctx({ demandePersonne: "4 islands boat tour from Paradis Resort, 09h, 6900" }));
  assert.deepEqual(codes(hotel), [], JSON.stringify(hotel.contenu.controles));
  const carte = { genre: "dossier", donnees: { client: { nom: "Cliente Exemple" }, services: [service()] } };
  for (const papier of ["confirmation", "aucun"]) {
    const simulation = { services: [{ index: 0, papier, voucher: "bateau", sens: "activite", heure_pickup: "09:00", montant: 6900, hors_catalogue: false }] };
    assert.deepEqual(await controler(carte, simulation, ctx({ demandePersonne: "Taxi tour, 09h" }), memo(["Taxi tour"])), [], papier);
  }
});

test("carte d'argent : relue, jamais retenue (deux cartes d'argent s'empileraient)", async () => {
  const { gardien } = await import("../supabase/functions/agent/retenue.js");
  const gardees = [];
  const g = gardien({ relecture: { anthropic: { beta: { messages: { create: async () => ({ content: [{ type: "text", text: JSON.stringify({ ok: false, problemes: [{ champ: "montant", message: "Montant différent." }] }) }], stop_reason: "end_turn", usage: {} }) } } } }, messages: [{ role: "user", content: [{ type: "text", text: "x" }] }], appels: [], garderCarte: async (c) => (gardees.push(c), c), envoyer: async () => {}, debut: Date.now(), maintenant: () => Date.now(), toursMax: 10 });
  const joue = { carte: { genre: "argent", titre: "t", donnees: {}, avertissements: [] }, contenu: { etat: "carte_affichee" } };
  const r = await g.carte(joue, 0, await g.relire(joue));
  assert.equal(gardees.length, 1);
  assert.deepEqual(gardees[0].avertissements, ["relecture:Montant différent."]);
  assert.equal(r.contenu.relecture.length, 1);
});

// ---- La relecture ------------------------------------------------------------------------------------------------------------------
const probleme = { ok: false, problemes: [{ champ: "heure", message: "La demande finit à 16h, rien ne le dit sur la carte." }] };
const bon = { ok: true, problemes: [] };
const seulJuste = () => tourModele(appelOutil("b", "proposer_dossier", dossier([juste()], { client_nom: "Cliente Relecture" })));

test("relecture : un écart retient la carte une fois, revient au modèle, et reste sur la carte s'il persiste", async () => {
  const j = await jouer([seulJuste(), seulJuste(), dit("ok")], { verdicts: [probleme, probleme] });
  assert.equal(j.cartes.length, 1);
  assert.equal(j.resultats[0].carte_affichee, false);
  assert.match(j.resultats[0].relecture[0].message, /16h/);
  assert.ok(j.cartes[0].avertissements.includes(`relecture:${probleme.problemes[0].message}`));
  assert.match(texteControle("relecture", probleme.problemes[0].message), /^Relecture : /);
  assert.ok(j.evenements.some((e) => e.t === "etape" && e.outil === "relecture"));
});

test("relecture : rien à redire, la carte part comme avant ; le message, la carte et la simulation sont envoyés, sans identifiant", async () => {
  const j = await jouer([seulJuste(), dit("ok")], { verdicts: [bon] });
  assert.equal(j.cartes.length, 1);
  assert.equal(j.relus.length, 1);
  const p = j.relus[0];
  assert.equal(p.model, "claude-sonnet-5-5");
  assert.equal(p.output_config.format.type, "json_schema");
  assert.equal(p.tool_choice, undefined, "un choix d'outil forcé est refusé par ce modèle");
  const envoye = p.messages[0].content;
  assert.match(envoye, /full day tour with Mr Cocotier/);
  assert.match(envoye, /<simulation>/);
  assert.match(envoye, /"voucher":"activité"/);
  assert.doesNotMatch(envoye, /partenaire_id|[0-9a-f]{8}-[0-9a-f]{4}-/);
});

test("relecture jamais bloquante : panne, refus, JSON illisible, délai dépassé ou plafond atteint, la carte part sans elle", async () => {
  for (const verdict of [() => Promise.reject(new Error("529")), () => ({ content: [], stop_reason: "refusal", usage: { input_tokens: 1, output_tokens: 0 } }), () => ({ content: [{ type: "text", text: "pas du JSON" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } })]) {
    const j = await jouer([seulJuste(), dit("ok")], { verdicts: [verdict] });
    assert.equal(j.cartes.length, 1);
    assert.equal(j.resultats[0].carte_affichee, true);
  }
  const lent = await relire({ anthropic: { beta: { messages: { create: () => new Promise(() => {}) } } }, source: { texte: "x" }, carte: { genre: "dossier", donnees: {} }, delaiMs: 30 });
  assert.deepEqual(lent, { problemes: null, appel: null });
  const pauvre = await jouer([seulJuste(), dit("ok")], { verdicts: [probleme], reglagesRelecture: { peutPayer: () => false } });
  assert.equal(pauvre.relus.length, 0);
  assert.equal(pauvre.cartes.length, 1);
  const presse = await jouer([seulJuste(), dit("ok")], { verdicts: [probleme], tourner: { debut: Date.now() - 110_000 } });
  assert.equal(presse.relus.length, 0);
  assert.equal(presse.cartes.length, 1);
});

test("relecture : seulement les cartes qui créent ou changent une réservation ou de l'argent", () => {
  for (const g of ["dossier", "reservation", "modification", "annulation", "argent"]) assert.equal(aRelire({ genre: g, donnees: {} }), true, g);
  for (const g of ["reponse", "reglage", "brochure", "temps", "amelioration", "rappels"]) assert.equal(aRelire({ genre: g, donnees: {} }), false, g);
  assert.equal(aRelire({ genre: "dossier", donnees: { course: { texte: "…" } } }), false);
});

test("relecture : le journal garde le modèle de l'Assistant et compte le coût des deux", async () => {
  const j = await jouer([seulJuste(), dit("ok")], { verdicts: [bon] });
  const ligne = ligneJournal({ userId: "u", entiteId: "e", statut: "ok", appels: j.appels, dureeMs: 1000 });
  assert.equal(ligne.modele, "claude-opus-5-5");
  const sans = ligneJournal({ userId: "u", entiteId: "e", statut: "ok", appels: j.appels.filter((a) => !a.relecture), dureeMs: 1000 });
  assert.ok(ligne.cout_estime_usd > sans.cout_estime_usd);
  assert.equal(ligne.jetons_entree, sans.jetons_entree + 100);
});

test("relecture : aucune coordonnée bancaire n'est envoyée ; les conversations lues sont la source, les pièces jointes sont dites", () => {
  const source = sourceDeLEchange([
    { role: "user", content: [{ type: "image", source: {} }, { type: "text", text: "Compte 123-4-56789-0, IBAN CH93 0076 2011 6238 5295 7" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "w", name: "lire_conversation", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "w", content: '{"messages":["pickup 08:00"]}' }] },
  ]);
  assert.equal(source.pieces, true);
  assert.match(source.texte, /pickup 08:00/);
  const envoye = requete({ modele: "claude-haiku-5-5", source, carte: { genre: "dossier", donnees: {} } });
  assert.doesNotMatch(envoye.messages[0].content, /56789|6238 5295/);
  assert.equal(envoye.fallbacks, undefined);
});

test("prompt : la consigne de simulation seulement quand l'outil existe", () => {
  const reglages = E.reglages();
  assert.match(consignes({ entreprise: "Test", reglages, simulation: true }), /appelle simuler_creation/);
  assert.doesNotMatch(consignes({ entreprise: "Test", reglages }), /simuler_creation/);
});
