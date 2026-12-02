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
