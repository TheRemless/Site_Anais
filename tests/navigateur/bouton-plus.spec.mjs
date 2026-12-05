// Le bouton « + » flottant ne passe jamais par-dessus une barre d'action (05.12.2026 : à l'accueil, il couvrait la droite de « Relire et
// envoyer » du Point du soir, et un toucher à cet endroit ouvrait la création au lieu d'envoyer). Sur téléphone, en français et en anglais.
import { test, expect } from "./aides.mjs";

// Les deux démos : celle d'Anaïs (ses excursions, en français puis en anglais) et celle des agences, en anglais seulement. Le Point du soir
// n'est à l'accueil qu'à partir de 17 h à l'heure de l'organisation : Bangkok pour la première, UTC pour la seconde.
const DEMOS = [
  { recherche: "?demo", entreprise: "Excursions démo", langue: "fr", heure: "2026-12-02T18:00:00+07:00" },
  { recherche: "?demo", entreprise: "Excursions démo", langue: "en", heure: "2026-12-02T18:00:00+07:00" },
  { recherche: "?demo=agence", entreprise: null, langue: "en", heure: "2026-12-02T18:00:00Z" },
];

// Le « + » à l'écran contre tout ce qui est collé ou fixé : les barres du bas, quelles qu'elles soient, y compris une barre ajoutée demain.
const recouvrements = (page) =>
  page.evaluate(() => {
    const plus = document.querySelector(".bouton-plus");
    if (!plus || !plus.getClientRects().length || getComputedStyle(plus).visibility === "hidden") return [];
    const p = plus.getBoundingClientRect();
    return [...document.querySelectorAll("#app *")]
      .filter((n) => n !== plus && !n.closest(".barre-onglets") && /^(sticky|fixed)$/.test(getComputedStyle(n).position) && n.getClientRects().length)
      .filter((n) => {
        const r = n.getBoundingClientRect();
        return r.bottom > p.top && r.top < p.bottom && r.right > p.left && r.left < p.right;
      })
      .map((n) => `${n.className} (${Math.round(n.getBoundingClientRect().top)} à ${Math.round(n.getBoundingClientRect().bottom)}, « + » ${Math.round(p.top)} à ${Math.round(p.bottom)})`);
  });
// Deux images : la page a défilé et ce qui en dépend s'est replacé.
const pose = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// Défiler comme la page le vit : on attend l'événement de défilement (WebKit chargé le livre après plusieurs images), puis une image.
const defiler = (page, y) =>
  page.evaluate(
    (y) =>
      new Promise((fin) => {
        const avant = window.scrollY;
        const suite = () => requestAnimationFrame(() => fin());
        addEventListener("scroll", suite, { once: true });
        window.scrollTo(0, y);
        // Rien n'a bougé (déjà là, ou au bout de la page) : aucun événement ne viendra.
        if (window.scrollY === avant) (removeEventListener("scroll", suite), suite());
      }),
    y
  );
// La barre du Point du soir collée en bas : sa section commence en haut de l'écran.
const collerLaBarre = async (page) => defiler(page, await page.evaluate(() => document.getElementById("point-soir").getBoundingClientRect().top + window.scrollY - 60));
// Toute la hauteur de la page, par petits pas : la barre collée, puis la barre qui remonte avec la fin de sa section, puis plus de barre.
async function toutLeLong(page) {
  const vus = [];
  const fin = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  for (let y = 0; y < fin + 20; y += 20) {
    await defiler(page, y);
    vus.push(...(await recouvrements(page)).map((x) => `à ${y} px : ${x}`));
  }
  await defiler(page, 0);
  return vus;
}
// Le « + » est là, cliquable, et rien ne le couvre.
async function plusDisponible(page) {
  const plus = page.locator(".bouton-plus");
  await expect(plus).toBeVisible();
  await plus.click({ trial: true });
}

