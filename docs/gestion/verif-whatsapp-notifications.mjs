// Vérifie la migration 147 (point de passage unique des notifications WhatsApp) sur un Postgres en mémoire : un message reçu et un envoi
// en échec écrivent un événement sans texte, rien d'autre ; personne ne lit ni n'écrit la table depuis l'outil ; retour en arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-notifications.mjs   (depuis un dossier où @electric-sql/pglite est installé)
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
ok(migrations.includes("migration-147-whatsapp-notifications.sql"), "la migration 147 passe avec les autres, sur une base vide");
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire("migration-147-whatsapp-notifications.sql"));
ok(true, "la migration 147 se rejoue sans erreur");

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

const evts = async () => (await db.query("select type, conversation_id, message_id, details from notifications_evenements order by id")).rows;
const msg = (sens, texte, extra = {}) => JSON.stringify({ sens, origine: sens === "entrant" ? "client" : "gestion", type: "text", texte, medias: [], envoye_le: new Date().toISOString(), ...extra });
const r1 = (await un("select whatsapp_ranger($1, '+66800000008', null, $2::jsonb) r", [ORG, msg("entrant", "Code zqx-texte-du-client-zqx secret")])).r;
let e = await evts();
ok(e.length === 1 && e[0].type === "whatsapp.message_recu" && e[0].message_id === r1.message_id, "un message reçu écrit « whatsapp.message_recu »");
ok(!JSON.stringify(e[0]).includes("zqx-texte-du-client-zqx"), "aucun texte de message dans l'événement (marqueur hors a-f : jamais dans un uuid)");
const r2 = (await un("select whatsapp_ranger($1, '+66800000008', null, $2::jsonb) r", [ORG, msg("sortant", "Réponse", { statut_envoi: "envoi" })])).r;
ok((await evts()).length === 1, "un message envoyé n'écrit rien");
await db.query("update whatsapp_messages set statut_envoi = 'envoye' where id = $1", [r2.message_id]);
ok((await evts()).length === 1, "un statut « envoyé » n'écrit rien");
await db.query("update whatsapp_messages set statut_envoi = 'echec', erreur_envoi = '131047' where id = $1", [r2.message_id]);
e = await evts();
ok(e.length === 2 && e[1].type === "whatsapp.envoi_echoue" && e[1].details.erreur === "131047", "un envoi en échec écrit « whatsapp.envoi_echoue »");
await db.query("update whatsapp_messages set statut_envoi = 'echec' where id = $1", [r2.message_id]);
ok((await evts()).length === 2, "un second passage en échec n'écrit rien de plus");
let r = await essaie(u.a, "select * from notifications_evenements");
ok(!r.ok || r.rows.length === 0, "un administrateur ne lit pas la table depuis l'outil");
r = await essaie(u.a, "insert into notifications_evenements (type, organisation_id) values ('whatsapp.message_recu', $1)", [ORG]);
ok(!r.ok, "ni n'y écrit");
r = await essaie(u.a, "select whatsapp_signaler('whatsapp.message_recu', $1, null, null, '{}')", [ORG]);
ok(!r.ok, "ni n'appelle whatsapp_signaler");
let refus = null;
try { await db.query("select whatsapp_signaler('autre.chose', $1, null, null, '{}')", [ORG]); } catch (x) { refus = x.message; }
ok(refus && /check/i.test(refus), "seulement les trois types prévus");
// R371-06 : purger_whatsapp efface les événements de plus de 30 jours, traités ou non, de l'organisation seulement.
const AUTRE = (await un("insert into organisations (nom) values ('Autre org R371') returning id")).id;
await db.query("insert into notifications_evenements (type, organisation_id, cree_le, traite_le) values ('whatsapp.message_recu', $1, now() - interval '31 days', null), ('whatsapp.message_recu', $1, now() - interval '40 days', now() - interval '39 days'), ('whatsapp.message_recu', $1, now() - interval '29 days', null), ('whatsapp.message_recu', $2, now() - interval '31 days', null)", [ORG, AUTRE]);
const avantPurge = (await un("select count(*)::int n from notifications_evenements where organisation_id = $1", [ORG])).n;
await db.query("select * from purger_whatsapp($1)", [ORG]);
const vieux = (await un("select count(*)::int n from notifications_evenements where organisation_id = $1 and cree_le < now() - interval '30 days'", [ORG])).n;
const restent = (await un("select count(*)::int n from notifications_evenements where organisation_id = $1", [ORG])).n;
ok(vieux === 0 && restent === avantPurge - 2, "la purge efface les événements de plus de 30 jours, traités ou non, et garde les récents");
ok((await un("select count(*)::int n from notifications_evenements where organisation_id = $1", [AUTRE])).n === 1, "jamais ceux d'une autre organisation");
// Le corps repris est celui de la migration 64, plus la seule ligne de la purge.
const corps = (f) => { const t = lire(f); const i = t.indexOf("create or replace function purger_whatsapp(org uuid)"); const fin = t.indexOf("$$;", i); return t.slice(i, fin); };
const sans = corps("migration-147-whatsapp-notifications.sql").split("\n").filter((l) => !/notifications_evenements|R371-06/.test(l)).join("\n");
ok(sans === corps("migration-64-whatsapp-fiabilite.sql"), "purger_whatsapp de la 147 = celle de la 64 plus la purge des événements");
ok(corps("retour-147-whatsapp-notifications.sql") === corps("migration-64-whatsapp-fiabilite.sql"), "le retour remet purger_whatsapp de la 64");
horsEtatFinal("retour arrière et rejeu de la migration 147", 3);
await db.exec(lire("retour-147-whatsapp-notifications.sql"));
let apresRetour = null;
try { await db.query("select * from purger_whatsapp($1)", [ORG]); } catch (x) { apresRetour = x.message; }
ok(apresRetour === null, "après le retour, la purge tourne encore (table des événements retirée)");
const t = await un("select count(*)::int n from information_schema.tables where table_name = 'notifications_evenements'");
ok(t.n === 0, "retour en arrière : table et déclencheurs retirés");
await un("select whatsapp_ranger($1, '+66800000008', null, $2::jsonb) r", [ORG, msg("entrant", "Après le retour")]);
ok(true, "un message se range encore après le retour");
await db.exec(lire("migration-147-whatsapp-notifications.sql"));
ok(true, "la migration 147 repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
