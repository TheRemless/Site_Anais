// Refonte de la coque (06.12.2026, maquette D validée) : la barre du bas (Aujourd'hui, Dossiers, Dire, Argent ou Clients, Plus), « Dire ou
// coller » en haut de la colonne et la feuille Dire. Téléphones droits et couché, ordinateur ; français et anglais ; trois entreprises ; avec
// et sans droit de voir l'argent ; clavier simulé ; collage refusé et permis ; hors connexion ; envoi réel à l'Assistant de la démo ; retour
// du navigateur ; aucun recouvrement entre la barre, la feuille et le contenu.
import { test, expect } from "./aides.mjs";
import { touches, LIBRE, pose } from "./barres.mjs";

const ECRANS = [
  { nom: "402 x 750", viewport: { width: 402, height: 750 }, telephone: true },
  { nom: "375 x 667", viewport: { width: 375, height: 667 }, telephone: true },
  { nom: "874 x 402 couché", viewport: { width: 874, height: 402 }, telephone: true, couche: true },
  { nom: "1440 x 900", viewport: { width: 1440, height: 900 } },
  { nom: "1280 x 800", viewport: { width: 1280, height: 800 } },
];
// La seconde démo (« ?demo=agence ») est une organisation anglaise sans Assistant : la feuille garde ses raccourcis, sans champ.
const ENTREPRISES = [
  { recherche: "?demo", nom: "Excursions démo" },
  { recherche: "?demo", nom: "Taxi démo" },
  { recherche: "?demo", nom: "Agence démo" },
  { recherche: "?demo=agence", nom: null, langues: ["en"] },
];
// Ce que la personne a dans son menu (présent dans la page au téléphone aussi) : le Point du soir, l'Assistant.
const aDansLeMenu = async (page, adresse) => (await page.locator(`.menu-ecrans a[href="${adresse}"]`).count()) > 0;

const rect = (loc) => loc.evaluate((n) => (n && n.getClientRects().length ? n.getBoundingClientRect().toJSON() : null));
const seTouchent = (a, b) => !!a && !!b && a.bottom > b.top + 0.5 && a.top < b.bottom - 0.5 && a.right > b.left + 0.5 && a.left < b.right - 0.5;
const sansDefilementDeCote = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function ouvrirDire(gestion, page, telephone) {
  await page.locator(telephone ? ".barre-onglets .bouton-dire" : ".bouton-dire-colonne").click();
  const feuille = page.locator(".modal-fond .modal.dire");
  await expect(feuille).toBeVisible();
  await expect(feuille.getByRole("heading", { name: gestion.t("Dire ou coller") })).toBeVisible();
  return feuille;
}

