// Régler l'outil en parlant à l'Assistant (14.12.2026), sur la démo : chaque demande donne une carte avant/après, rien n'est écrit avant
// « Appliquer », « Annuler le changement » rend l'état d'avant. Ordinateur, téléphone, et l'anglais au téléphone. CAPTURES=<dossier>
// garde une image de chaque carte.
import path from "node:path";
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

for (const [nom, langue, viewport] of [["ordinateur, français", "fr", ORDINATEUR], ["téléphone, français", "fr", TELEPHONE], ["téléphone, anglais", "en", TELEPHONE]]) {
  test.describe(nom, () => {
    test.use({ langue, viewport, hasTouch: viewport !== ORDINATEUR });

    const ouvrir = async (gestion) => {
      await gestion.demo();
      await gestion.entreprise("Excursions démo");
      await gestion.aller("#/agent");
      if (viewport !== ORDINATEUR) await gestion.bouton("Nouvelle").click();
    };
    const dire = async (gestion, page, texte) => {
      const cartes = page.locator(".agent-carte");
      const avant = await cartes.count();
      await page.getByRole("textbox", { name: gestion.t("Message à l'assistant"), exact: true }).fill(texte);
      await gestion.bouton("Envoyer").click();
      await expect(cartes).toHaveCount(avant + 1);
      await expect(gestion.bouton("Envoyer")).toBeVisible();
      // La carte est repérée par son rang : « la dernière » changerait avec la suivante.
      return cartes.nth(avant);
    };
    // Rien ne déborde, chaque cible de la carte fait au moins 44 px ; une image si CAPTURES est donné.
    const verifier = async (page, carte, quoi) => {
      await expect(async () => carte.evaluate((n) => n.scrollIntoView({ block: "start" }), null, { timeout: 2000 })).toPass();
      const mesures = await carte.evaluate((n) => ({ large: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), dedans: Math.max(0, n.scrollWidth - n.clientWidth), cibles: [...n.querySelectorAll("button, input:not([type=checkbox]), select, label.case, summary")].filter((x) => x.getClientRects().length).map((x) => [x.textContent.trim().slice(0, 30), Math.round(x.getBoundingClientRect().height)]).filter(([, t]) => t < 44) }));
      expect(mesures, quoi).toEqual({ large: 0, dedans: 0, cibles: [] });
      if (process.env.CAPTURES) await page.screenshot({ path: path.join(process.env.CAPTURES, `${nom.replace(/\W+/g, "-")}-${quoi}.png`) });
    };
    const reglagesDe = async (gestion, page) => {
      const d = await gestion.donnees();
      const id = await page.locator("#entite-menu, #entite-haut").first().inputValue();
      return { d, id, r: d.reglages[id] };
    };
    const appliquer = async (gestion, carte) => {
      await carte.getByRole("button", { name: gestion.t("Appliquer"), exact: true }).click();
      await expect(carte).toContainText(gestion.t("Appliqué"));
    };
    const annuler = async (gestion, carte) => {
      await carte.getByRole("button", { name: gestion.t("Annuler le changement"), exact: true }).click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Annuler le changement"), exact: true }).click();
      await expect(carte).toContainText(gestion.t("Revenu comme avant."));
    };

    test("la taille des palmes pour la plongée, imprimée : proposée, appliquée, annulée", async ({ gestion, page }) => {
      await ouvrir(gestion);
      const carte = await dire(gestion, page, "Demande la taille des palmes pour la plongée et imprime-la");
      await expect(carte).toContainText("Taille des palmes");
      await expect(carte).toContainText(gestion.t("Ce champ vaut pour toutes les entreprises de l'organisation."));
      expect((await reglagesDe(gestion, page)).r.genres_service).toBeUndefined();
      await verifier(page, carte, "genre");
      await appliquer(gestion, carte);
      let x = await reglagesDe(gestion, page);
      expect(x.r.genres_service.map((g) => [g.nom, g.champs])).toEqual([["Plongée", ["taille_des_palmes"]]]);
      expect(x.d.champs_definitions.find((c) => c.cle === "taille_des_palmes").sur_documents).toBe(true);
      await verifier(page, carte, "genre-applique");
      // Rechargée, la carte sait toujours s'annuler.
      await page.reload();
      await expect(page.locator(".agent-carte").last()).toContainText(gestion.t("Annuler le changement"));
      await annuler(gestion, page.locator(".agent-carte").last());
      x = await reglagesDe(gestion, page);
      expect(x.r.genres_service).toBeUndefined();
      expect(x.d.champs_definitions.find((c) => c.cle === "taille_des_palmes").masque_le).toBeTruthy();
    });

    test("un type de partenaire, une ligne de voucher avec son aperçu, un automatisme", async ({ gestion, page }) => {
      await ouvrir(gestion);
      const type = await dire(gestion, page, "Ajoute un type de partenaire Spa");
      await expect(type).toContainText("Spa");
      await verifier(page, type, "type");
      await appliquer(gestion, type);
      expect((await reglagesDe(gestion, page)).r.partenaires.types.map((t) => t.nom)).toContain("Spa");

      const voucher = await dire(gestion, page, "Retire la ligne Departure Time des vouchers de transfert");
      await expect(voucher).toContainText("Departure Time");
      await verifier(page, voucher, "voucher");
      await voucher.getByRole("button", { name: gestion.t("Voir le voucher avec ce changement"), exact: true }).click();
      const apercu = gestion.dialogue().locator(".outil-apercu");
      await expect(apercu).toContainText("Transfer Voucher");
      await expect(apercu).toContainText("Pickup Time");
      await expect(apercu).not.toContainText("Departure Time");
      // La feuille du téléphone finit de monter avant l'image.
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
      if (process.env.CAPTURES) await page.screenshot({ path: path.join(process.env.CAPTURES, `${nom.replace(/\W+/g, "-")}-voucher-apercu.png`) });
      await page.keyboard.press("Escape");
      await appliquer(gestion, voucher);
      expect((await reglagesDe(gestion, page)).r.voucher.atelier.entreprise.transfert.masques.heure_depart).toBe(true);

      const regle = await dire(gestion, page, "La veille de chaque sortie en bateau, prépare le message de rappel");
      await expect(regle.locator(".aide[role=status]")).toContainText(/\d/);
      await verifier(page, regle, "automatisme");
      await appliquer(gestion, regle);
      expect((await reglagesDe(gestion, page)).r.automatismes).toHaveLength(1);
      await annuler(gestion, regle);
      expect((await reglagesDe(gestion, page)).r.automatismes).toBeUndefined();
      // La première carte, plus haut, s'annule toujours.
      await annuler(gestion, type);
      expect((await reglagesDe(gestion, page)).r.partenaires?.types).toBeUndefined();
    });

    test("un champ, une période de prix, une question quand c'est ambigu", async ({ gestion, page }) => {
      await ouvrir(gestion);
      const champ = await dire(gestion, page, "Ajoute un champ Allergies sur la fiche client");
      await verifier(page, champ, "champ");
      await appliquer(gestion, champ);
      expect((await reglagesDe(gestion, page)).d.champs_definitions.find((c) => c.cle === "allergies").objet).toBe("client");

      const { d, id } = await reglagesDe(gestion, page);
      const tarif = d.prestations.find((p) => p.entite_id === id && p.actif !== false && p.unite === "pp" && d.prestations.filter((q) => q.entite_id === id && `${q.libelle} ${q.libelle_en || ""}`.includes(p.libelle)).length === 1);
      const saison = await dire(gestion, page, `Ajoute une période haute saison du 15.12 au 15.01 à 2600 sur ${tarif.libelle}`);
      await verifier(page, saison, "saison");
      await appliquer(gestion, saison);
      const apres = (await gestion.donnees()).prestations.find((p) => p.id === tarif.id);
      expect(apres.details.saisons.map((s) => [s.du, s.au, s.prix])).toEqual([["12-15", "01-15", 2600]]);
      await annuler(gestion, saison);
      expect((await gestion.donnees()).prestations.find((p) => p.id === tarif.id).details.saisons).toBeUndefined();

      const cartes = await page.locator(".agent-carte").count();
      await page.getByRole("textbox", { name: gestion.t("Message à l'assistant"), exact: true }).fill("Retire la ligne Departure Time des vouchers");
      await gestion.bouton("Envoyer").click();
      await expect(page.locator(".agent-fil")).toContainText(gestion.t("Quel document : billet de bateau, sortie en mer, transfert, activité, location ou confirmation de réservation ?"));
      await expect(page.locator(".agent-carte")).toHaveCount(cartes);
      await gestion.sain();
    });

    test("un texte de voucher retouché avant d'appliquer, une carte devenue impossible, et une agence sans vouchers", async ({ gestion, page }) => {
      await ouvrir(gestion);
      const texte = await dire(gestion, page, "Ajoute le texte « Please bring a towel. » sur les vouchers de sortie en mer");
      const brouillon = texte.getByRole("textbox", { name: gestion.t("Texte ({langue})", { langue: "EN" }), exact: true });
      await expect(brouillon).toHaveValue("Please bring a towel.");
      await brouillon.fill("Please bring a towel and a hat.");
      await verifier(page, texte, "texte");
      await appliquer(gestion, texte);
      expect((await reglagesDe(gestion, page)).r.voucher.atelier.entreprise.bateau.ajouts.map((a) => a.texte.en)).toEqual(["Please bring a towel and a hat."]);
      // Le texte retouché s'annule aussi : le journal garde ce qui a vraiment été écrit.
      await annuler(gestion, texte);
      expect((await reglagesDe(gestion, page)).r.voucher.atelier).toBeUndefined();

      const un = await dire(gestion, page, "Ajoute un type de partenaire Spa");
      const deux = await dire(gestion, page, "Ajoute un type de partenaire Spa");
      await appliquer(gestion, un);
      await deux.getByRole("button", { name: gestion.t("Appliquer"), exact: true }).click();
      await expect(deux.getByRole("alert")).toContainText(gestion.t("Deux types portent le même nom."));
      gestion.admis.push(gestion.t("Deux types portent le même nom."));
      // L'erreur reste jusqu'à ce qu'on la ferme : elle ne doit recouvrir ni le champ ni « Envoyer » (14.12.2026).
      await expect(page.locator("#toasts .toast.erreur")).toBeVisible();
      await expect.poll(() => page.evaluate(() => {
        const s = document.querySelector(".agent-saisie").getBoundingClientRect();
        return [...document.querySelectorAll("#toasts .toast")].filter((n) => { const r = n.getBoundingClientRect(); return r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top; }).map((n) => n.textContent);
      })).toEqual([]);
      expect((await reglagesDe(gestion, page)).r.partenaires.types.filter((t) => t.nom === "Spa")).toHaveLength(1);
      await deux.getByRole("button", { name: gestion.t("Écarter"), exact: true }).click();

      // L'agence sur mesure n'a ni partenaires ni vouchers : aucune carte, une phrase.
      await gestion.aller("#/");
      await gestion.entreprise("Agence démo");
      await gestion.aller("#/agent");
      if (viewport !== ORDINATEUR) await gestion.bouton("Nouvelle").click();
      else await gestion.bouton("Nouvelle").first().click();
      await page.getByRole("textbox", { name: gestion.t("Message à l'assistant"), exact: true }).fill("Ajoute un type de partenaire Spa");
      await gestion.bouton("Envoyer").click();
      await expect(page.locator(".agent-fil")).toContainText(gestion.t("Ce réglage n'existe pas dans cette entreprise."));
      await expect(page.locator(".agent-carte")).toHaveCount(0);
    });
  });
}
