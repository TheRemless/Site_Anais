// Prouve qu'une sauvegarde automatique se recharge : base d'origine (schéma + migrations + données) → export → chiffrement → déchiffrement → script SQL de restauration →
// base neuve avec le même schéma → mêmes lignes, mêmes séquences. Tout se passe sur Postgres en mémoire (PGlite), jamais sur la production.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-sauvegarde-archive.mjs . && GESTION_SQL=<repo>/docs/gestion/ GESTION_SAUV=file://<repo>/docs/gestion/sauvegarde/sauvegarde-lib.mjs node verif-sauvegarde-archive.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const W = process.env.GESTION_SQL || "./";
const { exporter, verifier, chiffrer, dechiffrer, serialiser, deserialiser, sqlDeRestauration } = await import(process.env.GESTION_SAUV || new URL("./sauvegarde/sauvegarde-lib.mjs", import.meta.url));
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
create role supabase_auth_admin; create role restaurateur;
grant set on parameter session_replication_role to restaurateur;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, created_at timestamptz default now(),
  email_confirmed_at timestamptz, phone_confirmed_at timestamptz, confirmed_at timestamptz generated always as (least(email_confirmed_at, phone_confirmed_at)) stored);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, provider text, identity_data jsonb,
  email text generated always as (lower(identity_data ->> 'email')) stored);
-- Une table de Supabase hors sauvegarde, avec sa séquence, qui suit les comptes : le vidage l'atteint en cascade sans en être propriétaire.
create table auth.refresh_tokens (id bigserial primary key, user_id uuid references auth.users on delete cascade);
alter table auth.refresh_tokens owner to supabase_auth_admin;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, path_tokens text[] generated always as (string_to_array(name, '/')) stored);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
async function base({ depart = true } = {}) {
  const db = new PGlite();
  await db.exec(harnais);
  await db.exec((fs.readFileSync(W + "schema.sql", "utf8") + (depart ? fs.readFileSync(W + "donnees-ztp-depart.sql", "utf8") : "")).replace("create extension if not exists pgcrypto;", ""));
  const migs = fs.readdirSync(W).filter((n) => /^migration-(1[789]|[2-9]\d|\d{3})-.*\.sql$/.test(n)).sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]));
  for (const f of migs) await db.exec(fs.readFileSync(W + f, "utf8"));
  return db;
}
// Sur Supabase, la restauration s'exécute avec le rôle postgres : ni super-utilisateur, ni propriétaire des tables de auth et storage, sur lesquelles il n'a que des droits.
async function baseARestaurer() {
  const db = await base({ depart: false });
  await db.exec(`
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop execute format('alter table public.%I owner to restaurateur', t.tablename); end loop;
end $$;
grant usage, create on schema public to restaurateur;
grant usage on schema auth, storage to restaurateur;
grant all on all tables in schema auth, storage to restaurateur;`);
  return db;
}
// Ce que psql fait des lignes qui commencent par « \ » et de la variable passée par -v : PGlite ne les connaît pas.
const commePsql = (script, variables = {}) => script.split("\n").filter((l) => !l.startsWith("\\")).join("\n")
  .replace(/:'(ecraser|schema_different)'/g, (_, v) => `'${variables[v] || "non"}'`);
async function restaurer(db, script, variables) {
  await db.exec("set role restaurateur");
  try { await db.exec(commePsql(script, variables)); return null; }
  catch (e) { await db.exec("rollback"); return e.message; }
  finally { await db.exec("reset role"); }
}