for (const { nom: ecran, viewport, telephone, couche } of ECRANS) {
  for (const langue of ["fr", "en"]) {
    for (const { recherche, nom: entreprise, langues = ["fr", "en"] } of ENTREPRISES) {
      if (!langues.includes(langue)) continue;
      test.describe(`${ecran}, ${langue}, ${entreprise || recherche}`, () => {
        test.use({ viewport, langue, hasTouch: !!telephone });
        test.beforeEach(async ({ gestion }) => {
          await gestion.demo(recherche);
          if (entreprise) await gestion.entreprise(entreprise);
        });
        test.afterEach(({ gestion }) => gestion.sain());

        test("barre, feuille, suggestions, retour du navigateur", async ({ gestion, page }) => {
          if (telephone) {
            // Cinq places, Dire au centre, Argent pour l'administratrice (elle voit l'argent).
            const places = await page.locator(".barre-onglets > ul > li").evaluateAll((l) => l.map((li) => (li.querySelector("[data-cle]") || {}).dataset?.cle || (li.querySelector("[data-dire]") ? "dire" : "?")));
            expect(places).toEqual(["tableau", "dossiers", "dire", "comptabilite", "plus"]);
            const dire = await rect(page.locator(".barre-onglets .bouton-dire"));
            expect(Math.abs((dire.left + dire.right) / 2 - viewport.width / 2), "Dire au centre").toBeLessThan(8);
            expect(dire.height, "cible de 44 px").toBeGreaterThanOrEqual(44);
            // Le bas du contenu passe au-dessus de la barre : rien n'est caché derrière elle en fin de page.
            // La colonne d'Aujourd'hui arrive après l'affichage (PR 484) : la page a fini de grandir avant la mesure.
            await page.waitForFunction(() => new Promise((ok) => { const h = document.documentElement.scrollHeight; setTimeout(() => ok(document.documentElement.scrollHeight === h), 300); }));
            await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            const barre = await rect(page.locator(".barre-onglets"));
            const dernier = await page.locator("#principal a:visible, #principal button:visible").last().evaluate((n) => n.getBoundingClientRect().toJSON());
            expect(dernier.bottom, "dernier lien ou bouton de l'accueil au-dessus de la barre").toBeLessThanOrEqual(barre.top + 1);
          } else {
            await expect(page.locator(".barre-onglets")).toBeHidden();
            await expect(page.locator(".bouton-dire-colonne")).toBeVisible();
          }
          expect(await sansDefilementDeCote(page)).toBe(true);
          await page.evaluate(() => window.scrollTo(0, 0));

          const soir = await aDansLeMenu(page, "#/soir");
          const assistant = await aDansLeMenu(page, "#/agent");
          const feuille = await ouvrirDire(gestion, page, telephone);
          const sugg = await feuille.locator(".dire-sugg button").allTextContents();
          expect(sugg).toEqual([...(soir ? [gestion.t("Qui part demain ?")] : []), gestion.t("Qui doit encore payer ?"), gestion.t("Les départs d'aujourd'hui")]);
          await expect(feuille.getByRole("button", { name: gestion.t(entreprise === "Taxi démo" ? "Nouvelle course" : "Nouveau dossier") })).toBeVisible();
          // Le lot Signaler pose window.G_SIGNALER (retours-porte.mjs) : « Ce truc ne va pas » est là, et ouvre sa feuille (tests/navigateur/signaler.spec.mjs).
          await expect(feuille.getByRole("button", { name: gestion.t("Ce truc ne va pas") })).toHaveCount(1);
          if (assistant) {
            // Champ ouvert, « Coller » et « Envoyer » touchables entiers.
            await expect(page.locator("#dire-champ")).toBeFocused();
            for (const b of [".dire-coller", ".dire-envoyer"]) expect(await touches(page.locator(b)), b).toEqual(LIBRE);
          } else {
            // Sans Assistant : pas de champ qui n'enverrait nulle part, la feuille le dit.
            await expect(page.locator("#dire-champ")).toHaveCount(0);
            await expect(feuille.locator(".dire-note")).toHaveText(gestion.t("L'Assistant n'est pas allumé ici : les raccourcis ci-dessus marchent sans lui."));
          }
          const boite = await rect(feuille);
          expect(boite.bottom).toBeLessThanOrEqual(viewport.height + 1);
          expect(boite.top).toBeGreaterThanOrEqual(-1);
          if (!telephone) {
            // Ordinateur : un panneau à droite, la page se resserre, rien de l'écran n'est sous lui.
            expect(boite.right).toBeGreaterThanOrEqual(viewport.width - 1);
            expect(seTouchent(boite, await rect(page.locator("#principal")))).toBe(false);
          } else expect(boite.bottom, "feuille basse").toBeGreaterThanOrEqual(viewport.height - 1);
          expect(await sansDefilementDeCote(page)).toBe(true);

          // Le retour du navigateur ferme d'abord la feuille, sans quitter Aujourd'hui.
          await page.goBack();
          await expect(feuille).toBeHidden();
          expect(await gestion.hash()).toBe("#/");

          // Une suggestion ouvre son écran, sans modèle.
          await ouvrirDire(gestion, page, telephone);
          if (soir) {
            await gestion.neuf(() => page.locator(".dire-sugg button").first().click());
            expect(await gestion.hash()).toBe("#/soir");
          } else {
            await gestion.neuf(() => page.locator(".dire-sugg button").first().click());
            expect(await gestion.hash()).toMatch(/^#\/(encaisser|comptabilite)/);
          }
          await expect(page.locator(".modal-fond .modal.dire")).toHaveCount(0);
        });

        if (telephone)
          test("clavier simulé : la feuille reste au-dessus, le champ et ses boutons visibles (sans Assistant : aucun clavier)", async ({ gestion, page }) => {
            const assistant = await aDansLeMenu(page, "#/agent");
            const feuille = await ouvrirDire(gestion, page, telephone);
            const clavier = couche ? 190 : 300;
            // iOS : le clavier réduit la partie visible (visualViewport) sans changer la page.
            const simulerClavier = () =>
              page.evaluate((k) => {
                const vv = window.visualViewport;
                const h = innerHeight - k;
                Object.defineProperty(vv, "height", { configurable: true, get: () => h });
                vv.dispatchEvent(new Event("resize"));
              }, clavier);
            if (!assistant) {
              // Sans Assistant (la démo agence) : pas de champ, donc rien ne doit ouvrir le clavier, ni l'amorce du geste ni la feuille.
              await expect(feuille.locator("#dire-champ")).toHaveCount(0);
              await expect(page.locator(".dire-amorce")).toHaveCount(0);
              expect(await page.evaluate(() => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || "") || !!document.activeElement?.isContentEditable), "aucun champ actif").toBe(false);
              await expect(feuille.locator(".dire-note")).toHaveText(gestion.t("L'Assistant n'est pas allumé ici : les raccourcis ci-dessus marchent sans lui."));
              // Une baisse de la partie visible sans champ actif n'est pas un clavier : la feuille garde ses raccourcis, entiers et touchables.
              await simulerClavier();
              await pose(page);
              await expect(page.locator("html")).not.toHaveClass(/(^|\s)clavier(\s|$)/);
              const boite = await rect(feuille);
              const raccourcis = feuille.locator(".dire-sugg button, .dire-nouveau, .dire-signaler");
              expect(await raccourcis.count(), "des raccourcis").toBeGreaterThan(0);
              for (const r of await raccourcis.evaluateAll((l) => l.map((n) => n.getBoundingClientRect().toJSON()))) {
                expect(r.height, "cible de 44 px").toBeGreaterThanOrEqual(44);
                expect(r.top, "dans la feuille").toBeGreaterThanOrEqual(boite.top - 0.5);
              }
              expect(await touches(raccourcis.first())).toEqual(LIBRE);
              return;
            }
            await simulerClavier();
            await expect(page.locator("html")).toHaveClass(/clavier/);
            await expect.poll(async () => (await rect(page.locator(".modal-fond .modal.dire"))).bottom).toBeLessThanOrEqual(viewport.height - clavier + 1);
            for (const b of ["#dire-champ", ".dire-coller", ".dire-envoyer"]) {
              const r = await rect(page.locator(b));
              expect(r.top, `${b} sous le haut de l'écran`).toBeGreaterThanOrEqual(0);
              expect(r.bottom, `${b} au-dessus du clavier`).toBeLessThanOrEqual(viewport.height - clavier + 1);
            }
            expect(await touches(page.locator(".dire-envoyer"))).toEqual(LIBRE);
            // Le fond assombrit tout l'écran, clavier compris : aucune bande de page claire sous la feuille (essai au simulateur, 07.12.2026).
            expect((await rect(page.locator(".modal-fond.dire-fond"))).bottom, "fond jusqu'en bas").toBeGreaterThanOrEqual(viewport.height - 1);
            // Les raccourcis sont entiers au-dessus du champ, ou effacés le temps du clavier : jamais coupés en deux par lui (maquette D).
            const zone = await rect(feuille.locator(".modal-defile"));
            const compo = await rect(feuille.locator(".dire-compo"));
            const raccourcis = await feuille.locator(".dire-sugg button, .dire-nouveau, .dire-signaler").evaluateAll((l) => l.filter((n) => n.getClientRects().length).map((n) => n.getBoundingClientRect().toJSON()));
            for (const r of raccourcis) {
              expect(r.top, "raccourci sous le haut de la feuille").toBeGreaterThanOrEqual(zone.top - 0.5);
              expect(r.bottom, "raccourci au-dessus du champ").toBeLessThanOrEqual(compo.top + 0.5);
              expect(r.height, "cible de 44 px").toBeGreaterThanOrEqual(44);
            }
            // Le téléphone de référence (402 px de large, clavier de 300 px) garde tout : deux propositions et la paire du bas.
            if (viewport.width === 402 && !couche) {
              await expect(feuille.locator(".dire-sugg button:visible")).toHaveCount(2);
              await expect(feuille.locator(".dire-paire")).toBeVisible();
            }
            // Clavier fermé : tout revient.
            await page.evaluate(() => {
              const vv = window.visualViewport;
              Object.defineProperty(vv, "height", { configurable: true, get: () => innerHeight });
              vv.dispatchEvent(new Event("resize"));
            });
            await expect(page.locator("html")).not.toHaveClass(/(^|\s)clavier(\s|$)/);
            await expect(feuille).not.toHaveClass(/(^|\s)serre(\s|$)/);
            if (!couche) await expect(feuille.locator(".dire-paire")).toBeVisible();
          });
      });
    }
  }
}

