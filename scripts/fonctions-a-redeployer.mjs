// Fonctions Supabase de Gestion à redéployer entre deux commits, calculées par le graphe d'imports réel (deployer-gestion-dependances.mjs) :
// une fonction est dans la liste dès qu'un fichier qu'elle embarque a changé, même s'il vit dans le dossier d'une autre (« ../agent/outils.js »).
// Le 02.12.2026, la liste faite à la main en avait oublié quatre. Ne déploie rien : c'est le rôle de deployer-gestion.sh.
//
//   node scripts/fonctions-a-redeployer.mjs <commit de référence> [commit d'arrivée, HEAD par défaut] [--markdown | --json]
//
// Testé par tests/gestion-fonctions-a-redeployer.test.js ; affiché par la CI en commentaire des PR.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { NOM_FONCTION, dependances, fonctions } from "./deployer-gestion-dependances.mjs";

const CONFIG = "supabase/config.toml";
const git = (racine, ...args) => execFileSync("git", args, { cwd: racine, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

// Le bloc [functions.nom] (verify_jwt…) et ce qui n'est dans aucun bloc de fonction, sans les commentaires.
export function blocsConfig(texte) {
  const blocs = { "": [] };
  let nom = "";
  for (const ligne of String(texte).split("\n")) {
    const l = ligne.trim();
    if (!l || l.startsWith("#")) continue;
    const section = l.match(/^\[([^\]]+)\]/);
    if (section) nom = (section[1].match(/^functions\.["']?([\w-]+)/) || [null, ""])[1];
    (blocs[nom] ||= []).push(l);
  }
  return Object.fromEntries(Object.entries(blocs).map(([k, v]) => [k, v.join("\n")]));
}

// Ce que chaque fonction embarque à un commit : { fonctions: Map(nom → Map(fichier → empreinte git)), config }.
function etatAu(racine, commit) {
  const empreintes = new Map();
  for (const l of git(racine, "ls-tree", "-r", "-z", commit, "--", "supabase").split("\0")) {
    const m = l.match(/^\d+ blob (\w+)\t(.+)$/s);
    if (m) empreintes.set(m[2], m[1]);
  }
  if (![...empreintes.keys()].some((f) => f.startsWith("supabase/functions/"))) return { fonctions: new Map(), config: blocsConfig("") };
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), "fonctions-"));
  try {
    execFileSync("tar", ["-x", "-C", dossier], { input: execFileSync("git", ["archive", commit, "supabase"], { cwd: racine, maxBuffer: 1 << 28 }) });
    const liste = new Map();
    for (const f of fonctions(dossier)) liste.set(f, new Map(dependances(dossier, f).map((x) => [x, empreintes.get(x)])));
    const config = path.join(dossier, CONFIG);
    return { fonctions: liste, config: blocsConfig(fs.existsSync(config) ? fs.readFileSync(config, "utf8") : "") };
  } finally {
    fs.rmSync(dossier, { recursive: true, force: true });
  }
}

// [{ fonction, etat: "modifiee" | "nouvelle" | "retiree", fichiers: [{ fichier, etat }] }], par ordre alphabétique.
export function aRedeployer(racine, reference, arrivee = "HEAD") {
  const commit = (c) => {
    try {
      return git(racine, "rev-parse", "--verify", "--quiet", "--end-of-options", `${c}^{commit}`).trim();
    } catch {
      throw new Error(`commit « ${c} » introuvable dans ce dépôt (historique incomplet ?)`);
    }
  };
  const avant = etatAu(racine, commit(reference));
  const apres = etatAu(racine, commit(arrivee));
  const sortie = [];
  for (const f of [...new Set([...avant.fonctions.keys(), ...apres.fonctions.keys()])].sort()) {
    const a = avant.fonctions.get(f);
    const b = apres.fonctions.get(f);
    if (!b) sortie.push({ fonction: f, etat: "retiree", fichiers: [] });
    else if (!a) sortie.push({ fonction: f, etat: "nouvelle", fichiers: [] });
    else {
      const fichiers = [];
      for (const x of [...new Set([...a.keys(), ...b.keys()])].sort()) if (a.get(x) !== b.get(x)) fichiers.push({ fichier: x, etat: !a.has(x) ? "embarqué en plus" : !b.has(x) ? "plus embarqué" : "modifié" });
      if (avant.config[f] !== apres.config[f] || avant.config[""] !== apres.config[""]) fichiers.push({ fichier: CONFIG, etat: "modifié" });
      if (fichiers.length) sortie.push({ fonction: f, etat: "modifiee", fichiers });
    }
  }
  return sortie;
}

export const MARQUE = "<!-- fonctions-a-redeployer -->";
// Un chemin vient de la PR : hors de ces caractères il n'est pas recopié dans le commentaire.
const court = (x) => (/^[\w./-]+$/.test(x) ? x.replace(/^supabase\/functions\//, "") : "(nom de fichier inhabituel, voir la PR)");

export function enMarkdown(liste, { reference, arrivee }) {
  const tete = `${MARQUE}\n### Fonctions à redéployer\n\n`;
  const pied = `\n\nCalculé par \`scripts/fonctions-a-redeployer.mjs\` entre \`${reference}\` et \`${arrivee}\`. Commentaire tenu à jour à chaque poussée. La référence est la branche visée, pas la production : si un déploiement antérieur est en retard, \`scripts/deployer-gestion.sh --essai\` fait foi.`;
  if (!liste.length) return `${tete}Aucune : cette PR ne change aucun fichier embarqué par une fonction.${pied}`;
  const ligne = (x) => {
    if (x.etat === "nouvelle") return `| \`${x.fonction}\` | nouvelle fonction |`;
    if (x.etat === "retiree") return `| \`${x.fonction}\` | retirée du dépôt : à supprimer aussi chez Supabase |`;
    const noms = x.fichiers.map((f) => `\`${court(f.fichier)}\`${f.etat === "modifié" ? "" : ` (${f.etat})`}`);
    return `| \`${x.fonction}\` | ${noms.length > 8 ? `${noms.slice(0, 8).join(", ")} et ${noms.length - 8} autre(s)` : noms.join(", ")} |`;
  };
  const refus = liste.filter((x) => !NOM_FONCTION.test(x.fonction));
  if (refus.length) throw new Error(`nom de fonction refusé : ${JSON.stringify(refus[0].fonction)}`);
  const noms = liste.filter((x) => x.etat !== "retiree").map((x) => `'${x.fonction}'`);
  return `${tete}| Fonction | Ce qui a changé dans ce qu'elle embarque |\n|---|---|\n${liste.map(ligne).join("\n")}${noms.length ? `\n\n\`\`\`bash\nscripts/deployer-gestion.sh ${noms.join(" ")}\n\`\`\`` : ""}${pied}`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const refs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!refs.length) {
    console.error("Usage : node scripts/fonctions-a-redeployer.mjs <commit de référence> [commit d'arrivée] [--markdown | --json]");
    process.exit(2);
  }
  try {
    const racine = git(".", "rev-parse", "--show-toplevel").trim();
    const [reference, arrivee = "HEAD"] = refs;
    const liste = aRedeployer(racine, reference, arrivee);
    const nom = (c) => git(racine, "rev-parse", "--short=8", c).trim();
    if (process.argv.includes("--json")) console.log(JSON.stringify(liste, null, 1));
    else if (process.argv.includes("--markdown")) console.log(enMarkdown(liste, { reference: nom(reference), arrivee: nom(arrivee) }));
    else if (!liste.length) console.log(`Aucune fonction à redéployer entre ${nom(reference)} et ${nom(arrivee)}.`);
    else for (const x of liste) console.log(`${x.fonction}${x.etat === "nouvelle" ? " (nouvelle)" : x.etat === "retiree" ? " (retirée du dépôt, à supprimer chez Supabase)" : ""}\n${x.fichiers.map((f) => `  ${f.fichier}${f.etat === "modifié" ? "" : ` (${f.etat})`}`).join("\n")}`.trimEnd());
  } catch (err) {
    console.error(`fonctions-a-redeployer : ${String(err.stderr || err.message).trim()}`);
    process.exit(1);
  }
}
