// Vérifie la migration 231 (lot L9, quota IA par organisation) sur un Postgres en mémoire : schema.sql, données de départ de Zwald, toutes
// les migrations. Organisations inventées : Zwald (éditrice, Asia/Bangkok), une agence à Lisbonne, une à Auckland, une sans l'option.
// Six rôles (éditeur, administratrice, employé, compte partenaire, anon, service_role) sur chaque table, chaque fonction SQL, le contrôle des
// fonctions edge (_socle/quota.js joué contre la base) et ce que l'écran reçoit. Puis : reprise de Zwald lue dans assistant_budget,
// instantané avant et après à plafond égal (0, 79, 80, 99, 100 et 120 % : mêmes refus, mêmes alertes, mêmes destinataires), changement
// de mois à minuit dans trois fuseaux sur une horloge simulée, changement de fuseau en cours de mois, plafond baissé sous la dépense,
// vingt réservations au bord du plafond, réservation rendue par le journal ou expirée, refus sans trace, alertes sans doublon ni fuite,
// retour arrière rejoué deux fois puis migration rejouée. Comptes, organisations et montants inventés.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-quota-ia.mjs        (MATRICE=<fichier.md> écrit la matrice en Markdown)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
import { pathToFileURL } from "node:url";
import path from "node:path";
const W = process.env.GESTION_SQL || "./";
const FN = pathToFileURL(path.resolve(W, "../../supabase/functions/")).href + "/";
const budgetJs = await import(FN + "assistant/budget.js");
const quotaJs = await import(FN + "_socle/quota.js");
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
const M231 = "migration-231-quota-ia.sql";
const R231 = "retour-231-quota-ia.sql";
const migrations = migrationsDuDepot();
const { avant: AVANT231, apres: APRES231 } = autour(migrations, M231);
ok(migrations.includes(M231), "la migration 231 est dans la liste");

// ---- Ordre de production : toutes les autres migrations, puis la 231 -------------------------------------------------------------------
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of AVANT231) await db.exec(lire(f));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const Z = "00000000-0000-0000-0000-00000000a000";
// Le plafond et le seuil de Zwald, réglés à des valeurs inventées avant la migration : la 231 doit les lire, pas les écrire.
await db.query("update assistant_budget set plafond_mois_usd = 73.5, seuil_alerte_pct = 85 where id");
const photo = async () => ({
  fonctions: (await db.query("select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('assistant_cout_depuis', 'assistant_budget_etat', 'regler_plafond_assistant') order by 1, 2")).rows,
  politiques: (await db.query("select policyname, permissive, cmd, qual from pg_policies where tablename = 'assistant_journal' order by 1")).rows,
  colonnes: (await db.query("select column_name from information_schema.columns where table_name = 'assistant_journal' order by ordinal_position")).rows.map((r) => r.column_name),
  droits: (await db.query("select grantee, privilege_type from information_schema.role_table_grants where table_name = 'assistant_journal' order by 1, 2")).rows,
  declencheurs: (await db.query("select tgname from pg_trigger where tgrelid = 'assistant_journal'::regclass and not tgisinternal order by 1")).rows,
  tables: (await db.query("select tablename from pg_tables where schemaname = 'public' and tablename like 'quotas%' order by 1")).rows,
});
const avant = await photo();
ok(avant.fonctions.length === 3, "les trois fonctions d'avant existent (52, 156)");

// Garde : sans la 162, la 231 refuse de passer et ne laisse rien.
{
  const sans = new PGlite();
  await sans.exec(harnais);
  await sans.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of autour(migrations, "migration-162-option-active.sql").avant) await sans.exec(lire(f));
  let refus = "";
  try { await sans.exec(lire(M231)); } catch (e) { refus = e.message; await sans.exec("rollback").catch(() => {}); }
  ok(/demande la 162/.test(refus), `sans la 162, la 231 refuse (« ${refus.slice(0, 60)} »)`);
  ok((await sans.query("select to_regclass('public.quotas_organisation') t")).rows[0].t === null, "sans la 162, aucune table du quota n'est créée (transaction)");
  await sans.close();
}

// Reprise des limites par paramètres de session : posés, ils sont recopiés ; absents, la colonne reste vide (repli de la fonction).
{
  const essai = new PGlite();
  await essai.exec(harnais);
  await essai.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of AVANT231) await essai.exec(lire(f));
  await essai.exec("set gestion.quota_agent_limite_jour = '61'; set gestion.quota_assistant_limite_jour = '41'; set gestion.quota_wa_plafond_mois = '16.5'; set gestion.quota_ameliorations_limite_jour = '4';");
  await essai.exec(lire(M231));
  const q = (await essai.query("select agent_limite_jour a, assistant_limite_jour s, wa_plafond_mois::text w, ameliorations_limite_jour m from quotas_organisation")).rows[0];
  ok(q.a === 61 && q.s === 41 && q.w === "16.50" && q.m === 4, `paramètres de session posés : limites recopiées (${JSON.stringify(q)})`);
  await essai.close();
}

for (let i = 0; i < 2; i++) await db.exec(lire(M231));
ok(true, "la 231 passe à sa place et se rejoue sans erreur");
const repris = await un("select ia_plafond_mois::text p, ia_seuil_alerte_pct s, agent_limite_jour a, assistant_limite_jour b, wa_plafond_mois w, ameliorations_limite_jour m from quotas_organisation where organisation_id = $1", [Z]);
ok(repris.p === "73.50" && repris.s === 85, `Zwald : plafond et seuil lus dans assistant_budget (${repris.p} $, ${repris.s} %)`);
ok(repris.a === null && repris.b === null && repris.w === null && repris.m === null, "Zwald : limites vides sans paramètre de session (la fonction garde son secret, puis son défaut)");
ok((await un("select count(*)::int n from quotas_organisation")).n === 1, "une seule ligne reprise : aucune autre organisation n'a de quota inventé");
ok((await un("select count(*)::int n from quotas_journal where organisation_id = $1", [Z])).n === 1, "la reprise est inscrite au journal des quotas, une fois malgré le rejeu");
ok((await un("select count(*)::int n from assistant_journal where organisation_id is null")).n === 0, "chaque ligne du journal porte son organisation");

