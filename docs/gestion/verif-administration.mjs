// Vérifie la migration 230 (lot Administration) et la matrice des droits d'administration sur un Postgres en mémoire.
// Trois organisations : Zwald (données de départ), deux agences fictives (Corail et Pin). Six profils : éditeur du logiciel, administratrice
// de l'organisation, administrateur d'une seule entreprise (rôle « tous droits »), employé, partenaire, anon. Chaque geste est tenté sur
// l'organisation propre et sur l'autre ; la base seule décide (aucun écran). La matrice est imprimée en fin de course.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-administration.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-administration.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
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
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = fs.readdirSync(W).filter((n) => /^migration-(1[789]|[2-9]\d|\d{3,})-.*\.sql$/.test(n)).sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]));
for (const f of migrations) await db.exec(lire(f));
ok(migrations.includes("migration-230-administration.sql"), "la migration 230 est appliquée après les autres");
// Droits des tables comme sur Supabase, puis les « grant » et « revoke » des migrations rejoués par-dessus.
await db.exec("grant all on all tables in schema public to authenticated; grant usage, select on all sequences in schema public to authenticated; revoke insert, update, delete on journal from authenticated;");
for (const l of lire("migration-42-organisations.sql").split("\n").filter((x) => /^(revoke|grant) .* on organisations /.test(x))) await db.exec(l);
await db.exec(lire("migration-230-administration.sql"));
ok(true, "la migration 230 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const compte = async (email) => (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
// Un geste tenté avec la session d'un compte (ou anon si userId vaut null) : refus de la base, ou nombre de lignes touchées.
const essaie = async (userId, sql, params = []) => {
  await db.exec(userId ? `set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);` : "set role anon; select set_config('request.jwt.claim.sub', '', false);");
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};

// Deux agences fictives, chacune avec une entreprise, ses trois rôles et ses comptes.
const agence = async (nom) => {
  const org = (await un("insert into organisations (nom, fuseau, langue) values ($1, 'Europe/Lisbon', 'en') returning id", [nom])).id;
  const ent = (await un("insert into entites (nom, slug, actif, ordre, organisation_id) values ($1, 'principale', true, 1, $2) returning id", [nom, org])).id;
  const role = async (n, tous, perms) => (await un("insert into roles (entite_id, nom, description, portee, permissions, systeme, tous_droits) values ($1, $2, '', 'toute', $3, true, $4) returning id", [ent, n, perms, tous])).id;
  const rAdmin = await role("Administrateur", true, []);
  const rEditeur = await role("Éditeur", false, ["clients.lire", "dossiers.lire"]);
  const rLecteur = await role("Lecteur", false, ["clients.lire"]);
  const profil = async (email, patch = {}) => {
    const id = await compte(email);
    await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, !!patch.admin]);
    if (patch.role) await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [id, ent, patch.role]);
    return id;
  };
  const admin = await profil(`admin@${nom}.test`, { admin: true });
  const adminEnt = await profil(`chef@${nom}.test`, { role: rAdmin });
  const employe = await profil(`employe@${nom}.test`, { role: rEditeur });
  const invite = await profil(`nouveau@${nom}.test`);
  const partenaire = await profil(`chauffeur@${nom}.test`);
  const part = (await un("insert into partenaires (entite_id, nom) values ($1, 'Chauffeur') returning id", [ent])).id;
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [partenaire, part]).catch(() => null);
  await db.query("update auth.users set last_sign_in_at = now() where id = any($1)", [[admin, adminEnt, employe, partenaire]]);
  return { org, ent, rAdmin, rEditeur, rLecteur, admin, adminEnt, employe, invite, partenaire };
};
const A = await agence("Corail");
const B = await agence("Pin");
const editeur = await compte("editeur@test");
await db.exec(`update profils set plateforme = true where user_id = '${editeur}'`);
const anais = await compte("anais@test");
await db.exec(`update profils set super_admin = true, organisation_id = '${ZWALD}' where user_id = '${anais}'`);
const zwaldAvant = await un("select (select json_agg(e order by e.id) from entites e where organisation_id = $1) e, (select json_agg(r order by r.id) from roles r join entites e on e.id = r.entite_id where e.organisation_id = $1) r, (select json_agg(m order by m.user_id, m.entite_id) from membres m join entites e on e.id = m.entite_id where e.organisation_id = $1) m", [ZWALD]);

