// Vérifie la migration 174 (lot L13 : la base date dans le fuseau de l'organisation) sur un Postgres en mémoire : schema.sql, les données
// de départ, toutes les migrations. Trois organisations inventées (Asia/Bangkok, Europe/Lisbon, Pacific/Auckland), une horloge simulée
// (16:59, 17:00, 23:59 et 00:00 UTC, veille et lendemain d'un changement d'heure, 31 décembre, 29 février), chaque fonction redéfinie
// appelée par un compte, par la clé de service et comme pg_cron, l'ancienne définition à côté de la nouvelle. Puis le cliquet : aucune
// fonction ne lit l'horloge sans figurer dans une liste où sa raison est écrite. Comptes, organisations et montants inventés.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-jour-organisation.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-jour-organisation.mjs
//
// L'horloge : now() ne se règle pas dans Postgres. Le contrôle remplace, dans SA base seulement, le now() de jour_organisation (migration 157)
// par verif.horloge(), qui rend now() tant qu'aucune heure n'est posée ; il vérifie d'abord que c'est le seul changement. Les anciennes
// définitions sont recopiées dans le schéma « ancien » avec current_date lu sur la même horloge, en UTC comme le serveur Supabase.
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0, oks = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else { oks++; console.log("  ok:", msg); } };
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
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;
const MIG = "migration-174-jour-organisation.sql";
const RETOUR = "retour-174-jour-organisation.sql";
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const num = (n) => parseInt(n.split("-")[1]);
const migrations = migrationsDuDepot();
ok(migrations.includes(MIG), "la migration 174 est dans la liste");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of autour(migrations, MIG).avant) await db.exec(lire(f));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

// ---------------------------------------------------------------- 1. Définitions avant, après, retour, rejeu
const REDEFINIES = ["emettre_facture_fiduciaire(uuid,date,text)", "annuler_facture_fiduciaire(uuid,date,text)", "marquer_envoyee_fiduciaire(uuid[],date)",
  "analyse_faits(uuid,date,date,date,text[])", "tableau_analytique(uuid,date,date,date)", "corriger_commission(uuid,uuid,numeric,numeric,text,text,jsonb,jsonb)",
  "partenaire_acces_de(uuid)"];
const photo = async () => Object.fromEntries((await q(`select p.oid::regprocedure::text sig, pg_get_functiondef(p.oid) def, coalesce(p.proacl::text, '') acl,
  pg_get_userbyid(p.proowner) proprio, p.provolatile vol, p.prosecdef definer, coalesce(p.proconfig::text, '') config, pg_get_function_result(p.oid) rend
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text = any ($1)`, [[...REDEFINIES, "jour_organisation(uuid)", "organisation_de(uuid)"]])).map((r) => [r.sig.replace(/, /g, ","), r]));
const sansEspaces = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/ /g, ""), v]));
console.log("== Définitions : seule la source du jour change ==");
const avant = sansEspaces(await photo());
const nbFonctionsAvant = (await un("select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace")).n;
ok(REDEFINIES.every((s) => avant[s]) && avant["jour_organisation(uuid)"], "les sept fonctions et jour_organisation existent avant la 174");
// La garde de la 174 : posée sans la 157 corrigée, elle s'arrête tout de suite avec un message clair et ne change rien.
const refus = async (preparer, defaire, attendu, msg) => {
  await db.exec(preparer);
  let err = "";
  try { await db.exec(lire(MIG)); } catch (e) { err = e.message; }
  await db.exec("rollback");
  await db.exec(defaire);
  const p = sansEspaces(await photo());
  ok(err.startsWith("Migration 174 refusée") && err.includes(attendu) && REDEFINIES.every((s) => p[s].def === avant[s].def && p[s].acl === avant[s].acl),
    `${msg} : la 174 s'arrête à la garde (« ${err.slice(0, 90)}… ») et les sept définitions restent celles d'avant`);
};
const declencheur = (await un("select pg_get_triggerdef(oid) d from pg_trigger where tgname = 'organisations_fuseau_valide'")).d;
await refus("revoke execute on function jour_organisation(uuid) from authenticated", "grant execute on function jour_organisation(uuid) to authenticated",
  "ouverte à authenticated", "ancienne 157 (jour_organisation fermée aux connectés)");
await refus("drop trigger organisations_fuseau_valide on organisations", declencheur, "organisations_fuseau_valide", "ancienne 157 (sans le contrôle du fuseau)");
await refus("alter function jour_organisation(uuid) rename to jour_organisation_cachee", "alter function jour_organisation_cachee(uuid) rename to jour_organisation",
  "est absente", "sans aucune 157");
const droits = (a) => a.replace(/[{}]/g, "").split(",").sort().join(",");
ok(droits(sansEspaces(await photo())["jour_organisation(uuid)"].acl) === droits(avant["jour_organisation(uuid)"].acl), "après ces essais, jour_organisation a retrouvé ses droits (dans un autre ordre, sans effet)");

