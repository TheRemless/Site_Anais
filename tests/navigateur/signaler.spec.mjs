// Signaler, retours et journal d'usage (refonte, lot Signaler, 06.12.2026), joués dans un vrai navigateur sur la démo : la feuille depuis « Dire », les
// questions, le résumé, l'envoi, Mes retours, « Ce que l'outil note » (éteint, accepté, en pause, effacé), les droits de la boîte de l'éditeur.
// Téléphone et ordinateur, français et anglais, trois entreprises. Aucun défilement de côté, cibles de 44 px, aucune erreur dans la console.
import { test, expect } from "./aides.mjs";

const ECRANS = [
  { nom: "402 x 750", viewport: { width: 402, height: 750 }, telephone: true },
  { nom: "1440 x 900", viewport: { width: 1440, height: 900 } },
];
const ENTREPRISES = ["Excursions démo", "Taxi démo", "Agence démo"];
const sansDefilementDeCote = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const ouvrirSignaler = async (gestion, page, telephone) => {
  await page.locator(telephone ? ".barre-onglets .bouton-dire" : ".bouton-dire-colonne").click();
  await page.locator(".modal.dire .dire-signaler").click();
  const feuille = page.locator(".modal.rt");
  await expect(feuille).toBeVisible();
  await expect(feuille.getByRole("heading", { name: gestion.t("Signaler") })).toBeVisible();
  return feuille;
};

for (const { nom: ecran, viewport, telephone } of ECRANS) {
  for (const langue of ["fr", "en"]) {
    for (const entreprise of ENTREPRISES) {
      test.describe(`${ecran}, ${langue}, ${entreprise}`, () => {
        test.use({ viewport, langue, hasTouch: !!telephone });
        test.beforeEach(async ({ gestion }) => {
          await gestion.demo("?demo");
          await gestion.entreprise(entreprise);
        });
        test.afterEach(({ gestion }) => gestion.sain());

        test("signaler : dire, questions, résumé relu, envoi, puis Mes retours", async ({ gestion, page }) => {
          const feuille = await ouvrirSignaler(gestion, page, telephone);
          // Le contexte est déjà là : l'écran, l'entreprise, l'appareil.
          await expect(feuille.locator(".rt-sait")).toContainText(entreprise);
          expect(await sansDefilementDeCote(page)).toBe(true);
          // Rien ne part sans texte.
          await feuille.getByRole("button", { name: gestion.t("Continuer"), exact: true }).click();
          await expect(feuille.locator(".rt-erreur")).toHaveText(gestion.t("Écrivez ou dictez d'abord ce qui ne va pas"));
          await feuille.locator("#rt-texte").fill("alors euh le bouton envoyer est tout en bas et je voudrais qu'il soit en haut, ça m'énerve");
          await feuille.getByRole("button", { name: gestion.t("Continuer"), exact: true }).click();
          // Les questions de la démo : trois au plus, on les passe ou on y répond.
          let questions = 0;
          while (await feuille.locator(".rt-fil").count()) {
            questions++;
            expect(questions, "trois questions au plus").toBeLessThanOrEqual(3);
            if (await feuille.locator(".rt-choix button").count()) await feuille.locator(".rt-choix button").first().click();
            else await feuille.getByRole("button", { name: gestion.t("Passer cette question"), exact: true }).click();
          }
          await expect(feuille.locator("#rt-titre")).toBeVisible();
          // Les gestes joints et l'image sont décochés à chaque retour.
          for (const c of await feuille.locator("input[type=checkbox]").all()) await expect(c).not.toBeChecked();
          expect(await sansDefilementDeCote(page)).toBe(true);
          const petits = await feuille.locator("button, .rt-seg label, .rt-coche").evaluateAll((l) => l.filter((n) => n.getClientRects().length).map((n) => Math.round(n.getBoundingClientRect().height)).filter((h) => h < 44));
          expect(petits, "cibles de 44 px au moins").toEqual([]);
          // Le titre vide est refusé ; elle relit puis envoie.
          await feuille.locator("#rt-titre").fill("");
          await feuille.getByRole("button", { name: gestion.t("Envoyer à l'éditeur"), exact: true }).click();
          await expect(feuille.locator(".rt-erreur")).toHaveText(gestion.t("Donnez un titre"));
          await feuille.locator("#rt-titre").fill(`Bouton trop bas ${langue}`);
          await feuille.getByRole("button", { name: gestion.t("Envoyer à l'éditeur"), exact: true }).click();
          await expect(feuille.locator(".rt-fin")).toContainText(gestion.t("Envoyé à l'éditeur"));
          await feuille.getByRole("button", { name: gestion.t("Voir Mes retours"), exact: true }).click();
          await expect(page.locator(".rt-carte", { hasText: `Bouton trop bas ${langue}` })).toBeVisible();
          await expect(page.locator(".rt-carte", { hasText: `Bouton trop bas ${langue}` }).locator(".rt-etat")).toHaveText(gestion.t("Envoyé"));
          expect(await sansDefilementDeCote(page)).toBe(true);
          // Un retour qui n'a pas eu de réponse se retire (avec confirmation).
          await page.locator(".rt-carte", { hasText: `Bouton trop bas ${langue}` }).getByRole("button", { name: gestion.t("Retirer"), exact: true }).click();
        });

        test("journal : éteint tant qu'il n'est pas accepté, puis pause et effacement", async ({ gestion, page }) => {
          await gestion.aller("#/retours/notes");
          await expect(page.locator(".rt-statut")).toContainText(gestion.t("L'outil ne note rien pour l'instant"));
          // Rien n'est noté : aucune ligne après quelques écrans.
          await gestion.aller("#/clients");
          await gestion.aller("#/retours/notes");
          await expect(page.locator(".rt-lignes")).toContainText(gestion.t("Rien n'est noté : le journal est éteint"));
          expect(await sansDefilementDeCote(page)).toBe(true);
          await page.getByRole("button", { name: gestion.t("Accepter"), exact: true }).click();
          await expect(page.locator(".rt-statut")).toContainText(gestion.t("L'outil note vos gestes"));
          await gestion.aller("#/clients");
          await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
          await gestion.aller("#/retours/notes");
          await expect(page.locator(".rt-lignes tbody tr").first()).toBeVisible();
          // Jamais un texte saisi, un nom ni un montant dans ce qui est noté.
          const lues = await page.locator(".rt-lignes tbody").innerText();
          expect(lues).not.toMatch(/\d{3,}|@/);
          await page.getByRole("button", { name: gestion.t("Mettre en pause"), exact: true }).click();
          await expect(page.locator(".rt-statut")).toContainText(gestion.t("En pause depuis {quand}", { quand: "" }).trim().split(" ")[0]);
          const avant = await page.locator(".rt-lignes tbody tr").count();
          await gestion.aller("#/dossiers");
          await gestion.aller("#/retours/notes");
          expect(await page.locator(".rt-lignes tbody tr").count(), "rien n'est noté en pause").toBe(avant);
          await page.getByRole("button", { name: gestion.t("Reprendre"), exact: true }).click();
          await expect(page.locator(".rt-statut")).toContainText(gestion.t("L'outil note vos gestes"));
          await page.getByRole("button", { name: gestion.t("Effacer le journal"), exact: true }).click();
          await page.getByRole("dialog").last().getByRole("button", { name: gestion.t("Effacer le journal"), exact: true }).click();
          await expect(page.locator(".rt-lignes")).toContainText(gestion.t("Effacé à {quand}", { quand: "" }).trim().split(" ")[0]);
        });
      });
    }
  }
}