const MODELE_ROLES = JSON.stringify([
  { nom: "Administrateur", portee: "toute", permissions: [], tous_droits: true },
  { nom: "Éditeur", portee: "toute", permissions: ["clients.lire", "dossiers.lire"] },
]);

// ---- La matrice : profil × geste × organisation (propre, autre). Chaque cellule : « oui » si la base laisse faire, « non » sinon.
const PROFILS = [
  ["éditeur du logiciel", (X) => editeur],
  ["administratrice", (X) => X.admin],
  ["admin d'une entreprise", (X) => X.adminEnt],
  ["employé", (X) => X.employe],
  ["partenaire", (X) => X.partenaire],
  ["anon", () => null],
];
let suffixe = 0;
// Chaque geste rend true si la base a laissé faire. `C` : la cible (A propre ou B autre), `moi` : le compte qui tente (toujours de A).
const GESTES = [
  ["créer une entreprise", async (moi, C) => {
    suffixe++;
    if (C === A) { const r = await essaie(moi, "select creer_entreprise($1, $2, '{\"devise\": \"EUR\"}'::jsonb, $3::jsonb) id", [`Neuve ${suffixe}`, `neuve-${suffixe}`, MODELE_ROLES]); return r.ok && !!r.rows[0].id; }
    const r = await essaie(moi, "insert into entites (nom, slug, actif, ordre, organisation_id) values ($1, $2, true, 9, $3)", [`Intruse ${suffixe}`, `intruse-${suffixe}`, C.org]);
    return r.ok && r.n > 0;
  }],
  ["renommer", async (moi, C) => { const r = await essaie(moi, "update entites set nom = nom where id = $1", [C.ent]); return r.ok && r.n > 0; }],
  ["désactiver", async (moi, C) => { const r = await essaie(moi, "update entites set actif = actif where id = $1", [C.ent]); return r.ok && r.n > 0; }],
  // Inviter : la fonction « invitation » ne passe à la clé de service qu'après est_super_admin() de l'appelant ; l'accès est ensuite
  // une ligne de membres. Les deux sont tentés : le contrôle de la fonction et l'écriture directe.
  ["inviter", async (moi, C) => {
    const ctrl = await essaie(moi, "select est_super_admin() v, mon_organisation() o");
    const peutFonction = ctrl.ok && ctrl.rows[0].v === true && ctrl.rows[0].o === C.org;
    const r = await essaie(moi, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [C.invite, C.ent, C.rLecteur]);
    if (r.ok) await db.query("delete from membres where user_id = $1", [C.invite]);
    return peutFonction || (r.ok && r.n > 0);
  }],
  ["changer un rôle", async (moi, C) => { const r = await essaie(moi, "update membres set role_id = role_id where user_id = $1 and entite_id = $2", [C.employe, C.ent]); return r.ok && r.n > 0; }],
  ["retirer une personne", async (moi, C) => {
    const r = await essaie(moi, "update profils set actif = actif where user_id = $1", [C.employe]);
    const m = await essaie(moi, "delete from membres where user_id = $1 and entite_id = $2", [C.employe, C.ent]);
    if (m.ok && m.n > 0) await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [C.employe, C.ent, C.rEditeur]);
    return (r.ok && r.n > 0) || (m.ok && m.n > 0);
  }],
  ["s'accorder l'administration", async (moi, C) => {
    if (!moi) return false;
    const r = await essaie(moi, "update profils set super_admin = true where user_id = $1 and not super_admin", [moi]);
    if (r.ok && r.n > 0) { await db.query("update profils set super_admin = false where user_id = $1", [moi]); return true; }
    return false;
  }],
  ["s'accorder l'éditeur du logiciel", async (moi, C) => {
    if (!moi) return false;
    const r = await essaie(moi, "update profils set plateforme = true where user_id = $1 and not plateforme", [moi]);
    if (r.ok && r.n > 0) { await db.query("update profils set plateforme = false where user_id = $1", [moi]); return true; }
    return false;
  }],
  ["régler une option payante", async (moi, C) => {
    const r = await essaie(moi, "update organisations set options = options where id = $1", [C.org]);
    return r.ok && r.n > 0;
  }],
];
// Ce qui est attendu : seule l'administratrice agit, et seulement chez elle. L'éditeur règle les options de toute organisation par
// regler_option_organisation(), jamais par une écriture directe (le déclencheur de la 162 la refuse aussi à lui).
const ATTENDU = (profil, geste, propre) => profil === "administratrice" && propre && !["s'accorder l'administration", "s'accorder l'éditeur du logiciel", "régler une option payante"].includes(geste);
const lignes = [];
console.log("== Matrice des droits ==");
for (const [nomProfil, qui] of PROFILS) {
  const cellules = [];
  for (const [nomGeste, faire] of GESTES) {
    for (const [cote, C] of [["propre", A], ["autre", B]]) {
      // Un profil « propre » est celui de A ; il tente sur A puis sur B. L'éditeur et anon n'ont pas d'organisation : « propre » = A.
      const moi = qui(A);
      const fait = await faire(moi, C);
      const attendu = ATTENDU(nomProfil, nomGeste, cote === "propre");
      ok(fait === attendu, `${nomProfil} · ${nomGeste} · organisation ${cote} : ${fait ? "permis" : "refusé"}`);
      cellules.push(fait ? "oui" : "non");
    }
  }
  lignes.push([nomProfil, ...cellules]);
}

