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
          const nomAvant = await panneauDossier.locator("h2.f-titre").innerText();
          await expect(panneauDossier.locator(".pd-nav .num")).toContainText("1");
          // Au premier dossier, « précédent » est grisé ; suivant puis précédent, tant que la liste a plus d'un dossier.
          await expect(panneauDossier.locator(".pd-voisin").nth(0)).toBeDisabled();
          if (total > 1) {
            await panneauDossier.locator(".pd-voisin").nth(1).click();
            await expect(panneauDossier.locator(".pd-nav .num")).toContainText("2");
            await expect(panneauDossier.locator("h2.f-titre")).not.toHaveText(nomAvant);
            await panneauDossier.locator(".pd-voisin").nth(0).click();
            await expect(panneauDossier.locator("h2.f-titre")).toHaveText(nomAvant);
          } else await expect(panneauDossier.locator(".pd-voisin").nth(1)).toBeDisabled();
          // Ouvrir la fiche, revenir : même dossier, même place.
          await gestion.neuf(() => panneauDossier.locator(".pd-actions a").click());
          expect(await gestion.hash()).toMatch(/^#\/dossier\//);
          await gestion.sain();
          await gestion.neuf(() => page.goBack());
          await expect(page.locator(".panneau-dossier h2.f-titre")).toHaveText(nomAvant);
          await expect(page.locator("tr.ligne-choisie")).toHaveCount(1);
          // Fermer rend la place à la liste.
          await page.locator(".panneau-dossier .pd-actions > button").click();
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

// Panneau (07.12.2026) : un second clic, un double-clic ou Entrée ouvrent la fiche ; ↑ et ↓ changent de ligne ; et aucune ligne ne bouge quand
// le panneau s'ouvre (sinon le second clic d'un double-clic tombe sur un autre client).
const places = (page) => page.evaluate(() => [...document.querySelectorAll("tr.ligne-dossier")].slice(0, 8).map((r) => { const b = r.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)].join(" "); }));

for (const largeur of [1240, 1280, 1440, 1920]) {
  test.describe(`panneau, ${largeur} px`, () => {
    test.use({ viewport: { width: largeur, height: 900 } });
    test("liste des dossiers : aucune ligne ne bouge, le champ de recherche reste entier", async ({ gestion, page }) => {
      for (const recherche of ["?demo", "?demo=agence"]) {
        await gestion.demo(recherche, { adresse: "#/dossiers" });
        const lignes = page.locator("tr.ligne-dossier");
        await expect(lignes.first()).toHaveAttribute("tabindex", "0");
        const avant = await places(page);
        const chercheAvant = await page.locator("#filtre-recherche").boundingBox();
        await lignes.nth(1).locator("td.col-date").click();
        await expect(page.locator(".panneau-dossier h2.f-titre")).toBeVisible();
        await expect(page.locator(".panneau-dossier[aria-busy]")).toHaveCount(0);
        expect(await places(page)).toEqual(avant);
        expect(await page.locator("#filtre-recherche").boundingBox()).toEqual(chercheAvant);
        await page.keyboard.press("Escape");
        await expect(page.locator(".panneau-dossier")).toHaveCount(0);
        await gestion.sain();
      }
    });
  });
}