await db.exec(lire(MIG));
const apres = sansEspaces(await photo());
const LIGNE_DATE = /current_date|jour_organisation|Asia\/Bangkok|left join organisations o on/i;
for (const s of REDEFINIES) {
  const a = avant[s], b = apres[s];
  ok(a.proprio === b.proprio && a.acl === b.acl && a.vol === b.vol && a.definer === b.definer && a.config === b.config && a.rend === b.rend,
    `${s.split("(")[0]} : propriétaire, droits (${b.acl}), volatilité, security definer, search_path et type rendu inchangés`);
  const la = a.def.split("\n"), lb = b.def.split("\n");
  const ote = la.filter((l) => !lb.includes(l)), ajoute = lb.filter((l) => !la.includes(l));
  const entete = (l) => /^CREATE OR REPLACE FUNCTION/.test(l) && l.replace("DEFAULT CURRENT_DATE", "DEFAULT NULL::date") === lb[0];
  ok(ote.length + ajoute.length > 0 && [...ote, ...ajoute].every((l) => LIGNE_DATE.test(l) || entete(l) || l === lb[0]),
    `${s.split("(")[0]} : ${ote.length} ligne(s) ôtée(s), ${ajoute.length} ajoutée(s), toutes sur la date`);
}
ok(!/current_date|Asia\/Bangkok/i.test(REDEFINIES.map((s) => apres[s].def).join("\n")), "plus aucun current_date ni Asia/Bangkok dans les sept fonctions");
for (const s of ["jour_organisation(uuid)", "organisation_de(uuid)"]) {
  ok(apres[s].def === avant[s].def && droits(apres[s].acl) === droits(avant[s].acl) && /authenticated=X/.test(apres[s].acl) && !/anon=X/.test(apres[s].acl),
    `${s.split("(")[0]} : intacte, ouverte aux connectés et fermée à anon (${apres[s].acl}) : corriger_commission, qui tourne avec les droits de l'appelant, peut l'appeler`);
}
ok(nbFonctionsAvant + 1 === (await un("select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace")).n, "une seule fonction ajoutée, la garde des retours ; aucune retirée");
const garde = await un("select coalesce(proacl::text, '') acl, prosqlbody is not null atomique from pg_proc where oid = 'retour_174_avant_retour_157()'::regprocedure");
ok(garde.atomique && !/(anon|authenticated|service_role)=|^\{=|,=/.test(garde.acl), `garde des retours : begin atomic, fermée à tous les rôles de l'API (${garde.acl})`);
// retour-157 avant retour-174 : refusé sur son drop function, rien ne change.
const RETOUR157 = "retour-157-contexte-organisation.sql";
let err157 = "";
try { await db.exec(lire(RETOUR157)); } catch (e) { err157 = e.message; await db.exec("rollback"); }
const apres157 = sansEspaces(await photo());
ok(/depend/i.test(err157) && apres157["jour_organisation(uuid)"] && REDEFINIES.every((s) => apres157[s].def === apres[s].def),
  `retour-157 passé avant retour-174 : refusé (« ${err157.slice(0, 80)}… »), jour_organisation et les sept fonctions intactes`);
ok((await un("select count(*)::int n from information_schema.columns where table_name = 'organisations' and column_name = 'devise'")).n === 1, "ce refus laisse aussi les colonnes de la 157 en place");

horsEtatFinal("retour de la 174, puis retours 160 et 157 essayés et annulés", 2);
await db.exec(lire(RETOUR));
const retour = sansEspaces(await photo());
ok(REDEFINIES.every((s) => retour[s].def === avant[s].def && retour[s].acl === avant[s].acl) && retour["jour_organisation(uuid)"].def === avant["jour_organisation(uuid)"].def, "retour-174 : les sept définitions d'avant, mot pour mot, mêmes droits ; jour_organisation intacte");
await db.exec(lire(RETOUR));
ok(true, "retour-174 rejoué deux fois sans erreur");
// Dans le bon ordre (retour-174, retour-160 s'il existe, retour-157), retour-157 passe : joué dans une transaction annulée, la 157 reste en place.
const sansTransaction = (f) => lire(f).replace(/^begin;$/m, "").replace(/^commit;$/m, "");
const RETOUR160 = "retour-160-organisation-de.sql";
const avant157 = fs.existsSync(W + RETOUR160) ? sansTransaction(RETOUR160) + "\n" : "";
let ok157 = "";
try { await db.exec("begin;\n" + avant157 + sansTransaction(RETOUR157) + "\nselect 1;"); ok157 = (await un("select to_regprocedure('jour_organisation(uuid)') is null r")).r ? "retiree" : "encore là"; } catch (e) { ok157 = e.message; }
await db.exec("rollback");
ok(ok157 === "retiree" && sansEspaces(await photo())["jour_organisation(uuid)"], `retour-174${avant157 ? ", retour-160" : ""} puis retour-157 : passe (${ok157}), essai annulé`);
await db.exec(lire(MIG)); await db.exec(lire(MIG));
const rejeu = sansEspaces(await photo());
ok(REDEFINIES.every((s) => rejeu[s].def === apres[s].def && rejeu[s].acl === apres[s].acl), "174 rejouée deux fois après le retour : mêmes définitions, mêmes droits");
for (const f of autour(migrations, MIG).apres) await db.exec(lire(f));

// ---------------------------------------------------------------- 2. Horloge simulée et anciennes définitions
const defJO = (await un("select pg_get_functiondef('jour_organisation(uuid)'::regprocedure) d")).d;
await db.exec(`create schema verif;
  create function verif.horloge() returns timestamptz language sql stable as $$ select coalesce(nullif(current_setting('verif.maintenant', true), '')::timestamptz, now()) $$;
  grant usage on schema verif to public; grant execute on function verif.horloge() to public;`);
ok(defJO.split("now()").length === 2, "jour_organisation lit now() une seule fois : c'est le seul point à simuler");
await db.exec(defJO.replace("now()", "verif.horloge()"));
const jourReel = (await un("select jour_organisation(id)::text j from organisations where id = '00000000-0000-0000-0000-00000000a000'")).j;
ok(jourReel === (await un("select (now() at time zone 'Asia/Bangkok')::date::text j")).j, "sans heure posée, l'horloge simulée rend l'heure réelle");
await db.exec("create schema ancien; grant usage on schema ancien to public;");
for (const s of REDEFINIES) {
  const d = avant[s].def.replace("CREATE OR REPLACE FUNCTION public.", "CREATE OR REPLACE FUNCTION ancien.")
    .replace(/current_date/gi, "(verif.horloge() at time zone 'UTC')::date").replace(/now\(\)/g, "verif.horloge()");
  await db.exec(d);
}
await db.exec("grant execute on all functions in schema ancien to authenticated, service_role;");
const heure = (iso) => db.query("select set_config('verif.maintenant', $1, false)", [iso || ""]);
const local = (iso, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const veille = (j) => new Date(Date.parse(j + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
const lendemain = (j) => new Date(Date.parse(j + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);

// Appels : un compte (rôle authenticated et son identifiant), la clé de service (service_role sans identifiant), pg_cron (propriétaire, sans identifiant).
const comme = async (qui, sql, params = []) => {
  const role = qui === "cron" ? null : qui === "service" ? "service_role" : "authenticated";
  const sub = qui === "cron" || qui === "service" ? "" : qui;
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub]);
  if (enTransaction) await db.exec("savepoint appel");
  if (role) await db.exec(`set role ${role}`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { if (enTransaction) await db.exec("rollback to savepoint appel"); return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub', '', false)"); }
};
// Une vérification qui écrit se fait dans une transaction annulée : chaque instant part du même état. Un refus attendu n'annule que son appel.
let enTransaction = false;
const essai = async (fn) => { await db.exec("begin"); enTransaction = true; try { return await fn(); } finally { enTransaction = false; await db.exec("rollback"); } };

// ---------------------------------------------------------------- 3. Trois organisations inventées
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const ORGS = [{ cle: "bkk", tz: "Asia/Bangkok", id: ZWALD }, { cle: "lis", tz: "Europe/Lisbon" }, { cle: "akl", tz: "Pacific/Auckland" }];
const compte = async (email) => (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
let nref = 0;
for (const o of ORGS) {
  if (!o.id) o.id = (await un("insert into organisations (nom, fuseau, langue) values ($1, $2, 'en') returning id", ["Agence " + o.cle, o.tz])).id;
  o.e = (await un("insert into entites (slug, nom, organisation_id, actif) values ($1, $2, $3, true) returning id", ["verif-" + o.cle, "Entreprise " + o.cle, o.id])).id;
  await db.query("insert into reglages (entite_id, valeur) values ($1, $2::jsonb) on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur",
    [o.e, JSON.stringify({ fonctionnement: "taxi", devise: "EUR", fiduciaire: { actif: true }, emetteur: { nom: "Entreprise " + o.cle, adresse: "1 Test Street" } })]);
  o.admin = await compte(`admin-${o.cle}@test`);
  await db.query("update profils set super_admin = true, actif = true, organisation_id = $2 where user_id = $1", [o.admin, o.id]);
  o.chauffeur = await compte(`chauffeur-${o.cle}@test`);
  await db.query("update profils set super_admin = false, actif = true, organisation_id = $2 where user_id = $1", [o.chauffeur, o.id]);
  o.p = (await un("insert into partenaires (entite_id, nom, contact) values ($1, 'Test Partner Co.', '{\"adresse\": \"2 Test Road\"}'::jsonb) returning id", [o.e])).id;
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [o.chauffeur, o.p]);
  o.client = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Jane', 'Example') returning id", [o.e])).id;
}
ok((await q("select fuseau from organisations where id = any ($1) order by fuseau", [ORGS.map((o) => o.id)])).map((r) => r.fuseau).join() === "Asia/Bangkok,Europe/Lisbon,Pacific/Auckland", "trois organisations : Bangkok (Zwald), Lisbonne, Auckland");
// Un service payé sur place dont la commission est reçue le jour donné : prêt pour une facture à la fiduciaire.
const service = async (o, comLe, nets = {}) => {
  const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [o.e, "T-" + ++nref, o.client])).id;
  const r = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place, statut) values ($1, $2, $3, 'Test transfer', $4, 1000, true, 'confirme') returning id", [o.e, d, o.p, comLe || "2026-01-10"])).id;
  await db.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_recue_le) values ($1, $2, $3, $4, $5)", [o.e, r, nets.prevue ?? 100, nets.recue ?? 100, nets.hasOwnProperty("le") ? nets.le : comLe]);
  return { d, r };
};

// ---------------------------------------------------------------- 4. Les instants
const INSTANTS = [
  ["2026-11-29T16:59:00Z", "16:59 UTC"], ["2026-11-29T17:00:00Z", "17:00 UTC"], ["2026-11-29T23:59:00Z", "23:59 UTC"], ["2026-11-30T00:00:00Z", "00:00 UTC"],
  ["2026-03-28T23:30:00Z", "veille du passage à l'heure d'été de Lisbonne"], ["2026-03-29T23:30:00Z", "lendemain du passage à l'heure d'été de Lisbonne"],
  ["2026-04-04T11:30:00Z", "veille du passage à l'heure d'hiver d'Auckland"], ["2026-04-05T11:30:00Z", "lendemain du passage à l'heure d'hiver d'Auckland"],
  ["2026-12-31T16:59:00Z", "31 décembre 16:59 UTC"], ["2026-12-31T17:00:00Z", "31 décembre 17:00 UTC"],
  ["2028-02-28T17:00:00Z", "28 février 2028 17:00 UTC (29 février en Asie)"], ["2028-02-29T12:00:00Z", "29 février 2028 12:00 UTC"],
];
const ZTEST = [["2026-11-29T12:00:00Z", "12:00 UTC"], ["2026-11-29T18:00:00Z", "18:00 UTC"]];

console.log("\n== Jour de l'entreprise et partenaire_acces_de : un compte, la clé de service, pg_cron ==");
for (const [iso, nom] of INSTANTS) {
  await heure(iso);
  for (const o of ORGS) {
    const L = local(iso, o.tz);
    const JE = "select jour_organisation(organisation_de($1))::text j";
    const u = await comme(o.admin, JE, [o.e]);
    const s = await comme("service", JE, [o.e]);
    const c = await comme("cron", JE, [o.e]);
    // L'accès chauffeur : ses courses (compte connecté) commencent au jour local ; les rappels (clé de service) lisent la colonne jour.
    const [pa, ps, pc] = await essai(async () => {
      await service(o, veille(L)); await service(o, L);
      const a = await comme(o.chauffeur, "select string_agg(date_service::text, ',' order by date_service) j from partenaire_courses()");
      const b = await comme("service", "select min(jour)::text j from partenaire_notif_courses($1)", [o.chauffeur]);
      const c2 = await comme("cron", "select jour::text j from partenaire_acces_de($1)", [o.chauffeur]);
      return [a, b, c2];
    });
    const v = [u, s, c, pa, ps, pc].map((x) => (x.ok ? x.rows[0] && x.rows[0].j : "erreur " + x.err));
    ok(v.every((j) => j === L), `${nom}, ${o.tz} : jour ${L} (compte ${v[0]}, service ${v[1]}, cron ${v[2]} ; courses du chauffeur à partir du ${v[3]}, rappels ${v[4]}, cron ${v[5]})`);
  }
}
await heure("2026-11-29T18:00:00Z");
const anonyme = await (async () => { await db.exec("set role anon"); try { await db.query("select jour_organisation(organisation_de($1))", [ORGS[0].e]); return true; } catch { return false; } finally { await db.exec("reset role"); } })();
ok(!anonyme, "la clé publique n'appelle pas jour_organisation");
ok((await comme("cron", "select jour_organisation(organisation_de(gen_random_uuid()))::text j")).rows[0].j === "2026-11-29", "entreprise inconnue : le jour UTC (défaut neutre de jour_organisation)");
const croise = await essai(async () => { const { r } = await service(ORGS[0], "2026-11-20"); return comme(ORGS[1].admin, "select emettre_facture_fiduciaire($1, null, null) id", [r]); });
ok(!croise.ok, "l'administrateur de Lisbonne n'émet pas de facture pour un service de Zwald (" + (croise.err || "accepté") + ")");
// R384-06, fermé par la migration 160 (L4) : pour une organisation qu'il ne voit pas, un compte reçoit le jour UTC, comme pour un uuid
// inconnu. Les sept fonctions de la 174 ne lisent que le jour de l'organisation de la ligne, et ne passent jamais null : chaque
// entreprise vient d'une colonne non nulle.
ok((await comme(ORGS[1].admin, "select jour_organisation($1)::text j", [ZWALD])).rows[0].j === "2026-11-29", "R384-06 fermé : à 18:00 UTC, l'administrateur de Lisbonne reçoit le jour UTC (29.11) pour Zwald, pas son jour local");
ok((await comme(ORGS[0].admin, "select jour_organisation($1)::text j", [ZWALD])).rows[0].j === "2026-11-30", "l'administrateur de Zwald reçoit bien le 30.11");
const nonNulles = await q(`select c.relname || '.' || a.attname col from pg_attribute a join pg_class c on c.oid = a.attrelid
  where c.relnamespace = 'public'::regnamespace and a.attnotnull and (c.relname, a.attname) in (('reservations', 'entite_id'), ('fiduciaire_factures', 'entite_id'), ('entites', 'organisation_id'), ('partenaires', 'entite_id'))`);
// R384-07, changement annoncé : une liste vide ou un id inconnu avec une date future rendait une erreur, ils rendent 0 (rien n'est écrit).
for (const [ids, quoi] of [[[], "liste vide"], [["00000000-0000-0000-0000-0000000f0f0f"], "id de facture inconnu"]]) {
  const nouv = await comme(ORGS[1].admin, "select marquer_envoyee_fiduciaire($1::uuid[], '2026-12-05') n", [ids]);
  const anc = await comme(ORGS[1].admin, "select ancien.marquer_envoyee_fiduciaire($1::uuid[], '2026-12-05') n", [ids]);
  ok(nouv.ok && nouv.rows[0].n === 0 && !anc.ok, `envoi daté du futur, ${quoi} : 0 aujourd'hui, erreur avant (${anc.err})`);
}
ok(nonNulles.length === 4, "les colonnes d'où les sept fonctions tirent l'entreprise ou l'organisation sont non nulles (" + nonNulles.map((r) => r.col).join(", ") + ")");

console.log("\n== Facture et avoir pour la fiduciaire ==");
for (const [iso, nom] of INSTANTS) {
  await heure(iso);
  for (const o of ORGS) {
    const L = local(iso, o.tz), U = iso.slice(0, 10);
    // Facture : la commission reçue aujourd'hui (jour local) se facture ; reçue demain, c'est « dans le futur ».
    const r1 = await essai(async () => {
      const { r } = await service(o, L);
      const f = await comme(o.admin, "select emettre_facture_fiduciaire($1, null, null) id", [r]);
      const ff = f.ok ? await un("select date_facture::text d from fiduciaire_factures where id = $1", [f.rows[0].id]) : null;
      const a2 = f.ok ? await comme(o.admin, "select annuler_facture_fiduciaire($1, $2, null) id", [r, lendemain(L)]) : { ok: true };
      const a = f.ok ? await comme(o.admin, "select annuler_facture_fiduciaire($1, null, null) id", [r]) : { ok: false };
      const aa = a.ok ? await un("select date_facture::text d, numero from fiduciaire_factures where id = $1", [a.rows[0].id]) : null;
      const m1 = f.ok ? await comme(o.admin, "select marquer_envoyee_fiduciaire($1::uuid[], $2::date) n", [[f.rows[0].id], L]) : { ok: false };
      const m2 = f.ok ? await comme(o.admin, "select marquer_envoyee_fiduciaire($1::uuid[], $2::date) n", [[f.rows[0].id], lendemain(L)]) : { ok: false };
      return { f, ff, aa, m1, m2, a2 };
    });
    const r2 = await essai(async () => { const { r } = await service(o, lendemain(L)); return comme(o.admin, "select emettre_facture_fiduciaire($1, null, null) id", [r]); });
    ok(r1.f.ok && r1.ff.d === L, `${nom}, ${o.tz} : facture d'une commission reçue le ${L} acceptée, datée ${r1.ff && r1.ff.d}${r1.f.ok ? "" : " (" + r1.f.err + ")"}`);
    ok(!r2.ok && /dans le futur/.test(r2.err), `${nom}, ${o.tz} : commission reçue le ${lendemain(L)} refusée « dans le futur »`);
    ok(r1.aa && r1.aa.d === L && r1.aa.numero.includes("-" + L.slice(0, 4) + "-"), `${nom}, ${o.tz} : avoir sans date daté ${r1.aa && r1.aa.d}, numéro ${r1.aa && r1.aa.numero}`);
    ok(r1.m1.ok && !r1.m2.ok && /futur/.test(r1.m2.err || ""), `${nom}, ${o.tz} : envoi daté ${L} accepté, ${lendemain(L)} refusé`);
    ok(!r1.a2.ok && /aujourd'hui/.test(r1.a2.err || ""), `${nom}, ${o.tz} : avoir daté du lendemain refusé`);
    if (L !== U) {
      const vieux = await essai(async () => { const { r } = await service(o, L); return comme(o.admin, "select ancien.emettre_facture_fiduciaire($1, null, null) id", [r]); });
      ok(L > U ? !vieux.ok && /futur/.test(vieux.err) : vieux.ok, `${nom}, ${o.tz} : l'ancienne définition (jour UTC ${U}) ${L > U ? "refusait cette facture" : "l'acceptait aussi"}`);
    }
  }
}

console.log("\n== Analyses : sans jour donné, le jour de l'entreprise ==");
for (const [iso, nom] of INSTANTS) {
  await heure(iso);
  for (const o of ORGS) {
    const L = local(iso, o.tz);
    const r = await essai(async () => {
      // Un devis émis aujourd'hui (jour local), ni accepté ni facturé : compté « en attente » seulement à partir de ce jour.
      const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [o.e, "D-" + ++nref, o.client])).id;
      await db.query(`insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'devis', $3, '{"devise":"EUR","lignes":[{"id":"l1","kind":"ligne","libelle":"x","unite":500,"qte":1}]}')`, [o.e, d, L]);
      const x = {};
      for (const [cle, sql] of [["af", "select analyse_faits($1, '2020-01-01', '2020-01-31')::text v"], ["afL", "select analyse_faits($1, '2020-01-01', '2020-01-31', $2)::text v"], ["afV", "select analyse_faits($1, '2020-01-01', '2020-01-31', $3)::text v"],
        ["ta", "select tableau_analytique($1, '2020-01-01', '2020-01-31')::text v"], ["taL", "select tableau_analytique($1, '2020-01-01', '2020-01-31', $2)::text v"], ["taV", "select tableau_analytique($1, '2020-01-01', '2020-01-31', $3)::text v"]]) {
        const p = [o.e, L, veille(L)].slice(0, (sql.match(/\$\d/g) || []).length);
        const res = await comme(o.admin, sql, p);
        x[cle] = res.ok ? res.rows[0].v : "erreur " + res.err;
      }
      x.afNull = (await comme(o.admin, "select analyse_faits($1, '2020-01-01', '2020-01-31', null)::text v", [o.e])).rows[0].v;
      return x;
    });
    ok(r.af === r.afL && r.af !== r.afV && r.afNull === r.afL, `${nom}, ${o.tz} : analyse_faits sans jour = au ${L}, différent de la veille`);
    ok(r.ta === r.taL && r.ta !== r.taV, `${nom}, ${o.tz} : tableau_analytique sans jour = au ${L}, différent de la veille`);
  }
}

