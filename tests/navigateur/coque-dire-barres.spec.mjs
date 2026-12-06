// Barres de défilement classiques (Windows, Linux, et la CI) : `scrollbar-gutter: stable` garde leur place quand une fenêtre bloque le
// défilement ; le panneau Dire doit quand même toucher le bord droit, sans bande de fond de page à côté (CI de la PR 485 : 15 px).
// À part de coque-dire.spec.mjs : ce réglage du navigateur vaut pour tout le fichier.
import { test, expect } from "./aides.mjs";

test.use({ viewport: { width: 1440, height: 900 }, launchOptions: { args: ["--disable-features=OverlayScrollbar,OverlayScrollbars"] } });

const rect = (loc) => loc.evaluate((n) => n.getBoundingClientRect().toJSON());

for (const langue of ["fr", "en"]) {
  test.describe(langue, () => {
    test.use({ langue });
    test("le panneau touche le bord droit de la fenêtre, la page reste entière à sa gauche", async ({ gestion, page }) => {
      await gestion.demo("?demo");
      await page.locator(".bouton-dire-colonne").click();
      const panneau = page.locator(".modal-fond .modal.dire");
      await expect(panneau).toBeVisible();
      await expect.poll(async () => Math.round((await rect(panneau)).right)).toBe(1440);
      const p = await rect(panneau);
      expect((await rect(page.locator("#principal"))).right).toBeLessThanOrEqual(p.left);
      // Le bas du panneau aussi : le champ et ses boutons restent touchables entiers.
      for (const b of [".dire-coller", ".dire-envoyer"]) expect((await rect(page.locator(b))).right).toBeLessThanOrEqual(1440);
      await gestion.sain();
    });
  });
}
