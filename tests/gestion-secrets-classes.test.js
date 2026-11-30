// tests/gestion-secrets-classes.test.js : garde-fou G5, chaque secret lu par une fonction est classé
// dans supabase/functions/secrets-classes.json (« plateforme » ou « client-transitoire » avec le lot qui le retire).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { lireLexique } = require("./aides-code-en-dur.js");

const RACINE = path.join(__dirname, "..");
const classes = require("../supabase/functions/secrets-classes.json");

// Lectures d'un fichier : les noms écrits en toutes lettres (« Deno.env.get("X") », une occurrence par lecture) et le nombre de tous les
// autres accès à l'environnement : Deno.env.get(nom), Deno?.env, Deno["env"], const { env } = Deno, process.env.
function lectures(source) {
  let lu;
  // Un tsx ou un jsx ne se découpe pas : tout son texte est lu, commentaires compris.
  try { lu = lireLexique(source); }
  catch { lu = { code: source, jetons: (source.match(/[A-Za-z_$][\w$]*|"[^"\n]*"|'[^'\n]*'|\?\.|\S/g) || []).map((v) => (/^["']/.test(v) ? { genre: "string", valeur: v.slice(1, -1) } : { genre: /^[A-Za-z_$]/.test(v) ? "name" : v, valeur: v })) }; }
  const { jetons, code } = lu;
  const noms = [];
  let indirectes = 0;
  const est = (k, mot) => jetons[k] && (jetons[k].genre === mot || (jetons[k].genre === "name" && jetons[k].valeur === mot));
  jetons.forEach((j, i) => {
    if (j.genre !== "name") return;
    if (j.valeur === "process" && (est(i + 1, ".") || est(i + 1, "?.")) && est(i + 2, "env")) indirectes++;
    if (j.valeur !== "Deno") return;
    // Deno.serve et les autres ne lisent pas l'environnement.
    if (est(i + 1, ".") && jetons[i + 2]?.genre === "name" && jetons[i + 2].valeur !== "env") return;
    const ecrit = est(i + 1, ".") && est(i + 2, "env") && est(i + 3, ".") && est(i + 4, "get") && est(i + 5, "(") && jetons[i + 6]?.genre === "string" && (est(i + 7, ")") || (est(i + 7, ",") && est(i + 8, ")")));
    if (ecrit) noms.push(String(jetons[i + 6].valeur));
    else indirectes++;
  });
  return { noms, indirectes, code };
}

function fichiers(dossier) {
  return fs.readdirSync(path.join(RACINE, dossier), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(`${dossier}/${e.name}`) : /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(e.name) ? [`${dossier}/${e.name}`] : []));
}

// Tout ce qui ne va pas entre les lectures et le classement.
// « retire » (lot L9) : un secret remplacé par la base, encore lu en repli dans un seul fichier (« repli ») tant que la migration qui retire
// le repli (« jusqua ») n'est pas écrite ; dès qu'elle l'est, plus aucune lecture n'est admise.
const migrationEcrite = (n) => fs.readdirSync(path.join(RACINE, "docs/gestion")).some((f) => f.startsWith(`migration-${n}-`) && f.endsWith(".sql"));
function ecarts(parFichier, declare, aujourdhui, { existe = migrationEcrite } = {}) {
  const sortie = [];
  const lus = new Set();
  const fois = {}; // lectures par secret
  const ou = {}; // fichiers qui lisent chaque secret
  let courant = null;
  const lire = (x) => { lus.add(x); fois[x] = (fois[x] || 0) + 1; (ou[x] ||= new Set()).add(courant); };
  const indirectes = declare.lectures_indirectes || {};
  for (const [fichier, { noms, indirectes: n, code }] of Object.entries(parFichier)) {
    courant = fichier;
    noms.forEach(lire);
    const attendu = indirectes[fichier]?.nombre || 0;
    if (n !== attendu) sortie.push(`${fichier} : ${n} lecture(s) de Deno.env sans nom écrit, ${attendu} déclarée(s) dans lectures_indirectes`);
    const liste = indirectes[fichier]?.noms;
    if (!n || !liste) continue;
    liste.forEach(lire);
    // « appel » : les noms passent par une petite fonction ; ses appels doivent nommer exactement les noms déclarés.
    const appel = indirectes[fichier].appel;
    if (appel) {
      const appeles = [...code.matchAll(new RegExp(`(?<![\\w.])${appel}\\(\\s*"([A-Z0-9_]+)"`, "g"))].map((m) => m[1]);
      if ([...new Set(appeles)].sort().join() !== [...liste].sort().join()) sortie.push(`${fichier} : ${appel}() lit ${appeles.join(", ")}, déclaré ${liste.join(", ")}`);
      continue;
    }
    // Sinon la liste déclarée figure telle quelle dans le code : un nom ajouté ne passe pas inaperçu.
    const ecrite = `[${liste.map((x) => `"${x}"`).join(", ")}]`;
    if (!code.includes(ecrite)) sortie.push(`${fichier} : la liste des secrets lus sans nom écrit n'est plus ${ecrite}`);
  }
  for (const f of Object.keys(indirectes)) if (!parFichier[f]?.indirectes) sortie.push(`${f} : déclaré dans lectures_indirectes, plus aucune lecture indirecte`);
  for (const nom of lus) if (!declare.secrets[nom]) sortie.push(`${nom} : secret non classé (plateforme ou client-transitoire)`);
  for (const [nom, s] of Object.entries(declare.secrets)) {
    if (!lus.has(nom)) sortie.push(`${nom} : classé mais plus lu, retirez-le du fichier`);
    if (s.classe === "plateforme") continue;
    if (s.classe === "retire") {
      if (!s.repli || !s.jusqua) { sortie.push(`${nom} : « retire » sans repli ni migration qui le retire`); continue; }
      for (const f of ou[nom] || []) if (f !== s.repli) sortie.push(`${nom} : retiré, lu hors de son repli (${f})`);
      if (lus.has(nom) && existe(s.jusqua)) sortie.push(`${nom} : la migration ${s.jusqua} retire le repli, le secret ne doit plus être lu`);
      continue;
    }
    if (s.classe !== "client-transitoire") { sortie.push(`${nom} : classe inconnue « ${s.classe} »`); continue; }
    // Un réglage de client ne gagne pas de lecteur en attendant son lot.
    if (lus.has(nom) && s.lectures !== fois[nom]) sortie.push(`${nom} : ${fois[nom]} lecture(s) pour « lectures » : ${s.lectures ?? "absent"}`);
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
  const declare = { lots: { L9: { echeance: "2027-01-31" } }, secrets: { URL: { classe: "plateforme" }, CLE: { classe: "client-transitoire", lot: "L9", lectures: 1 } } };
  assert.deepEqual(ecarts(lu, declare, "2027-01-31"), []);
  assert.match(ecarts(lu, declare, "2027-02-01")[0], /CLE : le lot L9 devait le retirer/);
  assert.match(ecarts(lu, { ...declare, secrets: { URL: declare.secrets.URL } }, "2026-01-01")[0], /CLE : secret non classé/);
  assert.match(ecarts({ "a.ts": lectures('Deno.env.get("URL")') }, declare, "2026-01-01")[0], /CLE : classé mais plus lu/);
  assert.match(ecarts({ ...lu, "b.ts": lectures("Deno.env.get(nom)") }, declare, "2026-01-01")[0], /b\.ts : 1 lecture/);
  const parAppel = { ...declare, lectures_indirectes: { "d.js": { nombre: 1, appel: "env", noms: ["URL"] } } };
  assert.deepEqual(ecarts({ ...lu, "d.js": lectures('const env = (n) => Deno.env.get(n); env("URL");') }, parAppel, "2026-01-01"), []);
  assert.match(ecarts({ ...lu, "d.js": lectures('const env = (n) => Deno.env.get(n); env("URL"); env("NEUF");') }, parAppel, "2026-01-01")[0], /env\(\) lit URL, NEUF/);
  assert.equal(lectures("globalThis.process?.env?.[n]").indirectes, 1);
  for (const c of ['Deno?.env.get("X")', "const { env } = Deno;", 'Deno["env"].get("X")', "process.env.X", "Deno.env.toObject()"]) assert.equal(lectures(c).indirectes, 1, c);
  assert.deepEqual(lectures('Deno.serve(f); globalThis.Deno.env.get("X"); const t = "Deno.env"; // Deno?.env').noms, ["X"]);
  assert.equal(lectures('Deno.serve(f); const t = "Deno.env"; // Deno?.env').indirectes, 0);
  assert.deepEqual(lectures('const x = <a>{Deno.env.get("TSX")}</a>;').noms, ["TSX"]);
  assert.match(ecarts({ ...lu, "c.ts": lectures('Deno.env.get("CLE")') }, declare, "2026-01-01")[0], /CLE : 2 lecture\(s\) pour « lectures » : 1/);
  assert.deepEqual(lectures('const a = "image/*"; Deno.env.get("CACHE"); /* fin */').noms, ["CACHE"]);
  const indirect = { ...declare, lectures_indirectes: { "b.ts": { nombre: 1, noms: ["URL"] } } };
  assert.deepEqual(ecarts({ ...lu, "b.ts": lectures('for (const n of ["URL"]) Deno.env.get(n)') }, indirect, "2026-01-01"), []);
  assert.match(ecarts({ ...lu, "b.ts": lectures('for (const n of ["URL", "NEUF"]) Deno.env.get(n)') }, indirect, "2026-01-01")[0], /n'est plus \["URL"\]/);
  assert.match(ecarts(lu, { ...declare, secrets: { ...declare.secrets, CLE: { classe: "client-transitoire", lot: "L99", lectures: 1 } } }, "2026-01-01")[0], /sans lot connu/);
  // « retire » : lu dans son repli seulement, et plus du tout une fois la migration qui le retire écrite.
  const retire = { ...declare, secrets: { URL: declare.secrets.URL, CLE: { classe: "retire", lot: "L9", repli: "a.ts", jusqua: "164" } } };
  assert.deepEqual(ecarts(lu, retire, "2026-01-01", { existe: () => false }), []);
  assert.match(ecarts({ ...lu, "z.ts": lectures('Deno.env.get("CLE")') }, retire, "2026-01-01", { existe: () => false })[0], /CLE : retiré, lu hors de son repli \(z\.ts\)/);
  assert.match(ecarts(lu, retire, "2026-01-01", { existe: () => true })[0], /la migration 164 retire le repli/);
});