console.log("\n== Correction de commission soldée : date de réception ==");
for (const [iso, nom] of INSTANTS) {
  await heure(iso);
  for (const o of ORGS) {
    const L = local(iso, o.tz);
    const appel = (f) => essai(async () => {
      const { r } = await service(o, null, { prevue: 100, recue: 50, le: null });
      const lu = JSON.stringify({ commission_prevue: 100, commission_recue: 50, montant_vente: 1000 });
      const c = await comme(o.admin, `select ${f}($1, $2, 50, null, 'erreur_saisie', null, $3::jsonb, '[]'::jsonb)->'nets'->>'commission_recue_le' d`, [r, o.e, lu]);
      return c.ok ? c.rows[0].d : "erreur " + c.err;
    });
    const n = await appel("corriger_commission");
    ok(n === L, `${nom}, ${o.tz} : commission soldée reçue le ${n}`);
    if (o.tz !== "Asia/Bangkok") {
      const v = await appel("ancien.corriger_commission");
      const B = local(iso, "Asia/Bangkok");
      ok(v === B, `${nom}, ${o.tz} : l'ancienne définition écrivait le jour de Bangkok (${v})${B === L ? ", le même ici" : ", un jour d'écart"}`);
    }
  }
}

console.log("\n== Zwald : identique à 12:00 UTC, un jour plus tard à 18:00 UTC ==");
const Z = ORGS[0];
for (const [iso, nom] of ZTEST) {
  await heure(iso);
  const L = local(iso, Z.tz), U = iso.slice(0, 10);
  // Mêmes données pour les deux définitions, dans une seule transaction annulée : seules les fonctions appelées changent.
  const [n, v] = await essai(async () => {
    const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [Z.e, "Z-" + ++nref, Z.client])).id;
    await db.query(`insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'devis', $3, '{"devise":"EUR","lignes":[{"id":"l1","kind":"ligne","libelle":"x","unite":500,"qte":1}]}')`, [Z.e, d, L]);
    const res = [];
    for (const f of ["X", "ancien.X"]) {
      const fn = (nom) => f.replace("X", nom);
      const { r } = await service(Z, "2026-11-20");
      const e = await comme(Z.admin, `select ${fn("emettre_facture_fiduciaire")}($1, null, null) id`, [r]);
      const a = await comme(Z.admin, `select ${fn("annuler_facture_fiduciaire")}($1, null, null) id`, [r]);
      const aa = a.ok ? (await un("select date_facture::text d from fiduciaire_factures where id = $1", [a.rows[0].id])).d : "erreur " + a.err;
      const m = await comme(Z.admin, `select ${fn("marquer_envoyee_fiduciaire")}($1::uuid[], $2::date) n`, [[e.rows[0].id], L]);
      // Les analyses lisent les mêmes lignes : les deux factures de test sont annulées par leur avoir, seul le devis du jour compte.
      const af = (await comme(Z.admin, `select ${fn("analyse_faits")}($1, '2020-01-01', '2020-01-31')::text v`, [Z.e])).rows[0].v;
      const ta = (await comme(Z.admin, `select ${fn("tableau_analytique")}($1, '2020-01-01', '2020-01-31')::text v`, [Z.e])).rows[0].v;
      const pa = (await comme("cron", `select jour::text j from ${fn("partenaire_acces_de")}($1)`, [Z.chauffeur])).rows[0].j;
      res.push({ avoir: aa, envoi_du_jour: m.ok ? "accepté" : "refusé", af, ta, pa });
    }
    // Les analyses relues une seconde fois avec les deux définitions, sur exactement les mêmes lignes.
    for (const [k, x] of [[0, "X"], [1, "ancien.X"]]) {
      res[k].af = (await comme(Z.admin, `select ${x.replace("X", "analyse_faits")}($1, '2020-01-01', '2020-01-31')::text v`, [Z.e])).rows[0].v;
      res[k].ta = (await comme(Z.admin, `select ${x.replace("X", "tableau_analytique")}($1, '2020-01-01', '2020-01-31')::text v`, [Z.e])).rows[0].v;
    }
    return res;
  });
  if (L === U) {
    ok(n.avoir === v.avoir && n.envoi_du_jour === v.envoi_du_jour && n.af === v.af && n.ta === v.ta && n.pa === v.pa, `${nom} : nouvelle et ancienne définitions rendent la même chose (avoir ${n.avoir}, envoi du ${L} ${n.envoi_du_jour}, analyses identiques)`);
  } else {
    ok(n.avoir === L && v.avoir === U, `${nom} : avoir sans date daté ${n.avoir} (ancienne : ${v.avoir}, la veille)`);
    ok(n.envoi_du_jour === "accepté" && v.envoi_du_jour === "refusé", `${nom} : envoi daté du ${L} accepté (l'ancienne le refusait « dans le futur »)`);
    ok(n.af !== v.af && n.ta !== v.ta, `${nom} : analyses au ${L} (l'ancienne comptait au ${U})`);
    ok(n.pa === v.pa && n.pa === L, `${nom} : accès chauffeur inchangé (${n.pa}), il lisait déjà le fuseau de l'organisation`);
  }
}

