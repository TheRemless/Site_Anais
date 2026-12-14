// Vérifie la migration 159 (un site public par organisation) sur un Postgres en mémoire, avec deux organisations : Zwald (reprise) et « Agence Test ».
// Qui lit et règle un site, origine unique, site trouvé par son origine, clé Turnstile dans Vault, sections du bandeau, reprise rejouable, retour arrière.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-sites.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-sites.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
// Comme Supabase : rôles anon, authenticated et service_role, toute nouvelle table d'abord ouverte, et un Vault réduit (mêmes noms et signatures).
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid language sql as $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
revoke all on schema vault from public;
grant usage on schema public, auth to authenticated, anon, service_role;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const db = new PGlite();
await db.exec(harnais);
await db.exec((fs.readFileSync(W + "schema.sql", "utf8") + fs.readFileSync(W + "donnees-ztp-depart.sql", "utf8")).replace("create extension if not exists pgcrypto;", ""));
const num = (f) => parseInt(f.split("-")[1]);
const migrations = migrationsDuDepot();
const M159 = "migration-159-sites.sql";
ok(migrations.includes(M159), "la migration 159 est dans le dossier");
// Une base qui a déjà servi : une demande d'une page du carnet et une du site Secret existent avant la 159.
for (const f of autour(migrations, M159).avant) await db.exec(fs.readFileSync(W + f, "utf8"));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const ent = {};
for (const s of ["ztp", "secret", "taxi"]) ent[s] = (await un("select id from entites where slug = $1 and organisation_id = $2", [s, ZWALD])).id;
const demande = (page) => un(`insert into demandes_site (entite_id, marque, produit_id, page_url) values ($1, 'secret', '4-islands', $2) returning id`, [ent.secret, page]);
const dCarnet = (await demande("https://www.zwaldtravelplanner.com/carnet/koh-samui-excursions/")).id;
const dSite = (await demande("https://secrettravelandtour.com/tours/4-islands/")).id;
// Secret n'a pas encore de ligne de réglages : la reprise la crée pour y écrire site_url.
await db.exec(`delete from reglages where entite_id = '${ent.secret}'`);
for (const f of [M159, M159, ...autour(migrations, M159).apres]) await db.exec(fs.readFileSync(W + f, "utf8"));
ok(true, "la migration 159 se rejoue sans erreur");
// Droits des tables comme sur Supabase, puis les « revoke » et « grant » de la 159 rejoués (la migration referme elle-même sa table).
await db.exec("grant all on all tables in schema public to authenticated; grant usage, select on all sequences in schema public to authenticated; revoke insert, update, delete on journal from authenticated;");
const m159 = fs.readFileSync(W + M159, "utf8");
for (const l of m159.split("\n").filter((x) => /^(revoke|grant) .* on sites /.test(x))) await db.exec(l);

console.log("== Reprise de Zwald ==");
const sZ = await un("select * from sites where organisation_id = $1", [ZWALD]);
ok((await un("select count(*)::int n from sites")).n === 1, "une seule ligne de site après deux passages");
ok(JSON.stringify(sZ.origines) === JSON.stringify(["https://secrettravelandtour.com", "https://www.secrettravelandtour.com"]), "les origines du site Secret d'aujourd'hui");
ok(JSON.stringify(sZ.marques) === JSON.stringify(["secret", "taxi"]), "les marques : les entreprises de Zwald qui publient (Secret et Taxi), pas ZTP");
ok(JSON.stringify(sZ.sections) === JSON.stringify(["islands", "activities", "transfers", "rental", "taxi"]), "les sections de la migration 30");
ok(sZ.turnstile_obligatoire === false, "Zwald garde son régime Turnstile d'avant (pas obligatoire tant que sa clé n'est pas posée)");
const pZ = sZ.pages_privees[0];
ok(sZ.pages_privees.length === 1 && pZ.chemin === "/carnet/" && JSON.stringify(pZ.marques) === '["secret"]' && pZ.libelle === "Carnet ZTP" && pZ.origines.includes("https://zwaldtravelplanner.com") && pZ.origines.includes("https://www.zwaldtravelplanner.com"), "l'exception du carnet ZTP : ses deux origines, /carnet/, Secret seulement");
ok((await un("select page_privee from demandes_site where id = $1", [dCarnet])).page_privee === "Carnet ZTP", "une demande déjà reçue du carnet porte le libellé de sa page privée");
ok((await un("select page_privee from demandes_site where id = $1", [dSite])).page_privee === null, "une demande du site Secret n'en porte pas");
ok((await un("select valeur->>'site_url' u from reglages where entite_id = $1", [ent.secret])).u === "https://secrettravelandtour.com", "le réglage site_url de Secret reprend l'adresse des liens d'excursion");
ok((await un("select valeur ? 'site_url' x from reglages where entite_id = $1", [ent.taxi]))?.x !== true, "Taxi ne reçoit pas de site_url");
await db.exec(`update reglages set valeur = valeur || '{"site_url":"https://autre.example"}' where entite_id = '${ent.secret}'`);
for (const f of SANS_LISTES) await db.exec(fs.readFileSync(W + f, "utf8"));
await db.exec(m159);
for (const f of AVEC_LISTES) await db.exec(fs.readFileSync(W + f, "utf8"));
ok((await un("select valeur->>'site_url' u from reglages where entite_id = $1", [ent.secret])).u === "https://autre.example", "rejouer la reprise n'écrase pas un site_url réglé depuis");

