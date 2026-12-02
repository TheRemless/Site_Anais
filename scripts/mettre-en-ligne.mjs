#!/usr/bin/env node
// Met en ligne un commit exact de Gestion : sauvegarde, migrations en attente, fonctions changées, gel, journaux, vérification. L'écran reste
// pour la fin et se publie par la fusion. Marche à suivre et cas d'arrêt : docs/gestion/mise-en-ligne.md.
//
//   node scripts/mettre-en-ligne.mjs <commit> --cible preproduction            à blanc : dit ce qui partirait, aucun réseau, rien d'écrit
//   node scripts/mettre-en-ligne.mjs <commit> --cible preproduction --jouer    pour de vrai, une confirmation tapée avant chaque étape
//   node scripts/mettre-en-ligne.mjs <commit> --cible production [--jouer]
//   node scripts/mettre-en-ligne.mjs <commit> --ecran https://…                après la publication : version servie et menus de la démo
//
// Choix à dire exprès : --trous 218-229 (numéros réservés à d'autres PR), --en-retard 236 (plus petite que la dernière jouée),
// --deja-jouee 230,231 (passée à la main), --constater 217=jouee|absente (arrêt au milieu), --sans-preproduction "motif".
// Jamais depuis une CI ni sans terminal : --jouer les refuse, et aucune option ne remplace les confirmations.
// Projets : la production est celui de supabase/config.toml, la préproduction celui de $GESTION_PREPRODUCTION (aucune valeur par défaut).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { createRequire } from "node:module";
import { execFileSync, spawnSync } from "node:child_process";
import { fonctions } from "./deployer-gestion-dependances.mjs";
import { aRedeployer } from "./fonctions-a-redeployer.mjs";
import { lignesDeLaReponse } from "../docs/gestion/sauvegarde/sauvegarde-lib.mjs";
import { FICHIER_SQL, derouler, empreinte, lireJournal, lireNumeros, noter, planFonctions, planMigrations } from "./mise-en-ligne-lib.mjs";

const GEL = "tests/migrations-appliquees.json";
const AVEC_VALEUR = ["--cible", "--trous", "--en-retard", "--deja-jouee", "--constater", "--sans-preproduction", "--ecran"];
const arreter = (m) => { throw new Error(m); };

function lireOptions(args) {
  const o = { commit: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (AVEC_VALEUR.includes(a)) {
      if (i + 1 >= args.length || args[i + 1].startsWith("--")) arreter(`${a} demande une valeur`);
      o[a.slice(2)] = args[++i];
    } else if (a === "--jouer") o.jouer = true;
    else if (a.startsWith("-") || o.commit) arreter(`argument inconnu : ${a}`);
    else o.commit = a;
  }
  if (!/^[0-9a-f]{7,40}$/.test(o.commit || "")) arreter("donnez le commit exact validé (7 caractères au moins), jamais un nom de branche");
  return o;
}