test.describe("droits de la boîte de l'éditeur", () => {
  test.use({ viewport: { width: 1440, height: 900 }, langue: "fr" });
  test.beforeEach(async ({ gestion }) => gestion.demo("?demo"));
  test.afterEach(({ gestion }) => gestion.sain());
  test("le compte plateforme voit la boîte et l'usage ; toute autre personne, administratrice comprise, n'a ni l'une ni l'autre ni les retours des autres", async ({ gestion, page }) => {
    const personnes = await gestion.utilisateurs();
    // Le compte plateforme (« Éditeur du logiciel ») n'a pas d'entreprise : il ouvre la boîte depuis sa page (décision du 06.12.2026).
    await gestion.utilisateur(personnes.find((u) => /Éditeur|Publisher/.test(u.nom)).id);
    await expect(page.getByRole("link", { name: gestion.t("Retours reçus") })).toBeVisible();
    await gestion.aller("#/retours/boite");
    await expect(page.locator(".rt-onglets")).toContainText("Boîte");
    await expect(page.locator(".rt-filtres")).toBeVisible();
    // Retour à sa page, où le choix de la personne de la démo se trouve.
    await gestion.neuf(() => page.getByRole("link", { name: gestion.t("Clients") }).click(), "#app > *");
    for (const u of personnes) {
      // Les comptes sans la coque habituelle (partenaire chauffeur, éditeur sans données, saisie des vouchers seuls) n'ont pas cet écran.
      if (/chauffeur|driver|Éditeur|Publisher|vouchers/.test(u.nom)) continue;
      await gestion.utilisateur(u.id);
      await gestion.aller("#/retours/boite");
      await expect(page.locator(".rt-onglets")).not.toContainText("Boîte");
      await expect(page.locator(".rt-ecran .vide")).toContainText("Accès réservé");
      await gestion.aller("#/retours/usage");
      await expect(page.locator(".rt-ecran .vide")).toContainText("Accès réservé");
      await gestion.aller("#/retours");
      // Les retours de la démo d'une autre personne (l'administratrice) n'y sont pas ; elle, ne voit que les siens.
      if (!/voit tout|sees everything/.test(u.nom)) await expect(page.locator(".rt-carte", { hasText: "Bouton trop bas" })).toHaveCount(0);
    }
  });
});

