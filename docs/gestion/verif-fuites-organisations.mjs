// Vérifie la migration 156 (fuites entre organisations, lot L2 de l'audit du 29.11.2026) sur un Postgres en mémoire, avec deux organisations :
// une réglée comme Zwald (ZTP, Secret, Taxi) et « Agence Test ». Chaque fuite est d'abord constatée sur les migrations 17 à 155, puis refusée
// après la 156 : recalculer_dossier fermé aux connectés (les déclencheurs recalculent toujours), agent_carte_envoyee limité aux cartes
// lisibles, sauvegarde_etat, assistant_budget_etat et regler_plafond_assistant réservés à l'éditeur et à l'organisation éditrice, clés d'assistant_alertes préfixées par l'organisation.
// Les destinataires des alertes de budget et du suivi des améliorations sont calculés avec les fonctions des fonctions Deno (budget.js,
// rappels/destinataires.js) sur les comptes de la base : aucun compte d'« Agence Test » ne reçoit ce qui concerne l'autre organisation, et
// l'instantané des destinataires de l'organisation type Zwald est identique avant et après. Rejeu, retour, rejeu. Données fictives uniquement.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-fuites-organisations.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const FN = path.resolve(W, "../../supabase/functions/");
const { alertesBudget, destinatairesBudget, organisationEditrice } = await import(pathToFileURL(path.join(FN, "assistant/budget.js")).href);
const { destinatairesRelecture } = await import(pathToFileURL(path.join(FN, "rappels/destinataires.js")).href);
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
create publication supabase_realtime;
`;
const MIG = "migration-156-fuites-organisations.sql";
const RETOUR = "retour-156-fuites-organisations.sql";
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
// Les migrations d'avant la 156 d'abord ; les suivantes (157 et plus, venues d'autres PR) sont jouées juste après la 156, dans l'ordre de mise en ligne.
const num = (f) => parseInt(f.split("-")[1]);
ok(migrations.includes(MIG), "la migration 156 passe avec les autres, sur une base vide");
for (const f of autour(migrations, MIG).avant) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ent = {};
for (const s of ["ztp", "secret", "taxi"]) ent[s] = (await un("select id from entites where slug = $1", [s])).id;
const ZW = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Personnes et organisations fictives ------------------------------------------------------------------------------------------
// Organisation type Zwald : anais (administratrice générale), jeremy (éditeur et administrateur général), adminSecret (rôle Administrateur
// de Secret), nani (saisie de Secret). « Agence Test » : marc (administrateur général), adminTest (rôle Administrateur), saisieTest.
const U = {};
for (const k of ["anais", "jeremy", "adminSecret", "nani", "marc", "adminTest", "saisieTest"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
const zw = ["anais", "jeremy", "adminSecret", "nani"];
await db.exec(`update profils set organisation_id = '${ZW}', actif = true, super_admin = (user_id in ('${U.anais}', '${U.jeremy}')) where user_id in (${zw.map((k) => `'${U[k]}'`).join(",")})`);
await db.exec(`update profils set plateforme = true where user_id = '${U.jeremy}'`);
const membre = (k, e, role) => db.exec(`insert into membres values ('${U[k]}', '${e}', (select id from roles where entite_id = '${e}' and nom = '${role}')) on conflict do nothing`);
await membre("adminSecret", ent.secret, "Administrateur");
await membre("nani", ent.secret, "Éditeur");
const TEST = (await un("insert into organisations (nom) values ('Agence Test') returning id")).id;
const eT = (await un(`insert into entites (slug, nom, organisation_id) values ('agence', 'Agence Test', '${TEST}') returning id`)).id;
await db.exec(`insert into roles (entite_id, nom, permissions, tous_droits, systeme) values ('${eT}', 'Administrateur', array['reglages.ecrire','journal.voir','dossiers.lire','dossiers.ecrire','partenaires.lire'], true, true), ('${eT}', 'Éditeur', array['dossiers.lire','dossiers.ecrire','partenaires.lire'], false, true)`);
// Données de test : comptes posés dans Agence Test sans passer par proteger_profil (session_replication_role).
await db.exec(`set session_replication_role = replica; update profils set organisation_id = '${TEST}', actif = true, super_admin = (user_id = '${U.marc}') where user_id in ('${U.marc}', '${U.adminTest}', '${U.saisieTest}'); set session_replication_role = origin;`);
await membre("adminTest", eT, "Administrateur");
await membre("saisieTest", eT, "Éditeur");
const comme = (k, sql, p) => essaie(U[k], sql, p);
const val = async (k, sql, p) => { const r = await comme(k, sql, p); return r.ok ? r.rows[0].v : r; };

// Un dossier de Secret, une conversation de Nani avec une carte d'amélioration partie sur GitHub.
const client = (await un(`insert into clients (entite_id, nom) values ('${ent.secret}', 'Client Test') returning id`)).id;
const dossier = (await un(`insert into dossiers (entite_id, ref, client_id) values ('${ent.secret}', 'T-001', '${client}') returning id`)).id;
const conv = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Essai') returning id", [ent.secret])).rows[0].id;
const carte = (await un(`insert into agent_cartes (conversation_id, genre, titre) values ('${conv}', 'reponse', 'Carte test') returning id`)).id;
await db.exec(`insert into ameliorations (entite_id, user_id, conversation_id, carte_id, titre, texte, issue_numero) values ('${ent.secret}', '${U.nani}', '${conv}', '${carte}', 'Demande test', 'Texte test', 1)`);
// Alertes déjà posées ce mois-ci, avec les clés d'avant.
await db.exec("insert into assistant_alertes (cle) values ('2026-11:80:50'), ('credit:2026-11-20')");

// Les destinataires d'avant la migration 156 (budget.js et rappels/index.ts tels qu'ils étaient), pour l'instantané.
const lignes = async () => ({
  profils: (await db.query("select user_id, actif, super_admin, plateforme, organisation_id, created_at::text from profils")).rows,
  membres: (await db.query("select user_id, entite_id, role_id from membres")).rows,
  roles: (await db.query("select id, permissions, tous_droits from roles")).rows,
  entites: (await db.query("select id, organisation_id from entites")).rows,
  organisations: (await db.query("select id, created_at::text from organisations")).rows,
});
function budgetAvant({ profils, membres, roles }) {
  const roleDe = new Map(roles.map((r) => [r.id, r]));
  const admin = (m) => { const r = roleDe.get(m.role_id); return !!r && (r.tous_droits === true || ((r.permissions || []).includes("reglages.ecrire") && (r.permissions || []).includes("journal.voir"))); };
  const ids = new Set();
  for (const p of profils) if (p.actif && p.super_admin) ids.add(p.user_id);
  for (const m of membres) if (admin(m) && profils.some((p) => p.user_id === m.user_id && p.actif)) ids.add(m.user_id);
  return [...ids];
}
const relectureAvant = ({ profils }) => profils.filter((p) => p.actif && p.super_admin).map((p) => p.user_id);
const noms = (ids) => Object.keys(U).filter((k) => ids.includes(U[k])).sort().join(",");
// Budget de l'IA vu par chaque compte : lecture (null ou non), peut_regler, réglage au plafond courant (sans effet si accepté).
const tous = ["anais", "jeremy", "adminSecret", "nani", "marc", "adminTest", "saisieTest"];
const plafondCourant = async () => Number((await un("select coalesce(plafond_mois_usd, 50) p from assistant_budget where id")).p);
async function vueBudget() {
  const v = {};
  for (const k of tous) {
    const e = await val(k, "select assistant_budget_etat() v");
    const r = await comme(k, "select regler_plafond_assistant($1::numeric)", [await plafondCourant()]);
    v[k] = `${e === null ? "null" : "lit"}/${e && e.peut_regler ? "peut" : "-"}/${r.ok ? "règle" : /42501|réservé/.test(r.err) ? "refus" : r.err}`;
  }
  return v;
}
const deZwald = (ids, profils) => ids.filter((id) => profils.find((p) => p.user_id === id)?.organisation_id === ZW);

console.log("== Avant la migration 156 : les fuites ==");
const avant = await lignes();
ok(noms(budgetAvant(avant)).includes("marc") && noms(budgetAvant(avant)).includes("adminTest"), "l'alerte de budget partait aussi chez Agence Test (" + noms(budgetAvant(avant)) + ")");
ok(noms(relectureAvant(avant)).includes("marc"), "le titre d'une amélioration de Zwald partait chez Marc (" + noms(relectureAvant(avant)) + ")");
ok((await val("marc", "select sauvegarde_etat() is not null v")) === true, "Marc voyait l'état de la sauvegarde de la plateforme");
ok((await val("marc", "select agent_carte_envoyee($1) v", [carte])) === true, "Marc lisait le sort d'une carte de Zwald");
ok((await comme("marc", "select recalculer_dossier($1)", [dossier])).ok, "Marc recalculait un dossier de Zwald");
const budgetVuAvant = await vueBudget();
ok(budgetVuAvant.marc.startsWith("lit") && budgetVuAvant.adminTest.startsWith("lit"), "Marc et adminTest lisaient la dépense de toute la plateforme (" + budgetVuAvant.marc + ", " + budgetVuAvant.adminTest + ")");
ok(budgetVuAvant.marc.endsWith("règle"), "Marc réglait le plafond commun");

console.log("== Migration 156 ==");
await db.exec(lire(MIG));
ok(true, "la migration 156 passe");
await db.exec(lire(MIG));
ok(true, "… et se rejoue sans erreur");
for (const f of autour(migrations, MIG).apres) await db.exec(lire(f));
ok(true, "les migrations suivantes passent après la 156");

console.log("== recalculer_dossier : déclencheurs seulement ==");
for (const k of ["marc", "anais"]) {
  const r = await comme(k, "select recalculer_dossier($1)", [dossier]);
  ok(!r.ok && /permission denied/.test(r.err), `${k} ne peut plus appeler recalculer_dossier (${(r.err || "").slice(0, 50)})`);
}
const paie = await comme("anais", "insert into paiements (entite_id, dossier_id, date, montant) values ($1, $2, current_date, 120) returning id", [ent.secret, dossier]);
ok(paie.ok, "Anaïs enregistre un paiement " + (paie.err || ""));
ok(Number((await un("select recu from dossiers_resume where dossier_id = $1", [dossier])).recu) === 120, "le déclencheur recalcule toujours le résumé du dossier");

console.log("== agent_carte_envoyee : une carte lisible seulement ==");
ok((await val("nani", "select agent_carte_envoyee($1) v", [carte])) === true, "Nani lit le sort de sa carte");
ok((await val("adminSecret", "select agent_carte_envoyee($1) v", [carte])) === true, "l'administration de Secret aussi (elle voit l'équipe)");
for (const k of ["marc", "adminTest", "saisieTest"]) ok((await val(k, "select agent_carte_envoyee($1) v", [carte])) === false, `${k} (Agence Test) reçoit faux, comme pour une carte inconnue`);
ok((await un("select agent_carte_envoyee($1) v", [carte])).v === true, "sans session (clé de service, déclencheurs) la réponse reste entière");
const ecarte = await comme("nani", "update agent_cartes set statut = 'ecartee' where id = $1", [carte]);
ok(!ecarte.ok && /carte_envoyee/.test(ecarte.err), "une carte partie sur GitHub ne s'écarte toujours pas");
const ecarte2 = await comme("nani", "select ecarter_agent_carte($1) r", [carte]);
ok(ecarte2.ok && ecarte2.rows[0].r.raison === "envoyee", "ecarter_agent_carte répond toujours « envoyee »");

console.log("== Organisation éditrice ==");
ok((await un("select organisation_editrice() v")).v === ZW, "l'organisation éditrice est celle de l'éditeur (type Zwald)");
const fermee = await comme("marc", "select organisation_editrice()");
ok(!fermee.ok, "organisation_editrice() n'est pas ouverte aux connectés");
ok(organisationEditrice(await lignes()) === ZW, "budget.js trouve la même organisation que la base");
await db.exec(`set session_replication_role = replica; update profils set organisation_id = null where user_id = '${U.jeremy}'; set session_replication_role = origin;`);
ok((await un("select organisation_editrice() v")).v === ZW && organisationEditrice(await lignes()) === ZW, "éditeur sans organisation : la plus ancienne, en base comme dans budget.js");
await db.exec(`set session_replication_role = replica; update profils set organisation_id = '${ZW}' where user_id = '${U.jeremy}'; set session_replication_role = origin;`);

console.log("== sauvegarde_etat : l'éditeur et l'organisation éditrice ==");
const sauv = async (k) => (await val(k, "select sauvegarde_etat() is not null v")) === true;
ok(await sauv("anais"), "Anaïs garde le bandeau de sauvegarde");
ok(await sauv("jeremy"), "l'éditeur le garde");
ok(await sauv("adminSecret"), "l'administration de Secret le garde");
ok(!(await sauv("nani")), "la saisie ne l'a toujours pas");
for (const k of ["marc", "adminTest", "saisieTest"]) ok(!(await sauv(k)), `${k} (Agence Test) reçoit null`);

console.log("== Budget de l'IA : l'éditeur et l'organisation éditrice ==");
const budgetVuApres = await vueBudget();
ok(["anais", "jeremy", "adminSecret", "nani"].every((k) => budgetVuApres[k] === budgetVuAvant[k]), "Zwald inchangé : " + ["anais", "jeremy", "adminSecret", "nani"].map((k) => k + " " + budgetVuApres[k]).join(", "));
ok(budgetVuApres.jeremy === "lit/peut/règle", "l'éditeur lit et règle");
for (const k of ["marc", "adminTest", "saisieTest"]) ok(budgetVuApres[k] === "null/-/refus", `${k} (Agence Test) reçoit null et ne règle pas (${budgetVuApres[k]})`);
const essai1 = await comme("marc", "select regler_plafond_assistant(1)");
const essai1000 = await comme("marc", "select regler_plafond_assistant(1000)");
ok(!essai1.ok && !essai1000.ok && (await plafondCourant()) === 50, "Marc ne coupe pas l'IA à 1 $ ni ne la monte à 1 000 $ (plafond relu en propriétaire : 50)");
await db.exec(`set session_replication_role = replica; update profils set organisation_id = null where user_id = '${U.jeremy}'; set session_replication_role = origin;`);
ok((await val("jeremy", "select assistant_budget_etat() is not null v")) === true && (await comme("jeremy", "select regler_plafond_assistant(50)")).ok, "éditeur sans organisation : lit et règle toujours");
await db.exec(`set session_replication_role = replica; update profils set organisation_id = '${ZW}' where user_id = '${U.jeremy}'; set session_replication_role = origin;`);

console.log("== assistant_alertes : clés par organisation ==");
const cles = (await db.query("select cle from assistant_alertes order by cle")).rows.map((r) => r.cle);
ok(cles.join() === [`${ZW}:2026-11:80:50`, `${ZW}:credit:2026-11-20`].sort().join(), "les clés posées prennent le préfixe de l'organisation éditrice (rejeu compris)");
const NOV = Date.parse("2026-11-20T05:00:00Z");
const k80 = alertesBudget({ cout: 40, plafond: 50, maintenant: NOV, organisation: ZW })[0].cle;
ok(cles.includes(k80), "la clé que pose rappels/index.ts est déjà là : l'alerte du mois ne repart pas");
ok((await db.query("insert into assistant_alertes (cle) values ($1) on conflict do nothing", [alertesBudget({ cout: 50, plafond: 50, maintenant: NOV, organisation: TEST })[0].cle])).affectedRows === 1, "une clé d'une autre organisation tient dans la colonne");
ok(!(await comme("anais", "select * from assistant_alertes")).ok, "la table reste fermée aux connectés");

console.log("== Destinataires (fonctions Deno, comptes de la base) ==");
const apres = await lignes();
const org = organisationEditrice(apres);
const budget = destinatairesBudget({ ...apres, organisation: org });
ok(noms(budget) === "adminSecret,anais,jeremy", "alerte de budget : éditeur et administrateurs de l'organisation éditrice (" + noms(budget) + ")");
ok(!["marc", "adminTest", "saisieTest"].some((k) => budget.includes(U[k])), "aucun compte d'Agence Test ne reçoit l'alerte du budget commun");
ok(noms(deZwald(budgetAvant(avant), avant.profils)) === noms(budget), "instantané type Zwald : mêmes destinataires avant et après (" + noms(budget) + ")");
const budgetTest = destinatairesBudget({ ...apres, organisation: TEST });
ok(noms(budgetTest) === "adminTest,jeremy,marc", "un budget d'Agence Test (lot L9) n'irait qu'à elle et à l'éditeur (" + noms(budgetTest) + ")");
ok(!zw.filter((k) => k !== "jeremy").some((k) => budgetTest.includes(U[k])), "… jamais à un compte de l'organisation type Zwald");
const relZ = destinatairesRelecture({ profils: apres.profils, organisation: ZW });
const relT = destinatairesRelecture({ profils: apres.profils, organisation: TEST });
ok(noms(relZ) === "anais,jeremy", "amélioration de Zwald prête à relire : Anaïs et l'éditeur (" + noms(relZ) + ")");
ok(noms(deZwald(relectureAvant(avant), avant.profils)) === noms(relZ), "instantané type Zwald : mêmes destinataires avant et après");
ok(noms(relT) === "jeremy,marc", "amélioration d'Agence Test : Marc et l'éditeur, personne de Zwald (" + noms(relT) + ")");
ok(destinatairesBudget({ ...apres, organisation: null }).join() === U.jeremy, "budget sans organisation connue : l'éditeur seul");

console.log("== Retour en arrière ==");
horsEtatFinal("retour arrière et rejeu de la migration 156", 7);
await db.exec(lire(RETOUR));
ok(true, "le retour passe");
ok((await val("marc", "select sauvegarde_etat() is not null v")) === true, "sauvegarde_etat reprend son texte de la migration 66");
ok((await val("marc", "select agent_carte_envoyee($1) v", [carte])) === true, "agent_carte_envoyee reprend son texte de la migration 133");
ok((await comme("anais", "select recalculer_dossier($1)", [dossier])).ok, "recalculer_dossier est de nouveau ouvert");
ok(JSON.stringify(await vueBudget()) === JSON.stringify(budgetVuAvant), "assistant_budget_etat et regler_plafond_assistant reprennent leur texte de la migration 54");
ok((await db.query("select cle from assistant_alertes order by cle")).rows.map((r) => r.cle).join() === "2026-11:80:50,credit:2026-11-20", "les clés de l'organisation éditrice perdent leur préfixe, les autres sont retirées");
ok(!(await un("select exists (select 1 from pg_proc where proname = 'organisation_editrice') v")).v, "organisation_editrice() est retirée");
await db.exec(lire(MIG));
ok((await val("marc", "select sauvegarde_etat() is not null v")) === false && (await un("select count(*)::int n from assistant_alertes where cle like $1", [ZW + ":%"])).n === 2, "la migration 156 se réapplique après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
