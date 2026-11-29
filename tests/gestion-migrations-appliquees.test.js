// tests/gestion-migrations-appliquees.test.js : une migration appliquée en production est gelée, avec son fichier de retour.
// La base réelle l'a déjà jouée : la réécrire ne change rien chez le client et fait mentir le dépôt (la 157 réécrite par erreur, 29.11.2026).
// migrations-appliquees.json est tenu à la main : après une mise en ligne, ajouter les numéros appliqués et l'empreinte SHA-256 de leurs
// fichiers, prise sur le commit mis en ligne (« git show <commit>:<fichier> | shasum -a 256 »).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const SQL = path.join(__dirname, "..", "docs", "gestion");
const liste = require("./migrations-appliquees.json");
const FICHIER = /^(?:migration|retour)-(\d+)-.*\.sql$/;
const empreinte = (contenu) => createHash("sha256").update(contenu).digest("hex");
const CONSEIL = "migration appliquée en production : créer une nouvelle migration";

// Tout ce qui a bougé parmi les fichiers gelés. `fichiers` : { nom: contenu } de docs/gestion.
function ecarts(fichiers, { numeros, empreintes }) {
  const sortie = [];
  const appliquees = new Set(numeros);
  for (const [nom, attendue] of Object.entries(empreintes)) {
    if (!(nom in fichiers)) sortie.push(`${nom} : supprimé ou renommé, ${CONSEIL}`);
    else if (empreinte(fichiers[nom]) !== attendue) sortie.push(`${nom} : modifié, ${CONSEIL}`);
    const n = Number(FICHIER.exec(nom)?.[1]);
    if (!appliquees.has(n)) sortie.push(`${nom} : une empreinte pour la migration ${n}, absente de « numeros »`);
  }
  for (const nom of Object.keys(fichiers)) {
    const n = Number(FICHIER.exec(nom)?.[1]);
    if (appliquees.has(n) && !(nom in empreintes)) sortie.push(`${nom} : nouveau fichier pour la migration ${n}, ${CONSEIL}`);
  }
  for (const n of appliquees) {
    if (!Object.keys(empreintes).some((nom) => nom.startsWith(`migration-${n}-`))) sortie.push(`migration ${n} : notée appliquée, sans empreinte de son fichier`);
  }
  return sortie;
}

test("aucune migration appliquée en production, ni son retour, ne change", () => {
  const fichiers = Object.fromEntries(fs.readdirSync(SQL).filter((n) => FICHIER.test(n)).map((n) => [n, fs.readFileSync(path.join(SQL, n))]));
  assert.deepEqual(ecarts(fichiers, liste), []);
});

test("le contrôle refuse une réécriture, un retour changé, un renommage et un second fichier ; une migration neuve reste libre", () => {
  const etat = { numeros: [157], empreintes: { "migration-157-a.sql": empreinte("un"), "retour-157-a.sql": empreinte("deux") } };
  const sain = { "migration-157-a.sql": "un", "retour-157-a.sql": "deux" };
  assert.deepEqual(ecarts(sain, etat), []);
  assert.deepEqual(ecarts({ ...sain, "migration-179-neuve.sql": "libre" }, etat), []);
  assert.match(ecarts({ ...sain, "migration-157-a.sql": "un " }, etat)[0], /migration-157-a\.sql : modifié, migration appliquée en production : créer une nouvelle migration/);
  assert.match(ecarts({ ...sain, "retour-157-a.sql": "trois" }, etat)[0], /retour-157-a\.sql : modifié/);
  assert.match(ecarts({ "retour-157-a.sql": "deux", "migration-157-b.sql": "un" }, etat).join("\n"), /migration-157-a\.sql : supprimé[\s\S]*migration-157-b\.sql : nouveau fichier/);
  assert.match(ecarts(sain, { ...etat, numeros: [157, 158] })[0], /migration 158 : notée appliquée, sans empreinte/);
});
