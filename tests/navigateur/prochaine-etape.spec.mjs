// La colonne « Prochaine étape » de la liste des dossiers dit la même chose avant et après l'ouverture des dossiers. Documents et paiements
// ne sont pas chargés avec les listes (démo comme vraie base) : avant le 07.12.2026, la liste lisait des documents absents, proposait
// « Créer la facture » alors qu'une facture existait et ne proposait jamais « Envoyer le devis ».
import { test, expect, ORDINATEUR } from "./aides.mjs";

test.use({ viewport: ORDINATEUR });

for (const recherche of ["?demo", "?demo=agence"]) {
  test(`${recherche} : même prochaine étape avant et après l'ouverture du dossier`, async ({ gestion, page }) => {
    await gestion.demo(recherche, { adresse: "#/dossiers" });
    const noms = await gestion.entreprises();
    const ecarts = [];
    const proposees = new Set();
    let vues = 0;
    for (const nom of noms.length ? noms : [""]) {
      if (nom) await gestion.entreprise(nom);
      await gestion.aller("#/");
      await gestion.aller("#/dossiers");
      const lire = () => page.locator("tr.ligne-dossier").evaluateAll((l) => l.map((tr) => {
        const a = tr.querySelector("td.col-etape a");
        return { id: tr.dataset.dossier, qui: tr.querySelector("td.col-client").textContent.trim(), etape: a ? a.textContent.trim() : "", avecColonne: !!tr.querySelector("td.col-etape") };
      }));
      const avant = (await lire()).filter((x) => x.avecColonne);
      if (!avant.length) continue;
      for (const x of avant) await gestion.aller(`#/dossier/${x.id}`);
      await gestion.aller("#/dossiers");
      const apres = new Map((await lire()).map((x) => [x.id, x.etape]));
      vues += avant.length;
      for (const x of avant) proposees.add(x.etape);
      for (const x of avant) if (apres.has(x.id) && apres.get(x.id) !== x.etape) ecarts.push(`${nom} ${x.qui} : « ${x.etape} » puis « ${apres.get(x.id)} »`);
    }
    expect(vues).toBeGreaterThan(0);
    expect(ecarts).toEqual([]);
    // La liste à peine ouverte propose les envois : avant la correction, ces deux libellés n'apparaissaient qu'après avoir ouvert le dossier.
    if (recherche === "?demo") expect([...proposees]).toEqual(expect.arrayContaining(["Envoyer le devis", "Envoyer la facture"]));
  });
}
