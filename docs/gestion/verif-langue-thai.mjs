// Vérifie la migration 237 (lot L16, le thaï devient une langue de personne) sur un Postgres en mémoire : schema.sql, données de départ,
// toutes les migrations. Données inventées, aucun vrai prénom. Contrôle : la reprise ne prend que les comptes qui voient du thaï par les
// règles d'avant (partenaire chauffeur, rôle « vouchers.seul » en mode taxi, fiduciaire simple allumée), tous les autres gardent leur langue ;
// choisir_ma_langue accepte 'th', definir_ma_langue (écran d'avant) ne le défait jamais, organisations.langue refuse 'th' ; la migration rejouée ne refait pas la reprise ; le retour, joué deux fois, rend
// à chacun sa langue d'avant ; la garde refuse une base sans les objets lus.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-langue-thai.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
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
const M237 = "migration-237-langue-thai.sql";
const R237 = "retour-237-langue-thai.sql";
// Toutes les migrations du dépôt par le chargeur partagé (PR 420), sauf la 237 jouée plus bas par le contrôle (comportement inchangé).
const { avant: avant237, apres: apres237 } = autour(migrationsDuDepot(), M237);
const migrations = [...avant237, ...apres237];
ok(fs.existsSync(W + M237) && fs.existsSync(W + R237), "migration 237 et son retour présents");

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Données inventées ------------------------------------------------------------------------------------------------------------
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl]))?.id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.taxi])).organisation_id;
// Modes : Taxi en taxi, fiduciaire éteinte ; Secret en excursions, fiduciaire allumée.
await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"fonctionnement\":\"taxi\",\"fiduciaire\":{\"disponible\":true,\"actif\":false}}'), ($2, '{\"fonctionnement\":\"excursions\",\"fiduciaire\":{\"disponible\":true,\"actif\":true}}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [ent.taxi, ent.secret]);
const u = {};
const COMPTES = ["editeur", "chauffeur", "chauffeur_en", "voucher", "voucher_vide", "voucher_excursions", "voucher_inactif", "fid", "fid_eteinte", "gerer", "admin", "employe"];
for (const k of COMPTES) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [`${k}@essai.local`])).id;
await db.query("update profils set organisation_id = $1 where organisation_id is null", [ORG]);
await db.query("update profils set super_admin = (user_id = $1)", [u.editeur]);
const langues = { editeur: "fr", chauffeur: "fr", chauffeur_en: "en", voucher: "fr", voucher_vide: null, voucher_excursions: "fr", voucher_inactif: "fr", fid: "en", fid_eteinte: "fr", gerer: "fr", admin: "en", employe: "fr" };
for (const [k, l] of Object.entries(langues)) await db.query("update profils set langue = $2 where user_id = $1", [u[k], l]);
await db.query("update profils set actif = false where user_id = $1", [u.voucher_inactif]);
const role = async (entite, nom, permissions) => (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [entite, nom, permissions])).id;
const r = {
  voucherTaxi: await role(ent.taxi, "Saisie voucher essai", ["vouchers.seul", "clients.lire", "dossiers.lire", "dossiers.ecrire", "fiduciaire.preparer"]),
  voucherSecret: await role(ent.secret, "Saisie voucher excursions essai", ["vouchers.seul", "clients.lire", "dossiers.lire"]),
  fidSecret: await role(ent.secret, "Comptable essai", ["fiduciaire.preparer", "dossiers.lire"]),
  fidTaxi: await role(ent.taxi, "Comptable taxi essai", ["fiduciaire.preparer", "dossiers.lire"]),
  gerer: await role(ent.secret, "Fiduciaire complète essai", ["fiduciaire.preparer", "fiduciaire.gerer"]),
  employe: await role(ent.secret, "Employé essai", ["dossiers.lire", "dossiers.ecrire", "clients.lire"]),
};
const admin = (await un("select id from roles where entite_id = $1 and tous_droits limit 1", [ent.secret]))?.id;
const membre = (k, entite, roleId) => db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3) on conflict do nothing", [u[k], entite, roleId]);
await membre("voucher", ent.taxi, r.voucherTaxi);
await membre("voucher_vide", ent.taxi, r.voucherTaxi);
await membre("voucher_excursions", ent.secret, r.voucherSecret);
await membre("voucher_inactif", ent.taxi, r.voucherTaxi);
await membre("fid", ent.secret, r.fidSecret);
await membre("fid_eteinte", ent.taxi, r.fidTaxi);
await membre("gerer", ent.secret, r.gerer);
if (admin) await membre("admin", ent.secret, admin);
await membre("employe", ent.secret, r.employe);
const partenaire = (await un("insert into partenaires (entite_id, nom) values ($1, 'Chauffeur essai') returning id", [ent.taxi])).id;
for (const k of ["chauffeur", "chauffeur_en"]) await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [u[k], partenaire]);
ok(!!admin, "(témoin) le rôle « tous droits » de l'entreprise existe");

