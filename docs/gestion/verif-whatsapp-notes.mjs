// Vérifie la migration 139 (notes internes WhatsApp) sur un Postgres en mémoire : qui lit, qui écrit, qui efface (employé sans droit,
// autre organisation, appel direct), auteur posé par la base, note jamais dans whatsapp_messages, migration rejouée, retour en arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-notes.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal, avecRejeu, SANS_LISTES } from "./verif-migrations.mjs";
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
ok(migrations.includes("migration-139-whatsapp-notes.sql"), "la migration 139 passe avec les autres, sur une base vide");
for (const f of avecRejeu(migrations, "migration-139-whatsapp-notes.sql")) await db.exec(lire(f));
ok(true, "la migration 139 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, p = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const ent = {};
for (const sl of ["secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
const u = {};
for (const k of ["a", "b", "employe", "taxi"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Éditeur sans réglages', 'toute', array['dossiers.lire', 'dossiers.ecrire'])`);
const membre = (user, entite, role) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${role}')) on conflict do nothing`);
await membre("a", ent.secret, "Administrateur");
await membre("b", ent.secret, "Administrateur");
await membre("employe", ent.secret, "Éditeur sans réglages");
await membre("taxi", ent.taxi, "Administrateur");

const TEL = "+66800000005";
const CONV = (await un("select whatsapp_ranger($1, $2, null, $3::jsonb) r", [ORG, TEL, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Hello", medias: [], envoye_le: new Date().toISOString() })])).r.conversation_id;
await db.query("update whatsapp_conversations set entite_id = $1 where id = $2", [ent.secret, CONV]);
await db.query("update profils set nom = 'Personne A' where user_id = $1", [u.a]);
const ecrire = (qui, texte, auteur = null) => essaie(qui, `insert into whatsapp_notes (organisation_id, conversation_id, texte${auteur ? ", auteur" : ""}) values ($1, $2, $3${auteur ? ", $4" : ""}) returning id, auteur, auteur_nom`, auteur ? [ORG, CONV, texte, auteur] : [ORG, CONV, texte]);

let r = await ecrire(u.a, "  Client pressé : rappeler avant 10 h  ");
ok(r.ok && r.rows[0].auteur === u.a && r.rows[0].auteur_nom === "Personne A", "un administrateur écrit une note, auteur et nom posés par la base");
const N = r.rows[0].id;
r = await essaie(u.b, "select texte from whatsapp_notes where conversation_id = $1", [CONV]);
ok(r.ok && r.rows.length === 1 && r.rows[0].texte === "Client pressé : rappeler avant 10 h", "un collègue la lit (texte nettoyé)");
r = await essaie(u.taxi, "select id from whatsapp_notes");
ok(r.ok && r.rows.length === 1, "la boîte est commune en lecture (migration 63) : l'administrateur de Taxi la lit aussi");
r = await essaie(u.employe, "select id from whatsapp_notes");
ok(r.ok && r.rows.length === 0, "un employé sans droit sur WhatsApp ne lit aucune note");
r = await ecrire(u.employe, "pirate");
ok(!r.ok, "ni n'en écrit (appel direct de l'API)");
r = await ecrire(u.b, "au nom de A", u.a);
ok(r.ok && r.rows[0].auteur === u.b, "impossible d'écrire au nom d'un autre : la base remet l'auteur réel");
r = await essaie(u.b, "delete from whatsapp_notes where id = $1", [N]);
ok(r.ok && r.n === 0, "un collègue n'efface pas la note de A");
r = await essaie(u.a, "update whatsapp_notes set texte = 'changé' where id = $1", [N]);
ok(!r.ok || r.n === 0, "une note ne se modifie pas");
r = await ecrire(u.a, "   ");
ok(!r.ok, "une note vide est refusée");
r = await ecrire(u.a, "x".repeat(2001));
ok(!r.ok, "2 000 caractères au plus");
const msgs = await un("select count(*)::int n from whatsapp_messages where conversation_id = $1 and texte like '%rappeler avant%'", [CONV]);
ok(msgs.n === 0, "une note n'est jamais un message (ni envoyée, ni lue par l'IA, ni exportée)");
r = await essaie(u.a, "delete from whatsapp_notes where id = $1", [N]);
ok(r.ok && r.n === 1, "son auteur l'efface");
// Autre organisation : rien
const org2 = (await un("insert into organisations (nom) values ('Autre agence') returning id")).id;
r = await essaie(u.a, "insert into whatsapp_notes (organisation_id, conversation_id, texte) values ($1, $2, 'mauvaise organisation')", [org2, CONV]);
ok(!r.ok, "une note ne se range pas dans une autre organisation que celle de sa conversation");

horsEtatFinal("retour arrière et rejeu de la migration 139", 1);
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire("retour-139-whatsapp-notes.sql"));
const t = await un("select count(*)::int n from information_schema.tables where table_name = 'whatsapp_notes'");
ok(t.n === 0, "retour en arrière : table retirée");
await db.exec(lire("migration-139-whatsapp-notes.sql"));
ok(true, "la migration 139 repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
