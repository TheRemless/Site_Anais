// Relevé : chaque migration rejouée SEULE sur la base d'aujourd'hui (toutes les migrations du dépôt), sur une copie neuve à chaque fois.
// Dit, pour chacune, si le rejeu est sans effet, s'il défait quelque chose (empreinte de verif-retours.mjs) ou s'il échoue. C'est la liste
// de la règle « une migration appliquée ne se rejoue jamais sur la base d'aujourd'hui » (exploitation.md, relecture R420-03).
// Pas un contrôle de la CI (125 copies de base, plusieurs minutes) : à relancer quand une migration s'ajoute, puis recopier le tableau.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/{releve-rejeu.mjs,verif-migrations.mjs} . && GESTION_SQL=<repo>/docs/gestion/ node releve-rejeu.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, numero, HARNAIS_SUPABASE, empreinte } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");

const migrations = migrationsDuDepot();
const base = new PGlite();
await base.exec(HARNAIS_SUPABASE);
await base.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await base.exec(lire(f));
const reference = await empreinte(base);
const copie = await base.dumpDataDir();

const defont = [], echouent = [];
for (const f of migrations) {
  const db = new PGlite({ loadDataDir: copie });
  try {
    await db.exec(lire(f));
    const apres = await empreinte(db);
    const ecarts = [...new Set([...Object.keys(reference), ...Object.keys(apres)])].filter((k) => reference[k] !== apres[k]);
    if (ecarts.length) defont.push(`| ${numero(f)} | ${ecarts.length} | ${ecarts.slice(0, 3).join(", ")}${ecarts.length > 3 ? "…" : ""} |`);
  } catch (e) {
    echouent.push(`| ${numero(f)} | ${e.message.replace(/\|/g, "/").slice(0, 110)} |`);
  }
  await db.close();
}
console.log(`Relevé sur ${migrations.length} migrations, de ${migrations[0]} à ${migrations.at(-1)} : ${defont.length} défont quelque chose, ${echouent.length} échouent.\n`);
console.log("| Migration rejouée | Éléments défaits | Exemples |\n|---|---|---|\n" + defont.join("\n") + "\n");
console.log("| Migration rejouée | Erreur |\n|---|---|\n" + echouent.join("\n"));
