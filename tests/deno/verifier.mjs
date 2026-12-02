// Fonctions edge vérifiées comme Supabase les lira : `deno check` et `deno lint`, avec la version de Deno du runtime Supabase (2.1.4, lue dans
// supabase/edge-runtime v1.80.0, deno/Cargo.toml, le 02.12.2026). Rien n'est exécuté ni déployé.
//
//   node tests/deno/verifier.mjs            contrôle (la CI : .github/workflows/ci.yml, job « fonctions »)
//   node tests/deno/verifier.mjs --ecrire   réécrit la liste des erreurs connues, après en avoir corrigé
//   DENO=/chemin/vers/deno …                un autre exécutable
//
// Trois contrôles :
//   1. types : chaque supabase/functions/<fonction>/index.ts et ce qu'elle embarque, modules .js compris. Les erreurs d'avant sont dans plafonds.json,
//      UNE PAR UNE (fichier, code, message) : en corriger une n'en autorise pas une autre (R433-05). Une erreur de moins est signalée sans bloquer
//      (deux PR fusionnées à la suite rendraient sinon master rouge). Le cliquet contre la base refuse tout ajout à la liste.
//   2. noms et imports : nom inconnu, import absent, constante réaffectée, erreur de syntaxe. Aucune tolérance.
//   3. lint : les règles de vrais défauts de deno.json. Aucune tolérance.
//
// Aucune directive ne fait taire ces contrôles (R433-12) : @ts-nocheck, @ts-ignore et @ts-expect-error sont refusées partout, et un lint ne se tait que
// pour « no-explicit-any », que deno.json ne vérifie pas. Pas de deno.json ni d'import_map.json à côté des fonctions : la liste à redéployer ne les verrait pas.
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

const REGLAGES = /^(deno\.jsonc?|import_map\.json|package\.json|package-lock\.json|deno\.lock|\.npmrc)$/;
// Ce qui ferait taire ou dévier un contrôle : [« fichier:ligne raison »].
export function contournements(racine) {
  const sortie = [];
  const voir = (d) => {
    for (const e of fs.readdirSync(path.join(racine, d), { withFileTypes: true })) {
      const f = `${d}/${e.name}`;
      if (e.isDirectory()) { voir(f); continue; }
      if (REGLAGES.test(e.name)) sortie.push(`${f} réglage à part : la liste à redéployer et ce contrôle ne le liraient pas`);
      if (!/\.(?:[cm]?[jt]sx?)$/.test(e.name)) continue;
      fs.readFileSync(path.join(racine, f), "utf8").split("\n").forEach((l, i) => {
        const ts = l.match(/@ts-(?:nocheck|ignore|expect-error)\b/i);
        if (ts) sortie.push(`${f}:${i + 1} ${ts[0]} fait taire le contrôle des types`);
        const lint = l.match(/deno-lint-ignore(-file)?\b([^*]*)/);
        if (lint && (lint[1] || lint[2].replace(/--.*$/, "").trim() !== "no-explicit-any")) sortie.push(`${f}:${i + 1} deno-lint-ignore${lint[1] || ""} : seul « deno-lint-ignore no-explicit-any » est admis`);
      });
    }
  };
  voir("supabase/functions");
  const config = path.join(racine, "supabase/config.toml");
  if (fs.existsSync(config)) fs.readFileSync(config, "utf8").split("\n").forEach((l, i) => /^\s*(?:import_map|entrypoint)\s*=/.test(l) && sortie.push(`supabase/config.toml:${i + 1} ${l.trim().split("=")[0].trim()} : point d'entrée ou imports à part, que ce contrôle ne suivrait pas`));
  return sortie;
}

// Bruit écarté : ce que TypeScript déduit d'un module .js sans annotations, sans défaut derrière. Le garder bloquerait des PR saines à chaque
// argument ou champ nouveau. Partout : un paramètre « = null » lu comme n'acceptant que null. Dans les .js : un paramètre « = () => x » lu comme une
// fonction sans argument, et un champ absent de la forme déduite d'un « = {} » (2339, 2353, 2561). C'est écrit dans docs/gestion/ci.md.
const BRUIT = /is not assignable to (?:parameter of )?type 'null \| undefined'\.$/;
const bruit = (e) => BRUIT.test(e.message) || (/\.js$/.test(e.fichier) && (/^TS(2339|2353|2561)$/.test(e.code) || /^Expected 0 arguments/.test(e.message)));

// Une erreur se reconnaît à son code et à son message, pas à sa ligne, qui bouge avec chaque édition du fichier.
export const signature = (e) => `${e.code} ${e.message.replace(/file:\/\/\S+/g, "…").replace(/\s+/g, " ").trim().slice(0, 240)}`;

