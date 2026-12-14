// « Prix du site » (migration 330) sur la démo : choisir, saisir une faute, revoir, réécrire, publier, suivre la construction, revenir ;
// état gardé au retour d'une fiche tarif ; droits ; hors connexion. Au bureau en français et au téléphone en anglais.
import { test, expect, MAINTENANT, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const ADULTE = "4-islands|Join-in longtail|Adult";
const ENFANT = "4-islands|Join-in longtail|Child, 3 to 9";
const SUNSET = "koh-phi-phi|Sunset speedboat|Adult";
const ARRETEE = "night-snorkel|Join-in|Adult";

const ligne = (page, cle) => page.locator(`.px-ligne[data-cle="${cle}"]`);
const f = (page, nom) => page.locator(`[data-f="${nom}"]`);
const ouvrirPage = async (page, id) => {
  const tete = f(page, `page:${id}`);
  if ((await tete.getAttribute("aria-expanded")) !== "true") await tete.click();
};
const brouillon = (gestion) => gestion.donnees().then((d) => Object.fromEntries(((d.prix_site || {}).choix || []).map((c) => [c.cle, [c.mode, c.montant]])));
// Rien ne dépasse en largeur, et chaque cible visible de l'écran (ou de la fenêtre) fait au moins 44 px de haut.
async function mesurer(page, zone = ".px") {
  const m = await page.evaluate((z) => {
    const petits = [...document.querySelectorAll(`${z} button, ${z} a, ${z} select, ${z} textarea, ${z} input:not([type=checkbox]), ${z} label.case`)]
      .filter((n) => n.getClientRects().length && getComputedStyle(n).visibility !== "hidden")
      .map((n) => [n.textContent.trim().slice(0, 40) || n.getAttribute("aria-label") || n.className, Math.round(n.getBoundingClientRect().height)])
      .filter(([, h]) => h < 44);
    return { debord: document.documentElement.scrollWidth - document.documentElement.clientWidth, petits };
  }, zone);
  // Négatif ou nul : rien à faire défiler (avec une barre de défilement classique, sous Linux, la différence vaut -15).
  expect(m.debord, "défilement horizontal").toBeLessThanOrEqual(0);
  expect(m.petits, "cibles de moins de 44 px").toEqual([]);
}

async function ouvrirEcran(gestion) {
  await gestion.demo("?demo");
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/prix-site");
  await expect(gestion.page.locator(".px-groupe").first()).toBeVisible();
}

for (const [ecran, viewport, langue] of [["ordinateur", ORDINATEUR, "fr"], ["téléphone", TELEPHONE, "en"]]) {
  test.describe(ecran, () => {
    test.use({ viewport, langue, hasTouch: ecran === "téléphone" });

    test("choisir, corriger une faute, revoir, publier, revenir", async ({ gestion, page }) => {
      await ouvrirEcran(gestion);
      // À la première visite : un écart, un tarif désactivé, rien à publier.
      await expect(f(page, "filtre-regarder")).toContainText("4");
      await expect(ligne(page, ARRETEE)).toContainText(gestion.t("Tarif désactivé"));
      await expect(page.locator(".px-barre")).toBeHidden();
      await mesurer(page);

      // « Prendre » le prix de Gestion : une ligne à publier, le site ne bouge pas.
      await f(page, `prendre:${ENFANT}`).click();
      await expect(page.locator(".px-barre")).toBeVisible();
      await expect(ligne(page, ENFANT).locator(".px-suite")).toContainText("900");
      expect(await brouillon(gestion)).toEqual({ [ENFANT]: ["gestion", 900] });

      // Une saisie fautive n'est pas enregistrée, la raison est dite ; puis « 1.300 » se lit 1300 (jamais 1,3).
      await f(page, "filtre-tout").click();
      await ouvrirPage(page, "4-islands");
      await f(page, `autre:${ADULTE}`).click();
      const champ = f(page, `montant:${ADULTE}`);
      await expect(champ).toHaveValue(/1.200/);
      await champ.fill("1300,5");
      await champ.press("Enter");
      await expect(ligne(page, ADULTE).getByRole("alert")).toContainText(gestion.t("Un nombre entier, sans centimes."));
      expect((await brouillon(gestion))[ADULTE]).toEqual(["autre", 1200]);
      await f(page, `montant:${ADULTE}`).fill("3500");
      await f(page, `montant:${ADULTE}`).press("Enter");
      await expect(ligne(page, ADULTE)).toContainText(gestion.t("Plus du double ou moins de la moitié du prix de Gestion. À vérifier."));
      await f(page, `montant:${ADULTE}`).fill("1.300");
      // Sans « Entrée » : le champ quitté en touchant un bouton enregistre, et le bouton reçoit bien son clic.
      await ouvrirPage(page, "koh-phi-phi");
      await f(page, `demande:${SUNSET}`).click();
      await expect(ligne(page, SUNSET).locator(".px-suite")).toContainText("On request");
      await expect.poll(() => brouillon(gestion)).toMatchObject({ [ADULTE]: ["autre", 1300], [SUNSET]: ["demande", null] });
      await mesurer(page);

      // Revoir : les changements, les avertissements, les phrases ; « Publier » attend la phrase sans le montant.
      await f(page, "revoir").click();
      const fenetre = gestion.dialogue();
      await expect(fenetre.locator(".px-chg")).toHaveCount(3);
      // Les changements sont rangés par page, avec son nouveau prix d'appel.
      await expect(fenetre.locator(".px-page-revue h4")).toHaveText(["4 Islands", "Koh Phi Phi"]);
      await expect(fenetre.locator(".px-appel").first()).toContainText(/1.200.*1.300/);
      const publier = f(page, "publier");
      await expect(publier).toBeDisabled();
      const textes = fenetre.locator("textarea");
      const n = await textes.count();
      expect(n).toBeGreaterThan(0);
      // Une phrase qui cite encore le montant retiré reste refusée.
      await textes.first().fill("Sunset trip from 2,900 THB, ask us.");
      await expect(publier).toBeDisabled();
      for (let i = 0; i < n; i++) await textes.nth(i).fill(i ? "The sunset trip price is on request." : "Phi Phi by speedboat from 2,000 THB, sunset price on request.");
      await expect(publier).toBeEnabled();
      await expect(fenetre.locator(".px-phrase ins").first()).toContainText("1,300");
      await mesurer(page, ".px-fenetre");
      await publier.dblclick();
      await expect(page.locator(".modal-fond")).toHaveCount(0);
      // Un double clic : une seule publication. Le site se reconstruit, puis il est en ligne.
      expect((await gestion.donnees()).prix_site.publications.length).toBe(1);
      await expect(page.locator(".px-pub")).toContainText(gestion.t("Le site se reconstruit, environ 2 minutes. Publié {quand} par {nom}.", { quand: "", nom: "" }).slice(0, 20));
      await page.clock.setFixedTime(new Date(MAINTENANT.getTime() + 60_000));
      await expect(page.locator(".px-pub")).toContainText(gestion.t("En ligne. Dernière publication {quand} par {nom}.", { quand: "", nom: "" }).slice(0, 10));
      await expect(page.locator(".px-barre")).toBeHidden();
      await expect(ligne(page, SUNSET).locator(".px-val").nth(1)).toContainText("On request");

      // Revenir aux prix des fichiers : cela redevient un brouillon, à publier.
      await f(page, "historique").click();
      await expect(gestion.dialogue()).toContainText("4 Islands");
      await mesurer(page, ".px-historique");
      await gestion.dialogue().getByRole("button", { name: gestion.t("Revenir à celle-ci"), exact: true }).last().click();
      await gestion.bouton("Préparer ce retour", gestion.dialogue()).click();
      await expect(page.locator(".px-barre")).toContainText("3");
      expect((await gestion.donnees()).prix_site.publications.length, "rien n'est publié par le retour").toBe(1);
      // « Annuler » remet le brouillon sur ce qui est publié.
      await f(page, "annuler-tout").click();
      await gestion.bouton("Annuler les changements", gestion.dialogue()).click();
      await expect(page.locator(".px-barre")).toBeHidden();
      await gestion.sain();
    });

    test("fiche tarif puis retour : filtre, recherche, pages ouvertes gardés", async ({ gestion, page }) => {
      await ouvrirEcran(gestion);
      await page.locator(".px-recherche").fill("phi");
      await expect(page.locator(".px-groupe")).toHaveCount(1);
      await expect(f(page, "filtre-tout")).toHaveAttribute("aria-pressed", "true");
      await f(page, `tarif:${SUNSET}`).click();
      await expect(page.locator("main h1")).toContainText("Speedboat tours");
      await gestion.neuf(() => page.goBack());
      await expect(page.locator(".px-recherche")).toHaveValue("phi");
      await expect(page.locator(".px-groupe")).toHaveCount(1);
      await expect(ligne(page, SUNSET)).toBeVisible();
      await page.locator(".px-recherche").fill("");
      await page.locator(".px-marque").selectOption("taxi");
      await expect(page.locator(".px-groupe")).toHaveCount(3);
      await mesurer(page);
      await gestion.sain();
    });
  });
}

test("hors connexion rien ne part ; les autres comptes n'ont pas l'écran", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await ouvrirEcran(gestion);
  await page.context().setOffline(true);
  await expect(page.locator(".px-pub")).toContainText(gestion.t("Hors connexion : rien ne peut être publié."));
  await f(page, `prendre:${ENFANT}`).click();
  await expect(page.locator("#toasts .toast.erreur")).toContainText(gestion.t("Hors connexion : rien ne s'enregistre pour l'instant."));
  expect(await brouillon(gestion)).toEqual({});
  gestion.admis.push(gestion.t("Hors connexion : rien ne s'enregistre pour l'instant."));
  await page.context().setOffline(false);
  await page.locator("#toasts .toast-fermer").click();

  const menu = () => gestion.menu().then((m) => m.map((x) => x.adresse));
  expect(await menu()).toContain("#/prix-site");
  // Une entreprise sur mesure ne l'a jamais.
  await gestion.entreprise("Agence démo");
  expect(await menu()).not.toContain("#/prix-site");
  const autres = (await gestion.utilisateurs()).filter((u) => /Saisie démo|Stagiaire|Comptable|vouchers et factures|WhatsApp/.test(u.nom));
  expect(autres.length).toBeGreaterThan(2);
  for (const u of autres) {
    await gestion.utilisateur(u.id);
    expect(await menu(), u.nom).not.toContain("#/prix-site");
  }
  await gestion.sain();
  // La coupure voulue interrompt les fichiers que l'outil téléchargeait d'avance pour d'autres écrans (app.mjs) : ces échecs-là sont attendus.
  gestion.incidents = gestion.incidents.filter((x) => !/ERR_INTERNET_DISCONNECTED|requête en échec \S+\/gestion\/b\//.test(x));
});

test("un collègue change un choix pendant « Revoir » : refus clair, la fenêtre montre son changement, rien n'est parti", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await ouvrirEcran(gestion);
  await f(page, `prendre:${ENFANT}`).click();
  await f(page, "revoir").click();
  await expect(gestion.dialogue().locator(".px-chg")).toHaveCount(1);
  // La démo écrite « dans un autre onglet » : une collègue masque une autre ligne.
  await page.evaluate((cle) => {
    const k = "gestion-zwald-demo-v13";
    const d = JSON.parse(localStorage.getItem(k));
    d.prix_site.rev += 1;
    d.prix_site.choix.push({ cle, mode: "masque", montant: null, about: false, prestation: null, vu_gestion: null, vu_actif: null, version: d.prix_site.rev, modifie_par: "collegue", le: new Date().toISOString() });
    localStorage.setItem(k, JSON.stringify(d));
    window.dispatchEvent(new StorageEvent("storage", { key: k }));
  }, ADULTE);
  gestion.admis.push(gestion.t("Un collègue a changé quelque chose entre-temps. La liste est relue : vérifiez, puis recommencez."), gestion.t("Un collègue a changé un choix : revoyez avant de publier."));
  await f(page, "publier").click();
  await expect(gestion.dialogue()).toContainText(gestion.t("Un collègue a changé un choix : revoyez avant de publier."));
  await expect(gestion.dialogue().locator(".px-chg")).toHaveCount(2);
  expect((await gestion.donnees()).prix_site.publications.length).toBe(0);
  // La ligne masquée par la collègue retire un montant : sa phrase se réécrit avant de publier.
  await expect(f(page, "publier")).toBeDisabled();
  await expect(gestion.dialogue().locator("textarea")).not.toHaveCount(0);
  await gestion.sain();
});

