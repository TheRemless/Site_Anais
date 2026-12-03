// Droits d'exécution des fonctions « security definer » (trou de couverture R420-T1 de la relecture de la PR 420) : sur la base montée avec
// toutes les migrations (chargeur partagé), la liste des rôles qui peuvent appeler chaque fonction security definer de public est comparée à
// droits-fonctions.json. Un droit en plus (par exemple « grant execute … to anon » sur une fonction qui lit les nets) ou en moins fait
// échouer, de même qu'une fonction security definer nouvelle ou disparue : la PR qui la change met le fichier à jour, et la relecture le voit.
// Les contrôles d'effet (un appel refusé) ne suffisaient pas : une fonction qui refuse l'anonyme d'elle-même restait verte, ouverte à anon.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-droits-fonctions.mjs
//   ECRIRE=1 … : réécrit droits-fonctions.json depuis la base (à relire avant de le committer).
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
for (const f of migrations) await db.exec(lire(f));
ok(true, `${migrations.length} migrations jouées, jusqu'à ${migrations.at(-1)}`);

const ROLES = ["anon", "authenticated", "service_role"];
const lignes = (await db.query(`select p.oid::regprocedure::text f, ${ROLES.map((r) => `has_function_privilege('${r}', p.oid, 'execute') "${r}"`).join(", ")}
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef order by 1`)).rows;
const base = Object.fromEntries(lignes.map((l) => [l.f, ROLES.filter((r) => l[r])]));
const FICHIER = W + "droits-fonctions.json";
if (process.env.ECRIRE) {
  fs.writeFileSync(FICHIER, JSON.stringify({ lire: "Rôles qui peuvent exécuter chaque fonction security definer de public, toutes migrations jouées. Contrôle : verif-droits-fonctions.mjs (R420-T1). Un changement se relit.", fonctions: base }, null, 1) + "\n");
  console.log(`droits-fonctions.json réécrit (${lignes.length} fonctions)`);
}
const attendu = JSON.parse(fs.readFileSync(FICHIER, "utf8")).fonctions;
const ecarts = [];
for (const f of new Set([...Object.keys(base), ...Object.keys(attendu)])) {
  const a = (attendu[f] || []).join(","), b = (base[f] || []).join(",");
  if (!(f in attendu)) ecarts.push(`${f} : nouvelle, appelable par ${b || "personne"}`);
  else if (!(f in base)) ecarts.push(`${f} : n'existe plus`);
  else if (a !== b) ecarts.push(`${f} : ${a || "personne"} attendu, ${b || "personne"} en base`);
}
ok(ecarts.length === 0, `droits des ${lignes.length} fonctions security definer identiques à droits-fonctions.json${ecarts.length ? " : " + ecarts.join(" | ") : ""}`);
ok(!Object.entries(base).some(([f, r]) => r.includes("anon") && !(attendu[f] || []).includes("anon")), "aucune fonction ouverte à anon sans être écrite dans le fichier");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
