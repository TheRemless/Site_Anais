// Fichiers qu'embarque chaque fonction Supabase de Gestion : son index.ts et tout ce qu'il importe en chemin relatif, de proche en proche
// (« ../agent/outils.js » fait entrer le dossier agent dans whatsapp-envoi). Les paquets jsr: et npm: ne comptent pas : leur version est
// écrite dans le code, donc un changement passe par un fichier.
// Utilisé par scripts/deployer-gestion.sh ; testé par tests/gestion-deployer.test.js.
//   node scripts/deployer-gestion-dependances.mjs [racine]   →  une ligne par fichier : « <fonction>\t<chemin depuis la racine> »
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

// Les imports relatifs d'un texte source, dans l'ordre.
export function importsRelatifs(texte) {
  const sortie = [];
  for (const m of String(texte).matchAll(IMPORT)) if (m[1].startsWith("./") || m[1].startsWith("../")) sortie.push(m[1]);
  return sortie;
}

// Fermeture des imports d'une fonction : chemins relatifs à `racine`, triés. Un import introuvable lève (le déploiement échouerait aussi).
export function dependances(racine, fonction) {
  const dossier = path.join(racine, "supabase", "functions");
  const depart = path.join(dossier, fonction, "index.ts");
  const vus = new Set();
  const pile = [depart];
  while (pile.length) {
    const f = pile.pop();
    if (vus.has(f)) continue;
    if (!fs.existsSync(f)) throw new Error(`import introuvable : ${path.relative(racine, f)}`);
    vus.add(f);
    for (const i of importsRelatifs(fs.readFileSync(f, "utf8"))) pile.push(path.resolve(path.dirname(f), i));
  }
  return [...vus].map((f) => path.relative(racine, f).split(path.sep).join("/")).sort();
}

// Les fonctions : chaque dossier de supabase/functions qui a un index.ts. Un nom part dans des commandes et dans un commentaire de PR : tout autre
// caractère que a-z, 0-9 et le tiret est refusé (R433-01), comme chez Supabase.
export const NOM_FONCTION = /^[a-z0-9][a-z0-9-]*$/;
export function fonctions(racine) {
  const dossier = path.join(racine, "supabase", "functions");
  const dossiers = fs.readdirSync(dossier, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name);
  // Angles morts refusés (R433-14) : une fonction sans index.ts ne serait ni vérifiée ni listée. Seuls les dossiers « _… » sont du code partagé.
  const sansEntree = dossiers.filter((n) => !fs.existsSync(path.join(dossier, n, "index.ts")));
  if (sansEntree.length) throw new Error(`dossier de fonction sans index.ts : ${sansEntree.map((n) => JSON.stringify(n)).join(", ")}. Du code partagé va dans un dossier « _… »`);
  const noms = dossiers.sort();
  const refuses = noms.filter((n) => !NOM_FONCTION.test(n));
  if (refuses.length) throw new Error(`nom de fonction refusé (a-z, 0-9 et tiret seulement) : ${refuses.map((n) => JSON.stringify(n)).join(", ")}`);
  return noms;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const racine = path.resolve(process.argv[2] || ".");
  for (const f of fonctions(racine)) for (const d of dependances(racine, f)) process.stdout.write(`${f}\t${d}\n`);
}