// Retour arrière rejoué deux fois : tout redevient comme avant, au caractère près ; puis la 231 repasse.
horsEtatFinal("retour arrière et rejeu de la migration 231", 1);
for (let i = 0; i < 2; i++) await db.exec(lire(R231));
const apresRetour = await photo();
ok(JSON.stringify(apresRetour) === JSON.stringify(avant), "retour rejoué deux fois : fonctions, politiques, colonnes, droits et déclencheurs du journal identiques à avant");
await db.exec(lire(M231));
ok((await un("select ia_plafond_mois::text p from quotas_organisation where organisation_id = $1", [Z])).p === "73.50", "la 231 repasse après son retour");
// Puis les migrations suivantes du dépôt (chargeur partagé), s'il y en a : la base finit dans son état d'aujourd'hui.
for (const f of APRES231) await db.exec(lire(f));
ok(true, `migrations jouées jusqu'à ${migrations.at(-1)}`);

// ---- Horloge simulée ---------------------------------------------------------------------------------------------------------------
// Toutes les fonctions du quota lisent l'heure par quota_ia_maintenant() (le contrôle le vérifie) ; ici seulement, elle lit verif.maintenant.
const defs = (await db.query("select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'quota_ia%' or p.proname in ('assistant_journal_lignes', 'regler_quota_organisation'))")).rows;
const lisentNow = defs.filter((f) => /now\(\)/i.test(f.d.replace(/--[^\n]*/g, ""))).map((f) => f.proname);
ok(JSON.stringify(lisentNow) === JSON.stringify(["quota_ia_maintenant"]), `seule quota_ia_maintenant() lit now() (${lisentNow.join(", ")})`);
await db.exec("create or replace function quota_ia_maintenant() returns timestamptz language sql stable set search_path = public, pg_temp as $$ select coalesce(nullif(current_setting('verif.maintenant', true), '')::timestamptz, now()) $$;");
const horloge = async (iso) => db.exec(`select set_config('verif.maintenant', '${iso || ""}', false)`);

// ---- Organisations, entreprises, comptes ---------------------------------------------------------------------------------------------
const nouvelle = async (nom, fuseau, options) => (await un("insert into organisations (nom, fuseau, langue, options) values ($1, $2, 'en', $3) returning id", [nom, fuseau, options])).id;
const ORGS = { Z, L: await nouvelle("Agence Lisbonne", "Europe/Lisbon", ["assistant"]), K: await nouvelle("Agence Auckland", "Pacific/Auckland", ["assistant", "whatsapp"]), S: await nouvelle("Agence sans option", "Europe/Lisbon", []) };
const NOMS = { Z: "Zwald (éditrice)", L: "Agence Lisbonne", K: "Agence Auckland", S: "Agence sans option" };
const ent = { Z: (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id };
for (const k of ["L", "K", "S"]) ent[k] = (await un("insert into entites (nom, slug, organisation_id) values ($1, $2, $3) returning id", [`Entreprise ${k}`, `ent-${k.toLowerCase()}`, ORGS[k]])).id;
const compte = async (email, org, { admin = false, plateforme = false } = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, plateforme = $4, actif = true where user_id = $1", [id, org, admin, plateforme]);
  return id;
};
const editeur = await compte("editeur@test.local", Z, { plateforme: true });
const u = {};
for (const k of Object.keys(ORGS)) {
  u[k] = { admin: await compte(`admin-${k}@test.local`, ORGS[k], { admin: true }), employe: await compte(`employe-${k}@test.local`, ORGS[k]), partenaire: await compte(`partenaire-${k}@test.local`, ORGS[k]), gerante: await compte(`gerante-${k}@test.local`, ORGS[k]) };
  const equipe = (await un("insert into roles (entite_id, nom, permissions) values ($1, 'Équipe', $2) returning id", [ent[k], ["dossiers.lire", "dossiers.ecrire", "partenaires.lire"]])).id;
  const gerance = (await un("insert into roles (entite_id, nom, permissions) values ($1, 'Gérance', $2) returning id", [ent[k], ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "reglages.ecrire", "journal.voir"]])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3), ($4, $2, $5)", [u[k].employe, ent[k], equipe, u[k].gerante, gerance]);
}
ok((await un("select organisation_editrice() o")).o === Z, "l'organisation éditrice reste Zwald");

const essaie = async (role, userId, sql, params = []) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
// La clé de service des fonctions edge, jouée contre la base : _socle/quota.js appelle db.rpc(nom, arguments).
const service = {
  rpc: async (nom, args) => {
    const cles = Object.keys(args || {});
    const r = await essaie("service_role", null, `select ${nom}(${cles.map((k, i) => `${k} => $${i + 1}`).join(", ")}) r`, cles.map((k) => args[k]));
    if (!r.ok) return { data: null, error: { code: /does not exist/.test(r.err) ? "42883" : "XX000", message: r.err } };
    return { data: r.rows[0].r, error: null };
  },
};
const journal = async (org, cout, quand, usage = "agent", user = null) => {
  const e = org ? ent[org] : null;
  await db.query("insert into assistant_journal (cree_le, user_id, entite_id, usage, statut, modele, cout_estime_usd) values ($1, $2, $3, $4, 'ok', 'modele-essai', $5)", [quand, user || u[org || "Z"].employe, e, usage, cout]);
};
const vider = async () => { await db.exec("delete from assistant_journal; delete from quotas_reservations; delete from assistant_alertes; delete from notifications;"); };

