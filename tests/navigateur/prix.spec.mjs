// Le parcours principal du lot « prix », à la main dans la démo, ordinateur et téléphone : une période de prix sur un tarif neuf, un champ
// de l'agence, puis une réservation dont le prix suit la date du service tant qu'elle n'est pas enregistrée, et ne change plus après.
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const DEMO = "?demo";
const ENTREPRISE = "Excursions démo";
const CLIENT = "Zoé Essai";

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

// Relecture du 14.12.2026 : le service ajouté sans date prend le prix de la date saisie ensuite (dossier neuf, puis facture pas encore
// envoyée), « Vendre à » compte les quantités de la facture, et une période de onze mois est signalée.
for (const [ecran, viewport] of [["ordinateur", ORDINATEUR], ["téléphone", TELEPHONE]]) {
  test(`${ecran} : le prix suit la date saisie après coup, et « Vendre à » suit les lignes de la facture`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo(DEMO);
    await gestion.entreprise(ENTREPRISE);
    await gestion.aller("#/tarifs");
    const dialogue = () => gestion.dialogue();
    await page.getByRole("button", { name: "Nouvelle prestation", exact: true }).click();
    const partenaire = await dialogue().locator("#x-part option").evaluateAll((o) => o.map((x) => x.value).filter((v) => v && v !== "aucun")[0]);
    await dialogue().locator("#x-part").selectOption(partenaire);
    await dialogue().locator("#x-famille").selectOption("excursion");
    await dialogue().locator("#x-lib").fill("Lagoon season cruise");
    await dialogue().locator("#x-prix").fill("1500");
    await dialogue().locator("#x-unite").selectOption("pp");
    await dialogue().locator("#tp-ajouter").click();
    await dialogue().locator("#tp-nom-0").fill("Haute saison");
    // Des dates inversées font onze mois : c'est dit sous les périodes.
    await dialogue().locator("#tp-du-0").fill("2027-04-30");
    await dialogue().locator("#tp-au-0").fill("2027-04-01");
    await expect(dialogue().locator(".tp-avis")).toContainText("plus de six mois");
    await dialogue().locator("#tp-du-0").fill("2026-12-15");
    await dialogue().locator("#tp-au-0").fill("2027-01-15");
    await expect(dialogue().locator(".tp-avis")).not.toContainText("plus de six mois");
    await dialogue().locator("#tp-prix-0").fill("2000");
    await dialogue().locator("#tp-net-0").fill("1200");
    await dialogue().locator("#x-net").fill("800");
    await dialogue().getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Prestation enregistrée.")).toBeVisible();

    // Dossier neuf : le service entre sans date au prix habituel, la date saisie ensuite le met au prix de la période.
    await gestion.aller("#/dossiers/nouveau");
    await page.getByRole("combobox", { name: "Client", exact: true }).fill(CLIENT);
    await page.getByRole("option", { name: CLIENT }).click();
    await page.locator("#nd-adultes").fill("2");
    await page.locator("#nd-adultes").blur();
    await page.locator("#nd-ajouter").click();
    await dialogue().locator("#cp-q").fill("Lagoon season");
    await dialogue().locator(".choix-tete").first().click();
    await dialogue().locator(".choix-detail").getByRole("button", { name: "Ajouter", exact: true }).click();
    await dialogue().getByRole("button", { name: /^Terminé/ }).click();
    await expect(page.locator("#s0-p")).toHaveValue("1500");
    await page.locator("#s0-d").fill("2026-12-20");
    await page.locator("#s0-d").blur();
    await expect(page.locator("#s0-p")).toHaveValue("2000");
    await expect(page.locator("#nouveau-dossier .total-edition")).toContainText(/4.000/);
    await page.locator("#nd-creer").click();
    await expect(page.locator("main h1")).not.toContainText("Nouveau");
    await gestion.sain();
    let donnees = await gestion.donnees(DEMO);
    const tarif = donnees.prestations.find((p) => p.libelle === "Lagoon season cruise");
    const resa = donnees.reservations.find((r) => r.prestation_id === tarif.id);
    expect(resa.montant_vente).toBe(4000);
    const facture = donnees.documents.find((d) => d.dossier_id === resa.dossier_id && d.type === "facture");
    const ligne = facture.contenu.lignes.find((l) => l.prestation_id === tarif.id);
    expect(ligne.net, "le net de la période, pris avec la date").toBe(1200);

    // « Vendre à » : la réservation garde son montant, le catalogue de la nouvelle date compte les deux personnes de la facture.
    await gestion.aller(`#/dossier/${resa.dossier_id}`);
    await page.locator("main").getByText("Lagoon season cruise", { exact: true }).first().click();
    await page.getByText("Modifier", { exact: true }).locator("visible=true").first().click();
    await dialogue().locator("#r-date").fill("2027-07-01");
    await expect(dialogue().getByRole("button", { name: /^Vendre à/ })).toContainText(/3.000/);
    await page.keyboard.press("Escape");

    // Facture pas encore envoyée : la date de la ligne change, son prix suit.
    await gestion.aller("#/");
    await gestion.aller(`#/doc/${facture.id}`);
    await page.locator(`#l${ligne.id}-ds`).fill("2027-07-01");
    await page.locator(`#l${ligne.id}-ds`).blur();
    await expect(page.locator(`[data-calc="${ligne.id}"]`)).toContainText(/3.000/);
    // Le net d'une ligne qui a son service reste à la date de la réservation (20.12), comme en base ; il suivra quand elle changera.
    await expect(page.locator(`#l${ligne.id}-net`)).toHaveValue("1200");
    await expect.poll(async () => (await gestion.donnees(DEMO)).documents.find((d) => d.id === facture.id).contenu.lignes.find((l) => l.id === ligne.id).unite).toBe(1500);
    await gestion.sain();
  });
}
