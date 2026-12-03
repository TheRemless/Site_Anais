// Comptabilité : clôturer novembre de toutes les entreprises sans jamais changer d'entreprise dans le menu. Chaque écriture doit partir dans
// l'entreprise de sa ligne : on compare les données de la démo avant et après chaque geste.
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

const MOIS = "#/comptabilite/2026-11";
const TABLES = ["reservations", "reservations_nets", "fiduciaire_factures", "fiduciaire_releves", "banque_rapprochements", "dossiers", "documents", "paiements"];

// Les entreprises touchées depuis `avant`, par table : { reservations_nets: ["excursions"] }.
async function touchees(gestion, avant) {
  const apres = await gestion.donnees();
  const slug = Object.fromEntries(apres.entites.map((e) => [e.id, e.slug]));
  const sortie = {};
  for (const t of TABLES) {
    const anciennes = new Map((avant[t] || []).map((r) => [r.id, JSON.stringify(r)]));
    const changees = new Set((apres[t] || []).filter((r) => anciennes.get(r.id) !== JSON.stringify(r)).map((r) => slug[r.entite_id]));
    if (changees.size) sortie[t] = [...changees].sort();
  }
  return sortie;
}

for (const viewport of [ORDINATEUR, TELEPHONE]) {
  test(`clôturer novembre sans changer d'entreprise, ${viewport.width} px`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo();
    const choix = page.locator("#entite-menu, #entite-haut").locator("visible=true");
    const menu = () => choix.evaluate((s) => s.selectedOptions[0].textContent);
    expect(await menu()).toBe("Agence démo");
    const bloc = (nom) => page.locator(`.compta-bloc-entreprise[aria-label="${nom}"]`);
    const fenetre = () => gestion.dialogue();
    // Un geste, puis les entreprises qu'il a touchées. Le menu n'a pas bougé.
    const geste = async (faire, attendu) => {
      const avant = await gestion.donnees();
      await faire();
      await expect.poll(() => touchees(gestion, avant)).toEqual(attendu);
      expect(await menu(), "l'entreprise du menu ne change pas").toBe("Agence démo");
      await gestion.sain();
    };

    await gestion.aller(MOIS);
    await expect(page.locator(".compta-entreprise h2")).toHaveText(["Agence démo", "Excursions démo", "Taxi démo"]);
    await expect(page.locator(".compta-entreprise").nth(2), "Taxi n'a jamais d'étape fiduciaire").not.toContainText(/fiduciaire|facture|relevé/i);
    await expect(page.locator(".compta-entreprise").first(), "l'agence en francs, sans partenaire ni commission").toContainText("CHF");
    await gestion.sain();

    // Une fiche d'une autre entreprise, aller et retour.
    await page.locator(".compta-etape summary").first().click();
    await gestion.neuf(() => page.locator(".compta-lignes a").first().click());
    expect(await menu()).toBe("Excursions démo");
    await gestion.neuf(() => page.locator(".retour-compta").click());
    expect(await gestion.hash()).toBe(MOIS);
    expect(await menu(), "revenu : l'entreprise d'avant").toBe("Agence démo");

    // Partie ailleurs depuis la fiche : l'aller-retour est oublié, revenir à la Comptabilité ne change plus le menu sans le dire.
    await page.locator(".compta-etape summary").first().click();
    await gestion.neuf(() => page.locator(".compta-lignes a").first().click());
    await gestion.aller("#/dossiers");
    await gestion.aller(MOIS);
    expect(await menu()).toBe("Excursions démo");
    await choix.selectOption({ label: "Agence démo" });
    await gestion.aller(MOIS);

    // Banque : le compte d'Excursions, ouvert depuis l'Agence.
    await gestion.aller(`${MOIS}/banque`);
    await geste(() => page.getByRole("button", { name: /^Valider les sûres/ }).click(), { banque_rapprochements: ["excursions"] });

    // À encaisser : Excursions, puis Taxi ; une seule barre de sélection à la fois.
    await gestion.aller(`${MOIS}/encaisser`);
    await geste(async () => {
      await bloc("Excursions démo").locator(".enc-pied button").first().click();
      await fenetre().locator("button[type=submit]").click();
    }, { reservations_nets: ["excursions"] });
    await bloc("Excursions démo").locator(".enc-case input").first().check();
    await bloc("Taxi démo").locator(".enc-case input").first().check();
    await expect(page.locator(".enc-barre:not([hidden])")).toHaveCount(1);
    await expect(page.locator(".enc-case input:checked")).toHaveCount(1);
    await geste(async () => {
      await page.locator(".enc-barre:not([hidden]) button").click();
      await fenetre().locator("input[type=number]").fill("270");
      await fenetre().locator("button[type=submit]").click();
    }, { reservations_nets: ["taxi"] });

    // Dû : un paiement à un partenaire d'Excursions.
    await gestion.aller(`${MOIS}/du`);
    await geste(async () => {
      await page.getByRole("button", { name: /^Détail et paiement/ }).first().click();
      await fenetre().getByRole("button", { name: /^Payer la sélection/ }).click();
      await fenetre().getByRole("button", { name: "Enregistrer le paiement" }).click();
    }, { reservations_nets: ["excursions"] });

    // Fiduciaire et relevés.
    await gestion.aller(`${MOIS}/fiduciaire`);
    await geste(() => page.getByRole("button", { name: "Créer la facture" }).first().click(), { fiduciaire_factures: ["excursions"] });
    await gestion.aller(`${MOIS}/releves`);
    await page.locator("a.rel-rangee").first().click();
    await expect(page.locator(".rel-fiche")).toBeVisible();
    await geste(() => page.getByRole("button", { name: "Préparer sans télécharger" }).click(), { fiduciaire_releves: ["excursions"] });

    // Le mois a suivi : l'étape du relevé préparé se dit « à envoyer ».
    await gestion.aller(MOIS);
    await expect(page.locator(".compta-mois-vue")).toContainText("1 relevé à envoyer");
    await gestion.sain();
  });
}

