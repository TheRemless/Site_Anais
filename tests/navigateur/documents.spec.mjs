// Elle compose ses documents (14.12.2026), dans un vrai navigateur, sur la démo : l'atelier des vouchers (masquer, renommer, déplacer, ajouter
// un texte, régler un partenaire, enregistrer, revenir au départ), le modèle de voucher choisi sur un tarif et un message type à soi.
// Au bureau et au téléphone.
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const reglagesDe = async (gestion) => {
  const d = await gestion.donnees();
  return d.reglages[d.entites.find((e) => e.nom === "Excursions démo").id];
};
// Aucun élément ne dépasse de la largeur de la fenêtre, aucune commande de l'écran sous 44 px.
const controle = (page, racine) => page.evaluate((r) => {
  const zone = document.querySelector(r);
  const rect = (n) => n.getBoundingClientRect();
  const visibles = (s) => [...zone.querySelectorAll(s)].filter((n) => n.getClientRects().length && !n.closest(".apercu") && getComputedStyle(n).visibility !== "hidden");
  return {
    deborde: document.documentElement.scrollWidth > window.innerWidth + 1,
    petits: visibles("button, a.bouton, select, textarea, input:not([type=checkbox]), label.case").filter((n) => rect(n).height < 43.5).map((n) => `${n.tagName}.${n.className} ${Math.round(rect(n).height)}px`),
  };
}, racine);

