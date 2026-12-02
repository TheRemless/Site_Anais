// Vérifie la migration 135 (identifiant d'envoi des messages écrits dans Gestion, WA-01) sur un Postgres en mémoire : schema.sql puis toutes
// les migrations. Un même identifiant ne range qu'un message, deux textes identiques avec deux identifiants partent tous les deux, un message
// retiré libère son identifiant, la fonction est réservée à la clé de service, la migration se rejoue, retour en arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-envoi-id.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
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
const migrations = migrationsDuDepot();
ok(migrations.includes("migration-135-whatsapp-envoi-id.sql"), "la migration 135 passe avec les autres, sur une base vide");
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire("migration-135-whatsapp-envoi-id.sql"));
ok(true, "la migration 135 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ent = (await un("select id, organisation_id from entites where slug = 'secret'"));
const ORG = ent.organisation_id;
const TEL = "+66800000001";
const message = (texte) => JSON.stringify({ sens: "sortant", origine: "gestion", type: "text", texte, medias: [], envoye_le: new Date().toISOString(), statut_envoi: "envoi" });
const ranger = (texte, envoi) => un("select whatsapp_ranger_envoi($1, $2, $3::jsonb, $4::uuid) r", [ORG, TEL, message(texte), envoi]).then((x) => x.r);
// La conversation existe (un message du client).
await un("select whatsapp_ranger($1, $2, null, $3::jsonb)", [ORG, TEL, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Hello", medias: [], envoye_le: new Date().toISOString() })]);
const E1 = "11111111-1111-4111-8111-111111111111";
const E2 = "22222222-2222-4222-8222-222222222222";

const a = await ranger("ok", E1);
ok(a.nouveau === true && a.message_id, "premier envoi : rangé");
const b = await ranger("ok", E1);
ok(b.nouveau === false && b.deja_recu === true && b.message_id === a.message_id, "même identifiant : refusé « deja_recu », même message");
const c = await ranger("ok", E2);
ok(c.nouveau === true && c.message_id !== a.message_id, "même texte, autre identifiant : rangé (deux « ok » de suite partent)");
const n = await un("select count(*)::int n from whatsapp_messages where conversation_id = $1 and sens = 'sortant'", [a.conversation_id]);
ok(n.n === 2, "deux messages sortants dans la conversation, pas trois");
const porte = await un("select envoi_id::text e from whatsapp_messages where id = $1", [a.message_id]);
ok(porte.e === E1, "l'identifiant est posé sur le message rangé");

let doublon = null;
try { await db.query("update whatsapp_messages set envoi_id = $1 where id = $2", [E1, c.message_id]); } catch (e) { doublon = e.message; }
ok(doublon && /unique|duplicate/i.test(doublon), "la base refuse deux messages avec le même identifiant dans une conversation");

const retire = await un("select whatsapp_retirer_envoi($1) r", [a.message_id]);
ok(retire.r === true, "« Pas parti » retire le message");
const d = await ranger("ok", E1);
ok(d.nouveau === true && d.message_id !== a.message_id, "un message retiré libère son identifiant : le renvoi repart");

let sansId = null;
try { await ranger("ok", null); } catch (e) { sansId = e.message; }
ok(sansId && /sans_envoi_id/.test(sansId), "sans identifiant : refusé");

const u = (await un("insert into auth.users (email) values ('nani@test') returning id")).id;
await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false);`);
let refuse = null;
try { await db.query("select whatsapp_ranger_envoi($1, $2, $3::jsonb, $4::uuid)", [ORG, TEL, message("x"), E2]); } catch (e) { refuse = e.message; }
await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
ok(refuse && /permission|denied/i.test(refuse), "une session ordinaire ne peut pas appeler whatsapp_ranger_envoi");

horsEtatFinal("retour arrière et rejeu de la migration 135", 1);
await db.exec(lire("retour-135-whatsapp-envoi-id.sql"));
const col = await un("select count(*)::int n from information_schema.columns where table_name = 'whatsapp_messages' and column_name = 'envoi_id'");
const fn = await un("select count(*)::int n from pg_proc where proname = 'whatsapp_ranger_envoi'");
ok(col.n === 0 && fn.n === 0, "retour en arrière : colonne et fonction retirées");
await db.exec(lire("migration-135-whatsapp-envoi-id.sql"));
ok(true, "la migration 135 repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
