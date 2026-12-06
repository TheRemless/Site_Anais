// Constat du 06.12.2026 (parcours de la démo) : aucune trace de net, de marge ou de commission pour une personne sans le droit « partenaires.nets ».
// Matrice : chaque compte de la démo sans ce droit × chacune de ses entreprises × les écrans Aujourd'hui (journée, À faire, Point du soir), Point du soir,
// fiche d'un dossier, Demandes du site. Le droit est lu dans les rôles de la démo (comme la base), pas supposé d'après le nom du compte.
import { test, expect, ORDINATEUR } from "./aides.mjs";

test.use({ viewport: ORDINATEUR });
const INTERDIT = /\b(nets?|marges?|margins?|commissions?)\b/i;

test("sans « partenaires.nets » : ni net, ni marge, ni commission, sur Aujourd'hui, le Point du soir, la fiche et les demandes", async ({ gestion, page }) => {
  await gestion.demo("?demo");
  const donnees = await gestion.donnees("?demo");
  const roleDe = (id) => donnees.roles.find((r) => r.id === id) || { permissions: [] };
  const sansNets = donnees.membres.filter((m) => !roleDe(m.role_id).tous_droits && !roleDe(m.role_id).permissions.includes("partenaires.nets") && roleDe(m.role_id).permissions.includes("dossiers.lire"));
  const vus = [];
  for (const u of await gestion.utilisateurs()) {
    const siens = sansNets.filter((m) => m.user_id === u.id);
    if (!siens.length) continue;
    await gestion.utilisateur(u.id);
    for (const m of siens) {
      const entite = donnees.entites.find((e) => e.id === m.entite_id);
      if ((await gestion.entreprises()).includes(entite.nom)) await gestion.entreprise(entite.nom);
      const dossier = donnees.dossiers.find((d) => d.entite_id === entite.id && !d.annule);
      const ecrans = ["#/", "#/soir", ...(dossier ? [`#/dossier/${dossier.id}`] : []), "#/demandes"];
      for (const adresse of ecrans) {
        gestion.ou = `${u.nom}, ${entite.nom}, ${adresse}`;
        await gestion.aller(adresse);
        // Aujourd'hui : les onglets (journée, À faire, Point du soir) au bureau sont visibles d'un coup ; la colonne arrive après l'affichage.
        await page.waitForTimeout(300);
        for (const onglet of await page.locator("main [role=tab], main .sous-onglets button").all()) if (await onglet.isVisible()) await onglet.click();
        const texte = await page.locator("main").innerText();
        const trouve = texte.match(INTERDIT);
        expect.soft(trouve && texte.slice(Math.max(0, trouve.index - 60), trouve.index + 40), gestion.ou).toBeNull();
        vus.push(gestion.ou);
      }
    }
  }
  // Garde-fou de l'essai : il a vraiment parcouru des comptes sans le droit, dans plusieurs entreprises.
  expect(vus.length).toBeGreaterThan(8);
});
