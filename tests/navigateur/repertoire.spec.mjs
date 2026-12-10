// Répertoire (07.12.2026) : une saisie commencée sur la fiche client ne se perd ni à un changement d'onglet, ni au rafraîchissement
// automatique, et fermer l'onglet du navigateur demande d'abord.
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

// Un collègue enregistre ailleurs : la démo écrite « dans un autre onglet » prévient celui-ci, qui relit.
const collegueEnregistre = (page) =>
  page.evaluate(() => {
    const cle = "gestion-zwald-demo-v13";
    const d = JSON.parse(localStorage.getItem(cle));
    d.clients[d.clients.length - 1].notes = "écrit par un collègue";
    localStorage.setItem(cle, JSON.stringify(d));
    window.dispatchEvent(new StorageEvent("storage", { key: cle }));
  });
const fermetureRetenue = (page) =>
  page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });

for (const [ecran, viewport] of [["ordinateur", ORDINATEUR], ["téléphone", TELEPHONE]]) {
  test.describe(ecran, () => {
    test.use({ viewport, hasTouch: ecran === "téléphone" });
    test("fiche client : la saisie n'est perdue ni au rafraîchissement ni à la fermeture", async ({ gestion, page }) => {
      await gestion.demo("?demo");
      await gestion.aller("#/clients");
      await gestion.neuf(() => page.locator('main a[href^="#/client/"]').locator("visible=true").first().click());
      const onglets = page.locator(".cf-onglets a");
      await onglets.nth(1).click();
      expect(await fermetureRetenue(page), "rien de tapé : on ferme sans question").toBe(false);
      await page.locator("#c-notes").fill("à ne pas perdre");
      expect(await fermetureRetenue(page), "saisie en cours : fermer demande").toBe(true);
      await onglets.nth(0).click();
      await collegueEnregistre(page);
      // Le redessin partirait au plus tard après la relecture (800 ms) et la ronde suivante (2 s).
      await page.waitForTimeout(3500);
      await onglets.nth(1).click();
      await expect(page.locator("#c-notes")).toHaveValue("à ne pas perdre");
      await gestion.sain();
    });
  });
}
