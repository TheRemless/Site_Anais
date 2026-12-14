// Corrections de relecture des lots documents et automatismes (14.12.2026), dans un vrai navigateur, sur la démo : masquer une ligne d'argent
// se confirme et se redit à l'envoi, une variable inconnue ne s'enregistre pas, et un rappel préparé par un automatisme laisse sa trace.
import { test, expect, ORDINATEUR, TELEPHONE, CLES } from "./aides.mjs";

const excursions = async (gestion) => {
  const d = await gestion.donnees();
  return { d, id: d.entites.find((e) => e.nom === "Excursions démo").id };
};

for (const [format, viewport] of [["ordinateur", ORDINATEUR], ["téléphone", TELEPHONE]]) {
  test.describe(format, () => {
    test.use({ viewport, hasTouch: format === "téléphone" });

    test("atelier : masquer le statut du paiement se confirme, une variable inconnue ne s'enregistre pas, l'envoi le redit", async ({ gestion, page }, info) => {
      await gestion.demo("?demo");
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/atelier?modele=bateau");
      const statut = page.locator('.at-section[data-section="paiement"] .at-ligne[data-id="statut_paiement"] input[type=checkbox]');
      // Renoncer : la ligne reste.
      await statut.click();
      await expect(gestion.dialogue()).toContainText("acompte versé et le reste à payer");
      await gestion.dialogue().getByRole("button", { name: gestion.t("Annuler"), exact: true }).click();
      await expect(statut).toBeChecked();
      await statut.click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Masquer"), exact: true }).click();
      await expect(statut).not.toBeChecked();

      // Une faute de frappe dans un texte : rien n'est enregistré, l'ajout fautif reste ouvert.
      const paiement = page.locator('.at-section[data-section="paiement"]');
      await paiement.getByRole("button", { name: "Ajouter un texte" }).click();
      const texte = paiement.getByLabel("Texte", { exact: true });
      await texte.fill("Bonjour {prenon}");
      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect(paiement.locator(".at-edition .bandeau-info")).toContainText("Rien n'est enregistré");
      await expect(paiement.locator(".at-edition .bandeau-info")).toBeInViewport();
      await page.screenshot({ path: info.outputPath("atelier-refus.png") });
      let { d, id } = await excursions(gestion);
      expect(d.reglages[id].voucher.atelier).toBeUndefined();
      await expect(texte).toBeFocused();
      await texte.fill("Bonjour {prenom}");
      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect(page.locator("#toasts")).toContainText("Vouchers enregistrés");

      // À l'envoi d'un voucher de ce modèle, la fenêtre dit ce qui manque.
      ({ d, id } = await excursions(gestion));
      const dossiers = new Set(d.dossiers.filter((x) => x.entite_id === id && !x.annule).map((x) => x.id));
      const bateaux = d.reservations.filter((r) => dossiers.has(r.dossier_id) && r.statut !== "annule" && /4 Islands|Phi Phi|Koh Rok/i.test(r.libelle) && r.lieu_pickup && !r.details?.envois);
      expect(bateaux.length).toBeGreaterThan(0);
      await gestion.aller(`#/reservation/${bateaux[0].id}`);
      await gestion.bouton("Envoyer le voucher").first().click();
      await expect(gestion.dialogue().locator("#voucher-lignes-masquees")).toContainText("statut du paiement");
      await expect(gestion.dialogue().locator(".envoi-apercu img")).toBeVisible();
      await page.screenshot({ path: info.outputPath("envoi.png") });
    });

    test("un message type avec une variable que l'usage ne remplit pas est refusé", async ({ gestion, page }, info) => {
      await gestion.demo("?demo");
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/messages");
      await page.getByRole("button", { name: "Nouveau message" }).click();
      const f = gestion.dialogue();
      await f.getByLabel("Titre", { exact: true }).fill("Facture");
      await f.locator("#m-cle").selectOption("envoi_facture", { force: true });
      await f.getByLabel("Langue", { exact: true }).selectOption("en", { force: true });
      await f.getByLabel("Texte", { exact: true }).fill("Invoice {numero}. Call {telephone}");
      await expect(f.getByRole("status").filter({ hasText: "{telephone}" })).toBeVisible();
      await page.screenshot({ path: info.outputPath("message.png") });
      await f.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect(page.locator("#toasts")).toContainText("Rien n'est enregistré");
      await expect(f).toBeVisible();
      const enregistres = async () => { const { d, id } = await excursions(gestion); return (d.reglages[id].messages || []).filter((m) => m.titre === "Facture").map((m) => m.corps); };
      expect(await enregistres()).toEqual([]);
      await f.getByLabel("Texte", { exact: true }).fill("Invoice {numero}");
      await f.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect.poll(enregistres).toEqual(["Invoice {numero}"]);
    });

    test("un rappel préparé par un automatisme laisse la trace du Point du soir, « Annuler » la retire", async ({ gestion, page }) => {
      await gestion.demo("?demo");
      // La démo : une règle « la veille », un service de demain, aucun rappel encore parti.
      await page.evaluate((cle) => {
        const d = JSON.parse(localStorage.getItem(cle));
        const id = d.entites.find((e) => e.nom === "Excursions démo").id;
        d.reglages[id].automatismes = [{ id: "a_essai001", actif: true, depuis: "2026-12-01", quand: { type: "avant", jours: 1 }, si: {}, alors: { type: "message", pour: "client", texte: "Hi {prenom}, see you tomorrow.", langue: "en" } }];
        const dossiers = new Set(d.dossiers.filter((x) => x.entite_id === id && !x.annule).map((x) => x.id));
        const r = d.reservations.find((x) => dossiers.has(x.dossier_id) && x.statut !== "annule" && /4 Islands|Phi Phi|Koh Rok/i.test(x.libelle));
        r.date_service = "2026-12-03";
        r.details = { ...(r.details || {}) };
        delete r.details.pickup_annonce;
        localStorage.setItem(cle, JSON.stringify(d));
      }, CLES["?demo"]);
      await gestion.demo("?demo");
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/");
      if (format === "téléphone") await page.locator(".aj-onglet-afaire").click();
      // Le bloc des automatismes arrive après la colonne : on l'attend avant de regarder s'il est replié.
      await expect(page.locator(".aj-afaire [data-groupe^='auto-']").first()).toBeVisible();
      const groupe = page.locator(".aj-afaire .auto-groupe > button[aria-expanded='false']");
      if (await groupe.count()) await groupe.first().click();
      const ligne = page.locator(".aj-afaire .auto-item").first();
      await ligne.locator(".auto-geste").click();
      const m = gestion.dialogue();
      await expect(m.locator("#msg-texte")).toHaveValue(/see you tomorrow/);
      // Un mot resté entre accolades se voit avant l'envoi.
      await m.locator("#msg-texte").fill("Hi {numero}");
      await expect(m.getByRole("alert")).toContainText("{numero}");
      await m.locator("#msg-texte").fill("Hi");
      await expect(m.getByRole("alert")).toHaveCount(0);
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await m.getByRole("button", { name: gestion.t("Copier"), exact: true }).click();
      const traces = async () => (await gestion.donnees()).reservations.filter((r) => r.details?.pickup_annonce?.pour === "2026-12-03").length;
      await expect.poll(traces).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await page.locator("#toasts").getByRole("button", { name: gestion.t("Annuler") }).click();
      await expect.poll(traces).toBe(0);
    });
  });
}