// ---- Mois et fuseaux, horloge simulée ---------------------------------------------------------------------------------------------
console.log("== Changement de mois à minuit, trois fuseaux ==");
await db.query("insert into quotas_organisation (organisation_id, ia_plafond_mois) values ($1, 10), ($2, 10) on conflict do nothing", [ORGS.L, ORGS.K]);
const FUSEAUX = [["Z", "Asia/Bangkok", "+07"], ["L", "Europe/Lisbon", "+00"], ["K", "Pacific/Auckland", "+13"]];
for (const [k, fuseau, dec] of FUSEAUX) {
  await vider();
  // Une dépense le 30 novembre à 23:59:30, heure de l'organisation.
  await journal(k, 3, `2026-11-30 23:59:30${dec}`);
  const coutA = async (iso) => { await horloge(iso); return Number((await un("select assistant_cout_depuis($1, quota_ia_debut_mois($1, quota_ia_maintenant())) c", [ORGS[k]])).c); };
  const repriseA = async (iso) => { await horloge(iso); return (await un("select quota_ia_reprise($1, quota_ia_maintenant())::text r", [ORGS[k]])).r; };
  ok((await coutA(`2026-11-30 23:59:59${dec}`)) === 3, `${fuseau} : à 23:59:59 le 30.11, la dépense de novembre compte (3 $)`);
  ok((await coutA(`2026-12-01 00:00:00${dec}`)) === 0, `${fuseau} : à 00:00:00 le 1.12 (heure locale), le mois repart à zéro`);
  ok((await repriseA(`2026-11-30 23:59:59${dec}`)) === "2026-12-01" && (await repriseA(`2026-12-01 00:00:00${dec}`)) === "2027-01-01", `${fuseau} : remise à zéro annoncée le 1.12, puis le 1.1`);
}
await horloge(null);

console.log("== Changement de fuseau en cours de mois ==");
await vider();
// Agence Lisbonne, le 15 novembre : une dépense le 31.10 à 20:00 heure de Lisbonne (le 1.11 à 09:00 à Auckland).
await journal("L", 4, "2026-10-31 20:00:00+00");
await journal("L", 2, "2026-11-10 10:00:00+00");
await horloge("2026-11-15 12:00:00+00");
const coutL = async () => Number((await un("select assistant_cout_depuis($1, quota_ia_debut_mois($1, quota_ia_maintenant())) c", [ORGS.L])).c);
ok((await coutL()) === 2, "Lisbonne : novembre compte 2 $ (la dépense du 31.10 au soir est d'octobre)");
await db.query("update organisations set fuseau = 'Pacific/Auckland' where id = $1", [ORGS.L]);
ok((await coutL()) === 6, "passée à Auckland le 15.11 : le mois se recompte depuis le 1.11 à minuit à Auckland, la dépense du 31.10 à 20:00 de Lisbonne y entre (6 $). Comportement voulu et écrit : le mois suit le fuseau du moment");
ok((await un("select quota_ia_reprise($1, quota_ia_maintenant())::text r", [ORGS.L])).r === "2026-12-01", "la date de remise à zéro reste le 1.12, à minuit à Auckland");
await db.query("update organisations set fuseau = 'Europe/Lisbon' where id = $1", [ORGS.L]);
await horloge(null);

// ---- Zwald : instantané avant et après, à plafond égal ---------------------------------------------------------------------------------
console.log("== Zwald, plafond égal : mêmes refus, mêmes alertes, mêmes destinataires ==");
const MAINTENANT = "2026-11-20 12:00:00+07";
const NOV = Date.parse("2026-11-20T05:00:00Z");
const tables = async () => ({
  profils: (await db.query("select user_id, actif, super_admin, plateforme, organisation_id, langue, created_at from profils")).rows,
  organisations: (await db.query("select id, nom, created_at from organisations")).rows,
  membres: (await db.query("select user_id, entite_id, role_id from membres")).rows,
  roles: (await db.query("select id, permissions, tous_droits from roles")).rows,
  entites: (await db.query("select id, organisation_id from entites")).rows,
});
// Avant (migrations 52, 54, 156, fonctions déployées) : dépense de toute la plateforme depuis le 1er à Bangkok, plafond d'assistant_budget,
// refus si dépense ≥ plafond ; alertes et destinataires calculés par budget.js tel qu'il était (destinatairesBudget avec l'éditeur).
const avantZwald = async () => {
  const b = await un("select plafond_mois_usd::float p, seuil_alerte_pct s from assistant_budget where id");
  const cout = Number((await un("select coalesce(sum(cout_estime_usd), 0) c from assistant_journal where cree_le >= (date_trunc('month', $1::timestamptz at time zone 'Asia/Bangkok')) at time zone 'Asia/Bangkok'", [MAINTENANT])).c);
  const T = await tables();
  const organisation = budgetJs.organisationEditrice(T);
  const alertes = budgetJs.alertesBudget({ cout, plafond: b.p, seuil: b.s, organisation, maintenant: NOV });
  const ids = budgetJs.destinatairesBudget({ ...T, organisation });
  return { refus: cout >= b.p, alertes: alertes.map((a) => a.cle), destinataires: alertes.length ? ids.sort() : [], textes: alertes.map((a) => budgetJs.messageBudget(a.niveau, { ...budgetJs.etatBudget({ cout, plafond: b.p, seuil: b.s }), langue: "fr", maintenant: NOV })) };
};
// Après : la fonction edge (_socle/quota.js contre la base) et la passe des alertes (planAlertes, puis notifier() dans la base).
const apresZwald = async () => {
  await horloge(MAINTENANT);
  const r = await quotaJs.reserverQuota(service, { org: Z, famille: "agent", userId: u.Z.employe });
  if (r.reservation) await db.query("delete from quotas_reservations where id = $1", [r.reservation]);
  const bilan = (await service.rpc("quota_ia_bilan", {})).data;
  const T = await tables();
  const plan = budgetJs.planAlertes({ bilan, editrice: Z, ...T, maintenant: NOV });
  const z = plan.envois.filter((x) => x.organisation === Z);
  await db.exec("delete from notifications");
  for (const x of z) {
    const p = (await import(FN + "_socle/notifier.js")).parametres({ organisation: x.organisation, type: x.type, cible: x.cible, texte: x.texte, lien: "#/assistant", cleUnique: x.cle });
    await essaie("service_role", null, "select notifier($1, $2, $3, $4, $5, $6)", [p.p_org, p.p_type, p.p_cible, p.p_donnees, p.p_cle_unique, p.p_cle_groupe]);
  }
  const recus = (await db.query("select distinct user_id from notifications order by 1")).rows.map((x) => x.user_id);
  const textes = z.map((x) => { const t = x.texte("fr"); return { title: t.titre, body: t.corps }; });
  await horloge(null);
  return { refus: !r.ok, alertes: z.map((x) => x.cle), destinataires: recus.sort(), textes, refusCorps: r.ok ? null : quotaJs.refusQuota(r).corps };
};
await db.query("update quotas_organisation set ia_plafond_mois = 50, ia_seuil_alerte_pct = 80 where organisation_id = $1", [Z]);
await db.query("update assistant_budget set plafond_mois_usd = 50, seuil_alerte_pct = 80 where id");
const instantanes = [];
for (const pct of [0, 79, 80, 99, 100, 120]) {
  await vider();
  if (pct) await journal("Z", (50 * pct) / 100, "2026-11-10 10:00:00+07");
  const A = await avantZwald();
  const B = await apresZwald();
  const memes = A.refus === B.refus && JSON.stringify(A.alertes) === JSON.stringify(B.alertes) && JSON.stringify(A.destinataires) === JSON.stringify(B.destinataires) && JSON.stringify(A.textes) === JSON.stringify(B.textes);
  instantanes.push({ pct, refus: B.refus ? "refusé" : "accepté", alertes: B.alertes.map((c) => c.split(":").slice(1).join(":")).join(", ") || "aucune", destinataires: B.destinataires.length, memes });
  ok(memes, `Zwald à ${pct} % : refus ${A.refus}/${B.refus}, alertes ${JSON.stringify(A.alertes)}, ${A.destinataires.length} destinataires, textes identiques`);
  if (B.refusCorps) ok(B.refusCorps.erreur === "plafond_du_mois" && B.refusCorps.plafond === 50 && B.refusCorps.reprise === "2026-12-01", `Zwald à ${pct} % : le refus garde « plafond_du_mois », la dépense et la reprise (${JSON.stringify(B.refusCorps)})`);
}
// Les destinataires de Zwald : l'éditeur, l'administratrice générale et la gérante (rôle qui règle et lit le journal), jamais une autre agence.
{
  await vider();
  await journal("Z", 45, "2026-11-10 10:00:00+07");
  const B = await apresZwald();
  ok(JSON.stringify(B.destinataires) === JSON.stringify([editeur, u.Z.admin, u.Z.gerante].sort()), "Zwald à 90 % : l'éditeur, l'administratrice et la gérante, personne d'autre");
}