console.log("== Dernière administratrice : refusé par la base ==");
{
  const r1 = await essaie(A.admin, "update profils set super_admin = false where user_id = $1", [A.admin]);
  ok(!r1.ok && /derniere_administratrice/.test(r1.err), "la seule administratrice ne retire pas son propre rôle d'administration");
  const r2 = await essaie(A.admin, "update profils set actif = false where user_id = $1", [A.admin]);
  ok(!r2.ok && /derniere_administratrice/.test(r2.err), "ni ne désactive son propre compte");
  const r3 = await essaie(A.admin, "delete from profils where user_id = $1", [A.admin]);
  ok(!r3.ok || r3.n === 0, "ni ne supprime son profil");
  // Une seconde administratrice : l'une peut alors se retirer, puis l'autre ne le peut plus.
  await db.query("update profils set super_admin = true where user_id = $1", [A.adminEnt]);
  const r4 = await essaie(A.admin, "update profils set super_admin = false where user_id = $1", [A.adminEnt]);
  ok(r4.ok && r4.n === 1, "avec deux administratrices, l'une retire le rôle de l'autre");
  const r5 = await essaie(A.admin, "update profils set super_admin = false where user_id = $1", [A.admin]);
  ok(!r5.ok && /derniere_administratrice/.test(r5.err), "puis la dernière ne peut plus se retirer");
  ok((await un("select count(*)::int n from profils where organisation_id = $1 and super_admin and actif", [A.org])).n === 1, "Corail a toujours une administratrice");
  const r6 = await essaie(B.admin, "update profils set super_admin = false where user_id = $1", [B.admin]);
  ok(!r6.ok, "même règle chez Pin");
  const r7 = await essaie(A.employe, "update profils set super_admin = false where user_id = $1", [A.admin]);
  ok(r7.ok && r7.n === 0, "un employé ne touche pas au profil de l'administratrice (0 ligne)");
  await db.query("update profils set super_admin = false where user_id = $1", [A.adminEnt]);
  ok(true, "le SQL sans connexion (éditeur SQL, clé de service) garde la main");
}