// Les gestes de la feuille, une fois par langue, au téléphone et à l'ordinateur.
for (const langue of ["fr", "en"]) {
  for (const { nom: ecran, viewport, telephone } of [ECRANS[0], ECRANS[3]]) {
    test.describe(`gestes, ${ecran}, ${langue}`, () => {
      test.use({ viewport, langue, hasTouch: !!telephone });
      test.beforeEach(async ({ gestion }) => {
        await gestion.demo("?demo");
        await gestion.entreprise("Excursions démo");
      });
      test.afterEach(({ gestion }) => gestion.sain());

      test("Coller refusé puis permis, hors connexion, texte gardé à la fermeture", async ({ gestion, page, context }) => {
        const feuille = await ouvrirDire(gestion, page, telephone);
        // Sans permission, le navigateur refuse : la feuille dit de coller dans le champ.
        await feuille.locator(".dire-coller").click();
        await expect(feuille.locator(".dire-note")).toHaveText(gestion.t("Le navigateur ne donne pas le presse-papiers : touchez le champ longuement, puis « Coller »."));
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.evaluate(() => navigator.clipboard.writeText("Hi! 2 adults for Koh Rok on Friday, pickup Lanta Sand Resort."));
        await feuille.locator(".dire-coller").click();
        await expect(page.locator("#dire-champ")).toHaveValue("Hi! 2 adults for Koh Rok on Friday, pickup Lanta Sand Resort.");
        await expect(feuille.locator(".dire-note")).toBeHidden();
        // Hors connexion : la feuille le dit, rien ne part, le texte reste.
        await context.setOffline(true);
        await expect(feuille.locator(".dire-note")).toHaveText(gestion.t("Pas de connexion : rien ne part. Votre texte reste ici."));
        await feuille.locator(".dire-envoyer").click();
        await expect(feuille.locator(".dire-zone")).toBeHidden();
        await expect(page.locator("#dire-champ")).toHaveValue(/Koh Rok/);
        await context.setOffline(false);
        await expect(feuille.locator(".dire-note")).toBeHidden();
        // Les écrans téléchargés d'avance au repos (avancerEcransDesOnglets) échouent pendant la coupure : c'est voulu, pas un défaut.
        gestion.incidents = gestion.incidents.filter((x) => !/ERR_INTERNET_DISCONNECTED|requête en échec .*\/gestion\/b\//.test(x));
        // Fermée sans envoyer : le texte revient à l'ouverture suivante.
        await page.keyboard.press("Escape");
        await expect(feuille).toBeHidden();
        await ouvrirDire(gestion, page, telephone);
        await expect(page.locator("#dire-champ")).toHaveValue(/Koh Rok/);
      });

      test("hors ligne un instant à l'ouverture, sans « online » ensuite (app installée sur iPhone) : la note s'efface seule", async ({ gestion, page }) => {
        await page.evaluate(() => {
          window.__horsLigne = true;
          Object.defineProperty(navigator, "onLine", { configurable: true, get: () => !window.__horsLigne });
        });
        const feuille = await ouvrirDire(gestion, page, telephone);
        await expect(feuille.locator(".dire-note")).toHaveText(gestion.t("Pas de connexion : rien ne part. Votre texte reste ici."));
        await page.evaluate(() => (window.__horsLigne = false));
        await expect(feuille.locator(".dire-note")).toBeHidden({ timeout: 3000 });
        await page.keyboard.press("Escape");
        await expect(feuille).toBeHidden();
      });

      test("envoi à l'Assistant : attente, réponse lue dans la feuille, carte ouverte dans la conversation", async ({ gestion, page }) => {
        const feuille = await ouvrirDire(gestion, page, telephone);
        await page.locator("#dire-champ").fill("Bonjour");
        await feuille.locator(".dire-envoyer").click();
        await expect(feuille.locator(".dire-dit")).toContainText("Bonjour");
        await expect(feuille.locator(".dire-reponse")).not.toBeEmpty();
        await expect(feuille.getByRole("button", { name: gestion.t("Ouvrir la conversation") })).toBeVisible();
        await feuille.getByRole("button", { name: gestion.t("Dire autre chose") }).click();
        await expect(page.locator("#dire-champ")).toHaveValue("");
        // Un paiement d'un client connu : l'Assistant de la démo propose une carte, la conversation s'ouvre avec elle.
        const client = await page.evaluate(() => {
          const d = JSON.parse(localStorage.getItem("gestion-zwald-demo-v13"));
          const c = d.clients.find((x) => x.prenom && x.nom);
          return `${c.prenom} ${c.nom}`;
        });
        await page.locator("#dire-champ").fill(`Le client ${client} a payé 3000 en espèces`);
        await feuille.locator(".dire-envoyer").click();
        await expect(page).toHaveURL(/#\/agent\/[\w-]+$/);
        await expect(page.locator(".agent-carte").first()).toBeVisible();
        await expect(page.locator(".modal-fond .modal.dire")).toHaveCount(0);
      });

      test("Annuler puis renvoyer : une nouvelle réponse ; brouillons séparés par dossier", async ({ gestion, page }) => {
        // La démo ne sait pas arrêter une réponse (la base, si) : la feuille le dit honnêtement, la réponse reste à lire dans l'Assistant.
        gestion.admis.push(`${gestion.t("L'arrêt n'a pas pu être demandé : la réponse continue.")}${gestion.t("Ouvrir")}`);
        let feuille = await ouvrirDire(gestion, page, telephone);
        await page.locator("#dire-champ").fill("Bonjour");
        await feuille.locator(".dire-envoyer").click();
        await feuille.getByRole("button", { name: gestion.t("Annuler") }).click();
        await expect(feuille.locator(".dire-note")).toHaveText(gestion.t("Demande annulée. Votre texte est resté ici."));
        await expect(page.locator("#dire-champ")).toHaveValue("Bonjour");
        // Le même texte repart comme une nouvelle demande : une réponse arrive dans la feuille (pas « déjà reçu », pas « en cours »).
        await feuille.locator(".dire-envoyer").click();
        await expect(feuille.locator(".dire-reponse")).not.toBeEmpty();
        await expect(page.locator(".modal-fond .modal.dire")).toHaveCount(1);
        await page.keyboard.press("Escape");
        // Un brouillon hors dossier ne disparaît pas quand une feuille reliée à un dossier se ferme.
        feuille = await ouvrirDire(gestion, page, telephone);
        await page.locator("#dire-champ").fill("Texte sans dossier");
        await page.keyboard.press("Escape");
        await expect(feuille).toBeHidden();
        const id = await page.evaluate(() => {
          const d = JSON.parse(localStorage.getItem("gestion-zwald-demo-v13"));
          const ent = d.entites.find((e) => e.nom === "Excursions démo").id;
          return d.dossiers.find((x) => x.entite_id === ent && !x.supprime_le).id;
        });
        await page.evaluate((dossierId) => window.G_DIRE.ouvrir({ dossierId }), id);
        await expect(page.locator("#dire-champ")).toHaveValue("");
        await page.keyboard.press("Escape");
        await expect(page.locator(".modal-fond .modal.dire")).toHaveCount(0);
        await ouvrirDire(gestion, page, telephone);
        await expect(page.locator("#dire-champ")).toHaveValue("Texte sans dossier");
      });

      test("window.G_DIRE.ouvrir depuis une fiche : le dossier est relié, le texte prérempli", async ({ gestion, page }) => {
        const { id, nom } = await page.evaluate(() => {
          const d = JSON.parse(localStorage.getItem("gestion-zwald-demo-v13"));
          // Un dossier de l'entreprise ouverte (Excursions démo), avec un client nommé.
          const ent = d.entites.find((e) => e.nom === "Excursions démo").id;
          const dos = d.dossiers.find((x) => x.entite_id === ent && !x.supprime_le && d.clients.some((c) => c.id === x.client_id && c.nom));
          const c = d.clients.find((x) => x.id === dos.client_id);
          return { id: dos.id, nom: [c.prenom, c.nom].filter(Boolean).join(" ") };
        });
        await gestion.aller(`#/dossier/${id}`);
        await page.evaluate((dossierId) => window.G_DIRE.ouvrir({ dossierId, texte: "Elle annule" }), id);
        const feuille = page.locator(".modal-fond .modal.dire");
        await expect(feuille.locator(".dire-pour")).toContainText(nom);
        await expect(page.locator("#dire-champ")).toHaveValue("Elle annule");
        // Un second appel ne double pas la feuille.
        await page.evaluate((dossierId) => window.G_DIRE.ouvrir({ dossierId }), id);
        await expect(page.locator(".modal-fond .modal.dire")).toHaveCount(1);
      });
    });
  }
}

// Sans droit de voir l'argent : Clients prend la place d'Argent, et « Plus » ne propose pas la Comptabilité.
test.describe("sans droit de voir l'argent", () => {
  test.use({ viewport: { width: 402, height: 750 }, hasTouch: true });
  test("chaque utilisateur de la démo, chaque entreprise : Argent seulement avec un accès comptable", async ({ gestion, page }) => {
    await gestion.demo("?demo");
    let sansArgent = 0;
    for (const u of await gestion.utilisateurs()) {
      gestion.ou = u.nom;
      await gestion.utilisateur(u.id);
      if (!(await page.locator(".barre-onglets").isVisible())) continue;
      for (const e of await page.locator("#entite-haut option").allTextContents()) {
        await gestion.entreprise(e);
        gestion.ou = `${u.nom}, ${e}`;
        const quatrieme = await page.locator(".barre-onglets > ul > li").nth(3).locator("[data-cle]").getAttribute("data-cle");
        await page.locator('.barre-onglets [data-cle="plus"]').click();
        // « Plus » arrive au toucher (coque-plus.mjs, refonte fidèle du 07.12.2026) : on attend la feuille avant de la lire.
        await expect(page.getByRole("dialog").last()).toBeVisible();
        const plus = await page.getByRole("dialog").last().locator("a[href]").evaluateAll((l) => l.map((a) => a.getAttribute("href")));
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        expect(["comptabilite", "clients"], gestion.ou).toContain(quatrieme);
        if (quatrieme === "clients") (sansArgent++, expect(plus, gestion.ou).not.toContain("#/comptabilite"));
        else expect(plus, gestion.ou).not.toContain("#/comptabilite");
      }
    }
    // Garde-fou : la démo a au moins une personne sans accès comptable.
    expect(sansArgent).toBeGreaterThan(0);
  });
});

// Une notification ouvre toujours Aujourd'hui (sw.js) ; l'entreprise visée est prise, puis l'adresse redevient « #/ ».
test.describe("notification", () => {
  test.use({ viewport: { width: 402, height: 750 }, hasTouch: true });
  test("#/?entite=… ouvre Aujourd'hui dans l'entreprise de la notification", async ({ gestion, page }) => {
    await gestion.demo("?demo");
    await gestion.entreprise("Excursions démo");
    const taxi = await page.evaluate(() => JSON.parse(localStorage.getItem("gestion-zwald-demo-v13")).entites.find((e) => e.nom === "Taxi démo").id);
    await page.goto(`/gestion/?demo#/?entite=${taxi}`);
    await expect(page).toHaveURL(/#\/$/);
    await expect(page).toHaveTitle(/Taxi démo/);
    await expect(page.locator(".barre-onglets [data-cle=tableau]")).toHaveAttribute("aria-current", "");
  });
});

// Contrat avec le lot Assistant : « Ce que l'Assistant a fait » dans « Plus » seulement si window.G_ASSISTANT_HISTORIQUE existe ;
// « Assistant » (#/agent) y reste toujours. Depuis l'assemblage (06.12.2026), la coque pose l'objet dès le premier dessin.
test.describe("Plus et l'historique de l'Assistant", () => {
  test.use({ viewport: { width: 402, height: 750 }, hasTouch: true });
  test("l'entrée paraît avec le contrat, dès le premier dessin ; l'Assistant reste", async ({ gestion, page }) => {
    await gestion.demo("?demo");
    await gestion.entreprise("Excursions démo");
    const plus = async () => {
      await page.locator('.barre-onglets [data-cle="plus"]').click();
      await expect(page.getByRole("dialog").last()).toBeVisible();
      const liens = await page.getByRole("dialog").last().locator("a[href]").evaluateAll((l) => l.map((a) => a.getAttribute("href")));
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      return liens;
    };
    const avec = await plus();
    expect(avec).toContain("#/agent");
    expect(avec.filter((x) => x === "#/agent/historique")).toHaveLength(1);
    await page.evaluate(() => delete window.G_ASSISTANT_HISTORIQUE);
    const sans = await plus();
    expect(sans).toContain("#/agent");
    expect(sans).not.toContain("#/agent/historique");
  });
});