// ---- Concurrence -----------------------------------------------------------------------------------------------------------------
console.log("== Vingt réservations au bord du plafond ==");
await vider();
await db.query("update quotas_organisation set ia_plafond_mois = 10 where organisation_id = $1", [ORGS.L]);
await journal("L", 0.5, "2026-11-05 10:00:00+00"); // l'estimation : le plus cher des derniers appels, 0,50 $
await journal("L", 8.2, "2026-11-06 10:00:00+00", "lire"); // un usage de « Coller une demande » : il ne compte pas dans l'estimation de l'agent
await horloge("2026-11-20 12:00:00+00");
// R399-02 : un historique bon marché (« situer » à un centime) ne laisse plus passer des dizaines d'appels chers. Plancher par usage.
{
  await db.exec("delete from quotas_reservations");
  const avantResa = (await un("select count(*)::int n from quotas_reservations")).n;
  for (let i = 0; i < 5; i++) await journal("L", 0.01, `2026-11-0${i + 1} 10:00:00+00`, "situer");
  const situer = await Promise.all(Array.from({ length: 200 }, () => quotaJs.reserverQuota(service, { org: ORGS.L, famille: "assistant", usage: "situer", userId: u.L.employe })));
  const nSituer = situer.filter((r) => r.ok).length;
  const enVolS = Number((await un("select coalesce(sum(estimation_usd), 0) s from quotas_reservations where organisation_id = $1", [ORGS.L])).s);
  ok(avantResa === 0 && nSituer === 13 && Math.abs(enVolS - 1.3) < 1e-9, `R399-02 : historique à 0,01 $, 200 appels « situer » : ${nSituer} passent (plancher 0,10 $, en cours ${enVolS} $ pour 1,30 $ restant ; 130 avant)`);
  await db.exec("delete from quotas_reservations");
  const brochures = await Promise.all(Array.from({ length: 200 }, () => quotaJs.reserverQuota(service, { org: ORGS.L, famille: "assistant", usage: "brochure", userId: u.L.employe })));
  ok(brochures.filter((r) => r.ok).length === 1, "R399-02 : 200 brochures au bord du plafond : une seule passe (plancher 1,50 $ pour 1,30 $ restant)");
  const derniere = brochures.find((r) => r.ok);
  ok(derniere.en_vol_personne === 1 && quotaJs.depasseLimiteDuJour({ en_vol_personne: 3 }, 38, 40) === true && quotaJs.depasseLimiteDuJour({ en_vol_personne: 2 }, 38, 40) === false, "R399-02 : les appels en cours de la personne comptent dans sa limite du jour");
  await db.exec("delete from quotas_reservations; delete from assistant_journal where usage = 'situer'");
}
const vingt = await Promise.all(Array.from({ length: 20 }, () => quotaJs.reserverQuota(service, { org: ORGS.L, famille: "agent", userId: u.L.employe })));
const passes = vingt.filter((r) => r.ok).length;
const enVol = Number((await un("select coalesce(sum(estimation_usd), 0) s from quotas_reservations where organisation_id = $1", [ORGS.L])).s);
ok(passes === 3 && Math.abs(enVol - 1.5) < 1e-9, `8,70 $ dépensés sur 10 $, 0,50 $ estimés par appel : ${passes} réservations sur 20 passent (la quatrième verrait 8,70 + 3 × 0,50 = 10,20 en cours) : au pire un appel au-delà du plafond`);
ok(vingt.filter((r) => !r.ok).length === 17 && vingt.filter((r) => !r.ok).every((r) => r.raison === "quota_atteint"), "les 17 autres : quota_atteint, sans rien écrire");
// La ligne du journal de l'appel rend sa réservation.
await journal("L", 0.4, "2026-11-20 12:00:01+00", "agent", u.L.employe);
ok((await un("select count(*)::int n from quotas_reservations where organisation_id = $1", [ORGS.L])).n === 2, "une ligne du journal arrive : sa réservation part (3 puis 2), le vrai coût la remplace");
// Une réservation sans journal expire au bout de 10 minutes.
await horloge("2026-11-20 12:10:01+00");
const apresExpir = await quotaJs.reserverQuota(service, { org: ORGS.L, famille: "agent", userId: u.L.employe });
ok(apresExpir.ok === true && (await un("select count(*)::int n from quotas_reservations where organisation_id = $1", [ORGS.L])).n === 1, "10 minutes plus tard, les deux réservations oubliées sont purgées : la dépense réelle (9,10 $) laisse passer l'appel suivant");
// Un refus ne coûte rien et ne journalise rien.
await db.query("update quotas_organisation set ia_plafond_mois = 1 where organisation_id = $1", [ORGS.L]);
const nJ = (await un("select count(*)::int n from assistant_journal")).n;
const nR = (await un("select count(*)::int n from quotas_reservations")).n;
const refuse = await quotaJs.reserverQuota(service, { org: ORGS.L, famille: "agent", userId: u.L.employe });
ok(refuse.ok === false && (await un("select count(*)::int n from assistant_journal")).n === nJ && (await un("select count(*)::int n from quotas_reservations")).n === nR, "un appel refusé n'écrit ni journal ni réservation");
await horloge(null);

