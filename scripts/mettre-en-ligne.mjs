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
// --deja-jouee 230,231@1234abcd (passée à la main, depuis ce commit), --annulee 22 (retour joué à la main : elle est alors ignorée), --rejouer 22 (la rejouer quand même, ou
// jouer une migration gelée à tort), --retires-depuis 44 (ses objets ont été retirés à la main depuis), --liberer-verrou, --sans-preproduction "motif".
// --geler [--jouer] : refait tests/migrations-appliquees.json depuis le registre de la base (lecture seule), après un conflit de fusion.
// --amorcer : registre vide, première mise en ligne sur cette base ou base restaurée. Sans elle la production est refusée.
// --monter : une préproduction neuve et vide, schema.sql, la 257 puis toutes les migrations.
// --creer-accord : une fois par Mac, par le propriétaire, crée la clé de son empreinte digitale et donne la clé publique à committer.
// Jamais depuis une CI ni sans terminal. Les phrases à taper évitent une erreur, elles n'arrêtent pas un agent qui pilote un terminal. La signature du
// propriétaire par son empreinte digitale est prête et ÉTEINTE : mise-en-ligne-reglages.json, « accord_du_proprietaire ». Ce qui reste contournable est écrit dans docs/gestion/mise-en-ligne.md.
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
import { PREUVES, REGISTRE, SANS_REGISTRE, SQL, accordValable, REGISTRE_VIDE, derouler, empreinte, etatEnBase, gelDepuisRegistre, geler, lireDejaJouees, lireJournal, lireNumeros, lireRegistre, messageAccord, noter, noterAnnulation, planFonctions, planMigrations, sansAccord } from "./mise-en-ligne-lib.mjs";

const GEL = "tests/migrations-appliquees.json";
const REGLAGES = "docs/gestion/mise-en-ligne-reglages.json";
const CLES = "docs/gestion/accord-mise-en-ligne.pem";
const AVEC_VALEUR = ["--cible", "--trous", "--en-retard", "--deja-jouee", "--annulee", "--rejouer", "--retires-depuis", "--sans-preproduction", "--ecran"];
const SEULS = ["--jouer", "--lire", "--liberer-verrou", "--geler", "--creer-accord", "--monter", "--amorcer"];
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

// Les programmes externes par leur chemin, jamais par le PATH ni par une variable (R444-35, R444-38). Un essai les donne en argument.
const DOSSIERS = ["/opt/homebrew/bin", "/usr/local/bin"];
const installe = (nom) => DOSSIERS.map((d) => path.join(d, nom)).find((f) => fs.existsSync(f)) || arreter(`${nom} introuvable dans ${DOSSIERS.join(" ni ")} (brew install ${nom === "gh" ? "gh" : "supabase/tap/supabase"})`);

