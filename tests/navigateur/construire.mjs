// Construit l'outil Gestion comme le build du site (.eleventy.js, eleventy.after) mais lui seul : une seconde au lieu de quarante.
//   <site>/gestion/        le code de cette branche
//   <site>/avant-N/gestion le code d'une version précédente (variable AVANT, commits séparés par une virgule), pour l'essai de reprise
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SITE = path.join(RACINE, "tests/navigateur/.site");
const { empreinteGestion, versionPubliee } = require("../../scripts/empreinte-gestion.cjs");
const { regrouperGestion } = require("../../scripts/regrouper-gestion.cjs");

async function construire(source, sortie) {
  fs.cpSync(source, sortie, { recursive: true });
  const r = await regrouperGestion({ source, sortie });
  fs.writeFileSync(path.join(sortie, "version.json"), JSON.stringify({ version: versionPubliee(empreinteGestion(source).version, r && r.versionSw) }) + "\n");
}

// Les versions dont une démo enregistrée doit se rouvrir : la branche visée (ce qui est en ligne), et celle de l'instantané de forme.
export function versionsAvant() {
  const git = (...a) => execFileSync("git", a, { cwd: RACINE, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const demandees = (process.env.AVANT || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!demandees.length) demandees.push(git("merge-base", "origin/master", "HEAD"));
  const forme = path.join(RACINE, "tests/forme-demo-mise-en-ligne.json");
  if (fs.existsSync(forme)) demandees.push(JSON.parse(fs.readFileSync(forme, "utf8")).commit);
  return [...new Set(demandees.map((c) => git("rev-parse", "--verify", `${c}^{commit}`)))];
}

export async function toutConstruire() {
  fs.rmSync(SITE, { recursive: true, force: true });
  await construire(path.join(RACINE, "src/gestion"), path.join(SITE, "gestion"));
  const avant = versionsAvant();
  for (const [i, commit] of avant.entries()) {
    const source = path.join(SITE, `source-${i}`);
    fs.mkdirSync(source, { recursive: true });
    execFileSync("tar", ["-x", "-C", source], { input: execFileSync("git", ["archive", commit, "src/gestion"], { cwd: RACINE, maxBuffer: 1 << 29 }) });
    await construire(path.join(source, "src/gestion"), path.join(SITE, `avant-${i}`, "gestion"));
    fs.rmSync(source, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(SITE, "avant.json"), JSON.stringify(avant));
}
