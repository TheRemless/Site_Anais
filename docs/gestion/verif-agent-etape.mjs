// Vérifie les migrations 140 (étape en cours de l'Assistant) et 141 (un message gardé une seule fois) sur un Postgres en mémoire : schema.sql puis toutes les migrations.
// L'étape ne s'écrit qu'avec le jeton de la réponse en cours (lu avec « for update »), renouvelle la prise, se vide quand la conversation est
// rendue ou remplacée, ne s'écrit jamais par une mise à jour ordinaire ; une autre personne ne la note pas ; rejeu ; retour. Données fictives.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-agent-etape.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
create publication supabase_realtime;
`;
const MIG = "migration-140-agent-etape.sql";
const RETOUR = "retour-140-agent-etape.sql";
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
ok(migrations.includes(MIG) && migrations.indexOf(MIG) > migrations.indexOf("migration-133-assistant-equipe.sql"), "la migration 140 passe après la 133, sur une base vide");
for (const f of migrations) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ent = {};
for (const s of ["ztp", "secret", "taxi"]) ent[s] = (await un("select id from entites where slug = $1", [s])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const U = {};
for (const k of ["nani", "mook", "adminZtp"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}', actif = true where user_id in (${Object.values(U).map((x) => `'${x}'`).join(",")})`);
const membre = (k, s, role) => db.exec(`insert into membres values ('${U[k]}', '${ent[s]}', (select id from roles where entite_id = '${ent[s]}' and nom = '${role}')) on conflict do nothing`);
await membre("nani", "secret", "Éditeur");
await membre("mook", "secret", "Éditeur");
await membre("adminZtp", "ztp", "Administrateur");
const comme = (k, sql, p) => essaie(U[k], sql, p);
const conv = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Course test') returning id, reponse_etape", [ent.secret])).rows[0];
ok(conv && conv.reponse_etape === null, "une conversation neuve n'a pas d'étape");
const etat = async () => un("select reponse_etape, reponse_le, reponse_jeton from agent_conversations where id = $1", [conv.id]);
const prise = (await comme("nani", "select prendre_agent_conversation($1) r", [conv.id])).rows[0].r;
ok(prise.ok === true && prise.jeton, "la réponse prend la conversation (migration 133)");
const noter = (k, jeton, e) => comme(k, "select noter_agent_etape($1, $2, $3) r", [conv.id, jeton, e]);

console.log("== Étape ==");
await db.exec(`update agent_conversations set reponse_le = now() - interval '2 minutes 50 seconds' where id = '${conv.id}'`);
const r1 = await noter("nani", prise.jeton, "planifier_course");
ok(r1.ok && r1.rows[0].r === true, "l'étape se note avec le jeton");
const e1 = await etat();
ok(e1.reponse_etape === "planifier_course", "… elle est lue par la conversation");
ok(Date.now() - new Date(e1.reponse_le).getTime() < 60_000, "… et la prise est renouvelée (plus de reprise au bout de 3 minutes pendant le travail)");
ok((await noter("nani", "00000000-0000-4000-8000-000000000000", "chercher_catalogue")).rows[0].r === false && (await etat()).reponse_etape === "planifier_course", "un autre jeton ne note rien");
const mook = await noter("mook", prise.jeton, "lire_dossier");
ok(!mook.ok || mook.rows[0].r === false, "une autre saisie qui ne lit pas la conversation ne note rien, même avec le jeton");
ok((await noter("adminZtp", prise.jeton, "lire_dossier")).rows?.[0]?.r !== true, "ZTP ne note rien chez Secret");
await noter("nani", prise.jeton, "<script>alert(1)</script> PLANIFIER");
ok(/^[a-z_]*$/.test((await etat()).reponse_etape || ""), "l'étape reste un code court (lettres et _), jamais un texte libre");
await noter("nani", prise.jeton, "x".repeat(200));
ok(((await etat()).reponse_etape || "").length <= 60, "60 caractères au plus");
const direct = await comme("nani", "update agent_conversations set reponse_etape = 'fausse', titre = 'Renommée' where id = $1 returning titre, reponse_etape", [conv.id]);
ok(direct.ok && direct.rows[0].titre === "Renommée" && direct.rows[0].reponse_etape !== "fausse", "une mise à jour ordinaire n'écrit pas l'étape (déclencheur)");

console.log("== Fin de la réponse ==");
await noter("nani", prise.jeton, "proposer_reponse");
const rendu = (await comme("nani", "select rendre_agent_conversation($1, $2) r", [conv.id, prise.jeton])).rows[0].r;
const e2 = await etat();
ok(rendu === true && e2.reponse_etape === null && e2.reponse_jeton === null, "conversation rendue : plus d'étape");
ok((await noter("nani", prise.jeton, "reflechir")).rows[0].r === false && (await etat()).reponse_etape === null, "une étape arrivée après la fin ne se note pas");
const p2 = (await comme("nani", "select prendre_agent_conversation($1) r", [conv.id])).rows[0].r;
await noter("nani", p2.jeton, "lire_dossier");
const rp = (await comme("nani", "select remplacer_agent_conversation($1, $2) r", [conv.id, p2.jeton])).rows[0].r;
ok(rp.ok === true && (await etat()).reponse_etape === null, "discussion pleine remplacée : l'ancienne n'a plus d'étape");
ok((await un("select reponse_etape from agent_conversations where id = $1", [rp.id])).reponse_etape === null, "… et la nouvelle commence sans étape");