// R378-13 : une restauration ou un écran qui réécrit toute la valeur sans site_url ne le perd pas ; un site_url vide est un vrai réglage.
await db.exec(`update reglages set valeur = '{"devise":"THB"}' where entite_id = '${ent.secret}'`);
ok((await un("select valeur->>'site_url' u, valeur->>'devise' d from reglages where entite_id = $1", [ent.secret])).u === "https://autre.example", "R378-13 : réécrire la valeur sans site_url le garde");
await db.exec(`update reglages set valeur = '{"devise":"THB","site_url":""}' where entite_id = '${ent.secret}'`);
ok((await un("select valeur->>'site_url' u from reglages where entite_id = $1", [ent.secret])).u === "", "un site_url vide est enregistré (liens coupés)");
await db.exec(`update reglages set valeur = '{"site_url":"https://autre.example"}' where entite_id = '${ent.secret}'`);

// Fenêtre de déploiement : l'ancienne fonction (master) écrit sans page_privee après la migration. La demande passe, page_privee vaut null,
// et l'écran neuf la reconnaît encore par son adresse (demandes-site-calc.mjs, estCarnet).
const ancienne = await un(`insert into demandes_site (entite_id, marque, produit_id, page_url) values ($1, 'secret', 'x', 'https://zwaldtravelplanner.com/carnet/koh-samui/') returning page_privee`, [ent.secret]);
ok(ancienne.page_privee === null, "ancienne fonction après la migration : demande écrite, page_privee null");

