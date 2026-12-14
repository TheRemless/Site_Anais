// Chaque adresse de la table des routes (app.mjs) s'ouvre, ou renvoie à l'accueil avec une ligne qui le dit. Jamais un écran vide.
import { test, expect, routes, ORDINATEUR, TELEPHONE } from "./aides.mjs";

// Une adresse d'essai au moins par route. `d` : les données de la démo, limitées à l'entreprise ouverte pour les fiches.
const adresses = (d) => {
  const id = (table) => (d[table][0] ? d[table][0].id : "sans-fiche");
  return [
    "#/", "#/reservations", "#/reservations?periode=toutes", `#/reservation/${id("reservations")}`, "#/temps-trajets", "#/agent", `#/agent/${id("agent_conversations")}`, "#/messages", "#/automatismes", "#/fiduciaire", "#/fiduciaire/releves", "#/comptabilite", "#/comptabilite/2026-11", "#/comptabilite/2026-11/banque", "#/comptabilite/2026-11/fiduciaire", "#/comptabilite/2026-11/releves", "#/comptabilite/2026-11/encaisser", "#/comptabilite/2026-11/du",
    "#/salaires", "#/banque", "#/demandes", "#/whatsapp", "#/bandeau", "#/prix-site", "#/du", "#/encaisser", "#/a-verifier", "#/partenaires", `#/partenaire/${id("partenaires")}`, "#/tarifs", "#/trajets", "#/regles", "#/dossiers",
    "#/dossiers/nouveau", `#/dossier/${id("dossiers")}`, `#/doc/${id("documents")}`, "#/clients", `#/client/${id("clients")}`, "#/catalogue", "#/reglages", "#/assistant", "#/memoire", "#/procedures", "#/admin", "#/journal", "#/retours", "#/retours/notes", "#/retours/boite", "#/retours/usage", "#/analyses",
    "#/groupe", "#/taches", "#/soir", "#/feuille", "#/composants", "#/import", "#/champs", "#/atelier", "#/personnaliser", "#/personnaliser?s=accueil", "#/personnaliser?s=listes", "#/personnaliser?s=formulaires", "#/personnaliser?s=statuts",
  ];
};
// Adresses qui ne mènent à rien : l'accueil et une ligne.
const PERDUES = ["#/nulle-part", "#/dossier/00000000-0000-0000-0000-000000000000", "#/client/00000000-0000-0000-0000-000000000000", "#/partenaire/00000000-0000-0000-0000-000000000000", "#/doc/00000000-0000-0000-0000-000000000000"];

for (const [viewport, langue] of [[ORDINATEUR, "fr"], [TELEPHONE, "en"]]) {
  test.describe(`${viewport.width} px, ${langue}`, () => {
    test.use({ viewport, langue });

    test("chaque route s'ouvre ou renvoie à l'accueil avec un message", async ({ gestion, page }) => {
      const table = routes();
      const ouvertes = new Set();
      const messages = page.locator("#toasts .toast:not(.sort)");
      // Rend true si l'écran s'est ouvert, false s'il a renvoyé à l'accueil en le disant.
      const essayer = async (adresse) => {
        const vus = await messages.count();
        await page.evaluate(() => document.querySelectorAll("#toasts .toast").forEach((t) => t.remove()));
        await gestion.aller(adresse);
        await gestion.sain();
        const ici = await gestion.hash();
        if (ici !== "#/" || adresse === "#/") return true;
        await expect.soft(messages.first(), `${gestion.ou} : renvoi à l'accueil sans message (${vus} avant)`).toHaveText(/\S/);
        return false;
      };
      for (const recherche of ["?demo", "?demo=agence"]) {
        await gestion.demo(recherche);
        const noms = viewport === ORDINATEUR ? await gestion.entreprises() : await page.locator("#entite-haut option").evaluateAll((o) => o.map((x) => x.textContent));
        const tout = await gestion.donnees(recherche);
        for (const nom of noms.length ? noms : [null]) {
          if (nom) await gestion.entreprise(nom);
          gestion.ici = nom || "Blue Lagoon Tours";
          const entite = tout.entites.find((e) => e.nom === gestion.ici) || tout.entites[0];
          const liste = adresses(Object.fromEntries(["reservations", "agent_conversations", "partenaires", "dossiers", "documents", "clients"].map((t) => [t, tout[t].filter((x) => x.entite_id === entite.id || (t === "documents" && tout.dossiers.some((d) => d.id === x.dossier_id && d.entite_id === entite.id)))])));
          for (const r of table) expect(liste.some((a) => r.motif.test(a)), `route ${r.motif} : ajoutez une adresse d'essai dans adresses.spec.mjs`).toBe(true);
          for (const a of liste) {
            // « #/whatsapp » ouvert depuis une entreprise hors du numéro passe dans une entreprise servie : on revient à celle de l'essai.
            if (nom) await gestion.entreprise(nom);
            if (await essayer(a)) ouvertes.add(table.find((r) => r.motif.test(a)).motif.source);
          }
        }
      }
      expect(table.filter((r) => !ouvertes.has(r.motif.source)).map((r) => r.motif.source), "routes jamais ouvertes par l'administratrice, dans aucune entreprise de démo").toEqual([]);
      for (const a of PERDUES) expect.soft(await essayer(a), `${a} s'ouvre alors qu'elle ne mène à rien`).toBe(false);
    });

    test("demander un essai, sans compte", async ({ gestion }) => {
      await gestion.demo("?demo", { adresse: "#/essai" });
      await gestion.sain();
    });
  });
}
