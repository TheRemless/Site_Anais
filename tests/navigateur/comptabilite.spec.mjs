// Argent (Comptabilité) : clôturer novembre entreprise par entreprise, Argent suivant l'entreprise du menu (maquette D, 07.12.2026). Chaque
// écriture doit partir dans l'entreprise de sa ligne : on compare les données de la démo avant et après chaque geste.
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
  test(`clôturer novembre entreprise par entreprise, ${viewport.width} px`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo();
    // Au téléphone, la fiche dossier cache la barre du haut (data-tete-propre, refonte fidèle du 07.12.2026) : on lit son menu même caché.
    const choix = page.locator(viewport === TELEPHONE ? "#entite-haut" : "#entite-menu");
    const menu = () => choix.evaluate((s) => s.selectedOptions[0].textContent);
    expect(await menu()).toBe("Agence démo");
    const fenetre = () => gestion.dialogue();
    // Argent suit l'entreprise du menu (maquette D) : un geste, puis les entreprises qu'il a touchées ; le menu n'a pas bougé.
    const geste = async (faire, attendu, entreprise) => {
      const avant = await gestion.donnees();
      await faire();
      await expect.poll(() => touchees(gestion, avant)).toEqual(attendu);
      expect(await menu(), "l'entreprise du menu ne change pas").toBe(entreprise);
      await gestion.sain();
    };

    await gestion.aller(MOIS);
    await expect(page.locator(".compta-liste"), "l'agence en francs, sans partenaire ni commission").toContainText("CHF");
    await expect(page.locator(".compta-autres .compta-quoi")).toHaveText(["Excursions démo", "Taxi démo"]);
    await gestion.sain();
    // Les autres entreprises : un toucher change l'entreprise du menu.
    await gestion.neuf(() => page.locator(".compta-autres a", { hasText: "Taxi démo" }).click());
    expect(await menu()).toBe("Taxi démo");
    await expect(page.locator(".compta-liste"), "Taxi n'a jamais d'étape fiduciaire").not.toContainText(/fiduciaire|facture|relevé/i);
    await gestion.neuf(() => page.locator(".compta-autres a", { hasText: "Excursions démo" }).click());
    expect(await menu()).toBe("Excursions démo");

    // Une fiche, aller et retour.
    // L'étape des services se déplie (téléphone) ou passe dans le panneau de droite (bureau).
    await page.locator('.compta-etape[data-etape="services"] summary').click();
    await gestion.neuf(() => page.locator(".compta-detail .compta-lignes a").locator("visible=true").first().click());
    expect(await menu()).toBe("Excursions démo");
    // La fiche du service s'ouvre sur ce qui lui manque ; on la ferme sans rien écrire.
    await fenetre().getByRole("button", { name: "Fermer" }).click();
    await gestion.neuf(() => page.locator(".retour-compta").click());
    expect(await gestion.hash()).toBe(MOIS);
    expect(await menu()).toBe("Excursions démo");

    // Banque : le compte d'Excursions.
    await gestion.aller(`${MOIS}/banque`);
    await geste(() => page.getByRole("button", { name: /^Valider les sûres/ }).click(), { banque_rapprochements: ["excursions"] }, "Excursions démo");

    // À encaisser : Excursions ; une seule barre de sélection.
    await gestion.aller(`${MOIS}/encaisser`);
    await geste(async () => {
      // Au téléphone, les commissions sont dans leur sous-onglet.
      const sousOnglet = page.locator(".enc-onglets").getByRole("button", { name: "Commissions" });
      if (await sousOnglet.isVisible()) await sousOnglet.click();
      await page.locator(".enc-pied button").first().click();
      await fenetre().locator("button[type=submit]").click();
    }, { reservations_nets: ["excursions"] }, "Excursions démo");

    // Dû : un paiement à un partenaire d'Excursions.
    await gestion.aller(`${MOIS}/du`);
    await geste(async () => {
      await page.locator(".du-ensemble button").first().click();
      await fenetre().getByRole("button", { name: /^Payer la sélection/ }).click();
      await fenetre().getByRole("button", { name: "Enregistrer le paiement" }).click();
    }, { reservations_nets: ["excursions"] }, "Excursions démo");

    // Fiduciaire et relevés.
    await gestion.aller(`${MOIS}/fiduciaire`);
    await geste(() => page.getByRole("button", { name: "Créer la facture" }).first().click(), { fiduciaire_factures: ["excursions"] }, "Excursions démo");
    await gestion.aller(`${MOIS}/releves`);
    await page.locator("a.rel-rangee").first().click();
    await expect(page.locator(".rel-fiche")).toBeVisible();
    await geste(() => page.getByRole("button", { name: "Préparer sans télécharger" }).click(), { fiduciaire_releves: ["excursions"] }, "Excursions démo");

    // Le mois a suivi : l'étape du relevé préparé se dit « à envoyer ».
    await gestion.aller(MOIS);
    await expect(page.locator(".compta-mois-vue")).toContainText("1 relevé à envoyer");
    await gestion.sain();

    // Taxi : ses commissions, écrites dans Taxi ; une seule barre de sélection.
    await choix.selectOption({ label: "Taxi démo" });
    await gestion.aller(`${MOIS}/encaisser`);
    await page.locator(".enc-case input").first().check();
    await expect(page.locator(".enc-barre:not([hidden])")).toHaveCount(1);
    await geste(async () => {
      await page.locator(".enc-barre:not([hidden]) button").click();
      // Le montant encaissé est un champ texte (jamais type=number, qui lisait « 1.800 » comme 1,8).
      await fenetre().locator('[id^="enc-m-"]').fill("270");
      await fenetre().locator("button[type=submit]").click();
    }, { reservations_nets: ["taxi"] }, "Taxi démo");
  });
}

