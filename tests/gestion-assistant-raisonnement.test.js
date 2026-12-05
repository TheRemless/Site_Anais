// Conversation du 04.12.2026 rejouée avec des données fictives (« l'assistant n'est pas assez performant ») : la ligne se choisit par la
// capacité, le prix écrit par la personne n'est jamais refusé, un partenaire sans tarif se voit, la dépose d'une activité est le pickup, et
// un prix refusé ne devient jamais en silence le prix du catalogue à la validation. Aucun appel réseau.
import { test } from "node:test";
import assert from "node:assert/strict";
import { executer, memoDepuis, montantsAnnonces, estActivite, capaciteDe } from "../supabase/functions/agent/outils.js";
import { ligneTransfertPrive } from "../src/gestion/js/creation-voucher-calc.mjs";
import { manquesDossier, prixRefuse, prixAConfirmer, lieuxAVerifier } from "../src/gestion/js/agent-calc.mjs";

const ENT = "11111111-1111-4111-8111-111111111111";
const PA = "a0000000-0000-4000-8000-000000000001";
const SANS = "a0000000-0000-4000-8000-000000000002";
const id = (n) => `${n}0000000-0000-4000-8000-000000000000`;
const LIGNES = [
  ["b1", 1900, 1500, "1 to 2 people"],
  ["b2", 2400, 2000, "3 to 4 people"],
  ["b3", 2900, 2500, "5 to 6 people"],
];
const base = {
  partenaires: [
    { id: PA, entite_id: ENT, nom: "Bateaux Exemple", actif: true },
    { id: SANS, entite_id: ENT, nom: "Capitaine Testeur", actif: true, categorie: "Boat tour" },
  ],
  prestations: LIGNES.map(([n, prix, , capacite]) => ({ id: id(n), entite_id: ENT, partenaire_id: PA, famille: "excursion", groupe: "Private boat", libelle: "Private island tour", prix_vente: prix, unite: "grp", actif: true, capacite })),
  prestations_nets: LIGNES.map(([n, , net]) => ({ prestation_id: id(n), net })),
};
const ctxAvec = (permissions) => ({ entiteId: ENT, entite: { id: ENT }, permissions, reglages: { fonctionnement: "excursions" }, charger: async (n) => base[n] || [] });
const DROITS = ["partenaires.lire", "partenaires.nets"];
const ref = (n) => `P-${id(n).slice(0, 8)}`;
// Le prix tapé (2500) est exactement le net de la ligne « 5 to 6 », vue par la recherche.
const MESSAGE = "Booking voucher\nTest Client\nStaying at Resort Exemple\nPrivate boat with Testeur\n7:30 pick up\nPrice 2500 not including park fees";
const memoAvec = (message) => {
  const memo = memoDepuis([{ role: "user", content: message }]);
  memo.nets = LIGNES.map(([n, , net]) => ({ prestation_id: id(n), montant: net }));
  return memo;
};
const carte = (service) => ({ titre: "Test", client_nom: "Test Client", client_telephone: "", hotel: "Resort Exemple", langue: "en", adultes: 2, enfants: 0, bebes: 0, apporteur: "", services: [{ ref: ref("b2"), texte: "Private boat", date: "2026-12-06", heure_pickup: "07:30", lieu_pickup: "Resort Exemple", vers: "", adultes: 2, enfants: 0, prix_saisi: "2500", options: [], ...service }] });
async function proposer(service = {}, { message = MESSAGE, permissions = DROITS } = {}) {
  const ctx = ctxAvec(permissions);
  const memo = memoAvec(message);
  await executer("chercher_catalogue", { famille: "tout", recherche: "private island" }, ctx, memo);
  const r = await executer("proposer_dossier", carte(service), ctx, memo);
  return { r, s: r.carte.donnees.services[0] };
}

