// Les codes du journal d'usage (src/gestion/js/retours-codes.mjs) et leur copie en base (usage_codes, migration 276) : même liste, ni plus ni moins.
// La base refuse un code hors de sa liste : un code ajouté d'un seul côté serait soit refusé en production, soit jamais accepté.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const RACINE = path.join(__dirname, "..");
const SQL_275 = fs.readFileSync(path.join(RACINE, "docs/gestion/migration-275-signaler.sql"), "utf8");
const SQL = fs.readFileSync(path.join(RACINE, "docs/gestion/migration-276-usage.sql"), "utf8");
const charger = () => import(pathToFileURL(path.join(RACINE, "src/gestion/js/retours-codes.mjs")).href);
const SEED = [...SQL_275.matchAll(/^\s*\('(ecran|geste|tache)', '([a-z0-9-]+)'\)/gm)].map((m) => [m[1], m[2]]);

test("usage_codes : les mêmes écrans, gestes et tâches que retours-codes.mjs", async () => {
  const { ECRANS, GESTES, TACHES } = await charger();
  const attendu = [...ECRANS.map((c) => ["ecran", c]), ...GESTES.map((c) => ["geste", c]), ...TACHES.map((c) => ["tache", c])];
  assert.deepEqual(SEED.map((x) => x.join(":")).sort(), attendu.map((x) => x.join(":")).sort());
  assert.equal(new Set(SEED.map((x) => x.join(":"))).size, SEED.length, "aucun code en double");
});

test("retours-codes.mjs : des codes seulement, jamais un texte", async () => {
  const m = await charger();
  for (const liste of [m.ECRANS, m.GESTES, m.TACHES, m.GENRES, m.ISSUES_ASSISTANT, m.ISSUES_TACHE, m.APPAREILS]) {
    assert.ok(liste.length > 0);
    for (const c of liste) assert.match(c, /^[a-z0-9-]{1,40}$/, `« ${c} » n'est pas un code`);
  }
  assert.equal(m.codeConnu("geste", "bouton"), true);
  assert.equal(m.codeConnu("geste", "Envoyer à quelqu'un"), false);
  assert.equal(m.codeConnu("ecran", "bouton"), false);
});

test("les listes de valeurs du journal : genres, issues et appareils sont ceux des contraintes de la migration 276", async () => {
  const m = await charger();
  const listes = (colonne) => [...SQL.matchAll(new RegExp(`${colonne} text not null check \\(${colonne} in \\(([^)]*)\\)\\)`, "g"))].map((x) => x[1].split(",").map((v) => v.trim().replace(/'/g, "")).join());
  assert.ok(listes("genre").includes(m.GENRES.join()), "genres du journal");
  assert.ok(listes("appareil").includes(m.APPAREILS.join()), "appareils");
  assert.ok(listes("issue").includes(m.ISSUES_TACHE.join()), "issues d'une tâche");
  assert.ok(SQL.includes(`check (issue in (${m.ISSUES_ASSISTANT.map((x) => `'${x}'`).join(", ")}))`), "issues d'une proposition de l'Assistant");
});

test("les bornes du paquet sont celles de la fonction usage_envoyer", async () => {
  const { BORNES } = await charger();
  assert.match(SQL, new RegExp(`jsonb_array_length\\(v_ev\\) > ${BORNES.evenementsParPaquet} or jsonb_array_length\\(v_ta\\) > ${BORNES.tachesParPaquet} or jsonb_array_length\\(v_as\\) > ${BORNES.propositionsParPaquet}`));
  assert.match(SQL, new RegExp(`secondes between 1 and ${BORNES.secondesTacheMax}`));
  assert.match(SQL, new RegExp(`touchers between 0 and ${BORNES.touchersMax}`));
  assert.match(SQL, new RegExp(`refus between 0 and ${BORNES.refusMax}`));
  assert.match(SQL, new RegExp(`interval '${BORNES.retardMaxJours} days'`));
  assert.match(SQL, new RegExp(`interval '${BORNES.avanceMaxMinutes} minutes'`));
  const lecture = fs.readFileSync(path.join(RACINE, "docs/gestion/migration-277-usage-lecture.sql"), "utf8");
  assert.match(lecture, new RegExp(`p_jours integer default ${BORNES.conservationJours}`));
});