for (const [format, viewport] of [["ordinateur", ORDINATEUR], ["téléphone", TELEPHONE]]) {
  test.describe(format, () => {
    test.use({ viewport });

    test("composer le voucher d'activité : masquer, renommer, déplacer, ajouter un texte, enregistrer, revenir au départ", async ({ gestion, page }, info) => {
      await gestion.demo();
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/atelier?modele=activite");
      const apercu = page.locator(".at-apercu .voucher");
      const voirApercu = async () => format === "téléphone" && (await page.getByRole("button", { name: "Aperçu", exact: true }).click());
      const voirLignes = async () => format === "téléphone" && (await page.getByRole("button", { name: "Lignes", exact: true }).click());
      await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();

      // Masquer une ligne : l'aperçu la retire.
      const reservation = page.locator('.at-section[data-section="reservation"]');
      await reservation.locator('.at-ligne[data-id="duree"] input[type=checkbox]').uncheck();
      // Renommer le lieu de pickup et le monter en tête.
      await reservation.locator('.at-ligne[data-id="lieu_pickup"] .at-modifier').click();
      await reservation.getByLabel("Intitulé sur ce modèle").fill("Meet us at");
      for (let i = 0; i < 8; i++) {
        const monter = reservation.locator('.at-ligne[data-id="lieu_pickup"] .at-monter');
        if (await monter.isDisabled()) break;
        await monter.click();
      }
      // Un texte à elle, avec une variable insérée par son bouton.
      const paiement = page.locator('.at-section[data-section="paiement"]');
      await paiement.getByRole("button", { name: "Ajouter un texte" }).click();
      const texte = paiement.getByLabel("Texte", { exact: true });
      await texte.fill("See you soon, ");
      await paiement.getByRole("button", { name: "Prénom", exact: true }).click();
      await expect(texte).toHaveValue("See you soon, {prenom}");

      await voirApercu();
      await expect(apercu).toContainText("Meet us at");
      await expect(apercu).toContainText("See you soon, Jane");
      await expect(apercu).not.toContainText("Duration");
      expect((await apercu.locator("section").nth(1).locator("p").first().textContent())).toContain("Meet us at");
      await page.screenshot({ path: info.outputPath("atelier.png") });
      await voirLignes();

      const c = await controle(page, ".atelier");
      expect(c.deborde, "l'écran dépasse en largeur").toBe(false);
      expect(c.petits, "commandes sous 44 px").toEqual([]);

      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect(page.locator("#toasts")).toContainText("Vouchers enregistrés");
      let r = await reglagesDe(gestion);
      expect(r.voucher.atelier.entreprise.activite.masques).toEqual({ duree: true });
      expect(r.voucher.atelier.entreprise.activite.libelles.lieu_pickup.en).toBe("Meet us at");
      expect(r.voucher.atelier.entreprise.activite.ajouts[0].texte.en).toBe("See you soon, {prenom}");

      // Pour un partenaire seulement : la durée revient chez lui, l'entreprise ne bouge pas.
      const portee = page.locator("#at-portee");
      const partenaire = await portee.locator('option[value^="partenaire:"]').first().getAttribute("value");
      await portee.selectOption(partenaire, { force: true });
      await reservation.locator('.at-ligne[data-id="duree"] input[type=checkbox]').check();
      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect.poll(async () => Object.values((await reglagesDe(gestion)).voucher.atelier.partenaires || {})[0]?.activite.masques).toEqual({ duree: false });

      // Comme au départ, pour le partenaire puis pour l'entreprise : plus rien dans les réglages.
      for (const valeur of [partenaire, ""]) {
        await portee.selectOption(valeur, { force: true });
        await page.getByRole("button", { name: "Comme au départ", exact: true }).click();
        await gestion.dialogue().getByRole("button", { name: "Comme au départ", exact: true }).click();
      }
      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect.poll(async () => (await reglagesDe(gestion)).voucher.atelier).toBeUndefined();
    });

    test("choisir le modèle de voucher sur un tarif", async ({ gestion, page }) => {
      await gestion.demo();
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/tarifs?famille=activite");
      await page.getByText("Discover Scuba Diving").first().click();
      const fiche = gestion.dialogue();
      const bouton = fiche.getByRole("button", { name: "Modifier", exact: true });
      if (await bouton.count()) await bouton.first().click();
      const modele = gestion.dialogue().locator("#x-modele");
      await modele.selectOption("bateau", { force: true });
      await gestion.dialogue().getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect.poll(async () => (await gestion.donnees()).prestations.filter((p) => p.details?.modele_voucher === "bateau").map((p) => p.libelle).join()).toContain("Discover Scuba Diving");
    });

    test("un message à soi : nouvel usage, variable par bouton, aperçu rempli, puis suppression de l'usage", async ({ gestion, page }, info) => {
      await gestion.demo();
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/messages");
      await page.getByRole("button", { name: "Nouveau message" }).click();
      const f = gestion.dialogue();
      await f.getByLabel("Titre", { exact: true }).fill("Arrival");
      await f.locator("#m-cle").selectOption("__nouveau", { force: true });
      await f.getByLabel("Nom du nouvel usage").fill("Arrivée aéroport");
      await f.locator("#m-langue").selectOption("en", { force: true });
      await f.getByLabel("Texte", { exact: true }).fill("Hello ");
      await f.getByRole("button", { name: "Prénom", exact: true }).click();
      await expect(f.locator(".at-message-apercu pre")).toHaveText("Hello Jane");
      await page.screenshot({ path: info.outputPath("message.png") });
      await f.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect(page.locator("#toasts")).toContainText("Message enregistré");
      let r = await reglagesDe(gestion);
      const usage = r.usages_messages[0];
      expect(usage.libelle).toBe("Arrivée aéroport");
      expect(r.messages.find((m) => m.titre === "Arrival").cle).toBe(usage.cle);

      await page.getByRole("button", { name: "Vos usages" }).click();
      await gestion.dialogue().getByRole("button", { name: "Supprimer « Arrivée aéroport »" }).click();
      await gestion.dialogue().getByRole("button", { name: "Enregistrer", exact: true }).click();
      await gestion.dialogue().getByRole("button", { name: "Supprimer l'usage" }).click();
      await expect.poll(async () => (await reglagesDe(gestion)).usages_messages).toEqual([]);
      r = await reglagesDe(gestion);
      expect(r.messages.find((m) => m.titre === "Arrival").cle, "le message reste, sans usage").toBe("");
    });
  });
}
