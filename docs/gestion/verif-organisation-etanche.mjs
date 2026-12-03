// Vérifie la migration 160 et la correction de la 157 (fuite G3, PR 379) sur un Postgres en mémoire : jour_organisation() et organisation_de() ne
// répondent plus qu'à qui voit l'organisation. Comptes, organisations et entreprises inventés (sauf Zwald, reprise de la 157).
//   1. Matrice : 8 appelants x 4 cibles x 2 fonctions, avant (anciennes définitions) et après.
//   2. Zwald sur 24 instants : pour chaque appelant légitime, les deux fonctions et 13 appelants rendent la même chose avant et après.
//   3. Dans une fonction security definer, current_setting('role') et auth.uid() restent ceux de l'appelant (vérifié, pas supposé).
//   4. Ordre de mise en ligne, rejeu, retour, rejeu.
//   GESTION_SQL=<repo>/docs/gestion/ [GESTION_SQL_EXTRA=<dossier des migrations 174 et 186>] node verif-organisation-etanche.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const X = process.env.GESTION_SQL_EXTRA || "";
let echecs = 0, nok = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else { nok++; if (!process.env.SILENCE) console.log("  ok:", msg); } };
// Le harnais de Supabase : anon, authenticated et service_role, droits par défaut des fonctions aux trois (comme sur le projet).
const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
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
const lire = (d, f) => fs.readFileSync(d + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const num = (n) => parseInt(n.split("-")[1]);
// Toutes les migrations du dépôt (chargeur partagé), plus celles d'une autre branche quand GESTION_SQL_EXTRA est donné.
let fichiers = migrationsDuDepot(W).map((n) => [W, n]);
if (X) fichiers = fichiers.concat(migrationsDuDepot(X).map((n) => [X, n]));
fichiers.sort((a, b) => num(a[1]) - num(b[1]));
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire(W, "schema.sql") + lire(W, "donnees-ztp-depart.sql"));
ok(fichiers.some(([, f]) => f === "migration-160-organisation-de.sql"), "la migration 160 est dans la liste");
for (const [d, f] of fichiers) await db.exec(lire(d, f));
const extra = fichiers.filter(([d]) => d === X).map(([, f]) => num(f));
console.log(`${fichiers.length} migrations jouées${extra.length ? ", dont " + extra.join(" et ") + " d'autres branches" : ""}`);
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

// ---------------------------------------------------------------- Horloge simulée : now() de jour_organisation seulement
await db.exec(`create schema verif;
  create function verif.horloge() returns timestamptz language sql stable as $$ select coalesce(nullif(current_setting('verif.maintenant', true), '')::timestamptz, now()) $$;
  grant usage on schema verif to public; grant execute on function verif.horloge() to public;`);
const defJO = (await un("select pg_get_functiondef('jour_organisation(uuid)'::regprocedure) d")).d;
const defOD = (await un("select pg_get_functiondef('organisation_de(uuid)'::regprocedure) d")).d;
ok(defJO.split("now()").length === 2 && defJO.split("organisation_visible(o.id)").length === 2, "jour_organisation lit now() une fois et organisation_visible() une fois");
ok(defOD.includes("organisation_visible(x.organisation_id)"), "organisation_de passe par organisation_visible()");
const NOUVEAU_JO = defJO.replace("now()", "verif.horloge()");
// Avant la correction : la même définition sans le contrôle (157 d'avant la correction G3) ; organisation_de de la migration 42 (retour-160).
const ANCIEN_JO = NOUVEAU_JO.replace(" AND organisation_visible(o.id)", "").replace(" and organisation_visible(o.id)", "");
ok(ANCIEN_JO !== NOUVEAU_JO && !ANCIEN_JO.includes("organisation_visible"), "l'ancienne jour_organisation ne diffère que par le contrôle");
const RETOUR160 = lire(W, "retour-160-organisation-de.sql");
const MIG160 = lire(W, "migration-160-organisation-de.sql");
horsEtatFinal("comparaison avec la base d'avant la 160, puis retours 160 et 157", 5);
const versAvant = async () => { await db.exec(RETOUR160); await db.exec(ANCIEN_JO); };
const versApres = async () => { await db.exec(MIG160); await db.exec(NOUVEAU_JO); };
const acl = async () => (await un("select array_to_string(proacl, ' ') a from pg_proc where oid = 'organisation_de(uuid)'::regprocedure")).a + " | " + (await un("select array_to_string(proacl, ' ') a from pg_proc where oid = 'jour_organisation(uuid)'::regprocedure")).a;
// L'horloge simulée d'abord : la garde d'ordre du chargeur compare la base à celle-ci, avant et après chaque passage par l'ancienne définition.
await db.exec(NOUVEAU_JO);
const aclApres = await acl();
await versAvant(); const aclAvant = await acl(); await versApres();
ok(aclAvant === aclApres, "mêmes droits avant et après (create or replace les garde) : " + aclApres.replace(/=X\/postgres/g, "").replace(/postgres ?/g, ""));

