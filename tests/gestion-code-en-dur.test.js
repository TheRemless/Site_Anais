// tests/gestion-code-en-dur.test.js : garde-fous G1 (noms propres, marques, lieux, fournisseurs, fuseaux dans les textes)
// et G2 (slugs et uuid d'organisation en dur), en cliquet. Règles et mode d'emploi dans aides-code-en-dur.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const a = require("./aides-code-en-dur.js");

const plafonds = a.lirePlafonds();
const releve = a.releverTout();

const AIDE = `
Retirez le texte en dur (réglage de l'organisation, de l'entreprise ou variable).
S'il est légitime, marquez la ligne : // code-en-dur: <raison> (le plafond « marqueurs » monte alors d'autant, dans le même commit).
Ne montez pas un plafond de fichier. Après un nettoyage : node tests/aides-code-en-dur.js baisser`;

test("G1b : aucun nouveau fuseau, devise, indicatif ni prénom dans le code des écrans, hors tr()", () => {
  assert.deepEqual(a.ecarts(releve.G1b, plafonds.G1b), [], AIDE);
});

test("G7 : aucune nouvelle table lue par une fonction sans filtre d'organisation", () => {
  assert.deepEqual(a.ecarts(releve.G7, plafonds.G7), [], "Filtrez la requête par organisation_id ou entite_id (la clé de service ignore la sécurité par ligne).");
});

test("G1 : aucun nouveau nom propre, marque, lieu, fournisseur ni fuseau dans les textes", () => {
  assert.deepEqual(a.ecarts(releve.G1, plafonds.G1), [], AIDE);
});

test("G2 : aucun nouveau slug ni uuid d'organisation en dur", () => {
  assert.deepEqual(a.ecarts(releve.G2, plafonds.G2), [], AIDE);
});

test("les marqueurs « code-en-dur » ont une raison et justifient exactement le nombre inscrit, par fichier et par règle", () => {
  assert.deepEqual(a.sansRaison(releve), [], "marqueur sans raison");
  for (const c of Object.keys(releve)) assert.deepEqual(a.ecarts(a.justifiees(releve[c]), plafonds.marqueurs[c]), [], `occurrences justifiées de ${c} : « marqueurs » de code-en-dur-plafonds.json`);
});

// ---------- Le contrôle lui-même : ce qu'il refuse et ce qu'il laisse passer ----------

const regles = (r) => r.occurrences.map((o) => o.regle).sort();
const front = (code, f = "src/gestion/js/essai.mjs") => regles(a.g1Front(f, code));
const fonction = (code, f = "supabase/functions/essai/index.ts") => regles(a.g1Fonction(f, code));

test("G1 écran : les textes de tr, N_ et pluriel, sans casse ni accents", () => {
  assert.deepEqual(front('tr("Demandez à NANI")'), ["Nani"]);
  assert.deepEqual(front('N_("Anaïs relit"); tr(`Départ de ${x} vers Koh Lanta`)'), ["Anaïs", "Lanta"]);
  assert.deepEqual(front('tr(a ? "Mook" : "Mr. Brown"); pluriel(2, "dossier ZTP", "dossiers ZTP")'), ["Mook", "Mr Brown", "ZTP", "ZTP"]);
  assert.deepEqual(front('tr("Un accord unanime pour la plantation")'), []);
  assert.deepEqual(front('const x = "Nani"; // tr("Nani")'), [], "hors tr(), l'écran n'est pas contrôlé par G1");
});

test("G1 écran : le marqueur avec raison, et la première moitié des paires d'exemples", () => {
  const marque = a.g1Front("src/gestion/js/essai.mjs", 'tr("Zwald"); // code-en-dur: mentions légales');
  assert.deepEqual([marque.occurrences.length, marque.marqueurs.length], [0, 1]);
  assert.equal(a.g1Front("src/gestion/js/essai.mjs", 'tr("Zwald"); // code-en-dur:').occurrences.length, 1, "sans raison, l'occurrence compte");
  assert.deepEqual(front('const E = { de: [N_("Koh Lanta"), N_("Plage de Krabi")] };', "src/gestion/js/exemples.mjs"), ["Krabi"]);
});

