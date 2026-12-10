// L'accueil ne porte pas la fenêtre de paiement d'un partenaire (relecture R438-03) : les cartes de service (views/reservations.mjs) n'ont besoin que
// du message d'un refus de la base (refus-paiement.mjs). Sans cela, l'écran Partenaires et la lecture des brochures entrent dans le premier écran et
// le budget de vitesse (tests/gestion-budget-vitesse.test.js, PR 438) casse.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const JS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/gestion/js");
test("R438-03 : reservations.mjs prend messageRefus dans refus-paiement.mjs, qui n'importe que les traductions", () => {
  const lire = (f) => fs.readFileSync(path.join(JS, f), "utf8");
  const imports = (f) => [...lire(f).matchAll(/^import[^;]*from "([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(imports("views/reservations.mjs").includes("../refus-paiement.mjs"));
  assert.ok(!imports("views/reservations.mjs").includes("./paiement-partenaire.mjs"));
  assert.deepEqual(imports("refus-paiement.mjs"), ["./i18n.mjs"]);
  // La fiche d'un dossier montre cette fenêtre : elle ne doit pas tirer l'écran Partenaires pour écrire un prix (même fichier que la PR 438).
  // Les prix viennent de l'entreprise de la ligne (contexte-entreprise.mjs), depuis l'écran Comptabilité.
  assert.ok(imports("views/paiement-partenaire.mjs").includes("../contexte-entreprise.mjs"));
  assert.ok(!imports("views/paiement-partenaire.mjs").includes("./partenaires.mjs"));
});
