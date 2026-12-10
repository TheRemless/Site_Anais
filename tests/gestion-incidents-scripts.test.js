// Les scripts des problèmes de l'Assistant (scripts/assistant-incidents/lib.mjs) : la requête, le dossier d'enquête, et surtout le cas
// fictif, qui part dans un dépôt PUBLIC (noms, hôtels, numéros, liens et montants remplacés). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const lib = () => import(path.join(__dirname, "..", "scripts/assistant-incidents/lib.mjs"));
const banc = () => import(path.join(__dirname, "assistant-rejeu/banc.mjs"));

const INCIDENT = {
  incident: { id: "12345678-1234-4234-8234-123456789012", entite_id: "e", cree_le: "2026-12-09T08:00:00Z", maj_le: "2026-12-09T08:05:00Z", message: "faux", constat: "Voucher de bateau pour Mr. Durand", etat: "nouveau", source: "outil", entreprise: "Secret", auteur: "Vendeuse", cause: "", pr: "" },
  conversation: { titre: "Zoé Marchand", dossier_ref: "INV-2026-097" },
  messages: [
    { role: "user", le: "2026-12-09T08:00:00Z", contenu: [{ type: "text", text: "Marchand Zoé, full day boat tour avec Mr. Durand le 27 décembre, 09h à 16h, Pickup Bellevue Palace https://maps.app.goo.gl/vraiLien, zoe@vraie.fr +33 6 12 34 56 78. 6 900 THB public, 6000 net" }] },
    { role: "assistant", le: "2026-12-09T08:01:00Z", contenu: [{ type: "tool_use", id: "t1", name: "proposer_dossier", input: { titre: "Dossier Zoé Marchand", client_nom: "Zoé Marchand", hotel: "Bellevue Palace", services: [{ ref: "P-abcdef12", texte: "Tour avec Mr Durand", date: "2026-12-27", lieu_pickup: "Bellevue Palace", prix_saisi: "6900" }] } }] },
    { role: "user", le: "2026-12-09T08:01:00Z", contenu: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }] },
  ],
  cartes: [{ genre: "dossier", statut: "validee", titre: "Dossier", cree_le: "2026-12-09T08:01:00Z", donnees: { client: { nom: "Zoé Marchand" } }, reservations: [{ montant_vente: 6900, paye_sur_place: false, lieu_pickup: "Bellevue Palace", heure_pickup: "09:00", personnes: { adultes: 2 } }] }],
  dossier: [],
};
const CATALOGUE = [{ id: "abcdef12-0000-4000-8000-000000000000", famille: "excursion", groupe: "Tours", libelle: "Island tour by Durand Travel", prix_vente: 6900, unite: "grp", partenaire: "Durand Travel", categorie: "Land transfers and taxis", mode_reglement: "sur_place", net: 6000 }];
const NOMS = { client: ["Zoé Marchand"], hotel: ["Bellevue Palace"], partenaire: ["Durand Travel", "Mr. Durand"] };

test("la requête n'accepte qu'un identifiant bien formé", async () => {
  const { sqlIncidents } = await lib();
  assert.match(sqlIncidents({ id: INCIDENT.incident.id }), new RegExp(`i\\.id = '${INCIDENT.incident.id}'`));
  assert.throws(() => sqlIncidents({ id: "x' or 1=1 --" }));
  assert.match(sqlIncidents({}), /etat in \('nouveau', 'analyse'\)/);
});

test("la réponse de la CLI se lit malgré les avertissements", async () => {
  const { lignesDe } = await lib();
  assert.deepEqual(lignesDe('Target: x\n{"boundary":"b","rows":[{"j":1}],"warning":"w"}\nA new version'), [{ j: 1 }]);
  assert.throws(() => lignesDe("rien"));
});

test("le dossier d'enquête montre la discussion, les cartes et les réservations", async () => {
  const { rendreMarkdown } = await lib();
  const { masquerNumeros } = await import(path.join(__dirname, "..", "src/gestion/js/incidents-calc.mjs"));
  const md = rendreMarkdown([INCIDENT], { date: "2026-12-10", masquer: masquerNumeros });
  for (const x of [INCIDENT.incident.id, "proposer_dossier", "Réservations écrites", "full day boat tour", "2026-12-09 08:00"]) assert.ok(md.includes(x), x);
});

test("montants collés à une devise et numéros espacés sont remplacés ; dates et heures restent", async () => {
  const { casDepuis } = await lib();
  const messages = [{ role: "user", le: "2026-12-09T08:00:00Z", contenu: [{ type: "text", text: "6900THB public, 6000net, appelle le 081 234 5678 le 2026-12-27 à 09:00, 16h" }] }];
  const { cas, restes } = casDepuis({ ...INCIDENT, messages, cartes: [] }, { noms: NOMS });
  assert.deepEqual(restes, []);
  assert.doesNotMatch(cas.messages[0], /6900|6000|234 5678/);
  assert.match(cas.messages[0], /2026-12-27 à 09:00, 16h/);
});

test("le cas fictif ne garde rien de réel et se rejoue au format du banc", async () => {
  const { casDepuis } = await lib();
  const { defautsDuCas } = await banc();
  const { cas, restes } = casDepuis(INCIDENT, { catalogue: CATALOGUE, noms: NOMS, entreprise: "excursions" });
  assert.deepEqual(restes, []);
  const tout = JSON.stringify(cas);
  for (const vrai of [/Marchand/i, /Zo[ée]/, /Durand/i, /Bellevue/i, /vraiLien|vraie\.fr/, /34 56|612345/, /6 ?900|6000/]) assert.doesNotMatch(tout, vrai);
  assert.match(cas.messages[0], /full day boat tour/, "les mots courants restent : sans eux le cas ne dit plus rien");
  assert.equal(cas.brouillon, true);
  assert.equal(cas.etapes[0].entree.services[0].ref, "@ligne1");
  assert.equal(cas.etapes[0].entree.services[0].date, "J+18");
  const ligne = cas.catalogue.prestations[0];
  assert.equal(String(ligne.prix_vente), cas.etapes[0].entree.services[0].prix_saisi, "le même montant réel garde la même valeur inventée");
  assert.notEqual(ligne.net, ligne.prix_vente);
  assert.equal(cas.etapes[0].reservations[0].montant_vente, ligne.prix_vente);
  assert.equal(cas.catalogue.partenaires[0].regles.mode_reglement, "sur_place");
  assert.deepEqual(defautsDuCas({ ...cas, fichier: `${cas.id}.json` }), []);
});