test("G1 fonctions : toutes les chaînes, ni les commentaires, ni les imports, ni les noms de secrets", () => {
  assert.deepEqual(fonction('const url: string = "https://api.telnyx.com"; // Nani\n/* Krabi */'), ["Telnyx"]);
  assert.deepEqual(fonction("const t = `fuseau ${f} à +07:00, prix en thb`;"), ["+07:00", "THB"]);
  assert.deepEqual(fonction('import { createClient } from "npm:@supabase/supabase-js@2"; Deno.env.get("SUPABASE_URL"); await import("../github.js");'), []);
  assert.deepEqual(fonction('const m = "anthropic";', "supabase/functions/_socle/tarifs-ia.js"), []);
});

test("G1 : le fuseau et l'indicatif en chiffres, en expression régulière ou coupés en morceaux, et le SQL à venir", () => {
  for (const c of ["const d = 25200;", "const d = 25200_000;", "const d = 7 * 3600 * 1000;", "const d = 3600e3 * 7;"]) assert.deepEqual(fonction(c), ["UTC+7 chiffré"], c);
  assert.deepEqual(fonction('const f = "+0700", g = "GMT+7";'), ["+07:00", "UTC+7"]);
  for (const c of ["const r = /^\\+66/;", "const r = /^66/;", 't.startsWith("66");', 'const i = "66";']) assert.deepEqual(fonction(c), ["+66"], c);
  assert.deepEqual(fonction('const q = "Na" + "ni";'), ["Nani"]);
  assert.deepEqual(front('tr("Demandez à Na" + "ni")'), ["Nani"]);
  assert.deepEqual(fonction("const d = 17 * 3600; const n = 2520; const t = 66;"), []);
  const sql = a.g1Sql("docs/gestion/migration-160-x.sql", "select now() at time zone 'Asia/Bangkok'; -- Nani\nselect 'THB', '+66', 'Zwald';");
  assert.deepEqual(regles(sql), ["+66", "Asia/Bangkok", "Bangkok", "THB", "Zwald"]);
});

test("G1b : les chaînes hors tr() d'un écran, une seule fois", () => {
  const g1b = (c) => regles(a.g1b("src/gestion/js/essai.mjs", c));
  assert.deepEqual(g1b('const d = x || "THB"; const z = "Asia/Bangkok"; const o = `${j}T23:59:59+07:00`; t.startsWith("+66");'), ["+07:00", "+66", "Asia/Bangkok", "THB"]);
  assert.deepEqual(g1b('const q = e.nom === "Nani"; const r = /^\\+66/; const s = 25200;'), ["+66", "Nani", "UTC+7 chiffré"]);
  assert.deepEqual(g1b('tr("Nani en THB"); pluriel(n, "THB", "THB"); const x = "Koh Lanta";'), [], "tr() relève de G1, les lieux hors tr() restent des données");
});

test("G7 : la suite d'appels après .from() doit nommer l'organisation ou l'entreprise", () => {
  const g7 = (c) => a.g7("supabase/functions/x/index.ts", c).occurrences.map((o) => o.extrait);
  assert.deepEqual(g7('const x = await db.from("clients").select("*").limit(10);'), ["clients"]);
  assert.deepEqual(g7('await Promise.all([db.from("clients").select("id"), db.from("dossiers").select("id").eq("entite_id", e)]);'), ["clients"]);
  assert.deepEqual(g7('db.from("a").select("id, entites!inner(organisation_id)").eq("entites.organisation_id", o); db.storage.from("pieces").remove([p]); Array.from("abc");'), []);
});

const g2 = (code) => regles(a.g2Js("src/gestion/js/essai.mjs", code));

