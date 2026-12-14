// Fabrique supabase/functions/agent/regler.js : les réglages que l'Assistant prépare (src/gestion/js/agent-outil-regler.mjs) avec les règles
// des écrans qu'il importe, en un seul fichier pour Deno. Aucune règle n'est recopiée à la main : la fonction « agent » contrôle une carte avec
// le code de l'écran. Même regroupement que scripts/regrouper-compta.mjs.
//
//   node scripts/regrouper-regler.mjs            réécrit le fichier (à faire après tout changement d'un calcul importé)
//   node scripts/regrouper-regler.mjs --controle sort en erreur si le fichier n'est pas à jour
// Testé par tests/gestion-agent-regler.test.js : le fichier versionné doit être exactement celui que ce script fabrique.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { regrouper as regrouperEcran } from "./regrouper-compta.mjs";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE = "src/gestion/js/agent-outil-regler.mjs";
export const SORTIE = "supabase/functions/agent/regler.js";
const ENTETE = `// FICHIER FABRIQUÉ, ne pas modifier : « node scripts/regrouper-regler.mjs ». Source : ${SOURCE} et les règles des écrans
// qu'il importe (src/gestion/js). Aucune lecture, aucune écriture : les cartes de réglage de la fonction « agent ».
`;

export const regrouper = (racine = RACINE) => regrouperEcran(racine, { source: SOURCE, entete: ENTETE });

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const texte = await regrouper();
  const fichier = path.join(RACINE, SORTIE);
  if (process.argv.includes("--controle")) {
    if (!fs.existsSync(fichier) || fs.readFileSync(fichier, "utf8") !== texte) {
      console.error(`${SORTIE} n'est pas à jour : node scripts/regrouper-regler.mjs`);
      process.exit(1);
    }
    console.log(`${SORTIE} est à jour`);
  } else {
    fs.writeFileSync(fichier, texte);
    console.log(`${SORTIE} : ${texte.length} caractères`);
  }
}