// ---------------------------------------------------------------- Organisations et comptes
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const A = { id: ZWALD, tz: "Asia/Bangkok", entites: (await db.query("select id from entites where organisation_id = $1 order by slug", [ZWALD])).rows.map((r) => r.id) };
const B = { tz: "Pacific/Auckland" };
B.id = (await un("insert into organisations (nom, fuseau, langue) values ('Agence Test B', $1, 'en') returning id", [B.tz])).id;
B.entites = [(await un("insert into entites (slug, nom, organisation_id, actif) values ('verif-b', 'Entreprise B', $1, true) returning id", [B.id])).id];
const INCONNU = "00000000-0000-4000-8000-0000000fffff";
const compte = async (email) => (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
const profil = (u, champs) => db.query(`update profils set ${Object.keys(champs).map((k, i) => `${k} = $${i + 2}`).join(", ")} where user_id = $1`, [u, ...Object.values(champs)]);
const U = {};
U.editeur = await compte("editeur@test"); await profil(U.editeur, { plateforme: true, actif: true });
U.adminA = await compte("admin-a@test"); await profil(U.adminA, { super_admin: true, actif: true, organisation_id: A.id });
U.employeA = await compte("employe-a@test"); await profil(U.employeA, { super_admin: false, actif: true, organisation_id: A.id });
await db.query("insert into membres (user_id, entite_id, role_id) select $1, r.entite_id, r.id from roles r where r.entite_id = $2 and r.nom = 'Éditeur'", [U.employeA, A.entites[0]]);
U.partenaireA = await compte("partenaire-a@test"); await profil(U.partenaireA, { super_admin: false, actif: true, organisation_id: A.id });
const taxiA = (await un("select id from entites where organisation_id = $1 and slug = 'taxi'", [ZWALD])).id;
await db.query(`update reglages set valeur = valeur || '{"fonctionnement": "taxi"}'::jsonb where entite_id = $1`, [taxiA]);
const pA = (await un("insert into partenaires (entite_id, nom) values ($1, 'Test Partner Co.') returning id", [taxiA])).id;
await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [U.partenaireA, pA]);
U.adminB = await compte("admin-b@test"); await profil(U.adminB, { super_admin: true, actif: true, organisation_id: B.id });
ok((await un("select count(*)::int n from profils where user_id = any ($1) and actif", [Object.values(U)])).n === 5, "cinq comptes actifs : éditeur, administratrice, employé et partenaire de Zwald (A), administratrice de B");