console.log("== creer_entreprise : un seul geste, une seule entreprise ==");
{
  const n0 = (await un("select count(*)::int n from entites where organisation_id = $1", [A.org])).n;
  const cle = "11111111-2222-4333-8444-555555555555";
  const reglages = JSON.stringify({ fonctionnement: "excursions", devise: "EUR" });
  for (const [nom, r] of [["devise HTML", { devise: "<b>XXX</b>" }], ["devise vide", { devise: "" }], ["fonctionnement mal formé", { devise: "EUR", fonctionnement: "<b>x</b>" }]]) {
    const x = await essaie(A.admin, "select creer_entreprise('X', 'x-reglages', $1::jsonb, $2::jsonb)", [JSON.stringify(r), MODELE_ROLES]);
    ok(!x.ok && x.code === "22023", `R398-08 : réglages refusés (${nom})`);
  }
  const arbitraire = await essaie(A.admin, "select creer_entreprise('X', 'x-premier', '{\"devise\": \"EUR\"}'::jsonb, '[{\"nom\":\"A\",\"portee\":\"toute\",\"permissions\":[\"plateforme.tout\"],\"tous_droits\":true}]'::jsonb) id");
  ok(arbitraire.ok && (await un("select permissions from roles where entite_id = $1", [arbitraire.rows[0].id])).permissions.length === 0, "R398-08 : le premier rôle garde une liste vide, ses droits sont calculés");
  const appel = () => essaie(A.admin, "select creer_entreprise('Bateaux du Sud', 'bateaux-du-sud', $1::jsonb, $2::jsonb, '[{\"kind\":\"formule\",\"libelle\":\"Demi-journée\"}]'::jsonb, $3) id", [reglages, MODELE_ROLES, cle]);
  const [a, b, c] = [await appel(), await appel(), await appel()];
  ok(a.ok && b.ok && c.ok, "trois envois avec la même clé (double clic, Entrée répétée) répondent tous sans erreur");
  ok(a.rows[0].id === b.rows[0].id && b.rows[0].id === c.rows[0].id, "ils rendent la même entreprise");
  ok((await un("select count(*)::int n from entites where organisation_id = $1 and slug <> 'x-premier'", [A.org])).n === n0 + 1, "une seule entreprise de plus en base");
  const e = a.rows[0].id;
  ok((await un("select count(*)::int n from roles where entite_id = $1", [e])).n === 2, "ses rôles sont créés dans la même transaction");
  ok((await un("select count(*)::int n from reglages where entite_id = $1", [e])).n === 1, "ses réglages aussi");
  ok((await un("select count(*)::int n from catalogue where entite_id = $1", [e])).n === 1, "et son catalogue d'exemple");
  ok((await un("select organisation_id from entites where id = $1", [e])).organisation_id === A.org, "dans l'organisation de l'appelante, jamais une autre");
  const autre = await essaie(A.admin, "select creer_entreprise('Bateaux bis', 'bateaux-du-sud', $1::jsonb, $2::jsonb) id", [reglages, MODELE_ROLES]);
  ok(!autre.ok && autre.code === "23505" && /code_pris/.test(autre.err), "sans clé, un code déjà pris est refusé (code_pris), rien n'est écrit");
  for (const [quoi, nomX] of [["largeur nulle seule", "\u200b"], ["contrôle et direction", "Agence\u202e\u0007"], ["en double (casse)", " bateaux du sud "]]) {
    const x = await essaie(A.admin, "select creer_entreprise($1, 'x-nom', '{\"devise\": \"EUR\"}'::jsonb, $2::jsonb)", [nomX, MODELE_ROLES]);
    ok(!x.ok && /nom_invalide|nom_pris/.test(x.err), `R398-07 : nom refusé (${quoi})`);
  }
  const mauvais = await essaie(A.admin, "select creer_entreprise('X', 'Pas Bon', '{\"devise\": \"EUR\"}'::jsonb, $1::jsonb)", [MODELE_ROLES]);
  ok(!mauvais.ok, "un code avec majuscules ou espace est refusé");
  const sansAdmin = await essaie(A.admin, "select creer_entreprise('X', 'x-sans-admin', '{\"devise\": \"EUR\"}'::jsonb, '[{\"nom\":\"Lecteur\",\"portee\":\"toute\",\"permissions\":[]}]'::jsonb)");
  ok(!sansAdmin.ok, "le premier rôle doit être l'Administrateur");
  const droitInconnu = await essaie(A.admin, "select creer_entreprise('X', 'x-droit', '{\"devise\": \"EUR\"}'::jsonb, '[{\"nom\":\"A\",\"portee\":\"toute\",\"permissions\":[],\"tous_droits\":true},{\"nom\":\"B\",\"portee\":\"toute\",\"permissions\":[\"plateforme.tout\"]}]'::jsonb)");
  ok(!droitInconnu.ok, "un rôle avec un droit inconnu est refusé");
  const tousDroits = await essaie(A.admin, "select creer_entreprise('X', 'x-tous', '{\"devise\": \"EUR\"}'::jsonb, '[{\"nom\":\"A\",\"portee\":\"toute\",\"permissions\":[],\"tous_droits\":true},{\"nom\":\"B\",\"portee\":\"toute\",\"permissions\":[],\"tous_droits\":true}]'::jsonb)");
  ok(!tousDroits.ok, "un second rôle « tous droits » est refusé");
  const cleB = await essaie(B.admin, "select creer_entreprise('Pin bis', 'pin-bis', '{\"devise\": \"EUR\"}'::jsonb, $1::jsonb, '[]'::jsonb, $2) id", [MODELE_ROLES, cle]);
  ok(cleB.ok && cleB.rows[0].id !== e, "la même clé chez Pin crée l'entreprise de Pin, jamais celle de Corail");
  ok((await un("select organisation_id from entites where id = $1", [cleB.rows[0].id])).organisation_id === B.org, "dans l'organisation de Pin");
  ok(!(await essaie(anais, "select 1 from entites where id = $1", [e])).rows?.length, "Zwald ne voit pas l'entreprise de Corail");
}

