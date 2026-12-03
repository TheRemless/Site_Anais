// Vérifie la migration 157 (contexte de l'organisation : pays, indicatif, locale, devise, jour_organisation) sur un Postgres en mémoire :
// schema.sql, les données de départ, puis toutes les migrations. Reprise de Zwald, droits de l'administrateur, formats refusés, jour local,
// puis rejeu, retour en arrière et rejeu. Comptes et organisations inventés.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-contexte-organisation.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now());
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
const MIG = "migration-157-contexte-organisation.sql";
const RETOUR = "retour-157-contexte-organisation.sql";
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
ok(migrations.includes(MIG), "la migration 157 est dans la liste");
for (const f of migrations) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const essaie = async (userId, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role;"); }
};
const compte = async (email, meta = null) => (await un("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, meta])).id;

console.log("== Reprise de Zwald ==");
const z = await un("select pays, indicatif, locale, devise, fuseau from organisations where id = $1", [ZWALD]);
ok(z.pays === "TH" && z.indicatif === "+66" && z.locale === "fr-CH", "Zwald reçoit pays TH, indicatif +66, locale fr-CH");
ok(z.devise === null && z.fuseau === "Asia/Bangkok", "devise laissée vide (chaque entreprise a la sienne), fuseau inchangé");

console.log("== Droits ==");
const admin = await compte("admin-zwald@test");
await db.exec(`update profils set super_admin = true, organisation_id = '${ZWALD}' where user_id = '${admin}'`);
const employe = await compte("employe-zwald@test");
await db.exec(`update profils set super_admin = false, organisation_id = '${ZWALD}' where user_id = '${employe}'`);
const editeur = await compte("editeur@test");
await db.exec(`update profils set plateforme = true where user_id = '${editeur}'`);
const adminB = await compte("admin-b@test", { nouvelle_organisation: true });
const B = (await essaie(editeur, "select creer_organisation('Agence Test', 'admin-b@test', 'Europe/Lisbon', 'en') as id")).rows[0].id;
const b0 = await un("select pays, indicatif, locale, devise from organisations where id = $1", [B]);
ok(b0.pays === null && b0.indicatif === null && b0.locale === null, "une organisation neuve n'a ni pays ni indicatif ni locale : le défaut neutre du code");

const r1 = await essaie(adminB, "update organisations set pays = 'PT', indicatif = '+351', locale = 'pt-PT', devise = 'EUR' where id = $1", [B]);
ok(r1.ok && r1.n === 1, "l'administrateur d'Agence Test règle pays, indicatif, locale et devise " + (r1.err || ""));
const b1 = await un("select pays, indicatif, locale, devise from organisations where id = $1", [B]);
ok(b1.pays === "PT" && b1.indicatif === "+351" && b1.locale === "pt-PT" && b1.devise === "EUR", "les valeurs sont écrites");
const r2 = await essaie(adminB, "update organisations set indicatif = '+1' where id = $1", [ZWALD]);
ok(r2.ok && r2.n === 0 && (await un("select indicatif from organisations where id = $1", [ZWALD])).indicatif === "+66", "l'administrateur d'Agence Test ne touche pas Zwald");
const r3 = await essaie(employe, "update organisations set indicatif = '+1' where id = $1", [ZWALD]);
ok((!r3.ok || r3.n === 0) && (await un("select indicatif from organisations where id = $1", [ZWALD])).indicatif === "+66", "un employé de Zwald ne change pas l'indicatif");
const r4 = await essaie(admin, "update organisations set indicatif = '+41' where id = $1", [ZWALD]);
ok(r4.ok && r4.n === 1, "l'administratrice de Zwald peut changer son indicatif " + (r4.err || ""));
await db.exec(`update organisations set indicatif = '+66' where id = '${ZWALD}'`);
ok(!(await essaie(adminB, "update organisations set statut = 'actif', options = array['assistant'] where id = $1", [B])).ok, "le statut et les options restent à l'éditeur");
const lu = await essaie(adminB, "select id, pays, indicatif from organisations");
ok(lu.ok && lu.rows.length === 1 && lu.rows[0].id === B, "Agence Test ne lit que sa propre organisation");

console.log("== Formats refusés (157, resserrés par la 161) ==");
for (const [col, val] of [["pays", "XX"], ["pays", "UK"], ["pays", "QO"], ["devise", "XXX"], ["devise", "ABC"], ["pays", "pt"], ["pays", "PRT"], ["indicatif", "351"], ["indicatif", "+0351"], ["indicatif", "+12345"], ["locale", "pt_PT"], ["locale", "PT"], ["devise", "eur"], ["devise", "EURO"]]) {
  const r = await essaie(adminB, `update organisations set ${col} = $2 where id = $1`, [B, val]);
  ok(!r.ok, `${col} « ${val} » refusé`);
}
for (const [col, val] of [["pays", "LK"], ["pays", "GB"], ["devise", "THB"], ["devise", "CHF"], ["locale", "es-419"], ["locale", "zh-Hant-TW"], ["locale", "de-CH"]]) {
  const r = await essaie(adminB, `update organisations set ${col} = $2 where id = $1`, [B, val]);
  ok(r.ok, `${col} « ${val} » accepté (liste ISO, BCP 47) ` + (r.err || ""));
}
ok((await essaie(adminB, "update organisations set pays = null, indicatif = null, locale = null, devise = null where id = $1", [B])).ok, "chaque champ peut redevenir vide");
await db.exec(`update organisations set pays = 'PT', indicatif = '+351', locale = 'pt-PT' where id = '${B}'`);

console.log("== jour_organisation ==");
const jours = await un(`select jour_organisation('${ZWALD}') z, jour_organisation('${B}') b, jour_organisation('00000000-0000-0000-0000-000000000001') x,
  (now() at time zone 'Asia/Bangkok')::date zb, (now() at time zone 'Europe/Lisbon')::date bl, (now() at time zone 'UTC')::date u`);
ok(String(jours.z) === String(jours.zb), "Zwald : le jour de Bangkok");
ok(String(jours.b) === String(jours.bl), "Agence Test : le jour de Lisbonne");
ok(String(jours.x) === String(jours.u), "organisation inconnue : le jour UTC");
const parB = await essaie(adminB, `select jour_organisation('${B}')::text j`);
ok(parB.ok && parB.rows[0].j === (await un("select (now() at time zone 'Europe/Lisbon')::date::text j")).j, "jour_organisation est appelable avec le rôle de la personne (politiques, déclencheurs) " + (parB.err || ""));
await db.exec("set role service_role");
const parService = await db.query(`select jour_organisation('${ZWALD}')::text j`).then((r) => r.rows[0].j).catch((e) => "ERREUR " + e.message);
await db.exec("reset role");
ok(parService === (await un("select (now() at time zone 'Asia/Bangkok')::date::text j")).j, "et par la clé de service (crons) " + parService);
await db.exec("set role anon");
const parAnon = await db.query("select jour_organisation(null)").then(() => true).catch(() => false);
await db.exec("reset role");
ok(!parAnon, "pas par un visiteur anonyme");

console.log("== Usage par le lot L13 : politique, valeur par défaut, déclencheur, avec le rôle de la personne ==");
await db.exec(`create table essai_l13 (id serial primary key, org uuid, jour date default jour_organisation('${B}'));
alter table essai_l13 enable row level security;
create policy essai_l13_lire on essai_l13 for select using (jour <= jour_organisation(org));
create policy essai_l13_ecrire on essai_l13 for insert with check (true);
grant select, insert on essai_l13 to authenticated; grant usage on sequence essai_l13_id_seq to authenticated;
insert into essai_l13 (org, jour) values ('${B}', '2020-01-01'), ('${B}', '2999-01-01');
create function essai_l13_trig() returns trigger language plpgsql as $f$ begin new.jour := coalesce(new.jour, jour_organisation(new.org)); return new; end $f$;
create trigger essai_l13_t before insert on essai_l13 for each row execute function essai_l13_trig();`);
const pol = await essaie(adminB, "select jour from essai_l13");
ok(pol.ok && pol.rows.length === 1, "politique RLS : lue sans refus, la ligne du futur écartée " + (pol.err || ""));
ok((await essaie(adminB, `insert into essai_l13 (org) values ('${B}')`)).ok, "valeur par défaut et déclencheur sans security definer : acceptés");
await db.exec("drop table essai_l13; drop function essai_l13_trig();");

console.log("== Fuseau connu de la base ==");
for (const z of ["Asia/Bali", "Bangkok", "+07", "UTC+7", "asia/bangkok", ""]) {
  const r = await essaie(adminB, "update organisations set fuseau = $2 where id = $1", [B, z]);
  ok(!r.ok, `fuseau « ${z} » refusé`);
}
for (const z of ["Europe/Zurich", "Asia/Kathmandu", "UTC", "Europe/Lisbon"]) ok((await essaie(adminB, "update organisations set fuseau = $2 where id = $1", [B, z])).ok, `fuseau « ${z} » accepté`);
ok(!(await essaie(editeur, "select creer_organisation('Agence Bali', 'personne-bali@test', 'Asia/Bali', 'en')")).ok, "creer_organisation refuse un fuseau inconnu");
// Tous les déclencheurs de l'utilisateur coupés le temps de poser le fuseau inconnu (organisations_fuseau_valide, seul contrôle du fuseau).
await db.exec(`alter table organisations disable trigger user; update organisations set fuseau = 'Asia/Bali' where id = '${B}'; alter table organisations enable trigger user;`);
ok((await essaie(adminB, "update organisations set nom = 'Agence Test' where id = $1", [B])).ok, "un fuseau inconnu déjà en base ne bloque pas les autres réglages");
ok((await essaie(adminB, "update organisations set nom = 'Agence Test', fuseau = 'Asia/Bali' where id = $1", [B])).ok, "ni le formulaire qui renvoie le même fuseau");
// La reprise de la 157, sur une base à part et à sa place : rejouée ici, la 157 remettrait ses formats d'avant la 161.
{
  const reprise = new PGlite();
  await reprise.exec(harnais);
  await reprise.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  const { avant, apres } = autour(migrations, MIG);
  for (const f of avant) await reprise.exec(lire(f));
  const bali = (await reprise.query("insert into organisations (nom, fuseau) values ('Agence Bali', 'Asia/Bali') returning id")).rows[0].id;
  const de = async (id) => (await reprise.query("select fuseau, locale from organisations where id = $1", [id])).rows[0];
  await reprise.exec(lire(MIG));
  ok((await de(bali)).fuseau === "UTC" && (await de(ZWALD)).fuseau === "Asia/Bangkok", "la migration passe le fuseau inconnu à UTC et laisse Zwald");
  await reprise.query("update organisations set locale = 'de-CH' where id = $1", [ZWALD]);
  await reprise.exec(lire(MIG));
  ok((await de(ZWALD)).locale === "de-CH", "la migration se rejoue, à sa place, sans écraser un réglage fait depuis");
  for (const f of apres) await reprise.exec(lire(f));
  ok((await de(bali)).fuseau === "UTC" && (await de(ZWALD)).locale === "de-CH", `puis les suivantes, jusqu'à ${migrations.at(-1)} : reprise et réglage intacts`);
  await reprise.close();
}
await db.exec(`update organisations set fuseau = 'Europe/Lisbon' where id = '${B}'`);
const fn = await un("select provolatile v, prosecdef d from pg_proc where proname = 'jour_organisation'");
ok(fn.v === "s" && fn.d === true, "stable et security definer");

console.log("== Rejeu, retour, rejeu ==");
// Ordre des retours : retour-174 (L13), puis retour-160, puis retour-157. La 174 pose une garde qui fait refuser retour-157 tant qu'elle est en place.
horsEtatFinal("retours 174, 160 et 157 dans leur ordre, puis gardes, rejeu et retour de la 161 sur la base d'avant elle", 26);
if (fs.existsSync(W + "retour-174-jour-organisation.sql")) {
  let refuse = "";
  try { await db.exec(lire(RETOUR)); } catch (e) { refuse = e.message; await db.exec("rollback"); }
  ok(/depend/.test(refuse), "retour-157 avant retour-174 : refusé, rien ne change");
  await db.exec(lire("retour-174-jour-organisation.sql"));
}
// La migration 160 (organisation_de) appelle organisation_visible() de la 157 : retour-157 est refusé tant que retour-160 n'est pas passé.
let refus157 = "";
try { await db.exec(lire(RETOUR)); } catch (e) { refus157 = e.message; await db.exec("rollback").catch(() => {}); }
ok(/retour-160/.test(refus157) && (await un("select to_regprocedure('jour_organisation(uuid)') is not null r")).r, "retour-157 avant retour-160 : refusé, rien ne change");
await db.exec(lire("retour-160-organisation-de.sql"));
await db.exec(lire(RETOUR));
const cols = await un("select count(*)::int n from information_schema.columns where table_name = 'organisations' and column_name in ('pays', 'indicatif', 'locale', 'devise')");
ok(cols.n === 0 && !(await un("select count(*)::int n from pg_proc where proname in ('jour_organisation', 'organisations_fuseau_valide', 'organisation_visible')")).n, "retour : colonnes, fonctions et déclencheur retirés");
ok((await essaie(adminB, "update organisations set nom = 'Agence Test' where id = $1", [B])).ok, "retour : l'administrateur règle toujours le nom");
await db.exec(lire(MIG));
await db.exec(lire("migration-160-organisation-de.sql"));
const z2 = await un("select pays, indicatif, locale from organisations where id = $1", [ZWALD]);
ok(z2.pays === "TH" && z2.indicatif === "+66" && z2.locale === "fr-CH", "la 157 se repose après le retour, reprise de Zwald comprise");
ok((await essaie(adminB, "update organisations set pays = 'PT' where id = $1", [B])).ok, "et le droit de l'administrateur revient");

// ---------------------------------------------------------------- Migration 161 : listes ISO et locale BCP 47 (R375-09)
console.log("== Migration 161 : garde, rejeu, retour ==");
const MIG161 = "migration-161-contexte-contraintes.sql";
const RETOUR161 = "retour-161-contexte-contraintes.sql";
const contraintes = async () => (await db.query("select conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'organisations'::regclass and conname in ('organisations_pays_format', 'organisations_locale_format', 'organisations_devise_format') order by conname")).rows.map((r) => r.conname + " " + r.d).join("\n");
// Le rejeu de la 157 plus haut a remis ses contraintes de forme : c'est l'état de la production avant la 161.
const formes157 = await contraintes();
ok(/\^\[A-Z\]\{2\}\$/.test(formes157) && !/ANY/.test(formes157), "état de départ : les contraintes de forme de la 157");
const zProd = await un("select pays, indicatif, locale, devise, fuseau from organisations where id = $1", [ZWALD]);
ok(zProd.pays === "TH" && zProd.indicatif === "+66" && zProd.locale === "fr-CH" && zProd.fuseau === "Asia/Bangkok", `Zwald comme en production : TH, +66, fr-CH, Asia/Bangkok, devise ${zProd.devise === null ? "vide" : zProd.devise}`);
// Garde : une valeur que la 161 refuse arrête tout, message qui nomme la colonne et la valeur, rien n'est écrit.
for (const [col, val] of [["pays", "XX"], ["devise", "ABC"], ["locale", "pt-pt"]]) {
  await db.exec("alter table organisations drop constraint if exists organisations_locale_format");
  await db.query(`update organisations set ${col} = $2 where id = $1`, [B, val]);
  let refus = "";
  try { await db.exec(lire(MIG161)); } catch (e) { refus = e.message; await db.exec("rollback").catch(() => {}); }
  ok(refus.includes(`organisations.${col} « ${val} »`) && refus.includes("rien n'est écrit"), `garde : ${col} « ${val} » arrête la 161 (« ${refus.slice(0, 90)}… »)`);
  await db.query(`update organisations set ${col} = $2 where id = $1`, [B, col === "pays" ? "PT" : col === "devise" ? null : "pt-PT"]);
  await db.exec(lire(RETOUR161));
  ok((await contraintes()) === formes157, `après le refus sur ${col}, rien n'a changé : contraintes de la 157`);
}
// Zwald en production passe la garde, sa devise lue telle quelle.
await db.exec(lire(MIG161)); await db.exec(lire(MIG161));
const formes161 = await contraintes();
ok(formes161 !== formes157 && /ANY/.test(formes161), "161 jouée deux fois : listes fermées en place");
const z161 = await un("select pays, indicatif, locale, devise, fuseau from organisations where id = $1", [ZWALD]);
ok(JSON.stringify(z161) === JSON.stringify(zProd), "Zwald inchangée par la 161");
for (const [col, val] of [["pays", "XX"], ["pays", "UK"], ["devise", "ABC"], ["locale", "pt_PT"]]) ok(!(await essaie(adminB, `update organisations set ${col} = $2 where id = $1`, [B, val])).ok, `après la 161 : ${col} « ${val} » refusé`);
for (const [col, val] of [["pays", "LK"], ["devise", "EUR"], ["locale", "es-419"], ["locale", "zh-Hant-TW"]]) ok((await essaie(adminB, `update organisations set ${col} = $2 where id = $1`, [B, val])).ok, `après la 161 : ${col} « ${val} » accepté`);
// B garde une locale que seule la 161 accepte (zh-Hant-TW) : le retour s'arrête sans rien écrire.
let refusRetour = "";
try { await db.exec(lire(RETOUR161)); } catch (e) { refusRetour = e.message; await db.exec("rollback").catch(() => {}); }
ok(refusRetour.includes("organisations.locale « zh-Hant-TW »") && (await contraintes()) === formes161, `garde du retour : locale « zh-Hant-TW » l'arrête, contraintes de la 161 intactes`);
await db.query("update organisations set pays = 'PT', devise = null, locale = 'pt-PT' where id = $1", [B]);
await db.exec(lire(RETOUR161)); await db.exec(lire(RETOUR161));
ok((await contraintes()) === formes157, "retour-161 joué deux fois : les contraintes de la 157 à l'identique");
await db.exec(lire(MIG161));
ok((await contraintes()) === formes161, "la 161 se repose après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
