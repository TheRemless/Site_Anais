// Fabrique supabase/functions/agent/compta-lecture.js : les outils comptables de l'Assistant (src/gestion/js/agent-compta-lecture.mjs) avec
// les calculs des écrans qu'ils importent, en un seul fichier pour Deno. Aucune formule n'est recopiée à la main : la fonction « agent »
// calcule avec le même code que l'écran. Le dictionnaire anglais de l'interface n'y entre pas (la fonction parle français, le modèle
// répond dans la langue de la personne).
//
//   node scripts/regrouper-compta.mjs            réécrit le fichier (à faire après tout changement d'un calcul importé)
//   node scripts/regrouper-compta.mjs --controle sort en erreur si le fichier n'est pas à jour
// Testé par tests/gestion-agent-compta.test.js : le fichier versionné doit être exactement celui que ce script fabrique.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE = "src/gestion/js/agent-compta-lecture.mjs";
export const SORTIE = "supabase/functions/agent/compta-lecture.js";
const ENTETE = `// FICHIER FABRIQUÉ, ne pas modifier : « node scripts/regrouper-compta.mjs ». Source : ${SOURCE} et les calculs des écrans
// qu'il importe (src/gestion/js). Lecture seule : outils comptables de la fonction « agent ».
`;

// i18n sans navigateur ni dictionnaire : l'initialisation « dans un navigateur » (document, langue gardée) est retirée, la logique reste.
const DEPART = /^const dansUnNavigateur[\s\S]*?^\}\n/m;
const sansNavigateur = {
  name: "sans-navigateur",
  setup(b) {
    b.onLoad({ filter: /[\\/]i18n-en\.mjs$/ }, () => ({ contents: "export const EN = {};", loader: "js" }));
    b.onLoad({ filter: /[\\/]i18n\.mjs$/ }, async ({ path: chemin }) => {
      const source = await fs.promises.readFile(chemin, "utf8");
      if (!DEPART.test(source)) throw new Error("regrouper-compta : l'initialisation de i18n.mjs a changé, à reprendre dans DEPART");
      return { contents: source.replace(DEPART, ""), loader: "js" };
    });
  },
};

// `source`, `entete` : un autre point d'entrée regroupé de la même façon (scripts/regrouper-simulation.mjs).
export async function regrouper(racine = RACINE, { source = SOURCE, entete = ENTETE } = {}) {
  const esbuild = createRequire(path.join(racine, "package.json"))("esbuild");
  const r = await esbuild.build({
    entryPoints: [path.join(racine, source)],
    absWorkingDir: racine,
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    charset: "utf8",
    legalComments: "none",
    plugins: [sansNavigateur],
    logLevel: "silent",
  });
  return entete + r.outputFiles[0].text;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const texte = await regrouper();
  const fichier = path.join(RACINE, SORTIE);
  if (process.argv.includes("--controle")) {
    if (!fs.existsSync(fichier) || fs.readFileSync(fichier, "utf8") !== texte) {
      console.error(`${SORTIE} n'est pas à jour : node scripts/regrouper-compta.mjs`);
      process.exit(1);
    }
    console.log(`${SORTIE} est à jour`);
  } else {
    fs.writeFileSync(fichier, texte);
    console.log(`${SORTIE} : ${texte.length} caractères`);
  }
}
