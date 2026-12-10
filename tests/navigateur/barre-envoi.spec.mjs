// La barre d'envoi du Point du soir (« Relire et envoyer ») reste entière sous le pouce (05.12.2026) : les onglets la couvraient en paysage et
// dès 720 px, le bandeau hors connexion se posait dessus, et la zone sûre de l'iPhone était comptée deux fois sous elle.
import { test, expect } from "./aides.mjs";
import { collerLaBarre, LIBRE, pose, touches } from "./barres.mjs";

const DEMOS = [
  { recherche: "?demo", entreprise: "Excursions démo", langue: "fr", heure: "2026-12-02T18:00:00+07:00" },
  { recherche: "?demo=agence", entreprise: null, langue: "en", heure: "2026-12-02T18:00:00Z" },
];
// Téléphones droits et couchés (dont un de plus de 900 px de large), tablettes en portrait, et l'ordinateur.
const ECRANS = [
  { nom: "320 x 568", viewport: { width: 320, height: 568 } },
  { nom: "375 x 812", viewport: { width: 375, height: 812 } },
  { nom: "430 x 932", viewport: { width: 430, height: 932 } },
  { nom: "568 x 320 couché", viewport: { width: 568, height: 320 } },
  { nom: "812 x 375 couché", viewport: { width: 812, height: 375 } },
  { nom: "932 x 430 couché", viewport: { width: 932, height: 430 } },
  { nom: "768 x 1024 tablette", viewport: { width: 768, height: 1024 } },
  { nom: "899 x 700", viewport: { width: 899, height: 700 } },
  { nom: "1440 x 900 ordinateur", viewport: { width: 1440, height: 900 }, ordinateur: true },
];

// Les rectangles de la barre, des onglets (« Dire » compris), du bandeau et de l'en-tête (null quand l'élément ne se voit pas).
const places = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      Object.entries({ barre: ".soir-barre", onglets: ".barre-onglets", bandeau: ".etat-synchro", entete: ".barre-haut" }).map(([nom, s]) => {
        const n = document.querySelector(s);
        const r = n && n.getClientRects().length && getComputedStyle(n).visibility !== "hidden" ? n.getBoundingClientRect() : null;
        return [nom, r && { haut: Math.round(r.top), bas: Math.round(r.bottom), gauche: Math.round(r.left), droite: Math.round(r.right) }];
      })
    )
  );
const seTouchent = (a, b) => !!a && !!b && a.bas > b.haut && a.haut < b.bas && a.droite > b.gauche && a.gauche < b.droite;

// La démo ne perd jamais le réseau : on pose le bandeau comme majPastille (app.mjs) le fait quand la connexion tombe.
const couperLeReseau = (page) =>
  page.evaluate(() => {
    let bandeau = document.querySelector(".etat-synchro");
    if (!bandeau) document.body.append((bandeau = Object.assign(document.createElement("div"), { className: "etat-synchro" })));
    bandeau.textContent = "Connexion perdue : les données affichées datent de 3 minutes. Elles se mettent à jour dès que le réseau revient.";
    bandeau.hidden = false;
    const racine = document.documentElement;
    racine.style.setProperty("--haut-synchro", `${bandeau.offsetHeight}px`);
    racine.classList.add("synchro-visible");
  });

// Rien sur la barre d'envoi : ni les onglets, ni le bandeau hors connexion (la refonte de la coque a retiré le « + » flottant).
async function barreEntiere(page, ou) {
  await expect.poll(async () => {
    const p = await places(page);
    return { onglets: seTouchent(p.barre, p.onglets), bandeau: seTouchent(p.barre, p.bandeau), entete: seTouchent(p.barre, p.entete) };
  }, `${ou} : rien ne se pose sur la barre d'envoi`).toEqual({ onglets: false, bandeau: false, entete: false });
  expect(await touches(page.locator(".soir-relire")), `${ou} : un toucher sur « Relire et envoyer »`).toEqual(LIBRE);
}

for (const { recherche, entreprise, langue, heure } of DEMOS) {
  for (const { nom, viewport, ordinateur } of ECRANS) {
    test.describe(`${nom}, ${recherche}, ${langue}`, () => {
      test.use({ viewport, langue, hasTouch: !ordinateur });
      test.beforeEach(async ({ gestion, page }) => {
        await page.clock.setFixedTime(new Date(heure));
        await gestion.demo(recherche);
        if (entreprise) await gestion.entreprise(entreprise);
      });
      test.afterEach(({ gestion }) => gestion.sain());

      // Depuis le 07.12.2026 le Point du soir n'est plus un onglet d'Aujourd'hui : la barre vit sur #/soir seulement.
      test("#/soir : la barre d'envoi reste entière, avec et sans le bandeau hors connexion", async ({ gestion, page }) => {
        await gestion.aller("#/soir");
        await expect(page.locator(".soir-relire")).toBeVisible();
        await collerLaBarre(page);
        await barreEntiere(page, "en ligne");
        await couperLeReseau(page);
        await pose(page);
        await barreEntiere(page, "hors connexion");
      });
    });
  }

  // La zone sûre du bas (barre d'accueil de l'iPhone, 34 px) : la barre se pose juste au-dessus des onglets, pas 34 px plus haut.
  test.describe(`iPhone avec zone sûre, ${recherche}, ${langue}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, langue, hasTouch: true });
    test("la zone sûre ne compte qu'une fois sous la barre d'envoi", async ({ gestion, page }) => {
      // Protocole de Chromium, le navigateur de la suite : lui seul sait simuler la zone sûre.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 34, bottomMax: 34 } });
      await page.clock.setFixedTime(new Date(heure));
      await gestion.demo(recherche);
      if (entreprise) await gestion.entreprise(entreprise);
      await gestion.aller("#/soir");
      await expect(page.locator(".soir-relire")).toBeVisible();
      await collerLaBarre(page);
      const p = await places(page);
      // Barre du bas de la maquette D (07.12.2026) : 57 px, plus les 34 px de la zone sûre.
      expect(844 - p.onglets.haut, "la zone sûre est bien simulée sous les onglets").toBeGreaterThanOrEqual(91);
      expect(p.onglets.haut - p.barre.bas, "vide entre la barre d'envoi et les onglets").toBeGreaterThanOrEqual(0);
      expect(p.onglets.haut - p.barre.bas, "vide entre la barre d'envoi et les onglets").toBeLessThanOrEqual(8);
      await barreEntiere(page, "avec zone sûre");
      await gestion.sain();
    });
  });
}
