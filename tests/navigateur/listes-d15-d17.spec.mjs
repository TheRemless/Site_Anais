// Lot Listes, D17 et D15 dans un vrai navigateur, sur la démo (2 décembre 2026) : « Payer » sur la fiche du partenaire avec seulement les services
// passés cochés d'office, et les avertissements de saisie de « Nouveau dossier ». Téléphone 375 et 402, bureau 1280 et 1440, français et anglais.
import { test, expect } from "./aides.mjs";

const TAILLES = [
  { nom: "téléphone 375", width: 375, height: 812 },
  { nom: "téléphone 402", width: 402, height: 874 },
  { nom: "bureau 1280", width: 1280, height: 800 },
  { nom: "bureau 1440", width: 1440, height: 900 },
];
const AUJOURDHUI = "2026-12-02";
const CAPTURES = process.env.CAPTURES || "traces";

// Ce qui doit tenir à toute taille : pas de défilement horizontal, cibles de 44 px, texte de 12 px au moins, dans la zone donnée.
async function mesures(page, zone) {
  return page.evaluate((s) => {
    const racine = document.querySelector(s);
    const visible = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden";
    const petitsTextes = [];
    const cibles = [];
    for (const n of racine.querySelectorAll("*")) {
      if (!visible(n)) continue;
      const texteDirect = [...n.childNodes].some((c) => c.nodeType === 3 && c.data.trim());
      if (texteDirect && parseFloat(getComputedStyle(n).fontSize) < 12) petitsTextes.push(`${n.tagName} ${n.textContent.trim().slice(0, 30)}`);
    }
    for (const n of racine.querySelectorAll("button, a.bouton, label.pp-choix, input[type=checkbox]")) {
      if (!visible(n)) continue;
      const r = (n.closest("label.pp-choix") || n).getBoundingClientRect();
      if (r.height < 43.5) cibles.push(`${n.tagName} ${(n.textContent || n.id).trim().slice(0, 30)} ${Math.round(r.height)}px`);
    }
    // Le menu des personnes de la démo (#demo-utilisateur) déborde en anglais à 402 px, sur tous les écrans : il n'est pas de l'outil.
    const dehors = [...racine.querySelectorAll("*")].filter((n) => visible(n) && !n.closest("#demo-utilisateur") && n.getBoundingClientRect().right > window.innerWidth + 1).map((n) => `${n.tagName}.${n.className}`).slice(0, 5);
    return { debordement: dehors, petitsTextes, cibles };
  }, zone);
}

