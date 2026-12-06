// Constat du 06.12.2026 (parcours de la démo) : aucune trace de net, de marge ou de commission pour une personne sans le droit « partenaires.nets ».
// Matrice : chaque compte de la démo sans ce droit × chacune de ses entreprises (agence, excursions, taxi ; et l'agence anglaise de « ?demo=agence »)
// × les écrans Aujourd'hui (journée, À faire, Point du soir), Point du soir, fiche d'un dossier, Demandes du site, au bureau et au téléphone. Le droit est
// lu dans les rôles de la démo (comme la base), pas supposé d'après le nom du compte.
import { test, expect, ORDINATEUR, CLES } from "./aides.mjs";

const INTERDIT = /\b(nets?|marges?|margins?|commissions?)\b/i;
const TELEPHONE = { width: 402, height: 750 };

for (const [recherche, viewport, nom] of [["?demo", ORDINATEUR, "bureau"], ["?demo", TELEPHONE, "téléphone"], ["?demo=agence", ORDINATEUR, "bureau"]]) {
  test(`${recherche}, ${nom} : sans « partenaires.nets », ni net, ni marge, ni commission sur Aujourd'hui, le Point du soir, la fiche et les demandes`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo(recherche);
    if (recherche === "?demo") {
      // La démo n'a pas de compte sans les nets dans l'agence : « Saisie démo » y reçoit, pour l'essai, le rôle Éditeur de l'agence (sans les nets),
      // comme dans les deux autres entreprises. Les données de la démo vivent dans le navigateur : elles sont modifiées puis la page rechargée.
      await page.evaluate((cle) => {
        const d = JSON.parse(localStorage.getItem(cle));
        const saisie = d.profils.find((p) => p.nom === "Saisie démo");
        const agence = d.entites.find((e) => e.nom === "Agence démo");
        const role = d.roles.find((r) => r.entite_id === agence.id && r.nom === "Éditeur");
        if (!d.membres.some((m) => m.user_id === saisie.user_id && m.entite_id === agence.id)) d.membres.push({ user_id: saisie.user_id, entite_id: agence.id, role_id: role.id });
        localStorage.setItem(cle, JSON.stringify(d));
      }, CLES[recherche]);
      await gestion.demo(recherche);
    }
    const donnees = await gestion.donnees(recherche);
    const roleDe = (id) => donnees.roles.find((r) => r.id === id) || { permissions: [] };
    const sansNets = donnees.membres.filter((m) => !roleDe(m.role_id).tous_droits && !roleDe(m.role_id).permissions.includes("partenaires.nets") && roleDe(m.role_id).permissions.includes("dossiers.lire"));
    const vus = [];
    const entreprisesVues = new Set();
    for (const u of await gestion.utilisateurs()) {
      const siens = sansNets.filter((m) => m.user_id === u.id);
      if (!siens.length) continue;
      await gestion.utilisateur(u.id);
      for (const m of siens) {
        const entite = donnees.entites.find((e) => e.id === m.entite_id);
        const proposees = await gestion.entreprises();
        // Une entreprise unique n'a pas de choix : sinon elle doit être proposée, et l'écran lu est bien le sien.
        if (proposees.length) {
          expect(proposees, `${u.nom} : ${entite.nom} proposée`).toContain(entite.nom);
          await gestion.entreprise(entite.nom);
        }
        const dossier = donnees.dossiers.find((d) => d.entite_id === entite.id && !d.annule);
        for (const adresse of ["#/", "#/soir", ...(dossier ? [`#/dossier/${dossier.id}`] : []), "#/demandes"]) {
          gestion.ou = `${u.nom}, ${entite.nom}, ${adresse}`;
          await gestion.aller(adresse);
          // La colonne d'Aujourd'hui arrive après l'affichage ; chaque onglet visible est ouvert (journée, À faire, Point du soir).
          await page.waitForTimeout(300);
          for (const onglet of await page.locator("main [role=tab], main .sous-onglets button").all()) if (await onglet.isVisible()) await onglet.click();
          const texte = await page.locator("main").innerText();
          const trouve = texte.match(INTERDIT);
          expect.soft(trouve && texte.slice(Math.max(0, trouve.index - 60), trouve.index + 40), gestion.ou).toBeNull();
          vus.push(gestion.ou);
        }
        entreprisesVues.add(entite.nom);
      }
    }
    // Garde-fou de l'essai : il a vraiment parcouru des comptes sans le droit, dans chaque entreprise de la démo.
    if (recherche === "?demo") expect([...entreprisesVues].sort()).toEqual(["Agence démo", "Excursions démo", "Taxi démo"]);
    else expect(entreprisesVues.size).toBe(1);
    expect(vus.length).toBeGreaterThan(recherche === "?demo" ? 10 : 3);
  });
}
