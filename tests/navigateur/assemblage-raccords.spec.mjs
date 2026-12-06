// Assemblage de la refonte (06.12.2026) : les raccords entre lots, joués dans l'application elle-même (démo), au téléphone et au bureau, en français et
// en anglais. « Ce que l'Assistant a fait » dans Plus dès le premier dessin ; demandes du site dans la palette « / » ; bouton WhatsApp de la fiche qui
// propose les modèles ; « Reporter, date à fixer » puis « Défaire » ; « Relancer le solde » de l'Agence dans « À faire ». Les calculs : tests/gestion-assemblage-raccords.test.js.
import { test, expect } from "./aides.mjs";

const TELEPHONE = { width: 402, height: 750 };
const BUREAU = { width: 1440, height: 900 };
const sansDefilementDeCote = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const langue of ["fr", "en"]) {
  test.describe(`raccords, ${langue}`, () => {
    test.use({ langue });
    test.afterEach(({ gestion }) => gestion.sain());

    test("téléphone : Plus porte « Ce que l'Assistant a fait » une fois, la feuille Dire « Ce truc ne va pas » une fois", async ({ gestion, page }) => {
      await page.setViewportSize(TELEPHONE);
      await gestion.demo("?demo");
      await gestion.entreprise("Excursions démo");
      await page.locator('.barre-onglets [data-cle="plus"]').click();
      const plus = gestion.dialogue();
      await expect(plus.locator('a[href="#/agent/historique"]')).toHaveCount(1);
      await expect(plus.locator('a[href="#/agent"]')).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.locator(".barre-onglets .bouton-dire").click();
      const dire = page.locator(".modal-fond .modal.dire");
      await expect(dire).toBeVisible();
      await expect(dire.getByRole("button", { name: gestion.t("Ce truc ne va pas") })).toHaveCount(1);
      await page.keyboard.press("Escape");
      expect(await sansDefilementDeCote(page)).toBe(true);
    });

    test("bureau : la palette « / » trouve une demande du site, mots dans n'importe quel ordre", async ({ gestion, page }) => {
      await page.setViewportSize(BUREAU);
      await gestion.demo("?demo");
      await gestion.entreprise("Excursions démo");
      await page.keyboard.press("/");
      const champ = page.locator("#palette-champ");
      await expect(champ).toBeFocused();
      await champ.fill("islands keller");
      const groupe = page.locator(".palette-liste .palette-groupe", { hasText: gestion.t("Demandes du site") });
      await expect(groupe).toHaveCount(1);
      await expect(page.locator(".palette-liste [role=option]", { hasText: "Anna Keller" })).toHaveCount(1);
      await gestion.neuf(() => page.keyboard.press("Enter"));
      expect(await gestion.hash()).toBe("#/demandes");
    });
  });
}

test.describe("fiche et Aujourd'hui", () => {
  test.afterEach(({ gestion }) => gestion.sain());

  for (const [viewport, nom] of [[TELEPHONE, "téléphone"], [BUREAU, "bureau"]]) {
    test(`${nom} : le bouton WhatsApp ouvre les modèles ; « Reporter, date à fixer » puis « Défaire » remet la date`, async ({ gestion, page }) => {
      await page.setViewportSize(viewport);
      await gestion.demo("?demo");
      await gestion.entreprise("Excursions démo");
      // Un dossier à plusieurs services, l'un avec un partenaire (le geste « changer » le demande) et une date.
      // Lu dans les données de la démo (gardées dans le navigateur) : le code de l'application est regroupé, ses modules ne s'importent pas d'ici.
      const donnees = await gestion.donnees("?demo");
      const excursions = donnees.entites.find((e) => e.nom === "Excursions démo").id;
      const r = donnees.reservations.find((x) => x.entite_id === excursions && x.partenaire_id && x.date_service && x.statut !== "annule" && donnees.reservations.filter((y) => y.dossier_id === x.dossier_id && y.libelle !== x.libelle).length > 0);
      const cible = { dossier: r.dossier_id, id: r.id, libelle: r.libelle, date: r.date_service };
      await gestion.aller(`#/dossier/${cible.dossier}`);
      // WhatsApp : les modèles du dossier, jamais une conversation vide.
      const bouton = viewport === TELEPHONE ? page.locator(".barre-dossier").getByRole("button", { name: gestion.t("Écrire au client sur WhatsApp") }) : page.locator(".fiche-actions").getByRole("button", { name: gestion.t("WhatsApp") });
      await bouton.click();
      await expect(gestion.dialogue().locator("#msg-texte")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // Reporter puis défaire.
      await page.getByRole("button", { name: gestion.t("Plus d'actions : {libelle}", { libelle: cible.libelle }) }).click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Changer le jour, l'heure ou les personnes") }).click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Reporter, date à fixer") }).click();
      // Le message de report s'ouvre, raison « autre » : la météo n'est pas supposée.
      await expect(gestion.dialogue().locator("#msg-texte")).toBeVisible();
      const date = async () => (await gestion.donnees("?demo")).reservations.find((x) => x.id === cible.id).date_service;
      expect(await date()).toBeFalsy();
      await page.locator("#toasts").getByRole("button", { name: gestion.t("Défaire") }).click();
      await expect.poll(date).toBe(cible.date);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await sansDefilementDeCote(page)).toBe(true);
    });
  }

  test("téléphone : « Relancer le solde » de l'Agence dans « À faire » ouvre la relance en français", async ({ gestion, page }) => {
    await page.setViewportSize(TELEPHONE);
    await gestion.demo("?demo");
    await gestion.entreprise("Agence démo");
    // La démo a un dossier à l'acompte dont le départ approche : l'échéance du solde (départ moins le délai des conditions) est passée.
    await page.getByRole("button", { name: gestion.t("À faire") }).first().click();
    const relance = page.getByRole("button", { name: gestion.t("Relancer le solde") }).first();
    await expect(relance).toBeVisible();
    expect((await relance.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await relance.click();
    await expect(page.locator("#msg-texte")).toHaveValue(/il reste .+ à régler pour votre voyage/);
    expect(await page.locator("#msg-langue").inputValue()).toBe("fr");
    await page.keyboard.press("Escape");
  });
});