// ---- Cas d'une agence -------------------------------------------------------------------------------------------------------------
console.log("== Agence : sans option, 0 %, 100 %, plafond baissé, WhatsApp ==");
await vider();
await horloge("2026-11-20 12:00:00+00");
const res = (org, famille = "agent") => quotaJs.reserverQuota(service, { org: ORGS[org], famille, userId: u[org].employe });
ok((await res("S")).raison === "option_inactive", "agence sans l'option : option_inactive");
ok(JSON.stringify(quotaJs.refusQuota(await res("S"))) === JSON.stringify({ statut: 403, corps: { erreur: "option_inactive", option: "assistant" } }), "agence sans l'option : 403, comme le verrou des options");
await db.query("delete from quotas_organisation where organisation_id = $1", [ORGS.K]);
const nonRegle = await res("K");
ok(nonRegle.raison === "quota_non_regle" && quotaJs.refusQuota(nonRegle).corps.erreur === "quota_atteint", "agence avec l'option sans quota réglé : refusée, aucun montant inventé");
await db.query("insert into quotas_organisation (organisation_id, ia_plafond_mois) values ($1, 10)", [ORGS.K]);
await db.query("insert into plateforme_reglages (cle, valeur) values ('contact_options', '{\"libelle\": \"Support\", \"lien\": \"https://exemple.test/contact\"}') on conflict (cle) do update set valeur = excluded.valeur");
const zero = await res("K");
ok(zero.ok === true && zero.pct === 0 && zero.dollars === false, "agence à 0 % : l'appel passe");
await db.query("delete from quotas_reservations");
await journal("K", 10, "2026-11-10 10:00:00+13");
const cent = await res("K");
const corps = quotaJs.refusQuota(cent).corps;
ok(cent.raison === "quota_atteint" && corps.erreur === "quota_atteint" && corps.reprise === "2026-12-01" && corps.contact.lien === "https://exemple.test/contact" && !("plafond" in corps) && !("depense" in corps), `agence à 100 % : « quota_atteint », date de retour et contact de l'éditeur, aucun montant (${JSON.stringify(corps)})`);
await db.query("update quotas_organisation set ia_plafond_mois = 20 where organisation_id = $1", [ORGS.K]);
ok((await res("K")).ok === true, "plafond relevé en cours de mois : l'appel repasse");
await db.query("delete from quotas_reservations");
await db.query("update quotas_organisation set ia_plafond_mois = 5 where organisation_id = $1", [ORGS.K]);
const baisse = await res("K");
ok(baisse.raison === "quota_atteint" && baisse.pct === 200, "plafond baissé sous la dépense en cours de mois : refus immédiat, 200 %");
await db.query("update quotas_organisation set ia_plafond_mois = 20, wa_plafond_mois = 1 where organisation_id = $1", [ORGS.K]);
await journal("K", 1, "2026-11-11 10:00:00+13", "whatsapp", "00000000-0000-0000-0000-000000000000");
ok((await res("K", "whatsapp")).raison === "plafond_whatsapp" && (await res("K", "agent")).ok === true, "sous-plafond WhatsApp atteint : la boîte s'arrête, l'Assistant continue");
await db.query("delete from quotas_reservations");
await db.query("update quotas_organisation set wa_plafond_mois = null where organisation_id = $1", [ORGS.K]);
ok((await quotaJs.reserverQuota(service, { org: ORGS.K, famille: "whatsapp", waRepli: 15 })).ok === true, "sous-plafond vide : le repli de la fonction (15 $) s'applique");
await db.query("delete from quotas_reservations");
// La boîte WhatsApp d'une agence : la réservation est rendue par la ligne du journal « whatsapp » de la même organisation.
await quotaJs.quotaWhatsapp(service, { organisation_id: ORGS.K });
await db.query("insert into assistant_journal (user_id, entite_id, usage, statut, cout_estime_usd) values ('00000000-0000-0000-0000-000000000000', $1, 'whatsapp', 'tri', 0.001)", [ent.K]);
ok((await un("select count(*)::int n from quotas_reservations")).n === 0, "WhatsApp : la ligne du journal de la boîte rend la réservation");
// R399-01 : un tri d'une conversation à trier (aucune entreprise) d'une agence, écrit avec l'organisation de la conversation : compté chez
// elle, sa réservation rendue ; rien chez Zwald.
await quotaJs.quotaWhatsapp(service, { organisation_id: ORGS.K });
await db.query("insert into assistant_journal (user_id, entite_id, organisation_id, usage, statut, cout_estime_usd) values ('00000000-0000-0000-0000-000000000000', null, $1, 'whatsapp', 'tri', 0.003)", [ORGS.K]);
ok((await un("select organisation_id o from assistant_journal where statut = 'tri' and cout_estime_usd = 0.003")).o === ORGS.K && (await un("select count(*)::int n from quotas_reservations")).n === 0, "R399-01 : le tri sans entreprise d'une agence est compté chez elle et rend sa réservation");
await horloge(null);

