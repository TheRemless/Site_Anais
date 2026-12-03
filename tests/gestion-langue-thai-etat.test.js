// Lot L16, relecture R421-02 : un compte de partenaire chauffeur sans langue lit son écran en thaï, comme ses notifications
// (languePartenaire). Un choix fait à la connexion reste prioritaire ; un membre sans langue garde la règle d'avant (navigateur).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

const dom = installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
const i18n = await import("../src/gestion/js/i18n.mjs");
after(() => dom.retirer?.());

const essai = (moi, options, stockee = null) => {
  try { stockee ? localStorage.setItem("gestion-langue", stockee) : localStorage.removeItem("gestion-langue"); } catch {}
  E.etat.moi = { user_id: "u-essai", ...moi };
  E.etat.store = { definirMaLangue: async () => {} };
  i18n.forcerLangue("fr");
  E.adopterLangue(options);
  return i18n.langueChoisie();
};

test("R421-02 : chauffeur sans langue en thaï, sa langue réglée sinon ; un membre sans langue ne passe jamais en thaï", () => {
  assert.equal(essai({ langue: null }, { partenaire: true }), "th");
  assert.equal(essai({ langue: null }, { partenaire: true }, "en"), "th", "la langue gardée dans le navigateur ne remplace pas le thaï du chauffeur");
  assert.equal(essai({ langue: "en" }, { partenaire: true }), "en");
  assert.equal(essai({ langue: "fr" }, { partenaire: true }), "fr");
  assert.equal(essai({ langue: "th" }, { partenaire: false }), "th");
  assert.equal(essai({ langue: null }, { partenaire: false }, "en"), "en", "membre sans langue : celle du navigateur, comme avant");
  E.connexion.langueChoisie = true;
  assert.equal(essai({ langue: null }, { partenaire: true }, "en"), "en", "un choix fait à la connexion reste prioritaire");
  E.connexion.langueChoisie = false;
  i18n.forcerLangue("fr");
});

test("R421-07 : un thaï refusé par la base est dit et l'écran revient à la langue d'avant", async () => {
  E.etat.session = { id: "u-essai", email: "essai@exemple.test" };
  E.etat.moi = { user_id: "u-essai", langue: "fr" };
  E.etat.store = { definirMaLangue: async () => { throw Object.assign(new Error("Le thaï n'est pas encore disponible"), { code: "langue_indisponible" }); } };
  i18n.forcerLangue("fr");
  await assert.rejects(E.choisirLangue("th"), /pas encore disponible/);
  assert.equal(i18n.langueChoisie(), "fr");
  assert.equal(E.etat.moi.langue, "fr");
  // Hors ligne (erreur ordinaire) : la langue reste choisie sur ce téléphone, comme avant.
  E.etat.store = { definirMaLangue: async () => { throw new Error("réseau"); } };
  await E.choisirLangue("en");
  assert.equal(i18n.langueChoisie(), "en");
  i18n.forcerLangue("fr");
  E.etat.session = null;
  const store = (await import("node:fs")).readFileSync(new URL("../src/gestion/js/store-supabase.mjs", import.meta.url), "utf8");
  assert.match(store, /if \(code === "th"\) throw Object\.assign\(new Error\(tr\("Le thaï n'est pas encore disponible/);
});

// Défaut trouvé le 03.12.2026 par les essais navigateur : le thaï d'un partenaire restait dans le navigateur, le compte suivant sans langue le
// prenait et l'enregistrait sur son compte.
test("le thaï d'un partenaire ne passe pas au compte suivant ouvert sur le même appareil", () => {
  const enregistrees = [];
  const ouvrir = (moi, options = {}) => {
    E.etat.moi = { user_id: "u-essai", ...moi };
    E.etat.store = { definirMaLangue: async (l) => void enregistrees.push(l) };
    E.adopterLangue(options);
    return i18n.langueChoisie();
  };
  for (const stockee of [null, "fr", "en"]) {
    enregistrees.length = 0;
    stockee ? localStorage.setItem("gestion-langue", stockee) : localStorage.removeItem("gestion-langue");
    i18n.forcerLangue(stockee || "fr");
    assert.equal(ouvrir({ langue: null }, { partenaire: true }), "th");
    assert.equal(document.documentElement.lang, "en", "la page annonce la langue affichée");
    assert.equal(localStorage.getItem("gestion-langue"), stockee, "le thaï par défaut n'est pas gardé dans le navigateur");
    const suivant = ouvrir({ langue: null });
    assert.notEqual(suivant, "th", `compte suivant sans langue, navigateur ${stockee || "sans langue gardée"}`);
    if (stockee) assert.equal(suivant, stockee);
    assert.ok(!enregistrees.includes("th"), "rien en thaï n'est écrit sur un compte");
  }
  // Un compte réglé en thaï, ou un navigateur déjà touché par le défaut : le thaï se choisit pour un compte, il ne s'hérite pas.
  enregistrees.length = 0;
  assert.equal(ouvrir({ langue: "th" }), "th");
  assert.notEqual(ouvrir({ langue: null }), "th");
  localStorage.setItem("gestion-langue", "th");
  i18n.definirLangue("th");
  assert.notEqual(ouvrir({ langue: null }), "th");
  assert.deepEqual(enregistrees, [], "la langue du navigateur n'est pas un choix : rien n'est enregistré");
  localStorage.removeItem("gestion-langue");
  i18n.forcerLangue("fr");
});