test.describe("ouvrir la fiche, 1440 px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("liste des dossiers : second clic, double-clic, Entrée, flèches, nom du client", async ({ gestion, page }) => {
    await gestion.demo("?demo", { adresse: "#/dossiers" });
    const lignes = page.locator("tr.ligne-dossier");
    const titre = page.locator(".panneau-dossier h2.f-titre");
    const nom = (i) => lignes.nth(i).locator("td.col-client a").innerText();
    const revenir = async () => {
      expect(await gestion.hash()).toMatch(/^#\/dossier\//);
      await gestion.sain();
      await gestion.neuf(() => page.goBack());
      await expect(titre).toBeVisible();
    };
    // Second clic sur la ligne choisie.
    await lignes.nth(0).locator("td.col-date").click();
    await expect(titre).toHaveText(await nom(0));
    await gestion.neuf(() => lignes.nth(0).locator("td.col-date").click());
    await revenir();
    await page.keyboard.press("Escape");
    await expect(titre).toHaveCount(0);
    // Double-clic sur une autre ligne.
    const second = await nom(1);
    await gestion.neuf(() => lignes.nth(1).locator("td.col-date").dblclick());
    await revenir();
    await expect(titre).toHaveText(second);
    // Le nom du client : l'aperçu d'abord, la fiche au second clic.
    await lignes.nth(2).locator("td.col-client a").click();
    await expect(titre).toHaveText(await nom(2));
    expect(await gestion.hash()).toMatch(/^#\/dossiers/);
    // ↓ et ↑ passent d'un dossier à l'autre, le panneau suit.
    await lignes.nth(2).focus();
    await page.keyboard.press("ArrowDown");
    await expect(titre).toHaveText(await nom(3));
    await expect(lignes.nth(3)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(titre).toHaveText(await nom(2));
    // Entrée sur la ligne choisie.
    await gestion.neuf(() => page.keyboard.press("Enter"));
    await revenir();
    await gestion.sain();
  });

  test("liste des dossiers : encaisser en partie, corriger puis retirer sans quitter la liste", async ({ gestion, page }) => {
    await gestion.demo("?demo", { adresse: "#/dossiers?onglet=encaisser" });
    // La première ligne qui propose « Encaisser » : un dossier au devis jamais envoyé propose d'abord l'envoi, comme sa fiche.
    const ligne = page.locator("tr.ligne-dossier").filter({ has: page.locator("a.lst-etape[data-etape=paiement]") }).first();
    const nom = await ligne.locator("td.col-client a").innerText();
    // « Encaisser » dans la colonne « Prochaine étape » ouvre la saisie, pour ce client.
    await ligne.locator("a.lst-etape[data-etape=paiement]").click();
    const fenetre = page.getByRole("dialog");
    await expect(fenetre).toContainText(nom);
    // Fermée puis rouverte, la même saisie garde ses champs.
    await page.keyboard.press("Escape");
    await expect(fenetre).toHaveCount(0);
    await page.locator(".panneau-dossier .f-rail [data-geste=paiement]").first().click();
    await expect(fenetre.locator("#form-paiement")).toHaveCount(1);
    await fenetre.locator("#p-montant").fill("100");
    await fenetre.locator("#form-paiement button[type=submit]").click();
    await expect(fenetre).toHaveCount(0);
    const panneau = page.locator(".panneau-dossier");
    await expect(panneau.locator("h2.f-titre")).toHaveText(nom);
    await expect(panneau.locator(".f-rail-argent")).toContainText("100");
    expect(await gestion.hash()).toMatch(/^#\/dossiers/);
    await panneau.locator("#f-onglet-paiements").click();
    await expect(panneau.locator(".tableau tbody tr").first()).toBeVisible();
    await panneau.getByRole("button", { name: /^Corriger le paiement/ }).last().click();
    await page.getByRole("dialog").locator("#pc-montant").fill("120");
    await page.getByRole("dialog").locator("button[type=submit]").click();
    await expect(panneau.locator(".f-rail-argent")).toContainText("120");
    await panneau.getByRole("button", { name: /^Retirer le paiement/ }).last().click();
    await page.getByRole("dialog").locator("#motif-saisie").fill("Saisi par erreur");
    await page.getByRole("dialog").locator("button[type=submit]").click();
    await expect(panneau.locator(".paiement-retire")).toHaveCount(1);
    await expect(panneau.locator("h2.f-titre")).toHaveText(nom);
    await gestion.sain();
  });
});

test.describe("panneau et recherche, 1440 px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("liste des dossiers : chercher ne relit pas le dossier ouvert, Échap garde le champ, un lien ne crée pas de facture", async ({ gestion, page }) => {
    await gestion.demo("?demo", { adresse: "#/dossiers" });
    const lignes = page.locator("tr.ligne-dossier");
    const nom = await lignes.nth(1).locator("td.col-client a").innerText();
    await lignes.nth(1).locator("td.col-date").click();
    const panneau = page.locator(".panneau-dossier");
    await expect(panneau.locator("h2.f-titre")).toHaveText(nom);
    await expect(page.locator(".panneau-dossier[aria-busy]")).toHaveCount(0);
    await panneau.evaluate((p) => (p.dataset.temoin = "1"));
    const champ = page.locator("#filtre-recherche");
    await champ.click();
    await champ.pressSequentially(nom.split(" ")[0]);
    await expect(panneau).toHaveAttribute("data-temoin", "1");
    await expect(panneau.locator(".pd-nav .num")).toContainText("1 /");
    await page.keyboard.press("Escape");
    await expect(champ).toBeFocused();
    await champ.fill("");
    // « Créer la facture » montre le dossier : la facture ne se crée qu'en touchant le bouton du panneau.
    await panneau.getByRole("button", { name: "Fermer le détail" }).click();
    const creer = page.locator("a.lst-etape[data-etape=facture]").first();
    if (await creer.count()) {
      await creer.click();
      await expect(page.locator(".panneau-dossier .f-rail [data-geste]").first()).toBeVisible();
      await page.waitForTimeout(500);
      expect(await gestion.hash()).toMatch(/^#\/dossiers/);
    }
    await gestion.sain();
  });
});

test.describe("sans panneau, 1180 px", () => {
  test.use({ viewport: { width: 1180, height: 820 } });
  test("liste des dossiers : un clic sur la ligne ouvre la fiche", async ({ gestion, page }) => {
    await gestion.demo("?demo", { adresse: "#/dossiers" });
    await expect(page.locator("tr.ligne-dossier").first()).toHaveAttribute("tabindex", "0");
    await gestion.neuf(() => page.locator("tr.ligne-dossier").first().locator("td.col-date").click());
    expect(await gestion.hash()).toMatch(/^#\/dossier\//);
    await expect(page.locator(".panneau-dossier")).toHaveCount(0);
    await gestion.sain();
  });
});
