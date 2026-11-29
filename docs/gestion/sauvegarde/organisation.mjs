// Export et restauration d'une seule organisation de Gestion (organisation.md). Lecture seule : aucune commande d'ici
// n'écrit dans une base. La restauration est un script SQL que l'on exécute à la main.
//
//   node organisation.mjs lister    (--base <url> | --projet <ref>)
//   node organisation.mjs exporter  <uuid ou nom exact> (--base <url> | --projet <ref>) [--sortie fichier.gso] [--pour-le-client fichier.json]
//   node organisation.mjs verifier  <fichier.gso>
//   node organisation.mjs sql       <fichier.gso> --sortie restauration.sql [--schema-different]
//   node organisation.mjs comparer  <origine.gso> <restauree.gso>    sort en erreur à la moindre ligne différente
//
//   --base    connexion psql à une base locale (Gestion-Test), ex. postgresql://postgres@127.0.0.1:54322/postgres. Jamais de mot de passe
//             dans l'adresse (refusé) : « read -rs PGPASSWORD && export PGPASSWORD »
//   --projet  base distante, lue par `supabase db query --read-only`
//
// Les fichiers produits (données personnelles) sont refusés à l'intérieur d'un dépôt git : celui de Gestion est public. Sans --sortie,
// l'export va dans ~/Documents/Sauvegardes Gestion/.
//
// La phrase de chiffrement vient de GESTION_SAUVEGARDE_PHRASE, sinon du trousseau macOS (service « Sauvegardes Gestion »).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { chiffrer, dechiffrer, serialiser, deserialiser } from "./sauvegarde-lib.mjs";
import { requeteSupabase, phraseDuTrousseau, CHEMINS } from "./sauvegarder.mjs";
import { exporterOrganisation, verifierOrganisation, copiePourLeClient, sqlDeRestaurationOrganisation, listerOrganisations, comparerExports, UUID } from "./organisation-lib.mjs";

// psql : la requête passe par un fichier, la session est en lecture seule, la réponse est le JSON agrégé par la base.
export function requetePsql(url, bin = process.env.PSQL_BIN || "psql") {
  return async (sql) => {
    const r = spawnSync(bin, ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", url, "-f", "-"], {
      input: sql, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, timeout: 180000,
      env: { ...process.env, PGOPTIONS: "-c default_transaction_read_only=on", PGCONNECT_TIMEOUT: process.env.PGCONNECT_TIMEOUT || "10" },
    });
    if (r.error) throw new Error(`psql : ${r.error.message}`);
    if (r.status !== 0) throw new Error(`psql a échoué : ${(r.stderr || "").replace(/\s+/g, " ").slice(0, 300)}`);
    return [{ donnees: JSON.parse(r.stdout) }];
  };
}

// Un mot de passe sur la ligne de commande reste dans l'historique du Terminal et dans la liste des processus : psql le lit dans PGPASSWORD.
export const porteUnMotDePasse = (base) => /^postgres(ql)?:\/\/[^/?#]*:[^/?#]*@/i.test(base) || /(^|[\s?&])password\s*=/i.test(base);

export function lireArguments(args) {
  const options = {};
  const libres = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--schema-different") { options.schemaDifferent = true; continue; }
    const m = /^--(base|projet|sortie|pour-le-client)$/.exec(args[i]);
    if (m) {
      if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`valeur attendue après ${args[i]}`);
      options[m[1]] = args[++i];
    } else if (args[i].startsWith("--")) throw new Error(`option inconnue : ${args[i]}`);
    else libres.push(args[i]);
  }
  if (options.base && porteUnMotDePasse(options.base)) throw new Error("--base ne doit pas contenir de mot de passe : le saisir avec « read -rs PGPASSWORD && export PGPASSWORD »");
  const [commande, cible, autre] = libres;
  return { commande, cible, ...(autre === undefined ? {} : { autre }), options };
}

// Un fichier de données d'un client ne s'écrit jamais dans un dépôt (un « git add » suffirait à le publier).
export function horsDepot(fichier) {
  const voulu = path.resolve(fichier);
  let dossier = path.dirname(voulu);
  while (!fs.existsSync(dossier)) dossier = path.dirname(dossier);
  for (let d = fs.realpathSync(dossier); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".git"))) throw new Error(`${voulu} est dans un dépôt git (${d}) : choisissez un dossier en dehors, ces données ne doivent pas être publiées`);
    if (d === path.dirname(d)) return voulu;
  }
}

const USAGE = `Usage :
  node organisation.mjs lister    (--base <url> | --projet <ref>)
  node organisation.mjs exporter  <uuid ou nom exact> (--base <url> | --projet <ref>) [--sortie fichier.gso] [--pour-le-client fichier.json]
  node organisation.mjs verifier  <fichier.gso>
  node organisation.mjs sql       <fichier.gso> --sortie restauration.sql [--schema-different]
  node organisation.mjs comparer  <origine.gso> <restauree.gso>`;

const phrase = () => phraseDuTrousseau();
const ouvrir = (fichier) => {
  const e = deserialiser(dechiffrer(fs.readFileSync(fichier), phrase()));
  const problemes = verifierOrganisation(e);
  if (problemes.length) throw new Error(`export incohérent :\n- ${problemes.join("\n- ")}`);
  return e;
};

