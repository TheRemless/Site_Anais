// Les cartes d'argent de l'Assistant (04.12.2026), sur la démo : chaque geste dit, montré, validé, retrouvé dans la fiche, annulé. Ordinateur et
// téléphone, et l'anglais au téléphone. CAPTURES=<dossier> garde une image de chaque carte.
import path from "node:path";
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const PETIT = { width: 375, height: 812 };
for (const [nom, langue, viewport] of [["ordinateur, français", "fr", ORDINATEUR], ["téléphone, français", "fr", PETIT], ["téléphone, anglais", "en", TELEPHONE]]) {
  test.describe(nom, () => {
    test.use({ langue, viewport, hasTouch: viewport !== ORDINATEUR });
    const L = (fr, en) => (langue === "en" ? en : fr);

    const ouvrir = async (gestion, page, entreprise = "Excursions démo") => {
      await gestion.demo();
      await gestion.entreprise(entreprise);
      await gestion.aller("#/agent");
      if (viewport !== ORDINATEUR) await gestion.bouton("Nouvelle").click();
    };
    const dire = async (gestion, page, texte, attendre = "carte") => {
      const cartes = page.locator(".agent-carte");
      const avant = await cartes.count();
      const messages = page.locator(".agent-fil [data-message]");
      const deja = await messages.count();
      await page.getByRole("textbox", { name: gestion.t("Message à l'assistant"), exact: true }).fill(texte);
      await gestion.bouton("Envoyer").click();
      if (attendre === "carte") await expect(cartes).toHaveCount(avant + 1);
      else await expect.poll(() => messages.count()).toBeGreaterThanOrEqual(deja + 2);
      await expect(gestion.bouton("Envoyer")).toBeVisible();
    };
    const derniere = (page) => page.locator(".agent-carte").last();
    const capture = async (page, quoi) => {
      const c = derniere(page);
      // La carte se refait quand la réponse se termine : on la mesure une fois posée.
      await expect(async () => c.evaluate((n) => n.scrollIntoView({ block: "center" }), null, { timeout: 2000 })).toPass();
      // Rien ne déborde, et chaque cible visible de la carte fait au moins 44 px.
      const mesures = await c.evaluate((n) => ({ large: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), dedans: Math.max(0, n.scrollWidth - n.clientWidth), cibles: [...n.querySelectorAll("button, input:not([type=checkbox]), select, label.case, a.bouton")].filter((x) => x.getClientRects().length).map((x) => [x.textContent.trim().slice(0, 30), Math.round(x.getBoundingClientRect().height)]).filter(([, t]) => t < 44) }));
      expect(mesures, quoi).toEqual({ large: 0, dedans: 0, cibles: [] });
      if (process.env.CAPTURES) await page.screenshot({ path: path.join(process.env.CAPTURES, `${nom.replace(/\W+/g, "-")}-${quoi}.png`) });
    };
    // Un service de la démo, avec sa ligne de nets, son dossier et son client.
    const service = async (gestion, garde) => {
      const d = await gestion.donnees();
      for (const r of d.reservations) {
        const n = d.reservations_nets.find((x) => x.reservation_id === r.id);
        const dossier = d.dossiers.find((x) => x.id === r.dossier_id);
        const partenaire = d.partenaires.find((x) => x.id === r.partenaire_id);
        if (n && partenaire && dossier && !dossier.annule && r.statut !== "annule" && garde({ r, n, partenaire, d })) return { r, n, dossier, partenaire };
      }
      throw new Error("aucun service de la démo ne convient");
    };
    const net = async (gestion, r) => (await gestion.donnees()).reservations_nets.find((x) => x.reservation_id === r.id);
    const passe = (r) => r.date_service && r.date_service < "2026-12-02";
    const annuler = async (gestion, page) => {
      const bouton = derniere(page).getByRole("button", { name: gestion.t("Annuler l'écriture"), exact: true });
      const oui = gestion.dialogue().getByRole("button", { name: gestion.t("Annuler l'écriture"), exact: true });
      await expect(async () => {
        if (!(await oui.isVisible())) await bouton.click({ timeout: 1000 });
        await expect(oui).toBeVisible({ timeout: 500 });
      }).toPass();
      await oui.click();
    };
    const noter = (page) => derniere(page).locator("button.principal");

    test("une commission reçue en partie : notée, corrigée, annulée", async ({ gestion, page }) => {
      await ouvrir(gestion, page);
      const s = await service(gestion, ({ r, n, partenaire }) => partenaire.nom.startsWith("Kayak") && r.paye_sur_place && passe(r) && n.commission_prevue >= 400 && !n.commission_recue && !n.commission_recue_le);
      await dire(gestion, page, L(`Kayak m'a viré 200 de commission, dossier ${s.dossier.ref}`, `Kayak paid me 200 of commission, booking ${s.dossier.ref}`));
      await expect(derniere(page)).toContainText("200");
      expect((await net(gestion, s.r)).commission_recue ?? null).toBe(null);
      await capture(page, "commission-partielle");
      // Solder demande pourquoi : le bouton attend.
      await derniere(page).locator("select").nth(1).selectOption("solder");
      await expect(noter(page)).toBeDisabled();
      await derniere(page).locator("select").nth(2).selectOption("rabais");
      await expect(noter(page)).toBeEnabled();
      await capture(page, "commission-soldee");
      await derniere(page).locator("select").nth(1).selectOption("plus_tard");
      await noter(page).dblclick();
      await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
      // Le second appui tombe sur « Annuler l'écriture », qui vient d'apparaître : rien ne s'ouvre.
      await expect(page.getByRole("dialog")).toHaveCount(0);
      let n = await net(gestion, s.r);
      expect([n.commission_recue, n.commission_recue_le ?? null, n.commission_partielle_le]).toEqual([200, null, "2026-12-02"]);
      await capture(page, "commission-notee");
      await dire(gestion, page, L("Non, c'était 250", "No, it was 250"));
      await capture(page, "commission-corriger");
      await noter(page).click();
      await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
      expect((await net(gestion, s.r)).commission_recue).toBe(250);
      await annuler(gestion, page);
      await expect(derniere(page)).toContainText(gestion.t("Annulée"));
      n = await net(gestion, s.r);
      expect(n.commission_recue).toBe(200);
      await gestion.sain();
    });

    test("un partenaire payé : une question, puis la carte ; annulé ensuite ; jamais avec « Tout valider »", async ({ gestion, page }) => {
      await ouvrir(gestion, page);
      const s = await service(gestion, ({ r, n, partenaire }) => partenaire.nom.startsWith("Longtail") && !r.paye_sur_place && passe(r) && n.net_prevu >= 1000 && !n.net_paye);
      await dire(gestion, page, L("J'ai payé Longtail démo 700 hier en liquide", "I paid Longtail démo 700 yesterday in cash"), "texte");
      await expect(page.locator(".agent-carte")).toHaveCount(0);
      await dire(gestion, page, s.dossier.ref, "carte").catch(() => {});
      if (!(await page.locator(".agent-carte").count())) await dire(gestion, page, L(`J'ai payé Longtail 700 hier en liquide, dossier ${s.dossier.ref}`, `I paid Longtail 700 yesterday in cash, booking ${s.dossier.ref}`));
      await expect(derniere(page).locator("input[type=date]")).toHaveValue("2026-12-01");
      await capture(page, "net-partiel");
      await expect(page.locator(".agent-tout-valider")).toBeHidden();
      await noter(page).click();
      await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
      let n = await net(gestion, s.r);
      expect([n.net_paye, n.paye_le, n.paye_moyen, n.paye_versements.length]).toEqual([700, "2026-12-01", "especes", 1]);
      // Rechargée, la carte garde son « Annuler », et l'annulation ne retire que ce versement.
      await page.reload();
      await annuler(gestion, page);
      await expect(derniere(page)).toContainText(gestion.t("Annulée"));
      n = await net(gestion, s.r);
      expect(n.net_paye ?? null).toBe(null);
      await capture(page, "net-annule");
      await gestion.sain();
    });

    test("l'acompte d'un client : noté dans son dossier, puis « il n'a pas payé »", async ({ gestion, page }) => {
      await ouvrir(gestion, page, "Agence démo");
      const d = await gestion.donnees();
      const e = d.entites.find((x) => x.nom === "Agence démo").id;
      const dossier = d.dossiers.find((x) => x.entite_id === e && !x.annule && d.documents.some((y) => y.dossier_id === x.id) && !d.paiements.some((y) => y.dossier_id === x.id) && d.clients.some((c) => c.id === x.client_id));
      const client = d.clients.find((c) => c.id === dossier.client_id);
      await dire(gestion, page, L(`Le client ${client.nom} a payé 258 CHF d'acompte par virement, dossier ${dossier.ref}`, `Client ${client.nom} paid a 258 CHF deposit by transfer, booking ${dossier.ref}`), "texte");
      if (!(await page.locator(".agent-carte").count())) { await dire(gestion, page, L("le premier", "the first one")); }
      await capture(page, "client-acompte");
      const vise = JSON.parse(JSON.stringify((await gestion.donnees()).agent_cartes.at(-1))).donnees.choix.dossier_id;
      const avant = (await gestion.donnees()).paiements.filter((x) => x.dossier_id === vise).length;
      await noter(page).click();
      await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
      const siens = (await gestion.donnees()).paiements.filter((x) => x.dossier_id === vise);
      expect(siens.length).toBe(avant + 1);
      expect([siens.at(-1).montant, siens.at(-1).date, siens.at(-1).moyen]).toEqual([258, "2026-12-02", "virement"]);
      await dire(gestion, page, L("Je me suis trompée, il n'a pas payé", "My mistake, he did not pay"));
      await capture(page, "client-annuler");
      await noter(page).click();
      await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
      expect((await gestion.donnees()).paiements.filter((x) => x.dossier_id === vise).length).toBe(avant);
      await gestion.sain();
    });

    test("une question de la comptabilité : répondue par une carte, puis redemandée", async ({ gestion, page }) => {
      await ouvrir(gestion, page);
      await dire(gestion, page, L("Que manque-t-il pour boucler novembre ?", "What is missing to close November?"), "texte");
      const avant = (await gestion.donnees()).comptabilite_reponses.length;
      await dire(gestion, page, L("C'est normal, compensé avec un autre service", "It's fine, offset with another service"));
      await capture(page, "question-normal");
      await noter(page).click();
      await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
      const gardees = (await gestion.donnees()).comptabilite_reponses;
      expect(gardees.length).toBeGreaterThan(avant);
      await annuler(gestion, page);
      await expect(derniere(page)).toContainText(gestion.t("Annulée"));
      expect((await gestion.donnees()).comptabilite_reponses.length).toBe(avant);
      await gestion.sain();
    });

    test("deux corrections de suite, puis « il n'a pas payé » : le dernier montant remplace, le versement d'avant reste", async ({ gestion, page }) => {
      await ouvrir(gestion, page);
      const s = await service(gestion, ({ r, n, partenaire }) => partenaire.nom.startsWith("Kayak") && r.paye_sur_place && passe(r) && n.commission_prevue >= 400 && !n.commission_recue && !n.commission_recue_le);
      const valide = async (attendu) => {
        await noter(page).click();
        await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
        expect((await net(gestion, s.r)).commission_recue ?? null).toBe(attendu);
      };
      for (const [montant, attendu] of [[100, 100], [90, 190]]) {
        await dire(gestion, page, L(`Kayak m'a viré ${montant} de commission, dossier ${s.dossier.ref}`, `Kayak paid me ${montant} of commission, booking ${s.dossier.ref}`));
        await valide(attendu);
      }
      await dire(gestion, page, L("Non, 80", "No, 80"));
      await valide(180);
      await dire(gestion, page, L("Non pardon, c'était 70", "No sorry, it was 70"));
      await capture(page, "deuxieme-correction");
      await valide(170);
      await dire(gestion, page, L("Je me suis trompée, il n'a pas payé", "My mistake, they did not pay"));
      await expect(derniere(page).locator(".argent-montant")).toContainText("70");
      await expect(derniere(page)).toContainText(L("facture pour la fiduciaire", "accountant"));
      await capture(page, "annuler-une-carte");
      await valide(100);
      await gestion.sain();
    });

    test("une autre devise tapée n'est jamais prise pour celle du dossier ; la date changée refait l'alerte de doublon", async ({ gestion, page }) => {
      await ouvrir(gestion, page, "Agence démo");
      const d = await gestion.donnees();
      const e = d.entites.find((x) => x.nom === "Agence démo").id;
      const dossier = d.dossiers.find((x) => x.entite_id === e && !x.annule && d.documents.some((y) => y.dossier_id === x.id && y.contenu.lignes.length) && !d.paiements.some((y) => y.dossier_id === x.id) && d.clients.some((c) => c.id === x.client_id));
      const client = d.clients.find((c) => c.id === dossier.client_id);
      const paye = (quoi) => L(`Le client ${client.nom} a payé ${quoi}, dossier ${dossier.ref}`, `Client ${client.nom} paid ${quoi}, booking ${dossier.ref}`);
      await dire(gestion, page, paye("1000 bahts"), "texte");
      await expect(page.locator(".agent-carte")).toHaveCount(0);
      await expect(page.locator(".agent-fil")).toContainText(L("Cette fiche est en CHF", "This record is in CHF"));
      for (const i of [0, 1]) {
        await dire(gestion, page, paye("120 CHF"));
        const date = derniere(page).locator("input[type=date]");
        if (i) {
          // Le même montant le même jour : la carte prévient. Un mois plus tôt, plus rien ; revenu à la veille, elle prévient de nouveau.
          await expect(noter(page)).toHaveText(gestion.t("Noter un second paiement"));
          await date.fill("2026-11-02");
          await date.blur();
          await expect(noter(page)).not.toHaveText(gestion.t("Noter un second paiement"));
          await derniere(page).locator("input[type=date]").fill("2026-12-01");
          await derniere(page).locator("input[type=date]").blur();
          await expect(noter(page)).toHaveText(gestion.t("Noter un second paiement"));
          await capture(page, "doublon-date-changee");
        } else {
          await noter(page).click();
          await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
        }
      }
      expect((await gestion.donnees()).paiements.filter((x) => x.dossier_id === dossier.id).length).toBe(1);
      await gestion.sain();
    });

    // Une ligne de plus sur le relevé de novembre de la démo.
    const enBanque = async (page, m) => {
      await page.evaluate((x) => {
        const cle = Object.keys(localStorage).find((k) => k.startsWith("gestion-zwald-demo-v"));
        const d = JSON.parse(localStorage.getItem(cle));
        const imp = d.banque_imports.find((i) => i.periode === "2026-11" && i.statut === "garde");
        const modele = d.banque_mouvements.find((y) => y.import_id === imp.id);
        d.banque_mouvements.push({ ...modele, id: "00000000-0000-4000-8000-0000000263aa", rang: 9999, date: "2026-11-21", montant: x.montant, statut: "a_expliquer", note: "", description: x.qui, contrepartie: { nom: x.qui }, frais_de: null });
        localStorage.setItem(cle, JSON.stringify(d));
      }, m);
      await page.reload();
      await expect(page.locator("#app h1").first()).toBeVisible();
      if (viewport !== ORDINATEUR) await page.getByRole("button", { name: L("Nouvelle", "New"), exact: true }).first().click().catch(() => {});
    };

    test("la somme est déjà en banque : la carte la rattache, et l'annulation la rend", async ({ gestion, page }) => {
      await ouvrir(gestion, page);
      const s = await service(gestion, ({ r, n, partenaire }) => partenaire.nom.startsWith("Kayak") && r.paye_sur_place && passe(r) && n.commission_prevue >= 400 && !n.commission_recue && !n.commission_recue_le);
      await enBanque(page, { montant: s.n.commission_prevue, qui: "KAYAK MANGROVES DEMO" });
      const parts = async () => (await gestion.donnees()).banque_rapprochements.filter((x) => x.mouvement_id.endsWith("263aa") && x.statut === "valide");
      await dire(gestion, page, L(`Kayak m'a viré la commission du dossier ${s.dossier.ref} le 21 novembre`, `Kayak paid me the commission of booking ${s.dossier.ref} on 21 november`));
      await expect(derniere(page).getByRole("checkbox")).toBeChecked();
      await capture(page, "commission-en-banque");
      await noter(page).click();
      await expect(derniere(page)).toContainText(gestion.t("Enregistrée"));
      let n = await net(gestion, s.r);
      expect([n.commission_recue, n.commission_recue_le, (await parts()).map((x) => [x.cible, x.cible_id === n.id])]).toEqual([s.n.commission_prevue, "2026-11-21", [["commission", true]]]);
      await annuler(gestion, page);
      await expect(derniere(page)).toContainText(gestion.t("Annulée"));
      n = await net(gestion, s.r);
      expect([n.commission_recue ?? null, (await parts()).length]).toEqual([null, 0]);
      await gestion.sain();
    });

    test("un mouvement du même montant, au nom de personne de connu : la carte prévient sans rattacher", async ({ gestion, page }) => {
      await ouvrir(gestion, page);
      const s = await service(gestion, ({ r, n, partenaire }) => partenaire.nom.startsWith("Longtail") && !r.paye_sur_place && passe(r) && n.net_prevu >= 1000 && !n.net_paye);
      await enBanque(page, { montant: -s.n.net_prevu, qui: "PROMPTPAY 0000" });
      await dire(gestion, page, L(`J'ai payé Longtail le 21 novembre, dossier ${s.dossier.ref}`, `I paid Longtail on 21 november, booking ${s.dossier.ref}`));
      await expect(derniere(page)).toContainText(gestion.t("Voir le mouvement"));
      await expect(derniere(page).getByRole("checkbox")).toHaveCount(0);
      await capture(page, "net-alerte-banque");
    });

    test("la fiche change avant le clic : rien n'est écrit, la carte le dit", async ({ gestion, page }) => {
      await ouvrir(gestion, page);
      const s = await service(gestion, ({ r, n, partenaire }) => partenaire.nom.startsWith("Kayak") && r.paye_sur_place && passe(r) && n.commission_prevue >= 400 && !n.commission_recue && !n.commission_recue_le);
      await dire(gestion, page, L(`Kayak m'a payé la commission du dossier ${s.dossier.ref}`, `Kayak paid me the commission of booking ${s.dossier.ref}`));
      await page.evaluate(([id]) => {
        const cle = Object.keys(localStorage).find((k) => k.startsWith("gestion-zwald-demo-v"));
        const d = JSON.parse(localStorage.getItem(cle));
        d.reservations_nets.find((x) => x.reservation_id === id).commission_prevue = 999;
        localStorage.setItem(cle, JSON.stringify(d));
      }, [s.r.id]);
      await page.reload();
      // L'écran rechargé le voit sans attendre le clic.
      const motif = gestion.t("La fiche a changé depuis cette carte : rien n'a été enregistré. Demandez-la de nouveau à l'Assistant.");
      await expect(derniere(page)).toContainText(motif);
      await expect(noter(page)).toHaveCount(0);
      expect((await net(gestion, s.r)).commission_recue ?? null).toBe(null);
      await capture(page, "fiche-changee");
    });
  });
}
