// Vérifie la migration 148 (attribution des conversations WhatsApp) sur un Postgres en mémoire : qui attribue (répondre), à qui (une
// personne qui lit WhatsApp dans l'organisation), journal, événement de notification, rien sans changement, appels directs refusés.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-attribution.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, horsEtatFinal } from "./verif-migrations.mjs";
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
ok(migrations.includes("migration-148-whatsapp-attribution.sql"), "la migration 148 passe avec les autres, sur une base vide");
// Sa migration rejouée à sa place (« se rejoue sans erreur »), jamais après les suivantes, qu'elle déferait (PR 420).
for (const f of avecRejeu(migrations, "migration-148-whatsapp-attribution.sql")) await db.exec(lire(f));
ok(true, "la migration 148 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, p = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
const u = {};
for (const k of ["admin", "adminTaxi", "lecteur", "repondeur", "regleur", "employe", "ancienAdmin", "ztp"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
const role = (nom, perms, portee = "toute", e = ent.secret) => db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, $3, $4::text[])", [e, nom, portee, `{${perms.join(",")}}`]);
await role("Lecture WhatsApp", ["dossiers.lire", "whatsapp.lire"]);
await role("Réponse WhatsApp", ["dossiers.lire", "whatsapp.lire", "whatsapp.repondre"]);
await role("Réglages WhatsApp", ["whatsapp.lire", "whatsapp.regler"]);
await role("Saisie", ["dossiers.lire", "dossiers.ecrire", "clients.lire"]);
const membre = (user, entite, r) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${r}')) on conflict do nothing`);
await membre("admin", ent.secret, "Administrateur");
await membre("adminTaxi", ent.taxi, "Administrateur");
await membre("lecteur", ent.secret, "Lecture WhatsApp");
await membre("repondeur", ent.secret, "Réponse WhatsApp");
await membre("regleur", ent.secret, "Réglages WhatsApp");
await membre("employe", ent.secret, "Saisie");
await membre("ztp", ent.ztp, "Administrateur");

const TEL = "+66800000009";
const CONV = (await un("select whatsapp_ranger($1, $2, null, $3::jsonb) r", [ORG, TEL, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Hello", medias: [], envoye_le: new Date().toISOString() })])).r.conversation_id;
await db.query("update whatsapp_conversations set entite_id = $1 where id = $2", [ent.secret, CONV]);
await db.query("update profils set nom = 'Personne qui répond' where user_id = $1", [u.repondeur]);
const attribuer = (qui, a) => essaie(u[qui], "select whatsapp_attribuer($1, $2) r", [CONV, a]);
const conv = () => un("select assigne_a, assigne_le from whatsapp_conversations where id = $1", [CONV]);
const journal = async () => (await db.query("select de, vers, par from whatsapp_attributions where conversation_id = $1 order by id", [CONV])).rows;
const evts = async () => (await db.query("select details from notifications_evenements where type = 'whatsapp.conversation_attribuee' and conversation_id = $1 order by id", [CONV])).rows;

let r = await attribuer("repondeur", u.repondeur);
ok(r.ok && r.rows[0].r.change === true && (await conv()).assigne_a === u.repondeur, "« Me l'attribuer » : qui répond se l'attribue");
ok((await journal()).length === 1 && (await journal())[0].par === u.repondeur && (await journal())[0].de === null, "journal : qui, de qui (personne), vers qui");
ok((await evts()).length === 1 && (await evts())[0].details.vers === u.repondeur, "événement « whatsapp.conversation_attribuee » par le point de passage unique");
r = await attribuer("repondeur", u.repondeur);
ok(r.ok && r.rows[0].r.change === false && (await journal()).length === 1 && (await evts()).length === 1, "même personne : rien ne change, rien n'est journalisé");
r = await attribuer("admin", u.lecteur);
ok(r.ok && (await conv()).assigne_a === u.lecteur, "attribuer à un collègue qui lit WhatsApp");
ok((await journal())[1].de === u.repondeur && (await journal())[1].vers === u.lecteur, "journal : de l'un vers l'autre");
r = await attribuer("admin", u.employe);
ok(!r.ok && /personne_sans_acces/.test(r.err), "jamais à quelqu'un qui ne lit pas WhatsApp");
r = await attribuer("admin", u.ztp);
ok(!r.ok && /personne_sans_acces/.test(r.err), "ni à quelqu'un d'une entreprise sans WhatsApp");
r = await attribuer("lecteur", u.lecteur);
ok(!r.ok && /droit_manquant/.test(r.err), "lire ne suffit pas pour attribuer");
r = await attribuer("employe", u.repondeur);
ok(!r.ok && /droit_manquant/.test(r.err), "l'employé sans droit ne peut pas attribuer (appel direct)");
r = await essaie(u.admin, "update whatsapp_conversations set assigne_a = $1 where id = $2", [u.admin, CONV]);
ok(!r.ok, "personne n'écrit assigne_a directement");
r = await essaie(u.admin, "insert into whatsapp_attributions (organisation_id, conversation_id, vers) values ($1, $2, $3)", [ORG, CONV, u.admin]);
ok(!r.ok, "ni le journal");
r = await attribuer("repondeur", null);
ok(r.ok && (await conv()).assigne_a === null && (await conv()).assigne_le === null, "retirer l'attribution");
// Lecture du journal et de l'équipe
r = await essaie(u.lecteur, "select count(*)::int n from whatsapp_attributions");
ok(r.ok && r.rows[0].n === 3, "qui lit la boîte lit le journal");
r = await essaie(u.employe, "select count(*)::int n from whatsapp_attributions");
ok(r.ok && r.rows[0].n === 0, "l'employé non");
r = await essaie(u.lecteur, "select user_id, nom from whatsapp_equipe()");
const ids = (r.rows || []).map((x) => x.user_id);
ok(r.ok && ids.includes(u.repondeur) && ids.includes(u.admin) && ids.includes(u.lecteur) && !ids.includes(u.employe) && !ids.includes(u.ztp), "whatsapp_equipe : ceux qui lisent WhatsApp, pas les autres");
ok((r.rows || []).find((x) => x.user_id === u.repondeur).nom === "Personne qui répond", "avec leur nom");
r = await essaie(u.employe, "select * from whatsapp_equipe()");
ok(r.ok && r.rows.length === 0, "l'employé n'obtient pas la liste de l'équipe");
r = await essaie(u.admin, "select whatsapp_lit_pour($1, $2)", [u.admin, ORG]);
ok(!r.ok, "whatsapp_lit_pour ne s'appelle pas depuis l'outil");

// Autre organisation (relecture de sécurité) : ni attribuer vers elle, ni voir son équipe, ni un brouillon chez nous.
const org2 = (await un("insert into organisations (nom) values ('Autre agence') returning id")).id;
const sec2 = (await un("insert into entites (organisation_id, nom, slug) values ($1, 'Secret 2', 'secret-2') returning id", [org2])).id;
const etr = (await un("insert into auth.users (email) values ('etranger@test') returning id")).id;
await db.query("update profils set organisation_id = $1, super_admin = true where user_id = $2", [org2, etr]);
r = await attribuer("admin", etr);
ok(!r.ok && /personne_sans_acces/.test(r.err), "jamais vers une personne d'une autre organisation");
r = await essaie(etr, "select user_id from whatsapp_equipe()");
ok(r.ok && !r.rows.some((x) => x.user_id === u.repondeur), "l'équipe d'une autre organisation reste invisible");
r = await essaie(etr, "select whatsapp_garder_brouillon($1, null, 'x')", [CONV]);
ok(!r.ok && /droit_manquant/.test(r.err), "ni un brouillon sur une conversation d'une autre organisation");
r = await essaie(etr, "select whatsapp_attribuer($1, $2)", [CONV, etr]);
ok(!r.ok && /droit_manquant/.test(r.err), "ni attribuer une conversation d'une autre organisation");

horsEtatFinal("retour arrière et rejeu de la migration 148", 1);
await db.exec(lire("retour-148-whatsapp-attribution.sql"));
const col = await un("select count(*)::int n from information_schema.columns where table_name = 'whatsapp_conversations' and column_name in ('assigne_a', 'assigne_le')");
ok(col.n === 0, "retour en arrière : colonnes, journal et fonctions retirés");
await db.exec(lire("migration-148-whatsapp-attribution.sql"));
ok(true, "la migration 148 repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