// { fichier: [signatures triées, répétées si l'erreur l'est] }. Un fichier partagé donne les mêmes erreurs dans chaque fonction : compté une fois.
export function listes(parPassage) {
  const max = {};
  for (const erreurs of parPassage) {
    const n = {};
    for (const e of erreurs.filter((x) => !bruit(x))) (n[e.fichier] ||= {})[signature(e)] = ((n[e.fichier] || {})[signature(e)] || 0) + 1;
    for (const [f, s] of Object.entries(n)) for (const [k, v] of Object.entries(s)) (max[f] ||= {})[k] = Math.max((max[f] || {})[k] || 0, v);
  }
  return Object.fromEntries(Object.entries(max).sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, s]) => [f, Object.entries(s).flatMap(([k, v]) => Array(v).fill(k)).sort()]));
}

// Ce que `a` a de plus que `b`, répétitions comprises : [{ fichier, erreur }].
export function enPlus(a, b) {
  const sortie = [];
  for (const [fichier, erreurs] of Object.entries(a)) {
    const reste = [...(b[fichier] || [])];
    for (const erreur of erreurs) {
      const i = reste.indexOf(erreur);
      if (i < 0) sortie.push({ fichier, erreur });
      else reste.splice(i, 1);
    }
  }
  return sortie;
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

  for (const c of contournements(racine)) echec(`✗ ${c}`);

  // 1. Lecture et types, fonction par fonction : une fonction illisible se voit sous son nom.
  const connues = fs.existsSync(fichierPlafonds) ? JSON.parse(fs.readFileSync(fichierPlafonds, "utf8")).erreurs || {} : {};
  const passages = [];
  let illisibles = 0;
  for (const f of toutes) {
    const r = lancer("check", "--config", "tests/deno/deno.json", ...verrou, "--frozen", entree(f));
    const erreurs = lireErreurs(r.sortie);
    // Refus sans erreur de types : syntaxe, import introuvable, verrou dépassé. Jamais toléré.
    if (!r.ok && !erreurs.length) {
      const pourquoi = /lockfile is out of date/.test(r.sortie) ? "un paquet est nouveau ou a changé de version. Refaites le verrou : node tests/deno/verifier.mjs --verrou" : "Deno ne lit pas la fonction, elle ne se déploierait pas.";
      echec(`✗ ${f} : ${pourquoi}\n${r.sortie.trim()}\n`);
      illisibles++;
      continue;
    }
    passages.push(erreurs.filter((e) => e.fichier.endsWith(".ts")));
    console.log(`  ${f} : lue`);
  }

  // 2. Les modules .js dans un second passage, moins strict (ils n'ont pas d'annotations), qui donne aussi les noms et imports inconnus.
  const souple = lancer("check", "--config", "tests/deno/noms.json", ...verrou, "--frozen", ...toutes.map(entree));
  const erreursSouples = lireErreurs(souple.sortie);
  const inconnus = erreursSouples.filter((e) => NOMS.test(e.code));
  for (const e of inconnus) echec(`✗ supabase/functions/${e.fichier}:${e.ligne} ${e.code} ${e.message}`);
  if (!souple.ok && !erreursSouples.length) echec(`✗ noms et imports : Deno ne lit pas les fonctions.\n${souple.sortie.trim()}`), illisibles++;
  else if (!inconnus.length) console.log("✓ noms et imports : rien d'inconnu, modules .js compris");
  passages.push(erreursSouples.filter((e) => !e.fichier.endsWith(".ts") && !NOMS.test(e.code)));

  const constat = listes(passages);
  const ecrire = process.argv.includes("--ecrire");
  const neuves = enPlus(constat, connues);
  for (const { fichier, erreur } of ecrire ? [] : neuves) {
    const lignes = [...new Set(passages.flat().filter((e) => e.fichier === fichier && signature(e) === erreur).map((e) => e.ligne))];
    echec(`✗ erreur de types nouvelle, supabase/functions/${fichier}:${lignes.join(", ")}\n    ${erreur}`);
  }
  // Un fichier illisible n'a pas « corrigé » ses erreurs.
  if (!illisibles && !ecrire) for (const { fichier, erreur } of enPlus(connues, constat)) console.log(`::warning::${fichier} : erreur corrigée, à retirer de la liste (node tests/deno/verifier.mjs --ecrire) : ${erreur.slice(0, 120)}`);
  if (!neuves.length) console.log(`✓ types : aucune erreur nouvelle (${Object.values(constat).flat().length} connues)`);

  // 3. Lint.
  const lint = lancer("lint", "--config", "tests/deno/deno.json", "supabase/functions");
  if (lint.ok) console.log("✓ deno lint : aucun défaut");
  else echec(`✗ deno lint\n${lint.sortie.trim()}`);

  if (ecrire) {
    if (illisibles) throw new Error("plafonds.json n'est pas réécrit : une fonction est illisible");
    fs.writeFileSync(fichierPlafonds, JSON.stringify({ lire: "Erreurs de types déjà là au 02.12.2026, une par une : fichier, puis code TypeScript et message. La liste ne peut que raccourcir (cliquet contre la base). Voir tests/deno/verifier.mjs.", erreurs: constat }, null, 1) + "\n");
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
