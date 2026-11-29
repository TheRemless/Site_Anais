// WA-08 (vague 2 du 29.11.2026) : recherche dans la liste et dans la conversation. Rejoué dans la démo à 1440 et 390 : « sunset » dans la
// liste donne le message surligné, le clic ouvre la conversation sur la bulle mise en évidence ; la loupe du fil donne « 1 sur 1 »,
// Entrée amène le passage, Échap ferme et rend le focus à la loupe. Droits : whatsapp_rechercher (migration 70) est « security invoker »,
// contrôle whatsapp_lit puis laisse la RLS choisir les lignes par entreprise, et écarte les contacts personnels.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as R from "../src/gestion/js/whatsapp-recherche-calc.mjs";
import { EN_FLUIDE } from "../src/gestion/js/i18n-en-fluide.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("WA-08 : sans casse ni accents, positions dans le texte d'origine", () => {
  assert.equal(R.normaliser("Réservé À Ko Lanta"), "reserve a ko lanta");
  assert.deepEqual(R.occurrences("Le café, puis le CAFE.", "cafe"), [[3, 7], [17, 21]]);
  assert.deepEqual(R.occurrences("Ça va", "ca"), [[0, 2]]);
  assert.deepEqual(R.occurrences("abc", "a"), [], "rien sous 2 caractères");
  assert.equal(R.requete("  sun   set "), "sun set");
  assert.deepEqual(R.morceaux("The sunset, the Sunset", "sunset"), [{ texte: "The ", trouve: false }, { texte: "sunset", trouve: true }, { texte: ", the ", trouve: false }, { texte: "Sunset", trouve: true }]);
});

test("WA-08 : une conversation par son nom, son dernier message ou son numéro", () => {
  const c = { nom: "Léa Moreau", telephone: "+44 7700 900311", apercu: "And can we bring 3 big suitcases?" };
  assert.equal(R.conversationCorrespond(c, "lea"), true);
  assert.equal(R.conversationCorrespond(c, "moreau suitcases"), true, "chaque mot, n'importe où");
  assert.equal(R.conversationCorrespond(c, "lea paris"), false);
  assert.equal(R.conversationCorrespond(c, "900311"), true, "par le numéro");
  assert.equal(R.conversationCorrespond(c, "7700 900"), true);
  assert.equal(R.conversationCorrespond(c, "3 big"), true, "des chiffres dans un texte ne sont pas un numéro");
  assert.equal(R.conversationCorrespond(c, "x"), false);
});

test("WA-08 : extrait autour du passage, résultats de la base triés et bornés aux conversations connues", () => {
  const long = `${"a ".repeat(100)}rendez-vous au port ${"b ".repeat(100)}`;
  const e = R.extrait(long, "port", 60);
  assert.ok(e.startsWith("…") && e.endsWith("…") && e.includes("port"), e);
  assert.equal(R.extrait("court", "c"), "court");
  const convs = new Map([["c1", {}], ["c2", {}]]);
  const r = R.resultatsMessages([{ conversation_id: "c1", message_id: "m1", envoye_le: "2026-11-28" }, { conversation_id: "c9", message_id: "m9", envoye_le: "2026-11-29" }, { conversation_id: "c2", message_id: "m2", envoye_le: "2026-11-29" }, { conversation_id: "c2", message_id: "m2", envoye_le: "2026-11-29" }], convs);
  assert.deepEqual(r.map((x) => x.message_id), ["m2", "m1"], "plus récent d'abord, sans doublon, jamais une conversation inconnue de l'écran");
  assert.equal(R.positionSuivante(0, 5, -1), 4);
  assert.equal(R.positionSuivante(4, 5, 1), 0);
  assert.equal(R.positionSuivante(0, 0, 1), -1);
});

test("WA-08 : branchements de l'écran, droits côté base", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /etat\.store\.whatsappRechercher\(q, \{ lim: 30 \}\)/);
  assert.match(vue, /href: `#\/whatsapp\?c=\$\{encodeURIComponent\(r\.conversation_id\)\}&m=\$\{encodeURIComponent\(r\.message_id\)\}`/, "saut au message par messageCible");
  assert.match(vue, /CSS\.highlights\.set\("wa-trouve"/, "surlignage sans toucher aux bulles");
  assert.match(vue, /t\.bulle\.classList\.add\(t === actif \? "wa-trouvee-active" : "wa-trouvee"\)/, "repli sans l'API");
  assert.match(vue, /if \(rechercheFil\.id && rechercheFil\.id !== id\) fermerRechercheFil\(false\);/, "la recherche du fil ne suit pas dans une autre conversation");
  assert.match(vue, /requete\(rechercheListe\.q\) \? null : choix\.noeud/, "pendant une recherche, les filtres laissent la place aux résultats");
  const sql = lire("docs/gestion/migration-70-whatsapp-nom.sql");
  assert.match(sql, /language plpgsql stable security invoker/);
  assert.match(sql, /if org is null or not whatsapp_lit\(null, org\) then/);
  assert.match(sql, /c\.reponses <> 'jamais'/);
  assert.match(lire("src/gestion/css/app.css"), /::highlight\(wa-trouve-actif\)/);
  for (const t of ["Nom, numéro ou message", "Rechercher dans la conversation", "Aucun résultat dans les messages chargés", "{n} conversations", "1 message"]) assert.ok(EN_FLUIDE[t], t);
});