// Un appel comme le ferait l'API : rôle posé (set role) et jeton (request.jwt.claims, request.jwt.claim.sub). pg_cron : propriétaire, sans jeton.
const APPELANTS = ["editeur", "adminA", "employeA", "partenaireA", "adminB", "anon", "service", "cron"];
const NOMS = { editeur: "éditeur", adminA: "administratrice de A", employeA: "employé de A", partenaireA: "partenaire de A", adminB: "administratrice de B", anon: "anon", service: "service_role", cron: "pg_cron" };
let enTransaction = false;
const comme = async (qui, sql, params = []) => {
  const role = qui === "cron" ? null : qui === "service" ? "service_role" : qui === "anon" ? "anon" : "authenticated";
  const sub = U[qui] || "";
  await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)", [sub, role ? JSON.stringify({ role, ...(sub ? { sub } : {}) }) : ""]);
  if (enTransaction) await db.exec("savepoint appel");
  if (role) await db.exec(`set role ${role}`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { if (enTransaction) await db.exec("rollback to savepoint appel"); return { ok: false, err: e.message }; }
  finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)"); }
};
const essai = async (fn) => { await db.exec("begin"); enTransaction = true; try { return await fn(); } finally { enTransaction = false; await db.exec("rollback"); } };
const heure = (iso) => db.query("select set_config('verif.maintenant', $1, false)", [iso || ""]);
const local = (iso, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

// ---------------------------------------------------------------- 3. L'appelant à travers une fonction security definer
await db.exec(`create function verif.qui() returns text language sql stable security definer set search_path = public as $$
  select coalesce(current_setting('role', true), '') || '|' || coalesce(auth.uid()::text, '') || '|' || current_user $$;
  grant execute on function verif.qui() to public;`);
console.log("\n== L'appelant dans une fonction security definer ==");
for (const q of ["adminB", "partenaireA", "service", "cron"]) {
  const r = (await comme(q, "select verif.qui() v")).rows[0].v.split("|");
  const roleAttendu = q === "cron" ? "none" : q === "service" ? "service_role" : "authenticated";
  ok(r[0] === roleAttendu && r[1] === (U[q] || "") && r[2] === "postgres", `${NOMS[q]} : dans la fonction, rôle « ${r[0]} », auth.uid() ${r[1] ? "= le compte" : "vide"}, current_user ${r[2]}`);
}

// ---------------------------------------------------------------- 1. Matrice
// Instant choisi pour que les trois jours diffèrent : 18:00 UTC le 29 novembre, déjà le 30 à Bangkok (A) et à Auckland (B).
const T = "2026-11-29T18:00:00Z";
const JOURS = { [local(T, A.tz)]: "jour de A", [local(T, B.tz)]: "jour de B", [local(T, "UTC")]: "jour UTC" };
ok(local(T, A.tz) === "2026-11-30" && local(T, B.tz) === "2026-11-30" && local(T, "UTC") === "2026-11-29", "à 18:00 UTC, A et B sont au 30, UTC au 29");
const lbl = (fn, r) => {
  if (!r.ok) return /permission denied/.test(r.err) ? "refus" : "erreur";
  const v = r.rows[0].v;
  if (v === null) return "null";
  if (fn === "jour") return local(T, "UTC") === v ? "jour UTC" : "jour local";
  return v === A.id ? "A" : v === B.id ? "B" : v;
};
const CIBLES = { A: { org: A.id, ent: A.entites[0] }, B: { org: B.id, ent: B.entites[0] }, inconnu: { org: INCONNU, ent: INCONNU }, null: { org: null, ent: null } };
const matrice = async () => {
  await heure(T);
  const m = {};
  for (const q of APPELANTS) for (const [c, cible] of Object.entries(CIBLES)) {
    m[`${q}|jour|${c}`] = lbl("jour", await comme(q, "select jour_organisation($1::uuid)::text v", [cible.org]));
    m[`${q}|org|${c}`] = lbl("org", await comme(q, "select organisation_de($1::uuid)::text v", [cible.ent]));
  }
  await heure("");
  return m;
};
const apres = await matrice();
await versAvant(); const avant = await matrice(); await versApres();
// Attendu après : un compte ne voit que sa propre organisation (l'éditeur toutes) ; service_role et pg_cron voient tout ; anon refusé
// (aucun droit d'exécution, inchangé). Toute autre cible : la réponse d'un identifiant inconnu.
const voit = (q, c) => ["service", "cron", "editeur"].includes(q) ? c === "A" || c === "B" : (c === "A" && ["adminA", "employeA", "partenaireA"].includes(q)) || (c === "B" && q === "adminB");
for (const q of APPELANTS) for (const c of Object.keys(CIBLES)) {
  const attJ = q === "anon" ? "refus" : voit(q, c) ? "jour local" : "jour UTC";
  const attO = q === "anon" ? "refus" : voit(q, c) ? c : "null";
  ok(apres[`${q}|jour|${c}`] === attJ && apres[`${q}|org|${c}`] === attO, `${NOMS[q]} → ${c} : jour_organisation « ${apres[`${q}|jour|${c}`]} », organisation_de « ${apres[`${q}|org|${c}`]} »`);
}
// Pas d'oracle : pour chaque compte, une cible qu'il ne voit pas rend exactement ce que rend l'identifiant inconnu.
for (const q of APPELANTS.filter((q) => q !== "anon")) for (const c of ["A", "B"].filter((c) => !voit(q, c))) {
  ok(apres[`${q}|jour|${c}`] === apres[`${q}|jour|inconnu`] && apres[`${q}|org|${c}`] === apres[`${q}|org|inconnu`], `${NOMS[q]} : ${c} ne se distingue pas d'un identifiant inconnu`);
}
// Les deux fuites d'avant, fermées : l'administratrice de B lisait le jour et l'organisation de A.
ok(avant["adminB|jour|A"] === "jour local" && avant["adminB|org|A"] === "A", "avant : l'administratrice de B lisait le jour local de A et l'organisation de son entreprise (les deux fuites)");
const changes = Object.keys(apres).filter((k) => apres[k] !== avant[k]);
ok(changes.every((k) => { const [q, , c] = k.split("|"); return !voit(q, c) && q !== "anon" && (c === "A" || c === "B"); }), `seules changent les cases d'un compte vers une organisation qu'il ne voit pas (${changes.length} cases)`);
// Tableau pour la PR.
const lignes = ["| Appelant | jour_organisation : A / B / inconnu / null | organisation_de : A / B / inconnu / null |", "|---|---|---|"];
const cell = (m, q, f) => Object.keys(CIBLES).map((c) => (avant[`${q}|${f}|${c}`] !== apres[`${q}|${f}|${c}`] ? `~~${avant[`${q}|${f}|${c}`]}~~ **${apres[`${q}|${f}|${c}`]}**` : apres[`${q}|${f}|${c}`])).join(" / ");
for (const q of APPELANTS) lignes.push(`| ${NOMS[q]} | ${cell(null, q, "jour")} | ${cell(null, q, "org")} |`);
if (process.env.MATRICE) fs.writeFileSync(process.env.MATRICE, lignes.join("\n") + "\n");

// ---------------------------------------------------------------- 2. Zwald sur 24 instants, avant et après
const INSTANTS = [
  "2026-11-29T16:59:00Z", "2026-11-29T17:00:00Z", "2026-11-29T23:59:00Z", "2026-11-30T00:00:00Z", "2026-11-29T12:00:00Z", "2026-11-29T18:00:00Z",
  "2026-03-28T23:30:00Z", "2026-03-29T23:30:00Z", "2026-04-04T11:30:00Z", "2026-04-05T11:30:00Z", "2026-09-26T13:30:00Z", "2026-09-27T14:30:00Z",
  "2026-12-31T16:59:00Z", "2026-12-31T17:00:00Z", "2027-01-01T00:00:00Z", "2027-06-30T17:00:00Z",
  "2028-02-28T16:59:00Z", "2028-02-28T17:00:00Z", "2028-02-29T12:00:00Z", "2028-02-29T17:00:00Z",
  "2026-11-12T03:00:00Z", "2026-11-12T22:59:00Z", "2027-03-28T01:30:00Z", "2027-10-31T00:30:00Z",
];
ok(INSTANTS.length === 24 && new Set(INSTANTS).size === 24, "24 instants distincts : bascules de jour à Bangkok, heures d'été de Lisbonne et d'Auckland, fin d'année, 29 février");
const LEGITIMES = ["editeur", "adminA", "employeA", "partenaireA", "service", "cron"];
const has = async (sig) => (await un("select to_regprocedure($1) is not null r", [sig])).r;
// Les appelants exécutables sans données : le résultat complet (texte JSON) est comparé. Les fiduciaires et l'analytique (174) le sont
// aussi quand la migration est jouée. Chaque appel vise Zwald.
const [e1, e2, e3] = A.entites;
const APPELS = [
  ["permissions_dans", "select permissions_dans($1::uuid) v", [e1]], ["voit_tout", "select voit_tout($1::uuid) v", [e1]],
  ["est_membre", "select est_membre($1::uuid) v", [e2]], ["equipe_de", "select coalesce(jsonb_agg(x order by x.user_id), '[]') v from equipe_de($1::uuid) x", [e1]],
  ["partage_clients_permis", "select partage_clients_permis($1::uuid, $2::uuid) v", [e1, e2]], ["partage_reciproque", "select partage_reciproque($1::uuid, $2::uuid) v", [e1, e2]],
  ["whatsapp_lit", "select whatsapp_lit($1::uuid, $2::uuid) v", [e1, ZWALD]], ["whatsapp_peut_dans", "select whatsapp_peut_dans($1::uuid, $2::uuid, 'lire') v", [e1, ZWALD]],
  ["agent_membre_de", "select agent_membre_de($1::uuid, $2::uuid) v", [U.employeA, e1]], ["clients_lies", "select count(*)::int v from clients_lies()", []],
];
if (await has("tableau_analytique(uuid,date,date,date)")) APPELS.push(["tableau_analytique (174)", "select tableau_analytique($1::uuid, null, null, null)::text v", [e1]]);
if (await has("analyse_faits(uuid,date,date,date,text[])")) APPELS.push(["analyse_faits (174)", "select analyse_faits($1::uuid, null, null, null, null)::text v", [e1]]);
// partenaire_acces_de() (interne, lue par les notifications de pg_cron et l'écran du partenaire) : le jour de l'accès.
APPELS.push(["partenaire_acces_de", "select coalesce(jsonb_agg(x), '[]')::text v from partenaire_acces_de($1::uuid) x", [U.partenaireA]]);
// Les déclencheurs : un partage entre deux entreprises de Zwald, un membre ajouté, accepté ou refusé pareil avant et après.
const ECRITURES = [
  ["partages_clients (politique et controler_partage_clients)", "insert into partages_clients (source_id, cible_id) values ($1, $2) returning organisation_id::text v", [e1, e2]],
  ["membres (controler_membre)", "insert into membres (user_id, entite_id, role_id) select $1, r.entite_id, r.id from roles r where r.entite_id = $2 and r.nom = 'Lecteur' returning entite_id::text v", [U.employeA, e3]],
];
// Le partage de départ entre les deux premières entreprises est retiré : l'écriture le recrée (dans une transaction annulée).
await db.query("delete from partages_clients where source_id = $1 and cible_id = $2", [e1, e2]);
const releve = async () => {
  const out = {};
  for (const iso of INSTANTS) {
    await heure(iso);
    for (const q of LEGITIMES) {
      out[`${iso}|${q}|jour`] = JSON.stringify((await comme(q, "select jour_organisation($1::uuid)::text v", [ZWALD])).rows?.[0]?.v);
      for (const e of A.entites) out[`${iso}|${q}|org|${e}`] = JSON.stringify((await comme(q, "select organisation_de($1::uuid)::text v", [e])).rows?.[0]?.v);
      for (const [n, sql, p] of APPELS) { const r = await comme(q, sql, p); out[`${iso}|${q}|${n}`] = r.ok ? JSON.stringify(r.rows[0]?.v) : "refus:" + r.err.replace(/[0-9a-f-]{36}/g, "…"); }
    }
    if (iso === INSTANTS[0] || iso === INSTANTS[23]) for (const q of ["adminA", "editeur"]) for (const [n, sql, p] of ECRITURES) {
      const r = await essai(() => comme(q, sql, p));
      out[`${iso}|${q}|${n}`] = r.ok ? JSON.stringify(r.rows[0]?.v) : "refus:" + r.err.replace(/[0-9a-f-]{36}/g, "…");
    }
  }
  await heure("");
  return out;
};
console.log("\n== Zwald sur 24 instants ==");
const zApres = await releve();
await versAvant(); const zAvant = await releve(); await versApres();
const diff = Object.keys(zApres).filter((k) => zApres[k] !== zAvant[k]);
ok(Object.keys(zApres).length === Object.keys(zAvant).length && diff.length === 0, `${Object.keys(zApres).length} résultats Zwald identiques avant et après (6 appelants légitimes x 24 instants x ${1 + A.entites.length + APPELS.length} lectures, plus ${ECRITURES.length} écritures x 2 appelants x 2 instants)` + (diff.length ? " ; diffèrent : " + diff.slice(0, 5).join(", ") : ""));
for (const iso of INSTANTS) ok(JSON.parse(zApres[`${iso}|adminA|jour`]) === local(iso, A.tz), `${iso} : Zwald lit le jour de Bangkok ${local(iso, A.tz)}`);
ok(APPELS.every(([n]) => !Object.keys(zApres).some((k) => k.endsWith("|" + n) && /erreur|does not exist/i.test(zApres[k]))), `les ${APPELS.length} appelants s'exécutent (${APPELS.map(([n]) => n).join(", ")})`);
if (process.env.DETAIL) for (const q of LEGITIMES) console.log("DETAIL", q, APPELS.map(([n]) => n + "=" + String(zApres[`${INSTANTS[0]}|${q}|${n}`]).slice(0, 60)).join(" ; "));
ok(JSON.parse(zApres[`${INSTANTS[0]}|adminA|permissions_dans`]) !== null && zApres[`${INSTANTS[0]}|adminA|voit_tout`] === "true", "les droits de l'administratrice de Zwald sont bien calculés (le contrôle n'a rien éteint)");
const accesCron = JSON.parse(JSON.parse(zApres[`${INSTANTS[0]}|cron|partenaire_acces_de`]));
ok(accesCron.length === 1 && accesCron[0].jour === local(INSTANTS[0], A.tz), "pg_cron lit l'accès du partenaire de Zwald, avec le jour de Bangkok");
ok(/^"/.test(zApres[`${INSTANTS[0]}|adminA|partages_clients (politique et controler_partage_clients)`]), "l'administratrice de Zwald partage entre ses deux entreprises");

// L'administratrice de B à travers les appelants : la fuite ne revient pas par une fonction security definer.
console.log("\n== B à travers les appelants ==");
await heure(T);
const parB = async () => ({
  perm: (await comme("adminB", "select permissions_dans($1::uuid) v", [e1])).rows[0].v,
  membre: (await comme("adminB", "select est_membre($1::uuid) v", [e1])).rows[0].v,
  partage: (await essai(() => comme("adminB", "insert into partages_clients (source_id, cible_id) values ($1, $2) returning id", [e1, e2]))).ok,
  analytique: (await has("tableau_analytique(uuid,date,date,date)")) ? (await comme("adminB", "select tableau_analytique($1::uuid, null, null, null)::text v", [e1])).ok : false,
});
const bApres = await parB();
ok(!bApres.perm?.length && bApres.membre === false && !bApres.partage && !bApres.analytique, "B n'obtient ni droits, ni appartenance, ni partage, ni tableau analytique sur Zwald");
await heure("");

// ---------------------------------------------------------------- 4. Ordre de mise en ligne, rejeu, retour, rejeu
console.log("\n== Ordre, rejeu, retour ==");
await db.exec(MIG160); await db.exec(MIG160);
ok((await un("select pg_get_functiondef('organisation_de(uuid)'::regprocedure) d")).d === defOD, "la 160 se rejoue deux fois sans changer la définition");
let refus = "";
try { await db.exec(lire(W, "retour-157-contexte-organisation.sql")); } catch (e) { refus = e.message; await db.exec("rollback").catch(() => {}); }
// Avec la 174 (L13) en place, sa garde des retours refuse retour-157 la première (« depends on it ») : même effet, rien ne change.
ok(/retour-160|depend/.test(refus) && (await has("organisation_visible(uuid)")), "retour-157 avant retour-160 : refusé, rien ne change");
await db.exec(RETOUR160); await db.exec(RETOUR160);
ok(!(await un("select pg_get_functiondef('organisation_de(uuid)'::regprocedure) d")).d.includes("organisation_visible"), "retour-160 (deux fois) : organisation_de de la migration 42");
await heure(T);
ok(lbl("org", await comme("adminB", "select organisation_de($1::uuid)::text v", [e1])) === "A", "et la fuite d'avant revient : le retour défait bien la 160");
await heure("");
await db.exec(MIG160);
ok(lbl("org", await comme("adminB", "select organisation_de($1::uuid)::text v", [e1])) === "null", "la 160 se repose après le retour");
// La 160 refuse de passer sans la 157 (base où la 157 n'est pas encore jouée).
const db2 = new PGlite();
await db2.exec(harnais); await db2.exec(lire(W, "schema.sql") + lire(W, "donnees-ztp-depart.sql"));
const AVANT157 = new Set(autour(migrationsDuDepot(W), "migration-157-contexte-organisation.sql").avant);
for (const [d, f] of fichiers.filter(([dd, ff]) => dd === W && AVANT157.has(ff))) await db2.exec(lire(d, f));
let sans157 = ""; try { await db2.exec(MIG160); } catch (e) { sans157 = e.message; }
ok(/157/.test(sans157), "sans la 157, la 160 est refusée (« Appliquer d'abord la migration 157 »)");
ok(!(await db.query("select has_function_privilege('authenticated', 'organisation_visible(uuid)', 'execute') a, has_function_privilege('anon', 'organisation_visible(uuid)', 'execute') b, has_function_privilege('service_role', 'organisation_visible(uuid)', 'execute') c")).rows.some((r) => r.a || r.b || r.c), "organisation_visible n'est appelable par aucun rôle de l'API");

console.log(echecs ? `\n${echecs} échec(s) sur ${nok + echecs}` : `\nTout est bon (${nok} contrôles).`);
process.exit(echecs ? 1 : 0);
