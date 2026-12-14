// Fabrique supabase/functions/_socle/prix.js : la règle de prix des écrans (src/gestion/js/prix-calc.mjs : périodes et paliers) pour les
// outils écrits à la main de la fonction « agent ». Le source n'a aucun import : il se copie tel quel.
//
//   node scripts/regrouper-prix.mjs            réécrit le fichier (à faire après tout changement de prix-calc.mjs)
//   node scripts/regrouper-prix.mjs --controle sort en erreur si le fichier n'est pas à jour
// Testé par tests/gestion-prix-matrice.test.js.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE = "src/gestion/js/prix-calc.mjs";
export const SORTIE = "supabase/functions/_socle/prix.js";
const ENTETE = `// FICHIER FABRIQUÉ, ne pas modifier : « node scripts/regrouper-prix.mjs ». Source : ${SOURCE}.
`;

export function regrouper(racine = RACINE) {
  const source = fs.readFileSync(path.join(racine, SOURCE), "utf8");
  if (/^\s*import\s/m.test(source)) throw new Error("regrouper-prix : prix-calc.mjs ne doit rien importer");
  return ENTETE + source;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const texte = regrouper();
  const fichier = path.join(RACINE, SORTIE);
  if (process.argv.includes("--controle")) {
    if (!fs.existsSync(fichier) || fs.readFileSync(fichier, "utf8") !== texte) {
      console.error(`${SORTIE} n'est pas à jour : node scripts/regrouper-prix.mjs`);
      process.exit(1);
    }
    console.log(`${SORTIE} est à jour`);
  } else {
    fs.writeFileSync(fichier, texte);
    console.log(`${SORTIE} : ${texte.length} caractères`);
  }
}