for (const viewport of [ORDINATEUR, TELEPHONE]) {
  test(`les questions du mois : la proposition, ce qui s'écrit, la question disparaît, ${viewport.width} px`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo();
    await gestion.aller(MOIS);
    const questions = page.locator(".compta-question");
    const titre = page.locator(".compta-questions h2");
    const nombre = () => titre.evaluate((n) => parseInt(n.textContent, 10));
    const total = await nombre();
    // Des mouvements restent à expliquer : les questions viennent après les étapes, repliées, et l'écran dit pourquoi.
    await expect(page.locator(".compta-questions")).toContainText("Expliquez d'abord");
    await expect(questions.first()).toBeHidden();
    expect(await page.evaluate(() => !!(document.querySelector(".compta-registre").compareDocumentPosition(document.querySelector(".compta-questions")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await page.locator(".compta-questions-replie > summary").click();
    await expect(page.locator(".compta-question .principal"), "une piste n'est pas une preuve : aucun bouton mis en avant").toHaveCount(0);
    const premiere = questions.first();
    // Cas 1 : 600 notés et facturés, 1 600 du même partenaire expliqués « remboursement à reverser au client ».
    await expect(premiere).toHaveAttribute("data-type", "facture_introuvable");
    await expect(premiere).toContainText("COM-2026-902");
    await expect(premiere).toContainText("peut-être");
    if (viewport === TELEPHONE) {
      await expect(questions.locator("visible=true")).toHaveCount(1);
      await page.getByRole("button", { name: "Question suivante" }).click();
      await expect(questions.locator("visible=true")).not.toContainText("COM-2026-902");
      await page.getByRole("button", { name: "Question précédente" }).click();
    }
    const avant = await gestion.donnees();
    const id = await page.locator(".compta-question[data-type=facture_introuvable]").getAttribute("data-constat");
    await page.locator(".compta-question[data-type=facture_introuvable]").getByRole("button", { name: /^Une partie du virement/ }).click();
    await expect(gestion.dialogue()).toContainText("THB 1'000, remboursement à reverser au client");
    expect(await touchees(gestion, avant), "rien ne s'écrit avant la confirmation").toEqual({});
    await gestion.dialogue().locator("button[type=submit]").click();
    await expect.poll(nombre).toBe(total - 1);
    await expect(page.locator(`[data-constat="${id}"]`)).toHaveCount(0);
    // L'écran s'est refait : la question suivante a le clavier, le bloc est resté ouvert.
    await expect.poll(() => page.evaluate(() => document.activeElement.className)).toContain("compta-question");
    const d = await gestion.donnees();
    const m = d.banque_mouvements.find((x) => Number(x.montant) === 1600);
    expect(d.banque_rapprochements.filter((p) => p.mouvement_id === m.id && p.statut === "valide").map((p) => [p.cible, p.montant]).sort()).toEqual([["autre", 1000], ["commission", 600]]);
    // Cas 2 : 400 attendus pour le service du 23, « pas encore » : la réponse se garde.
    const second = page.locator('.compta-question[data-type="attendue"]', { hasText: "Lagon au coucher du soleil" });
    await page.locator(".compta-questions-suite").locator("visible=true").click({ timeout: 1000 }).catch(() => {});
    while (viewport === TELEPHONE && !(await second.isVisible())) await page.getByRole("button", { name: "Question suivante" }).click();
    for (const nom of ["Écrire au partenaire", "Pas encore", "Ne plus demander"]) await expect(second.getByRole("button", { name: nom, exact: true })).toBeVisible();
    await second.getByRole("button", { name: "Pas encore", exact: true }).click();
    await gestion.dialogue().locator("button[type=submit]").click();
    await expect.poll(nombre).toBe(total - 2);
    expect((await gestion.donnees()).comptabilite_reponses.map((x) => x.reponse)).toEqual(["attendre", "attendre"]); // une réponse, deux services
    // La pastille du menu suit, sans lecture au démarrage.
    if (viewport === ORDINATEUR) await expect(page.locator('.menu-ecrans a[data-cle="comptabilite"] .badge')).toHaveText(String(total - 2));
    // Cas 3 : noté le 1er du mois suivant, le relevé s'arrête avant.
    await expect(page.locator(".compta-questions")).not.toContainText("THB 1'000 notés");
    await gestion.sain();
  });
}

test("le filtre de la page ne touche pas au menu, les anciennes adresses restent", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await gestion.demo();
  await gestion.aller(MOIS);
  await gestion.neuf(() => page.locator(".compta-tete .puce", { hasText: "Taxi démo" }).click());
  await expect(page.locator(".compta-entreprise h2")).toHaveText(["Taxi démo"]);
  expect(await page.locator("#entite-menu").evaluate((s) => s.selectedOptions[0].textContent)).toBe("Agence démo");
  for (const [adresse, onglet] of [["#/banque", "Banque"], ["#/encaisser", "À encaisser"], ["#/du", "Dû aux partenaires"], ["#/fiduciaire", "Fiduciaire"], ["#/fiduciaire/releves/2026-11", "Relevés"]]) {
    await gestion.aller(adresse);
    await expect(page.locator(".compta-onglets [aria-current]")).toHaveText(onglet);
    await expect(page.locator('.menu-ecrans a[data-cle="comptabilite"]')).toHaveAttribute("aria-current");
    await gestion.sain();
  }
});

test("cibles tactiles de 44 px sur téléphone, en anglais", async ({ gestion, page }) => {
  await page.setViewportSize(TELEPHONE);
  await page.addInitScript(() => localStorage.setItem("gestion-langue", "en"));
  gestion.langue = "en";
  await gestion.demo();
  for (const o of ["", "/banque", "/fiduciaire", "/releves", "/encaisser", "/du"]) {
    await gestion.aller(`${MOIS}${o}`);
    await gestion.sain();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${o} : pas de défilement de côté`).toBeLessThanOrEqual(TELEPHONE.width);
    if (o) continue;
    for (const s of await page.locator(".compta-etape summary, .compta-passage summary").all()) await s.click();
    const petites = await page.evaluate(() => [...document.querySelectorAll(".comptabilite a, .comptabilite button, .comptabilite summary")].filter((n) => n.getClientRects().length).map((n) => [n.textContent.trim().slice(0, 40), Math.round(n.getBoundingClientRect().height)]).filter(([, h]) => h < 44));
    expect(petites).toEqual([]);
  }
});
