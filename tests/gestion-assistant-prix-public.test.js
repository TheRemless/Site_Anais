// Conversation d'Olivier du 09.12.2026 : « 6900 public, 6000 net » ; la carte a laissé le prix vide (« prix égal au net ») parce que
// « public » n'était pas lu comme un prix de vente dès qu'un message parle de net. Même cause que le cas Schofield du 04.12.2026.
// Le prix que la personne écrit comme public, client ou vente est repris, avec ou sans un net dans le même message. Aucun appel réseau.
import { test } from "node:test";
import assert from "node:assert/strict";
import { executer, memoDepuis, montantsAnnonces } from "../supabase/functions/agent/outils.js";

const ENT = "11111111-1111-4111-8111-111111111111";
const PA = "a0000000-0000-4000-8000-000000000001";
const id = (n) => `${n}0000000-0000-4000-8000-000000000000`;
// Une autre ligne du catalogue a exactement 6900 pour net : le prix tapé « ressemble » à un net.
const LIGNES = [
  ["b1", 7900, 6900, "1 to 4 people"],
  ["b2", 6900, 6000, "1 to 4 people"],
];
const base = {
  partenaires: [{ id: PA, entite_id: ENT, nom: "Bateaux Exemple", actif: true }],
  prestations: LIGNES.map(([n, prix, , capacite]) => ({ id: id(n), entite_id: ENT, partenaire_id: PA, famille: "excursion", groupe: "Private boat", libelle: "Private island tour", prix_vente: prix, unite: "grp", actif: true, capacite })),
  prestations_nets: LIGNES.map(([n, , net]) => ({ prestation_id: id(n), net })),
};
const ctx = (permissions = ["partenaires.lire", "partenaires.nets"]) => ({ entiteId: ENT, entite: { id: ENT }, permissions, reglages: { fonctionnement: "excursions" }, charger: async (n) => base[n] || [] });
const carte = (prix) => ({ titre: "Test", client_nom: "Olivier", client_telephone: "", hotel: "Resort Exemple", langue: "fr", adultes: 4, enfants: 0, bebes: 0, apporteur: "", services: [{ ref: "", texte: "4 Islands en long tail boat privé", activite: true, date: "2026-12-10", heure_pickup: "08:00", lieu_pickup: "Resort Exemple", vers: "", adultes: 4, enfants: 0, prix_saisi: prix, options: [] }] });
async function proposer(message, prix = "6900") {
  const c = ctx();
  const memo = memoDepuis([{ role: "user", content: message }]);
  memo.nets = LIGNES.map(([n, , net]) => ({ prestation_id: id(n), montant: net }));
  await executer("chercher_catalogue", { famille: "tout", recherche: "private island" }, c, memo);
  const r = await executer("proposer_dossier", carte(prix), c, memo);
  return { r, s: r.carte.donnees.services[0] };
}

const MESSAGES_DE_PRIX_DE_VENTE = [
  "Olivier, long tail boat privé demain 4 islands, 4 personnes, avec thanara. 6900 public, 6000 net. Pickup a 08:00.",
  "Olivier, 4 islands privé. Net 6000, prix public 6900.",
  "Olivier, 4 islands privé. 6000 net / 6900 public",
  "Olivier, 4 islands. 6900 pour le client, 6000 net",
  "Olivier, 4 islands. Public price 6900, net 6000",
  "Olivier, 4 islands. 6900 retail, 6000 net",
  "Olivier, 4 islands. 6900 tarif public, net 6000",
  "Olivier, 4 islands. Net 6000. On vend 6900.",
];

for (const message of MESSAGES_DE_PRIX_DE_VENTE) {
  test(`prix de vente repris : « ${message.slice(10, 70)} »`, async () => {
    assert.ok(montantsAnnonces(message).annonces.has(6900), "6900 est lu comme un prix de vente");
    assert.ok(!montantsAnnonces(message).couts.has(6900), "6900 n'est pas un coût");
    const { s } = await proposer(message);
    assert.deepEqual([s.prix, s.origine_prix], [6900, "saisi"]);
    assert.ok(!s.avertissements.includes("prix_egal_net"));
  });
}

test("le net écrit dans le même message reste un coût et reste refusé comme prix", async () => {
  const message = MESSAGES_DE_PRIX_DE_VENTE[0];
  assert.ok(montantsAnnonces(message).couts.has(6000));
  assert.ok(!montantsAnnonces(message).annonces.has(6000));
  const { s } = await proposer(message, "6000");
  assert.deepEqual([s.prix, s.origine_prix], [null, "a_fixer"]);
  assert.ok(s.avertissements.includes("prix_egal_net"));
});

test("un montant donné seulement comme net reste refusé", async () => {
  const { s } = await proposer("Olivier, 4 islands privé, thanara net 6900", "6900");
  assert.deepEqual([s.prix, s.origine_prix], [null, "a_fixer"]);
});

test("un prix refusé parce qu'égal à un net dit au modèle la raison et quoi demander, sans citer le net", async () => {
  const { r } = await proposer("Olivier, 4 islands privé, thanara net 6900", "6900");
  const notes = (r.contenu.notes || []).join(" ");
  assert.match(notes, /ne dis jamais « je ne sais pas »/i);
  assert.match(notes, /prix de vente/);
  assert.doesNotMatch(notes, /6900|6000/);
});
