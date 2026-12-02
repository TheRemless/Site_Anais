// Les retours arrière, tous ensemble, dans l'ordre d'exploitation (règle écrite dans exploitation.md, « Retours arrière ») :
// sur une base montée avec toutes les migrations du dépôt (chargeur partagé), chaque retour-<N>.sql se joue une fois, du plus grand numéro au
// plus petit ; puis toutes les migrations depuis la plus ancienne défaite se rejouent dans l'ordre des numéros. Tout doit passer, et la base finale doit être identique à
// celle d'avant les retours : tables et colonnes, fonctions (corps et droits), contraintes, politiques, déclencheurs, droits des tables.
// Un retour qui échoue dans cet ordre est un défaut du retour (ou de la migration qu'il défait), jamais une affaire d'ordre.
// Données inventées : schema.sql, donnees-ztp-depart.sql, rien d'autre (les retours qui refusent d'effacer des données ne sont pas en cause).
//   GESTION_SQL=<repo>/docs/gestion/ node verif-retours.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, numero } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };

// Retours exclus nommément, avec leur raison. Vide : tous les retours du dépôt se jouent.
const EXCLUS = {};

const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null) returns void language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");

// Empreinte du schéma : ce qu'un retour puis la migration doivent rendre à l'identique.
async function empreinte(db) {
  const q = async (s) => (await db.query(s)).rows;
  const o = {};
  for (const r of await q("select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)) || coalesce(array_to_string(p.proacl, ','), '') v from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'storage') and p.prokind in ('f', 'p')")) o["fonction " + r.k] = r.v;
  for (const r of await q("select schemaname || '.' || tablename || ' ' || policyname k, md5(coalesce(qual, '') || coalesce(with_check, '') || cmd || permissive || array_to_string(roles::text[], ',')) v from pg_policies")) o["politique " + r.k] = r.v;
  for (const r of await q("select tgrelid::regclass || ' ' || tgname k, md5(pg_get_triggerdef(oid)) || tgenabled::text v from pg_trigger where not tgisinternal")) o["déclencheur " + r.k] = r.v;
  for (const r of await q("select conrelid::regclass || ' ' || conname k, md5(pg_get_constraintdef(oid)) v from pg_constraint where connamespace = 'public'::regnamespace")) o["contrainte " + r.k] = r.v;
  for (const r of await q("select c.relname || ' (' || c.relkind::text || ')' k, coalesce(array_to_string(c.relacl, ','), '') || ' rls ' || c.relrowsecurity::text v from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'S')")) o["relation " + r.k] = r.v;
  for (const r of await q("select table_name || '.' || column_name k, data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') v from information_schema.columns where table_schema = 'public'")) o["colonne " + r.k] = r.v;
  for (const r of await q("select indexrelid::regclass::text k, md5(pg_get_indexdef(indexrelid)) v from pg_index i join pg_class c on c.oid = i.indrelid where c.relnamespace = 'public'::regnamespace")) o["index " + r.k] = r.v;
  return o;
}

const migrations = migrationsDuDepot();
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
ok(true, `${migrations.length} migrations jouées, jusqu'à ${migrations.at(-1)}`);
const avant = await empreinte(db);

// Tous les retours des migrations jouées, du plus grand numéro au plus petit.
const retours = migrations.map((m) => m.replace("migration-", "retour-")).filter((r) => fs.existsSync(W + r)).reverse();
const sansRetour = migrations.filter((m) => !fs.existsSync(W + m.replace("migration-", "retour-")));
console.log(`== ${retours.length} retours, de ${retours[0]} à ${retours.at(-1)} ; ${sansRetour.length} migrations sans retour ==`);
const refus = [];
for (const r of retours) {
  if (r in EXCLUS) { console.log(`  exclu : ${r} (${EXCLUS[r]})`); continue; }
  try { await db.exec(lire(r)); }
  catch (e) { refus.push(`${r} : ${e.message}`); await db.exec("rollback").catch(() => {}); }
}
const defaite = await empreinte(db);
const changes = Object.keys(avant).filter((k) => avant[k] !== defaite[k]).length;
ok(changes > 500, `les retours défont bien la base (${changes} éléments retirés ou changés)`);
ok(refus.length === 0, `tous les retours passent dans l'ordre inverse des numéros${refus.length ? " : " + refus.join(" | ") : ""}`);

// Puis toutes les migrations depuis la plus ancienne défaite (celle du dernier retour joué), comme une remise en service. Celles d'avant
// n'ont pas de retour, n'ont pas été défaites et sont marquées « à exécuter une seule fois » (17, 18, 28, 30 et 36 ne se rejouent pas).
const premiereDefaite = retours.at(-1).replace("retour-", "migration-");
const aRejouer = migrations.slice(migrations.indexOf(premiereDefaite));
const rejeu = [];
for (const f of aRejouer) {
  try { await db.exec(lire(f)); }
  catch (e) { rejeu.push(`${f} : ${e.message}`); await db.exec("rollback").catch(() => {}); }
}
ok(rejeu.length === 0, `les ${aRejouer.length} migrations de ${premiereDefaite} à ${migrations.at(-1)} se rejouent après les retours${rejeu.length ? " : " + rejeu.join(" | ") : ""}`);
const apres = await empreinte(db);
const ecarts = [...new Set([...Object.keys(avant), ...Object.keys(apres)])].filter((k) => avant[k] !== apres[k]).sort();
ok(ecarts.length === 0, `base finale identique à celle d'avant les retours (${Object.keys(avant).length} éléments comparés)${ecarts.length ? " : " + ecarts.slice(0, 40).join(" | ") + (ecarts.length > 40 ? ` … (${ecarts.length})` : "") : ""}`);

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
