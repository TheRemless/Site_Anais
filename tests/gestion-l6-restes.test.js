// Constats de la relecture de la PR 373 dont la correction est hors de portée de ce lot. Chaque test est « todo » : il tourne, il échoue
// aujourd'hui sans faire échouer la suite, et passera quand le lot nommé aura fait la correction (retirer alors le « todo »).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const lire = (f) => fs.readFileSync(f, "utf8");

// rappels/index.ts appartient à la PR 374 (L2) tant qu'elle n'est pas fusionnée. Correctif prêt : git diff 96b449ce b43dcaa3 -- ce fichier.
test("R373-02 : les rappels et les notifications partent dans la langue du compte", { todo: "second commit après la fusion de la PR 374" }, () => {
  const index = lire("supabase/functions/rappels/index.ts");
  assert.match(index, /languePartenaire/);
  for (const nom of ["messageH1", "messageDepart"]) assert.match(index, new RegExp(`JSON\\.stringify\\(${nom}\\(.*langue`), nom);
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