for (const viewport of [ORDINATEUR, TELEPHONE]) {
  test(`les questions du mois : la proposition, ce qui s'écrit, la question disparaît, ${viewport.width} px`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo();
    await gestion.entreprise("Excursions démo");
    await gestion.aller(MOIS);
    const questions = page.locator(".compta-question");
    const titre = page.locator(".compta-questions h2");
    const nombre = () => titre.evaluate((n) => parseInt(n.textContent, 10));
    const total = await nombre();
    // Des mouvements restent à expliquer : les questions sont la dernière étape, repliée, et l'écran dit pourquoi.
    await expect(page.locator(".compta-etape-questions")).toContainText("Expliquez d'abord");
    await expect(questions.first()).toBeHidden();
    expect(await page.evaluate(() => !!(document.querySelector(".compta-liste .compta-etape").compareDocumentPosition(document.querySelector(".compta-etape-questions")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await page.locator(".compta-etape-questions > details > summary").click();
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
    // La réponse se retrouve, et la question se redemande.
    await page.locator(".compta-repondues > summary").click();
    await expect(page.locator(".compta-repondues li")).toHaveCount(2);
    await expect(page.locator(".compta-repondues")).toContainText("Pas encore, la question revient le");
    await page.locator(".compta-repondues").getByRole("button", { name: "Redemander" }).first().click();
    await expect.poll(nombre).toBe(total - 1);
    expect((await gestion.donnees()).comptabilite_reponses).toHaveLength(1);
    // Cas 3 : noté le 1er du mois suivant, le relevé s'arrête avant.
    await expect(page.locator(".compta-questions")).not.toContainText("THB 1'000 notés");
    await gestion.sain();
  });
}

test("Argent suit l'entreprise du menu, les anciennes adresses restent", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await gestion.demo();
  const menu = () => page.locator("#entite-menu").evaluate((s) => s.selectedOptions[0].textContent);
  // Une adresse d'avant qui nomme une entreprise (« e= ») change l'entreprise du menu.
  const taxi = (await gestion.donnees()).entites.find((e) => e.slug === "taxi").id;
  await gestion.aller(`${MOIS}?e=${taxi}`);
  await expect.poll(menu).toBe("Taxi démo");
  await expect(page.locator(".compta-autres .compta-quoi")).toHaveText(["Agence démo", "Excursions démo"]);
  await gestion.entreprise("Excursions démo");
  for (const [adresse, onglet] of [["#/banque", "Banque"], ["#/encaisser", "À encaisser"], ["#/du", "Dû aux partenaires"], ["#/fiduciaire", "Fiduciaire"], ["#/fiduciaire/releves/2026-11", "Relevés"]]) {
    await gestion.aller(adresse);
    await expect(page.locator(".pil-onglets > a[aria-current], .pil-plus.actif > summary").first()).toHaveText(onglet);
    await expect(page.locator('.menu-ecrans a[data-cle="comptabilite"]')).toHaveAttribute("aria-current");
    expect(await menu()).toBe("Excursions démo");
    await gestion.sain();
  }
});

test("cibles tactiles de 44 px sur téléphone, en anglais", async ({ gestion, page }) => {
  await page.setViewportSize(TELEPHONE);
  await page.addInitScript(() => localStorage.setItem("gestion-langue", "en"));
  gestion.langue = "en";
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  for (const o of ["", "/banque", "/fiduciaire", "/releves", "/encaisser", "/du"]) {
    await gestion.aller(`${MOIS}${o}`);
    await gestion.sain();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${o} : pas de défilement de côté`).toBeLessThanOrEqual(TELEPHONE.width);
    if (o) continue;
    for (const s of await page.locator(".compta-sujet > summary").all()) await s.click();
    for (const s of await page.locator(".compta-etape summary, .compta-passage summary").all()) await s.click();
    const petites = await page.evaluate(() => [...document.querySelectorAll(".comptabilite a, .comptabilite button, .comptabilite summary")].filter((n) => n.getClientRects().length).map((n) => [n.textContent.trim().slice(0, 40), Math.round(n.getBoundingClientRect().height)]).filter(([, h]) => h < 44));
    expect(petites).toEqual([]);
  }
});

// Ce qui bloque se règle sans chercher où, et l'écran revient tout seul (relecture de la PR 472, RC-C04 à C06).
for (const viewport of [ORDINATEUR, TELEPHONE]) {
  test(`débloquer la clôture sur place, ${viewport.width} px`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo();
    await gestion.entreprise("Excursions démo");
    await gestion.aller(MOIS);
    const menu = () => page.locator("#entite-menu, #entite-haut").locator("visible=true").evaluate((s) => s.selectedOptions[0].textContent);
    // Un service sans prix : sa fiche s'ouvre sur le champ, l'écran revient une fois enregistré.
    const services = page.locator(".compta-etape", { hasText: "à compléter" });
    const nombre = async () => Number(/(\d+) service/.exec(await page.locator(".compta-liste").textContent())?.[1] || 0);
    const avant = await nombre();
    await services.locator("summary").first().click();
    await page.locator(".compta-detail .compta-lignes a").locator("visible=true").first().click();
    const vise = page.locator("#r-vente:focus, #r-part:focus, #r-net:focus");
    await expect(vise).toHaveCount(1);
    if (!(await page.locator("#r-part").inputValue())) await page.locator("#r-part").selectOption({ index: 1 });
    for (const id of ["#r-vente", "#r-net"]) if ((await page.locator(id).isVisible()) && !(await page.locator(id).inputValue())) await page.locator(id).fill("500");
    await gestion.bouton("Enregistrer", gestion.dialogue()).click();
    await expect.poll(() => gestion.hash()).toBe(MOIS);
    await expect.poll(nombre).toBe(avant - 1);
    expect(await menu()).toBe("Excursions démo");
    // L'adresse d'un partenaire : un champ dans la carte, toutes ses factures se débloquent.
    await gestion.aller(`${MOIS}/fiduciaire`);
    for (const b of await page.getByRole("button", { name: /^Voir la suite/ }).all()) await b.click();
    while (!(await page.getByRole("button", { name: "Ajouter l'adresse" }).count())) await page.getByRole("button", { name: /^Voir la suite/ }).first().click();
    await page.getByRole("button", { name: "Ajouter l'adresse" }).first().click();
    const donnees = await gestion.donnees();
    await gestion.dialogue().locator("textarea").fill("1 Demo Road, Koh Lanta");
    await gestion.bouton("Enregistrer", gestion.dialogue()).click();
    await expect.poll(() => touchees(gestion, donnees)).toEqual({});
    await expect.poll(async () => (await gestion.donnees()).partenaires.filter((p) => (p.contact || {}).adresse === "1 Demo Road, Koh Lanta").length).toBe(1);
    // Un seul paiement pour un partenaire, sur tous les mois qu'on lui doit.
    await gestion.aller(`${MOIS}/du`);
    const aPayer = page.locator(".du-ensemble li");
    const partenaires = await aPayer.count();
    await aPayer.first().getByRole("button").click();
    // La fenêtre ne coche d'office que les services passés (D17) : ici on coche aussi les services à venir.
    await expect(gestion.dialogue().locator(".pp-ligne input[type=checkbox]").first()).toBeVisible();
    for (const c of await gestion.dialogue().locator(".pp-ligne input[type=checkbox]").all()) await c.check();
    const services2 = await gestion.dialogue().locator(".pp-ligne input:checked").count();
    expect(services2).toBeGreaterThan(2);
    await gestion.dialogue().getByRole("button", { name: /^Payer la sélection/ }).click();
    await gestion.dialogue().getByRole("button", { name: "Enregistrer le paiement" }).click();
    await expect(aPayer).toHaveCount(partenaires - 1);
    const lots = (await gestion.donnees()).reservations_nets.filter((n) => n.paye_le && !donnees.reservations_nets.some((a) => a.id === n.id && a.paye_lot === n.paye_lot)).map((n) => n.paye_lot);
    expect([lots.length, new Set(lots).size]).toEqual([services2, 1]);
    await gestion.sain();
  });
}
