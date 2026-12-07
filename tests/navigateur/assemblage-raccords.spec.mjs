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
      // Refonte fidèle (07.12.2026) : un seul bouton, dans la tête de la fiche, au téléphone (à côté d'« Appeler ») comme au bureau.
      const bouton = page.locator(".fiche-actions").getByRole("button", { name: gestion.t("WhatsApp") });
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

// Constat du 06.12.2026 : au téléphone, un champ qui prend le focus en bas de la fiche passait sous la barre d'action collante et la barre du bas.
test("téléphone, fiche de l'agence : « Montant reçu » de « Enregistrer un paiement » reste entièrement visible au-dessus des deux barres", async ({ gestion, page }) => {
  await page.setViewportSize(TELEPHONE);
  await gestion.demo("?demo");
  await gestion.entreprise("Agence démo");
  const donnees = await gestion.donnees("?demo");
  const agence = donnees.entites.find((e) => e.nom === "Agence démo").id;
  const plafond = () => page.evaluate(() => Math.min(innerHeight, ...[".barre-action", ".barre-onglets"].map((s) => document.querySelector(s)).filter((n) => n && n.getClientRects().length).map((n) => n.getBoundingClientRect().top)));
  const depasse = async (champ) => { const b = await champ.boundingBox(); return b.y + b.height - (await plafond()); };
  let essaye = 0;
  for (const d of donnees.dossiers.filter((x) => x.entite_id === agence && !x.annule)) {
    await gestion.aller(`#/dossier/${d.id}`);
    // Refonte fidèle (07.12.2026) : « Encaisser » du pied collé ouvre la section des paiements et son formulaire.
    const ouvrir = page.locator(".f-pied").getByRole("button", { name: gestion.t("Encaisser"), exact: true }).first();
    if (!(await page.locator(".barre-action").count()) || !(await ouvrir.count())) continue;
    await page.evaluate(() => window.scrollTo(0, 0));
    // 1. Le formulaire ouvert par son bouton : le champ du montant prend le focus au-dessus des barres.
    await ouvrir.click();
    const champ = page.locator(".zone-paiement input[inputmode=decimal]").first();
    await expect(champ).toBeFocused();
    await expect.poll(() => depasse(champ), { message: "ouvert par son bouton, le champ est au-dessus des barres" }).toBeLessThanOrEqual(0.5);
    // 2. Le champ touché alors qu'il est à moitié sous les barres (le navigateur le croit visible et ne défile pas) : la page remonte.
    await champ.evaluate((n) => n.blur());
    await page.evaluate(() => {
      const c = document.querySelector(".zone-paiement input[inputmode=decimal]");
      const barres = [".barre-action", ".barre-onglets"].map((s) => document.querySelector(s)).filter((n) => n && n.getClientRects().length).map((n) => n.getBoundingClientRect().top);
      window.scrollBy(0, c.getBoundingClientRect().top - (Math.min(innerHeight, ...barres) - 12));
    });
    expect(await depasse(champ), "placé à moitié sous les barres").toBeGreaterThan(0);
    const boite = await champ.boundingBox();
    await page.mouse.click(boite.x + 20, boite.y + 4);
    await expect(champ).toBeFocused();
    await expect.poll(() => depasse(champ), { message: "touché, le champ remonte au-dessus des barres" }).toBeLessThanOrEqual(0.5);
    expect((await champ.boundingBox()).y, "et son haut reste à l'écran").toBeGreaterThanOrEqual(0);
    essaye++;
    break;
  }
  expect(essaye, "une fiche de l'agence avec la barre d'action et le formulaire de paiement").toBe(1);
});

// Décision du 06.12.2026, D18 (b), migration 280 : une demande classée (ou refusée) se remet en attente, confirmée avant d'écrire.
test("bureau : classer une demande du site puis la remettre en attente, elle revient dans « À traiter »", async ({ gestion, page }) => {
  await page.setViewportSize(BUREAU);
  await gestion.demo("?demo");
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/demandes");
  const premiere = page.locator(".dsite-carte").first();
  const nom = (await premiere.locator("strong, h3").first().innerText()).trim();
  const avant = await page.locator(".dsite-carte").count();
  // Refonte fidèle (maquette D) : « Classer » est dans le menu « … » de la ligne, à côté de « Confirmer ».
  await premiere.locator(".dsite-plus-gestes").click();
  await page.getByRole("menuitem", { name: gestion.t("Classer"), exact: true }).click();
  await gestion.dialogue().getByRole("button", { name: gestion.t("Classer"), exact: true }).click();
  await expect(page.locator(".dsite-carte")).toHaveCount(avant - 1);
  await gestion.aller("#/demandes?onglet=toutes");
  const classee = page.locator(".dsite-carte", { hasText: nom }).filter({ has: page.getByRole("button", { name: gestion.t("Remettre en attente") }) }).first();
  await classee.getByRole("button", { name: gestion.t("Remettre en attente") }).click();
  await gestion.dialogue().getByRole("button", { name: gestion.t("Remettre en attente") }).click();
  await expect(page.locator("#toasts")).toContainText(gestion.t("Demande remise en attente : elle est de nouveau à traiter."));
  await gestion.aller("#/demandes?onglet=a_traiter");
  await expect(page.locator(".dsite-carte")).toHaveCount(avant);
});