export async function principal({ programme = installe } = {}) {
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
  const dossierLocal = process.env.GESTION_JOURNAUX || path.join(os.homedir(), ".gestion");
  const cleLocale = path.join(dossierLocal, "accord.cle");
  const swift = (args, entree) => spawnSync("/usr/bin/swift", [path.join(racine, "scripts/accord-mise-en-ligne.swift"), ...args], { encoding: "utf8", input: entree, timeout: 300_000 });
  if (o["creer-accord"]) {
    exigerTerminal();
    fs.mkdirSync(dossierLocal, { recursive: true });
    const r = swift(["creer", cleLocale]);
    if (r.status !== 0) arreter((r.stderr || "clé non créée").trim());
    return dire(`Clé créée dans ce Mac (${cleLocale}, inutile sans votre doigt). À ajouter à ${CLES} dans une PR que vous relisez et fusionnez vous-même :\n\n${r.stdout.trim()}`);
  }
  if (!["preproduction", "production"].includes(o.cible)) arreter("--cible preproduction ou --cible production");
  const production = o.cible === "production";
  const contientMaster = () => {
    if (spawnSync("git", ["merge-base", "--is-ancestor", "origin/master", commit]).status !== 0) arreter("ce commit ne contient pas origin/master : la mise en ligne retirerait ce qui y est déjà. Reprenez master dans la branche, refaites valider");
  };
  // Toutes les branches distantes : elles disent aussi si le commit est poussé.
  const encoreValide = () => {
    git("fetch", "--quiet", "origin");
    contientMaster();
    if (!git("branch", "-r", "--contains", commit)) arreter(`${commit.slice(0, 8)} n'est pas poussé : personne n'a pu le relire`);
  };
  if (o.jouer) encoreValide();
  else contientMaster();

  // 2. La cible. Les deux projets ne se confondent jamais.
  const refProduction = (git("show", `${commit}:supabase/config.toml`).match(/^project_id\s*=\s*"([a-z0-9]+)"/m) || [])[1] || arreter("supabase/config.toml : project_id introuvable");
  const refPreproduction = process.env.GESTION_PREPRODUCTION || "";
  if (refPreproduction === refProduction) arreter("GESTION_PREPRODUCTION désigne la production");
  const ref = production ? refProduction : refPreproduction;
  if (!ref && (o.jouer || o.lire)) arreter("GESTION_PREPRODUCTION n'est pas posée : aucune préproduction à viser");
  const cheminDe = (cible) => path.join(dossierLocal, cible === "production" ? "deploiements.tsv" : "deploiements-preproduction.tsv");
  const cheminJournal = cheminDe(o.cible);
  // Chemin réel : sur un Mac, le dossier temporaire passe par un lien (/var vers /private/var), et un script lancé par un lien peut se taire (R444-31).
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mise-en-ligne-")));
  const nettoyer = () => fs.rmSync(tmp, { recursive: true, force: true });
  process.on("exit", nettoyer);
  // Un seul --jouer à la fois sur ce poste, avant même de parler à la base.
  const poste = o.jouer ? verrouDuPoste(path.join(dossierLocal, `mise-en-ligne-${o.cible}.verrou`), dire) : null;
  try {
    // 3. SQL, fonctions et script de sauvegarde extraits du commit : une édition du dossier pendant une confirmation n'y change rien.
    const source = path.join(tmp, "source");
    fs.mkdirSync(source);
    execFileSync("tar", ["-x", "-C", source], { input: execFileSync("git", ["archive", commit, "docs/gestion", "supabase"], { maxBuffer: 1 << 29 }) });
    const sql = path.join(source, "docs/gestion");
    const fichiers = Object.fromEntries(fs.readdirSync(sql).filter((n) => n === "schema.sql" || n === PREUVES || /^(migration|retour)-.*\.sql$/.test(n)).map((n) => [n, fs.readFileSync(path.join(sql, n), "utf8")]));
    const lireGel = (ou, facultatif = false) => {
      try { return JSON.parse(git("show", `${ou}:${GEL}`)); }
      catch { return facultatif ? null : arreter(`${GEL} est illisible dans ${ou.slice(0, 13)} (marqueurs de conflit ?). --geler le refait depuis la base`); }
    };
    const gelMaster = lireGel("origin/master", o.geler);
    const gel = o.geler ? gelMaster : lireGel(commit);
    // Le gel du commit ne peut pas avoir retiré ou changé une ligne de celui de master (même règle que la CI).
    const { hausses } = createRequire(import.meta.url)("../tests/aides-cliquet-base.js");
    const ecartsGel = o.geler ? [] : hausses({ migrations: gelMaster }, { migrations: gel });
    if (ecartsGel.length) arreter(ecartsGel.join("\n"));

    const toutesLesFonctions = fonctions(source);
    const comparer = (depuis) => {
      try { return aRedeployer(racine, depuis, commit); }
      catch { return null; }
    };
    // Le fichier tel qu'il était dans le commit dit joué, comparé à celui d'aujourd'hui.
    const dejaJouees = new Map([...lireDejaJouees(o["deja-jouee"])].map(([n, c]) => {
      const nom = Object.keys(fichiers).find((x) => x.startsWith(`migration-${n}-`));
      try { return [n, execFileSync("git", ["show", `${c}:docs/gestion/${nom}`], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] })]; }
      catch { return [n, null]; }
    }));
    const fairePlan = (registre, cible = o.cible) => ({
      fichiers,
      migrations: planMigrations({ fichiers, gel, gelMaster, registre, production: cible === "production", trous: lireNumeros(o.trous), enRetard: lireNumeros(o["en-retard"]), dejaJouees, rejouer: lireNumeros(o.rejouer), retiresDepuis: lireNumeros(o["retires-depuis"]), monter: !!o.monter }),
      fonctions: planFonctions({ fonctions: toutesLesFonctions, journal: lireJournal(cheminDe(cible)), comparer }),
    });

    // 4. La CLI Supabase, sur un projet donné. Aucun shell : chaque commande est un tableau d'arguments.
    const supabase = (args, options = {}) => {
      const r = spawnSync(programme("supabase"), args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 300_000, ...options });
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
      orphelin: poste ? poste.orphelin : null,
      verrouPris: (jeton) => poste && poste.tenir(jeton),
      verrouRendu: (rendu) => poste && rendu && poste.lacher(),
      // En production, l'empreinte digitale du propriétaire. La clé publique est celle de master : le commit mis en ligne ne choisit pas qui l'approuve.
      accorder: async ({ commit: c, jeton, geste }) => {
        if (!production || reglages().accord_du_proprietaire === "eteint") return null;
        const cles = clesDeMaster();
        if (!cles) arreter(`aucune clé d'accord sur master (${CLES}). Une fois, par le propriétaire : node scripts/mettre-en-ligne.mjs ${o.commit} --creer-accord`);
        if (!fs.existsSync(cleLocale)) arreter(`ce Mac n'a pas de clé d'accord (${cleLocale}) : --creer-accord, puis sa clé publique sur master`);
        const message = messageAccord({ cible: o.cible, projet: ref, commit: c, jeton, geste });
        dire(`\nAccord du propriétaire, par son empreinte digitale :\n${message.replace(/^/gm, "  ")}`);
        const r = swift(["signer", cleLocale, `mettre Gestion en production, commit ${c.slice(0, 8)} (${geste})`.slice(0, 300)], message);
        const accord = { message, signature: (r.stdout || "").trim() };
        if (r.status !== 0 || !accordValable(cles, accord)) arreter(`accord non donné : ${(r.stderr || "signature inconnue de master").trim()}. Rien n'est parti`);
        return accord;
      },
      verifierSauvegarde: async (nom) => {
        const r = spawnSync(process.execPath, [path.join(sql, "sauvegarde/sauvegarder.mjs"), "--verifier", nom], { encoding: "utf8", timeout: 300_000, env: { ...process.env, GESTION_PROJET: ref, SUPABASE_BIN: programme("supabase") } });
        try { return r.status === 0 && JSON.parse(r.stdout).projet === ref; }
        catch { return false; }
      },
      lireSql: lireSur(ref),
      ecrireSql: async (texte) => void passer(texte, `--remote=${ref}`, "--yes"),
      sauvegarder: async () => {
        const nom = `gestion-avant-${maintenant().replace(/:/g, "")}-${commit.slice(0, 8)}.gsb`;
        const r = spawnSync(process.execPath, [path.join(sql, "sauvegarde/sauvegarder.mjs"), "--avant", nom], { encoding: "utf8", timeout: 900_000, env: { ...process.env, GESTION_PROJET: ref, SUPABASE_BIN: programme("supabase") } });
        const etat = String(r.stdout || "").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x && x.statut);
        if (r.status !== 0 || !etat || etat.statut !== "ok") throw new Error(`sauvegarde non faite (${(etat && (etat.erreur || etat.statut)) || `code ${r.status}, ${`${r.stdout || ""} ${r.stderr || ""}`.replace(/\s+/g, " ").trim().slice(0, 300) || "le script n'a rien répondu"}`}) : rien n'est parti`);
        if (etat.projet !== ref || etat.nom !== nom) throw new Error("la sauvegarde faite n'est pas celle du projet visé : rien n'est parti");
        return nom;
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

    // Les réglages de master : le commit mis en ligne ne choisit pas ce qui l'approuve. Avant leur première fusion, ceux du commit.
    const reglages = () => {
      let texte;
      try { texte = git("show", `origin/master:${REGLAGES}`); } catch { texte = git("show", `${commit}:${REGLAGES}`); }
      const r = JSON.parse(texte);
      return ["eteint", "empreinte"].includes(r.accord_du_proprietaire) ? r : arreter(`${REGLAGES} : accord_du_proprietaire « ${r.accord_du_proprietaire} » inconnu (eteint ou empreinte)`);
    };
    const nom257 = Object.keys(fichiers).find((n) => n.startsWith(`migration-${REGISTRE}-`)) || arreter(`migration ${REGISTRE} absente de ce commit`);
    const commentJouerLeRegistre = () => `${SANS_REGISTRE}. Une fois par base, avant la première mise en ligne par cette commande, au choix :
  - Supabase, SQL Editor : coller docs/gestion/${nom257} du commit ${commit.slice(0, 8)}, Run ;
  - ou : supabase db query --remote=${ref} -f docs/gestion/${nom257}
Elle ne dépend d'aucune autre et se rejoue sans effet. Relancez ensuite : la commande la trouvera et l'inscrira elle-même au registre.${production ? "" : " Base neuve et vide : --monter le fait."}`;
    // Une préproduction neuve : rien dans public. schema.sql puis la 257, chacun dans sa transaction ; la suite est la mise en ligne ordinaire.
    const monter = async () => {
      const [{ n, pret }] = await outils.lireSql("select count(*)::int as n, to_regclass('mise_en_ligne.registre') is not null as pret from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm');");
      // Reprendre seulement un montage commencé par cette commande : il a laissé sa marque avec schema.sql, dans la même transaction (R444-32).
      if (pret && (await outils.lireSql(SQL.registre)).some((r) => r.origine === "montage")) return dire("Montage déjà commencé : il reprend où le registre s'est arrêté.");
      if (n > 0) arreter(`--monter : cette base a déjà ${n} table(s) ou vue(s) dans public, ce n'est pas une préproduction neuve`);
      if (!(await confirmer(`Monter la préproduction ${ref.slice(0, 4)}… depuis zéro : schema.sql, la ${REGISTRE}, puis toutes les migrations.`, `monter ${commit.slice(0, 8)}`))) arreter("rien n'est monté");
      await outils.ecrireSql(`begin;\n${fichiers["schema.sql"]}\n${fichiers[nom257].replace(/^(?:begin|commit);$/gim, "")}\n${SQL.semer({ migrations: [{ numero: REGISTRE, nom: nom257, contenu: fichiers[nom257] }], commit, qui, origine: "montage" })}\ncommit;\n`);
      dire("schema.sql et la 257 : passés");
    };
    const clesDeMaster = () => { try { return git("show", `origin/master:${CLES}`); } catch { return ""; } };
    if (o.geler) {
      if (!production) arreter("--geler : le gel ne parle que de la production");
      const r = gelDepuisRegistre({ gelMaster, registre: await lireRegistre(outils.lireSql), fichiers, commit, date: maintenant() });
      if (o.jouer) fs.writeFileSync(path.join(racine, GEL), JSON.stringify(r.gel, null, 1) + "\n");
      return dire(`${GEL} ${o.jouer ? "refait" : "serait refait"} depuis le registre de la base${gelMaster ? "" : " (celui de master est illisible)"} : ${r.gel.numeros.length} migrations, ${r.ajoutees.length && gelMaster ? `${r.ajoutees.join(", ")} de plus que master` : "aucune retirée"}. ${o.jouer ? "À commiter." : "À blanc : rien n'est écrit, ajoutez --jouer."}`);
    }
    if (o["liberer-verrou"]) {
      if (!(await outils.lireSql(SQL.pret))[0]?.pret) arreter(commentJouerLeRegistre());
      const [v] = await outils.lireSql(SQL.verrou);
      if (!v) return dire("Aucun verrou posé.");
      dire(`Verrou : ${v.qui}, commit ${v.commit.slice(0, 8)}, depuis ${v.depuis}`);
      if (!o.jouer) return dire("À blanc : ajoutez --jouer pour le retirer.");
      exigerTerminal();
      const [{ n = 0, caches = 0 } = {}] = await outils.lireSql(SQL.enCours(v.jeton));
      if (n > 0) arreter("cette mise en ligne exécute encore une migration dans la base : le verrou reste");
      const doute = caches > 0 ? " Je n'ai PAS le droit de voir si sa migration tourne encore : vérifiez dans Supabase, Database, Query Performance ou pg_stat_activity." : "";
      if (!(await confirmer(`Cette mise en ligne est bien abandonnée.${doute}`, `liberer ${doute ? "sans voir " : ""}${v.commit.slice(0, 8)}`))) arreter("le verrou reste");
      await outils.accorder({ commit, jeton: v.jeton, geste: "libérer le verrou" });
      await outils.ecrireSql(SQL.rendre(v.jeton));
      return dire("Verrou retiré.");
    }
    if (o.annulee) {
      const nom = Object.keys(fichiers).find((n) => n.startsWith(`migration-${o.annulee}-`)) || arreter(`--annulee ${o.annulee} : aucune migration de ce numéro`);
      if (!o.jouer) return dire(`À blanc : ${nom} serait notée annulée sur la ${o.cible}, après lecture de la base. Ajoutez --jouer.`);
      exigerTerminal();
      await noterAnnulation({ m: { numero: Number(o.annulee), nom, contenu: fichiers[nom] }, fichiers, cible: o.cible, commit }, outils);
      return dire(`${nom} : notée annulée. Les mises en ligne suivantes l'ignorent. Son fichier reste gelé : s'il était faux, la correction est une nouvelle migration. Pour la rejouer telle quelle : --rejouer ${o.annulee}`);
    }

    // 5. Le plan.
    if (o.monter) {
      if (production) arreter("--monter : une préproduction neuve seulement, jamais la production");
      if (o.jouer) {
        exigerTerminal();
        await monter();
      }
    }
    const registre = o.jouer || o.lire ? await lireRegistre(outils.lireSql).catch((err) => arreter(err.sansRegistre ? commentJouerLeRegistre() : err.message)) : null;
    const { migrations, fonctions: planF } = fairePlan(registre);
    const fetchLe = (() => { try { return fs.statSync(path.join(git("rev-parse", "--git-common-dir"), "FETCH_HEAD")).mtime.toISOString().slice(0, 16).replace("T", " "); } catch { return "date inconnue"; } })();
    dire(`Commit  ${commit.slice(0, 8)} ${git("log", "-1", "--format=%s", commit)}\nCible   ${o.cible}${ref ? ` (${ref.slice(0, 4)}…)` : " (GESTION_PREPRODUCTION n'est pas posée)"}\nMaster  ${git("rev-parse", "--short=8", "origin/master")}${o.jouer ? "" : `, lu le ${fetchLe} UTC (git fetch pour le rafraîchir)`}\nBase    ${registre ? `${registre.length} migration(s) à son registre` : "pas lue (--lire pour le plan exact)"}\nJournal ${cheminJournal}\n`);
    if (registre && production && reglages().accord_du_proprietaire !== "eteint") {
      const sans = sansAccord(clesDeMaster(), { cible: o.cible, projet: ref, passages: await outils.lireSql(SQL.passages), registre });
      if (sans.length) dire(`ATTENTION, sans l'empreinte du propriétaire :\n  ${sans.slice(0, 20).join("\n  ")}\n`);
    }
    if (registre && production && !registre.some((r) => Number(r.numero) !== REGISTRE)) dire(`${REGISTRE_VIDE}\n`);
    dire(`Migrations en attente : ${migrations.attente.length || "aucune"}`);
    const etats = registre ? await etatEnBase(migrations, fichiers, outils.lireSql) : new Map();
    for (const m of migrations.attente) dire(`  ${m.nom}${{ "dans la base": "  DÉJÀ DANS LA BASE d'après ses objets : --deja-jouee ?", "en partie": "  en partie dans la base, à éclaircir", "sans preuve": "  aucun objet neuf, la base ne peut pas dire" }[etats.get(m.numero)] || ""}`);
    for (const m of migrations.dejaJouees) dire(`  ${m.nom} (déclarée déjà jouée, à confirmer par la base)`);
    const affirmees = (registre || []).filter((r) => r.origine === "affirmee");
    if (affirmees.length) dire(`Affirmées sans preuve en base : ${affirmees.map((r) => `${r.numero} par ${r.qui}`).join(", ")}`);
    if (migrations.annulees.length) dire(`Annulées, ignorées (--rejouer pour les jouer) : ${migrations.annulees.join(", ")}`);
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
      exigerCiVerte(commit, dire, programme("gh"));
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
    const fait = await derouler({ cible: o.cible, commit, fairePlan, cheminJournal, ecrireGel, toutesLesFonctions, comparer, monter: !!o.monter, amorcer: !!o.amorcer }, outils);
    dire(`\n${o.cible} : ${fait.migrations.length} migration(s), ${fait.fonctions.length} fonction(s), vérifiées.`);
    if (production) dire(`Reste à faire :\n  1. ${fait.gelees.length ? `commiter ${GEL} (gel de ${fait.gelees.join(", ")}) sur la branche, avec [skip netlify]` : "rien à geler"}\n  2. fusionner la PR puis publier l'écran (docs/gestion/exploitation.md, étape 7)\n  3. node scripts/mettre-en-ligne.mjs <commit publié> --ecran <adresse de Gestion>`);
  } finally {
    if (poste) poste.rendre();
    process.off("exit", nettoyer);
    nettoyer();
  }
}