// ---- Banque (migration 205) : son IA puise dans le même quota, avec sa propre option ------------------------------------------------
{
  await vider();
  await horloge("2026-11-20 12:00:00+00");
  await db.query("update quotas_organisation set ia_plafond_mois = 10, wa_plafond_mois = null where organisation_id = $1", [ORGS.K]);
  const sansOption = await quotaJs.reserverQuota(service, { org: ORGS.K, famille: "banque", userId: u.K.employe });
  ok(sansOption.raison === "option_inactive" && JSON.stringify(quotaJs.refusQuota(sansOption).corps) === JSON.stringify({ erreur: "option_inactive", option: "banque" }), "Banque sans l'option « banque » : refus 403 qui nomme l'option banque");
  await db.query("update organisations set options = array['assistant', 'whatsapp', 'banque'] where id = $1", [ORGS.K]);
  ok((await quotaJs.reserverQuota(service, { org: ORGS.K, famille: "banque", userId: u.K.employe })).ok === true, "Banque avec l'option, quota libre : l'appel passe");
  await db.query("insert into assistant_journal (user_id, entite_id, usage, statut, cout_estime_usd) values ($1, $2, 'banque_pdf', 'ok', 0.2)", [u.K.employe, ent.K]);
  ok((await un("select count(*)::int n from quotas_reservations")).n === 0, "Banque : la ligne du journal « banque_pdf » rend la réservation");
  await journal("K", 10, "2026-11-10 10:00:00+13", "agent");
  const atteint = await quotaJs.reserverQuota(service, { org: ORGS.K, famille: "banque", userId: u.K.employe });
  ok(atteint.raison === "quota_atteint" && quotaJs.refusQuota(atteint).corps.erreur === "quota_atteint", "Banque : la dépense de l'Assistant épuise aussi l'IA de la Banque (un seul quota par organisation)");
  await db.query("update organisations set options = array['assistant', 'whatsapp'] where id = $1", [ORGS.K]);
  await horloge(null);
}

// ---- R399-04 : une agence Banque sans Assistant est dans le bilan des alertes et voit son quota ----------------------------------------
{
  await db.query("update organisations set options = array['banque'] where id = $1", [ORGS.S]);
  await db.query("insert into quotas_organisation (organisation_id, ia_plafond_mois) values ($1, 10) on conflict (organisation_id) do update set ia_plafond_mois = 10", [ORGS.S]);
  const bilan = (await service.rpc("quota_ia_bilan", {})).data;
  ok(bilan.some((o) => o.organisation_id === ORGS.S), "R399-04 : une agence avec la Banque sans l'Assistant entre dans le bilan des alertes");
  const e = await essaie("authenticated", u.S.admin, "select quota_ia_etat() r");
  ok(e.ok && e.rows[0].r.option === true && e.rows[0].r.regle === true, "R399-04 : son Suivi lui montre son quota");
  await db.query("delete from quotas_organisation where organisation_id = $1", [ORGS.S]);
  await db.query("update organisations set options = '{}' where id = $1", [ORGS.S]);
}

// ---- Repli sans la 231 ------------------------------------------------------------------------------------------------------------
{
  const sans = { rpc: async (nom, a) => (nom.startsWith("quota_ia") ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } } : service.rpc(nom, a)) };
  await vider();
  await journal("Z", 60, new Date().toISOString());
  process.env.AGENT_PLAFOND_MOIS_USD = "";
  const r = await quotaJs.reserverQuota(sans, { org: Z, famille: "agent" });
  ok(r.ok === false && r.raison === "quota_atteint" && r.sans163 === true && quotaJs.refusQuota(r).corps.erreur === "plafond_du_mois", "sans la 231 : la dépense d'avant face au secret, sinon 50 $ (refus à 60 $)");
  ok((await quotaJs.reserverQuota(sans, { org: Z, famille: "whatsapp" })).ok === false, "sans la 231 et sans le contrôle d'avant posé : la boîte reste fermée");
  quotaJs.definirRepliWhatsapp(async () => true);
  ok((await quotaJs.reserverQuota(sans, { org: Z, famille: "whatsapp" })).ok === true && (await quotaJs.reserverQuota(sans, { org: ORGS.K, famille: "whatsapp" })).ok === false, "R399-03 : sans la 231, la boîte de Zwald suit le contrôle d'avant, celle d'une agence reste fermée");
  quotaJs.definirRepliWhatsapp(null);
  const agenceSans = await quotaJs.reserverQuota(sans, { org: ORGS.K, famille: "agent" });
  ok(agenceSans.ok === false && quotaJs.refusQuota(agenceSans).corps.erreur === "quota_atteint" && !("depense" in quotaJs.refusQuota(agenceSans).corps), "R399-03 : sans la 231, une agence ne reçoit jamais la dépense de la plateforme");
  ok(quotaJs.limiteRetenue(null, "agent_limite_jour", 60, { agent_limite_jour: 75 }) === 75 && quotaJs.limiteRetenue(null, "agent_limite_jour", 60, {}) === 60 && quotaJs.limiteRetenue({ agent_limite_jour: 12 }, "agent_limite_jour", 60, { agent_limite_jour: 75 }) === 12, "limite du jour : colonne, sinon secret, sinon défaut");
}

