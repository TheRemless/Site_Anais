// Messages aux clients depuis un dossier (refonte, D21, D22, D6), dans un vrai navigateur, sur la démo : la relance du solde de l'Agence (français),
// le choix des modèles du bouton WhatsApp d'une entreprise d'excursions (anglais, report et annulation sans signature), au bureau et au téléphone.
import { test, expect } from "./aides.mjs";

const FORMATS = [[{ width: 1440, height: 900 }, "1440"], [{ width: 1280, height: 800 }, "1280"], [{ width: 402, height: 800 }, "402"], [{ width: 375, height: 700 }, "375"]];

// Les modules de l'application sont regroupés en ligne : une page d'essai charge les mêmes sources en une seule instance, avec les feuilles de style de
// l'outil, et ouvre les fenêtres comme le feront les boutons de la fiche et d'Aujourd'hui.
const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/gestion/css/app.css"></head><body><div id="app"></div>
<script type="module">
  const E = await import("/gestion/js/etat.mjs");
  await E.init();
  window.__E = E;
  window.__M = await import("/gestion/js/views/messages.mjs");
  window.__O = await import("/gestion/js/operations-calc.mjs");
  window.__pret = true;
</script></body></html>`;
async function ouvrirEssai(page, entite) {
  await page.route("**/gestion/essai-messages.html*", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
  await page.goto("/gestion/essai-messages.html?demo");
  await page.waitForFunction(() => window.__pret === true, null, { timeout: 30_000 });
  // La démo a trois entreprises : agence (sur mesure), excursions et taxi.
  await page.evaluate((slug) => window.__E.changerEntite(window.__E.etat.brut.entites.find((e) => e.slug === slug).id, { naviguer: false }), entite);
}

// Aucun élément ne dépasse de la fenêtre, aucune commande de la fenêtre sous 44 px de haut, aucun texte sous 12 px.
const controle = (page) => page.evaluate(() => {
  const fenetre = document.querySelector(".modal, [role=dialog]");
  const r = (n) => n.getBoundingClientRect();
  const hors = [...fenetre.querySelectorAll("*")].filter((n) => r(n).right > window.innerWidth + 1 && n.getClientRects().length).map((n) => `${n.tagName}.${n.className}`);
  const petits = [...fenetre.querySelectorAll("button, a.bouton, select, input, textarea")].filter((n) => n.getClientRects().length && r(n).height < 43.5 && !n.closest("[hidden]")).map((n) => `${n.tagName}#${n.id}.${n.className} ${Math.round(r(n).height)}px`);
  const texte = [...fenetre.querySelectorAll("*")].filter((n) => n.childNodes.length && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 12).map((n) => `${n.tagName}.${n.className}`);
  return { hors, petits, texte };
});

for (const [viewport, nom] of FORMATS) {
  test.describe(`${nom} px`, () => {
    test.use({ viewport });

    test("D21 : relancer le solde, Agence : fenêtre lisible, texte en français, interface en anglais ou en français", async ({ page }, info) => {
      await ouvrirEssai(page, "agence");
      const id = await page.evaluate(async () => {
        const E = window.__E;
        const r = E.resumes().find((x) => x.statut === "acompte" && x.reste > 0 && x.client);
        await E.modifier("dossiers", r.dossier.id, { date_depart: "2020-06-01", carnet_envoye_le: null });
        await E.modifier("clients", r.client.id, { telephone: "+41 79 000 00 00" });
        return r.dossier.id;
      });
      await page.evaluate((dossierId) => window.__M.ouvrirRelanceSolde({ dossierId }), id);
      const texte = page.locator("#msg-texte");
      await expect(texte).toBeVisible();
      await expect(texte).toHaveValue(/Sauf erreur de notre part, il reste .+ à régler pour votre voyage .+\. Le solde était attendu le 2 mai 2020\./);
      expect(await page.locator("#msg-langue").inputValue()).toBe("fr");
      await expect(page.getByRole("link", { name: /WhatsApp/ })).toBeVisible();
      const c = await controle(page);
      expect(c.hors, "dépasse de la fenêtre").toEqual([]);
      expect(c.petits, "commandes sous 44 px").toEqual([]);
      expect(c.texte, "texte sous 12 px").toEqual([]);
      await page.screenshot({ path: info.outputPath(`relance-${nom}.png`) });
    });

    test("D6 : excursions, choix des modèles : report puis annulation, sans signature, un service à choisir", async ({ page }, info) => {
      await ouvrirEssai(page, "excursions");
      const id = await page.evaluate(async () => {
        const E = window.__E;
        const O = window.__O;
        const par = new Map();
        for (const r of E.etat.db.reservations) if (r.statut !== "annule" && r.libelle && !O.estFraisDeParc(r)) par.set(r.dossier_id, [...(par.get(r.dossier_id) || []), r]);
        const [dossierId, rs] = [...par].find(([, l]) => l.length >= 2);
        await E.modifier("reservations", rs[0].id, { date_service: "2099-04-01" });
        await E.modifier("reservations", rs[1].id, { date_service: "2099-04-02" });
        const d = E.etat.db.dossiers.find((x) => x.id === dossierId);
        await E.modifier("clients", d.client_id, { telephone: "+66 80 000 00 00" });
        return { dossierId, premier: rs[0].id, second: rs[1].id };
      });
      await page.evaluate(({ dossierId, premier }) => window.__M.ouvrirModelesWhatsApp({ dossierId, reservationId: premier, cle: "report_meteo" }), id);
      const texte = page.locator("#msg-texte");
      await expect(texte).toBeVisible();
      expect(await page.locator("#msg-langue").inputValue()).toBe("en");
      await expect(page.locator("#msg-champ-service")).toBeVisible();
      await expect(texte).toHaveValue(/ave to postpone your .+ on 1 April 2099 because of the weather\./);
      expect(await texte.inputValue()).not.toMatch(/refund/i);
      await page.locator("#msg-champ-service").selectOption(id.second);
      await expect(texte).toHaveValue(/on 2 April 2099 because of the weather\./);
      await page.locator("#msg-champ-remboursement").fill("We will refund the amount already paid.");
      await expect(texte).toHaveValue(/\n\nWe will refund the amount already paid\.\n\nSorry for the inconvenience\.$/);
      const c1 = await controle(page);
      expect(c1.hors, "dépasse de la fenêtre").toEqual([]);
      expect(c1.petits, "commandes sous 44 px").toEqual([]);
      expect(c1.texte, "texte sous 12 px").toEqual([]);
      await page.screenshot({ path: info.outputPath(`report-${nom}.png`) });
      // Annulation : la raison se choisit, la phrase de la météo disparaît avec « autre raison ».
      const gabarit = page.locator("#msg-gabarit");
      await gabarit.selectOption(await gabarit.locator("option", { hasText: "Cancellation (weather" }).getAttribute("value"));
      await expect(page.locator("#msg-champ-raison")).toBeVisible();
      await expect(texte).toHaveValue(/because of the weather\./);
      await page.locator("#msg-champ-raison").selectOption("autre");
      expect(await texte.inputValue()).not.toMatch(/weather/);
      const c2 = await controle(page);
      expect(c2.hors).toEqual([]);
      await page.screenshot({ path: info.outputPath(`annulation-${nom}.png`) });
    });
  });
}
