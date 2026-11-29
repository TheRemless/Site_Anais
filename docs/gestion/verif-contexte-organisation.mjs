// Vérifie la migration 157 (contexte de l'organisation : pays, indicatif, locale, devise, jour_organisation) sur un Postgres en mémoire :
// schema.sql, les données de départ, puis toutes les migrations. Reprise de Zwald, droits de l'administrateur, formats refusés, jour local,
// puis rejeu, retour en arrière et rejeu. Comptes et organisations inventés.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-contexte-organisation.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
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
const migrations = fs.readdirSync(W).filter((n) => /^migration-(1[89]|[2-9]\d|1\d\d)-.*\.sql$/.test(n)).sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]));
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

console.log("== Formats refusés ==");
for (const [col, val] of [["pays", "pt"], ["pays", "PRT"], ["indicatif", "351"], ["indicatif", "+0351"], ["indicatif", "+12345"], ["locale", "pt_PT"], ["locale", "PT"], ["devise", "eur"], ["devise", "EURO"]]) {
  const r = await essaie(adminB, `update organisations set ${col} = $2 where id = $1`, [B, val]);
  ok(!r.ok, `${col} « ${val} » refusé`);
}
ok((await essaie(adminB, "update organisations set pays = null, indicatif = null, locale = null, devise = null where id = $1", [B])).ok, "chaque champ peut redevenir vide");
await db.exec(`update organisations set pays = 'PT', indicatif = '+351', locale = 'pt-PT' where id = '${B}'`);

console.log("== jour_organisation ==");
const jours = await un(`select jour_organisation('${ZWALD}') z, jour_organisation('${B}') b, jour_organisation('00000000-0000-0000-0000-000000000001') x,
  (now() at time zone 'Asia/Bangkok')::date zb, (now() at time zone 'Europe/Lisbon')::date bl, (now() at time zone 'UTC')::date u`);
ok(String(jours.z) === String(jours.zb), "Zwald : le jour de Bangkok");
ok(String(jours.b) === String(jours.bl), "Agence Test : le jour de Lisbonne");
ok(String(jours.x) === String(jours.u), "organisation inconnue : le jour UTC");
ok(!(await essaie(adminB, `select jour_organisation('${B}')`)).ok, "jour_organisation n'est pas appelable par l'API (fonction interne)");
const fn = await un("select provolatile v, prosecdef d from pg_proc where proname = 'jour_organisation'");
ok(fn.v === "s" && fn.d === true, "stable et security definer");

console.log("== Rejeu, retour, rejeu ==");
await db.exec(`update organisations set locale = 'de-CH' where id = '${ZWALD}'`);
await db.exec(lire(MIG));
ok((await un("select locale from organisations where id = $1", [ZWALD])).locale === "de-CH", "la migration se rejoue sans écraser un réglage fait depuis");
await db.exec(lire(RETOUR));
const cols = await un("select count(*)::int n from information_schema.columns where table_name = 'organisations' and column_name in ('pays', 'indicatif', 'locale', 'devise')");
ok(cols.n === 0 && !(await un("select count(*)::int n from pg_proc where proname = 'jour_organisation'")).n, "retour : colonnes et fonction retirées");
ok((await essaie(adminB, "update organisations set nom = 'Agence Test' where id = $1", [B])).ok, "retour : l'administrateur règle toujours le nom");
await db.exec(lire(MIG));
const z2 = await un("select pays, indicatif, locale from organisations where id = $1", [ZWALD]);
ok(z2.pays === "TH" && z2.indicatif === "+66" && z2.locale === "fr-CH", "la 157 se repose après le retour, reprise de Zwald comprise");
ok((await essaie(adminB, "update organisations set pays = 'PT' where id = $1", [B])).ok, "et le droit de l'administrateur revient");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
