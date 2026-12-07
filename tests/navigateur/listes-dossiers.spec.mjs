// Liste des dossiers (refonte, D13 et D16) : panneau de détail au bureau, recherche par mots et téléphone, pied de liste, téléphone sans panneau.
import { test, expect } from "./aides.mjs";

const FORMATS = [[{ width: 1440, height: 900 }, true], [{ width: 1280, height: 800 }, true], [{ width: 402, height: 800 }, false], [{ width: 375, height: 700 }, false]];

for (const recherche of ["?demo", "?demo=agence"]) {
  for (const langue of ["fr", "en"]) {
    for (const [viewport, panneau] of FORMATS) {
      test.describe(`${recherche}, ${viewport.width} px, ${langue}`, () => {
        test.use({ viewport, langue });

        test("liste des dossiers : panneau, voisins, retour de la fiche, recherche, pied de liste, aucun défilement horizontal", async ({ gestion, page }) => {
          await gestion.demo(recherche, { adresse: "#/dossiers" });
          // Refonte fidèle (07.12.2026) : au bureau le pied de la boîte, au téléphone la ligne des totaux sous les sélecteurs (maquette D).
          const totaux = page.locator(panneau ? ".pied-liste" : ".lst-outils .lst-somme").first();
          await expect(totaux).toBeVisible();
          const lignes = page.locator("tr.ligne-dossier");
          const nb = async () => (panneau ? lignes.count() : page.locator("ul.lst-dossiers-liste > li").count());
          expect(await nb()).toBeGreaterThan(0);
          // Les totaux disent le nombre de dossiers ou les montants de la liste filtrée.
          expect(await totaux.innerText()).toMatch(/\d/);
          const sansDefilement = () => page.evaluate(() => {
            const trop = [...document.querySelectorAll("#app *")].filter((n) => n.getBoundingClientRect().right > window.innerWidth + 1 && n.getClientRects().length && !n.closest(".bandeau-demo, .puces, .barre-basse, .bouton-plus, [hidden], .visuellement-cache")).map((n) => `${n.tagName}.${n.className}`).slice(0, 5);
            return trop.length === 0 ? true : trop.join(" ");
          });
          expect(await sansDefilement(), "défilement horizontal").toBe(true);

          if (!panneau) {
            await expect(page.locator(".panneau-dossier")).toHaveCount(0);
            // Au téléphone, la fiche s'ouvre comme avant.
            await gestion.neuf(() => page.locator("ul.lst-dossiers-liste a[data-dossier-lien]").first().click());
            expect(await gestion.hash()).toMatch(/^#\/dossier\//);
            await gestion.sain();
            return;
          }

          // Un clic dans une cellule ouvre le panneau sans quitter la liste.
          const total = await lignes.count();
          await lignes.nth(0).locator("td").nth(3).click();
          const panneauDossier = page.locator(".panneau-dossier");
          await expect(panneauDossier).toBeVisible();
          expect(await gestion.hash()).toMatch(/^#\/dossiers/);
          await expect(page.locator("tr.ligne-choisie")).toHaveCount(1);
          expect(await sansDefilement(), "défilement horizontal, panneau ouvert").toBe(true);
          const nomAvant = await panneauDossier.locator("h2").innerText();
          await expect(panneauDossier.locator(".pd-nav .num")).toContainText("1");
          // Au premier dossier, « précédent » est grisé ; suivant puis précédent, tant que la liste a plus d'un dossier.
          await expect(panneauDossier.locator(".pd-voisin").nth(0)).toBeDisabled();
          if (total > 1) {
            await panneauDossier.locator(".pd-voisin").nth(1).click();
            await expect(panneauDossier.locator(".pd-nav .num")).toContainText("2");
            await expect(panneauDossier.locator("h2")).not.toHaveText(nomAvant);
            await panneauDossier.locator(".pd-voisin").nth(0).click();
            await expect(panneauDossier.locator("h2")).toHaveText(nomAvant);
          } else await expect(panneauDossier.locator(".pd-voisin").nth(1)).toBeDisabled();
          // Ouvrir la fiche, revenir : même dossier, même place.
          await gestion.neuf(() => panneauDossier.locator(".pd-actions a").click());
          expect(await gestion.hash()).toMatch(/^#\/dossier\//);
          await gestion.sain();
          await gestion.neuf(() => page.goBack());
          await expect(page.locator(".panneau-dossier h2")).toHaveText(nomAvant);
          await expect(page.locator("tr.ligne-choisie")).toHaveCount(1);
          // Fermer rend la place à la liste.
          await page.locator(".panneau-dossier .pd-actions button").click();
          await expect(page.locator(".panneau-dossier")).toHaveCount(0);

          // Recherche : les mots dans n'importe quel ordre, puis un mot qui n'existe pas.
          const champ = page.locator("#filtre-recherche");
          const [prenom, ...reste] = nomAvant.split(" ");
          await champ.fill(`${reste.join(" ")} ${prenom}`);
          expect(await lignes.count()).toBeGreaterThan(0);
          await expect(lignes.first()).toContainText(prenom);
          await champ.fill("zzzzqq");
          await expect(lignes).toHaveCount(0);
          await champ.fill("");
          await gestion.sain();
        });
      });
    }
  }
}

test.describe("clavier, 1440 px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("liste des dossiers : Entrée ouvre le panneau et y met le focus, « Suivant » garde le focus, Échap ferme et rend le focus à la ligne", async ({ gestion, page }) => {
    await gestion.demo("?demo", { adresse: "#/dossiers" });
    const lignes = page.locator("tr.ligne-dossier");
    await expect(lignes.first()).toHaveAttribute("tabindex", "0");
    await lignes.first().focus();
    await page.keyboard.press("Enter");
    const panneau = page.locator(".panneau-dossier");
    await expect(panneau).toBeFocused();
    // Un pas « Suivant » au clavier : le focus reste sur le bouton « Suivant ».
    await panneau.locator(".pd-voisin").nth(1).focus();
    await page.keyboard.press("Enter");
    await expect(panneau.locator(".pd-nav .num")).toContainText("2");
    await expect(page.locator(".panneau-dossier .pd-voisin").nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panneau).toHaveCount(0);
    await expect(page.locator("tr.ligne-dossier").nth(1)).toBeFocused();
  });
});