// ---- Alertes : sans doublon, sans fuite, résumé de l'éditeur --------------------------------------------------------------------------
console.log("== Alertes ==");
await vider();
await db.query("update quotas_organisation set ia_plafond_mois = 10, ia_seuil_alerte_pct = 80, wa_plafond_mois = null where organisation_id in ($1, $2)", [ORGS.L, ORGS.K]);
await journal("L", 8.5, "2026-11-10 10:00:00+00");
await journal("K", 12, "2026-11-10 10:00:00+13");
await journal("Z", 50, "2026-11-10 10:00:00+07");
await horloge(MAINTENANT);
const passe = async () => {
  const bilan = (await service.rpc("quota_ia_bilan", {})).data;
  const T = await tables();
  const plan = budgetJs.planAlertes({ bilan, editrice: Z, ...T, maintenant: NOV });
  const posees = [];
  for (const cle of plan.cles) { const r = await db.query("insert into assistant_alertes (cle) values ($1) on conflict do nothing returning cle", [cle]); if (r.rows.length) posees.push(cle); }
  const nouvelles = plan.envois.filter((x) => posees.includes(x.cle));
  const resume = budgetJs.envoiResume(nouvelles, Z);
  if (resume && (await db.query("insert into assistant_alertes (cle) values ($1) on conflict do nothing returning cle", [resume.cle])).rows.length) nouvelles.push(resume);
  const { parametres } = await import(FN + "_socle/notifier.js");
  for (const x of nouvelles) {
    const p = parametres({ organisation: x.organisation, type: x.type, cible: x.cible, texte: x.texte, lien: "#/assistant", cleUnique: x.cle });
    const r = await essaie("service_role", null, "select notifier($1, $2, $3, $4, $5, $6)", [p.p_org, p.p_type, p.p_cible, p.p_donnees, p.p_cle_unique, p.p_cle_groupe]);
    if (!r.ok) ok(false, `notifier ${x.type} : ${r.err}`);
  }
  return nouvelles;
};
const premiere = await passe();
const recues = (await db.query("select n.user_id, n.type, n.organisation_id, n.titre, n.corps, p.organisation_id org_personne, p.plateforme from notifications n join profils p on p.user_id = n.user_id")).rows;
const parOrg = (k) => recues.filter((n) => n.organisation_id === ORGS[k] && !n.plateforme).map((n) => n.user_id).sort();
ok(JSON.stringify(parOrg("L")) === JSON.stringify([u.L.admin, u.L.gerante].sort()), "Lisbonne à 85 % : ses deux administratrices seulement");
ok(JSON.stringify(parOrg("K")) === JSON.stringify([u.K.admin, u.K.gerante].sort()), "Auckland à 120 % : ses deux administratrices seulement");
ok(recues.every((n) => n.plateforme || n.org_personne === n.organisation_id), "aucune alerte d'une agence chez une autre organisation");
const agenceTextes = recues.filter((n) => [ORGS.L, ORGS.K].includes(n.organisation_id)).map((n) => n.titre + " " + n.corps).join(" | ");
ok(!/\$|USD|dollar|Anthropic|Claude|Haiku|Sonnet|Opus|console/i.test(agenceTextes), `textes d'une agence sans dollar ni fournisseur (${agenceTextes.slice(0, 160)}…)`);
ok(recues.filter((n) => n.organisation_id === ORGS.L).every((n) => n.type === "quota.seuil") && recues.filter((n) => n.organisation_id === ORGS.K).every((n) => n.type === "quota.atteint"), "agences : types quota.seuil et quota.atteint du catalogue");
const resumeEditeur = recues.filter((n) => n.user_id === editeur && n.type === "plateforme.budget" && /Quotas IA|AI quotas/.test(n.titre));
ok(resumeEditeur.length === 1 && /Agence Lisbonne : 85 %/.test(resumeEditeur[0].corps) && /Agence Auckland : 120 %/.test(resumeEditeur[0].corps), "l'éditeur reçoit un seul résumé des deux agences, en dollars");
ok(recues.filter((n) => n.user_id === editeur && n.organisation_id === Z && !/Quotas IA/.test(n.titre)).length === 1, "l'éditeur reçoit aussi l'alerte de Zwald (plafond atteint), comme avant");
const nAvant = (await un("select count(*)::int n from notifications")).n;
const seconde = await passe();
ok(seconde.length === 0 && (await un("select count(*)::int n from notifications")).n === nAvant, "seconde passe : aucune alerte en double");
await horloge(null);

