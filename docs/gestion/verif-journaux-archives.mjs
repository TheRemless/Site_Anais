// Vérifie la migration 215 (relecture R407-12) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations.
// Données inventées. Les retours Banque gelés (213, 206 à 200) effacent les lignes Banque des deux journaux : avec la 215, elles restent
// dans journaux_archives ; sans elle (retour-215 joué d'abord), elles sont perdues. La purge annuelle de l'assistant et les lignes hors
// Banque ne s'archivent pas ; aucune session ne lit l'archive.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-journaux-archives.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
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
const NUM = (n) => parseInt(n.split("-")[1]);
const migrations = migrationsDuDepot();
const ARCHIVES = "migration-215-journaux-archives.sql";
// Les migrations du module Banque, tirées du dépôt par leur nom (200 à 206, 213, 214, 216 et les suivantes) : la 215 est le sujet, elle
// n'en est pas. Leurs retours, du plus grand numéro au plus petit.
const BANQUE = migrations.filter((n) => n.includes("-banque-"));
const RETOURS = BANQUE.map((n) => n.replace("migration-", "retour-")).reverse();
ok(RETOURS.some((n) => NUM(n) === 205) && RETOURS.some((n) => NUM(n) === 200), `retours Banque trouvés (${RETOURS.join(", ")})`);

async function base({ sans215 = false } = {}) {
  const db = new PGlite();
  await db.exec(harnais);
  await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of migrations) if (!(sans215 && f === ARCHIVES)) await db.exec(lire(f));
  return db;
}
const un = async (db, sql, p = []) => (await db.query(sql, p)).rows[0];
async function remplir(db) {
  const org = (await un(db, "select organisation_editrice() id")).id;
  const ent = (await un(db, "select id from entites where organisation_id = $1 order by ordre limit 1", [org])).id;
  const u = (await un(db, "insert into auth.users (email) values ('admin@essai.local') returning id")).id;
  await db.query("insert into assistant_journal (user_id, entite_id, usage, statut, cout_estime_usd) values ($1, $2, 'banque', 'ok', 0.42), ($1, $2, 'banque_pdf', 'ok', 0.10), ($1, $2, 'agent', 'ok', 0.05)", [u, ent]);
  await db.query("insert into options_journal (organisation_id, option, avant, apres, par_nom) values ($1, 'banque', false, true, 'Éditeur essai'), ($1, 'whatsapp', false, true, 'Éditeur essai')", [org]);
  return { org, ent, u };
}
horsEtatFinal("effet des retours Banque sur les journaux, sans puis avec la 215 : c'est le sujet du contrôle", 8);
const retourBanque = async (db) => { for (const f of [...SANS_LISTES, ...RETOURS]) await db.exec(lire(f)); };

// ---- Rouge : sans la 215, les retours effacent la trace ------------------------------------------------------------------------
{
  // L'état de master avant la 215 : toutes les autres migrations, aucune table d'archive.
  const db = await base({ sans215: true });
  await remplir(db);
  const avant = (await un(db, "select count(*)::int n from assistant_journal where usage like 'banque%'")).n + (await un(db, "select count(*)::int n from options_journal where option = 'banque'")).n;
  await retourBanque(db);
  const reste = (await un(db, "select count(*)::int n from assistant_journal where usage like 'banque%'")).n + (await un(db, "select count(*)::int n from options_journal where option = 'banque'")).n;
  const archive = (await un(db, "select to_regclass('public.journaux_archives') t")).t;
  ok(avant === 3 && reste === 0 && archive === null, "sans la 215 (état de master) : les retours Banque effacent les trois lignes sans aucune trace (défaut R407-12 reproduit)");
}

