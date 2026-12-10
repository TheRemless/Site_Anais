// Vérifie la migration 281 (devis et facture à envoyer dans le résumé du dossier) sur un Postgres en mémoire : schema.sql puis toutes les
// migrations. Matrice : devis jamais parti, parti, remplacé par un nouveau ; facture jamais partie, partie, supprimée ; envoi annulé ; paiement et
// service qui relancent le résumé ; remplissage d'une base qui a servi ; rejeu ; retour puis rejeu ; lecture avec et sans « finances ». Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-resume-envois.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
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
const migrations = migrationsDuDepot();
const M = migrations.find((f) => f.startsWith("migration-281-"));
ok(!!M, "la migration 281 est jouée avec les autres, dans l'ordre");

// La base telle qu'elle est avant la 281, qui a déjà servi ; la 281 et les suivantes viennent ensuite.
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of autour(migrations, M).avant) await db.exec(lire(f));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

const secret = (await un("select id from entites where slug = 'secret'")).id;
const ORG = (await un("select organisation_id from entites where id = $1", [secret])).organisation_id;
const u = {};
for (const k of ["argent", "sans"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values
  ('${secret}', 'Argent test', 'toute', array['dossiers.lire', 'dossiers.ecrire', 'documents.ecrire', 'finances.voir']),
  ('${secret}', 'Sans argent test', 'toute', array['dossiers.lire', 'dossiers.ecrire'])`);
const membre = (user, role) => db.exec(`insert into membres values ('${u[user]}', '${secret}', (select id from roles where entite_id = '${secret}' and nom = '${role}')) on conflict do nothing`);
await membre("argent", "Argent test");
await membre("sans", "Sans argent test");
const comme = async (user, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u[user]}', false);`);
  try { return (await db.query(sql, params)).rows; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};

let n = 0;
async function dossier() {
  n++;
  const c = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Test', $2) returning id", [secret, "Client" + n])).id;
  return (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [secret, "EX-RE-" + n, c])).id;
}
const document = async (d, type, { le = "2026-11-01", envoye = null } = {}) => (await un("insert into documents (entite_id, dossier_id, type, date_emission, envoye_le, contenu) values ($1, $2, $3, $4, $5, $6::jsonb) returning id", [secret, d, type, le, envoye, JSON.stringify({ lignes: [{ id: "L1", kind: "ligne", par: "pp", qte: 1, unite: 1000, libelle: "Service" }], devise: "THB" })])).id;
const etat = async (d) => { const r = await un("select devis_a_envoyer a, facture_a_envoyer f, total, recu from dossiers_resume where dossier_id = $1", [d]); return r ? `${r.a} ${r.f}` : "aucun"; };

// Avant la 281 : trois dossiers qui ont servi.
const ancien = { devis: await dossier(), facture: await dossier(), partis: await dossier() };
await document(ancien.devis, "devis");
await document(ancien.facture, "devis", { envoye: "2026-11-02" });
await document(ancien.facture, "facture");
await document(ancien.partis, "devis", { envoye: "2026-11-02" });
await document(ancien.partis, "facture", { envoye: "2026-11-03" });
const argentAvant = (await db.query("select dossier_id, total, recu, sur_place, a_rembourser, trop_percu, garde, parts::text from dossiers_resume order by dossier_id")).rows;

await db.exec(lire(M));
ok((await etat(ancien.devis)) === "true false", "base qui a servi : le devis jamais parti est à envoyer");
ok((await etat(ancien.facture)) === "false true", "base qui a servi : la facture jamais partie est à envoyer");
ok((await etat(ancien.partis)) === "false false", "base qui a servi : devis et facture partis, rien à envoyer");
const argentApres = (await db.query("select dossier_id, total, recu, sur_place, a_rembourser, trop_percu, garde, parts::text from dossiers_resume order by dossier_id")).rows;
ok(JSON.stringify(argentAvant) === JSON.stringify(argentApres), "les montants du résumé ne bougent pas");
await db.exec(lire(M));
ok((await etat(ancien.devis)) === "true false", "la migration se rejoue sans erreur");
for (const f of autour(migrations, M).apres) await db.exec(lire(f));

// Ensuite : la vie d'un dossier.
const d = await dossier();
const devis = await document(d, "devis");
ok((await etat(d)) === "true false", "devis créé : à envoyer");
await db.query("update documents set envoye_le = '2026-11-02' where id = $1", [devis]);
ok((await etat(d)) === "false false", "devis marqué envoyé : plus rien");
await db.query("update documents set envoye_le = null where id = $1", [devis]);
ok((await etat(d)) === "true false", "envoi annulé : à envoyer de nouveau");
await db.query("update documents set envoye_le = '2026-11-02' where id = $1", [devis]);
const second = await document(d, "devis", { le: "2026-11-05" });
ok((await etat(d)) === "true false", "un nouveau devis pas encore parti compte, pas l'ancien envoyé");
await db.query("delete from documents where id = $1", [second]);
ok((await etat(d)) === "false false", "nouveau devis supprimé : l'ancien, envoyé, fait foi");
const facture = await document(d, "facture", { le: "2026-11-06" });
ok((await etat(d)) === "false true", "facture créée : à envoyer");
await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, '2026-11-06', 100, 'acompte', 'virement')", [secret, d]);
ok((await etat(d)) === "false true", "un paiement relance le résumé sans perdre l'état d'envoi");
await db.query("insert into reservations (entite_id, dossier_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, 'Service', '2026-12-20', 'confirme', 500, true)", [secret, d]);
ok((await etat(d)) === "false true", "un service payé sur place aussi");
await db.query("update documents set envoye_le = '2026-11-07' where id = $1", [facture]);
ok((await etat(d)) === "false false", "facture envoyée");
await db.query("delete from documents where id = $1", [facture]);
ok((await etat(d)) === "false false", "facture supprimée : rien à envoyer");
await document(d, "facture_locale", { le: "2026-11-08" });
ok((await etat(d)) === "false false", "une facture locale ne compte pas");

// Droits : le résumé se lit comme avant ; la fonction du déclencheur reste interne.
ok((await comme("argent", "select devis_a_envoyer from dossiers_resume where dossier_id = $1", [ancien.devis])).length === 1, "avec « finances.voir », l'état d'envoi se lit");
ok((await comme("sans", "select devis_a_envoyer from dossiers_resume where dossier_id = $1", [ancien.devis])).length === 0, "sans « finances.voir », rien ne se lit");
const droitDe = async (role) => (await un(`select has_function_privilege('${role}', 'dossiers_resume_envois()', 'execute') a`)).a;
ok(!(await droitDe("authenticated")) && !(await droitDe("anon")), "dossiers_resume_envois reste interne");

// Retour, puis rejeu.
horsEtatFinal("retour arrière de la migration 281", 2);
await db.exec(lire("retour-281-resume-envois.sql"));
ok((await un("select count(*)::int n from information_schema.columns where table_name = 'dossiers_resume' and column_name in ('devis_a_envoyer', 'facture_a_envoyer')")).n === 0, "retour : les deux colonnes sont retirées");
await db.query("update documents set envoye_le = null where id = $1", [devis]);
ok(true, "retour : écrire un document marche toujours");
await db.exec(lire("retour-281-resume-envois.sql"));
await db.exec(lire(M));
ok((await etat(d)) === "true false", "après le retour, la migration se rejoue et recalcule");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
