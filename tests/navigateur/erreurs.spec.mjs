// Corriger ses erreurs (14.12.2026) : un prestataire créé dans la mauvaise entreprise se déplace, un doublon se fusionne (et se défait), une
// suppression se récupère, plusieurs tarifs montent d'un coup et reviennent. Sur la démo, ordinateur et téléphone.
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const TAXI = "Taxi démo";
const EXCURSIONS = "Excursions démo";
const NOM = "Snorkeling Erreur";

// Les messages passés ne masquent plus le bas de l'écran (un pointeur posé dessus les garde).
const sansMessage = async (page) => {
  await page.mouse.move(1, 1);
  await expect(page.locator("#toasts .toast")).toHaveCount(0);
};
// La démo telle qu'elle est enregistrée dans le navigateur.
const fiches = async (gestion) => {
  const d = await gestion.donnees();
  const ent = Object.fromEntries(d.entites.map((e) => [e.id, e.nom]));
  return { d, ent, noms: d.partenaires.filter((p) => p.nom === NOM).map((p) => ({ ...p, entreprise: ent[p.entite_id] })) };
};

async function creerPartenaire(gestion, page, telephone) {
  await gestion.aller("#/partenaires");
  await page.locator("main").getByRole("button", { name: gestion.t("Nouveau partenaire") }).locator("visible=true").first().click();
  await page.locator("#p-nom").fill(NOM);
  if (telephone) await gestion.dialogue().locator('input[type="tel"]').first().fill(telephone);
  await gestion.neuf(() => gestion.bouton("Enregistrer", gestion.dialogue()).click());
  await expect(page.locator("main h1")).toHaveText(NOM);
}