// ---- Vert : avec la 215 --------------------------------------------------------------------------------------------------------
const db = await base();
await db.exec(lire(ARCHIVES));
ok(true, "la 215 se rejoue sans erreur");
const { org, ent, u } = await remplir(db);
// La purge annuelle (migration 27) n'est pas archivée.
await db.query("insert into assistant_journal (user_id, entite_id, usage, statut, cree_le) values ($1, $2, 'banque', 'ok', now() - interval '400 days')", [u, ent]);
await db.query("insert into assistant_journal (user_id, entite_id, usage, statut) values ($1, $2, 'lire', 'ok')", [u, ent]);
ok((await un(db, "select count(*)::int n from assistant_journal where cree_le < now() - interval '365 days'")).n === 0, "la purge annuelle a supprimé la ligne de plus d'un an");
ok((await un(db, "select count(*)::int n from journaux_archives")).n === 0, "la purge annuelle n'est pas archivée");
// Suppressions en cascade (entreprise, puis organisation) : les lignes Banque restent dans l'archive, avec leur organisation.
{
  const B = (await un(db, "insert into organisations (nom, fuseau, langue, options) values ('Agence Essai B', 'Europe/Paris', 'fr', '{}') returning id")).id;
  const entB = (await un(db, "insert into entites (nom, slug, organisation_id) values ('Entreprise B', 'essai-b', $1) returning id", [B])).id;
  const uB = (await un(db, "insert into auth.users (email) values ('admin-b@essai.local') returning id")).id;
  await db.query("update profils set organisation_id = $2 where user_id = $1", [uB, B]);
  await db.query("insert into assistant_journal (user_id, entite_id, usage, statut) values ($1, $2, 'banque', 'ok')", [uB, entB]);
  await db.query("insert into options_journal (organisation_id, option, avant, apres) values ($1, 'banque', false, true)", [B]);
  // L'entreprise d'abord (assistant_journal suit par cascade), puis l'organisation (options_journal suit par cascade).
  await db.query("delete from entites where id = $1", [entB]);
  await db.query("delete from profils where user_id = $1", [uB]);
  await db.query("delete from organisations where id = $1", [B]);
  ok((await un(db, "select count(*)::int n from journaux_archives where organisation_id = $1", [B])).n === 2, "organisation supprimée en cascade : ses deux lignes Banque restent archivées sous son identifiant");
  await db.query("delete from journaux_archives where organisation_id = $1", [B]);
}

await retourBanque(db);
const lignes = (await db.query("select journal, ligne from journaux_archives order by id")).rows;
ok(lignes.filter((l) => l.journal === "assistant_journal").map((l) => l.ligne.usage).sort().join(",") === "banque,banque_pdf", "retour-205 : les deux lignes IA de la Banque sont archivées");
ok(lignes.some((l) => l.journal === "assistant_journal" && Number(l.ligne.cout_estime_usd) === 0.42), "le coût est gardé");
ok(lignes.filter((l) => l.journal === "options_journal").length === 1 && lignes.find((l) => l.journal === "options_journal").ligne.par_nom === "Éditeur essai", "retour-200 : le changement d'option Banque est archivé avec son auteur");
ok((await un(db, "select count(*)::int n from options_journal where option = 'whatsapp'")).n === 1 && (await un(db, "select count(*)::int n from assistant_journal where usage = 'agent'")).n === 1, "les lignes hors Banque restent dans leur journal");
await db.query("delete from options_journal where option = 'whatsapp'");
ok((await un(db, "select count(*)::int n from journaux_archives where journal = 'options_journal'")).n === 1, "une ligne hors Banque supprimée n'est pas archivée");

ok(lignes.length === 3, "trois lignes archivées");
ok((await un(db, "select count(*)::int n from journaux_archives where organisation_id = $1", [org])).n === 3, "chaque ligne archivée porte son organisation (export par organisation)");

// Personne ne lit l'archive par l'API.
await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false);`);
let lu = null;
try { lu = (await db.query("select count(*)::int n from journaux_archives")).rows[0].n; } catch (e) { lu = "refus"; }
await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
ok(lu === "refus" || lu === 0, `une session connectée ne lit pas l'archive (${lu})`);

// Les migrations Banque rejouées après le retour, puis le retour 215 : l'archive reste.
for (const f of BANQUE) await db.exec(lire(f));
// Le retour 205 emporte le déclencheur que la 255 pose sur les rapprochements (suivi des nets payés) : après un retour puis un rejeu de la
// Banque, la 255 se rejoue aussi (mise-en-route.md). Sans cela la base ne redevient pas celle d'aujourd'hui.
for (const f of [...migrations.filter((n) => [255, 261].includes(NUM(n))), ...AVEC_LISTES]) await db.exec(lire(f));
for (let i = 0; i < 2; i++) await db.exec(lire("retour-215-journaux-archives.sql"));
ok((await un(db, "select count(*)::int n from pg_trigger where tgname = 'journaux_archiver'")).n === 0, "retour-215 retire les déclencheurs, rejoué sans erreur");
ok((await un(db, "select count(*)::int n from journaux_archives")).n === 3, "retour-215 garde l'archive");
await db.exec(lire(ARCHIVES));
ok((await un(db, "select count(*)::int n from pg_trigger where tgname = 'journaux_archiver'")).n === 2, "la 215 repasse après son retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
