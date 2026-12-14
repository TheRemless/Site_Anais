// Le parcours principal du lot « prix », à la main dans la démo, ordinateur et téléphone : une période de prix sur un tarif neuf, un champ
// de l'agence, puis une réservation dont le prix suit la date du service tant qu'elle n'est pas enregistrée, et ne change plus après.
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const DEMO = "?demo";
const ENTREPRISE = "Excursions démo";

for (const [ecran, viewport] of [["ordinateur", ORDINATEUR], ["téléphone", TELEPHONE]]) {
  test(`${ecran} : une saison, un champ de l'agence, et le prix d'un service suit sa date`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo(DEMO);
    await gestion.entreprise(ENTREPRISE);
    await gestion.aller("#/tarifs");
    const dialogue = () => gestion.dialogue();
    const enregistrer = () => dialogue().getByRole("button", { name: "Enregistrer", exact: true }).click();

    // Un tarif avec sa haute saison.
    await page.getByRole("button", { name: "Nouvelle prestation", exact: true }).click();
    const partenaire = await dialogue().locator("#x-part option").evaluateAll((o) => o.map((x) => x.value).filter((v) => v && v !== "aucun")[0]);
    await dialogue().locator("#x-part").selectOption(partenaire);
    await dialogue().locator("#x-famille").selectOption("excursion");
    await dialogue().locator("#x-lib").fill("Lagoon season cruise");
    await dialogue().locator("#x-prix").fill("1000");
    await dialogue().locator("#x-unite").selectOption("pp");
    await dialogue().locator("#tp-ajouter").click();
    await dialogue().locator("#tp-nom-0").fill("Haute saison");
    await dialogue().locator("#tp-du-0").fill("2026-11-01");
    await dialogue().locator("#tp-au-0").fill("2027-04-30");
    // Une période sans prix ne s'enregistre pas, et la raison se lit sous le champ.
    await enregistrer();
    await expect(dialogue().getByText("Indiquez au moins un prix pour cette période, ou retirez-la.").first()).toBeVisible();
    await dialogue().locator("#tp-prix-0").fill("1800");
    await dialogue().locator(".tp-essai > summary").click();
    await dialogue().locator("#tp-essai-date").fill("2026-12-10");
    await expect(dialogue().locator(".tp-essai-resultat strong")).toContainText("1");
    await expect(dialogue().locator(".tp-essai-resultat")).toContainText("Haute saison");
    await enregistrer();
    await expect(page.getByText("Prestation enregistrée.")).toBeVisible();
    let donnees = await gestion.donnees(DEMO);
    const tarif = donnees.prestations.find((p) => p.libelle === "Lagoon season cruise");
    expect(tarif.details.saisons).toHaveLength(1);
    expect(tarif.details.saisons[0]).toMatchObject({ nom: "Haute saison", du: "11-01", au: "04-30", annuel: true, prix: 1800 });
    expect(tarif.prix_vente).toBe(1000);

    // Un champ de l'agence sur les tarifs, rempli puis cherché.
    await page.getByRole("button", { name: "Champs", exact: true }).click();
    await dialogue().getByRole("button", { name: "Ajouter un champ" }).click();
    await dialogue().locator("#cfr-lib-0").fill("Langue du guide");
    await enregistrer();
    await expect(page.getByText("Champs enregistrés.")).toBeVisible();
    await gestion.aller("#/");
    await gestion.aller(`#/tarifs?famille=excursion&q=${encodeURIComponent("Lagoon season")}`);
    await expect(page.locator("main").getByText("1 période").first()).toBeVisible();
    await page.locator("main").getByText("Lagoon season cruise").first().click();
    await dialogue().locator("#cf-tarif-langue_du_guide").fill("Frisian");
    await enregistrer();
    await expect(page.getByText("Prestation enregistrée.").last()).toBeVisible();
    await gestion.aller("#/");
    await gestion.aller("#/tarifs?famille=excursion&q=Frisian");
    await expect(page.locator("main").getByText("Lagoon season cruise").first()).toBeVisible();
    await gestion.sain();

    // Une réservation : son prix suit la date tant qu'elle n'est pas enregistrée.
    donnees = await gestion.donnees(DEMO);
    const entite = donnees.entites.find((e) => e.nom === ENTREPRISE);
    const dossier = donnees.dossiers.find((d) => d.entite_id === entite.id && !d.annule);
    expect(dossier, "un dossier dans la démo").toBeTruthy();
    await gestion.aller(`#/dossier/${dossier.id}`);
    await page.getByRole("button", { name: /^(Réservation à la main|Nouvelle réservation)$/ }).first().click();
    await dialogue().locator("#r-part").selectOption(partenaire);
    await dialogue().locator("#r-tarif").selectOption(`p:${tarif.id}`);
    await dialogue().locator("#r-ad").fill("2");
    await dialogue().locator("#r-enf").fill("0");
    await dialogue().locator("#r-date").fill("2026-12-10");
    await expect(dialogue().locator("#r-vente")).toHaveValue("3600");
    await dialogue().locator("#r-date").fill("2027-07-01");
    await expect(dialogue().locator("#r-vente")).toHaveValue("2000");
    await dialogue().locator("#r-date").fill("2026-12-10");
    await expect(dialogue().locator("#r-vente")).toHaveValue("3600");
    await enregistrer();
    await expect(page.getByText("Réservation enregistrée.").first()).toBeVisible();
    donnees = await gestion.donnees(DEMO);
    const resa = donnees.reservations.find((r) => r.prestation_id === tarif.id);
    expect(resa.montant_vente).toBe(3600);

    // Enregistrée, elle garde son prix : changer la date le propose sans l'appliquer.
    // Dans la fiche du dossier, le titre du service ouvre ses gestes.
    await gestion.aller("#/");
    await gestion.aller(`#/dossier/${dossier.id}`);
    await page.locator("main").getByText("Lagoon season cruise", { exact: true }).first().click();
    await page.getByText("Modifier", { exact: true }).locator("visible=true").first().click();
    await dialogue().locator("#r-date").fill("2027-07-01");
    await expect(dialogue().locator("#r-vente")).toHaveValue("3600");
    await expect(dialogue().locator(".avis-prix")).toContainText("Au catalogue, ce service vaut maintenant");
    await dialogue().getByRole("button", { name: /^Vendre à/ }).click();
    await expect(dialogue().locator("#r-vente")).toHaveValue("2000");
    await gestion.sain();
  });
}
