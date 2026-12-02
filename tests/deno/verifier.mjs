// Fonctions edge vérifiées comme Supabase les lira : `deno check` et `deno lint`, avec la version de Deno du runtime Supabase (2.1.4, lue dans
// supabase/edge-runtime v1.80.0, deno/Cargo.toml, le 02.12.2026). Rien n'est exécuté ni déployé.
//
//   node tests/deno/verifier.mjs            contrôle (la CI : .github/workflows/ci.yml, job « fonctions »)
//   node tests/deno/verifier.mjs --ecrire   réécrit plafonds.json au niveau constaté, après avoir corrigé des erreurs
//   DENO=/chemin/vers/deno …                un autre exécutable
//
// Trois contrôles :
//   1. types : chaque supabase/functions/<fonction>/index.ts. Les erreurs d'avant ce contrôle sont dans plafonds.json, par fonction, fichier et
//      code ; une erreur de plus échoue, une de moins est signalée sans bloquer (deux PR fusionnées à la suite rendraient sinon master rouge). Le cliquet contre la base refuse toute hausse.
//   2. noms et imports, modules .js compris (le premier ne vérifie que les .ts) : nom inconnu, import absent, constante réaffectée. Aucun plafond.
//   3. lint : les règles de vrais défauts de deno.json. Aucun plafond.
//
// Les versions de jsr: et npm: sont figées par deno.lock : sans lui, une sortie de supabase-js ferait échouer une PR qui n'y touche pas.
// Un import nouveau : `node tests/deno/verifier.mjs --verrou` refait le verrou.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fonctions } from "../../scripts/deployer-gestion-dependances.mjs";

export const VERSION_DENO = "2.1.4";
// Syntaxe (TS1xxx), nom inconnu, import ou export absent, variable lue avant d'être posée, constante réaffectée.
const NOMS = /^TS(1\d{3}|2304|2305|2307|2448|2449|2454|2552|2588|2613|2614|2724|18004)$/;

// Les erreurs d'une sortie de `deno check` : [{ code, message, fichier (depuis supabase/functions), ligne }].
export function lireErreurs(sortie) {
  const erreurs = [];
  for (const bloc of sortie.split(/\n{2,}/)) {
    const tete = bloc.match(/^(?:error: )?(TS\d+) \[ERROR\]: ([^\n]*)/m);
    if (!tete) continue;
    const ou = [...bloc.matchAll(/^ +at (?:file:\/\/)?\S*?supabase\/functions\/(\S+?):(\d+):\d+$/gm)][0];
    erreurs.push({ code: tete[1], message: tete[2], fichier: ou ? decodeURI(ou[1]) : "?", ligne: ou ? Number(ou[2]) : 0 });
  }
  return erreurs;
}

// Bruit écarté : un paramètre « = null » d'un module .js est lu par TypeScript comme n'acceptant que null. Toute valeur passée est alors une
// « erreur », à chaque argument nouveau, sans jamais de défaut derrière : le garder bloquerait des PR saines.
const BRUIT = /is not assignable to (?:parameter of )?type 'null \| undefined'\.$/;

export function compter(erreurs) {
  const n = {};
  for (const e of erreurs.filter((x) => !BRUIT.test(x.message))) n[`${e.fichier} ${e.code}`] = (n[`${e.fichier} ${e.code}`] || 0) + 1;
  return Object.fromEntries(Object.entries(n).sort(([a], [b]) => (a < b ? -1 : 1)));
}

// Écarts entre le constat et les plafonds : [{ cle, plafond, constat }].
export function ecarts(constat, plafonds) {
  const cles = new Set([...Object.keys(constat), ...Object.keys(plafonds)]);
  return [...cles].sort().map((cle) => ({ cle, plafond: plafonds[cle] || 0, constat: constat[cle] || 0 })).filter((x) => x.plafond !== x.constat);
}

