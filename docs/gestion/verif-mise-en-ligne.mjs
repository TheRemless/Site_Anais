// Vérifie la migration 257 (registre et verrou des mises en ligne) sur un Postgres en mémoire : personne d'autre que le propriétaire de la base ne
// lit ni n'écrit le schéma « mise_en_ligne », il n'est pas exposé par l'API, la migration se rejoue, son retour s'annule et se refuse pendant une mise
// en ligne, la sauvegarde emporte le registre et pas le verrou. Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SAUV=file://<repo>/docs/gestion/sauvegarde/sauvegarde-lib.mjs node verif-mise-en-ligne.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const MEL = "migration-257-mise-en-ligne.sql";
const RETOUR = "retour-257-mise-en-ligne.sql";
// Toutes les migrations du dépôt par le chargeur partagé. Tant qu'il n'est pas dans cette branche (PR 420), la 257 seule : elle ne dépend de rien.
let migrations = null;
// Un essai de retour se déclare au chargeur : la base y est défaite exprès (garde d'ordre, PR 448).
let horsEtatFinal = () => {};
try {
  const chargeur = await import(new URL("verif-migrations.mjs", import.meta.url).href);
  migrations = chargeur.migrations();
  if (chargeur.horsEtatFinal) horsEtatFinal = chargeur.horsEtatFinal;
}
catch (err) { if (err.code !== "ERR_MODULE_NOT_FOUND") throw err; }
const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
-- Le pire cas : des droits par défaut ouverts à tous sur tout schéma créé ensuite.
alter default privileges grant all on tables to anon, authenticated, service_role;
alter default privileges grant usage on schemas to anon, authenticated, service_role;
`;
const db = new PGlite();
await db.exec(harnais);
if (migrations) {
  await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of migrations) await db.exec(lire(f));
  ok(migrations.includes(MEL), `${migrations.length} migrations du dépôt jouées, la 257 comprise`);
} else await db.exec(lire(MEL));
await db.exec(lire(MEL));
ok(true, "la 257 se rejoue");

const q = async (texte) => (await db.query(texte)).rows;
const TABLES = ["registre", "verrou", "passages"];
for (const role of ["anon", "authenticated", "service_role"]) {
  ok(!(await q(`select has_schema_privilege('${role}', 'mise_en_ligne', 'usage') or has_schema_privilege('${role}', 'mise_en_ligne', 'create') x`))[0].x, `${role} : aucun droit sur le schéma`);
  for (const t of TABLES) {
    ok(!(await q(`select has_table_privilege('${role}', 'mise_en_ligne.${t}', 'select, insert, update, delete, truncate') x`))[0].x, `${role} : aucun droit sur ${t}`);
    let lu = true;
    await db.exec(`set role ${role}`);
    try { await db.query(`select * from mise_en_ligne.${t}`); } catch { lu = false; }
    await db.exec("reset role");
    ok(!lu, `${role} : la lecture de ${t} est refusée`);
  }
}
ok((await q("select count(*)::int n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'mise_en_ligne' and c.relkind = 'r' and c.relrowsecurity"))[0].n === TABLES.length, "sécurité par ligne allumée sur les trois tables");
ok((await q("select count(*)::int n from pg_policies where schemaname = 'mise_en_ligne'"))[0].n === 0, "aucune politique ne l'ouvre");
ok((await q("select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'mise_en_ligne'"))[0].n === 0, "aucune fonction dans ce schéma");
// L'API de Supabase expose public par défaut ; aucun objet de public ne doit y mener.
ok((await q("select count(*)::int n from pg_views where schemaname = 'public' and definition like '%mise_en_ligne%'"))[0].n + (await q("select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%mise_en_ligne%'"))[0].n === 0, "aucune vue ni fonction de public ne lit ce schéma");

// Formes refusées par la base elle-même.
const refuse = async (texte, msg) => { let passe = true; try { await db.exec(texte); } catch { passe = false; } ok(!passe, msg); };
await db.exec(`insert into mise_en_ligne.registre (numero, nom, empreinte, commit, qui) values (1, 'migration-1-x.sql', repeat('a', 64), repeat('b', 40), 'essai')`);
await refuse("insert into mise_en_ligne.registre (numero, nom, empreinte, commit, qui) values (1, 'x', repeat('a', 64), repeat('b', 40), 'essai')", "une migration ne s'inscrit pas deux fois");
await refuse("insert into mise_en_ligne.registre (numero, nom, empreinte, commit, qui) values (2, 'x', 'court', repeat('b', 40), 'essai')", "une empreinte mal formée est refusée");
await db.exec("insert into mise_en_ligne.verrou (jeton, qui, commit) values (gen_random_uuid(), 'un', 'c')");
await refuse("insert into mise_en_ligne.verrou (jeton, qui, commit) values (gen_random_uuid(), 'deux', 'c')", "un seul verrou à la fois");
await refuse("insert into mise_en_ligne.verrou (seul, jeton, qui, commit) values (false, gen_random_uuid(), 'deux', 'c')", "même par l'autre valeur de sa clé");

const { exporter } = await import(process.env.GESTION_SAUV || new URL("sauvegarde/sauvegarde-lib.mjs", new URL(W, import.meta.url)).href);
const s = await exporter(async (texte) => q(texte), { projet: "essai" });
ok(!Object.keys(s.tables).some((t) => t.startsWith("mise_en_ligne.")), "la sauvegarde du Mac ne l'emporte pas");
if (migrations) ok(!(await q("select count(*)::int n from sauvegarde_tables() where table_schema = 'mise_en_ligne'"))[0].n, "celle de la nuit non plus (sauvegarde_tables)");

horsEtatFinal("retour arrière et rejeu de la migration 257", 2);
await refuse(`${lire(RETOUR)}`, "le retour se refuse pendant une mise en ligne");
await db.exec("rollback");
await db.exec("delete from mise_en_ligne.verrou");
await db.exec(lire(RETOUR));
ok((await q("select to_regnamespace('mise_en_ligne') is null x"))[0].x, "le retour retire tout");
await db.exec(lire(RETOUR));
ok(true, "le retour se rejoue");
await db.exec(lire(MEL));
ok((await q("select to_regclass('mise_en_ligne.registre') is not null x"))[0].x, "et la 257 repasse après son retour");
console.log(echecs ? `${echecs} échec(s)` : "Migration 257 : tout est bon.");
process.exit(echecs ? 1 : 0);
