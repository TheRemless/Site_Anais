// « Mes automatismes » (14.12.2026) : écrire une règle en phrase, voir ce qu'elle donne avant d'enregistrer, la retrouver dans « À faire »,
// la marquer faite (elle ne revient pas, même après rechargement), préparer un message, mettre en pause, dupliquer, supprimer.
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

for (const [ecran, viewport] of [["ordinateur", ORDINATEUR], ["téléphone", TELEPHONE]]) {
  test.describe(ecran, () => {
    test.use({ viewport, hasTouch: ecran === "téléphone" });

    test("une règle écrite, son aperçu, « Fait » qui ne revient pas, un message préparé", async ({ gestion, page }) => {
      await gestion.demo("?demo");
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/automatismes");
      await expect(page.locator(".auto-exemples button").first()).toBeVisible();

      // Une tâche, sept jours avant le service : l'aperçu la montre avant tout enregistrement.
      await gestion.bouton("Nouvel automatisme").click();
      const fenetre = gestion.dialogue();
      await fenetre.getByLabel(gestion.t("Combien de jours avant"), { exact: true }).fill("30");
      await fenetre.getByLabel(gestion.t("La tâche"), { exact: true }).fill("Vérifier la réservation de {client}");
      await expect(fenetre.locator(".auto-apercu h3")).toContainText("Aujourd'hui :");
      await expect(fenetre.locator(".auto-ex-liste li").first()).toContainText("Vérifier la réservation de ");
      await fenetre.getByRole("button", { name: gestion.t("Enregistrer"), exact: true }).click();
      await expect(page.locator(".auto-regle .auto-phr")).toHaveText("30 jours avant le service : ajouter la tâche « Vérifier la réservation de {client} ».");

      // Dans « Aujourd'hui », sous « À faire ».
      const ouvrirAFaire = async () => {
        await gestion.aller("#/");
        if (ecran === "téléphone") await page.locator(".aj-onglet-afaire").click();
        await expect(page.locator(".aj-afaire")).toBeVisible();
      };
      await ouvrirAFaire();
      const groupe = page.locator(".aj-afaire [data-groupe^='auto-']");
      await expect(groupe.first()).toBeVisible();
      const deplier = groupe.locator("> button[aria-expanded='false']");
      if (await deplier.count()) await deplier.first().click();
      const lignes = page.locator(".aj-afaire .auto-item");
      const avant = await lignes.count();
      expect(avant).toBeGreaterThan(0);
      const cle = await lignes.first().getAttribute("data-cle");
      await lignes.first().locator(".auto-geste").click();
      await expect(page.locator(`[data-cle="${cle}"]`)).toHaveCount(0);
      await expect(page.locator("#toasts")).toContainText(gestion.t("Noté fait."));
      // Rechargée, la page ne la redemande pas : la marque est dans les données, pas dans l'écran.
      await page.reload();
      await gestion.aller("#/automatismes");
      await ouvrirAFaire();
      await expect(page.locator(".aj-afaire")).toBeVisible();
      await page.waitForFunction(() => document.querySelector(".aj-afaire [data-groupe^='auto-']") || document.querySelector(".aj-afaire .aj-note"));
      await expect(page.locator(`[data-cle="${cle}"]`)).toHaveCount(0);
      expect((await gestion.donnees()).automatismes_faits.map((x) => [x.cle, x.statut])).toEqual([[cle, "fait"]]);

      // Pause, copie, suppression.
      await gestion.aller("#/automatismes");
      const carte = page.locator(".auto-regle").first();
      await carte.getByRole("button", { name: new RegExp(`^${gestion.t("Mettre en pause")} :`) }).click();
      await expect(page.locator(".auto-regle.pause")).toHaveCount(1);
      await page.locator(".auto-regle").getByRole("button", { name: new RegExp(`^${gestion.t("Dupliquer")} :`) }).click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Enregistrer"), exact: true }).click();
      await expect(page.locator(".auto-regle")).toHaveCount(2);
      await page.locator(".auto-regle.pause").getByRole("button", { name: new RegExp(`^${gestion.t("Supprimer")} :`) }).click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Supprimer"), exact: true }).click();
      await expect(page.locator(".auto-regle")).toHaveCount(1);

      // Un message préparé à partir d'un modèle : la fenêtre s'ouvre remplie, copier la note faite.
      await gestion.bouton("Nouvel automatisme").click();
      const f2 = gestion.dialogue();
      await f2.getByLabel(gestion.t("Combien de jours avant"), { exact: true }).fill("30");
      await f2.getByLabel(gestion.t("Que faut-il faire"), { exact: true }).selectOption("message");
      await expect(f2.locator(".auto-apercu .auto-modele")).not.toBeEmpty();
      await f2.getByRole("button", { name: gestion.t("Enregistrer"), exact: true }).click();
      await expect(page.locator(".auto-regle")).toHaveCount(2);
      await ouvrirAFaire();
      await expect(page.locator(".aj-afaire [data-groupe^='auto-']").first()).toBeVisible();
      // Plus de deux choses d'une même règle se rangent sous elle : on déplie celle des messages.
      const groupeMessages = page.locator(".aj-afaire .auto-groupe > button[aria-expanded='false']", { hasText: "Message «" });
      if (await groupeMessages.count()) await groupeMessages.first().click();
      const ligneMessage = page.locator(".aj-afaire .auto-item", { has: page.locator(".auto-geste", { hasText: gestion.t("Préparer") }) }).first();
      const cleMessage = await ligneMessage.getAttribute("data-cle");
      const preparer = ligneMessage.locator(".auto-geste");
      await preparer.click();
      const m = gestion.dialogue();
      await expect(m.locator("#msg-texte")).toHaveValue(/Hello /);
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await m.getByRole("button", { name: gestion.t("Copier"), exact: true }).click();
      await expect(page.locator(`[data-cle="${cleMessage}"]`)).toHaveCount(0);
      // Un message groupé par dossier se garde service par service : la marque porte la règle et la date, et le service à la place du dossier.
      const [regle, , jour] = cleMessage.split(":");
      expect((await gestion.donnees()).automatismes_faits.map((x) => x.cle)).toContainEqual(expect.stringMatching(new RegExp(`^${regle}:[^:]+:${jour}$`)));
      await gestion.sain();
    });
  });
}

test.describe("droits et langue", () => {
  test.use({ viewport: ORDINATEUR, langue: "en" });
  test("sans le droit de régler l'entreprise, ni menu ni écran ; en anglais tout est traduit", async ({ gestion, page }) => {
    await gestion.demo("?demo");
    await gestion.entreprise("Excursions démo");
    await gestion.aller("#/automatismes");
    await page.locator(".auto-exemples button").first().click();
    await gestion.sain();
    await gestion.dialogue().getByRole("button", { name: gestion.t("Enregistrer"), exact: true }).click();
    await expect(page.locator(".auto-regle")).toHaveCount(1);
    await gestion.sain();
    const personne = (await gestion.utilisateurs()).find((u) => u.nom.startsWith("Saisie démo"));
    await gestion.utilisateur(personne.id);
    await expect(page.locator('.menu a[href="#/automatismes"]')).toHaveCount(0);
  });
});