console.log("== Deux organisations ==");
const ORG_B = (await un("insert into organisations (nom, fuseau, langue) values ('Agence Test', 'Europe/Lisbon', 'en') returning id")).id;
const entB = (await un("insert into entites (slug, nom, organisation_id, publie_site) values ('agence', 'Agence Test', $1, true) returning id", [ORG_B])).id;
const U = {};
for (const k of ["anais", "employe", "marc", "lea"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set super_admin = true, actif = true, organisation_id = '${ZWALD}' where user_id = '${U.anais}'`);
await db.exec(`update profils set super_admin = false, actif = true, organisation_id = '${ZWALD}' where user_id = '${U.employe}'`);
await db.exec(`insert into membres values ('${U.employe}', '${ent.secret}', (select id from roles where entite_id = '${ent.secret}' and nom = 'Éditeur'))`);
await db.exec(`update profils set super_admin = true, actif = true, organisation_id = '${ORG_B}' where user_id = '${U.marc}'`);
await db.exec(`update profils set super_admin = false, actif = true, organisation_id = '${ORG_B}' where user_id = '${U.lea}'`);
const essaie = async (role, userId, sql, params = []) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role;"); }
};
const comme = (u, sql, p) => essaie("authenticated", U[u], sql, p);
const service = (sql, p) => essaie("service_role", null, sql, p);
const siteB = `insert into sites (organisation_id, nom, origines, marques, sections) values ($1, 'Site test', $2, $3, $4) returning id`;

// L'éditeur crée la ligne et pose les adresses (mise en route, sans compte connecté) ; l'administrateur règle le reste.
const essaieEditeur = async (sql, p = []) => { await db.exec("select set_config('request.jwt.claim.sub', '', false)"); try { const r = await db.query(sql, p); return { ok: true, rows: r.rows }; } catch (e) { return { ok: false, err: e.message }; } };
const creeB = await essaieEditeur(siteB, [ORG_B, ["https://agence-test.example"], ["agence"], ["tours", "transfers"]]);
ok(creeB.ok, "l'éditeur crée le site d'Agence Test (une ligne, aucun déploiement)" + (creeB.ok ? "" : ` : ${creeB.err}`));
const idB = creeB.rows?.[0]?.id;
ok((await un("select turnstile_obligatoire from sites where id = $1", [idB])).turnstile_obligatoire === true, "un nouveau site exige Turnstile par défaut (R378-03)");
ok(!(await essaieEditeur(siteB, [ORG_B, ["https://autre-b.example"], ["secret"], []])).ok, "pas avec une marque de Zwald");
ok(!(await essaieEditeur(siteB, [ORG_B, ["https://secrettravelandtour.com"], ["agence"], []])).ok, "ni avec l'origine du site de Zwald");
ok(!(await essaieEditeur(siteB, [ORG_B, ["https://zwaldtravelplanner.com"], ["agence"], []])).ok, "ni avec l'origine d'une page privée de Zwald");
ok(!(await essaieEditeur(siteB, [ORG_B, ["http://agence-test.example/chemin"], ["agence"], []])).ok, "une origine sans https ou avec un chemin est refusée");
ok(!(await essaieEditeur(siteB, [ORG_B, ["https://secrettravelandtour.com:443"], ["agence"], []])).ok, "R378-12 : le port 443 est refusé");
ok(!(await essaieEditeur(siteB, [ORG_B, ["https://www.zwaldtravelplanner.com"], ["agence"], []])).ok && !(await essaieEditeur(siteB, [ORG_B, ["https://www.agence-test.example"], ["agence"], []])).ok, "R378-12 : www et sans www sont le même site entre organisations");
ok(!(await comme("marc", siteB, [ORG_B, ["https://marc.example"], ["agence"], []])).ok, "l'administrateur ne crée pas de site lui-même (il ne réserve pas l'adresse d'une autre agence)");
ok(!(await comme("marc", siteB, [ZWALD, ["https://pirate.example"], ["secret"], []])).ok, "ni dans Zwald");
ok(!(await comme("marc", `update sites set origines = '{https://pirate.example}' where id = '${idB}'`)).ok, "ni ne change les adresses de son site");
ok((await comme("marc", `update sites set nom = 'Site Agence', sections = '{tours,transfers,city}', actif = true where id = '${idB}'`)).n === 1, "il règle le nom, les sections et l'état de son site");
// Pages privées : l'éditeur pose leurs origines, l'administrateur garde les mêmes origines et règle chemin, marques et libellé.
const malForme = `update sites set pages_privees = $1::jsonb where id = '${idB}'`;
ok(!(await essaieEditeur(malForme, [JSON.stringify([{ origines: ["https://prive.example"], chemin: "/carnet/", marques: ["agence"] }])])).ok, "une page privée sans libellé est refusée");
ok(!(await essaieEditeur(malForme, [JSON.stringify([{ origines: ["https://prive.example"], chemin: "carnet", marques: ["agence"], libelle: "Guide" }])])).ok, "une page privée sans chemin « /nom/ » est refusée");
ok(!(await essaieEditeur(malForme, [JSON.stringify([{ origines: ["https://prive.example"], chemin: "/carnet/", marques: ["secret"], libelle: "Guide" }])])).ok, "une page privée vers une marque hors du site est refusée");
ok(!(await essaieEditeur(malForme, [JSON.stringify([{ origines: ["https://agence-test.example"], chemin: "/carnet/", marques: ["agence"], libelle: "Guide" }])])).ok, "une origine à la fois site et page privée est refusée");
ok((await essaieEditeur(malForme, [JSON.stringify([{ origines: ["https://prive-b.example"], chemin: "/guide/", marques: ["agence"], libelle: "Guide" }])])).ok, "une page privée bien formée est admise");
ok((await comme("marc", malForme, [JSON.stringify([{ origines: ["https://prive-b.example"], chemin: "/carnet/", marques: ["agence"], libelle: "Carnet" }])])).ok, "l'administrateur renomme sa page privée sans toucher ses origines");
ok(!(await comme("marc", malForme, [JSON.stringify([{ origines: ["https://zwaldtravelplanner.example"], chemin: "/carnet/", marques: ["agence"], libelle: "Carnet" }])])).ok, "mais ne change pas ses origines");

const lit = async (u) => ((await comme(u, "select organisation_id from sites")).rows || []).map((r) => r.organisation_id);
ok(JSON.stringify(await lit("marc")) === JSON.stringify([ORG_B]), "Marc ne lit que le site d'Agence Test");
ok(JSON.stringify(await lit("anais")) === JSON.stringify([ZWALD]), "Anaïs ne lit que celui de Zwald");
ok((await lit("employe")).length === 0 && (await lit("lea")).length === 0, "un employé ne lit aucun site");
ok(!(await essaie("anon", null, "select 1 from sites")).ok, "le public ne lit pas la table");
ok((await comme("marc", `update sites set nom = 'pris' where organisation_id = '${ZWALD}'`)).n === 0, "Marc ne modifie pas le site de Zwald");
ok(!(await comme("marc", `delete from sites where organisation_id = '${ZWALD}'`)).ok, "ni ne le supprime");
ok(!(await comme("anais", `delete from sites where organisation_id = '${ZWALD}'`)).ok, "R378-04 : l'administratrice de Zwald ne supprime pas son propre site (elle l'éteint)");
ok((await comme("anais", `update sites set actif = true where organisation_id = '${ZWALD}'`)).n === 1, "elle peut l'éteindre ou le rallumer");
ok(!(await comme("marc", `update sites set turnstile_secret_id = gen_random_uuid() where id = '${idB}'`)).ok, "personne ne pointe la référence Turnstile à la main");
ok((await comme("marc", "select * from sites")).ok, "l'écran lit toute la ligne (select *, comme l'API après une écriture)");

console.log("== Site trouvé par son origine (clé de service) ==");
const parOrigine = async (o) => (await service("select * from site_de_l_origine($1)", [o])).rows;
const zS = await parOrigine("https://secrettravelandtour.com");
ok(zS.length === 1 && zS[0].organisation_id === ZWALD && zS[0].prive === null, "secrettravelandtour.com donne Zwald, hors page privée");
const zC = await parOrigine("https://zwaldtravelplanner.com");
ok(zC.length === 1 && zC[0].organisation_id === ZWALD && zC[0].prive?.libelle === "Carnet ZTP", "zwaldtravelplanner.com donne Zwald et la page privée du carnet");
const bS = await parOrigine("https://agence-test.example");
ok(bS.length === 1 && bS[0].organisation_id === ORG_B && JSON.stringify(bS[0].marques) === '["agence"]', "agence-test.example donne Agence Test et sa seule marque");
ok((await parOrigine("https://inconnu.example")).length === 0, "une origine inconnue ne donne rien");
ok((await service("select * from site_par_id($1)", [idB])).rows[0]?.organisation_id === ORG_B, "site_par_id rend le site d'Agence Test");
ok(!(await comme("marc", "select * from site_de_l_origine('https://secrettravelandtour.com')")).ok, "un connecté n'appelle pas site_de_l_origine");
ok(!(await essaie("anon", null, "select * from site_de_l_origine('https://secrettravelandtour.com')")).ok, "le public non plus");
await db.exec(`update sites set actif = false where id = '${idB}'`);
ok((await parOrigine("https://agence-test.example")).length === 0, "un site éteint n'est plus reconnu");
await db.exec(`update sites set actif = true where id = '${idB}'`);

console.log("== Clé Turnstile dans Vault ==");
ok(!(await comme("marc", "select site_poser_turnstile($1, '0x4AAAAAAAtestcleB')", [sZ.id])).ok, "Marc ne pose pas la clé du site de Zwald");
ok(!(await comme("lea", "select site_poser_turnstile($1, '0x4AAAAAAAtestcleB')", [idB])).ok, "une employée ne pose pas de clé");
ok((await comme("marc", "select site_poser_turnstile($1, '0x4AAAAAAAtestcleB') r", [idB])).rows?.[0]?.r === true, "Marc pose la clé de son site");
ok((await un("select count(*)::int n from vault.secrets")).n === 1, "la clé est un secret de Vault");
ok((await un("select turnstile_secret_id is not null x from sites where id = $1", [idB])).x === true, "le site garde seulement sa référence");
ok((await service("select site_turnstile($1) k", [idB])).rows[0].k === "0x4AAAAAAAtestcleB", "la fonction (clé de service) lit la clé");
ok((await service("select site_turnstile($1) k", [sZ.id])).rows[0].k === null, "le site de Zwald n'a pas de clé : rien");
ok(!(await comme("marc", "select site_turnstile($1)", [idB])).ok, "un connecté ne lit jamais la clé, même la sienne");
ok(!(await comme("marc", "select d.decrypted_secret from sites s join vault.decrypted_secrets d on d.id = s.turnstile_secret_id")).ok, "ni par la référence lue dans sa ligne");
ok((await comme("marc", "select site_poser_turnstile($1, '0x4AAAAAAAnouvelle')", [idB])).ok && (await un("select count(*)::int n from vault.secrets")).n === 1, "changer la clé met à jour le même secret");
ok(!(await comme("marc", "select site_poser_turnstile($1, 'x'' or 1=1 --')", [idB])).ok, "une clé mal formée est refusée");
ok((await comme("marc", "select site_poser_turnstile($1, '') r", [idB])).rows?.[0]?.r === false && (await un("select count(*)::int n from vault.secrets")).n === 0, "la retirer efface le secret");
ok(!(await essaie("anon", null, "select 1 from vault.secrets")).ok, "le public ne lit pas Vault");
await db.exec("select set_config('request.jwt.claim.sub', '', false)");
const temp = (await un("insert into sites (organisation_id, nom, origines, marques) values ($1, 'Temp', '{https://temp.example}', '{agence}') returning id", [ORG_B])).id;
await db.exec(`update sites set turnstile_secret_id = vault.create_secret('0x4AAAAAAAtempcle', 'turnstile-site-temp', '') where id = '${temp}'`);
const avantSuppr = (await un("select count(*)::int n from vault.secrets")).n;
await db.exec(`delete from sites where id = '${temp}'`);
ok((await un("select count(*)::int n from vault.secrets")).n === avantSuppr - 1, "un site supprimé par l'éditeur emporte sa clé de Vault");

console.log("== Sections du bandeau par site ==");
const bandeau = (e, marque, sections) => db.query(`insert into bandeaux_site (entite_id, marques, type, modele, texte, cible, sections) values ($1, $2, 'info', 'libre', 'Hello', 'sections', $3) returning id`, [e, [marque], sections]).then(() => true, () => false);
ok(await bandeau(ent.secret, "secret", ["islands", "taxi"]), "Zwald garde ses sections d'aujourd'hui");
ok(!(await bandeau(ent.secret, "secret", ["tours"])), "Zwald ne vise pas une section d'Agence Test");
ok(await bandeau(entB, "agence", ["tours"]), "Agence Test vise sa section « tours », hors de la liste de la migration 30");
ok(!(await bandeau(entB, "agence", ["islands"])), "mais pas une section de Zwald");
ok(!(await bandeau(entB, "agence", ["Pas Bonne"])), "une section mal écrite est refusée");
const entC = (await un("insert into organisations (nom) values ('Sans site') returning id")).id;
const eC = (await un("insert into entites (slug, nom, organisation_id, publie_site) values ('c', 'C', $1, true) returning id", [entC])).id;
ok((await bandeau(eC, "c", ["islands"])) && !(await bandeau(eC, "c", ["tours"])), "une organisation sans site garde la liste de départ");

console.log("== Retour arrière ==");
await db.exec(`update bandeaux_site set cible = 'sections', sections = '{tours}' where entite_id = '${entB}'`);
horsEtatFinal("retour arrière et rejeu de la migration 159", 5);
for (const f of SANS_LISTES) await db.exec(fs.readFileSync(W + f, "utf8"));
await db.exec(fs.readFileSync(W + "retour-159-sites.sql", "utf8"));
ok((await un("select to_regclass('public.sites') t")).t === null, "la table sites est retirée");
ok((await un("select count(*)::int n from pg_trigger where tgname = 'reglages_garder_site_url'")).n === 0, "le déclencheur de site_url est retiré");
ok((await un("select count(*)::int n from information_schema.columns where table_name = 'demandes_site' and column_name = 'page_privee'")).n === 0, "la colonne page_privee est retirée");
ok(!(await bandeau(entB, "agence", ["tours"])) && (await bandeau(ent.secret, "secret", ["islands"])), "la liste fixe des sections est revenue");
ok((await un("select cible from bandeaux_site where entite_id = $1 limit 1", [entB])).cible === "tout", "un bandeau à section inconnue est ramené à tout le site");
await db.exec(m159);
for (const f of AVEC_LISTES) await db.exec(fs.readFileSync(W + f, "utf8"));
ok((await un("select count(*)::int n from sites where organisation_id = $1", [ZWALD])).n === 1, "la 159 se rejoue après le retour (Zwald repris)");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
