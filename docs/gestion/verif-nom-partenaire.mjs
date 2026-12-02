// Vérifie la migration 166 (nom que le partenaire chauffeur lit sur son écran) sur un Postgres en mémoire, avec deux organisations : la reprise
// ne pose « Nani » que pour l'entreprise taxi de Zwald ; partenaire_mon_acces() rend ce seul nom en plus, jamais un réglage ni un net ; un
// partenaire de l'organisation B ne lit jamais le nom de A ; la migration se rejoue sans écraser ; retour en arrière. Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-nom-partenaire.mjs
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
const MIG = "migration-166-nom-partenaire.sql";
const RETOUR = "retour-166-nom-partenaire.sql";
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const numero = (n) => parseInt(n.split("-")[1], 10);
const migrations = migrationsDuDepot();
ok(migrations.includes(MIG), "la migration 166 est là");
for (const f of autour(migrations, MIG).avant) await db.exec(lire(f));

async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
async function anonyme(sql) {
  await db.exec("set role anon; select set_config('request.jwt.claim.sub', '', false);");
  try { const r = await db.query(sql); return { ok: true, rows: r.rows, n: r.affectedRows }; } catch (e) { return { ok: false, err: e.message }; } finally { await db.exec("reset role;"); }
}
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

// ---- Deux organisations : A est Zwald (reprise), B une autre agence ----------------------------------------------------------------------
const ent = {};
for (const sl of ["secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl]))?.id;
const A = (await un("select organisation_id from entites where id = $1", [ent.taxi])).organisation_id;
const B = (await un("insert into organisations (nom, fuseau, langue) values ('Agence B test', 'Europe/Lisbon', 'en') returning id")).id;
ent.b = (await un("insert into entites (organisation_id, slug, nom) values ($1, 'taxi', 'Taxi B test') returning id", [B])).id;
ent.b2 = (await un("insert into entites (organisation_id, slug, nom) values ($1, 'b-excursions', 'Excursions B test') returning id", [B])).id;
const regler = (e, valeur) => db.query("insert into reglages (entite_id, valeur) values ($1, $2::jsonb) on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [e, JSON.stringify(valeur)]);
await regler(ent.taxi, { fonctionnement: "taxi", devise: "THB", responsable: { prenom: "Test", prenom_th: "ทดสอบ" } });
await regler(ent.secret, { fonctionnement: "excursions", devise: "THB" });
await regler(ent.b, { fonctionnement: "taxi", devise: "EUR" });
await regler(ent.b2, { fonctionnement: "excursions", devise: "EUR" });
const valeur = async (e) => (await un("select valeur from reglages where entite_id = $1", [e])).valeur;
const poserAcces = async (nom, org, entite) => {
  const user = (await un("insert into auth.users (email) values ($1) returning id", [nom + "@test"])).id;
  await db.query("update profils set organisation_id = $2 where user_id = $1", [user, org]);
  const fiche = (await un("insert into partenaires (entite_id, nom, contact) values ($1, $2, $3::jsonb) returning id", [entite, "Chauffeur " + nom, JSON.stringify({ personne: "Mr. " + nom })])).id;
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [user, fiche]);
  return user;
};
const u = { a: await poserAcces("a", A, ent.taxi), b: await poserAcces("b", B, ent.b) };
u.autre = (await un("insert into auth.users (email) values ('autre@test') returning id")).id;
const acces = async (user) => essaie(user, "select * from partenaire_mon_acces()");

// Langue des comptes : colonne vide à sa création (migration 13), vide valait français. Un compte de chaque cas, dans les deux organisations.
const compte = async (nom, org, langue) => {
  const user = (await un("insert into auth.users (email) values ($1) returning id", [nom + "@test"])).id;
  await db.query("update profils set organisation_id = $2, langue = $3 where user_id = $1", [user, org, langue]);
  return user;
};
const comptes = { aVide: await compte("a-vide", A, null), aAnglais: await compte("a-en", A, "en"), bVide: await compte("b-vide", B, null) };
await db.query("update profils set langue = null where user_id = $1", [u.a]);
const langueDe = async (user) => (await un("select langue from profils where user_id = $1", [user])).langue;

let r = await acces(u.a);
ok(r.ok && r.rows.length === 1 && Object.keys(r.rows[0]).length === 4, "avant la 166 : quatre colonnes");
await db.exec(lire(MIG));

// ---- Reprise de la langue (R373-01) ---------------------------------------------------------------------------------------------------------
ok((await langueDe(comptes.aVide)) === "fr" && (await langueDe(u.a)) === "fr", "reprise : les comptes de Zwald sans langue restent en français, partenaire compris");
ok((await langueDe(comptes.aAnglais)) === "en", "reprise : un choix « en » de Zwald n'est pas touché");
ok((await langueDe(comptes.bVide)) === null, "reprise : rien pour les comptes de l'organisation B");

// ---- Reprise ------------------------------------------------------------------------------------------------------------------------------
let v = await valeur(ent.taxi);
ok(v.responsable.nom_partenaire === "Nani" && v.responsable.prenom === "Test" && v.responsable.prenom_th === "ทดสอบ", "reprise : « Nani » pour l'entreprise taxi de Zwald, le reste de la personne responsable intact");
ok(!(await valeur(ent.secret)).responsable?.nom_partenaire, "reprise : rien pour l'entreprise d'excursions de Zwald (aucun écran partenaire)");
ok(!(await valeur(ent.b)).responsable?.nom_partenaire && !(await valeur(ent.b2)).responsable?.nom_partenaire, "reprise : rien pour l'organisation B");

// ---- Migrations suivantes ---------------------------------------------------------------------------------------------
// Puis toutes les migrations suivantes du dépôt (chargeur partagé) : la suite vérifie la base telle qu'elle est aujourd'hui.
for (const f of autour(migrations, MIG).apres) await db.exec(lire(f));
ok(true, `puis les migrations suivantes, jusqu'à ${migrations.at(-1)}`);

// ---- La fonction ---------------------------------------------------------------------------------------------------------------------------
r = await acces(u.a);
ok(r.ok && r.rows.length === 1 && r.rows[0].destinataire === "Nani", "le partenaire de Zwald lit « Nani » " + (r.err || ""));
ok(r.ok && Object.keys(r.rows[0]).join() === "partenaire,contact,entreprise,devise,destinataire", "cinq colonnes, rien d'autre : ni réglage entier, ni net");
ok(r.ok && !JSON.stringify(r.rows).includes("ทดสอบ"), "le prénom de la personne responsable ne sort pas");
r = await acces(u.b);
ok(r.ok && r.rows.length === 1 && r.rows[0].destinataire === "" && !JSON.stringify(r.rows).includes("Nani"), "étanchéité : le partenaire de B ne lit pas le nom de A (vide : « l'équipe »)");
await regler(ent.b, { responsable: { nom_partenaire: "  Equipe B test  " } });
r = await acces(u.b);
ok(r.ok && r.rows[0].destinataire === "Equipe B test", "B lit le nom de son entreprise, sans espaces autour");
ok((await acces(u.a)).rows[0].destinataire === "Nani", "étanchéité : A lit toujours le sien");
await regler(ent.b, { responsable: { nom_partenaire: "x".repeat(200) } });
ok((await acces(u.b)).rows[0].destinataire.length === 60, "nom limité à 60 caractères");
await regler(ent.b, { responsable: null });
ok((await acces(u.b)).rows[0].destinataire === "", "responsable vide : chaîne vide");
r = await essaie(u.b, "select * from reglages");
ok(!r.ok || r.rows.length === 0, "le partenaire ne lit toujours aucun réglage");
r = await acces(u.autre);
ok(r.ok && r.rows.length === 0, "un compte sans accès n'obtient rien");
const droit = async (role) => (await un(`select has_function_privilege('${role}', 'partenaire_mon_acces()', 'execute') a`)).a;
ok((await droit("authenticated")) && !(await droit("anon")), "authenticated seulement, jamais anon");
ok(!(await anonyme("select * from partenaire_mon_acces()")).ok, "anon n'appelle pas la fonction");

// ---- Se rejoue, retour en arrière ----------------------------------------------------------------------------------------------------------
await regler(ent.taxi, { responsable: { nom_partenaire: "" } });
await db.exec(lire(MIG));
ok((await valeur(ent.taxi)).responsable.nom_partenaire === "" && (await acces(u.a)).rows[0].destinataire === "", "rejouée : une valeur vidée à la main n'est pas remplacée");
await regler(ent.taxi, { responsable: { nom_partenaire: "Nom choisi test" } });
horsEtatFinal("retour de la 166, rejeu de la 115 et de la 166", 5);
await db.exec(lire(RETOUR));
r = await acces(u.a);
ok(r.ok && r.rows.length === 1 && Object.keys(r.rows[0]).join() === "partenaire,contact,entreprise,devise", "retour : la fonction de la 115");
ok((await droit("authenticated")) && !(await droit("anon")), "retour : mêmes droits");
ok((await valeur(ent.taxi)).responsable.nom_partenaire === "Nom choisi test", "retour : le réglage reste");
await db.exec(lire("migration-115-acces-partenaire.sql"));
ok(true, "retour puis 115 : se rejoue");
await db.exec(lire(MIG));
ok((await acces(u.a)).rows[0]?.destinataire === "Nom choisi test", "166 rejouée après le retour : le nom revient");
ok((await langueDe(comptes.aAnglais)) === "en" && (await langueDe(comptes.bVide)) === null, "rejouée : les langues choisies et celles de B ne bougent pas");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