console.log("\n== Numérotation : passage de l'année à minuit local, ni trou ni doublon ==");
await heure("2026-12-31T16:00:00Z");
await essai(async () => {
  const s1 = await service(Z, "2026-12-20"), s2 = await service(Z, "2026-12-20"), s3 = await service(Z, "2026-12-20");
  for (const s of [s1, s2, s3]) ok((await comme(Z.admin, "select emettre_facture_fiduciaire($1, null, null) id", [s.r])).ok, "facture de décembre émise");
  const avoir = async (s, iso) => { await heure(iso); const a = await comme(Z.admin, "select annuler_facture_fiduciaire($1, null, null) id", [s.r]); return a.ok ? un("select numero, date_facture::text d, annee, seq from fiduciaire_factures where id = $1", [a.rows[0].id]) : { numero: "erreur " + a.err }; };
  // Bangkok : 16:59:59 UTC = 23:59:59 le 31, 17:00:00 UTC = 00:00:00 le 1er. Le troisième, rejoué à 23:59:59 après coup (ordre inversé).
  const a1 = await avoir(s1, "2026-12-31T16:59:59Z"), a2 = await avoir(s2, "2026-12-31T17:00:00Z"), a3 = await avoir(s3, "2026-12-31T16:59:59Z");
  ok(a1.d === "2026-12-31" && a2.d === "2027-01-01" && a3.d === "2026-12-31", `dates des avoirs : ${a1.d}, ${a2.d}, ${a3.d}`);
  ok(a1.numero.endsWith("-2026-001") && a2.numero.endsWith("-2027-001") && a3.numero.endsWith("-2026-002"), `numéros : ${a1.numero}, ${a2.numero}, ${a3.numero} (chaque année sa suite, sans trou)`);
  const dbl = await q("select numero, count(*) n from fiduciaire_factures group by 1 having count(*) > 1");
  ok(dbl.length === 0, "aucun numéro en double");
  // L'ancienne définition, à 00:00:00 le 1er à Bangkok, datait l'avoir du 31 et le rangeait dans la suite 2026.
  const s4 = await service(Z, "2026-12-20");
  await comme(Z.admin, "select emettre_facture_fiduciaire($1, null, null)", [s4.r]);
  await heure("2026-12-31T17:00:00Z");
  const v = await comme(Z.admin, "select ancien.annuler_facture_fiduciaire($1, null, null) id", [s4.r]);
  const vv = await un("select numero, date_facture::text d from fiduciaire_factures where id = $1", [v.rows[0].id]);
  ok(vv.d === "2026-12-31" && vv.numero.includes("-2026-"), `l'ancienne définition, à minuit le 1er janvier à Bangkok : avoir ${vv.numero} daté ${vv.d} (l'année d'avant)`);
});
await heure(null);

