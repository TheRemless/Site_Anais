// Chaque entrée du menu s'ouvre sans erreur, pour chaque utilisateur de démo et chacune de ses entreprises.
import { test, expect, ORDINATEUR } from "./aides.mjs";

test.use({ viewport: ORDINATEUR });

for (const recherche of ["?demo", "?demo=agence"]) {
  test(`menus ${recherche} : chaque entrée s'ouvre, chaque utilisateur, chaque entreprise`, async ({ gestion, page }) => {
    await gestion.demo(recherche);
    let ecrans = 0;
    for (const u of await gestion.utilisateurs()) {
      gestion.ici = u.nom;
      gestion.ou = u.nom;
      await gestion.utilisateur(u.id);
      await gestion.sain();
      const entreprises = await gestion.entreprises();
      for (const e of entreprises.length ? entreprises : [null]) {
        if (e) await gestion.entreprise(e);
        gestion.ici = [u.nom, e].filter(Boolean).join(", ");
        for (const { adresse, nom } of await gestion.menu()) {
          gestion.ou = `${gestion.ici}, ${nom} (${adresse})`;
          const lien = page.locator(`.menu-ecrans a[href="${adresse}"]`);
          // Refonte fidèle (07.12.2026) : les écrans qui ne sont pas de tous les jours se rangent dans « Plus », dépliable sous Réglages.
          if (!(await lien.isVisible())) await page.locator(".menu-plus > summary").click();
          if ((await gestion.hash()) !== adresse) await gestion.neuf(() => lien.click());
          // L'écran demandé, pas l'accueil où renvoie un écran fermé.
          await expect.soft(lien, gestion.ou).toHaveAttribute("aria-current");
          await gestion.sain();
          ecrans++;
        }
      }
    }
    // Garde-fou de l'essai lui-même : un menu illisible ne doit pas donner un essai vert et vide.
    expect(ecrans).toBeGreaterThan(recherche === "?demo" ? 100 : 25);
  });
}

test("langue : après le partenaire chauffeur (thaï), les personnes suivantes retrouvent la langue du navigateur", async ({ gestion, page }) => {
  await gestion.demo("?demo");
  const langue = () => page.evaluate(() => [localStorage.getItem("gestion-langue"), document.documentElement.lang]);
  const personnes = await gestion.utilisateurs();
  const chauffeur = personnes.findIndex((p) => p.nom.startsWith("Partenaire chauffeur"));
  expect(chauffeur).toBeGreaterThan(-1);
  await gestion.utilisateur(personnes[chauffeur].id);
  expect(await langue(), "le chauffeur lit sa langue sans qu'elle reste dans le navigateur").toEqual(["fr", "en"]);
  for (const p of personnes.slice(chauffeur + 1)) {
    await gestion.utilisateur(p.id);
    expect(await langue(), p.nom).toEqual(["fr", "fr"]);
  }
});

// L'aide des raccourcis arrive à l'ouverture (coque-aide.mjs, refonte fidèle du 07.12.2026) : la touche « ? » l'ouvre, sans erreur (relecture : un import manquait).
test("raccourcis : « ? » ouvre l'aide, Échap la ferme", async ({ gestion, page }) => {
  await gestion.demo("?demo");
  await page.locator("body").press("?");
  await expect(page.getByRole("dialog").last()).toContainText(gestion.t("Raccourcis clavier"));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await gestion.sain();
});
