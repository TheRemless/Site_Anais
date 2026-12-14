// « Personnaliser » à la main dans la démo, ordinateur et téléphone : menu et barre, colonnes et vue, formulaire client, statut, Aujourd'hui.
// Chaque réglage se voit sur son écran, ne perd aucune donnée et se défait « comme au départ ».
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const DEMO = "?demo";
const ENTREPRISE = "Excursions démo";

for (const [ecran, viewport] of [["ordinateur", ORDINATEUR], ["téléphone", TELEPHONE]]) {
  const bureau = viewport === ORDINATEUR;

  test(`${ecran} : menu et barre rangés, puis comme au départ`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo(DEMO);
    await gestion.entreprise(ENTREPRISE);
    const barreDepart = await page.locator(".barre-onglets .onglet").allTextContents();
    await gestion.aller("#/personnaliser?s=menu");
    await gestion.sain();
    await page.locator("#ec-nom-clients").fill("Voyageurs");
    await page.locator("#ec-place-taches").selectOption("haut");
    await page.locator("#ec-place-messages").selectOption("masques");
    await page.locator("#ec-barre-0").selectOption("clients");
    await expect(page.locator(".ec-apercu")).toContainText("Voyageurs");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré.").last()).toBeVisible();
    await gestion.aller("#/clients");
    await expect(page.locator("main h1")).toHaveText("Voyageurs");
    if (bureau) {
      const menu = (await gestion.menu()).map((e) => e.adresse);
      expect(menu).toContain("#/taches");
      expect(menu).not.toContain("#/messages");
      await expect(page.locator('.menu-ecrans a[data-cle="clients"] span').first()).toHaveText("Voyageurs");
    } else {
      await expect(page.locator(".barre-onglets .onglet").first()).toContainText("Voyageurs");
      await page.locator('.barre-onglets [data-cle="plus"]').click();
      await expect(gestion.dialogue()).toBeVisible();
      await expect(gestion.dialogue().locator('a[data-cle="messages"]')).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    // Masqué ne veut pas dire fermé : l'adresse ouvre toujours l'écran.
    await gestion.aller("#/messages");
    await expect(page.locator("main h1").first()).toBeVisible();
    await gestion.aller("#/personnaliser?s=menu");
    await page.getByRole("button", { name: "Comme au départ" }).click();
    await gestion.dialogue().getByRole("button", { name: "Comme au départ" }).click();
    await expect(page.getByText("Remis comme au départ.").last()).toBeVisible();
    await gestion.aller("#/clients");
    await expect(page.locator("main h1")).toHaveText("Clients");
    if (!bureau) expect(await page.locator(".barre-onglets .onglet").allTextContents()).toEqual(barreDepart);
    expect((await gestion.donnees(DEMO)).reglages).toBeTruthy();
  });

  test(`${ecran} : colonnes, vue enregistrée et statut renommé sur les listes`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo(DEMO);
    await gestion.entreprise(ENTREPRISE);
    await gestion.aller("#/clients");
    await page.locator(".ec-barre").getByRole("button", { name: "Personnaliser" }).click();
    const d = () => gestion.dialogue();
    await d().locator("#ec-col-adresse").check();
    await d().locator("#ec-col-n").uncheck();
    await d().locator("#ec-tri").selectOption("nom");
    await d().getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré.").last()).toBeVisible();
    if (bureau) {
      await expect(page.locator(".lst-clients thead th")).toContainText(["Client", "Téléphone", "Prochaine date", "Reste à payer", "Adresse"]);
      await expect(page.locator(".lst-clients thead")).not.toContainText("Dossiers");
    }
    // Une vue : la recherche du moment, gardée sous un nom et rappelée d'un toucher.
    const cherche = page.locator("#cli-recherche, #cli-recherche-tel").locator("visible=true");
    await cherche.fill("a");
    await page.locator(".ec-barre").getByRole("button", { name: "Personnaliser" }).click();
    await d().locator("#ec-vue-nom").fill("Lettre A");
    await d().getByRole("button", { name: "Enregistrer la vue" }).click();
    await expect(page.getByText("Vue enregistrée.")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".ec-vues").getByRole("button", { name: "Comme d'habitude" }).click();
    await expect(cherche).toHaveValue("");
    await page.locator(".ec-vues").getByRole("button", { name: "Lettre A" }).click();
    await expect(cherche).toHaveValue("a");
    // La vue se remplace par ce que l'écran montre maintenant.
    await cherche.fill("e");
    await page.locator(".ec-barre").getByRole("button", { name: "Personnaliser" }).click();
    await d().getByRole("button", { name: "Remplacer « Lettre A » par l'écran actuel" }).click();
    await d().getByRole("button", { name: "Remplacer", exact: true }).click();
    await expect(page.getByText("Vue enregistrée.").last()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".ec-vues").getByRole("button", { name: "Comme d'habitude" }).click();
    await page.locator(".ec-vues").getByRole("button", { name: "Lettre A" }).click();
    await expect(cherche).toHaveValue("e");
    await gestion.sain();

    // Partenaires lit ses filtres dans l'adresse : revenu par le menu, plus aucune vue filtrée n'y paraît choisie.
    await gestion.aller("#/partenaires");
    const rech = page.locator("#rech-partenaires, #rech-partenaires-tel").locator("visible=true");
    await rech.fill("démo");
    await page.locator(".ec-barre").getByRole("button", { name: "Personnaliser" }).click();
    await d().locator("#ec-vue-nom").fill("Les démos");
    await d().getByRole("button", { name: "Enregistrer la vue" }).click();
    await expect(page.getByText("Vue enregistrée.").last()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".ec-vues").getByRole("button", { name: "Les démos" }).click();
    await expect(rech).toHaveValue("démo");
    await gestion.aller("#/");
    await gestion.aller("#/partenaires");
    await expect(rech).toHaveValue("");
    await expect(page.locator(".ec-vues").getByRole("button", { name: "Les démos" })).toHaveAttribute("aria-pressed", "false");

    await gestion.aller("#/personnaliser?s=statuts");
    await page.locator("#ec-st-dossier-solde").fill("Tout réglé");
    // Deux statuts au même nom : refusé, avec la raison.
    await page.locator("#ec-st-dossier-acompte").fill("Tout réglé");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.locator("main .erreur-form")).toContainText("Tout réglé");
    await page.locator("#ec-st-dossier-acompte").fill("");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré.").last()).toBeVisible();
    await gestion.aller("#/dossiers?onglet=soldes");
    await expect(page.locator("main").getByText("Tout réglé").locator("visible=true").first()).toBeVisible();
    const donnees = await gestion.donnees(DEMO);
    expect(JSON.stringify(donnees.reglages)).toContain("Tout réglé");
    await gestion.sain();
  });

  test(`${ecran} : formulaire client, un champ masqué garde sa valeur et un champ obligatoire est exigé`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo(DEMO);
    await gestion.entreprise(ENTREPRISE);
    // Une fiche avec un e-mail, saisie avant que le champ soit masqué.
    const nouveauClient = () => page.locator("main").getByRole("button", { name: /^Nouveau( client)?$/ }).locator("visible=true").first().click();
    await gestion.aller("#/clients");
    await nouveauClient();
    await gestion.dialogue().locator("#c-nom").fill("Avec Courriel");
    await gestion.dialogue().locator("#c-email").fill("courriel@example.com");
    await gestion.dialogue().getByRole("button", { name: "Enregistrer le client" }).click();
    await expect(page.getByText("Client enregistré.").last()).toBeVisible();
    await gestion.aller("#/personnaliser?s=formulaires&f=client");
    await page.locator("#ec-masque-email").check();
    await page.locator("#ec-requis-telephone").check();
    await page.locator("#ec-lib-prenom").fill("Petit nom");
    await expect(page.locator("#ec-masque-nom")).toHaveCount(0);
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré.").last()).toBeVisible();

    // Nouvelle fiche : l'e-mail n'est plus là, le téléphone est exigé.
    await gestion.aller("#/clients");
    await nouveauClient();
    const d = () => gestion.dialogue();
    await expect(d().locator("#c-email")).toBeHidden();
    await expect(d().getByText("Petit nom")).toBeVisible();
    await d().locator("#c-nom").fill("Sans Numéro");
    await d().getByRole("button", { name: "Enregistrer le client" }).click();
    await expect(d().getByText("Champ obligatoire.")).toBeVisible();
    expect((await gestion.donnees(DEMO)).clients.some((c) => c.nom === "Sans Numéro")).toBe(false);
    await d().locator("#c-tel").fill("+41 79 000 00 00");
    await d().getByRole("button", { name: "Enregistrer le client" }).click();
    await expect(page.getByText("Client enregistré.").last()).toBeVisible();

    // La fiche qui a déjà un e-mail le montre encore et le garde à l'enregistrement.
    const avant = (await gestion.donnees(DEMO)).clients.find((c) => c.nom === "Avec Courriel");
    await gestion.aller(`#/client/${avant.id}`);
    const email = page.locator("#c-email");
    if (!(await email.isVisible())) await page.locator("main").getByText("Coordonnées", { exact: true }).locator("visible=true").first().click();
    await expect(email).toBeVisible();
    await expect(email).toHaveValue("courriel@example.com");
    await expect(page.getByText("Champ masqué dans vos réglages, montré parce qu'il est rempli ici.")).toBeVisible();
    await page.locator("#c-tel").fill("+41 79 000 00 01");
    await page.getByRole("button", { name: "Enregistrer le client" }).click();
    await expect(page.getByText("Client enregistré.").last()).toBeVisible();
    expect((await gestion.donnees(DEMO)).clients.find((c) => c.id === avant.id).email).toBe("courriel@example.com");
    await gestion.sain();
  });

  test(`${ecran} : Aujourd'hui, un bloc masqué pour moi seulement`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo(DEMO);
    await gestion.entreprise(ENTREPRISE);
    await gestion.aller("#/personnaliser?s=accueil");
    await page.getByLabel("Moi seulement, sur cet appareil").check();
    await page.locator("#ec-bloc-afaire").uncheck();
    await page.locator("#ec-bloc-feuille").uncheck();
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Enregistré.").last()).toBeVisible();
    await gestion.aller("#/");
    await expect(page.locator(".aj-afaire")).toHaveCount(0);
    await expect(page.locator(".aj-feuille, .aj-feuille-haut")).toHaveCount(0);
    expect((await gestion.donnees(DEMO)).reglages && JSON.stringify((await gestion.donnees(DEMO)).reglages)).not.toContain('"ecrans"');
    await gestion.sain();
  });
}
