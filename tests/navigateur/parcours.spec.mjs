// Dix gestes de tous les jours, de bout en bout, sur téléphone et sur ordinateur, en français et en anglais.
import { test, expect, CLES, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const CLIENT = "Zoé Essai";

// Dans un formulaire « Nouveau dossier » : un client qui n'existe pas encore.
async function nouveauClient(gestion, page, libelle) {
  const champ = page.getByRole("combobox", { name: gestion.t(libelle), exact: true });
  await champ.fill(CLIENT);
  await page.getByRole("option", { name: CLIENT }).click();
  await expect(page.getByLabel(gestion.t("Prénom"), { exact: true })).toHaveValue("Zoé");
}
// Un dossier d'excursion avec un service daté ; rend son adresse.
async function dossierAvecService(gestion, page) {
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/dossiers/nouveau");
  await nouveauClient(gestion, page, "Client");
  await gestion.bouton("Ajouter un service").click();
  await gestion.dialogue().getByRole("button", { name: /^Discover Scuba Diving/ }).click();
  await gestion.bouton("Ajouter", gestion.dialogue()).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel(gestion.t("Date du service"), { exact: true }).fill("2026-12-05");
  await page.getByLabel(gestion.t("Heure de pickup"), { exact: true }).fill("08:30");
  await gestion.neuf(() => gestion.bouton("Créer la facture").click());
  await expect(page).toHaveURL(/#\/dossier\/[\w-]+$/);
  return gestion.hash();
}
// Un message du client arrive pendant que le bouton est enfoncé : l'écran se met à jour sous le doigt, le clic compte quand même.
// L'arrivée est écrite comme par un autre onglet de la démo ; l'essai attend de la voir dans le fil avant de relâcher.
async function clicPendantUneArrivee(page, bouton, texte) {
  await bouton.hover();
  await page.mouse.down();
  await page.evaluate(
    ([cle, texte]) => {
      const d = JSON.parse(localStorage.getItem(cle));
      const id = new URLSearchParams(location.hash.split("?")[1]).get("c");
      const c = d.whatsapp_conversations.find((x) => x.id === id);
      const modele = d.whatsapp_messages.filter((m) => m.conversation_id === id && m.sens === "entrant").pop();
      const le = new Date().toISOString();
      d.whatsapp_messages.push({ ...modele, id: crypto.randomUUID(), texte, envoye_le: le, recu_le: le });
      Object.assign(c, { dernier_message_le: le, dernier_sens: "entrant" });
      localStorage.setItem(cle, JSON.stringify(d));
      window.dispatchEvent(new StorageEvent("storage", { key: cle }));
    },
    [CLES["?demo"], texte]
  );
  await expect(page.getByRole("region", { name: "Conversation" }).getByText(texte, { exact: true })).toBeVisible();
  await page.mouse.up();
}

for (const [viewport, langue] of [[ORDINATEUR, "fr"], [ORDINATEUR, "en"], [TELEPHONE, "fr"], [TELEPHONE, "en"]]) {
  test.describe(`${viewport.width} px, ${langue}`, () => {
    test.use({ viewport, langue });

    const mobile = viewport === TELEPHONE;

    test.beforeEach(async ({ gestion, page }) => {
      await gestion.demo();
      await expect(page.locator("html")).toHaveAttribute("lang", langue);
    });
    test.afterEach(({ gestion }) => gestion.sain());

    test("créer un dossier", async ({ gestion, page }) => {
      await gestion.entreprise("Agence démo");
      await gestion.aller("#/dossiers");
      // Le lien en haut de la liste sur ordinateur, la feuille « Dire » de la barre du bas sur téléphone (refonte de la coque, 06.12.2026).
      if (mobile) await page.locator(".barre-onglets .bouton-dire").click();
      await gestion.neuf(() => (mobile ? gestion.dialogue().getByRole("button", { name: gestion.t("Nouveau dossier") }) : page.locator("a[href='#/dossiers/nouveau']:visible").first()).click());
      await nouveauClient(gestion, page, "Rechercher ou créer un client");
      await gestion.neuf(() => gestion.bouton("Créer le dossier").click());
      await gestion.aller("#/dossiers");
      await expect(page.getByRole("link", { name: CLIENT }).first()).toBeVisible();
    });

    test("ajouter un service et obtenir la facture", async ({ gestion, page }) => {
      const adresse = await dossierAvecService(gestion, page);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(CLIENT);
      const d = await gestion.donnees();
      const id = adresse.split("/")[2];
      expect(d.reservations.filter((r) => r.dossier_id === id && r.date_service === "2026-12-05")).toHaveLength(1);
      expect(d.documents.filter((x) => x.dossier_id === id && x.type === "facture")).toHaveLength(1);
    });

    test("un devis puis sa facture", async ({ gestion, page }) => {
      await gestion.entreprise("Agence démo");
      await gestion.aller("#/dossiers/nouveau");
      await nouveauClient(gestion, page, "Rechercher ou créer un client");
      await gestion.neuf(() => gestion.bouton("Créer le dossier").click());
      await expect(page).toHaveURL(/#\/doc\//);
      await gestion.bouton("Ajouter une ligne").click();
      await page.getByLabel(gestion.t("Libellé"), { exact: true }).fill("Circuit d'essai");
      // Un prix de ligne est un champ texte (jamais type=number, qui lisait « 1.250 » comme 1,25) : tapé avec le point des milliers.
      const prix = page.locator("main input[data-signe]:visible").first();
      await prix.fill("1.250");
      await expect(prix.locator("xpath=following-sibling::p[contains(@class,'montant-compris')]")).toContainText(/1.?250/);
      await expect(page.getByText("Circuit d'essai").first()).toBeAttached();
      await gestion.neuf(() => page.getByRole("link", { name: `← ${CLIENT}` }).click());
      await gestion.neuf(() => gestion.bouton("Créer la facture").first().click());
      await expect(page).toHaveURL(/#\/doc\//);
      await expect(page.getByLabel(gestion.t("Libellé"), { exact: true })).toHaveValue("Circuit d'essai");
      // L'agence de démo n'a pas de conditions propres aux factures : l'outil le signale, et l'essai vérifie qu'il le fait.
      const avis = gestion.t("Aucune variante de conditions pour les factures dans les réglages : la facture garde celle du devis. Vérifiez la phrase avant l'envoi.");
      await expect(page.locator("#toasts")).toContainText(avis);
      gestion.admis.push(avis);
      const d = await gestion.donnees();
      const dossier = d.documents.find((x) => x.id === page.url().split("/doc/")[1]).dossier_id;
      expect(d.documents.filter((x) => x.dossier_id === dossier).map((x) => x.type).sort()).toEqual(["devis", "facture"]);
      const ligne = d.documents.find((x) => x.dossier_id === dossier && x.type === "devis").contenu.lignes[0];
      expect([ligne.montant, ligne.unite].filter((x) => x !== null && x !== undefined)).toEqual([1250]);
    });

    test("ouvrir un voucher", async ({ gestion, page }) => {
      await dossierAvecService(gestion, page);
      await gestion.bouton("Envoyer le voucher").first().click();
      await expect(gestion.dialogue()).toBeVisible();
      // Le service n'a pas de lieu de pickup : le voucher ne s'affiche pas (D20) avant qu'on l'ait saisi.
      await gestion.dialogue().getByLabel(gestion.t("Lieu de pickup"), { exact: true }).fill("Hotel Sunset, Klong Dao");
      await gestion.dialogue().getByRole("button", { name: gestion.t("Enregistrer le lieu") }).click();
      await expect(gestion.dialogue().locator(".voucher, canvas, img, iframe").first()).toBeVisible();
    });

    test("cocher une tâche", async ({ gestion, page }) => {
      await gestion.entreprise("Agence démo");
      await gestion.aller("#/taches");
      const avant = (await gestion.donnees()).taches.filter((t) => t.fait).length;
      await page.locator("main li input[type=checkbox]").first().click();
      await expect.poll(async () => (await gestion.donnees()).taches.filter((t) => t.fait).length).toBe(avant + 1);
    });

    test("ouvrir une conversation WhatsApp et préparer une réponse", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/whatsapp");
      await page.locator("a.wa-conv:visible", { hasText: "Lea Moreau" }).first().click();
      await gestion.bouton("Préparer une réponse").click();
      await expect(page.getByLabel(gestion.t("Réponse préparée"), { exact: true })).toHaveValue(/\S{2,}/);
    });

    test("un message qui arrive pendant l'appui ne fait pas perdre le clic", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/whatsapp");
      await page.locator("a.wa-conv:visible", { hasText: "Lea Moreau" }).first().click();
      const champ = page.getByLabel(gestion.t("Réponse préparée"), { exact: true });
      await clicPendantUneArrivee(page, gestion.bouton("Préparer une réponse"), "Are you still there?");
      await expect(champ).toHaveValue(/\S{2,}/);
      await clicPendantUneArrivee(page, gestion.bouton("Ignorer"), "One more thing");
      await expect(champ).toHaveCount(0);
    });

    test("poser une question à l'Assistant de démo", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/agent");
      if (mobile) await gestion.bouton("Nouvelle").click();
      await page.getByRole("textbox", { name: gestion.t("Message à l'assistant"), exact: true }).fill("Une sortie en longtail samedi ?");
      await gestion.bouton("Envoyer").click();
      await expect(gestion.bouton("Copier la réponse").first()).toBeVisible({ timeout: 10_000 });
      await expect(page).toHaveURL(/#\/agent\/[\w-]+$/);
    });

    test("importer un petit tableur", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/import");
      await page.locator("main input[type=file]").setInputFiles({ name: "clients.csv", mimeType: "text/csv", buffer: Buffer.from("Prénom;Nom;E-mail;Téléphone\nAda;Exemple;ada@example.com;+41790000001\nBen;Exemple;ben@example.com;+41790000002\n") });
      await gestion.bouton("Voir l'aperçu").click();
      await page.locator("main button.principal:visible").last().click();
      await expect(page.getByRole("heading", { name: gestion.t("Import terminé"), exact: true })).toBeVisible();
      expect((await gestion.donnees()).clients.filter((c) => c.nom === "Exemple").map((c) => c.prenom).sort()).toEqual(["Ada", "Ben"]);
    });

    test("inviter une personne", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/admin");
      if (mobile) await gestion.bouton("Utilisateurs").click();
      await gestion.bouton("Inviter une personne").click();
      await gestion.dialogue().getByLabel(gestion.t("Adresse e-mail"), { exact: true }).fill("ada@example.com");
      await gestion.dialogue().getByLabel(gestion.t("Nom affiché"), { exact: true }).fill("Ada Exemple");
      await gestion.bouton("Créer le compte et le lien", gestion.dialogue()).click();
      await expect(page.getByRole("dialog", { name: gestion.t("Compte créé") })).toBeVisible();
      expect((await gestion.donnees()).profils.some((p) => p.email === "ada@example.com")).toBe(true);
    });

    test("tout encaissé puis un service annulé : la carte d'argent dit le reçu et le total sur deux lignes", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/dossiers");
      // Au bureau, le nom ouvre le panneau de la liste : la fiche par son adresse.
      await gestion.aller(await page.getByRole("link", { name: "Lina Nguyen" }).first().getAttribute("href"));
      await page.locator("button:visible", { hasText: gestion.t("Encaisser") }).first().click();
      await expect(page.locator("#p-montant")).toHaveValue(/\d/);
      await gestion.bouton("Enregistrer le paiement").click();
      const carte = page.locator(".f-argent:visible").first();
      await expect(carte).toContainText(gestion.t("Soldé"));
      await page.locator("button.f-menu-bouton:visible").first().click();
      await page.getByRole("menuitem", { name: gestion.t("Annuler un service ou le dossier") }).click();
      const fenetre = gestion.dialogue();
      await fenetre.locator("input[type=checkbox]").nth(1).uncheck();
      await fenetre.getByRole("button", { name: gestion.t("Météo"), exact: true }).click();
      await fenetre.getByRole("button", { name: /^(Annuler 1 service|Cancel 1 service)$/ }).click();
      await gestion.bouton("Plus tard", gestion.dialogue()).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(carte).toContainText(gestion.t("À rembourser"));
      await expect(carte).toContainText(gestion.t("Total"));
      await expect(carte.locator(".f-sur")).toHaveCount(0);
    });

    test("payer un partenaire", async ({ gestion, page }) => {
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/du");
      // Chaque ligne qui a un reste ouvre ses services (le passé est coché d'office), puis la fenêtre de paiement.
      const aPayer = page.locator(".du-ensemble button.principal:visible"); // dans la Comptabilité, un paiement par partenaire
      const avant = await aPayer.count();
      await aPayer.first().click();
      // La fenêtre ne coche d'office que les services passés (D17) : on coche aussi ceux qui restent à venir.
      const cases = gestion.dialogue().locator("input[type=checkbox]");
      await expect(cases.first()).toBeVisible();
      for (const c of await cases.all()) await c.check();
      await expect(cases).toHaveCount(await cases.count());
      expect(await gestion.dialogue().locator("input[type=checkbox]:not(:checked)").count()).toBe(0);
      await gestion.dialogue().locator("button.principal").click();
      await expect(gestion.bouton("Enregistrer le paiement", gestion.dialogue())).toBeVisible();
      await gestion.dialogue().getByLabel(gestion.t("Référence ou note"), { exact: true }).fill("VIREMENT ESSAI 42");
      await gestion.bouton("Enregistrer le paiement", gestion.dialogue()).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(aPayer).toHaveCount(avant - 1);
      // Le paiement se retrouve par sa référence, comme pour lire un relevé bancaire.
      // Repliée dans la Comptabilité : seul ce qui reste à payer est ouvert (RC-B15).
      await page.locator("details.du-paiements > summary").click();
      await page.getByLabel(gestion.t("Rechercher un paiement"), { exact: true }).fill("VIREMENT ESSAI 42");
      await expect(page.locator(".du-faits")).toContainText("VIREMENT ESSAI 42");
    });
  });
}