// Verrou du poste : un fichier avec le processus qui le tient et le jeton de son verrou en base. Un processus mort ne retient rien, et son jeton
// permet au lancement suivant de reprendre le verrou resté en base.
function verrouDuPoste(chemin, dire) {
  fs.mkdirSync(path.dirname(chemin), { recursive: true });
  // L'heure de démarrage avec le numéro : un autre programme peut reprendre le numéro d'un processus mort (R444-30).
  const demarre = (pid) => (spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).stdout || "").trim();
  const moi = { pid: process.pid, demarre: demarre(process.pid) };
  const vivant = (v) => { const d = demarre(v.pid); return !!d && (!v.demarre || d === v.demarre); };
  const poser = () => fs.writeFileSync(chemin, JSON.stringify(moi), { flag: "wx", mode: 0o600 });
  let orphelin = null;
  try { poser(); }
  catch (err) {
    if (err.code !== "EEXIST") throw err;
    let avant = {};
    try { avant = JSON.parse(fs.readFileSync(chemin, "utf8")); } catch { /* fichier coupé en pleine écriture : personne ne le tient */ }
    if (avant.pid && vivant(avant)) arreter(`une mise en ligne tourne déjà sur ce poste (processus ${avant.pid}, ${chemin})`);
    orphelin = avant.jeton || null;
    dire("Un lancement précédent s'est arrêté brutalement sur ce poste : je reprends la place.");
    fs.rmSync(chemin, { force: true });
    poser();
    // Garder la trace du jeton tant que la base n'est pas reprise : un second arrêt brutal ne la perd pas.
    if (orphelin) fs.writeFileSync(chemin, JSON.stringify({ ...moi, jeton: orphelin }));
  }
  let tenu = orphelin;
  return {
    orphelin,
    tenir: (jeton) => ((tenu = jeton), fs.writeFileSync(chemin, JSON.stringify({ ...moi, jeton }))),
    lacher: () => (tenu = null),
    // Un verrou resté en base (migration encore en cours, base injoignable) garde sa trace ici : le lancement suivant le reprendra.
    rendre: () => void (tenu ? fs.writeFileSync(chemin, JSON.stringify({ pid: 0, jeton: tenu })) : fs.rmSync(chemin, { force: true })),
  };
}

