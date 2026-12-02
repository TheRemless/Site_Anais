// Vérifie la migration 138 (épingler, archiver, marquer non lue une conversation WhatsApp) sur un Postgres en mémoire : droits (un
// employé sans droit et une autre organisation ne peuvent rien, appel direct compris), effet des trois actions, message reçu qui désarchive,
// migration rejouée, retour en arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-epingler.mjs   (depuis un dossier où @electric-sql/pglite est installé)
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
ok(migrations.includes("migration-138-whatsapp-epingler-archiver.sql"), "la migration 138 passe avec les autres, sur une base vide");
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire("migration-138-whatsapp-epingler-archiver.sql"));
ok(true, "la migration 138 se rejoue sans erreur");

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

const TEL = "+66800000004";
const entrant = (texte) => JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte, medias: [], envoye_le: new Date().toISOString() });
const CONV = (await un("select whatsapp_ranger($1, $2, null, $3::jsonb) r", [ORG, TEL, entrant("Hello")])).r.conversation_id;
await db.query("update whatsapp_conversations set entite_id = $1, non_lus = 0 where id = $2", [ent.secret, CONV]);
const marquer = (qui, quoi, oui = true) => essaie(qui, "select whatsapp_marquer($1, $2, $3) r", [CONV, quoi, oui]);
const lireC = () => un("select epinglee_le, archivee_le, non_lus, non_lu_manuel from whatsapp_conversations where id = $1", [CONV]);

let r = await marquer(u.a, "epingler");
ok(r.ok && r.rows[0].r.epinglee_le, "un administrateur épingle");
const premiere = (await lireC()).epinglee_le;
await marquer(u.a, "epingler");
ok(String((await lireC()).epinglee_le) === String(premiere), "épingler deux fois garde la première date");
r = await marquer(u.b, "epingler", false);
ok(r.ok && !(await lireC()).epinglee_le, "un collègue désépingle (boîte commune)");
r = await marquer(u.a, "archiver");
ok(r.ok && (await lireC()).archivee_le, "archiver");
r = await marquer(u.a, "non_lu");
ok(r.ok && (await lireC()).non_lu_manuel === true, "non lue : la pastille revient (non_lu_manuel)");
await db.query("update whatsapp_conversations set non_lus = 4 where id = $1", [CONV]);
await marquer(u.a, "non_lu");
ok((await lireC()).non_lus === 4, "non lue ne touche pas au compteur des messages");
await marquer(u.a, "non_lu", false);
const lue = await lireC();
ok(lue.non_lus === 0 && lue.non_lu_manuel === false, "lue : compteur à zéro, marque enlevée");
r = await essaie(u.a, "update whatsapp_conversations set non_lu_manuel = true, epinglee_le = now() where id = $1", [CONV]);
ok(!r.ok, "même un administrateur n'écrit pas ces colonnes directement (seulement par whatsapp_marquer)");

r = await marquer(u.employe, "epingler");
ok(!r.ok && /droit_manquant/.test(r.err), "un employé sans droit sur WhatsApp ne peut rien");
r = await marquer(u.employe, "archiver", false);
ok(!r.ok, "ni désarchiver");
r = await essaie(u.employe, "update whatsapp_conversations set archivee_le = null where id = $1", [CONV]);
ok(!r.ok || r.n === 0, "ni par la table (appel direct de l'API)");
r = await essaie(u.a, "select whatsapp_marquer($1, 'supprimer', true)", [CONV]);
ok(!r.ok && /action_inconnue/.test(r.err), "une action inconnue est refusée");
r = await essaie("", "select whatsapp_marquer($1, 'epingler', true)", [CONV]);
ok(!r.ok, "sans session : refusé");
// Autre organisation
const org2 = (await un("insert into organisations (nom) values ('Autre agence') returning id")).id;
const e2 = (await un("insert into entites (organisation_id, nom, slug) values ($1, 'Autre', 'autre-agence') returning id", [org2])).id;
const etr = (await un("insert into auth.users (email) values ('etranger@test') returning id")).id;
await db.exec(`insert into membres values ('${etr}', '${e2}', (select id from roles where entite_id = '${e2}' and nom = 'Administrateur' limit 1)) on conflict do nothing`).catch(() => {});
r = await marquer(etr, "epingler");
ok(!r.ok && /droit_manquant/.test(r.err), "une autre organisation ne peut rien sur cette conversation");

// Un message reçu sort la conversation des archives, sans toucher à l'épingle
await marquer(u.a, "epingler");
await marquer(u.a, "archiver");
await un("select whatsapp_ranger($1, $2, null, $3::jsonb)", [ORG, TEL, entrant("Encore moi")]);
const apres = await lireC();
ok(!apres.archivee_le && apres.epinglee_le, "un message reçu désarchive, l'épingle reste");

horsEtatFinal("retour arrière et rejeu de la migration 138", 1);
await db.exec(lire("retour-138-whatsapp-epingler-archiver.sql"));
const col = await un("select count(*)::int n from information_schema.columns where table_name = 'whatsapp_conversations' and column_name in ('epinglee_le', 'archivee_le', 'non_lu_manuel')");
const fn = await un("select count(*)::int n from pg_proc where proname in ('whatsapp_marquer', 'whatsapp_desarchiver_au_message')");
ok(col.n === 0 && fn.n === 0, "retour en arrière : colonnes et fonctions retirées");
await db.exec(lire("migration-138-whatsapp-epingler-archiver.sql"));
ok(true, "la migration 138 repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