const langueDe = async (k) => (await un("select langue from profils where user_id = $1", [u[k]])).langue;
const toutes = async () => Object.fromEntries(await Promise.all(COMPTES.map(async (k) => [k, await langueDe(k)])));
const compte = async () => (await db.query("select coalesce(langue, '(vide)') l, count(*)::int n from profils group by 1 order by 1")).rows.map((x) => `${x.l}:${x.n}`).join(" ");

// ---- Avant la 237 ----------------------------------------------------------------------------------------------------------------
const avant = await toutes();
ok(!(await essaie(u.employe, "update profils set langue = 'th' where user_id = auth.uid()")).ok || (await langueDe("employe")) !== "th", "(témoin) avant la 237, 'th' est refusé");
await essaie(u.employe, "select definir_ma_langue('th')");
ok((await langueDe("employe")) === "fr", "(témoin) avant la 237, definir_ma_langue('th') ne change rien");
console.log("  lecture de contrôle avant :", await compte());

// ---- Garde : un objet lu manque, rien n'est fait ---------------------------------------------------------------------------------
await db.exec("alter function fiduciaire_reglages(uuid) rename to fiduciaire_reglages_cache");
let garde = null;
try { await db.exec(lire(M237)); } catch (e) { garde = e.message; }
await db.exec("rollback").catch(() => {});
await db.exec("alter function fiduciaire_reglages_cache(uuid) rename to fiduciaire_reglages");
ok(/fiduciaire_reglages absente/.test(garde || ""), `la garde refuse une base sans fiduciaire_reglages (${garde})`);
ok(JSON.stringify(await toutes()) === JSON.stringify(avant) && !(await un("select to_regclass('public.langues_avant_237') t")).t, "après le refus de la garde, aucune langue ni table n'a changé");

// ---- La 237 ----------------------------------------------------------------------------------------------------------------------
await db.exec(lire(M237));
const apres = await toutes();
console.log("  lecture de contrôle après :", await compte());
// R421-03 : un compte inactif est repris aussi (réactivé, il retrouve son écran en thaï).
const attendu = { ...avant, chauffeur: "th", chauffeur_en: "th", voucher: "th", voucher_vide: "th", voucher_inactif: "th", fid: "th" };
for (const k of COMPTES) ok(apres[k] === attendu[k], `${k} : ${avant[k]} → ${apres[k]} (attendu ${attendu[k]})`);
const sauvegarde = Object.fromEntries((await db.query("select user_id, langue, regle from langues_avant_237")).rows.map((x) => [COMPTES.find((k) => u[k] === x.user_id), [x.langue, x.regle]]));
ok(JSON.stringify(sauvegarde.voucher) === JSON.stringify(["fr", "voucher_seul"]) && sauvegarde.voucher_vide[0] === null && sauvegarde.chauffeur_en[0] === "en" && sauvegarde.fid[1] === "fiduciaire_simple", "la langue d'avant de chaque compte repris est gardée, avec sa règle");
ok(Object.keys(sauvegarde).length === 6, "six comptes repris (dont l'inactif), aucun autre");
const chemins = (await db.query("select proname, proconfig from pg_proc where proname in ('choisir_ma_langue', 'definir_ma_langue')")).rows;
ok(chemins.length === 2 && chemins.every((x) => JSON.stringify(x.proconfig) === JSON.stringify(["search_path=public, pg_temp"])), `search_path = public, pg_temp sur les deux fonctions (R421-09) : ${JSON.stringify(chemins.map((x) => x.proconfig))}`);
const lisible = await essaie(u.admin, "select count(*) from langues_avant_237");
ok(!lisible.ok, "langues_avant_237 n'est pas lisible par une session connectée");
await essaie(u.employe, "select choisir_ma_langue('th')");
ok((await langueDe("employe")) === "th", "choisir_ma_langue('th') : un employé choisit le thaï");
const refusDe = await essaie(u.employe, "select choisir_ma_langue('de')");
const refusTH = await essaie(u.employe, "select choisir_ma_langue('TH')");
const refusNul = await essaie(u.employe, "select choisir_ma_langue(null)");
ok(!refusDe.ok && /langue_invalide/.test(refusDe.err) && !refusTH.ok && !refusNul.ok && (await langueDe("employe")) === "th", "choisir_ma_langue('de'), ('TH'), (null) : refusés par une erreur (R421-07), la langue reste");
await essaie(u.employe, "select choisir_ma_langue('fr')");
let refusOrg = null;
try { await db.query("update organisations set langue = 'th' where id = $1", [ORG]); } catch (e) { refusOrg = e.message; }
ok(!!refusOrg, "organisations.langue refuse toujours 'th'");