for (const [largeur, hauteur] of [[320, 568], [375, 812], [430, 932]]) {
  for (const { recherche, entreprise, langue, heure } of DEMOS) {
    test.describe(`${largeur} px, ${recherche}, ${langue}`, () => {
      test.use({ viewport: { width: largeur, height: hauteur }, langue, hasTouch: true });
      test.beforeEach(async ({ gestion, page }) => {
        await page.clock.setFixedTime(new Date(heure));
        await gestion.demo(recherche);
        await expect(page.locator("html")).toHaveAttribute("lang", langue);
        if (entreprise) await gestion.entreprise(entreprise);
      });
      test.afterEach(({ gestion }) => gestion.sain());

      test("accueil, Point du soir : le « + » ne couvre pas la barre d'envoi", async ({ gestion, page }) => {
        const envoyer = page.locator(".soir-relire");
        await expect(envoyer).toHaveText(gestion.t("Relire et envoyer"));
        await pose(page);
        // La barre collée en bas : chaque bord du bouton d'envoi répond bien au bouton d'envoi.
        await collerLaBarre(page);
        const touches = await envoyer.evaluate((b) => {
          const r = b.getBoundingClientRect();
          return [r.left + 4, r.left + r.width / 2, r.right - 4].map((x) => {
            const touche = document.elementFromPoint(x, r.top + r.height / 2);
            return b.contains(touche) ? "envoi" : `${touche && touche.getAttribute("class")} en ${Math.round(x)}, ${Math.round(r.top + r.height / 2)}`;
          });
        });
        expect(touches, "un toucher à gauche, au milieu et à droite de « Relire et envoyer »").toEqual(["envoi", "envoi", "envoi"]);
        expect(await recouvrements(page)).toEqual([]);
        // Le « + » reste offert : la création ne disparaît pas de l'accueil le soir.
        await plusDisponible(page);
        expect(await toutLeLong(page)).toEqual([]);
      });

      test("le « + » suit la barre quand l'écran change : case cochée, téléphone tourné, section repliée", async ({ page }) => {
        const envoyer = page.locator(".soir-relire");
        await expect(envoyer).toBeVisible();
        const degage = () => expect.poll(() => recouvrements(page)).toEqual([]);
        // Une case cochée redessine toute la section, barre comprise.
        await page.locator(".soir-puce:not(:disabled)").first().click();
        await degage();
        for (const taille of [{ width: hauteur, height: largeur }, { width: largeur, height: hauteur }]) {
          await page.setViewportSize(taille);
          await pose(page);
          await degage();
        }
        // « Après-demain » ouvert puis refermé : la page change de hauteur sans que rien ne soit ajouté.
        const plusTard = page.locator(".soir-plus-tard > summary");
        if (await plusTard.count()) {
          for (let i = 0; i < 2; i++) {
            await plusTard.click();
            await degage();
          }
        }
        await plusDisponible(page);
      });

      test("le « + » reprend sa place quand il n'y a plus de barre", async ({ gestion, page }) => {
        await expect(page.locator(".soir-relire")).toBeVisible();
        const bas = () => page.locator(".bouton-plus").evaluate((n) => Math.round(window.innerHeight - n.getBoundingClientRect().bottom));
        await gestion.aller("#/dossiers");
        await pose(page);
        const place = await bas();
        await plusDisponible(page);
        expect(await toutLeLong(page)).toEqual([]);
        await gestion.aller("#/");
        await expect(page.locator(".soir-relire")).toBeVisible();
        await gestion.aller("#/clients");
        await pose(page);
        expect(await bas()).toBe(place);
      });

      test("fiche dossier, éditeur et formulaire : pas de « + » à côté d'une barre d'action", async ({ gestion, page }) => {
        const d = await gestion.donnees(recherche);
        // Un dossier de l'entreprise affichée, avec une facture : la fiche et l'éditeur ont chacun leur barre.
        const entite = entreprise ? d.entites.find((e) => e.nom === entreprise).id : d.entites[0].id;
        const doc = d.documents.find((x) => d.dossiers.some((y) => y.id === x.dossier_id && y.entite_id === entite));
        for (const [adresse, barre] of [[`#/dossier/${doc.dossier_id}`, true], [`#/doc/${doc.id}`, true], ["#/dossiers/nouveau", false]]) {
          await gestion.aller(adresse);
          if (barre) await expect(page.locator(".barre-action")).toBeVisible();
          await expect(page.locator(".bouton-plus:visible")).toHaveCount(0);
        }
      });
    });
  }
}