for (const langue of ["fr", "en"]) {
  test.describe(`D17 et D15, ${langue}`, () => {
    test.use({ langue });
    for (const taille of TAILLES) {
      test(`D17 : « Payer » sur la fiche du partenaire, seul le passé coché, ${taille.nom}`, async ({ gestion, page }) => {
        await page.setViewportSize({ width: taille.width, height: taille.height });
        await gestion.demo();
        await gestion.entreprise("Excursions démo");
        await gestion.aller("#/partenaires");
        await gestion.neuf(() => page.getByRole("link", { name: /Longtail démo/ }).first().click());
        const bloc = page.locator(".pf-du");
        await expect(bloc).toBeVisible();
        await expect(bloc).toContainText(gestion.t("Dû à ce partenaire"));
        await expect(bloc).toContainText("THB");
        await gestion.sain();
        let m = await mesures(page, ".pf-du");
        expect(m, "fiche : bloc du dû").toEqual({ debordement: [], petitsTextes: [], cibles: [] });
        await page.screenshot({ path: `${CAPTURES}/d17-fiche-${langue}-${taille.width}.png` });

        await bloc.getByRole("button", { name: new RegExp(`^${gestion.t("Payer")}`) }).click();
        const fenetre = gestion.dialogue();
        await expect(fenetre).toBeVisible();
        const donnees = await gestion.donnees();
        const dates = new Map(donnees.reservations.map((r) => [r.id, r.date_service]));
        const cases = await fenetre.locator("input[type=checkbox]").evaluateAll((l) => l.map((c) => ({ id: c.id.replace("du-coche-", ""), coche: c.checked })));
        expect(cases.length, "des services à payer").toBeGreaterThan(0);
        for (const c of cases) {
          const date = dates.get(c.id);
          const passe = !!date && date < AUJOURDHUI;
          expect(c.coche, `service du ${date || "sans date"} : ${passe ? "passé, coché" : "pas passé, non coché"}`).toBe(passe);
        }
        const passes = cases.filter((c) => c.coche).length;
        const bouton = fenetre.getByRole("button", { name: new RegExp(`^${gestion.t("Payer la sélection")}`) });
        if (passes) {
          await expect(bouton).toBeEnabled();
          await expect(bouton).toContainText("THB");
        } else {
          await expect(bouton).toBeDisabled();
          await expect(fenetre.locator("#du-pourquoi")).toContainText(gestion.t("Aucun service passé à payer pour l'instant."));
        }
        if (cases.some((c) => !c.coche)) await expect(fenetre).toContainText(gestion.t("Pas encore passé"));
        m = await mesures(page, "[role=dialog]");
        expect(m, "fenêtre du paiement").toEqual({ debordement: [], petitsTextes: [], cibles: [] });
        await page.screenshot({ path: `${CAPTURES}/d17-fenetre-${langue}-${taille.width}.png` });

        // Cocher un service à venir allume le bouton ; tout décocher l'éteint avec sa phrase.
        const aVenir = fenetre.locator("input[type=checkbox]:not(:checked)").first();
        if (await aVenir.count()) {
          await aVenir.check();
          await expect(bouton).toBeEnabled();
        }
        while (await fenetre.locator("input[type=checkbox]:checked").count()) await fenetre.locator("input[type=checkbox]:checked").first().uncheck();
        await expect(bouton).toBeDisabled();
        await expect(fenetre.locator("#du-pourquoi")).not.toBeEmpty();

        // Retour du navigateur : la fenêtre se ferme d'abord, la fiche reste.
        const adresse = await gestion.hash();
        await page.goBack();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        expect(await gestion.hash()).toBe(adresse);
        await expect(bloc).toBeVisible();
        await gestion.sain();
      });

      test(`D15 : avertissements de Nouveau dossier, ${taille.nom}`, async ({ gestion, page }) => {
        await page.setViewportSize({ width: taille.width, height: taille.height });
        await gestion.demo();
        await gestion.entreprise("Excursions démo");
        await gestion.aller("#/dossiers/nouveau");
        await page.locator("#nd-ajouter").click();
        const fenetre = gestion.dialogue();
        await fenetre.locator("#cp-date").fill("2026-11-20");
        await fenetre.locator("button.choix-tete", { hasText: "4 Islands by longtail, full day" }).first().click();
        await fenetre.locator("li.choix.deplie button.principal").click();
        await fenetre.getByRole("button", { name: gestion.t("Terminé") }).click();
        const avert = page.locator(".carte-ligne .nd-avert");
        await expect(avert).toBeVisible();
        await expect(avert).toContainText(gestion.t("Date passée."));
        await expect(avert).toContainText(gestion.t("Vérifiez la date, ou gardez-la si le service a déjà eu lieu."));
        // Une phrase, pas une erreur : aucune alerte, le bouton de création reste allumé.
        await expect(page.locator("#nouveau-dossier .erreur-champ:visible, #nouveau-dossier [aria-invalid=true]")).toHaveCount(0);
        await expect(page.locator("#nd-creer")).toBeEnabled();
        const m = await mesures(page, ".carte-ligne");
        expect(m.debordement).toEqual([]);
        expect(m.petitsTextes).toEqual([]);
        await page.locator(".carte-ligne").first().scrollIntoViewIfNeeded();
        await page.locator(".carte-ligne").first().screenshot({ path: `${CAPTURES}/d15-avert-${langue}-${taille.width}.png` });
        // La date corrigée, la phrase s'en va.
        await page.locator("#s0-d").fill("2026-12-20");
        await page.locator("#s0-d").blur();
        await expect(avert).toHaveCount(0);
        await gestion.sain();
      });
    }
  });
}