// ---- L'écran d'avant (cache d'un téléphone, fenêtre de mise en ligne) ne défait pas la reprise ---------------------------------------
await essaie(u.chauffeur, "select definir_ma_langue('fr')");
await essaie(u.voucher, "select definir_ma_langue('en')");
ok((await langueDe("chauffeur")) === "th" && (await langueDe("voucher")) === "th", "definir_ma_langue (écran d'avant, adopterLangue) ne remplace jamais 'th'");
await essaie(u.gerer, "select definir_ma_langue('en')");
ok((await langueDe("gerer")) === "en", "definir_ma_langue change toujours un compte en fr ou en");
await essaie(u.gerer, "select definir_ma_langue('fr')");
await essaie(u.chauffeur, "select choisir_ma_langue('en')");
ok((await langueDe("chauffeur")) === "en", "choisir_ma_langue (écran de cette version) quitte le thaï");
await essaie(u.chauffeur, "select choisir_ma_langue('th')");

// ---- Rejouée : la reprise ne se refait pas ----------------------------------------------------------------------------------------
await essaie(u.voucher, "select choisir_ma_langue('fr')");
await db.exec(lire(M237));
ok((await langueDe("voucher")) === "fr", "rejouée, la 237 ne remet pas en thaï un compte qui a choisi le français entre-temps");
ok((await un("select count(*)::int n from pg_constraint where conrelid = 'public.profils'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%langue%'")).n === 1, "une seule contrainte sur profils.langue après deux passages");

// ---- Retour, deux fois -----------------------------------------------------------------------------------------------------------
await essaie(u.gerer, "select choisir_ma_langue('th')");
horsEtatFinal("retour arrière et rejeu de la migration 237", 4);
await db.exec(lire(R237));
const retour1 = await toutes();
await db.exec(lire(R237));
const retour2 = await toutes();
ok(JSON.stringify(retour1) === JSON.stringify(retour2), "le retour rejoué donne le même état");
for (const k of COMPTES) {
  const voulu = k === "gerer" ? "en" : k === "voucher" ? "fr" : avant[k];
  ok(retour2[k] === voulu, `retour : ${k} → ${retour2[k]} (attendu ${voulu})`);
}
ok(!(await un("select to_regclass('public.langues_avant_237') t")).t, "retour : la table de reprise est retirée");
await essaie(u.employe, "select definir_ma_langue('th')");
ok((await langueDe("employe")) === "fr" && !(await un("select to_regprocedure('public.choisir_ma_langue(text)') f")).f, "retour : choisir_ma_langue retirée, definir_ma_langue('th') ne change plus rien");
let refusTh = null;
try { await db.query("update profils set langue = 'th' where user_id = $1", [u.employe]); } catch (e) { refusTh = e.message; }
ok(!!refusTh, "retour : la contrainte refuse de nouveau 'th'");

// ---- Réappliquée après le retour : la reprise se refait --------------------------------------------------------------------------
await db.exec(lire(M237));
ok((await langueDe("chauffeur")) === "th" && (await langueDe("voucher")) === "th" && (await langueDe("employe")) === "fr", "réappliquée après le retour, la reprise se refait sur les mêmes règles");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