// ---- Les cas qui ne dépendent pas de l'écran : l'image, le plafond atteint, le réseau coupé puis revenu ----
for (const [nom, viewport, telephone] of [["402 x 750", { width: 402, height: 750 }, true], ["1440 x 900", { width: 1440, height: 900 }, false]]) {
  test.describe(`cas limites, ${nom}`, () => {
    test.use({ viewport, langue: "en", hasTouch: telephone });
    test.beforeEach(async ({ gestion }) => gestion.demo("?demo"));
    test.afterEach(({ gestion }) => gestion.sain());
    const jusquAuResume = async (gestion, page, texte) => {
      const feuille = await ouvrirSignaler(gestion, page, telephone);
      await feuille.locator("#rt-texte").fill(texte);
      await feuille.getByRole("button", { name: gestion.t("Continuer"), exact: true }).click();
      while (!(await feuille.locator("#rt-titre").count())) {
        if (await feuille.locator(".rt-choix button").count()) await feuille.locator(".rt-choix button").first().click();
        else if (await feuille.locator(".rt-passer, button.lien").count()) await feuille.getByRole("button", { name: gestion.t("Passer cette question"), exact: true }).click();
        else await page.waitForTimeout(100);
      }
      return feuille;
    };

    test("l'image : décochée d'office, prise puis retirée, reprise ; elle part avec le retour", async ({ gestion, page }) => {
      const feuille = await jusquAuResume(gestion, page, "le total est faux pour Julien Rochat, je voudrais voir le reste");
      const case_ = feuille.getByLabel(gestion.t("Joindre une image de l'écran"));
      await expect(case_).not.toBeChecked();
      await case_.check();
      await expect(feuille.locator(".rt-image img")).toBeVisible({ timeout: 30_000 });
      await expect(feuille.locator(".rt-image")).toContainText(gestion.t("Le texte des listes et tout ce qui est tapé sont masqués"));
      await feuille.getByRole("button", { name: gestion.t("Retirer"), exact: true }).click();
      await expect(feuille.getByLabel(gestion.t("Joindre une image de l'écran"))).not.toBeChecked();
      await feuille.getByLabel(gestion.t("Joindre une image de l'écran")).check();
      await expect(feuille.locator(".rt-image img")).toBeVisible({ timeout: 30_000 });
      await feuille.getByRole("button", { name: gestion.t("Envoyer à l'éditeur"), exact: true }).click();
      await expect(feuille.locator(".rt-fin")).toContainText(gestion.t("Envoyé à l'éditeur"));
      await feuille.getByRole("button", { name: gestion.t("Voir Mes retours"), exact: true }).click();
      const carte = page.locator(".rt-carte").filter({ hasText: "total est faux" });
      await carte.locator("summary").click();
      await expect(carte.locator(".rt-vignette")).toBeVisible();
    });

    test("plafond atteint : le retour part sans questions ni résumé du modèle, et le dit", async ({ gestion, page }) => {
      await page.evaluate(() => localStorage.setItem("gestion-demo-ia-indisponible", "1"));
      const feuille = await ouvrirSignaler(gestion, page, telephone);
      await feuille.locator("#rt-texte").fill("le bouton ne répond plus quand je veux envoyer");
      await feuille.getByRole("button", { name: gestion.t("Continuer"), exact: true }).click();
      await expect(feuille.locator("#rt-titre")).toBeVisible();
      await expect(feuille.locator(".rt-fil")).toHaveCount(0);
      await expect(feuille).toContainText(gestion.t("Le résumé reprend vos mots tels quels, sans l'aide de l'assistant. Relisez-le."));
      await feuille.getByRole("button", { name: gestion.t("Envoyer à l'éditeur"), exact: true }).click();
      await expect(feuille.locator(".rt-fin")).toContainText(gestion.t("Envoyé à l'éditeur"));
      await page.evaluate(() => localStorage.removeItem("gestion-demo-ia-indisponible"));
    });

    test("réseau coupé : le retour est gardé sur l'appareil puis part tout seul au retour du réseau, une seule fois", async ({ gestion, page, context }) => {
      const feuille = await jusquAuResume(gestion, page, "le bouton est coupé en bas, je voudrais le voir en entier");
      // L'outil télécharge la feuille et l'écran au repos (six secondes après l'ouverture) : on le laisse finir avant de couper.
      await page.waitForTimeout(7500);
      await context.setOffline(true);
      await feuille.getByRole("button", { name: gestion.t("Envoyer à l'éditeur"), exact: true }).click();
      await expect(feuille.locator(".rt-fin")).toContainText(gestion.t("Pas de réseau, gardé sur cet appareil"));
      await expect(feuille.getByRole("button", { name: gestion.t("Voir Mes retours"), exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("gestion-retours-file:") && localStorage.getItem(k) !== "[]").length)).toBe(1);
      await feuille.getByRole("button", { name: gestion.t("Reprendre"), exact: true }).click();
      await context.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(page.locator("#toasts")).toContainText(gestion.t("Réseau revenu : votre retour est parti."));
      await gestion.aller("#/retours");
      await expect(page.locator(".rt-carte").filter({ hasText: "bouton est coupé" })).toHaveCount(1);
      await expect(page.locator(".rt-carte").filter({ hasText: gestion.t("En attente de réseau") })).toHaveCount(0);
      // la file de l'appareil est vide, l'écran n'a pas doublé le retour
      expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("gestion-retours-file:") && localStorage.getItem(k) !== "[]"))).toEqual([]);
    });
  });
}