function principal() {
  const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const ici = path.join(racine, "tests/deno");
  const fichierPlafonds = path.join(ici, "plafonds.json");
  const deno = process.env.DENO || "deno";
  // Cache des paquets à part (gardé par la CI). Celui des vérifications est vidé avant chaque passage : repris, Deno 2.1.4 ne rend pas le même
  // nombre d'erreurs (agent/index.ts : 41 à froid, 39 au second passage) et le plafond dépendrait de la machine.
  const cache = process.env.DENO_DIR || path.join(racine, "node_modules/.cache/deno-gestion");
  const viderVerifications = () => {
    if (fs.existsSync(cache)) for (const f of fs.readdirSync(cache)) if (f.startsWith("check_cache_")) fs.rmSync(path.join(cache, f));
  };
  // Sans DENO_NO_PACKAGE_JSON, Deno lit le package.json du site : Supabase ne le fait pas.
  const lancer = (...args) => {
    if (args[0] === "check") viderVerifications();
    const r = spawnSync(deno, args, { cwd: racine, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, DENO_DIR: cache, NO_COLOR: "1", DENO_NO_PACKAGE_JSON: "1", DENO_NO_UPDATE_CHECK: "1" } });
    if (r.error) throw new Error(`${deno} introuvable (${r.error.code}) : installez Deno ${VERSION_DENO} ou donnez son chemin dans DENO`);
    return { ok: r.status === 0, sortie: `${r.stdout}\n${r.stderr}` };
  };
  const version = (lancer("--version").sortie.match(/deno (\S+)/) || [])[1];
  if (version !== VERSION_DENO) throw new Error(`Deno ${version} : le contrôle demande ${VERSION_DENO}, la version du runtime Supabase`);

  const toutes = fonctions(racine);
  const entree = (f) => `supabase/functions/${f}/index.ts`;
  const verrou = ["--lock", "tests/deno/deno.lock"];
  if (process.argv.includes("--verrou")) {
    fs.rmSync(path.join(ici, "deno.lock"), { force: true });
    lancer("cache", "--config", "tests/deno/deno.json", ...verrou, ...toutes.map(entree));
    console.log("tests/deno/deno.lock refait.");
    return 0;
  }
  let echecs = 0;
  const echec = (...l) => (echecs++, console.log(...l));

  // 1. Types, fonction par fonction : un fichier partagé compte dans chaque fonction qui l'embarque.
  const plafonds = fs.existsSync(fichierPlafonds) ? JSON.parse(fs.readFileSync(fichierPlafonds, "utf8")).fonctions : {};
  const constats = {};
  for (const f of toutes) {
    const r = lancer("check", "--config", "tests/deno/deno.json", ...verrou, "--frozen", entree(f));
    const erreurs = lireErreurs(r.sortie);
    // Refus sans erreur de types : syntaxe, import introuvable, verrou dépassé. Jamais couvert par un plafond.
    if (!r.ok && !erreurs.length) {
      const pourquoi = /lockfile is out of date/.test(r.sortie) ? "un paquet est nouveau ou a changé de version. Refaites le verrou : node tests/deno/verifier.mjs --verrou" : "Deno ne lit pas la fonction, elle ne se déploierait pas.";
      echec(`✗ ${f} : ${pourquoi}\n${r.sortie.trim()}\n`);
      continue;
    }
    constats[f] = compter(erreurs);
    const diff = ecarts(constats[f], plafonds[f] || {});
    const plus = diff.filter((x) => x.constat > x.plafond);
    const total = Object.values(constats[f]).reduce((a, b) => a + b, 0);
    if (!plus.length) console.log(`✓ ${f} : ${total ? `${total} erreur(s) de types d'avant, sous plafond` : "aucune erreur de types"}`);
    for (const x of plus) {
      const [fichier, code] = x.cle.split(" ");
      echec(`✗ ${f} : ${fichier}, ${code}, ${x.constat} erreur(s) pour un plafond de ${x.plafond}. La nouvelle est parmi :`);
      for (const e of erreurs.filter((y) => y.fichier === fichier && y.code === code && !BRUIT.test(y.message))) console.log(`    supabase/functions/${e.fichier}:${e.ligne} ${e.message}`);
    }
    if (!process.argv.includes("--ecrire")) for (const x of diff.filter((y) => y.constat < y.plafond)) console.log(`::warning::${f} : ${x.cle}, plafond ${x.plafond} mais ${x.constat} erreur(s). À baisser : node tests/deno/verifier.mjs --ecrire`);
  }
  for (const f of Object.keys(plafonds)) if (!toutes.includes(f) && !process.argv.includes("--ecrire")) echec(`✗ ${f} : plafonds d'une fonction qui n'existe plus. Retirez-les : node tests/deno/verifier.mjs --ecrire`);

  // 2. Noms et imports, modules .js compris.
  const noms = lancer("check", "--config", "tests/deno/noms.json", ...verrou, "--frozen", ...toutes.map(entree));
  const inconnus = lireErreurs(noms.sortie).filter((e) => NOMS.test(e.code));
  for (const e of inconnus) echec(`✗ supabase/functions/${e.fichier}:${e.ligne} ${e.code} ${e.message}`);
  if (!noms.ok && !lireErreurs(noms.sortie).length) echec(`✗ noms et imports : Deno ne lit pas les fonctions.\n${noms.sortie.trim()}`);
  else if (!inconnus.length) console.log("✓ noms et imports : rien d'inconnu, modules .js compris");

  // 3. Lint.
  const lint = lancer("lint", "--config", "tests/deno/deno.json", "supabase/functions");
  if (lint.ok) console.log("✓ deno lint : aucun défaut");
  else echec(`✗ deno lint\n${lint.sortie.trim()}`);

  if (process.argv.includes("--ecrire")) {
    if (Object.keys(constats).length < toutes.length) throw new Error("plafonds.json n'est pas réécrit : une fonction est illisible");
    const garde = Object.fromEntries(Object.entries(constats).filter(([, v]) => Object.keys(v).length));
    fs.writeFileSync(fichierPlafonds, JSON.stringify({ lire: "Erreurs de types déjà là au 02.12.2026, par fonction, fichier et code TypeScript. Ne peut que baisser (cliquet contre la base). Voir tests/deno/verifier.mjs.", fonctions: garde }, null, 1) + "\n");
    console.log("tests/deno/plafonds.json réécrit.");
    return 0;
  }
  console.log(echecs ? `\n${echecs} échec(s).` : "\nFonctions edge : rien de nouveau.");
  return echecs ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    process.exitCode = principal();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
