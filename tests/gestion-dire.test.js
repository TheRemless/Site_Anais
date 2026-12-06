// Refonte de la coque (06.12.2026) : la barre du bas et la feuille « Dire » (src/gestion/js/dire-calc.mjs, dire.mjs, app.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ongletsBarre } from "../src/gestion/js/coque-calc.mjs";
import { suggestionsDire, corpsDire, refusTexte, TEXTE_MAX, lireEnvoi, phaseAttente, ATTENTE_LONGUE_MS, RENVOYABLES, SANS_ASSISTANT, montrerAideDictee } from "../src/gestion/js/dire-calc.mjs";

const lire = (f) => fs.readFileSync(new URL(`../src/gestion/${f}`, import.meta.url), "utf8");

test("barre du bas : cinq places, Dire au centre, Clients à la place d'Argent sans droit de voir l'argent", () => {
  assert.deepEqual(ongletsBarre({ voitArgent: true }), ["tableau", "dossiers", "dire", "argent", "plus"]);
  assert.deepEqual(ongletsBarre({ voitArgent: false }), ["tableau", "dossiers", "dire", "clients", "plus"]);
  assert.deepEqual(ongletsBarre(), ["tableau", "dossiers", "dire", "clients", "plus"], "sans réponse sur le droit : jamais l'argent");
  for (const v of [true, false]) assert.equal(ongletsBarre({ voitArgent: v }).indexOf("dire"), 2, "toujours au centre");
});

test("suggestions sans modèle : seulement les écrans ouverts à la personne, toujours les départs du jour", () => {
  const cles = (o) => suggestionsDire(o).map((s) => s.cle);
  assert.deepEqual(cles({ pointDuSoir: true, encaisser: true }), ["demain", "payer", "aujourdhui"]);
  assert.deepEqual(cles({ pointDuSoir: false, encaisser: true }), ["payer", "aujourdhui"], "agence sans Point du soir");
  assert.deepEqual(cles({ pointDuSoir: true, encaisser: false }), ["demain", "aujourdhui"], "taxi sans droit de voir l'argent");
  assert.deepEqual(cles({}), ["aujourdhui"]);
  const adresses = Object.fromEntries(suggestionsDire({ pointDuSoir: true, encaisser: true }).map((s) => [s.cle, s.href]));
  assert.deepEqual(adresses, { demain: "#/soir", payer: "#/encaisser", aujourdhui: "#/" });
});

test("envoi : le corps d'une nouvelle conversation de l'Assistant, dossier relié si la feuille vient de lui", () => {
  assert.deepEqual(corpsDire({ entiteId: "e1", texte: "  Elle annule Koh Rok  ", envoiId: "x" }), { entite_id: "e1", conversation_id: null, texte: "Elle annule Koh Rok", envoi_id: "x" });
  assert.deepEqual(corpsDire({ entiteId: "e1", texte: "a", dossierId: "d9", langue: "en", envoiId: "x", capacites: ["souvenir"] }), { entite_id: "e1", conversation_id: null, texte: "a", envoi_id: "x", dossier_id: "d9", langue: "en", capacites: ["souvenir"] });
  assert.equal(refusTexte("   "), "vide");
  assert.equal(refusTexte("x".repeat(TEXTE_MAX)), null);
  assert.equal(refusTexte("x".repeat(TEXTE_MAX + 1)), "trop_long");
});

test("attente : normale jusqu'à 20 s, puis la feuille propose de la quitter", () => {
  assert.equal(ATTENTE_LONGUE_MS, 20_000);
  assert.equal(phaseAttente(0), "normale");
  assert.equal(phaseAttente(19_999), "normale");
  assert.equal(phaseAttente(20_000), "longue");
});