console.log("\n== Fuseau de l'organisation contrôlé ==");
const fz = await comme("cron", "update organisations set fuseau = 'Mars/Olympus' where id = $1", [ORGS[1].id]);
ok(!fz.ok && fz.code === "22023", "un fuseau inconnu est refusé (" + (fz.err || "accepté") + ")");
ok((await comme("cron", "update organisations set fuseau = 'Europe/Lisbon' where id = $1", [ORGS[1].id])).ok, "un nom de la base des fuseaux est accepté");
const cr = await comme("cron", "insert into organisations (nom, fuseau) values ('Agence Faute', 'Bangkok') returning id");
ok(!cr.ok, "une organisation neuve au fuseau inconnu est refusée");

// ---------------------------------------------------------------- 5. Le cliquet
// Toute fonction, valeur par défaut, contrainte, index, vue ou politique qui lit l'horloge doit figurer ici avec sa raison.
// JOUR : lit un jour ou une heure locale (classe a, laissée exprès, ou c). INSTANT : horodatage, âge, verrou ou purge en UTC (classe b).
// Une fonction métier neuve qui lit current_date, ou l'horloge sans être listée, fait échouer ce contrôle : passez par jour_organisation()
// ou jour_organisation(organisation_de(…)), ou ajoutez-la à INSTANT avec sa raison si c'est vraiment un instant.
const JOUR = {
  jour_organisation: "la source du jour local (migration 157)",
  assistant_budget_etat: "classe c : mois du budget de l'organisation éditrice, compté par quota_ia_debut_mois dans son fuseau depuis la migration 231 (lot L9) ; retirée par la 232",
  quota_ia_debut_mois: "lot L9 (migration 231) : le 1er du mois à minuit dans organisations.fuseau, pour l'instant donné (aucune horloge lue)",
  quota_ia_reprise: "lot L9 (migration 231) : le 1er du mois suivant dans organisations.fuseau, pour l'instant donné",
  quota_ia_mois: "lot L9 (migration 231) : le mois AAAA-MM dans organisations.fuseau, pour l'instant donné (clé des alertes)",
  whatsapp_nuit_cle: "classe c : clé de la nuit ; heure de Bangkok (migration 132), gardée pour le retour de la 234 ; plus appelée depuis la 234 (whatsapp_cle_horaire)",
  whatsapp_nuit_motif: "classe c : même nuit (TE-5), lue dans le fuseau de l'organisation depuis la migration 234 (lot L10)",
  whatsapp_cle_horaire: "classe c : clé de la nuit dans le fuseau passé par l'appelant (whatsapp_fuseau de l'organisation), migration 234 (lot L10)",
  notification_fin_silence: "PR 382 (L19) : heure locale lue dans le fuseau de l'organisation",
  controler_fuseau_organisation: "PR 382 (L19, migration 178) : validation du fuseau à l'écriture, lit now() at time zone sans dater ; double le déclencheur organisations_fuseau_valide de la 157",
};
// JOUR_ORG : lit le jour local par jour_organisation(), la voie voulue. Listées quand même, pour qu'une fonction de INSTANT ne se mette
// pas à compter des jours sans que le contrôle le voie.
const JOUR_ORG = {
  emettre_facture_fiduciaire: "migration 174 : date de réception et de l'avoir", annuler_facture_fiduciaire: "migration 174 : date de l'avoir",
  marquer_envoyee_fiduciaire: "migration 174 : borne « dans le futur »", analyse_faits: "migration 174 : jour par défaut",
  tableau_analytique: "migration 174 : jour par défaut", corriger_commission: "migration 174 : jour de réception soldée, plus l'horodatage de la correction",
  paie_emettre: "migration 212 : bornes de la date de paiement et de la période, jour d'émission",
  paie_annuler: "migration 212 : jour d'annulation imprimé, plus l'horodatage",
  envoyer_releves_fiduciaire: "migration 207 : borne « dans le futur » de la date d'envoi d'un relevé",
  effacer_personne_interne: "migration 248 : un voyage est en cours ou à venir au jour de l'agence",
  agent_argent: "migration 263 : borne « dans le futur » d'une commission ou d'un paiement de client, plus l'horodatage de la carte",
  nets_payer: "migration 236 : borne « dans le futur » de la date d'un paiement au partenaire",
  partenaire_acces_de: "migration 174 : jour de l'accès chauffeur", retour_174_avant_retour_157: "migration 174 : garde de l'ordre des retours, n'est appelée par personne",
};
const INSTANT_RAISONS = {
  horodatage: "horodatage de création, de modification ou d'action, en UTC",
  verrou: "verrou de prise ou de réponse de quelques minutes",
  purge: "purge ou fenêtre par âge en heures ou en jours",
  file: "file d'attente technique (reprise, retard de traitement)",
};
const INSTANT = {
  // Migrations 340, 341 et 343 (corriger ses erreurs) : la corbeille du catalogue garde 90 jours en temps absolu, comme celle des dossiers ; une
  // copie, un déplacement ou une modification en lot note l'heure de l'écriture.
  archiver_catalogue: "purge", corbeille_catalogue: "purge", garder_retrait_service: "purge", garder_retrait_client: "purge", temoigner_retrait: "purge", rendre_retrait: "purge", transferer_partenaire: "horodatage", transferer_tarifs: "horodatage", tarifs_en_lot: "horodatage",
  // Migration 244 : fenêtre de dix minutes, en temps absolu, qui regroupe les alertes d'un même compte.
  alerter_compte: "purge",
  // Migrations 270 et 271 (carte d'annulation de l'Assistant, défaire) : l'heure de la décision d'une carte et la fenêtre d'une heure pour défaire, en temps absolu.
  agent_annulation: "horodatage", agent_annulation_message: "horodatage", agent_noter_defaire: "horodatage", agent_marquer_defait: "horodatage",
  // Migrations 300 à 302 (cartes de correction) : l'heure de la décision, la fenêtre d'une heure pour défaire, et le journal vidé après 24 heures.
  agent_correction: "horodatage", agent_fusion: "horodatage", agent_journal_purger: "purge", agent_journal_ecrire: "horodatage", agent_journal_lire: "horodatage",
  // Module Banque (migrations 201 à 206) : décisions horodatées en UTC, et les appels de la personne à l'IA depuis 24 heures.
  banque_apprendre: "horodatage", banque_compte_enregistrer: "horodatage", banque_depense_annuler: "horodatage", banque_depense_enregistrer: "horodatage",
  banque_ignorer: "horodatage", banque_import_annuler: "horodatage", banque_import_annuler_interne: "horodatage",banque_mouvement_recalculer: "horodatage", banque_refuser: "horodatage",
  comptabilite_reponse_signer: "horodatage",
  automatismes_faits_signer: "horodatage",
  // Fiche dossier (migrations 265 à 267) : l'instant exact d'un retrait, d'une décision, d'une annulation, d'un message au client ou d'un « Défaire ».
  paiement_retablir: "horodatage", paiements_retires_signer: "horodatage", dossiers_gardes_signer: "horodatage", services_annuler: "horodatage", annulation_defaire: "horodatage", annulation_prevenue: "horodatage", dossier_annulations_signer: "horodatage",
  // Signaler (migrations 275 à 277) : horodatage d'un retour, d'une réponse, d'un accord ou d'un paquet du journal ; limites par heure ou par jour glissants ; purge à 90 jours.
  retour_envoyer: "horodatage", retour_etat: "horodatage", retour_notifier: "horodatage", retour_preciser: "horodatage", retour_regle: "horodatage", retour_repondre: "horodatage",
  retour_ticket: "horodatage", usage_accepter: "horodatage", usage_effacer: "horodatage", usage_envoyer: "horodatage", usage_pause: "horodatage", usage_retirer: "horodatage",
  usage_synthese: "purge", purger_usage: "purge",
  // Problèmes de l'Assistant (migration 290) : horodatage d'un incident et de son état ; fenêtre de 2 heures qui regroupe les signaux et
  // 40 incidents par personne sur 24 heures, en temps absolu.
  assistant_incident_ecrire: "purge", noter_incident_assistant: "purge", incident_assistant_noter: "horodatage",
  banque_redecouper: "horodatage",
  banque_repondre: "horodatage", banque_rouvrir: "horodatage", banque_valider_ligne: "horodatage", banque_budget: "purge",
  // Migration 215 : la même borne de 365 jours que la purge de l'assistant, pour ne pas archiver ce que la purge supprime.
  journaux_archiver: "purge",
  agent_conversation_libre: "verrou", agent_reponses_en_cours: "verrou", archiver_document: "purge", archiver_dossier: "purge", archiver_nets_document: "purge",
  brochure_ecrire_ligne: "horodatage", controler_agent_carte: "verrou", demande_site_delier: "purge", demande_site_rouvrir: "horodatage", demande_site_relier: "horodatage",
  demandes_site_figer: "horodatage", documents_supprimes: "purge", ecarter_agent_carte: "verrou", figer_agent_carte: "verrou", noter_agent_apprentissage: "horodatage",
  noter_agent_message: "verrou", noter_assistant_retouche: "horodatage", noter_hotel_lieu: "horodatage", noter_temps_trajet: "horodatage",
  partenaire_notifs_changements: "purge", partenaire_saisir_commission: "horodatage", noter_telechargement_releve_fiduciaire: "horodatage", preparer_releve_fiduciaire: "horodatage", prendre_agent_carte_equipe: "verrou", prendre_agent_conversation: "verrou",
  proteger_client_corbeille: "purge", purger_agent_apprentissages: "purge", purger_agent_conversations: "purge", purger_agent_fichiers: "purge",
  purger_assistant_journal: "purge", purger_assistant_retouches: "purge", purger_google_agent: "purge", purger_rappels_h1: "purge", purger_rappels_suivi: "purge",
  purger_whatsapp: "purge", purger_whatsapp_propositions: "purge", regler_plafond_assistant: "horodatage", quota_ia_maintenant: "horodatage", remplacer_agent_conversation: "verrou",
  restaurer_document: "purge", sauvegarde_etat: "horodatage", sauvegarde_noter: "horodatage", site_tenir_a_jour: "horodatage", tenir_a_jour: "horodatage",
  tenir_a_jour_dossier: "horodatage", whatsapp_ajouter_avis_type: "horodatage", whatsapp_confirmer_envoi: "horodatage", whatsapp_etape_outil: "horodatage",
  whatsapp_etat_reception: "file", whatsapp_nuit_resultat: "horodatage", whatsapp_pret_outil: "horodatage", whatsapp_proposition_traitee: "horodatage",
  whatsapp_ranger: "horodatage", whatsapp_ranger_voucher: "verrou", whatsapp_rechercher: "purge", whatsapp_regler_nuit: "horodatage",
  whatsapp_reprendre_nuit: "file", whatsapp_reserver_evenement: "file", whatsapp_reserver_nuit: "horodatage", whatsapp_tenir_a_jour: "horodatage",
  whatsapp_compte_normaliser: "horodatage",
  whatsapp_temoin: "horodatage",
  // Classées d'avance, encore dans les PR ouvertes au 29.11.2026 (371 et 372 WhatsApp et Assistant, 378 L12, 381 L17, 382 L19) : leur fusion ne fait pas échouer ce contrôle.
  arreter_agent_reponse: "verrou", assistant_signaler_fin: "horodatage", controler_preference_notification: "horodatage", controler_site: "horodatage",
  etat_mise_en_route: "horodatage", garder_agent_brouillon: "horodatage", marquer_notifications_lues: "horodatage", noter_agent_etape: "horodatage",
  notifications_a_distribuer: "file", notifications_distribuees: "file", notifier: "file", prendre_agent_conversation_envoi: "verrou",
  purger_notifications: "purge", reessayer_agent_reponse: "verrou", whatsapp_attribuer: "horodatage", whatsapp_garder_brouillon: "horodatage",
  whatsapp_marquer: "horodatage", whatsapp_notes_poser: "horodatage",
  // PR 382 à sa tête caa38220 (migration 177) et PR 385 (migration 186, mémoire de l'assistant). Les migrations 159 (378), 166 (373) et 176 (381)
  // ne lisent l'horloge que dans des fonctions déjà classées. 187 à 189 sont réservées et pas encore écrites : la PR fusionnée en second rejoue ce contrôle.
  archiver_notifications: "horodatage", marquer_notifications_lues_groupe: "horodatage", signaler_presence: "horodatage",
  agent_brouillon_parti: "verrou", memoire_modifier: "horodatage", memoire_oublier: "purge", purger_agent_memoire_journal: "purge",
  // Rencontre 384 × 385 : purge quotidienne du journal de la mémoire à un an (R385-08, cron-memoire-journal.sql), un instant.
  purger_journal_memoire: "purge",
  // Import et champs de l'agence (migrations 187 à 189, PR 388) : horodatages d'action en UTC ; controler_champs reconnaît une ligne restaurée
  // d'une sauvegarde à sa date de création de plus d'une minute (fenêtre par âge, aucun jour lu).
  annuler_import: "horodatage", controler_champ_definition: "horodatage", controler_champs: "purge", memoriser_correspondance: "horodatage",
  terminer_import: "horodatage",
  // Migration 194 (demandes d'essai) : quotas par fenêtre en heures, purge à 90 et 180 jours, dates d'état et de réglage, en UTC.
  // Salaires (migration 211) : date de modification d'un salarié, en UTC.
  paie_employe_suivre: "horodatage",
  // Procédures de l'Assistant (migration 310) : dates de création et de modification, en UTC.
  noter_agent_procedure: "horodatage",
  // Prix du site (migration 330) : dates de modification et de demande de build, et deux minutes entre deux relances, en temps absolu.
  prix_site_ecrire: "horodatage", prix_site_reecrire: "horodatage", prix_site_lancer: "horodatage", prix_site_reconstruire: "verrou",
  // Effacement d'une personne, conservation et départ (migrations 248 et 249) : dates d'action et de passage, âge des lignes en jours, en UTC.
  eff_avant: "horodatage",
  effacer_personne: "horodatage", rejouer_effacements: "horodatage", conservation_regler: "horodatage", purger_conservation: "horodatage", demander_fermeture: "horodatage", export_tables: "horodatage",
  annuler_fermeture: "horodatage", effacer_organisation: "horodatage", conservation_passer: "purge",
  deposer_demande_essai: "purge", purger_demandes_essai: "purge", demande_essai_suivre: "horodatage", essai_reglages_dater: "horodatage", noter_essai: "purge",
};
console.log("\n== Cliquet : qui lit l'horloge ==");
const HORLOGE = /\b(now\s*\(\s*\)|current_timestamp|clock_timestamp\s*\(|statement_timestamp\s*\(|transaction_timestamp\s*\(|localtimestamp|localtime|current_time|current_date|timeofday\s*\()|'now'/i;
const T = "(now|current_timestamp|clock_timestamp|statement_timestamp|transaction_timestamp|localtimestamp)";
const JOUR_RE = new RegExp([
  String.raw`\b(current_date|localtimestamp|localtime|current_time\b)`, String.raw`at\s+time\s+zone`, String.raw`\btimezone\s*\(`,
  String.raw`::\s*date\b[^\n]*\b(now|current_timestamp|clock_timestamp)\b`,
  // une horloge suivie d'un ::date, avec ou sans cast intermédiaire (::timestamp, ::text) et parenthèses de pg_get_functiondef
  String.raw`\b${T}\b(\s*\(\s*\))?(\s*\)?\s*::\s*[a-z][a-z ]*?)*?\s*\)?\s*::\s*date\b`,
  String.raw`\bdate\s*\(\s*${T}\b`, String.raw`\bcast\s*\(\s*\(?\s*${T}\b[^;]*?\bas\s+date\b`,
  String.raw`'(today|tomorrow|yesterday)'`, String.raw`'now'\s*(::\s*[a-z][a-z ]*?\s*)*::\s*date\b`,
  String.raw`date_trunc\s*\(\s*'(day|week|month|quarter|year)'`, String.raw`extract\s*\([^)]*from\s+${T}`, String.raw`date_part\s*\([^)]*${T}`,
  String.raw`to_char\s*\(\s*${T}`,
].join("|"), "i");
// SQL construit à l'exécution : le cliquet ne lit pas le texte final, chaque fonction est donc écrite ici avec ce qu'elle construit.
const DYNAMIQUE_RE = /\bexecute\s+(format\s*\(|[^;]*\|\|)/i;
const sansCommentaires = (t) => t.replace(/--[^\n]*/g, "");
const PLANTES = ["return current_date;", "return localtimestamp;", "return timezone('Asia/Bangkok', now())::date;", "return clock_timestamp()::date;",
  "return to_char(now(), 'YYYY');", "return extract(year from now());", "return 'today'::date;", "return 'tomorrow'::date;", "return 'now'::text::date;",
  "return 'now'::date;", "return date(now());", "return cast(now() as date);", "SELECT CAST(now() AS date);", "return now()::timestamp::date;",
  "SELECT ((now())::timestamp without time zone)::date;", "SELECT (now())::date;", "return statement_timestamp()::date;", "return transaction_timestamp()::date;",
  "return date(current_timestamp);", "return date_trunc('month', now());"];
const rates = PLANTES.filter((t) => !JOUR_RE.test(t));
ok(rates.length === 0, `le cliquet reconnaît comme lecture du jour les ${PLANTES.length} formes plantées` + (rates.length ? " ; ratées : " + rates.join(" | ") : ""));
const INSTANTS_PURS = ["update t set le = now();", "where cree_le > now() - interval '24 hours'", "values (now(), p_jour::date)", "select clock_timestamp();"];
ok(INSTANTS_PURS.every((t) => !JOUR_RE.test(t)), "un horodatage ou une fenêtre par âge n'est pas pris pour une lecture du jour");
ok(DYNAMIQUE_RE.test("execute 'select current' || '_date' into d;") && DYNAMIQUE_RE.test("execute format('select %I', c);"), "un execute de SQL construit est repéré");
const fns = await q(`select p.proname nom, pg_get_functiondef(p.oid) def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')`);
const lus = new Map();
for (const f of fns) { const t = sansCommentaires(f.def); if (HORLOGE.test(t) || JOUR_RE.test(t)) lus.set(f.nom, (lus.get(f.nom) || false) || JOUR_RE.test(t)); }
const DYNAMIQUE = {
  remettre_catalogue: "migration 340 : format() sur une liste fermée de tables du catalogue et leurs colonnes (restauration), sans horloge",
  nettoyer_reference: "format() sur des noms de table et de colonne (restauration), sans horloge",
  restaurer_lignes: "format() sur des noms de table et de colonne (restauration), sans horloge",
  sauvegarde_table: "format() sur un nom de schéma et de table (sauvegarde), sans horloge",
  whatsapp_rattacher: "format() sur des noms de table et de colonne (fusion de conversations), sans horloge",
  notifications_reveiller: "PR 382 (migration 177) : texte fixe, le || est dans les paramètres (jeton), sans horloge",
  purger_champ: "PR 388 (migration 187) : format() sur un nom de table fixe (clients, dossiers ou reservations), sans horloge",
  fiche_liee: "PR 388 (migration 188) : format() sur une table et une colonne lues dans pg_constraint (clés étrangères), sans horloge",
  eff_passer: "migration 248 : format() sur les tables et colonnes écrites dans carte_effacement(), le texte cherché passe en paramètre, sans horloge",
  eff_chercher: "migration 248 : les mêmes tables et colonnes de carte_effacement(), en lecture, le motif en paramètre",
  eff_phrases: "migration 248 : table de carte_effacement(), colonnes de eff_colonnes, clé de eff_cle et dossier de eff_dossier (pg_attribute, pg_index), l'organisation et le motif en paramètre",
  noter_dossier_disparu: "migration 248 : une mise à jour écrite en entier sur comptabilite_reponses, construite seulement parce que la table arrive avec la 261, sans horloge",
  eff_composes: "migration 248 : table et colonnes de carte_effacement(), l'organisation et les motifs en paramètre",
  eff_retirer: "migration 248 : les mêmes, en écriture, ligne par ligne, toujours avec la condition d'organisation",
  effacer_personne_interne: "migration 248 : format() sur les colonnes de reservations_nets écrites dans carte_effacement(), le motif et les dossiers en paramètre",
  eff_est_lieu: "migration 248 : deux tables écrites dans la fonction (hotels_lieux, lieux_geo), le nom en paramètre",
  eff_balayer: "migration 248 : format() sur les tables et colonnes lues dans pg_class, le texte cherché passe en paramètre, sans horloge",
  conservation_passer: "migration 249 : format() sur les conditions écrites dans conservation_familles(), la date limite passe en paramètre",
  export_tables: "migration 249 : format() sur les tables lues dans pg_class et le filtre de filtre_organisation(), sans horloge",
  export_page: "migration 249 : format() sur une table vérifiée dans pg_class et sa clé primaire, sans horloge",
  travail_depuis: "migration 249 : format() sur les tables et les dates de création lues dans pg_class et pg_attribute, la date en paramètre, sans horloge",
  references_orphelines: "migration 249 : format() sur les clés étrangères lues dans pg_constraint, sans horloge",
  effacer_organisation_interne: "migration 249 : format() sur les tables lues dans pg_class et les clés étrangères lues dans pg_constraint, sans horloge",
};
const dynNonListees = [...new Set(fns.filter((f) => DYNAMIQUE_RE.test(sansCommentaires(f.def))).map((f) => f.nom))].filter((n) => !DYNAMIQUE[n]);
ok(dynNonListees.length === 0, "chaque fonction qui exécute du SQL construit est listée avec ce qu'elle construit" + (dynNonListees.length ? " ; manquent : " + dynNonListees.join(", ") : ""));
// En begin atomic, 'today'::date est figé à la date de création : pg_get_functiondef ne montre plus qu'une date. On lit donc aussi le texte des migrations.
const figees = migrations.filter((f) => /'(today|tomorrow|yesterday)'/i.test(sansCommentaires(lire(f))));
ok(figees.length === 0, "aucune migration n'écrit 'today', 'tomorrow' ni 'yesterday'" + (figees.length ? " : " + figees.join(", ") : ""));
const ORG_RE = /\bjour_organisation\s*\(/i;
const parOrg = [...new Set(fns.filter((f) => f.nom !== "jour_organisation" && ORG_RE.test(sansCommentaires(f.def).replace(/^CREATE OR REPLACE FUNCTION[^\n]*/, ""))).map((f) => f.nom))];
const orgNonListe = parOrg.filter((n) => !JOUR_ORG[n]);
ok(orgNonListe.length === 0, `les ${parOrg.length} fonctions qui appellent jour_organisation() sont listées dans JOUR_ORG` + (orgNonListe.length ? " ; manquent : " + orgNonListe.join(", ") : ""));
const orgAilleurs = parOrg.filter((n) => INSTANT[n] || JOUR[n]);
ok(orgAilleurs.length === 0, "aucune d'elles n'est aussi classée INSTANT ou JOUR" + (orgAilleurs.length ? " : " + orgAilleurs.join(", ") : ""));
const orgPerimes = Object.keys(JOUR_ORG).filter((n) => fns.some((f) => f.nom === n) && !parOrg.includes(n));
if (orgPerimes.length) console.log("  note : n'appellent plus jour_organisation(), retirez-les de JOUR_ORG :", orgPerimes.join(", "));
const jourNonListe = [...lus].filter(([n, j]) => j && !JOUR[n]).map(([n]) => n);
const horlogeNonListee = [...lus].filter(([n, j]) => !j && !JOUR[n] && !INSTANT[n] && !JOUR_ORG[n]).map(([n]) => n);
ok(jourNonListe.length === 0, "aucune fonction ne lit le jour courant (current_date, at time zone, ::date sur now()…) hors de la liste JOUR" + (jourNonListe.length ? " : " + jourNonListe.join(", ") : ""));
ok(horlogeNonListee.length === 0, `les ${[...lus].filter(([, j]) => !j).length} fonctions qui lisent un instant sont toutes listées avec leur raison` + (horlogeNonListee.length ? " ; manquent : " + horlogeNonListee.join(", ") : ""));
ok(Object.values(INSTANT).every((r) => INSTANT_RAISONS[r]), "chaque instant listé porte une raison connue");
const perimes = Object.keys(JOUR).filter((n) => fns.some((f) => f.nom === n) && !lus.get(n));
if (perimes.length) console.log("  note : ne lisent plus le jour, retirez-les de JOUR :", perimes.join(", "));
const autres = [
  ...(await q(`select 'défaut ' || c.relname || '.' || a.attname o, pg_get_expr(d.adbin, d.adrelid) e, format_type(a.atttypid, a.atttypmod) t from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where c.relnamespace = 'public'::regnamespace`)).filter((r) => JOUR_RE.test(r.e) || (HORLOGE.test(r.e) && !/^timestamp/.test(r.t))),
  ...(await q(`select 'contrainte ' || conname o, pg_get_constraintdef(oid) e from pg_constraint where connamespace = 'public'::regnamespace`)).filter((r) => HORLOGE.test(r.e) || JOUR_RE.test(r.e)),
  ...(await q(`select 'index ' || indexname o, indexdef e from pg_indexes where schemaname = 'public'`)).filter((r) => HORLOGE.test(r.e) || JOUR_RE.test(r.e)),
  ...(await q(`select 'vue ' || viewname o, definition e from pg_views where schemaname = 'public'`)).filter((r) => HORLOGE.test(r.e) || JOUR_RE.test(r.e)),
  ...(await q(`select 'politique ' || tablename || '.' || policyname o, coalesce(qual, '') || ' ' || coalesce(with_check, '') e from pg_policies where schemaname = 'public'`)).filter((r) => HORLOGE.test(r.e) || JOUR_RE.test(r.e)),
];
ok(autres.length === 0, "aucune valeur par défaut datée, contrainte, index, vue ni politique ne lit l'horloge (hors horodatages timestamptz)" + (autres.length ? " : " + autres.map((r) => r.o).join(", ") : ""));

console.log(`\n${echecs ? "ÉCHEC" : "OK"} : ${oks} contrôles passés, ${echecs} en échec.`);
process.exit(echecs ? 1 : 0);
