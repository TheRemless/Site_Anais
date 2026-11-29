// Constats de la relecture de la PR 373 dont la correction est hors de portée de ce lot. Chaque test est « todo » : il tourne, il échoue
// aujourd'hui sans faire échouer la suite. Il passera quand le lot nommé aura fait la correction (retirer alors le « todo »).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const lire = (f) => fs.readFileSync(f, "utf8");

test("R373-02 : les rappels et les notifications partent dans la langue du compte", () => {
  const index = lire("supabase/functions/rappels/index.ts");
  // Membres : le rappel d'une heure avant et le départ de demain.
  assert.match(index, /JSON\.stringify\(messageH1\(service, \{.*langue: langueDe\(destinataire\) \}\)\)/);
  assert.match(index, /JSON\.stringify\(messageDepart\(d, \{.*langue: ctx\.profils\.find\(\(p\) => p\.user_id === userId\)\?\.langue === "en" \? "en" : "fr" \}\)\)/);
  // Partenaire : changement de course, une heure avant, courses de demain.
  for (const nom of ["messageChangement", "messageH1Partenaire", "messageVeillePartenaire"]) assert.match(index, new RegExp(`${nom}\\(.*langue: languePartenaire\\(comptes\\.profils`), nom);
  // La langue est lue avec les profils des deux passages des membres et avec ceux des partenaires.
  assert.strictEqual((index.match(/select\("user_id, actif, super_admin, rappel_h1, organisation_id, langue"\)/g) || []).length, 2);
  assert.match(index, /select\("user_id, rappel_h1, langue"\)/);
});

// ameliorations-calc.mjs, sa copie et views/agent.mjs sont hors des fichiers de L6 (Assistant, PR 372).
test("R373-08 : aucune phrase des améliorations ne nomme une personne (ID-17)", { todo: "à rattacher à un lot, après la fusion de la PR 372" }, () => {
  const restes = ["src/gestion/js/ameliorations-calc.mjs", "supabase/functions/ameliorations/calc.js", "src/gestion/js/views/agent.mjs"].flatMap((f) =>
    lire(f).split("\n").filter((l) => !/^\s*\/\//.test(l) && /["`][^"`]*Jérémy/.test(l)).map(() => f));
  assert.deepStrictEqual([...new Set(restes)], []);
});

// i18n-en.mjs est en conflit avec cinq PR ouvertes : L6 n'y ajoute qu'une ligne. La clé morte se retire au recalage, avec REMPLACES.
test("R373-09 : la clé de l'ancien libellé n'est plus dans i18n-en.mjs", { todo: "au recalage : retirer la ligne de i18n-en.mjs et REMPLACES de i18n-en-neutre.mjs" }, () => {
  assert.doesNotMatch(lire("src/gestion/js/i18n-en.mjs"), /Textes thaïs de l'écran de Mook/);
  assert.doesNotMatch(lire("src/gestion/js/i18n-en-neutre.mjs"), /REMPLACES/);
});
