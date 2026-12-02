// Démarrage (js/app.mjs) et abonnement : Zwald et les comptes sans entreprise gardent leur écran.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

// Le démarrage de tous les comptes passe par afficher() : la question de la suspension n'y est posée qu'à un compte rattaché à une organisation et
// sans aucune entreprise, et toute absence de réponse garde l'écran d'avant. Rien n'est chargé chez l'organisation éditrice.
test("app.mjs : Zwald et un compte sans entreprise gardent leur écran", () => {
  const app = lire("src/gestion/js/app.mjs");
  const i = app.indexOf("const suspendu = ");
  const ligne = app.slice(i, app.indexOf("\n", i));
  assert.match(ligne, /^const suspendu = !entiteActive\(\) && etat\.moi && etat\.moi\.organisation_id \? await import\("\.\/views\/abonnement\.mjs"\)\.then\(.*\)\.catch\(\(\) => null\) : null;$/);
  assert.match(app.slice(i), /^[^\n]+\n  if \(suspendu\) return void [^\n]+\n  if \(!entiteActive\(\)\) \{/, "sans suspension, le bloc d'avant suit aussitôt");
  assert.match(lire("src/gestion/js/views/abonnement.mjs"), /const A = await lire\(\)\.catch\(\(\) => null\);\n  if \(!accesSuspendu\(A\)\) return null;/);
  assert.match(app, /const zoneAbonnement = \(\) => \{\n  if \(\(organisation\(\) \|\| \{\}\)\.hors_cycle !== false\) return null;/);
  assert.doesNotMatch(app, /^import .*(abonnement|editeur-agences)/m, "aucune vue du lot dans le premier écran");
});