test("un marqueur ne couvre qu'une règle, sauf à les nommer, et chaque occurrence couverte se compte", () => {
  const lire = (marque) => a.g1Fonction("supabase/functions/essai/index.ts", `const x = "Nani Mook Mook"; ${marque}`);
  const etat = (m) => [lire(m).occurrences.length, lire(m).justifiees.length];
  assert.deepEqual(etat("// code-en-dur: x"), [3, 0], "trois occurrences de deux règles : un marqueur sans nom ne couvre rien");
  assert.deepEqual(etat("// code-en-dur[Mook]: équipe"), [1, 2]);
  assert.deepEqual(etat("// code-en-dur[Mook, Nani]: équipe"), [0, 3]);
  assert.deepEqual(etat("// code-en-dur[Mook]:"), [3, 0], "sans raison");
  assert.deepEqual(a.compter(a.justifiees([lire("// code-en-dur[Mook]: équipe")])), { "supabase/functions/essai/index.ts": { Mook: 2 } });
});

test("G2 écran et fonctions : slugs comparés, filtrés ou listés, MARQUES et uuid", () => {
  assert.deepEqual(g2('if (e.slug === "taxi") x();'), ["slug comparé", "slug écrit"]);
  assert.deepEqual(g2('if ("secret" !== entite?.slug) x();'), ["slug écrit"]);
  assert.deepEqual(g2('q.in("slug", ["secret", "taxi"]); const MARQUES = { a: 1 };'), ["MARQUES", "slug filtré", "slug écrit", "slug écrit"]);
  for (const c of ['x = ["samui", "taxi"]', 'const s = "ta" + "xi"', 'switch (e.slug) { case "taxi": break; }', "x = ({ autre: 1, taxi: 2 })[e.slug]", "/^(secret)$/.test(e.slug)", "x = `taxi`"]) assert.ok(g2(c).includes("slug écrit"), c);
  for (const c of ['e.slug === ("samui")', 'e["slug"] === "samui"']) assert.deepEqual(g2(c), ["slug comparé"], c);
  assert.deepEqual(g2('q.filter("slug", "eq", "samui")'), ["slug filtré"]);
  assert.deepEqual(g2('const a = "123456781234123412341234567890ab"; const b = "12345678-90ab-cdef" + "-1234-567890abcdef";'), ["uuid", "uuid"]);
  assert.deepEqual(g2('x = { "taxi": 1 }'), ["slug écrit"]);
  assert.deepEqual(fonction('const T = { "lanta|krabi": 1 };'), ["Krabi", "Lanta"]);
  assert.deepEqual(g2('const t = "un taxi privé"; const s = "taxi_defaut"; const r = e.taxi ? 1 : 2;'), []);
  assert.deepEqual(g2('const ORG = "12345678-90ab-cdef-1234-567890abcdef";'), ["uuid"]);
  assert.deepEqual(g2('q.eq("slug", "taxi")'), ["slug filtré", "slug écrit"]);
  assert.deepEqual(g2('q.eq("slug", slug).neq("slug", e.slug)'), []);
  assert.deepEqual(g2('// e.slug === "taxi"\nif (e.slug === autre.slug) x(); const M = MARQUES == null;'), []);
});

test("G2 admet un contrôle de type, l'uuid nul et le gabarit d'un uuid au hasard", () => {
  assert.deepEqual(g2('if (typeof e.slug === "string" && typeof slug !== "undefined") x();'), []);
  assert.deepEqual(g2('const vide = "00000000-0000-0000-0000-000000000000", g = "10000000-1000-4000-8000-100000000000";'), []);
  assert.deepEqual(g2('const a = "00000000-0000-0000-0000-00000000a000";'), ["uuid"]);
});

test("G2 SQL : slug testé et uuid, sauf commentaire ou ligne de reprise marquée", () => {
  const sql = (s) => regles(a.g2Sql("docs/gestion/migration-156-essai.sql", s));
  assert.deepEqual(sql("select 1 from entites e where e.slug in ('secret','taxi');"), ["slug en SQL", "slug écrit", "slug écrit"]);
  assert.deepEqual(sql("update entites set x = 1 where slug = 'ztp';"), ["slug en SQL", "slug écrit"]);
  assert.deepEqual(sql("select case e.slug when 'taxi' then 1 end; select 1 where 'se' || 'cret' = e.slug;"), ["slug écrit", "slug écrit"]);
  assert.deepEqual(sql("-- where slug = 'ztp'\n/* slug in ('a') */ select 1 where slug = p_slug;"), []);
  assert.deepEqual(sql(`create policy "voir l'équipe" on t using (true);\n-- where slug = 'ztp'\nselect 1;`), []);
  assert.deepEqual(sql("insert into t values ('00000000-0000-0000-0000-00000000a000'); -- code-en-dur: reprise Zwald"), []);
});