// « Validé » : le commit est poussé, et chaque contrôle de la CI sur CE commit est vert, le job « test » compris.
function exigerCiVerte(commit, dire, gh) {
  // Une tête que personne n'a sous les yeux n'est pas relue : la pointe d'une PR ouverte vers master, ou master lui-même (R444-34). GitHub ne laisse pas
  // approuver sa propre PR, et les sessions emploient le compte de Jérémy : seul l'accord par empreinte prouverait que c'est lui.
  if (execFileSync("git", ["rev-parse", "origin/master"], { encoding: "utf8" }).trim() !== commit) {
    const p = spawnSync(gh, ["api", `repos/{owner}/{repo}/commits/${commit}/pulls`, "--jq", "[.[] | {numero: .number, titre: .title, etat: .state, tete: .head.sha, base: .base.ref}]"], { encoding: "utf8", timeout: 60_000 });
    if (p.error || p.status !== 0) arreter(`PR de ${commit.slice(0, 8)} illisibles : ${(p.stderr || (p.error && p.error.message) || "").trim().slice(0, 200)}`);
    const pr = JSON.parse(p.stdout || "[]").find((x) => x.etat === "open" && x.tete === commit && x.base === "master");
    if (!pr) arreter(`${commit.slice(0, 8)} n'est ni master ni la tête d'une PR ouverte vers master : ce n'est pas une tête relue`);
    dire(`PR      ${pr.numero}, ${pr.titre}`);
  }
  const r = spawnSync(gh, ["api", `repos/{owner}/{repo}/commits/${commit}/check-runs?per_page=100`, "--jq", "[.check_runs[] | {nom: .name, fini: (.status == \"completed\"), issue: .conclusion}]"], { encoding: "utf8", timeout: 60_000 });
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

export const lancer = (options) => principal(options).catch((err) => {
  console.error(`\nmettre-en-ligne : ${err.message}`);
  process.exit(1);
});
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) lancer();