test("tarif à périodes et option réduite à son tarif enfant : l'écran le dit et propose le geste", async ({ gestion, page }) => {
  await page.setViewportSize(TELEPHONE);
  await ouvrirEcran(gestion);
  // Le tarif adulte de la ligne prend une haute saison qui couvre le jour de l'essai (démo écrite « dans un autre onglet »).
  await page.evaluate(() => {
    const k = "gestion-zwald-demo-v13";
    const d = JSON.parse(localStorage.getItem(k));
    const t = d.prestations.find((p) => p.libelle === "4 Islands by longtail, full day");
    t.details = { ...t.details, saisons: [{ id: "h", nom: "Haute saison", du: "01-01", au: "12-31", annuel: true, prix: 1500 }] };
    localStorage.setItem(k, JSON.stringify(d));
  });
  await page.reload();
  await expect(ligne(page, ADULTE)).toContainText("Haute saison");
  await expect(ligne(page, ADULTE)).toContainText(gestion.t("En ce moment {prix} ({periode})", { prix: "1'500 THB", periode: "Haute saison" }).slice(0, 12));
  await mesurer(page);
  // « Prendre » écrit le prix de la période, et la ligne ne se resignale pas.
  await f(page, `prendre:${ADULTE}`).click();
  await expect.poll(() => brouillon(gestion)).toEqual({ [ADULTE]: ["autre", 1500] });
  await expect(f(page, `prendre:${ADULTE}`)).toHaveCount(0);

  // Le tarif adulte retiré : la revue propose de retirer aussi l'option.
  await f(page, "filtre-tout").click();
  await expect(f(page, "filtre-tout")).toHaveAttribute("aria-pressed", "true");
  await ouvrirPage(page, "4-islands");
  await f(page, `masque:${ADULTE}`).click();
  await f(page, "revoir").click();
  const fenetre = gestion.dialogue();
  await expect(fenetre).toContainText(gestion.t("Retirer toute l'option"));
  await mesurer(page, ".px-fenetre");
  await f(page, "retirer-option:4-islands:Join-in longtail").click();
  await expect.poll(() => brouillon(gestion)).toMatchObject({ [ADULTE]: ["masque", null], [ENFANT]: ["masque", null] });
  await gestion.sain();
});

test("liste du site illisible : rien ne se choisit ni ne se publie, et c'est dit", async ({ gestion, page }) => {
  await page.setViewportSize(TELEPHONE);
  await ouvrirEcran(gestion);
  // Le site imaginaire cesse de publier ses lignes (démo écrite « dans un autre onglet »).
  await page.evaluate(() => {
    const k = "gestion-zwald-demo-v13";
    const d = JSON.parse(localStorage.getItem(k));
    d.prix_site.pages = [];
    localStorage.setItem(k, JSON.stringify(d));
  });
  await page.reload();
  await expect(page.locator("main")).toContainText(gestion.t("La liste des prix du site n'est pas lisible"));
  await expect(page.locator(".px-ligne")).toHaveCount(0);
  await expect(page.locator(".px-barre")).toBeHidden();
  await expect(gestion.bouton("Réessayer")).toBeVisible();
  await mesurer(page);
  await gestion.sain();
});
