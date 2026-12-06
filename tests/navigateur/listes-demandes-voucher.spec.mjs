// Lot Listes, D18 à D20, dans un vrai navigateur, sur la démo : Appeler et la suite d'une demande traitée, le voucher qui ne part pas sans lieu,
// « Prévenu par l'hôtel » qui garde l'alerte. Téléphone et ordinateur, français et anglais.
import { test, expect, CLES, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const CLIENT = "Zoé Essai";
const sansDebordement = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

// Un dossier d'excursions avec `n` services datés, sans hôtel ni lieu de pickup ; rend son adresse.
async function dossierSansLieu(gestion, page, n = 1) {
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/dossiers/nouveau");
  await page.getByRole("combobox", { name: gestion.t("Client"), exact: true }).fill(CLIENT);
  await page.getByRole("option", { name: CLIENT }).click();
  for (let i = 0; i < n; i++) {
    await gestion.bouton("Ajouter un service").click();
    await gestion.dialogue().getByRole("button", { name: [/^Discover Scuba Diving/, /^4 Islands by longtail, full day/][i] }).click();
    await gestion.bouton("Ajouter", gestion.dialogue()).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  // Sur téléphone, les champs du voucher de chaque service sont repliés : on les déplie tous avant de les remplir.
  for (const repli of await page.locator("details:not([open]):has(input[id$='-heure'])").all()) await repli.locator("summary").first().click();
  for (let i = 0; i < n; i++) {
    await page.getByLabel(gestion.t("Date du service"), { exact: true }).nth(i).fill("2026-12-05");
    await page.getByLabel(gestion.t("Heure de pickup"), { exact: true }).nth(i).fill("08:30");
  }
  await gestion.neuf(() => gestion.bouton("Créer la facture").click());
  await expect(page).toHaveURL(/#\/dossier\/[\w-]+$/);
  return gestion.hash();
}

for (const [viewport, langue] of [[ORDINATEUR, "fr"], [ORDINATEUR, "en"], [TELEPHONE, "fr"], [TELEPHONE, "en"]]) {
  test.describe(`${viewport.width} px, ${langue}`, () => {
    test.use({ viewport, langue });
    test.beforeEach(async ({ gestion }) => gestion.demo());
    test.afterEach(({ gestion }) => gestion.sain());

    test("D18 demandes du site : Appeler sur chaque demande qui a un numéro, 44 px, la suite d'une demande traitée", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/demandes");
      await gestion.neuf(() => page.getByRole("button", { name: gestion.t("Toutes"), exact: true }).click(), "main > *");
      const cartes = page.locator(".dsite-carte");
      const n = await cartes.count();
      expect(n).toBeGreaterThanOrEqual(5);
      let appeler = 0;
      for (let i = 0; i < n; i++) {
        const carte = cartes.nth(i);
        const lien = carte.locator(".dsite-joindre a");
        const numero = (await carte.locator(".dsite-numero").first().textContent()).trim();
        if (/^Pas de numéro|^No WhatsApp/.test(numero)) {
          await expect(lien, "sans numéro, pas de bouton").toHaveCount(0);
          continue;
        }
        appeler++;
        await expect(lien).toHaveAttribute("href", /^tel:\+?\d{6,}$/);
        await expect(lien).toHaveText(gestion.t("Appeler"));
        expect((await lien.boundingBox()).height).toBeGreaterThanOrEqual(44);
      }
      expect(appeler).toBeGreaterThanOrEqual(4);
      await sansDebordement(page);
      // Une confirmation sans dossier vivant et un refus : « Remettre en attente » (migration 280, décision du 06.12.2026), jamais « Défaire ».
      const confirmee = cartes.filter({ hasText: "FOUR-Q8ZA" });
      await expect(confirmee.locator(".dsite-trace")).toContainText(gestion.t("Confirmée"));
      await expect(confirmee.locator(".dsite-suite")).toContainText(gestion.t("Le dossier créé par cette confirmation n'est plus disponible (supprimé, ou hors de vos droits). Remise en attente, la demande redevient à traiter."));
      const refusee = cartes.filter({ hasText: "PP-3D7W" });
      await expect(refusee.locator(".dsite-suite")).toContainText(gestion.t("Si ce refus était une erreur, remettez la demande en attente : elle redevient à traiter."));
      for (const c of [confirmee, refusee]) {
        const b = c.getByRole("button", { name: gestion.t("Remettre en attente") });
        await expect(b).toHaveCount(1);
        expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
      }
      await expect(page.getByRole("button", { name: /Rouvrir|Reopen|Défaire|Undo/ })).toHaveCount(0);
    });

    test("D18 une demande à traiter sans hôtel le dit tout de suite", async ({ gestion, page }) => {
      // Une demande de Tom Lee sans lieu de pickup : posée dans les données de la démo, puis la page recharge.
      await page.evaluate((cle) => {
        const d = JSON.parse(localStorage.getItem(cle));
        const tom = d.demandes_site.find((x) => x.ref === "ROK-M2PX");
        tom.pickup = "   ";
        localStorage.setItem(cle, JSON.stringify(d));
      }, CLES["?demo"]);
      await gestion.demo();
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/demandes");
      const carte = page.locator(".dsite-carte", { hasText: "ROK-M2PX" });
      await expect(carte.locator(".dsite-lieu-manque")).toContainText(gestion.t("Pas d'hôtel ni de lieu de pickup : demandez-le au client, le voucher ne partira pas sans lui."));
      await sansDebordement(page);
    });

    test("D20 et D19 le voucher ne part pas sans lieu ; client sans numéro : « Prévenu par l'hôtel » garde l'alerte", async ({ gestion, page }) => {
      const adresse = await dossierSansLieu(gestion, page);
      await gestion.bouton("Envoyer le voucher").first().click();
      const fenetre = gestion.dialogue();
      await expect(fenetre).toContainText(gestion.t("Le voucher ne part pas sans lieu de pickup."));
      const envoi = fenetre.getByRole("button", { name: gestion.t("Envoyer le voucher"), exact: true });
      await expect(envoi).toBeDisabled();
      for (const interdit of ["Enregistrer l'image", "Copier le message", "Envoyer sur WhatsApp", "Partager l'image du voucher"]) await expect(fenetre.getByRole("button", { name: gestion.t(interdit) })).toHaveCount(0);
      await expect(fenetre.locator("img")).toHaveCount(0);
      await sansDebordement(page);
      // Des espaces ne sont pas un lieu.
      const lieu = fenetre.getByLabel(gestion.t("Lieu de pickup"), { exact: true });
      await lieu.fill("    ");
      await fenetre.getByRole("button", { name: gestion.t("Enregistrer le lieu") }).click();
      await expect(fenetre).toContainText(gestion.t("Écrivez le lieu : des espaces ou un tiret ne suffisent pas."));
      await lieu.fill("Hotel Sunset, Klong Dao");
      await fenetre.getByRole("button", { name: gestion.t("Enregistrer le lieu") }).click();
      // Le voucher se fabrique, le client n'a pas de numéro : « Prévenu par l'hôtel » s'offre.
      await expect(fenetre.locator(".envoi-apercu img")).toBeVisible();
      await expect(fenetre.locator("#voucher-blocage")).toBeHidden();
      const prevenu = fenetre.getByRole("button", { name: gestion.t("Prévenu par l'hôtel"), exact: true });
      await prevenu.click();
      await expect(fenetre).toContainText(gestion.t("Prévenu par l'hôtel, à confirmer"));
      const id = adresse.split("/")[2];
      const resa = async () => (await gestion.donnees()).reservations.find((r) => r.dossier_id === id);
      await expect.poll(async () => (await resa()).details.prevenu_hotel?.le).toBeTruthy();
      expect((await resa()).lieu_pickup).toBe("Hotel Sunset, Klong Dao");
      expect((await resa()).details.envois?.client, "la note n'est pas un envoi").toBeUndefined();
      await sansDebordement(page);
      // L'alerte reste : fermée la fenêtre, le voucher est toujours « à envoyer » sur la fiche.
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(gestion.bouton("Envoyer le voucher").first()).toBeVisible();
      // La pastille suit le voucher dans la liste des services : « Prévenu par l'hôtel, à confirmer » tant qu'il n'est pas parti.
      await gestion.aller(`#/dossier/${id}`);
      await expect(page.locator("main").getByText(gestion.t("Prévenu par l'hôtel, à confirmer")).first()).toBeVisible();
      // Retirer la note : annulable.
      await gestion.bouton("Envoyer le voucher").first().click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Retirer la note") }).click();
      await expect.poll(async () => (await resa()).details.prevenu_hotel).toBeUndefined();
    });

    test("D20 plusieurs services : un service sans lieu empêche l'envoi groupé et le dit", async ({ gestion, page }) => {
      await dossierSansLieu(gestion, page, 2);
      await gestion.bouton("Envoyer le voucher").first().click();
      let fenetre = gestion.dialogue();
      await fenetre.getByLabel(gestion.t("Lieu de pickup"), { exact: true }).fill("Pier");
      await fenetre.getByRole("button", { name: gestion.t("Enregistrer le lieu") }).click();
      await expect(fenetre.locator(".envoi-apercu img")).toBeVisible();
      // Le premier service a son lieu, le second n'en a pas : les deux ne partent pas ensemble, et le dit.
      await expect(fenetre.locator(".envoi-statut")).toContainText(/4 Islands/);
      await expect(fenetre.getByRole("button", { name: /Partager les 2 vouchers|Share the 2 vouchers|Enregistrer les 2 images|Save the 2 images|Copier les 2 images|Copy the 2 images/ })).toHaveCount(0);
      await sansDebordement(page);
    });
  });
}