function resumer(m) {
  console.log(`Organisation « ${m.organisation.nom} » au ${m.date} : ${m.total_lignes} lignes dans ${Object.keys(m.tables).length} tables.`);
  for (const [nom, t] of Object.entries(m.tables)) if (t.lignes) console.log(`  ${nom} : ${t.lignes}`);
  console.log(`Fichiers joints (listés, PAS contenus dans l'export) : ${m.fichiers.length}`);
  for (const f of m.fichiers) console.log(`  ${f.dossier}/${f.chemin}${f.taille ? ` (${f.taille} octets)` : ""}`);
  for (const f of m.fichiers_absents_du_stockage) console.log(`  ATTENTION, pièce jointe sans fichier au stockage : ${f.dossier}/${f.chemin}`);
  for (const c of m.references_coupees) console.log(`  ATTENTION : ${c.lignes} référence(s) ${c.table}.${c.colonne} vidée(s), leur cible (${c.vers}) n'est pas dans cette organisation.`);
  const orphelins = m.evenements_sans_organisation;
  if (orphelins.length) {
    console.log(`  ATTENTION : ${orphelins.length} événement(s) WhatsApp sans organisation, NON exportés (voir organisation.md avant de rendre ou de restaurer ce client) :`);
    for (const e of orphelins) console.log(`    ${e.id} ${e.type} reçu le ${e.recu_le}${e.en_attente ? ", pas encore traité" : ""}`);
  }
  console.log(`Tables de la plateforme, non exportées : ${m.tables_plateforme.join(", ") || "aucune"}.`);
}

async function principal() {
  const { commande, cible, autre, options } = lireArguments(process.argv.slice(2));
  if (commande === "comparer" && cible && autre) {
    const [a, b] = [ouvrir(cible), ouvrir(autre)];
    if (a.manifest.organisation.id !== b.manifest.organisation.id) throw new Error("ces deux exports ne sont pas de la même organisation");
    const ecarts = comparerExports(a, b);
    for (const e of ecarts) console.log(`  DIFFÉRENT ${e.table} : ${e.origine} ligne(s) à l'origine, ${e.restauree} après restauration`);
    console.log(`${new Date().toISOString().slice(0, 10)} « ${a.manifest.organisation.nom} » : ${a.manifest.total_lignes} lignes à l'origine, ${ecarts.length} table(s) différente(s).`);
    if (ecarts.length) process.exit(1);
    return;
  }
  if (commande === "verifier" && cible) return resumer(ouvrir(cible).manifest);
  if (commande === "sql" && cible && options.sortie) {
    const e = ouvrir(cible);
    fs.writeFileSync(horsDepot(options.sortie), sqlDeRestaurationOrganisation(e, { schemaDifferent: options.schemaDifferent }), { mode: 0o600, flag: "wx" });
    resumer(e.manifest);
    console.log(`Script SQL écrit dans ${options.sortie} : il ajoute cette organisation, sans rien vider. Supprimez-le après usage.`);
    if (e.manifest.fichiers.length) console.log(`Les ${e.manifest.fichiers.length} fichier(s) joint(s) ne sont pas dans ce script : les envoyer ensuite avec fichiers.mjs (organisation.md).`);
    return;
  }
  if (!["lister", "exporter"].includes(commande) || (commande === "exporter" && !cible) || !!options.base === !!options.projet) {
    console.error(USAGE);
    process.exit(2);
  }
  // Les destinations sont contrôlées avant de lire quoi que ce soit.
  for (const f of [options.sortie, options["pour-le-client"]]) if (f) horsDepot(f);
  let atelier;
  let requete;
  if (options.base) requete = requetePsql(options.base);
  else {
    // Dossier de travail jetable pour la CLI Supabase.
    atelier = fs.mkdtempSync(path.join(os.tmpdir(), "gestion-org-"));
    fs.mkdirSync(path.join(atelier, "supabase"));
    fs.writeFileSync(path.join(atelier, "supabase", "config.toml"), `project_id = "${options.projet.replace(/[^a-z0-9-]/gi, "")}"\n`);
    requete = requeteSupabase({ ref: options.projet, app: atelier });
  }
  try {
    const toutes = await listerOrganisations(requete);
    if (commande === "lister") {
      for (const o of toutes) console.log(`${o.id}  ${o.statut}  ${o.nom}`);
      return;
    }
    const retenues = toutes.filter((o) => (UUID.test(cible) ? o.id === cible : o.nom === cible));
    if (retenues.length !== 1) throw new Error(retenues.length ? `plusieurs organisations portent ce nom : donnez l'identifiant` : `organisation introuvable : ${cible}`);
    // La phrase d'abord : inutile de lire des données qu'on ne pourrait pas chiffrer.
    const p = phrase();
    const e = await exporterOrganisation(requete, retenues[0].id, { projet: options.projet || "local" });
    const chiffre = chiffrer(serialiser(e), p);
    const relu = deserialiser(dechiffrer(chiffre, p));
    const problemes = verifierOrganisation(relu);
    if (problemes.length) throw new Error(`relecture impossible : ${problemes.slice(0, 3).join(" ; ")}`);
    const sortie = horsDepot(options.sortie || path.join(CHEMINS().destination, `organisation-${retenues[0].id.slice(0, 8)}-${e.manifest.date.slice(0, 10)}.gso`));
    fs.mkdirSync(path.dirname(sortie), { recursive: true });
    fs.writeFileSync(sortie, chiffre, { mode: 0o600, flag: "wx" });
    resumer(e.manifest);
    console.log(`Export chiffré écrit dans ${sortie}.`);
    if (options["pour-le-client"]) {
      fs.writeFileSync(options["pour-le-client"], JSON.stringify(copiePourLeClient(e), null, 2), { mode: 0o600, flag: "wx" });
      console.log(`Copie lisible (sans comptes de connexion) écrite dans ${options["pour-le-client"]} : EN CLAIR, à remettre puis à supprimer.`);
    }
  } finally {
    if (atelier) fs.rmSync(atelier, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((err) => {
    console.error(`ÉCHEC : ${err.message}`);
    process.exit(1);
  });
}