async function principal() {
  const o = lireOptions(process.argv.slice(2));
  const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();
  const racine = git("rev-parse", "--show-toplevel");
  process.chdir(racine);
  const dire = (m) => console.log(m);

  // 1. Le dossier est exactement le commit validé, et ce commit contient ce qui est déjà en ligne.
  const commit = git("rev-parse", "--verify", "--quiet", `${o.commit}^{commit}`);
  if (git("rev-parse", "HEAD") !== commit) arreter(`ce dossier n'est pas sur ${o.commit}. Un worktree à part : git worktree add --detach <dossier> ${o.commit}`);
  if (o.jouer) git("fetch", "--quiet", "origin", "master");
  const salis = git("status", "--porcelain", "--untracked-files=no").split("\n").filter((l) => l && !l.endsWith(` ${GEL}`));
  if (salis.length) arreter(`des fichiers suivis sont modifiés :\n${salis.join("\n")}`);
  const nonSuivis = git("status", "--porcelain", "--", "supabase", "docs/gestion").split("\n").filter((l) => l.startsWith("??"));
  if (nonSuivis.length) arreter(`fichiers absents du commit, qui pourraient partir avec lui :\n${nonSuivis.join("\n")}`);

  if (o.ecran) return verifierEcran(o.ecran, dire);

  if (!["preproduction", "production"].includes(o.cible)) arreter("--cible preproduction ou --cible production");
  const production = o.cible === "production";
  if (spawnSync("git", ["merge-base", "--is-ancestor", "origin/master", commit]).status !== 0) arreter("ce commit ne contient pas origin/master : la mise en ligne retirerait ce qui y est déjà. Reprenez master dans la branche, refaites valider");

  // 2. La cible. Les deux projets ne se confondent jamais.
  const refProduction = (fs.readFileSync("supabase/config.toml", "utf8").match(/^project_id\s*=\s*"([a-z0-9]+)"/m) || [])[1] || arreter("supabase/config.toml : project_id introuvable");
  const refPreproduction = process.env.GESTION_PREPRODUCTION || "";
  if (refPreproduction === refProduction) arreter("GESTION_PREPRODUCTION désigne la production");
  const ref = production ? refProduction : refPreproduction;
  const dossier = process.env.GESTION_JOURNAUX || path.join(os.homedir(), ".gestion");
  const journal = (nom, cible) => path.join(dossier, `${nom}${cible === "production" ? "" : "-preproduction"}.tsv`);
  const chemins = { migrations: journal("migrations", o.cible), deploiements: journal("deploiements", o.cible), gel: path.join(racine, GEL) };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mise-en-ligne-"));
  try {
    // 3. Les fichiers SQL du commit, lus dans git et non dans le dossier.
    execFileSync("tar", ["-x", "-C", tmp], { input: execFileSync("git", ["archive", commit, "docs/gestion"], { maxBuffer: 1 << 29 }) });
    const sql = path.join(tmp, "docs/gestion");
    const fichiers = Object.fromEntries(fs.readdirSync(sql).filter((n) => n === "schema.sql" || /^(migration|retour)-.*\.sql$/.test(n)).map((n) => [n, fs.readFileSync(path.join(sql, n), "utf8")]));
    // Le gel du commit ne peut pas avoir retiré ou changé une ligne de celui de master (même règle que la CI).
    const { hausses } = createRequire(import.meta.url)("../tests/aides-cliquet-base.js");
    const gel = JSON.parse(fs.readFileSync(GEL, "utf8"));
    const ecartsGel = hausses({ migrations: JSON.parse(git("show", `origin/master:${GEL}`)) }, { migrations: gel });
    if (ecartsGel.length) arreter(ecartsGel.join("\n"));

    if (o.constater) {
      const m = o.constater.match(/^(\d+)=(jouee|absente)$/) || arreter("--constater 217=jouee ou --constater 217=absente");
      const lignes = lireJournal("migrations", chemins.migrations).filter((c) => Number(FICHIER_SQL.exec(c[1])[2]) === Number(m[1]));
      const derniere = lignes.at(-1);
      if (!derniere || derniere[2] !== "debut") arreter(`migration ${m[1]} : rien à constater, elle n'est pas restée au milieu`);
      if (!o.jouer) return dire(`À blanc : ${derniere[1]} serait notée « ${m[2]} » sur la ${o.cible}. Ajoutez --jouer.`);
      exigerTerminal();
      if (!(await confirmer(`Vous avez vérifié dans la base que ${derniere[1]} est ${m[2]}.`, `${m[1]} ${m[2]}`))) arreter("rien n'est noté");
      noter("migrations", chemins.migrations, [maintenant(), derniere[1], m[2] === "jouee" ? "ok" : "annulee", derniere[3], derniere[4]]);
      return dire("Noté. Relancez la mise en ligne.");
    }

    // 4. Le plan.
    const migrations = planMigrations({ fichiers, gel, journal: lireJournal("migrations", chemins.migrations), production, trous: lireNumeros(o.trous), enRetard: lireNumeros(o["en-retard"]), dejaJouees: lireNumeros(o["deja-jouee"]) });
    const toutesLesFonctions = fonctions(racine);
    const comparer = (depuis) => {
      try { return aRedeployer(racine, depuis, commit); }
      catch { return null; }
    };
    const planF = planFonctions({ fonctions: toutesLesFonctions, journal: lireJournal("deploiements", chemins.deploiements), comparer });
    dire(`Commit  ${commit.slice(0, 8)} ${git("log", "-1", "--format=%s", commit)}\nCible   ${o.cible}${ref ? ` (${ref.slice(0, 4)}…)` : " (GESTION_PREPRODUCTION n'est pas posée)"}\nJournal ${chemins.deploiements}\n`);
    dire(`Migrations en attente : ${migrations.attente.length || "aucune"}`);
    for (const m of migrations.attente) dire(`  ${m.nom}`);
    for (const m of migrations.dejaJouees) dire(`  ${m.nom} (déclarée déjà jouée, à confirmer par la base)`);
    dire(`Fonctions à déployer : ${planF.aDeployer.length || "aucune"}`);
    for (const x of planF.aDeployer) dire(`  ${x.fonction.padEnd(18)} ${x.depuis ? `depuis ${x.depuis.slice(0, 8)} : ` : ""}${x.raison}`);
    if (planF.retirees.length) dire(`Retirées du dépôt, à supprimer à la main chez Supabase : ${planF.retirees.join(", ")}`);
    dire("");
    if (migrations.erreurs.length) arreter(`rien ne partirait :\n  ${migrations.erreurs.join("\n  ")}`);
    if (!o.jouer) return dire("À blanc : rien n'est parti, rien n'est écrit, la base n'a pas été lue. Ajoutez --jouer pour le faire.");

    // 5. Pour de vrai.
    exigerTerminal();
    if (!ref) arreter("GESTION_PREPRODUCTION n'est pas posée : aucune préproduction à viser");
    if (production && !o["sans-preproduction"]) {
      const faits = planFonctions({ fonctions: toutesLesFonctions, journal: lireJournal("deploiements", journal("deploiements", "preproduction")), comparer });
      const notees = new Map(lireJournal("migrations", journal("migrations", "preproduction")).map((c) => [c[1], c]));
      const manque = migrations.attente.filter((m) => !["ok", "constatee"].includes((notees.get(m.nom) || [])[2]) || notees.get(m.nom)[4] !== empreinte(m.contenu)).map((m) => m.nom);
      if (manque.length || faits.aDeployer.length) arreter(`pas encore passé tel quel par la préproduction : ${[...manque, ...faits.aDeployer.map((x) => x.fonction)].join(", ")}. D'abord --cible preproduction, ou --sans-preproduction "motif"`);
    }
    const qui = os.userInfo().username;
    const bin = process.env.SUPABASE_BIN || "supabase";
    const supabase = (args, options = {}) => {
      const r = spawnSync(bin, args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 300_000, ...options });
      if (r.error) throw new Error(`supabase : ${r.error.message}`);
      if (r.status !== 0) throw new Error(`supabase ${args.slice(0, 2).join(" ")} a échoué (code ${r.status}) : ${(r.stderr || r.stdout || "").replace(/\s+/g, " ").trim().slice(0, 600)}`);
      return r.stdout || "";
    };
    const liste = (sortie) => {
      const debut = sortie.search(/[[{]/);
      const j = debut < 0 ? null : JSON.parse(sortie.slice(debut));
      return Array.isArray(j) ? j : (j && (j.rows || j.functions || j.result)) || arreter("réponse de la CLI Supabase illisible");
    };
    const fait = await derouler(
      { cible: o.cible, commit, migrations, fonctions: planF, fichiers, chemins, toutesLesFonctions, comparer },
      {
        dire, maintenant, qui,
        confirmer: async (question, attendu) => {
          const oui = await confirmer(question, attendu);
          // Le passage outre laisse sa trace avant le premier envoi, au format de deployer-gestion.sh.
          if (oui && production && o["sans-preproduction"] && attendu.startsWith("production ")) noter("deploiements", chemins.deploiements, [maintenant(), "(sans-essai)", commit, qui, o["sans-preproduction"].replace(/\s+/g, " ").trim()]);
          return oui;
        },
        sauvegarder: () => {
          const r = spawnSync(process.execPath, ["docs/gestion/sauvegarde/sauvegarder.mjs", "--force"], { encoding: "utf8", timeout: 900_000 });
          const etat = (String(r.stdout).match(/"statut":"(\w+)"/) || [])[1];
          if (r.status !== 0 || etat !== "ok") throw new Error(`sauvegarde non faite (${etat || `code ${r.status}`}) : rien n'est parti`);
        },
        lireSql: (texte) => {
          const f = path.join(tmp, "lecture.sql");
          fs.writeFileSync(f, texte);
          return lignesDeLaReponse(supabase(["db", "query", `--remote=${ref}`, "--read-only", "-f", f, "-o", "json"]));
        },
        jouerSql: (nom) => void supabase(["db", "query", `--remote=${ref}`, "-f", path.join(sql, nom), "--yes"]),
        deployer: (f) => void supabase(["functions", "deploy", f, `--remote=${ref}`, "--use-api", "--yes"], { stdio: ["ignore", "inherit", "pipe"] }),
        fonctionsEnLigne: () => liste(supabase(["functions", "list", `--remote=${ref}`, "-o", "json"])).filter((x) => String(x.status).toUpperCase() === "ACTIVE").map((x) => x.slug || x.name),
      }
    );
    dire(`\n${o.cible} : ${fait.migrations.length} migration(s), ${fait.fonctions.length} fonction(s), vérifiées.`);
    if (production) dire(`Reste à faire :\n  1. ${fait.gelees.length ? `commiter ${GEL} (gel) sur la branche, avec [skip netlify]` : "rien à geler"}\n  2. fusionner la PR puis publier l'écran\n  3. node scripts/mettre-en-ligne.mjs <commit publié> --ecran <adresse de Gestion>`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const maintenant = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
function exigerTerminal() {
  if (process.env.CI || process.env.GITHUB_ACTIONS) arreter("--jouer ne se lance pas depuis une CI");
  if (!process.stdin.isTTY || !process.stdout.isTTY) arreter("--jouer demande un terminal : les confirmations se tapent, aucune option ne les remplace");
}
async function confirmer(question, attendu) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(`\n${question}\nTapez « ${attendu} » pour continuer : `)).trim() === attendu;
  } finally {
    rl.close();
  }
}

// Après la publication : la version servie est celle de ce commit, et les menus de la démo en ligne s'ouvrent dans un vrai navigateur.
async function verifierEcran(adresse, dire) {
  const url = new URL(adresse);
  if (url.protocol !== "https:") arreter("--ecran demande une adresse https");
  const { SITE, toutConstruire } = await import("../tests/navigateur/construire.mjs");
  await toutConstruire();
  const attendue = JSON.parse(fs.readFileSync(path.join(SITE, "gestion/version.json"), "utf8")).version;
  const r = await fetch(new URL("/gestion/version.json", url), { cache: "no-store" });
  const servie = r.ok ? (await r.json()).version : `réponse ${r.status}`;
  if (servie !== attendue) arreter(`écran : version servie ${servie}, attendue ${attendue}. La publication n'est pas finie, ou ce n'est pas ce commit`);
  dire(`écran : version ${servie}, celle du commit`);
  const essai = spawnSync("npx", ["playwright", "test", "menus"], { cwd: "tests/navigateur", stdio: "inherit", env: { ...process.env, GESTION_EN_LIGNE: url.origin } });
  if (essai.status !== 0) arreter("la démo en ligne a un défaut (voir ci-dessus)");
  dire("démo en ligne : chaque menu s'ouvre");
}

principal().catch((err) => {
  console.error(`\nmettre-en-ligne : ${err.message}`);
  process.exit(1);
});