test("fin d'un envoi : un texte seul se lit dans la feuille, une carte ouvre la conversation, une erreur garde le texte", () => {
  const envoi = (evenements, resultat, autres = {}) => ({ fini: !!resultat, resultat, evenements, conversationId: "c1", etape: "", ...autres });
  assert.deepEqual(lireEnvoi(null), { etat: "aucun" });
  assert.equal(lireEnvoi(envoi([{ t: "conversation", id: "c1" }], null)).etat, "attente");
  const texte = lireEnvoi(envoi([{ t: "texte", delta: "Bon" }, { t: "texte", delta: "jour" }], { ok: true }));
  assert.equal(texte.etat, "fini");
  assert.equal(texte.texte, "Bonjour");
  assert.equal(texte.ouvrir, "feuille");
  const tours = lireEnvoi(envoi([{ t: "texte", delta: "Je cherche." }, { t: "etape", outil: "chercher" }, { t: "texte", delta: "Voici le solde." }], { ok: true }));
  assert.equal(tours.texte, "Je cherche.\n\nVoici le solde.", "deux tours, deux paragraphes");
  for (const t of ["carte", "planning", "vouchers", "souvenir"]) assert.equal(lireEnvoi(envoi([{ t: "texte", delta: "Voici" }, { t }], { ok: true })).ouvrir, "conversation", t);
  assert.equal(lireEnvoi(envoi([], { ok: true })).ouvrir, "conversation", "rien à lire ici : la conversation");
  assert.equal(lireEnvoi(envoi([], { ok: true }, { conversationId: null })).ouvrir, "feuille", "sans conversation connue, rien à ouvrir");
  const deja = lireEnvoi(envoi([], { erreur: "deja_recu", conversation_id: "c7" }, { conversationId: null }));
  assert.deepEqual([deja.etat, deja.ouvrir, deja.conversationId], ["fini", "conversation", "c7"], "un renvoi déjà reçu ouvre sa conversation");
  const credit = lireEnvoi(envoi([], { erreur: "credit_epuise" }));
  assert.deepEqual([credit.etat, credit.erreur], ["erreur", "credit_epuise"]);
  const flux = lireEnvoi(envoi([{ t: "erreur", erreur: "plafond_du_mois" }], { ok: true }));
  assert.deepEqual([flux.etat, flux.erreur], ["erreur", "plafond_du_mois"], "erreur dite pendant le flux, sans rien d'autre");
  assert.equal(lireEnvoi(envoi([{ t: "texte", delta: "Début" }, { t: "erreur", erreur: "coupe" }], { ok: true })).ouvrir, "conversation", "une réponse coupée se lit en entier dans la conversation");
  for (const code of ["hors_ligne", "coupure", "indisponible"]) assert.ok(RENVOYABLES.includes(code), code);
  for (const code of ["credit_epuise", "plafond_du_mois", "quota_atteint"]) assert.ok(SANS_ASSISTANT.includes(code), code);
});

test("aide de la dictée : au téléphone, une seule fois", () => {
  assert.equal(montrerAideDictee({ telephone: true, dejaVue: false }), true);
  assert.equal(montrerAideDictee({ telephone: true, dejaVue: true }), false);
  assert.equal(montrerAideDictee({ telephone: false, dejaVue: false }), false);
});

test("contrats et budget : G_DIRE posé par la coque, feuille chargée à la demande, notifications sur Aujourd'hui", () => {
  const app = lire("js/app.mjs");
  assert.match(app, /window\.G_DIRE = \{ ouvrir: /);
  assert.match(app, /const chargerDire = \(\) => import\("\.\/dire\.mjs"\)/);
  assert.doesNotMatch(app, /from "\.\/dire\.mjs"/, "dire.mjs n'entre pas dans le code du démarrage");
  assert.doesNotMatch(app, /bouton-plus|ouvrirNouveau/);
  const dire = lire("js/dire.mjs");
  // « Ce truc ne va pas » seulement quand le lot Signaler a posé son contrat.
  assert.match(dire, /window\.G_SIGNALER && typeof window\.G_SIGNALER\.ouvrir === "function"/);
  assert.match(dire, /navigator\.clipboard\.readText/);
  const sw = lire("sw.js");
  assert.match(sw, /url = `\$\{racine\}\$\{u\.search\}#\/\$\{entite \?/);
  assert.match(app, /if \(\/\^#\\\/\\\?\/\.test\(location\.hash\)\) history\.replaceState\(history\.state, "", "#\/"\);/);
});