// ---- Matrice : rôle × organisation × surface ------------------------------------------------------------------------------------------
console.log("== Matrice ==");
await vider();
await horloge("2026-11-20 12:00:00+00");
await db.query("update quotas_organisation set ia_plafond_mois = 10 where organisation_id in ($1, $2)", [ORGS.L, ORGS.K]);
await db.query("update quotas_organisation set ia_plafond_mois = 50 where organisation_id = $1", [Z]);
await journal("Z", 5, "2026-11-10 10:00:00+07");
await journal("L", 10, "2026-11-10 10:00:00+00");
await journal("K", 2.5, "2026-11-10 10:00:00+13");
const lignes = [];
const caseM = (org, role, surface, attendu, obtenu) => {
  const bon = String(attendu) === String(obtenu);
  lignes.push({ org: NOMS[org], role, surface, attendu, obtenu, bon });
  if (!bon) { echecs++; console.log(`  ECHEC: ${NOMS[org]} · ${role} · ${surface} : attendu ${attendu}, obtenu ${obtenu}`); }
};
const PCT = { Z: 10, L: 100, K: 25, S: null };
for (const org of Object.keys(ORGS)) {
  const roles = [["éditeur", "authenticated", editeur], ["administratrice", "authenticated", u[org].admin], ["gérante (rôle)", "authenticated", u[org].gerante], ["employé", "authenticated", u[org].employe], ["compte partenaire", "authenticated", u[org].partenaire], ["anon", "anon", null], ["service_role", "service_role", null]];
  for (const [nomRole, role, user] of roles) {
    const svc = role === "service_role";
    const membre = ["administratrice", "gérante (rôle)", "employé"].includes(nomRole);
    const dollarsOrg = org === "Z";
    const lit = async (sql, p = []) => { const r = await essaie(role, user, sql, p); return r.ok ? String(r.rows[0].n) : "refus"; };
    // Tables : le quota et les réservations ne se lisent qu'avec la clé de service ; le journal des quotas, l'éditeur ; le journal de
    // l'assistant avec ses coûts, seulement dans une organisation qui voit ses dollars (Zwald), et la clé de service.
    caseM(org, nomRole, "table quotas_organisation", svc ? (org === "S" ? "0" : "1") : "refus", await lit("select count(*)::int n from quotas_organisation where organisation_id = $1", [ORGS[org]]));
    caseM(org, nomRole, "table quotas_journal", svc || nomRole === "éditeur" ? "lu" : role === "anon" ? "refus" : "0", await lit("select count(*)::int n from quotas_journal").then((x) => (Number(x) > 0 ? "lu" : x)));
    caseM(org, nomRole, "table quotas_reservations", svc ? "0" : "refus", await lit("select count(*)::int n from quotas_reservations"));
    const lecteurJournal = membre && nomRole !== "compte partenaire";
    caseM(org, nomRole, "table assistant_journal (lignes avec coût)", svc ? (org === "S" ? "0" : "1") : role === "anon" ? "refus" : dollarsOrg && lecteurJournal ? "1" : "0", await lit("select count(*)::int n from assistant_journal where organisation_id = $1 and cout_estime_usd > 0", [ORGS[org]]));
    // Ce que l'écran reçoit.
    if (!svc) {
      const etat = await essaie(role, user, "select quota_ia_etat() r");
      const e = etat.ok ? etat.rows[0].r : "refus";
      const attenduEtat = role === "anon" ? "refus" : nomRole === "éditeur" ? "dollars" : nomRole === "compte partenaire" ? "null" : org === "S" ? "sans option" : dollarsOrg && nomRole !== "employé" ? "dollars" : `${PCT[org]} %`;
      caseM(org, nomRole, "quota_ia_etat()", attenduEtat, e === "refus" ? "refus" : e === null ? "null" : e.dollars ? "dollars" : e.option === false ? "sans option" : `${e.pct} %`);
      if (e && typeof e === "object" && !e.dollars) caseM(org, nomRole, "quota_ia_etat() : aucun montant", "aucun", "cout" in e || "plafond" in e ? "montant" : "aucun");
      const orgs = await essaie(role, user, "select jsonb_array_length(quota_ia_organisations()) n");
      caseM(org, nomRole, "quota_ia_organisations()", nomRole === "éditeur" ? "4" : "refus", orgs.ok ? String(orgs.rows[0].n) : "refus");
      const regle = await essaie(role, user, "select regler_quota_organisation($1, '{\"ia_seuil_alerte_pct\": 80}'::jsonb)", [ORGS[org]]);
      caseM(org, nomRole, "regler_quota_organisation()", nomRole === "éditeur" ? (org === "S" ? "refus (plafond à donner)" : "permis") : "refus", regle.ok ? "permis" : nomRole === "éditeur" && /Plafond du mois/.test(regle.err) ? "refus (plafond à donner)" : "refus");
      const lignesJ = await essaie(role, user, "select count(*)::int n, count(cout_estime_usd)::int c from assistant_journal_lignes($1::uuid[], '2026-11-01')", [[ent[org]]]);
      const lignes1 = membre && org !== "S" ? 1 : 0;
      const couts1 = lignes1 && dollarsOrg && nomRole !== "employé" ? 1 : 0;
      caseM(org, nomRole, "assistant_journal_lignes()", role === "anon" ? "refus" : `${lignes1} ligne(s), ${couts1} coût(s)`, lignesJ.ok ? `${lignesJ.rows[0].n} ligne(s), ${lignesJ.rows[0].c} coût(s)` : "refus");
      const be = await essaie(role, user, "select assistant_budget_etat() r");
      caseM(org, nomRole, "assistant_budget_etat() (écran d'avant)", role === "anon" ? "refus" : nomRole === "éditeur" || (org === "Z" && (nomRole === "administratrice" || nomRole === "gérante (rôle)")) ? "dollars" : "null", be.ok ? (be.rows[0].r ? "dollars" : "null") : "refus");
      const rp = await essaie(role, user, "select regler_plafond_assistant(50, 80::smallint)");
      caseM(org, nomRole, "regler_plafond_assistant() (écran d'avant)", nomRole === "éditeur" || (org === "Z" && nomRole === "administratrice") ? "permis" : "refus", rp.ok ? "permis" : "refus");
    }
    // Fonctions réservées à la clé de service.
    for (const [f, sql] of [["quota_ia_reserver", "select quota_ia_reserver($1, 'agent') r"], ["quota_ia_lire", "select quota_ia_lire($1) r"], ["assistant_cout_depuis(org, depuis)", "select assistant_cout_depuis($1, '2026-11-01') r"]]) {
      const r = await essaie(role, user, sql, [ORGS[org]]);
      caseM(org, nomRole, f, svc ? "permis" : "refus", r.ok ? "permis" : "refus");
    }
    await db.exec("delete from quotas_reservations");
  }
  // Contrôle des fonctions edge (agent, assistant, WhatsApp) : _socle/quota.js joué contre la base avec la clé de service.
  for (const famille of ["agent", "assistant", "whatsapp"]) {
    const r = await quotaJs.reserverQuota(service, { org: ORGS[org], famille, userId: u[org].employe, waRepli: 15 });
    const attendu = org === "S" ? "403 option_inactive" : org === "L" ? "429 quota_atteint" : "permis";
    const ob = r.ok ? "permis" : `${quotaJs.refusQuota(r).statut} ${quotaJs.refusQuota(r).corps.erreur}`;
    caseM(org, "fonction edge (clé de service)", `reserverQuota ${famille}`, famille === "whatsapp" && org === "Z" ? "permis" : attendu, ob);
    await db.exec("delete from quotas_reservations");
  }
}
await horloge(null);
const faux = lignes.filter((l) => !l.bon).length;
ok(faux === 0, `matrice : ${lignes.length} cases, ${faux} écart`);
if (process.env.MATRICE) {
  const md = ["| Organisation | Rôle | Surface | Attendu | Obtenu |", "|---|---|---|---|---|", ...lignes.map((l) => `| ${l.org} | ${l.role} | ${l.surface} | ${l.attendu} | ${l.obtenu}${l.bon ? "" : " ⚠"} |`)];
  md.push("", "| Zwald, dépense du mois | Appel | Alertes (mois:seuil:plafond) | Destinataires | Identique à avant |", "|---|---|---|---|---|", ...instantanes.map((i) => `| ${i.pct} % | ${i.refus} | ${i.alertes} | ${i.destinataires} | ${i.memes ? "oui" : "NON"} |`));
  fs.writeFileSync(process.env.MATRICE, md.join("\n") + "\n");
}

await db.close();
console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
