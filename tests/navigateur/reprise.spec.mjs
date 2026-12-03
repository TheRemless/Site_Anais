// Une démo enregistrée par une version précédente se rouvre avec ce code : mêmes menus qu'une démo neuve, et rien de ce qu'on voyait n'a disparu.
// Défaut du 02.12.2026 : la boîte WhatsApp disparue d'une démo d'avant le lot L10 (sans whatsapp_compte_entites).
// La version précédente est la vraie : construite depuis la branche visée, et depuis le commit de tests/forme-demo-mise-en-ligne.json s'il existe.
import { test, expect, ORDINATEUR } from "./aides.mjs";
import { versionsAvant } from "./construire.mjs";

// Entrées de menu retirées exprès, « adresse : raison ». Une entrée se vide une fois la version d'avant dépassée.
const RETIREES = {
  "#/banque": "onglet de la Comptabilité, une entrée pour toutes les entreprises",
  "#/fiduciaire": "onglet de la Comptabilité",
  "#/encaisser": "onglet de la Comptabilité",
  "#/du": "onglet de la Comptabilité",
};

test.use({ viewport: ORDINATEUR });

// La personne sans sa précision entre parenthèses (« voit tout »), que l'outil traduit : la langue n'est pas l'identité. Une démo où l'on a
// ouvert le partenaire chauffeur se rouvre en anglais (repli du thaï, migration 237), les menus se comparaient alors à des noms introuvables.
const personne = (nom) => nom.replace(/\s*\([^)]*\)\s*$/, "");

// { « personne, entreprise » : [adresses du menu] }
async function menus(gestion) {
  const sortie = {};
  for (const u of await gestion.utilisateurs()) {
    gestion.ou = u.nom;
    await gestion.utilisateur(u.id);
    const entreprises = await gestion.entreprises();
    for (const e of entreprises.length ? entreprises : [null]) {
      if (e) await gestion.entreprise(e);
      const cle = [personne(u.nom), e].filter(Boolean).join(", ");
      expect(sortie, `deux personnes se confondent : ${cle}`).not.toHaveProperty([cle]);
      sortie[cle] = (await gestion.menu()).map((x) => x.adresse);
    }
  }
  return sortie;
}

for (const [i, commit] of versionsAvant().entries()) {
  for (const recherche of ["?demo", "?demo=agence"]) {
    test(`reprise ${recherche} : une démo enregistrée par ${commit.slice(0, 8)} se rouvre entière`, async ({ gestion, browser, page }) => {
      await gestion.demo(recherche, { dossier: `/avant-${i}/gestion/` });
      const avant = await menus(gestion);
      await gestion.demo(recherche);
      const reprise = await menus(gestion);
      for (const [qui, adresses] of Object.entries(avant)) {
        const perdues = adresses.filter((a) => !RETIREES[a] && !(reprise[qui] || []).includes(a));
        expect.soft(perdues, `${qui} : entrées du menu d'avant disparues à la reprise`).toEqual([]);
      }
      // La même chose qu'une démo neuve, ouverte dans un navigateur vierge.
      const contexte = await browser.newContext({ viewport: ORDINATEUR, serviceWorkers: "block", locale: "fr-CH", timezoneId: "Asia/Bangkok", reducedMotion: "reduce", baseURL: new URL(page.url()).origin });
      const neuve = new gestion.constructor(await contexte.newPage());
      await neuve.preparer();
      await neuve.demo(recherche);
      const attendus = await menus(neuve);
      await contexte.close();
      for (const [qui, adresses] of Object.entries(attendus)) expect.soft(reprise[qui], `${qui} : menu d'une démo reprise et d'une démo neuve`).toEqual(adresses);
      expect(neuve.incidents).toEqual([]);
    });
  }
}
