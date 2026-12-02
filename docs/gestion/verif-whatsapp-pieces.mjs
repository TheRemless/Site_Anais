// Vérifie la migration 137 (pièces jointes du champ de saisie WhatsApp) sur un Postgres en mémoire : bucket temporaire privé, 16 Mo,
// sans politique ; migration rejouée ; retour en arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-pieces.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = fs.readdirSync(W).filter((n) => /^migration-(1[89]|[2-9]\d|\d{3,})-.*\.sql$/.test(n)).sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]));
ok(migrations.includes("migration-137-whatsapp-pieces.sql"), "la migration 137 passe avec les autres, sur une base vide");
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire("migration-137-whatsapp-pieces.sql"));
ok(true, "la migration 137 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const b = await un("select public, file_size_limit::bigint n from storage.buckets where id = 'whatsapp-sortant'");
ok(b && b.public === false, "le bucket temporaire reste privé");
ok(b && Number(b.n) === 16777216, "16 Mo par fichier");
const pol = await un("select count(*)::int n from pg_policies where schemaname = 'storage' and (coalesce(qual, '') like '%whatsapp-sortant%' or coalesce(with_check, '') like '%whatsapp-sortant%')");
ok(pol.n === 0, "aucune politique : seule la clé de service y lit et y écrit");
await db.exec("create policy ouvre on storage.objects for select to authenticated using (bucket_id = 'whatsapp-sortant')");
let arret = null;
try { await db.exec(lire("migration-137-whatsapp-pieces.sql")); } catch (e) { arret = e.message; await db.exec("rollback"); }
ok(arret && /whatsapp-sortant/.test(arret), "une politique qui ouvrirait le bucket arrête la migration");
await db.exec("drop policy ouvre on storage.objects");
await db.exec(lire("retour-137-whatsapp-pieces.sql"));
const r = await un("select file_size_limit::bigint n from storage.buckets where id = 'whatsapp-sortant'");
ok(Number(r.n) === 5242880, "retour en arrière : 5 Mo, comme la 73");
await db.exec(lire("migration-137-whatsapp-pieces.sql"));
ok(true, "la migration 137 repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
