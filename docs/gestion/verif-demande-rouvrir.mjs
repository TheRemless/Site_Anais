// Vérifie la migration 280 (remettre en attente une demande du site déjà traitée, D18 b) sur un Postgres en mémoire : schema.sql puis toutes les
// migrations. Refusée ou classée : elle redevient « à traiter » ; confirmée : seulement si son dossier n'existe plus ou est annulé. Droits : lire les
// demandes du site et écrire les dossiers de son entreprise ; une autre entreprise ne touche à rien. La garde « une fois » (72) reste entière pour
// tout le reste ; retour et rejeu.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-demande-rouvrir.mjs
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
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
for (const f of migrations) await db.exec(lire(f));
ok(migrations.includes("migration-280-demande-rouvrir.sql"), "la migration 280 est jouée avec les autres, dans l'ordre");

async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

const ent = {};
for (const sl of ["secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
const u = {};
for (const k of ["nani", "mook", "lecteur", "taxi"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Mook test', 'toute', array['clients.lire', 'clients.ecrire', 'dossiers.lire', 'dossiers.ecrire', 'partenaires.lire']),
  ('${ent.secret}', 'Lecteur test', 'toute', array['clients.lire', 'dossiers.lire'])`);
const membre = (user, entite, role) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${role}')) on conflict do nothing`);
await membre("nani", ent.secret, "Administrateur");
await membre("mook", ent.secret, "Mook test");
await membre("lecteur", ent.secret, "Lecteur test");
await membre("taxi", ent.taxi, "Administrateur");

let n = 0;
const demande = async (statut, { dossier = null, decision = {} } = {}) => {
  const id = (await un(`insert into demandes_site (entite_id, marque, ref, produit_id, produit, date_service, adultes, nom, telephone) values ($1, 'secret', $2, '4-islands', '4 Islands', current_date + 3, 2, 'Client test', '+66800000000') returning id`, [ent.secret, `R280-${++n}`])).id;
  // Écrit comme l'écran l'a fait à l'époque (sans personne connectée, la garde « une fois » laisse passer).
  if (statut !== "nouvelle") await db.query("update demandes_site set statut = $2, dossier_id = $3, decision = $4::jsonb where id = $1", [id, statut, dossier, JSON.stringify(decision)]);
  return id;
};
const dossier = async ({ annule = false } = {}) => {
  const c = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Test', $2) returning id", [ent.secret, "C280-" + ++n])).id;
  return (await un("insert into dossiers (entite_id, ref, client_id, annule) values ($1, $2, $3, $4) returning id", [ent.secret, "EX-280-" + n, c, annule])).id;
};
const rouvrir = async (user, id) => { const r = await essaie(user, "select demande_site_rouvrir($1) r", [id]); return r.ok ? r.rows[0].r : { erreur: r.err }; };
const lue = (id) => un("select statut, dossier_id, traitee_le, traitee_par, decision from demandes_site where id = $1", [id]);

console.log("== Structure ==");
ok((await un("select prosecdef s from pg_proc where proname = 'demande_site_rouvrir'")).s === true, "security definer, search_path fixé");
ok((await un("select has_function_privilege('anon', 'demande_site_rouvrir(uuid)', 'execute') a")).a === false, "le public ne l'appelle pas");
ok(/for update/.test(lire("migration-280-demande-rouvrir.sql")), "la demande (et le dossier) se relisent sous verrou");

console.log("== Refusée, classée : de nouveau à traiter ==");
for (const statut of ["refusee", "classee"]) {
  const id = await demande(statut, { decision: { motif: "complet" } });
  const r = await rouvrir(u.mook, id);
  const x = await lue(id);
  ok(r.ok === true && r.motif === "rouverte" && x.statut === "nouvelle" && x.traitee_le === null && x.traitee_par === null, `${statut} : remise en attente, sans traitement`);
  const trace = (x.decision.rouvertes || []).at(-1) || {};
  ok(trace.statut === statut && trace.par === u.mook && x.decision.motif === "complet", `${statut} : la trace dit d'où elle revient et qui l'a fait, le motif d'avant reste lisible`);
  const deux = await rouvrir(u.nani, id);
  ok(deux.ok === false && deux.motif === "deja", `${statut} : la remettre deux fois : rien de plus`);
  await db.query("update demandes_site set statut = $2 where id = $1", [id, statut]);
  ok((await rouvrir(u.nani, id)).ok === true && (await lue(id)).decision.rouvertes.length === 2, `${statut} : traitée de nouveau puis remise en attente : les deux remises restent dans la trace`);
}

console.log("== Confirmée : seulement sans dossier vivant ==");
{
  const vivant = await dossier();
  const id = await demande("confirmee", { dossier: vivant, decision: { final: {} } });
  const r = await rouvrir(u.nani, id);
  ok(r.ok === false && r.motif === "dossier_actif" && (await lue(id)).statut === "confirmee", "dossier vivant : refusé, rien ne change");
  await db.query("update dossiers set annule = true where id = $1", [vivant]);
  const r2 = await rouvrir(u.nani, id);
  const x = await lue(id);
  ok(r2.ok === true && x.statut === "nouvelle" && x.dossier_id === null && !("final" in x.decision) && x.decision.rouvertes.at(-1).dossier_id === vivant, "dossier annulé : remise en attente, le lien part, la trace garde le dossier d'avant");
  // Dossier à la corbeille : il peut revenir, la demande attend (sinon, rétabli, il ferait un second dossier pour une seule demande).
  const parti = await dossier();
  const id2 = await demande("confirmee", { dossier: parti, decision: { final: {} } });
  ok((await essaie(u.nani, "delete from dossiers where id = $1", [parti])).ok && (await lue(id2)).dossier_id === null, "dossier mis à la corbeille : le lien part avec lui");
  const r3 = await rouvrir(u.mook, id2);
  ok(r3.ok === false && r3.motif === "corbeille" && (await lue(id2)).statut === "confirmee", "dossier dans la corbeille : refusé (corbeille), rien ne change");
  const corb = (await un("select id from corbeille where table_name = 'dossiers' and ligne ->> 'id' = $1", [parti])).id;
  const rest = await essaie(u.nani, "select restaurer_dossier($1) r", [corb]);
  ok(rest.ok && (await lue(id2)).dossier_id === parti, `dossier rétabli : la demande retrouve son lien (${rest.err || "ok"})`);
  ok((await essaie(u.nani, "delete from dossiers where id = $1", [parti])).ok, "remis à la corbeille");
  await db.query("delete from corbeille where table_name = 'dossiers' and ligne ->> 'id' = $1", [parti]);
  const r4 = await rouvrir(u.mook, id2);
  ok(r4.ok === true && (await lue(id2)).statut === "nouvelle", "supprimé définitivement : remise en attente");
}

console.log("== Droits ==");
{
  const id = await demande("refusee");
  ok((await rouvrir(u.lecteur, id)).motif === "droit" && (await lue(id)).statut === "refusee", "sans « dossiers.ecrire » : refusé");
  ok((await rouvrir(u.taxi, id)).motif === "introuvable" && (await lue(id)).statut === "refusee", "une autre entreprise ne la voit pas");
  const direct = await essaie(u.mook, "update demandes_site set statut = 'nouvelle' where id = $1", [id]);
  ok(!direct.ok && (await lue(id)).statut === "refusee", "la garde « une fois » reste : pas de retour en arrière direct");
  ok((await rouvrir(u.mook, "00000000-0000-4000-8000-000000000000")).motif === "introuvable", "une demande inconnue : introuvable");
}

horsEtatFinal("retour arrière et rejeu de la migration 280", 1);
{
  await db.exec(lire("retour-280-demande-rouvrir.sql"));
  ok(!(await un("select count(*)::int n from pg_proc where proname = 'demande_site_rouvrir'")).n, "retour : la fonction disparaît");
  await db.exec(lire("migration-280-demande-rouvrir.sql"));
  await db.exec(lire("migration-280-demande-rouvrir.sql"));
  ok((await un("select count(*)::int n from pg_proc where proname = 'demande_site_rouvrir'")).n === 1, "et la migration se rejoue");
}

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
