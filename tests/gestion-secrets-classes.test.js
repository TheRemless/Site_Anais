// tests/gestion-secrets-classes.test.js : garde-fou G5, chaque secret lu par une fonction est classé
// dans supabase/functions/secrets-classes.json (« plateforme » ou « client-transitoire » avec le lot qui le retire).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { lireLexique } = require("./aides-code-en-dur.js");

const RACINE = path.join(__dirname, "..");
const classes = require("../supabase/functions/secrets-classes.json");

// Lectures d'un fichier : noms écrits en toutes lettres, et le nombre des autres accès à Deno.env.
function lectures(source) {
  // Les commentaires ne lisent rien. Découpage lexical : un « /* » écrit dans un texte (« image/* ») n'ouvre pas un commentaire.
  const { code } = lireLexique(source);
  const noms = [...code.matchAll(/Deno\.env\.get\(\s*(["'`])([A-Za-z0-9_]+)\1\s*,?\s*\)/g)].map((m) => m[2]);
  return { noms, indirectes: [...code.matchAll(/Deno\.env\b/g)].length - noms.length, code };
}

function fichiers(dossier) {
  return fs.readdirSync(path.join(RACINE, dossier), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(`${dossier}/${e.name}`) : /\.(ts|js|mjs)$/.test(e.name) ? [`${dossier}/${e.name}`] : []));
}

// Tout ce qui ne va pas entre les lectures et le classement.
function ecarts(parFichier, declare, aujourdhui) {
  const sortie = [];
  const lus = new Set();
  const indirectes = declare.lectures_indirectes || {};
  for (const [fichier, { noms, indirectes: n, code }] of Object.entries(parFichier)) {
    noms.forEach((x) => lus.add(x));
    const attendu = indirectes[fichier]?.nombre || 0;
    if (n !== attendu) sortie.push(`${fichier} : ${n} lecture(s) de Deno.env sans nom écrit, ${attendu} déclarée(s) dans lectures_indirectes`);
    const liste = indirectes[fichier]?.noms;
    if (!n || !liste) continue;
    liste.forEach((x) => lus.add(x));
    // La liste déclarée figure telle quelle dans le code : un nom ajouté ne passe pas inaperçu.
    const ecrite = `[${liste.map((x) => `"${x}"`).join(", ")}]`;
    if (!code.includes(ecrite)) sortie.push(`${fichier} : la liste des secrets lus sans nom écrit n'est plus ${ecrite}`);
  }
  for (const f of Object.keys(indirectes)) if (!parFichier[f]?.indirectes) sortie.push(`${f} : déclaré dans lectures_indirectes, plus aucune lecture indirecte`);
  for (const nom of lus) if (!declare.secrets[nom]) sortie.push(`${nom} : secret non classé (plateforme ou client-transitoire)`);
  for (const [nom, s] of Object.entries(declare.secrets)) {
    if (!lus.has(nom)) sortie.push(`${nom} : classé mais plus lu, retirez-le du fichier`);
    if (s.classe === "plateforme") continue;
    if (s.classe !== "client-transitoire") { sortie.push(`${nom} : classe inconnue « ${s.classe} »`); continue; }
    const lot = declare.lots[s.lot];
    if (!lot) sortie.push(`${nom} : client-transitoire sans lot connu`);
    else if (lot.echeance !== null && !/^\d{4}-\d{2}-\d{2}$/.test(lot.echeance || "")) sortie.push(`${s.lot} : échéance à écrire AAAA-MM-JJ ou null`);
    else if (lot.echeance && aujourdhui > lot.echeance && lus.has(nom)) sortie.push(`${nom} : le lot ${s.lot} devait le retirer avant le ${lot.echeance}`);
  }
  return sortie;
}

test("G5 : chaque secret lu est classé, chaque secret classé est lu, aucune échéance dépassée", () => {
  const parFichier = Object.fromEntries(fichiers("supabase/functions").map((f) => [f, lectures(fs.readFileSync(path.join(RACINE, f), "utf8"))]));
  assert.ok(Object.values(parFichier).some((l) => l.noms.length), "aucune lecture trouvée : le contrôle ne lit plus rien");
  assert.deepEqual(ecarts(parFichier, classes, new Date().toISOString().slice(0, 10)), []);
});

test("G5 refuse un secret non classé, oublié, indirect ou en retard", () => {
  const lu = { "a.ts": lectures('const u = Deno.env.get("URL"); // Deno.env.get("COMMENTAIRE")\nconst s = "https://x"; Deno.env.get("CLE");') };
  const declare = { lots: { L9: { echeance: "2027-01-31" } }, secrets: { URL: { classe: "plateforme" }, CLE: { classe: "client-transitoire", lot: "L9" } } };
  assert.deepEqual(ecarts(lu, declare, "2027-01-31"), []);
  assert.match(ecarts(lu, declare, "2027-02-01")[0], /CLE : le lot L9 devait le retirer/);
  assert.match(ecarts(lu, { ...declare, secrets: { URL: declare.secrets.URL } }, "2026-01-01")[0], /CLE : secret non classé/);
  assert.match(ecarts({ "a.ts": lectures('Deno.env.get("URL")') }, declare, "2026-01-01")[0], /CLE : classé mais plus lu/);
  assert.match(ecarts({ ...lu, "b.ts": lectures("Deno.env.get(nom)") }, declare, "2026-01-01")[0], /b\.ts : 1 lecture/);
  assert.deepEqual(lectures('const a = "image/*"; Deno.env.get("CACHE"); /* fin */').noms, ["CACHE"]);
  const indirect = { ...declare, lectures_indirectes: { "b.ts": { nombre: 1, noms: ["URL"] } } };
  assert.deepEqual(ecarts({ ...lu, "b.ts": lectures('for (const n of ["URL"]) Deno.env.get(n)') }, indirect, "2026-01-01"), []);
  assert.match(ecarts({ ...lu, "b.ts": lectures('for (const n of ["URL", "NEUF"]) Deno.env.get(n)') }, indirect, "2026-01-01")[0], /n'est plus \["URL"\]/);
  assert.match(ecarts(lu, { ...declare, secrets: { ...declare.secrets, CLE: { classe: "client-transitoire", lot: "L99" } } }, "2026-01-01")[0], /sans lot connu/);
});