test("la recherche donne la capacité des lignes et trouve un partenaire sans tarif", async () => {
  const r = await executer("chercher_catalogue", { famille: "tout", recherche: "private island" }, ctxAvec(DROITS), memoAvec(MESSAGE));
  assert.deepEqual(r.contenu.lignes.map((l) => l.capacite).sort(), ["1 to 2 people", "3 to 4 people", "5 to 6 people"]);
  assert.match(r.contenu.conseil, /capacite/);
  const t = await executer("chercher_catalogue", { famille: "tout", recherche: "Testeur" }, ctxAvec(DROITS), memoAvec(MESSAGE));
  assert.equal(t.contenu.nombre, 0);
  assert.deepEqual(t.contenu.partenaires, [{ partenaire: "Capitaine Testeur", categorie: "Boat tour", tarifs_actifs: 0, sans_tarif: true }]);
  assert.doesNotMatch(t.contenu.conseil, /dis que ce n'est pas au catalogue/);
  const sans = await executer("chercher_catalogue", { famille: "tout", recherche: "Testeur" }, ctxAvec([]), memoAvec(MESSAGE));
  assert.equal(sans.contenu.partenaires, undefined, "sans le droit partenaires, aucun nom");
});

test("la ligne suit le nombre de personnes et le prix tapé reste, même égal à un net", async () => {
  const { r, s } = await proposer();
  assert.equal(s.offre.id, id("b1"), "2 adultes : la ligne de 1 à 2 personnes");
  assert.deepEqual([s.prix, s.origine_prix], [2500, "saisi"]);
  assert.ok(s.avertissements.includes("ligne_changee_capacite"));
  assert.ok(s.avertissements.includes("prix_egal_net_tape"));
  assert.ok(!s.avertissements.includes("prix_egal_net"));
  assert.ok(r.contenu.notes.some((n) => /capacité/.test(n)));
});

test("sans le droit nets, le prix tapé est repris sans rien dire du net", async () => {
  const { s } = await proposer({}, { permissions: ["partenaires.lire"] });
  assert.deepEqual([s.prix, s.origine_prix], [2500, "saisi"]);
  assert.ok(!s.avertissements.some((a) => a.startsWith("prix_egal_net")));
});

test("un montant écrit près de « net » reste refusé comme prix de vente", async () => {
  const { s } = await proposer({}, { message: "Boat for Test Client, net 2500 from the captain" });
  assert.deepEqual([s.prix, s.origine_prix], [null, "a_fixer"]);
  assert.ok(s.avertissements.includes("prix_egal_net"));
});

test("un nombre de personnes hors de toute capacité est signalé, la ligne gardée", async () => {
  const { s } = await proposer({ adultes: 9 });
  assert.equal(s.offre.id, id("b2"));
  assert.ok(s.avertissements.includes("capacite_a_verifier"));
});

test("activité : la dépose est le pickup, du catalogue comme hors catalogue", async () => {
  const { s } = await proposer();
  assert.equal(s.vers, "Resort Exemple");
  const libre = (await proposer({ ref: "", activite: true })).s;
  assert.equal(libre.vers, "Resort Exemple");
  assert.ok(!libre.avertissements.includes("dropoff_a_verifier"));
  assert.deepEqual(lieuxAVerifier({ genre: "dossier", statut: "proposee", donnees: { services: [libre] } }, { prestations: base.prestations }), []);
  const transfert = (await proposer({ ref: "", activite: false })).s;
  assert.equal(transfert.vers, "");
  assert.ok(transfert.avertissements.includes("dropoff_a_verifier"));
});

test("un prix refusé sur une ligne du catalogue bloque la validation en un geste", () => {
  const refuse = { offre: { genre: "prestation", id: id("b1") }, prix: null, origine_prix: "a_fixer", avertissements: ["prix_non_tape"] };
  assert.equal(prixRefuse(refuse), true);
  assert.deepEqual(manquesDossier({ client: { nom: "Test" }, services: [refuse] }), [{ champ: "prix", i: 0 }]);
  assert.deepEqual(manquesDossier({ client: { nom: "Test" }, services: [{ ...refuse, avertissements: [] }] }), [], "une offre sans refus se chiffre d'elle-même");
});

// ---- Relecture du 05.12.2026 ----------------------------------------------------------------------------------------------------
test("prix écrit ou coût recopié : un message qui parle d'achat ne donne aucun prix", () => {
  const oui = ["Price 2500 THB not including park fees", "Fais le voucher\nPrivate boat with captain Dee\nprix : 2 500", "Price 2500, park fee cost not included", "2500", "mets 2500", "prix 2500 à payer au capitaine", "Net 2000 pour nous, prix client 2500", "prix 2500 sans commission"];
  for (const t of oui) assert.ok(montantsAnnonces(t).annonces.has(2500), t);
  const non = ["agency price 2000", "buying price 2000", "price for agent 2000", "Net rates\nPrivate tour 2000", "Net rates:\n\nHalf day price 2000", "Net rate for half day, price 2000", "Our net rates - half day price 2000", "Agent rate. Half day price 2000", "Agent price half day 2000", "our price for you 2000", "[10:12] Captain Dee: we charge you 2000 for the boat", "On l'achète 2000 au capitaine", "Tarifs nets :\nPrice 2000", "net 2000", "> price 2000"];
  for (const t of non) assert.ok(!montantsAnnonces(t).annonces.has(2000), t);
});

test("le dernier message qui parle du montant l'emporte", () => {
  const m = memoDepuis([{ role: "user", content: "the net is 2500" }, { role: "assistant", content: [] }, { role: "user", content: "prix 2500" }]);
  assert.ok(m.annonces.has(2500) && !m.coutsTapes.has(2500));
});

test("un prix égal à un net se confirme sur le bouton, un prix ordinaire non", async () => {
  const egal = (await proposer()).s;
  assert.equal(egal.confirmer, true);
  assert.deepEqual(prixAConfirmer({ services: [egal] }), [2500]);
  const autre = (await proposer({ prix_saisi: "2600" }, { message: "Test Client, price 2600" })).s;
  assert.equal(autre.confirmer, undefined);
  assert.deepEqual(prixAConfirmer({ services: [autre] }), []);
});

test("un transfert hors catalogue marqué « activité » garde sa dépose à remplir", async () => {
  const { s } = await proposer({ ref: "", activite: true, texte: "Private transfer to the airport" });
  assert.equal(s.vers, "");
  assert.ok(s.avertissements.includes("dropoff_a_verifier"));
});

test("le tarif recopié par le modèle sans que personne l'ait écrit ne fige pas la mauvaise ligne", async () => {
  const { s } = await proposer({ prix_saisi: "2400" }, { message: "Boat for Test Client, 2 adults" });
  assert.equal(s.offre.id, id("b1"));
});

test("un coût recopié égal à un net reste refusé, sans le droit nets aussi", async () => {
  for (const permissions of [DROITS, ["partenaires.lire"]]) {
    const { s } = await proposer({}, { message: "Net rates\nPrivate boat 2500", permissions });
    assert.deepEqual([s.prix, s.origine_prix], [null, "a_fixer"]);
    assert.equal(prixRefuse(s), true);
  }
});

test("« activite » ne lève jamais le contrôle des lieux d'un transfert", () => {
  const prestations = [{ id: "t1", famille: "transfert" }];
  const carte = { genre: "dossier", statut: "proposee", donnees: { services: [{ offre: { genre: "prestation", id: "t1" }, activite: true }] } };
  assert.deepEqual(lieuxAVerifier(carte, { prestations }), ["pickup_a_verifier", "dropoff_a_verifier"]);
  assert.equal(estActivite({ p: prestations[0], demandee: true }), false);
  assert.equal(estActivite({ t: { id: "x" }, demandee: true }), false);
});

test("une activité hors catalogue exige son pickup et garde son nom", async () => {
  const { s } = await proposer({ ref: "", activite: true, lieu_pickup: "", texte: "Sunset boat" });
  assert.ok(s.avertissements.includes("pickup_a_verifier"));
  assert.equal(ligneTransfertPrive({ de: "A", vers: "A", prix: 1, libelle: "Sunset boat" }).libelle, "Sunset boat");
});

test("capacité : seulement une taille de groupe, jamais un tarif par personne ni un âge", () => {
  assert.equal(capaciteDe({ unite: "pp", capacite: "25 to 45 people" }), null);
  assert.equal(capaciteDe({ unite: "ch", capacite: "Per child (3-9)" }), null);
  assert.equal(capaciteDe({ unite: "grp", capacite: "Per child (3-9)" }), null);
  assert.deepEqual(capaciteDe({ unite: "grp", capacite: "1 to 5 people (from age 4)" }), { min: 1, max: 5 });
});

test("le prix de la ligne demandée, tapé tel quel, garde la ligne choisie", async () => {
  const { s } = await proposer({ prix_saisi: "2400" }, { message: "Test Client, price 2400" });
  assert.equal(s.offre.id, id("b2"));
  assert.ok(s.avertissements.includes("capacite_a_verifier"));
});

test("un partenaire n'est pas trouvé sur un mot courant, ni une fiche d'apporteur", async () => {
  base.partenaires.push({ id: "a0000000-0000-4000-8000-000000000003", entite_id: ENT, nom: "Lanta Boat Hotel", actif: true, categorie: "apporteur" });
  const r = await executer("chercher_catalogue", { famille: "tout", recherche: "lanta boat hotel" }, ctxAvec(DROITS), memoAvec(MESSAGE));
  assert.equal(r.contenu.partenaires, undefined);
  base.partenaires.pop();
});

test("une option au prix refusé bloque aussi la validation", () => {
  assert.equal(prixRefuse({ prix: 100, origine_prix: "catalogue", options: [{ prix: 50, refuse: true }] }), true);
  assert.equal(prixRefuse({ prix: 100, origine_prix: "catalogue", options: [{ prix: 50 }] }), false);
});