test("aucun nom de fichier ni de dossier n'exempte : seuls les chemins exacts le font", () => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), "code-en-dur-"));
  const poser = (f, texte) => { fs.mkdirSync(path.dirname(path.join(racine, f)), { recursive: true }); fs.writeFileSync(path.join(racine, f), texte); };
  for (const d of ["src/gestion/js", "supabase/functions", "docs/gestion"]) fs.mkdirSync(path.join(racine, d), { recursive: true });
  const JS = 'tr("Nani"); x.slug === "taxi";';
  const lus = ["src/gestion/js/neuf-demo.mjs", "src/gestion/js/vendor/x.mjs", "src/gestion/js/sous/textes-thai.mjs", "src/gestion/commun/x.mjs", "src/gestion/sw.js", "supabase/functions/a/store-local.mjs", "supabase/functions/a/x.cjs", "supabase/functions/a/x.tsx", "supabase/functions/a/vendor/tarifs-ia.js"];
  for (const f of lus) poser(f, JS);
  poser("src/gestion/index.html", "<!-- Mook --><title>Zwald</title>");
  poser("supabase/functions/a/x.json", '{ "slug": "taxi", "nom": "Nani" }');
  for (const f of ["src/gestion/js/demo-site.mjs", "src/gestion/vendor/lib.js"]) poser(f, JS);
  poser("src/gestion/js/i18n-en-essai.mjs", 'export const EN_ESSAI = { "Nani": "Nani" }; export const autre = tr("Nani");');
  const releve = a.releverTout(racine);
  const vus = (c) => Object.keys(a.compter(releve[c])).sort();
  assert.deepEqual(vus("G1"), [...lus, "src/gestion/index.html", "src/gestion/js/i18n-en-essai.mjs", "supabase/functions/a/x.json"].sort());
  assert.ok("src/gestion/js/neuf-demo.mjs" in a.compter(releve.G1), "un « -demo » nouveau est lu");
  assert.deepEqual(a.compter(releve.G1)["src/gestion/js/i18n-en-essai.mjs"], { Nani: 1 }, "les paires d'un dictionnaire seules sont écartées");
  assert.deepEqual(vus("G2"), [...lus, "supabase/functions/a/x.json"].sort());
  fs.rmSync(racine, { recursive: true, force: true });
});

test("cliquet : une hausse ou une entrée nouvelle échoue, et « baisser » ne monte jamais un plafond", () => {
  const r = [a.g2Js("f.mjs", 'a.slug === "x"; b.slug === "y";')];
  assert.equal(a.depassements(r, { "f.mjs": { "slug comparé": 2 } }).length, 0);
  assert.match(a.depassements(r, { "f.mjs": { "slug comparé": 1 } })[0], /2 pour un plafond de 1 \(lignes 1, 1\)/);
  assert.equal(a.depassements(r, {}).length, 1);
  assert.deepEqual(a.ecarts(r, { "f.mjs": { "slug comparé": 2 } }), []);
  assert.match(a.ecarts(r, { "f.mjs": { "slug comparé": 3 } })[0], /2 pour un plafond de 3 : lancez/);
  assert.match(a.ecarts(r, { "f.mjs": { "slug comparé": 2 }, "parti.mjs": { uuid: 1 } })[0], /parti\.mjs : « uuid » 0 pour un plafond de 1/);
  const releve1 = { G2: r };
  const neufs = a.abaisser({ marqueurs: { G2: { "f.mjs": { uuid: 3 } } }, G2: { "f.mjs": { "slug comparé": 9, uuid: 1 }, "g.mjs": { uuid: 2 } } }, releve1);
  assert.deepEqual(neufs, { marqueurs: { G2: {} }, G2: { "f.mjs": { "slug comparé": 2 } } });
  assert.deepEqual(a.abaisser({ marqueurs: {}, G2: {} }, releve1).G2, {}, "rien de nouveau n'entre");
});
