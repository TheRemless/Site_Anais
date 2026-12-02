#!/usr/bin/env node
// Met en ligne un commit exact de Gestion : sauvegarde, migrations en attente, fonctions changées, gel, journaux, vérification. L'écran reste
// pour la fin et se publie par la fusion. Marche à suivre et cas d'arrêt : docs/gestion/mise-en-ligne.md.
//
//   node scripts/mettre-en-ligne.mjs <commit> --cible preproduction            à blanc : dit ce qui partirait, aucun réseau, rien d'écrit
//   node scripts/mettre-en-ligne.mjs <commit> --cible preproduction --jouer    pour de vrai, une confirmation tapée avant chaque étape
//   node scripts/mettre-en-ligne.mjs <commit> --cible production [--jouer]
//   node scripts/mettre-en-ligne.mjs <commit> --ecran https://…                après la publication : version servie et menus de la démo
//
//   … --lire      à blanc, mais lit le registre de la base visée (lecture seule) : le plan exact
//
// Choix à dire exprès : --trous 218-229 (numéros réservés à d'autres PR), --en-retard 236 (plus petite que la dernière jouée),
// --deja-jouee 230,231 (passée à la main), --annulee 22 (retour joué à la main), --liberer-verrou, --sans-preproduction "motif".
// Jamais depuis une CI ni sans terminal : --jouer les refuse, et aucune option ne remplace les phrases à taper. C'est un garde-fou contre
// l'erreur, pas contre un programme qui piloterait un terminal.
// Projets : la production est celui de supabase/config.toml, la préproduction celui de $GESTION_PREPRODUCTION (aucune valeur par défaut).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fonctions } from "./deployer-gestion-dependances.mjs";
import { aRedeployer } from "./fonctions-a-redeployer.mjs";
import { lignesDeLaReponse } from "../docs/gestion/sauvegarde/sauvegarde-lib.mjs";
import { SQL, derouler, empreinte, geler, lireJournal, lireNumeros, lireRegistre, noter, noterAnnulation, planFonctions, planMigrations } from "./mise-en-ligne-lib.mjs";

const GEL = "tests/migrations-appliquees.json";
const AVEC_VALEUR = ["--cible", "--trous", "--en-retard", "--deja-jouee", "--annulee", "--sans-preproduction", "--ecran"];
const SEULS = ["--jouer", "--lire", "--liberer-verrou"];
const arreter = (m) => { throw new Error(m); };