console.log("Base d'origine");
const A = await base();
const E = (await A.query("select id from entites where slug = 'ztp'")).rows[0].id;
const admin = (await A.query("insert into auth.users (email, encrypted_password, email_confirmed_at, phone_confirmed_at) values ('admin@test', '$2a$10$hashdetest', now(), now()) returning id")).rows[0].id;
await A.query("insert into auth.identities (user_id, provider, identity_data) values ($1, 'email', '{\"email\":\"Admin@test\"}')", [admin]);
await A.exec(`insert into storage.objects (bucket_id, name) values ('pieces', '${E}/d1/billet.pdf')`);
await A.exec(`select set_config('request.jwt.claim.sub', '${admin}', false)`);
await A.exec(`
insert into clients (id, entite_id, nom, telephone) values ('00000000-0000-4000-8000-0000000000c1', '${E}', 'Client Un', '+41791234567'), ('00000000-0000-4000-8000-0000000000c2', '${E}', 'Client Deux', '');
insert into dossiers (id, entite_id, ref, client_id) values ('00000000-0000-4000-8000-0000000000d1', '${E}', 'D1', '00000000-0000-4000-8000-0000000000c1');
insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ('00000000-0000-4000-8000-0000000000a1', '${E}', '00000000-0000-4000-8000-0000000000d1', 'facture', '2026-10-01', '{"lignes":[{"id":"l1","unite":1000.5,"qte":1},{"id":"l2","unite":900,"qte":1,"paye_sur_place":true}],"texte":"accents é à \\"guillemets\\" $gsb$ dollars"}');
insert into paiements (entite_id, dossier_id, date, montant) values ('${E}', '00000000-0000-4000-8000-0000000000d1', '2026-10-02', 100.25);
insert into partenaires (id, entite_id, nom, regles) values ('00000000-0000-4000-8000-0000000000b1', '${E}', 'Partenaire', '{"mode_reglement":"sur_place"}');
insert into partenaires_prives (entite_id, partenaire_id, commission_regle) values ('${E}', '00000000-0000-4000-8000-0000000000b1', '{"type":"pourcent_vente","valeur":10}');
insert into taches (entite_id, titre, fait) values ('${E}', 'À faire', false);
-- Le journal est allé plus loin que la plupart de ses lignes : son dernier numéro n'est pas le nombre de lignes.
select setval(pg_get_serial_sequence('public.journal', 'id'), 5000);
insert into taches (entite_id, titre, fait) values ('${E}', 'Après le saut', false);
-- La valeur JSON « null » dans une colonne obligatoire : ce n'est pas une valeur absente.
create table essai_json (id int primary key, valeur jsonb not null, brute json not null, libre jsonb);
insert into essai_json values (1, 'null', 'null', null), (2, '{"a":null}', '[null]', '"texte"');
`);
await A.exec("update documents set contenu = contenu where id = '00000000-0000-4000-8000-0000000000a1'");

console.log("Export, chiffrement, relecture");
const requete = async (sql) => (await A.query(sql)).rows;
const sauvegarde = await exporter(requete, { projet: "test", maintenant: new Date("2026-11-12T03:00:00Z") });
ok(sauvegarde.manifest.total_lignes > 0, `${sauvegarde.manifest.total_lignes} ligne(s) exportée(s) dans ${Object.keys(sauvegarde.tables).length} tables`);
ok(!!sauvegarde.tables["auth.users"] && sauvegarde.tables["auth.users"].length === 1, "les comptes (auth.users) sont dans la sauvegarde");
ok(!!sauvegarde.tables["public.partenaires_prives"], "les tables protégées des nets et commissions sont dans la sauvegarde (elle est chiffrée)");
ok(verifier(sauvegarde).length === 0, "le manifeste correspond au contenu");
ok(sauvegarde.schema.fonctions.length > 5 && sauvegarde.schema.politiques.length > 10 && sauvegarde.schema.colonnes.length > 100, "la photo du schéma contient fonctions, politiques et colonnes");
const fichier = chiffrer(serialiser(sauvegarde), "phrase de test");
ok(!fichier.includes("Client Un") && !fichier.includes("hashdetest"), "le fichier chiffré ne contient rien de lisible");
const relue = deserialiser(dechiffrer(fichier, "phrase de test"));
ok(verifier(relue).length === 0, "relue après déchiffrement, la sauvegarde est identique");
let refus = false;
try { dechiffrer(fichier, "mauvaise"); } catch { refus = true; }
ok(refus, "une mauvaise phrase est refusée");
const trafiquee = structuredClone(relue);
trafiquee.tables["public.clients"][0].nom = "Pirate";
ok(verifier(trafiquee).some((p) => /empreinte/.test(p)), "une table modifiée à la main est détectée par le manifeste");

