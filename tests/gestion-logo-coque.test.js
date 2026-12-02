// Défaut vu en production le 02.12.2026 : le logo de la coque (barre latérale, bandeau mobile, coque simple) restait sur le repli
// « /images/gestion-reprise/… » alors que les documents de la même page montraient l'image du Storage.
// Cause 1 : les adresses signées arrivent après le premier rendu (signerImages en tâche de fond) ; etat.db est refait, mais la coque,
// gardée tant que sa clé ne change pas, n'était jamais mise à jour. Cause 2 : sur gestion.zwaldtravelplanner.com, la règle « tout le
// reste vers /gestion/ » de src/_redirects renvoyait le repli en 301 vers l'outil (du HTML), donc l'image du repli ne se chargeait pas.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const lire = (p) => fs.readFileSync(require.resolve(p), "utf8");
const APP = lire("../src/gestion/js/app.mjs");
const ETAT = lire("../src/gestion/js/etat.mjs");
const REDIRECTS = lire("../src/_redirects");

test("les adresses signées arrivées après le rendu remettent à jour les logos de la coque", () => {
  // Les deux appels de signerImages préviennent l'écran, après avoir refait etat.db.
  assert.equal((ETAT.match(/signerImages\(\)\.then\(apresSignature\)/g) || []).length, 2);
  assert.match(ETAT, /const apresSignature = [^\n]*rebatir\(\)[^\n]*dispatchEvent\(new Event\("gestion:images"\)\)/);
  assert.match(APP, /addEventListener\("gestion:images", majLogosCoque\)/);
  // Les trois logos de la coque passent par logoCoque (élément toujours présent, caché sans logo), jamais par un <img> écrit à part.
  assert.equal((APP.match(/logoCoque\(/g) || []).length, 3, "menu + barre du haut + coque simple");
});

test("sur le sous-domaine, le repli des anciennes images est servi avant la règle « tout vers /gestion/ »", () => {
  const lignes = REDIRECTS.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
  const repli = lignes.findIndex((l) => /^https:\/\/gestion\.zwaldtravelplanner\.com\/images\/gestion-reprise\/\*\s+\/images\/gestion-reprise\/:splat\s+200!/.test(l));
  const toutVersOutil = lignes.findIndex((l) => /^https:\/\/gestion\.zwaldtravelplanner\.com\/\*\s/.test(l));
  assert.ok(repli >= 0, "règle du repli présente");
  assert.ok(repli < toutVersOutil, "avant la règle générale");
  // Le chemin servi est bien celui du repli de l'outil.
  assert.match(lire("../src/gestion/js/images-entreprise.mjs"), /export const REPLI_ANCIENS = "\/images\/gestion-reprise\/";/);
});