function lireOptions(args) {
  const o = { commit: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (AVEC_VALEUR.includes(a)) {
      if (i + 1 >= args.length || args[i + 1].startsWith("--") || !args[i + 1].trim()) arreter(`${a} demande une valeur`);
      o[a.slice(2)] = args[++i].replace(/\s+/g, " ").trim();
    } else if (SEULS.includes(a)) o[a.slice(2)] = true;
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

  // 1. Ce script et ce dossier sont exactement le commit validé. Ce qui part vient ensuite de git, jamais du dossier.
  if (path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))) !== path.join(fs.realpathSync(racine), "scripts")) arreter("ce script vient d'un autre dossier que le dépôt courant : lancez celui du commit, node scripts/mettre-en-ligne.mjs");
  const commit = git("rev-parse", "--verify", "--quiet", `${o.commit}^{commit}`);
  if (git("rev-parse", "HEAD") !== commit) arreter(`ce dossier n'est pas sur ${o.commit}. Un worktree à part : git worktree add --detach <dossier> ${o.commit}`);
  // Seul le gel que cette commande écrit peut être en attente de commit : il est relu dans le commit, pas ici.
  const salis = git("status", "--porcelain", "--untracked-files=no").split("\n").filter((l) => l && !l.endsWith(` ${GEL}`));
  if (salis.length) arreter(`des fichiers suivis sont modifiés :\n${salis.join("\n")}`);

  if (o.ecran) return verifierEcran(o.ecran, dire);
  if (!["preproduction", "production"].includes(o.cible)) arreter("--cible preproduction ou --cible production");
  const production = o.cible === "production";
  const contientMaster = () => {
    if (spawnSync("git", ["merge-base", "--is-ancestor", "origin/master", commit]).status !== 0) arreter("ce commit ne contient pas origin/master : la mise en ligne retirerait ce qui y est déjà. Reprenez master dans la branche, refaites valider");
  };
  const encoreValide = () => (git("fetch", "--quiet", "origin", "master"), contientMaster());
  if (o.jouer) encoreValide();
  else contientMaster();

  // 2. La cible. Les deux projets ne se confondent jamais.
  const refProduction = (git("show", `${commit}:supabase/config.toml`).match(/^project_id\s*=\s*"([a-z0-9]+)"/m) || [])[1] || arreter("supabase/config.toml : project_id introuvable");
  const refPreproduction = process.env.GESTION_PREPRODUCTION || "";
  if (refPreproduction === refProduction) arreter("GESTION_PREPRODUCTION désigne la production");
  const ref = production ? refProduction : refPreproduction;
  if (!ref && (o.jouer || o.lire)) arreter("GESTION_PREPRODUCTION n'est pas posée : aucune préproduction à viser");
  const journaux = process.env.GESTION_JOURNAUX || path.join(os.homedir(), ".gestion");
  const cheminDe = (cible) => path.join(journaux, cible === "production" ? "deploiements.tsv" : "deploiements-preproduction.tsv");
  const cheminJournal = cheminDe(o.cible);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mise-en-ligne-"));
  const nettoyer = () => fs.rmSync(tmp, { recursive: true, force: true });
  process.on("exit", nettoyer);
  try {
    // 3. SQL, fonctions et script de sauvegarde extraits du commit : une édition du dossier pendant une confirmation n'y change rien.
    const source = path.join(tmp, "source");
    fs.mkdirSync(source);
    execFileSync("tar", ["-x", "-C", source], { input: execFileSync("git", ["archive", commit, "docs/gestion", "supabase"], { maxBuffer: 1 << 29 }) });
    const sql = path.join(source, "docs/gestion");
    const fichiers = Object.fromEntries(fs.readdirSync(sql).filter((n) => n === "schema.sql" || /^(migration|retour)-.*\.sql$/.test(n)).map((n) => [n, fs.readFileSync(path.join(sql, n), "utf8")]));
    const gel = JSON.parse(git("show", `${commit}:${GEL}`));
    const gelMaster = JSON.parse(git("show", `origin/master:${GEL}`));
    // Le gel du commit ne peut pas avoir retiré ou changé une ligne de celui de master (même règle que la CI).
    const { hausses } = createRequire(import.meta.url)("../tests/aides-cliquet-base.js");
    const ecartsGel = hausses({ migrations: gelMaster }, { migrations: gel });
    if (ecartsGel.length) arreter(ecartsGel.join("\n"));

    const toutesLesFonctions = fonctions(source);
    const comparer = (depuis) => {
      try { return aRedeployer(racine, depuis, commit); }
      catch { return null; }
    };
    const fairePlan = (registre, cible = o.cible) => ({
      fichiers,
      migrations: planMigrations({ fichiers, gel, gelMaster, registre, production: cible === "production", trous: lireNumeros(o.trous), enRetard: lireNumeros(o["en-retard"]), dejaJouees: lireNumeros(o["deja-jouee"]) }),
      fonctions: planFonctions({ fonctions: toutesLesFonctions, journal: lireJournal(cheminDe(cible)), comparer }),
    });

    // 4. La CLI Supabase, sur un projet donné. Aucun shell : chaque commande est un tableau d'arguments.
    const supabase = (args, options = {}) => {
      const r = spawnSync(process.env.SUPABASE_BIN || "supabase", args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 300_000, ...options });
      if (r.error) throw new Error(r.error.code === "ETIMEDOUT" ? "la CLI Supabase n'a pas répondu en cinq minutes" : `supabase : ${r.error.message}`);
      if (r.status !== 0) throw new Error(`supabase ${args.slice(0, 2).join(" ")} a échoué (code ${r.status}) : ${(r.stderr || r.stdout || "").replace(/\s+/g, " ").trim().slice(0, 600)}`);
      return r.stdout || "";
    };
    const passer = (texte, ...plus) => {
      const f = path.join(tmp, "requete.sql");
      fs.writeFileSync(f, texte, { mode: 0o600 });
      return supabase(["db", "query", ...plus, "-f", f, "-o", "json", "--workdir", source]);
    };
    const lireSur = (projet) => async (texte) => lignesDeLaReponse(passer(texte, `--remote=${projet}`, "--read-only"));
    const qui = `${os.userInfo().username}@${os.hostname().split(".")[0]}`.replace(/\s+/g, "-");
    const outils = {
      dire, maintenant, qui, encoreValide,
      jeton: randomUUID,
      confirmer,
      lireSql: lireSur(ref),
      ecrireSql: async (texte) => void passer(texte, `--remote=${ref}`, "--yes"),
      sauvegarder: async () => {
        const nom = `gestion-avant-${maintenant().replace(/:/g, "")}-${commit.slice(0, 8)}.gsb`;
        const r = spawnSync(process.execPath, [path.join(sql, "sauvegarde/sauvegarder.mjs"), "--avant", nom], { encoding: "utf8", timeout: 900_000, env: { ...process.env, GESTION_PROJET: ref } });
        const etat = String(r.stdout || "").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x && x.statut);
        if (r.status !== 0 || !etat || etat.statut !== "ok") throw new Error(`sauvegarde non faite (${(etat && (etat.erreur || etat.statut)) || `code ${r.status}`}) : rien n'est parti`);
        if (etat.projet !== ref || etat.nom !== nom) throw new Error("la sauvegarde faite n'est pas celle du projet visé : rien n'est parti");
        return `${nom}, ${etat.lignes} lignes`;
      },
      deployer: async (f) => void supabase(["functions", "deploy", f, `--remote=${ref}`, "--use-api", "--yes", "--workdir", source], { stdio: ["ignore", "inherit", "pipe"] }),
      fonctionsEnLigne: async () => {
        const sortie = supabase(["functions", "list", `--remote=${ref}`, "-o", "json"]);
        const debut = sortie.search(/[[{]/);
        const j = debut < 0 ? null : JSON.parse(sortie.slice(debut));
        const liste = Array.isArray(j) ? j : (j && (j.functions || j.result)) || arreter("functions list : réponse illisible");
        return liste.filter((x) => String(x.status).toUpperCase() === "ACTIVE").map((x) => x.slug || x.name);
      },
    };

    if (o["liberer-verrou"]) {
      const [v] = (await outils.lireSql(SQL.pret))[0]?.pret ? await outils.lireSql(SQL.verrou) : [];
      if (!v) return dire("Aucun verrou posé.");
      dire(`Verrou : ${v.qui}, commit ${v.commit.slice(0, 8)}, depuis ${v.depuis}`);
      if (!o.jouer) return dire("À blanc : ajoutez --jouer pour le retirer.");
      exigerTerminal();
      const [{ n = 0 } = {}] = await outils.lireSql(SQL.enCours(v.jeton));
      if (n > 0) arreter("cette mise en ligne exécute encore une migration dans la base : le verrou reste");
      if (!(await confirmer("Cette mise en ligne est bien abandonnée.", `liberer ${v.commit.slice(0, 8)}`))) arreter("le verrou reste");
      await outils.ecrireSql(SQL.rendre(v.jeton));
      return dire("Verrou retiré.");
    }
    if (o.annulee) {
      const nom = Object.keys(fichiers).find((n) => n.startsWith(`migration-${o.annulee}-`)) || arreter(`--annulee ${o.annulee} : aucune migration de ce numéro`);
      if (!o.jouer) return dire(`À blanc : ${nom} serait notée annulée sur la ${o.cible}, après lecture de la base. Ajoutez --jouer.`);
      exigerTerminal();
      await noterAnnulation({ m: { numero: Number(o.annulee), nom, contenu: fichiers[nom] }, fichiers, cible: o.cible, commit }, outils);
      return dire(`${nom} : notée annulée. Elle est de nouveau en attente. Son fichier reste gelé : si c'est lui qui était faux, la correction est une nouvelle migration.`);
    }

    // 5. Le plan.
    const registre = o.jouer || o.lire ? await lireRegistre(outils.lireSql) : null;
    const { migrations, fonctions: planF } = fairePlan(registre);
    const fetchLe = (() => { try { return fs.statSync(path.join(git("rev-parse", "--git-common-dir"), "FETCH_HEAD")).mtime.toISOString().slice(0, 16).replace("T", " "); } catch { return "date inconnue"; } })();
    dire(`Commit  ${commit.slice(0, 8)} ${git("log", "-1", "--format=%s", commit)}\nCible   ${o.cible}${ref ? ` (${ref.slice(0, 4)}…)` : " (GESTION_PREPRODUCTION n'est pas posée)"}\nMaster  ${git("rev-parse", "--short=8", "origin/master")}${o.jouer ? "" : `, lu le ${fetchLe} UTC (git fetch pour le rafraîchir)`}\nBase    ${registre ? `${registre.length} migration(s) à son registre` : "pas lue (--lire pour le plan exact)"}\nJournal ${cheminJournal}\n`);
    dire(`Migrations en attente : ${migrations.attente.length || "aucune"}`);
    for (const m of migrations.attente) dire(`  ${m.nom}`);
    for (const m of migrations.dejaJouees) dire(`  ${m.nom} (déclarée déjà jouée, à confirmer par la base)`);
    if (migrations.aGeler.length) dire(`Au registre de la base, à geler : ${migrations.aGeler.map((m) => m.numero).join(", ")}`);
    dire(`Fonctions à déployer : ${planF.aDeployer.length || "aucune"}`);
    for (const x of planF.aDeployer) dire(`  ${x.fonction.padEnd(18)} ${x.depuis ? `depuis ${x.depuis.slice(0, 8)} : ` : ""}${x.raison}`);
    if (planF.retirees.length) dire(`Retirées du dépôt, à supprimer à la main chez Supabase : ${planF.retirees.join(", ")}`);
    dire("");
    if (migrations.erreurs.length) arreter(`rien ne partirait :\n  ${migrations.erreurs.join("\n  ")}`);
    if (!o.jouer) return dire(`À blanc : rien n'est parti, rien n'est écrit${o.lire ? "" : ", la base n'a pas été lue"}. Ajoutez --jouer pour le faire.`);

    // 6. Pour de vrai.
    exigerTerminal();
    if (production) {
      exigerCiVerte(commit, dire);
      if (!o["sans-preproduction"]) {
        if (!refPreproduction) arreter('aucune préproduction connue (GESTION_PREPRODUCTION). Pour s\'en passer : --sans-preproduction "motif"');
        const faites = new Map((await lireRegistre(lireSur(refPreproduction))).filter((r) => !r.annulee).map((r) => [Number(r.numero), r.empreinte]));
        const manque = [...migrations.attente.filter((m) => faites.get(m.numero) !== empreinte(m.contenu)).map((m) => m.nom), ...fairePlan(null, "preproduction").fonctions.aDeployer.map((x) => x.fonction)];
        if (manque.length) arreter(`pas encore passé tel quel par la préproduction : ${manque.join(", ")}. D'abord --cible preproduction, ou --sans-preproduction "motif"`);
      }
    }
    // Le passage outre laisse sa trace avant le premier envoi, au format de deployer-gestion.sh.
    const sauvegarder = outils.sauvegarder;
    outils.sauvegarder = async () => {
      const r = await sauvegarder();
      if (o["sans-preproduction"]) noter(cheminJournal, [maintenant(), "(sans-essai)", commit, qui, o["sans-preproduction"]]);
      return r;
    };
    const ecrireGel = (jouees) => fs.writeFileSync(path.join(racine, GEL), JSON.stringify(geler(gel, { jouees, fichiers, commit, date: maintenant() }), null, 1) + "\n");
    const fait = await derouler({ cible: o.cible, commit, fairePlan, cheminJournal, ecrireGel, toutesLesFonctions, comparer }, outils);
    dire(`\n${o.cible} : ${fait.migrations.length} migration(s), ${fait.fonctions.length} fonction(s), vérifiées.`);
    if (production) dire(`Reste à faire :\n  1. ${fait.gelees.length ? `commiter ${GEL} (gel de ${fait.gelees.join(", ")}) sur la branche, avec [skip netlify]` : "rien à geler"}\n  2. fusionner la PR puis publier l'écran (docs/gestion/exploitation.md, étape 7)\n  3. node scripts/mettre-en-ligne.mjs <commit publié> --ecran <adresse de Gestion>`);
  } finally {
    process.off("exit", nettoyer);
    nettoyer();
  }
}