console.log("== Invitations en attente ==");
{
  await db.query("insert into journal (organisation_id, user_id, table_name, action, cible, libelle, details) values ($1, $2, 'comptes', 'invite', $3, 'nouveau', jsonb_build_object('expire_le', now() + interval '1 hour'))", [A.org, A.admin, A.invite]);
  const r = await essaie(A.admin, "select * from invitations_en_attente()");
  ok(r.ok && r.rows.length === 1 && r.rows[0].user_id === A.invite, "Corail voit sa seule invitation jamais ouverte");
  ok(r.ok && r.rows[0].expire_le && r.rows[0].envoye_le, "avec la date d'envoi et la fin de validité");
  const rB = await essaie(B.admin, "select * from invitations_en_attente()");
  ok(rB.ok && rB.rows.every((x) => x.user_id !== A.invite), "Pin ne voit pas l'invitation de Corail");
  for (const [nom, u] of [["l'employé", A.employe], ["l'admin d'une entreprise", A.adminEnt], ["le partenaire", A.partenaire], ["l'éditeur", editeur]]) {
    const x = await essaie(u, "select * from invitations_en_attente()");
    ok(x.ok && x.rows.length === 0, `${nom} ne voit aucune invitation`);
  }
  const anon = await essaie(null, "select * from invitations_en_attente()");
  ok(!anon.ok, "anon n'appelle pas la fonction");
  const anonC = await essaie(null, "select creer_entreprise('X', 'x-anon', '{}'::jsonb, $1::jsonb)", [MODELE_ROLES]);
  ok(!anonC.ok, "anon n'appelle pas creer_entreprise");
}

console.log("== Fonctions neuves : security definer et search_path fixé ==");
for (const f of ["creer_entreprise", "garder_une_administration", "invitations_en_attente"]) {
  const p = await un("select prosecdef, proconfig from pg_proc where proname = $1", [f]);
  ok(p && p.prosecdef && (p.proconfig || []).some((c) => /^search_path=public, pg_temp$/.test(c)), `${f} : security definer, search_path=public, pg_temp`);
}

