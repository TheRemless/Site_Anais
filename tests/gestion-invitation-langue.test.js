// R373-06 : sans langue choisie à l'invitation, la fonction crée le compte dans la langue de l'organisation (invitation/index.ts :
// `lu.langue || org.langue`). Le message et son objet suivent la même règle, l'interface de la personne qui invite n'est que le dernier repli.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

test("sans langue choisie : message et objet dans la langue de l'organisation", async () => {
  const { messageLien, objetLien } = await import("../src/gestion/js/compte-calc.mjs");
  const i18n = await import("../src/gestion/js/i18n.mjs");
  i18n.forcerLangue("en");
  await i18n.pretLangue();
  const base = { lien: "https://exemple.test/x", langue: "", type: "invite" };
  assert.match(messageLien({ ...base, langueOrganisation: "fr" }), /^Bonjour,\n\nVoici votre accès à Gestion/);
  assert.strictEqual(objetLien({ ...base, langueOrganisation: "fr" }), "Votre accès à Gestion");
  // La langue choisie pour la personne passe avant celle de l'organisation.
  assert.match(messageLien({ ...base, langue: "en", langueOrganisation: "fr" }), /^Hello,/);
  i18n.forcerLangue("fr");
  assert.match(messageLien({ ...base, langueOrganisation: "en" }), /^Hello,/);
  // Organisation sans langue : l'interface, comme avant.
  assert.match(messageLien(base), /^Bonjour,/);
});

test("la fenêtre du lien donne la langue de l'organisation, comme la fonction d'invitation", () => {
  const vue = fs.readFileSync("src/gestion/js/views/admin.mjs", "utf8");
  assert.match(vue, /const langueOrganisation = \(organisation\(\) \|\| \{\}\)\.langue;/);
  assert.match(vue, /messageLien\(\{ lien, langue, type, nom, langueOrganisation \}\)/);
  assert.match(vue, /objetLien\(\{ langue, type, langueOrganisation \}\)/);
  assert.match(fs.readFileSync("supabase/functions/invitation/index.ts", "utf8"), /lu\.langue \|\| \(org && org\.langue\)/);
});
