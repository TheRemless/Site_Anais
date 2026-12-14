// Le remplissage automatique du navigateur (adresse, nom, e-mail enregistrés) envoie des « keydown » sans touche : `key` est absent.
// Un raccourci qui lisait `e.key.toLowerCase()` affichait alors « Une erreur est survenue » (signalé par Anaïs le 14.12.2026).
import { test, expect } from "./aides.mjs";

// Le même faux événement que celui du navigateur : un Event simple, sans `key`.
const toucheSansNom = (cible) => cible.evaluate((n) => n.dispatchEvent(new Event("keydown", { bubbles: true })));

test.beforeEach(async ({ gestion }) => {
  await gestion.demo("?demo");
});
test.afterEach(({ gestion }) => gestion.sain());

test("remplir un champ avec les données enregistrées ne montre aucune erreur", async ({ gestion, page }) => {
  await gestion.aller("#/dossiers/nouveau");
  const champ = page.locator("#principal input:visible").first();
  await champ.focus();
  await toucheSansNom(champ);
  await champ.fill("Marie Dupont");
  await toucheSansNom(champ);
  await expect(champ).toHaveValue("Marie Dupont");
  await expect(page.locator(".toast")).toHaveCount(0);
});
