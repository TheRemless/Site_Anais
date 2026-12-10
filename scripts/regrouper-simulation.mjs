// Fabrique supabase/functions/agent/simulation-ecran.js : la simulation d'une carte de l'Assistant (src/gestion/js/agent-simulation.mjs) avec
// les calculs des écrans qu'elle appelle, en un seul fichier pour Deno. Aucune règle n'est recopiée à la main : la fonction « agent » dit ce
// que l'écran créerait avec le code de l'écran. Même regroupement que scripts/regrouper-compta.mjs.
//
//   node scripts/regrouper-simulation.mjs            réécrit le fichier (à faire après tout changement d'un calcul importé)
//   node scripts/regrouper-simulation.mjs --controle sort en erreur si le fichier n'est pas à jour
// Testé par tests/gestion-agent-simulation.test.js : le fichier versionné doit être exactement celui que ce script fabrique.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { regrouper as regrouperEcran } from "./regrouper-compta.mjs";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE = "src/gestion/js/agent-simulation.mjs";
export const SORTIE = "supabase/functions/agent/simulation-ecran.js";
const ENTETE = `// FICHIER FABRIQUÉ, ne pas modifier : « node scripts/regrouper-simulation.mjs ». Source : ${SOURCE} et les calculs des écrans
// qu'il importe (src/gestion/js). Aucune lecture, aucune écriture : ce que l'écran créerait pour une carte de la fonction « agent ».
`;

export const regrouper = (racine = RACINE) => regrouperEcran(racine, { source: SOURCE, entete: ENTETE });

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const texte = await regrouper();
  const fichier = path.join(RACINE, SORTIE);
  if (process.argv.includes("--controle")) {
    if (!fs.existsSync(fichier) || fs.readFileSync(fichier, "utf8") !== texte) {
      console.error(`${SORTIE} n'est pas à jour : node scripts/regrouper-simulation.mjs`);
      process.exit(1);
    }
    console.log(`${SORTIE} est à jour`);
  } else {
    fs.writeFileSync(fichier, texte);
    console.log(`${SORTIE} : ${texte.length} caractères`);
  }
}
