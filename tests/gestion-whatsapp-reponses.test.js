// Lot C, point 1 (vague 2 du 29.11.2026) : réponses enregistrées par « / » dans le champ, branchées sur les messages types de l'entreprise
// de la conversation (écran renommé « Messages types », D9), langue du client d'abord. Rejoué dans la démo à 1440 : « /rap » propose
// « Reminder for tomorrow », Entrée l'insère avec le prénom, Envoyer reste éteint tant que {heure}, {hotel}… sont à compléter.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as R from "../src/gestion/js/whatsapp-reponses-calc.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const M = [
  { id: "1", titre: "Rappel de la veille", cle: "rappel", langue: "fr", corps: "Bonjour {prenom}, rappel pour demain à {heure}." },
  { id: "2", titre: "Reminder for tomorrow", cle: "rappel", langue: "en", corps: "Hello {prenom}, pickup at {heure}." },
  { id: "3", titre: "Avis", cle: "avis", langue: "en", corps: "Thanks for your trip!" },
  { id: "4", titre: "Désactivé", cle: "meteo", langue: "en", corps: "x", actif: false },
  { id: "5", titre: "Commission", cle: "commission", pour: "partenaire", langue: "en", corps: "Commission {prix}" },
  { id: "6", titre: "Vide", langue: "en", corps: "" },
];

test("lot C1 : « / » en début de mot ouvre la liste, pas au milieu d'une adresse", () => {
  assert.deepEqual(R.declencheur("/"), { debut: 0, fin: 1, requete: "" });
  assert.deepEqual(R.declencheur("Hello /rap"), { debut: 6, fin: 10, requete: "rap" });
  assert.equal(R.declencheur("voir https://x.com/a"), null, "une adresse ne déclenche rien");
  assert.equal(R.declencheur("50/50"), null);
  assert.equal(R.declencheur("Hello /rap suite", 10).requete, "rap", "au curseur");
  assert.equal(R.declencheur("Hello /rap suite"), null, "le curseur après une espace ferme la liste");
});

test("lot C1 : messages au client, actifs, de la langue du client, filtrés et triés", () => {
  assert.deepEqual(R.reponsesProposees(M, { langue: "en" }).map((m) => m.id), ["3", "2"]);
  assert.deepEqual(R.reponsesProposees(M, { langue: "fr" }).map((m) => m.id), ["1"]);
  assert.deepEqual(R.reponsesProposees(M, { langue: "th" }).map((m) => m.id).sort(), ["1", "2", "3"], "aucune en thaï : toutes");
  assert.deepEqual(R.reponsesProposees(M, { langue: "en", requete: "PICKUP" }).map((m) => m.id), ["2"], "dans le texte, sans casse");
  assert.deepEqual(R.reponsesProposees(M, { langue: "fr", requete: "reveille" }).map((m) => m.id), [], "");
  assert.deepEqual(R.reponsesProposees(M, { langue: "fr", requete: "veille" }).map((m) => m.id), ["1"]);
  assert.ok(!R.reponsesProposees(M, {}).some((m) => ["4", "5", "6"].includes(m.id)), "jamais un message désactivé, au partenaire ou vide");
  assert.deepEqual(R.languesDisponibles(M).sort(), ["en", "fr"]);
});

test("lot C1 : insertion à la place de « /requête », variables à compléter", () => {
  assert.deepEqual(R.inserer("Hi /rap!", { debut: 3, fin: 7 }, "Hello Tom"), { texte: "Hi Hello Tom!", curseur: 12 });
  assert.deepEqual(R.variablesRestantes("Pickup at {heure} from {hotel}, {heure}"), ["heure", "hotel"]);
  assert.deepEqual(R.variablesRestantes("Rien à faire"), []);
});

test("lot C1 : branchements, D9 et accessibilité", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /reglagesDe\(ctx\.c\.entite_id \|\| etat\.entiteId\)\.messages/, "les messages de l'entreprise de la conversation");
  assert.match(vue, /envoyerBouton\.disabled = lecture \|\| vide \|\| legendeLongue \|\| aCompleter\.length > 0/);
  assert.match(vue, /role: "listbox", id: `wa-reponses-\$\{id\}`/);
  assert.match(vue, /zone\.setAttribute\("aria-activedescendant"/);
  assert.match(vue, /e\.stopImmediatePropagation\(\)/, "Entrée choisit la réponse au lieu d'envoyer");
  assert.match(lire("src/gestion/js/app.mjs"), /href: "#\/messages", libelle: tr\("Messages types"\)/, "D9");
});