console.log("== Migration 141 : un message n'est gardé qu'une fois ==");
const c2 = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Envoi test') returning id", [ent.secret])).rows[0];
const ENVOI = "11111111-2222-4333-8444-555555555555";
const prendreEnvoi = (k, env) => comme(k, "select prendre_agent_conversation_envoi($1, $2) r", [c2.id, env]);
const pe1 = (await prendreEnvoi("nani", ENVOI)).rows[0].r;
ok(pe1.ok === true && pe1.jeton, "premier envoi : la conversation est prise");
const ins = await comme("nani", "insert into agent_messages (conversation_id, role, contenu, envoi_id) values ($1, 'user', '[{\"type\":\"text\",\"text\":\"Bonjour\"}]', $2) returning id", [c2.id, ENVOI]);
ok(ins.ok, "le message est gardé avec son identifiant d'envoi");
await comme("nani", "select rendre_agent_conversation($1, $2)", [c2.id, pe1.jeton]);
const pe2 = (await prendreEnvoi("nani", ENVOI)).rows[0].r;
ok(pe2.ok === false && pe2.raison === "deja_recu", "renvoi du même message : refusé « deja_recu », sans prise");
ok((await un("select reponse_jeton from agent_conversations where id = $1", [c2.id])).reponse_jeton === null, "… et la conversation reste libre");
const double = await comme("nani", "insert into agent_messages (conversation_id, role, contenu, envoi_id) values ($1, 'user', '[]', $2)", [c2.id, ENVOI]);
ok(!double.ok, "même passé directement, un second message au même identifiant est refusé (index unique)");
ok((await comme("nani", "select agent_envoi_connu($1) c", [ENVOI])).rows[0].c === c2.id, "agent_envoi_connu retrouve la conversation (pas de seconde conversation)");
ok((await comme("mook", "select agent_envoi_connu($1) c", [ENVOI])).rows[0].c === null, "… jamais pour une personne qui ne lit pas la conversation");
ok((await prendreEnvoi("nani", "22222222-2222-4333-8444-555555555555")).rows[0].r.ok === true, "un autre message se prend normalement");
const sansEnvoi = await comme("nani", "insert into agent_messages (conversation_id, role, contenu) values ($1, 'assistant', '[]'), ($1, 'assistant', '[]')", [c2.id]);
ok(sansEnvoi.ok, "les messages sans identifiant (réponses, messages d'avant) ne sont pas concernés");

const ENVOI2 = "33333333-2222-4333-8444-555555555555";
const n1 = await comme("nani", "insert into agent_conversations (entite_id, titre, envoi_id) values ($1, 'Neuve', $2) returning id", [ent.secret, ENVOI2]);
const n2 = await comme("nani", "insert into agent_conversations (entite_id, titre, envoi_id) values ($1, 'Doublon', $2) returning id", [ent.secret, ENVOI2]);
ok(n1.ok && !n2.ok && /unique|duplicate/i.test(n2.err || ""), "un renvoi avant que le message soit gardé ne crée pas une seconde conversation (R372-05)");
ok((await comme("nani", "select agent_envoi_connu($1) c", [ENVOI2])).rows[0].c === n1.rows[0].id, "… et agent_envoi_connu la retrouve");

console.log("== Rejeu et retour en arrière ==");
horsEtatFinal("rejeux et retours de la 141 puis de la 140", 9);
await db.exec(lire("migration-141-agent-envoi-unique.sql"));
ok((await un("select count(*)::int n from pg_proc where proname = 'prendre_agent_conversation_envoi'")).n === 1, "la migration 141 se rejoue sans effet");
await db.exec(lire("retour-141-agent-envoi-unique.sql"));
ok((await un("select count(*)::int n from information_schema.columns where table_name = 'agent_messages' and column_name = 'envoi_id'")).n === 0 && !(await un("select count(*)::int n from pg_proc where proname in ('prendre_agent_conversation_envoi', 'agent_envoi_connu')")).n, "retour 141 : colonne et fonctions retirées");
await db.exec(lire("migration-141-agent-envoi-unique.sql"));
await db.exec(lire(MIG));
ok((await un("select count(*)::int n from information_schema.columns where table_name = 'agent_conversations' and column_name = 'reponse_etape'")).n === 1, "la migration 140 se rejoue sans effet");
await db.exec(lire(RETOUR));
ok((await un("select count(*)::int n from information_schema.columns where table_name = 'agent_conversations' and column_name = 'reponse_etape'")).n === 0, "retour : colonne retirée");
ok(!(await un("select count(*)::int n from pg_proc where proname = 'noter_agent_etape'")).n, "retour : fonction retirée");
// La discussion qui a remplacé l'ancienne est encore prise par la réponse en cours (jeton de remplacer_agent_conversation) : rendue d'abord.
ok((await comme("nani", "select rendre_agent_conversation($1, $2) r", [rp.id, rp.jeton])).rows[0].r === true, "retour : la réponse en cours se rend avec son jeton");
const p3 = (await comme("nani", "select prendre_agent_conversation($1) r", [rp.id])).rows[0].r;
ok(p3.ok === true && (await comme("nani", "select rendre_agent_conversation($1, $2) r", [rp.id, p3.jeton])).rows[0].r === true, "retour : prendre et rendre marchent comme avec la 133");
ok((await comme("nani", "update agent_conversations set titre = 'Après retour' where id = $1 returning titre", [rp.id])).rows[0].titre === "Après retour", "retour : une conversation se renomme comme avant");
await db.exec(lire(MIG));
ok((await un("select count(*)::int n from pg_proc where proname = 'noter_agent_etape'")).n === 1, "et la 140 se repose après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