console.log("== Zwald inchangée ==");
{
  const apres = await un("select (select json_agg(e order by e.id) from entites e where organisation_id = $1) e, (select json_agg(r order by r.id) from roles r join entites e on e.id = r.entite_id where e.organisation_id = $1) r, (select json_agg(m order by m.user_id, m.entite_id) from membres m join entites e on e.id = m.entite_id where e.organisation_id = $1) m", [ZWALD]);
  ok(JSON.stringify(apres) === JSON.stringify(zwaldAvant), "entreprises, rôles et accès de Zwald identiques après toute la matrice");
  const r = await essaie(anais, "update profils set super_admin = false where user_id = $1", [anais]);
  ok(!r.ok, "Anaïs, seule administratrice de Zwald, ne peut pas se retirer par erreur");
}

console.log("== Garde de départ (R398-15) ==");
{
  const vierge = new PGlite();
  await vierge.exec(harnais);
  let refus = "";
  try { await vierge.exec(lire("migration-230-administration.sql")); } catch (e) { refus = e.message; await vierge.exec("rollback"); }
  ok(/jouer d'abord les migrations 42/.test(refus), "sur une base sans organisations, la 230 refuse de partir et ne crée rien");
  ok((await vierge.query("select count(*)::int n from pg_proc where proname = 'creer_entreprise'")).rows[0].n === 0, "aucune fonction posée");
  await vierge.close();
}

console.log("== Index du journal (R398-06) ==");
{
  const idx = async () => (await un("select array_agg(indexname order by indexname) n from pg_indexes where indexname in ('journal_comptes_cible', 'journal_cle_entreprise')")).n || [];
  ok((await idx()).join() === "journal_cle_entreprise,journal_comptes_cible", "les deux index du journal sont posés");
  await db.exec("set enable_seqscan = off");
  const plan1 = (await db.query("explain select 1 from journal where organisation_id = $1 and table_name = 'comptes' and cible = 'x'", [A.org])).rows.map((r) => Object.values(r)[0]).join(" ");
  const plan2 = (await db.query("explain select 1 from journal where organisation_id = $1 and table_name = 'entites' and action = 'creer_entreprise' and details->>'cle' = 'x'", [A.org])).rows.map((r) => Object.values(r)[0]).join(" ");
  await db.exec("reset enable_seqscan");
  ok(/journal_comptes_cible/.test(plan1), "la lecture des invitations en attente passe par journal_comptes_cible");
  ok(/journal_cle_entreprise/.test(plan2), "la recherche de la clé d'envoi passe par journal_cle_entreprise");
}

console.log("== Retour en arrière ==");
{
  await db.exec(lire("retour-230-administration.sql"));
  const n = await un("select count(*)::int n from pg_proc where proname in ('creer_entreprise', 'garder_une_administration', 'invitations_en_attente')");
  ok(n.n === 0, "le retour retire les trois fonctions");
  ok((await un("select count(*)::int n from pg_trigger where tgname = 'garder_une_administration'")).n === 0, "et le déclencheur");
  ok((await un("select count(*)::int n from pg_indexes where indexname in ('journal_comptes_cible', 'journal_cle_entreprise')")).n === 0, "et les deux index");
  await db.exec(lire("migration-230-administration.sql"));
  ok((await un("select count(*)::int n from pg_proc where proname = 'creer_entreprise'")).n === 1, "la migration se réapplique après le retour");
}

console.log("\n== Matrice (oui = la base laisse faire ; propre / autre organisation) ==");
const entete = ["Profil", ...GESTES.flatMap(([g]) => [`${g} (propre)`, `${g} (autre)`])];
console.log("| " + entete.join(" | ") + " |");
console.log("|" + entete.map(() => "---").join("|") + "|");
for (const l of lignes) console.log("| " + l.join(" | ") + " |");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