for (const [ecran, viewport, langue] of [["ordinateur", ORDINATEUR, "fr"], ["téléphone", TELEPHONE, "fr"], ["téléphone en anglais", TELEPHONE, "en"]]) {
  test.describe(ecran, () => {
    test.use({ viewport, hasTouch: viewport === TELEPHONE, langue });

    test("mauvaise entreprise, doublon et suppression se corrigent à l'écran", async ({ gestion, page }) => {
      await gestion.demo("?demo");
      await gestion.entreprise(TAXI);
      await creerPartenaire(gestion, page, "+66 81 000 1234");

      // Changer d'entreprise : la fiche part chez les excursions.
      await gestion.bouton("Changer d'entreprise").click();
      const dialogue = gestion.dialogue();
      await dialogue.locator("#cr-vers").selectOption({ label: EXCURSIONS });
      const deplacer = dialogue.getByRole("button", { name: gestion.t("Déplacer chez {entreprise}", { entreprise: EXCURSIONS }) });
      await expect(deplacer).toBeEnabled();
      await gestion.neuf(() => deplacer.click(), "#app > *");
      await expect(page.locator("main h1")).toHaveText(NOM);
      expect((await fiches(gestion)).noms.map((p) => p.entreprise)).toEqual([EXCURSIONS]);
      await gestion.sain();

      // La même saisie une seconde fois : le doublon est signalé sur la fiche, la fusion s'annule.
      await creerPartenaire(gestion, page);
      await page.getByRole("button", { name: gestion.t("Fusionner les deux fiches") }).click();
      await gestion.neuf(() => gestion.bouton("Fusionner", gestion.dialogue()).click());
      expect((await fiches(gestion)).noms).toHaveLength(1);
      await page.locator("#toasts .toast-action").last().click();
      await expect.poll(async () => (await fiches(gestion)).noms.length).toBe(2);
      await gestion.sain();

      // Supprimer puis récupérer depuis la corbeille, plus tard.
      await gestion.aller("#/partenaires");
      const avant = (await fiches(gestion)).noms;
      await gestion.aller(`#/partenaire/${avant[1].id}`);
      await sansMessage(page);
      await page.getByRole("button", { name: gestion.t("Supprimer ce partenaire") }).click();
      await gestion.neuf(() => gestion.bouton("Supprimer", gestion.dialogue()).click());
      expect((await fiches(gestion)).noms).toHaveLength(1);
      await page.getByRole("button", { name: gestion.t("Corbeille des partenaires") }).click();
      const corbeille = gestion.dialogue();
      await corbeille.getByRole("button", { name: gestion.t("Récupérer « {libelle} »", { libelle: NOM }) }).first().click();
      await expect.poll(async () => (await fiches(gestion)).noms.length).toBe(2);
      await page.keyboard.press("Escape");
      await gestion.sain();
    });

    test("plusieurs tarifs : hausse arrondie, avant et après, puis « Annuler »", async ({ gestion, page }) => {
      await gestion.demo("?demo");
      await gestion.entreprise(EXCURSIONS);
      await gestion.aller("#/tarifs");
      const prix = async () => {
        const { d } = await fiches(gestion);
        const id = d.entites.find((e) => e.nom === EXCURSIONS).id;
        return Object.fromEntries(d.prestations.filter((x) => x.entite_id === id && x.prix_vente).map((x) => [x.id, x.prix_vente]));
      };
      const reservations = async () => JSON.stringify((await gestion.donnees()).reservations);
      const [avant, services] = [await prix(), await reservations()];

      await page.getByRole("button", { name: gestion.t("Modifier plusieurs"), exact: true }).click();
      const barre = page.locator(".cr-barre");
      await expect(barre).toBeVisible();
      await page.getByRole("button", { name: new RegExp(`^${gestion.t("Toutes les familles")}`) }).click();
      await barre.getByRole("button", { name: new RegExp(gestion.t("Tout cocher ({n})", { n: "" }).replace(/[()]/g, "").trim()) }).click();
      await barre.getByRole("button", { name: gestion.t("Modifier"), exact: true }).click();
      const dialogue = gestion.dialogue();
      await dialogue.locator("#lt-sens").selectOption("1");
      await dialogue.locator("#lt-valeur").fill("10");
      await dialogue.locator("#lt-pas").selectOption("10");
      await expect(dialogue.locator(".cr-avant-apres tbody tr").first()).toBeVisible();
      await dialogue.locator('button[type="submit"]').click();
      await expect.poll(async () => (await prix())[Object.keys(avant)[0]]).not.toBe(Object.values(avant)[0]);
      const apres = await prix();
      for (const [id, v] of Object.entries(avant)) expect(apres[id]).toBe(Math.round((v * 1.1) / 10 + 1e-7) * 10);
      expect(await reservations()).toBe(services);
      await gestion.sain();

      await page.getByRole("button", { name: gestion.t("Annuler cette modification") }).click();
      await expect.poll(prix).toEqual(avant);
      await gestion.sain();

      // Un tarif vers un autre partenaire.
      await page.getByRole("button", { name: gestion.t("Modifier plusieurs"), exact: true }).click();
      await page.locator(".lst-tarifs input[type=checkbox], .lst-tarifs-liste input[type=checkbox]").first().check();
      await page.locator(".cr-barre").getByRole("button", { name: gestion.t("Déplacer ou copier") }).click();
      const d2 = gestion.dialogue();
      // La fenêtre se charge à la demande : ses choix sont attendus avant d'être lus.
      await expect(d2.locator("#lt-cible option").nth(1)).toBeAttached();
      const choix = await d2.locator("#lt-cible option").evaluateAll((o) => o.map((x) => x.value).filter(Boolean));
      await d2.locator("#lt-cible").selectOption(choix[0]);
      await expect(d2.locator(".cr-apercu .actions .principal")).toBeVisible();
      await gestion.sain();
    });

    test("réservation et client supprimés : « Annuler » les remet, facture comprise", async ({ gestion, page }) => {
      await gestion.demo("?demo");
      await gestion.entreprise(EXCURSIONS);
      const d = await gestion.donnees();
      const ent = d.entites.find((e) => e.nom === EXCURSIONS).id;
      const factureDe = (base, r) => base.documents.find((x) => x.dossier_id === r.dossier_id && x.type === "facture" && x.contenu.lignes.some((l) => l.id === r.ligne_id));
      const cible = d.reservations.find((r) => r.entite_id === ent && r.statut !== "annule" && factureDe(d, r) && !d.dossiers.find((x) => x.id === r.dossier_id).annule);
      const etatDe = async () => {
        const base = await gestion.donnees();
        const r = base.reservations.find((x) => x.id === cible.id);
        const n = base.reservations_nets.find((x) => x.reservation_id === cible.id) || {};
        return { service: r ? [r.libelle, r.montant_vente, r.partenaire_id, r.ligne_id, r.date_service] : null, net: [n.net_prevu ?? null, n.net_paye ?? null, n.commission_prevue ?? null], lignes: factureDe(base, cible)?.contenu.lignes.map((l) => l.id) || null };
      };
      const avant = await etatDe();
      await gestion.aller(`#/dossier/${cible.dossier_id}`);
      // La liste des services, onglet ouvert par défaut : le titre du service ouvre ses gestes.
      await page.locator(`li[data-reservation="${cible.id}"] .svc-titre`).first().click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Modifier"), exact: true }).click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Supprimer"), exact: true }).click();
      await gestion.dialogue().getByRole("button", { name: gestion.t("Supprimer"), exact: true }).click();
      await expect.poll(async () => (await etatDe()).service).toBe(null);
      await page.locator("#toasts .toast-action").last().click();
      await expect.poll(etatDe).toEqual(avant);
      await gestion.sain();

      // Un client sans dossier, supprimé puis remis.
      const libres = d.clients.filter((c) => !d.dossiers.some((x) => x.client_id === c.id));
      if (libres.length) {
        const c = libres[0];
        await gestion.entreprise(d.entites.find((e) => e.id === c.entite_id).nom);
        await gestion.aller(`#/client/${c.id}`);
        const existe = async () => (await gestion.donnees()).clients.some((x) => x.id === c.id);
        await page.locator(".cf-onglets a").nth(1).click();
        await page.getByRole("button", { name: gestion.t("Supprimer le client") }).click();
        await gestion.dialogue().getByRole("button", { name: gestion.t("Supprimer"), exact: true }).click();
        await expect.poll(existe).toBe(false);
        await page.locator("#toasts .toast-action").last().click();
        await expect.poll(existe).toBe(true);
        await gestion.sain();
      }
    });
  });
}