// « Validé » : le commit est poussé, et chaque contrôle de la CI sur CE commit est vert, le job « test » compris.
function exigerCiVerte(commit, dire) {
  const r = spawnSync(process.env.GH_BIN || "gh", ["api", `repos/{owner}/{repo}/commits/${commit}/check-runs?per_page=100`, "--jq", "[.check_runs[] | {nom: .name, fini: (.status == \"completed\"), issue: .conclusion}]"], { encoding: "utf8", timeout: 60_000 });
  if (r.error || r.status !== 0) arreter(`CI de ${commit.slice(0, 8)} illisible : commit pas poussé, ou gh indisponible (${(r.stderr || (r.error && r.error.message) || "").trim().slice(0, 200)})`);
  const liste = JSON.parse(r.stdout || "[]");
  const mauvais = liste.filter((x) => !x.fini || !["success", "skipped", "neutral"].includes(x.issue)).map((x) => `${x.nom} (${x.fini ? x.issue : "en cours"})`);
  if (mauvais.length) arreter(`CI de ${commit.slice(0, 8)} pas verte : ${mauvais.join(", ")}`);
  if (!liste.some((x) => x.nom === "test" && x.issue === "success")) arreter(`le job « test » n'a pas tourné sur ${commit.slice(0, 8)} : ce commit n'est pas validé`);
  dire(`CI      verte sur ce commit (${liste.length} contrôles)\n`);
}

const maintenant = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
function exigerTerminal() {
  if (process.env.CI || process.env.GITHUB_ACTIONS) arreter("--jouer ne se lance pas depuis une CI");
  if (!process.stdin.isTTY || !process.stdout.isTTY) arreter("--jouer demande un terminal : les confirmations se tapent, aucune option ne les remplace");
}
// Ctrl-C et Ctrl-D valent un refus : le déroulé se termine et rend son verrou.
function confirmer(question, attendu) {
  return new Promise((finir) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on("close", () => finir(false));
    rl.question(`\n${question}\nTapez « ${attendu} » pour continuer : `, (reponse) => (finir(reponse.trim() === attendu), rl.close()));
  });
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