console.log("Restauration dans une base neuve, avec un rôle qui n'est pas propriétaire de auth ni de storage");
for (const t of ["auth.users", "auth.identities", "storage.objects"]) ok(sauvegarde.tables[t].length === 1, `${t} : une ligne à restaurer, avec sa colonne calculée`);
async function baseCible() {
  const db = await baseARestaurer();
  await db.exec("create table essai_json (id int primary key, valeur jsonb not null, brute json not null, libre jsonb); alter table essai_json owner to restaurateur");
  return db;
}
const B = await baseCible();
const sql = sqlDeRestauration(relue);
const echecSql = await restaurer(B, sql);
ok(echecSql === null, "le script de restauration s'exécute sans erreur" + (echecSql ? ` : ${echecSql}` : ""));
const nettoyer = (ligne) => JSON.stringify(ligne, Object.keys(ligne).sort());
const lire = async (db, nom) => (await db.query(`select to_jsonb(t) j from ${nom.split(".").map((x) => `"${x}"`).join(".")} t`)).rows.map((r) => nettoyer(r.j)).sort();
if (!echecSql) {
  for (const nom of Object.keys(sauvegarde.tables)) {
    const a = await lire(A, nom);
    const b = await lire(B, nom);
    ok(JSON.stringify(a) === JSON.stringify(b), `${nom} : ${b.length} ligne(s) identiques à l'origine`);
  }
  for (const c of sauvegarde.schema.colonnes.filter((x) => x.is_identity === "YES" && sauvegarde.tables[`${x.table_schema}.${x.table_name}`].length)) {
    const t = `${c.table_schema}.${c.table_name}`;
    const r = (await B.query(`select nextval(pg_get_serial_sequence('${t}', '${c.column_name}'))::int suivant, (select max(${c.column_name})::int from ${t}) max`)).rows[0];
    ok(r.suivant > r.max, `${t} : le prochain numéro (${r.suivant}) dépasse ceux de la sauvegarde (${r.max})`);
  }
  ok(Number((await B.query("select sur_place from dossiers_resume where dossier_id = '00000000-0000-4000-8000-0000000000d1'")).rows[0].sur_place) === 900, "le résumé du dossier est revenu (sur place 900)");
  const parLignes = await restaurer(await baseCible(), sqlDeRestauration(relue, { taillePaquet: 1 }));
  ok(parLignes === null, "une ligne par paquet : le chargement passe aussi" + (parLignes ? ` : ${parLignes}` : ""));

  console.log("Base déjà remplie");
  await B.exec("insert into organisations (nom) values ('Organisation C')");
  const occupee = await restaurer(B, sql);
  ok(/contient déjà des comptes ou des organisations/.test(occupee || ""), `second passage : refus (${occupee})`);
  ok((await B.query("select count(*)::int n from organisations where nom = 'Organisation C'")).rows[0].n === 1, "après le refus, l'organisation ajoutée est toujours là");
  const forcee = await restaurer(B, sql, { ecraser: "oui" });
  ok(forcee === null && (await B.query("select count(*)::int n from organisations where nom = 'Organisation C'")).rows[0].n === 0, "avec ecraser=oui, le contenu est remplacé" + (forcee ? ` : ${forcee}` : ""));
  const remplacer = { ecraser: "oui" };

  console.log("Contrôle après chargement");
  await B.exec(`create function avale() returns trigger language plpgsql as $$ begin return null; end $$;
create trigger avale before insert on clients for each row execute function avale(); alter table clients enable always trigger avale; update clients set nom = 'intact';`);
  // La fonction ajoutée pour l'essai n'est pas dans la photo du schéma : on passe outre ce premier contrôle.
  const avalees = await restaurer(B, sql, { ...remplacer, schema_different: "oui" });
  ok(/public\.clients : 0 ligne\(s\) après chargement au lieu de 2/.test(avalees || ""), `lignes perdues au chargement : refus (${avalees})`);
  ok((await B.query("select count(*)::int n from clients where nom = 'intact'")).rows[0].n === 2, "après le refus, la base n'a pas changé");
  await B.exec("drop trigger avale on clients; drop function avale()");

  console.log("Schéma de la base différent de celui de la sauvegarde");
  await B.exec("alter table clients add column ajoutee_depuis text not null default 'valeur de départ'");
  await B.exec("create table nouvelle_depuis (id int); create function nouvelle_fonction() returns int language sql as 'select 1'; update clients set nom = 'intact'");
  const refusRecent = await restaurer(B, sql, remplacer);
  ok(/plus récent.*colonne clients\.ajoutee_depuis, fonction nouvelle_fonction, table nouvelle_depuis\./.test(refusRecent || ""), `schéma plus récent : refus qui nomme les ajouts (${refusRecent})`);
  ok((await B.query("select count(*)::int n from clients where nom = 'intact'")).rows[0].n === 2, "après le refus, la base n'a pas changé");
  const recent = await restaurer(B, sql, { ...remplacer, schema_different: "oui" });
  ok(recent === null && (await B.query("select count(*)::int n from clients where ajoutee_depuis = 'valeur de départ'")).rows[0].n === 2, "avec schema_different=oui : la colonne ajoutée prend sa valeur par défaut" + (recent ? ` : ${recent}` : ""));
  await B.exec("drop table nouvelle_depuis; drop function nouvelle_fonction(); alter table clients drop column ajoutee_depuis; alter table clients drop column telephone cascade; update clients set nom = 'intact'");
  const ancien = await restaurer(B, sql, remplacer);
  ok(/public\.clients.*telephone/.test(ancien || ""), `colonne absente de la base : refus qui la nomme (${ancien})`);
  ok((await B.query("select count(*)::int n from clients where nom = 'intact'")).rows[0].n === 2, "après le refus, la base n'a pas changé");
}
console.log(echecs ? `\n${echecs} ÉCHEC(S)` : "\nTOUT EST BON");
process.exit(echecs ? 1 : 0);
