// Vérifie la migration 162 (lot L8, options payantes) sur un Postgres en mémoire : schema.sql, données de départ de Zwald, toutes les
// migrations. Quatre organisations (Zwald avec tout, une agence sans rien, une avec WhatsApp seul, une avec l'Assistant seul) et cinq rôles
// (éditeur, administratrice, employé, compte partenaire, anon) : chaque table lue par PostgREST et chaque fonction SQL, case par case.
// Puis : écriture des options réservée à l'éditeur (essai d'une administratrice, même avec un « grant update » ajouté), journal, retrait
// sans perte puis réactivation, réponse muette pour une autre organisation, repère pour L10 (whatsapp_peut garde l'option), retour arrière
// rejoué deux fois puis migration rejouée.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-options.mjs        (MATRICE=<fichier.md> écrit la matrice en Markdown)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, autour, horsEtatFinal } from "./verif-migrations.mjs";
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
const M162 = "migration-162-option-active.sql";
const R162 = "retour-162-option-active.sql";
const M192 = "migration-192-option-memoire.sql";
const R192 = "retour-192-option-memoire.sql";
const NOTRES = [M162, M192];

const migrations = migrationsDuDepot();
ok(NOTRES.every((m) => migrations.includes(m)), "les migrations 162 et 192 sont dans la liste");
// Gardes greffées et leur état de référence : la mémoire (192) en a deux.
const GARDES = ["whatsapp_peut", "whatsapp_lit_pour", "agent_ma_conversation", "agent_membre_de", "reessayer_agent_reponse", "memoire_pour_assistant", "memoire_controler"];
const verrouMemoire = async (base) => ({
  politiques: (await base.query("select count(*)::int n from pg_policies where tablename in ('agent_memoire', 'agent_memoire_journal') and policyname = 'option assistant' and permissive = 'RESTRICTIVE'")).rows[0].n,
  declencheur: (await base.query("select count(*)::int n from pg_trigger where tgname = 'option_assistant_memoire'")).rows[0].n,
  lecture: /option_active/.test((await base.query("select pg_get_functiondef('memoire_pour_assistant(uuid[],uuid[],boolean)'::regprocedure) d")).rows[0].d),
  controle: /option_active/.test((await base.query("select pg_get_functiondef('memoire_controler(uuid,uuid,text,uuid)'::regprocedure) d")).rows[0].d),
});
// Ordre des numéros (base neuve, Gestion-Test par base-recette.sh), sans aucun rejeu : le verrou de la mémoire est posé (R390-04).
{
  const neuve = new PGlite();
  await neuve.exec(harnais);
  await neuve.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of migrations) await neuve.exec(lire(f));
  const v = await verrouMemoire(neuve);
  ok(v.politiques === 2 && v.declencheur === 1 && v.lecture && v.controle, `ordre des numéros, sans rejeu : mémoire verrouillée (${JSON.stringify(v)})`);
  for (const f of GARDES.slice(0, 5)) ok(/option_active/.test((await neuve.query(`select pg_get_functiondef(p.oid) d from pg_proc p where p.proname = $1`, [f])).rows[0].d), `ordre des numéros : ${f} greffée`);
  await neuve.close();
}
// Ordre de production (29.11.2026) : toutes les autres migrations jusqu'à la 192 sont en ligne, la 162 puis la 192 arrivent après elles.
// Les suivantes (la 200 exige la 162) passent après le retour arrière et le rejeu, plus bas : la base finit avec toutes les migrations.
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const SUIVANTES = autour(migrations, M192).apres;
for (const f of [...autour(migrations, M192).avant, M192].filter((x) => !NOTRES.includes(x))) await db.exec(lire(f));
// Les définitions d'aujourd'hui, que les retours arrière doivent rendre à l'identique.
const photo = async () => ({
  fonctions: Object.fromEntries(await Promise.all(GARDES.map(async (f) => [f, (await db.query(`select pg_get_functiondef(p.oid) d from pg_proc p where p.proname = $1`, [f])).rows.map((r) => r.d).join("\n")]))),
  politiques: (await db.query("select tablename, policyname, permissive, cmd, qual, with_check from pg_policies order by 1, 2")).rows,
  declencheurs: (await db.query("select tgrelid::regclass::text t, tgname from pg_trigger where not tgisinternal order by 1, 2")).rows,
  contrainte: (await db.query("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'organisations_options_check'")).rows[0].d,
});
const aujourdhui = await photo();
ok(GARDES.every((f) => aujourdhui.fonctions[f].length > 0), "les sept gardes existent avant la 162");
for (const m of NOTRES) {
  await db.exec(lire(m));
  await db.exec(lire(m));
}
ok(true, "les migrations 162 puis 192 passent après les autres jusqu'à la 192 et se rejouent sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(role, userId, sql, params = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Organisations, entreprises, comptes ---------------------------------------------------------------------------------------------
const Z = "00000000-0000-0000-0000-00000000a000";
const zw = await un("select options from organisations where id = $1", [Z]);
ok(JSON.stringify(zw.options) === JSON.stringify(["ameliorations", "assistant", "whatsapp"]), `Zwald garde whatsapp et assistant et reçoit ameliorations (${JSON.stringify(zw.options)})`);
const nouvelle = async (nom, options) => (await un("insert into organisations (nom, fuseau, langue, options) values ($1, 'Europe/Lisbon', 'en', $2) returning id", [nom, options])).id;
const ORGS = { Z, A0: await nouvelle("Agence Rien", []), AW: await nouvelle("Agence WhatsApp", ["whatsapp"]), AA: await nouvelle("Agence Assistant", ["assistant"]) };
ok((await un("select count(*)::int n from organisations where 'ameliorations' = any (options)")).n === 1, "seule Zwald a ameliorations après la reprise");
// WhatsApp vit dans les entreprises du numéro de l'organisation (lot L10, migrations 233 et 234 : whatsapp_compte_entites) : chaque agence
// fictive a une entreprise reliée à son compte WhatsApp (Zwald : reliée par la reprise de la 233).
const ent = { Z: (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id };
for (const k of ["A0", "AW", "AA"]) {
  ent[k] = (await un("insert into entites (nom, slug, organisation_id) values ($1, 'secret', $2) returning id", [`Entreprise ${k}`, ORGS[k]])).id;
  // Seulement si la migration 233 est appliquée par ce contrôle (sa liste s'arrête à 199 aujourd'hui).
  if ((await un("select to_regclass('public.whatsapp_comptes') t")).t) {
    await db.query("insert into whatsapp_comptes (organisation_id) values ($1)", [ORGS[k]]);
    await db.query("insert into whatsapp_compte_entites (compte_id, entite_id) select id, $2 from whatsapp_comptes where organisation_id = $1", [ORGS[k], ent[k]]);
  }
}
const compte = async (email, org, { admin = false, plateforme = false } = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, plateforme = $4, actif = true where user_id = $1", [id, org, admin, plateforme]);
  return id;
};
const editeur = await compte("editeur@test.local", Z, { plateforme: true });
const u = {};
for (const k of Object.keys(ORGS)) {
  u[k] = { admin: await compte(`admin-${k}@test.local`, ORGS[k], { admin: true }), employe: await compte(`employe-${k}@test.local`, ORGS[k]), partenaire: await compte(`partenaire-${k}@test.local`, ORGS[k]) };
  const role = (await un("insert into roles (entite_id, nom, permissions) values ($1, 'Équipe', $2) returning id", [ent[k], ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "whatsapp.lire", "whatsapp.repondre"]])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u[k].employe, ent[k], role]);
}

// ---- Données de chaque organisation (écrites par la clé de service, comme les fonctions) -------------------------------------------------
const donnees = {};
for (const k of Object.keys(ORGS)) {
  const conv = (await un("insert into whatsapp_conversations (organisation_id, telephone, entite_id) values ($1, $2, $3) returning id", [ORGS[k], `+4170000000${Object.keys(ORGS).indexOf(k)}`, ent[k]])).id;
  await db.query("insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le) values ($1, 'entrant', 'client', 'text', 'Bonjour', now())", [conv]);
  await db.query("insert into whatsapp_reglages (organisation_id) values ($1) on conflict do nothing", [ORGS[k]]);
  const ac = (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Essai') returning id", [ent[k], u[k].employe])).id;
  await db.query("insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[]'::jsonb)", [ac]);
  await db.query("insert into agent_cartes (conversation_id, genre, titre) values ($1, 'dossier', 'Carte')", [ac]);
  await db.query("insert into ameliorations (entite_id, user_id, titre, texte) values ($1, $2, 'Titre', 'Texte de la demande')", [ent[k], u[k].admin]);
  await db.query("insert into agent_memoire (entite_id, texte, source, user_id) values ($1, 'Pickup toujours au lobby', 'ecran', $2)", [ent[k], u[k].admin]);
  donnees[k] = { conv, ac };
}
const nombre = async (t, org) => (await un(`select count(*)::int n from ${t} where ${["agent_messages", "agent_cartes", "whatsapp_messages"].includes(t) ? `conversation_id in (select id from ${t.startsWith("agent") ? "agent_conversations" : "whatsapp_conversations"} where ${t.startsWith("agent") ? "entite_id" : "organisation_id"} = $1)` : t === "agent_conversations" || t === "ameliorations" || t === "agent_memoire" ? "entite_id = $1" : "organisation_id = $1"}`, [t === "agent_conversations" || t === "ameliorations" || t === "agent_memoire" || t === "agent_messages" || t === "agent_cartes" ? ent[org] : ORGS[org]])).n;

// ---- Matrice -------------------------------------------------------------------------------------------------------------------------
const OPT = { Z: ["whatsapp", "assistant", "ameliorations"], A0: [], AW: ["whatsapp"], AA: ["assistant"] };
const NOMS = { Z: "Zwald (tout)", A0: "Agence sans rien", AW: "Agence WhatsApp seul", AA: "Agence Assistant seul" };
const TABLES = [
  ["whatsapp_conversations", "whatsapp", "organisation_id"],
  ["whatsapp_messages", "whatsapp", null],
  ["whatsapp_reglages", "whatsapp", "organisation_id"],
  ["agent_conversations", "assistant", "entite_id"],
  ["agent_messages", "assistant", null],
  ["agent_cartes", "assistant", null],
  ["ameliorations", "ameliorations", "entite_id"],
  ["agent_memoire", "assistant", "entite_id"],
];
const lignes = [];
const caseM = (org, role, surface, attendu, obtenu) => {
  const bon = String(attendu) === String(obtenu);
  lignes.push({ org: NOMS[org], role, surface, attendu, obtenu, bon });
  if (!bon) { echecs++; console.log(`  ECHEC: ${NOMS[org]} · ${role} · ${surface} : attendu ${attendu}, obtenu ${obtenu}`); }
};
const lus = async (role, user, t, org) => {
  const filtre = t === "whatsapp_messages" ? `conversation_id = '${donnees[org].conv}'` : t === "agent_messages" || t === "agent_cartes" ? `conversation_id = '${donnees[org].ac}'` : t === "agent_conversations" || t === "ameliorations" || t === "agent_memoire" ? `entite_id = '${ent[org]}'` : `organisation_id = '${ORGS[org]}'`;
  const r = await essaie(role, user, `select count(*)::int n from ${t} where ${filtre}`);
  return r.ok ? r.rows[0].n : "refus";
};
const fn = async (role, user, sql, p = []) => {
  const r = await essaie(role, user, sql, p);
  return r.ok ? JSON.stringify(Object.values(r.rows[0] || {})[0] ?? null) : "refus";
};
async function passerMatrice(etiquette) {
  console.log(`== Matrice ${etiquette} ==`);
  for (const org of Object.keys(ORGS)) {
    const roles = [["éditeur", "authenticated", editeur], ["administratrice", "authenticated", u[org].admin], ["employé", "authenticated", u[org].employe], ["compte partenaire", "authenticated", u[org].partenaire], ["anon", "anon", null]];
    const a = (o) => OPT[org].includes(o);
    for (const [nomRole, role, user] of roles) {
      for (const [t, option] of TABLES) {
        // Qui lit, avec l'option : l'administratrice et l'employé (pour l'Assistant, la conversation de l'employé ; l'administratrice la voit par
        // agent_voit_equipe), l'administratrice seule pour les améliorations (reglages.ecrire). L'éditeur et le compte partenaire ne lisent
        // jamais les données d'une agence ; anon n'en reçoit aucune ligne (refus ou zéro ligne, les deux comptent).
        const lecteur = nomRole === "administratrice" || nomRole === "employé";
        const adminSeule = t === "ameliorations" || t === "agent_memoire";
        const attendu = role === "anon" ? "aucune ligne" : lecteur && a(option) && !(adminSeule && nomRole === "employé") && !(t === "ameliorations" && !a("assistant")) ? 1 : 0;
        const brut = await lus(role, user, t, org);
        caseM(org, nomRole, `table ${t}`, attendu, role === "anon" && (brut === 0 || brut === "refus") ? "aucune ligne" : brut);
      }
      // Fonctions SQL.
      for (const o of ["whatsapp", "assistant", "ameliorations"]) {
        const attendu = role === "anon" ? "refus" : String(a(o));
        caseM(org, nomRole, `option_active(son organisation, ${o})`, attendu, await fn(role, user, "select option_active($1, $2)", [ORGS[org], o]));
      }
      // Une autre organisation : muet pour un compte d'agence (false, même si l'option y est), vrai pour l'éditeur.
      const autre = org === "Z" ? "AW" : "Z";
      caseM(org, nomRole, `option_active(autre organisation, whatsapp)`, role === "anon" ? "refus" : nomRole === "éditeur" ? "true" : "false", await fn(role, user, "select option_active($1, 'whatsapp')", [ORGS[autre]]));
      const lecteurWa = (nomRole === "administratrice" || nomRole === "employé") && a("whatsapp");
      caseM(org, nomRole, "whatsapp_lit(null, son organisation)", role === "anon" ? "refus" : String(lecteurWa && nomRole !== "éditeur"), await fn(role, user, "select whatsapp_lit(null, $1)", [ORGS[org]]));
      caseM(org, nomRole, "whatsapp_equipe() (personnes)", role === "anon" ? "refus" : lecteurWa ? "2" : "0", await (async () => { const r = await essaie(role, user, "select count(*)::int n from whatsapp_equipe()"); return r.ok ? String(r.rows[0].n) : "refus"; })());
      const lecteurAg = (nomRole === "administratrice" || nomRole === "employé") && a("assistant");
      caseM(org, nomRole, "agent_ma_conversation(conversation de l'employé)", role === "anon" ? "refus" : String(lecteurAg), await fn(role, user, "select agent_ma_conversation($1)", [donnees[org].ac]));
      caseM(org, nomRole, "chercher_agent (résultats)", role === "anon" ? "refus" : "0", await (async () => { const r = await essaie(role, user, "select count(*)::int n from chercher_agent($1, 'zzzz')", [ent[org]]); return r.ok ? String(r.rows[0].n) : "refus"; })());
      // Mémoire de l'assistant (186) : lecture par l'Assistant et ajout depuis l'écran, avec l'option seulement.
      const lecteurMem = (nomRole === "administratrice" || nomRole === "employé") && a("assistant");
      caseM(org, nomRole, "memoire_pour_assistant (lignes)", role === "anon" ? "refus" : lecteurMem ? "1" : "0", await (async () => { const r = await essaie(role, user, "select count(*)::int n from memoire_pour_assistant($1::uuid[], '{}'::uuid[], true)", [[ent[org]]]); return r.ok ? String(r.rows[0].n) : "refus"; })());
      // R390-03 : un souvenir déjà là (masqué sans l'option) ne se révèle pas par la voie « doublon » de memoire_retenir.
      const retenu = await essaie(role, user, "select memoire_retenir($1, 'Pickup toujours au lobby', null, null) r", [ent[org]]);
      caseM(org, nomRole, "memoire_retenir (souvenir existant)", lecteurMem ? "permis" : "refus", retenu.ok ? "permis" : "refus");
      const ajout = await essaie(role, user, "select memoire_ajouter($1, 'Toujours confirmer la veille', null)", [ent[org]]);
      caseM(org, nomRole, "memoire_ajouter", nomRole === "administratrice" && a("assistant") ? "permis" : "refus", ajout.ok ? "permis" : "refus");
      if (ajout.ok) await db.query("delete from agent_memoire where texte = 'Toujours confirmer la veille'");
      // Écriture des options : l'éditeur seul.
      const regle = await essaie(role, user, "select regler_option_organisation($1, 'whatsapp', $2)", [ORGS[org], a("whatsapp")]);
      caseM(org, nomRole, "regler_option_organisation (sans changement)", nomRole === "éditeur" ? "permis" : "refus", regle.ok ? "permis" : "refus");
      const direct = await essaie(role, user, "update organisations set options = array['whatsapp','assistant','ameliorations'] where id = $1", [ORGS[org]]);
      caseM(org, nomRole, "update organisations.options en direct", "refus", direct.ok && direct.n ? "permis" : "refus");
    }
  }
  // Les options n'ont pas bougé pendant la matrice.
  for (const org of Object.keys(ORGS)) ok(JSON.stringify((await un("select options from organisations where id = $1", [ORGS[org]])).options.slice().sort()) === JSON.stringify(OPT[org].slice().sort()), `${NOMS[org]} : options inchangées après la matrice`);
}
await passerMatrice("après la migration 162");

// ---- Écriture des options : aucune politique ni grant ne l'ouvre à une administratrice ----------------------------------------------------
console.log("== Écriture des options ==");
const grants = await db.query("select privilege_type, column_name from information_schema.column_privileges where table_name = 'organisations' and grantee = 'authenticated' and privilege_type = 'UPDATE' order by column_name");
ok(!grants.rows.some((g) => g.column_name === "options"), `aucun grant update sur organisations.options (colonnes ouvertes : ${grants.rows.map((g) => g.column_name).join(", ")})`);
let r = await essaie("authenticated", u.A0.admin, "update organisations set options = array['whatsapp'] where id = $1", [ORGS.A0]);
ok(!r.ok && /permission|denied|refus/i.test(r.err), "l'administratrice d'une agence ne s'active pas une option elle-même (" + (r.err || "") + ")");
await db.exec("grant update (options) on organisations to authenticated");
r = await essaie("authenticated", u.A0.admin, "update organisations set options = array['whatsapp'] where id = $1", [ORGS.A0]);
ok(!r.ok && /éditeur/.test(r.err), "même avec un grant update (options) ajouté par erreur, le déclencheur refuse (" + (r.err || "") + ")");
r = await essaie("authenticated", u.A0.admin, "update organisations set nom = 'Agence Rien' where id = $1", [ORGS.A0]);
ok(r.ok && r.n === 1, "l'administratrice règle toujours le nom de son organisation");
await db.exec("revoke update (options) on organisations from authenticated");
r = await essaie("authenticated", u.A0.admin, "select regler_option_organisation($1, 'whatsapp', true)", [ORGS.A0]);
ok(!r.ok && /éditeur/.test(r.err), "regler_option_organisation refuse une administratrice");
r = await essaie("authenticated", editeur, "select regler_option_organisation($1, 'inconnue', true)", [ORGS.A0]);
ok(!r.ok, "une option inconnue est refusée");
r = await essaie("anon", null, "select option_active($1, 'whatsapp')", [Z]);
ok(!r.ok, "anon n'appelle pas option_active");
r = await essaie("service_role", null, "select option_active($1, 'whatsapp') a, option_active($2, 'whatsapp') b", [Z, ORGS.A0]);
ok(r.ok && r.rows[0].a === true && r.rows[0].b === false, "la clé de service lit l'option de chaque organisation");
r = await essaie("authenticated", u.AW.admin, "select option_active('00000000-0000-0000-0000-0000000000ff', 'whatsapp') a");
ok(r.ok && r.rows[0].a === false, "organisation inconnue : false, comme une autre organisation");

// ---- Retrait sans perte, journal, réactivation ---------------------------------------------------------------------------------------
console.log("== Retrait puis réactivation (Zwald, par l'éditeur) ==");
const avant = {};
for (const [t] of TABLES) avant[t] = await nombre(t, "Z");
const lusAvant = { wa: await lus("authenticated", u.Z.employe, "whatsapp_conversations", "Z"), ag: await lus("authenticated", u.Z.employe, "agent_conversations", "Z"), am: await lus("authenticated", u.Z.admin, "ameliorations", "Z") };
for (const o of ["whatsapp", "assistant", "ameliorations"]) {
  r = await essaie("authenticated", editeur, "select regler_option_organisation($1, $2, false) o", [Z, o]);
  ok(r.ok, `l'éditeur retire ${o} à Zwald`);
}
ok((await un("select options from organisations where id = $1", [Z])).options.length === 0, "Zwald n'a plus aucune option");
for (const [t] of TABLES) ok((await nombre(t, "Z")) === avant[t], `${t} : ${avant[t]} ligne(s) gardées en base après le retrait`);
ok((await lus("authenticated", u.Z.employe, "whatsapp_conversations", "Z")) === 0 && (await lus("authenticated", u.Z.employe, "agent_conversations", "Z")) === 0 && (await lus("authenticated", u.Z.admin, "ameliorations", "Z")) === 0, "masquées pour l'équipe de Zwald");
r = await essaie("authenticated", u.Z.employe, "insert into agent_conversations (entite_id, titre) values ($1, 'Neuve')", [ent.Z]);
ok(!r.ok, "sans l'option, aucune conversation de l'Assistant ne s'ouvre");
const j = await essaie("authenticated", editeur, "select option, avant, apres, par, par_nom from options_journal where organisation_id = $1 order by id", [Z]);
ok(j.ok && j.rows.length === 3 && j.rows.every((l) => l.avant === true && l.apres === false && l.par === editeur), "journal : trois lignes, qui, avant et après");
ok(j.ok && j.rows.every((l) => l.par_nom === "editeur@test.local"), "journal : le nom de l'auteur est gardé avec la ligne (R390-12)");
ok((await essaie("authenticated", u.Z.admin, "select count(*)::int n from options_journal")).rows[0].n === 0, "le journal ne se lit que par l'éditeur");
exige(await essaie("authenticated", editeur, "select regler_option_organisation($1, 'whatsapp', false)", [Z]), "ligne 247 : \"authenticated\", editeur, \"select regler_option_organisation($1, 'whatsapp', false)\", [Z]");
ok((await un("select count(*)::int n from options_journal where organisation_id = $1", [Z])).n === 3, "un retrait sans changement n'ajoute aucune ligne");
for (const o of ["whatsapp", "assistant", "ameliorations"]) await essaie("authenticated", editeur, "select regler_option_organisation($1, $2, true)", [Z, o]);
ok(JSON.stringify((await un("select options from organisations where id = $1", [Z])).options) === JSON.stringify(["ameliorations", "assistant", "whatsapp"]), "réactivées, dans le même ordre");
ok((await lus("authenticated", u.Z.employe, "whatsapp_conversations", "Z")) === lusAvant.wa && (await lus("authenticated", u.Z.employe, "agent_conversations", "Z")) === lusAvant.ag && (await lus("authenticated", u.Z.admin, "ameliorations", "Z")) === lusAvant.am, "tout revient à la réactivation, sans rien recréer");

// ---- Réglages de la plateforme -------------------------------------------------------------------------------------------------------
console.log("== Contact pour une option ==");
r = await essaie("authenticated", u.A0.admin, "select regler_plateforme('contact_options', $1::jsonb)", [JSON.stringify({ libelle: "Support", lien: "https://exemple.test/contact" })]);
ok(!r.ok, "une administratrice ne règle pas le contact de la plateforme");
r = await essaie("authenticated", editeur, "select regler_plateforme('contact_options', $1::jsonb)", [JSON.stringify({ libelle: "Support", lien: "javascript:alert(1)" })]);
ok(!r.ok, "un lien javascript: est refusé");
r = await essaie("authenticated", editeur, "select regler_plateforme('contact_options', $1::jsonb)", [JSON.stringify({ libelle: "Support", lien: "mailto:support@exemple.test" })]);
ok(r.ok, "l'éditeur pose un lien mailto:");
r = await essaie("authenticated", u.A0.employe, "select valeur from plateforme_reglages where cle = 'contact_options'");
ok(r.ok && r.rows[0] && r.rows[0].valeur.lien === "mailto:support@exemple.test", "tout compte connecté lit le contact");
ok(!(await essaie("anon", null, "select valeur from plateforme_reglages")).ok || (await essaie("anon", null, "select count(*)::int n from plateforme_reglages")).rows[0].n === 0, "anon ne lit pas les réglages de la plateforme");

// ---- Repère pour L10 et L9 -----------------------------------------------------------------------------------------------------------
console.log("== Points d'accroche ==");
for (const f of ["whatsapp_peut", "whatsapp_lit_pour", "agent_ma_conversation", "agent_membre_de"]) {
  const def = (await un(`select pg_get_functiondef('${f}'::regproc) d`)).d;
  ok(/option_active\(/.test(def), `${f} garde option_active après toutes les migrations (L10 qui la redéfinit doit la garder)`);
}
const restrictives = (await un("select count(*)::int n from pg_policies where policyname like 'option %' and permissive = 'RESTRICTIVE'")).n;
ok(restrictives === 22, `22 politiques restrictives posées, dont deux sur ameliorations et deux sur la mémoire (${restrictives})`);
ok((await un("select count(*)::int n from pg_trigger where tgname = 'option_assistant_memoire'")).n === 1, "déclencheur de la mémoire posé");

// ---- Retour arrière rejoué deux fois, puis la migration ------------------------------------------------------------------------------
console.log("== Retour arrière ==");
// La 231 (quota IA, lot L9) s'appuie sur la 162 : ici elle n'est pas encore jouée, elle passe avec les suivantes après le rejeu.
let ordreRetour = null;
try { await db.exec(lire(R162)); } catch (e) { ordreRetour = e.message; await db.exec("rollback"); }
ok(/retour-192/.test(ordreRetour || ""), "retour 162 refusé tant que la 192 est en place (" + ordreRetour + ")");
horsEtatFinal("retours 192 puis 162 : définitions d'avant rendues à l'identique, aucune donnée perdue", 14);
for (const r of [R192, R192, R162, R162]) await db.exec(lire(r));
ok(true, "le retour arrière se rejoue sans erreur");
const apresRetour = await photo();
for (const f of GARDES) ok(apresRetour.fonctions[f] === aujourdhui.fonctions[f], `retour : ${f} rendue à l'identique de sa définition d'aujourd'hui`);
ok(JSON.stringify(apresRetour.politiques) === JSON.stringify(aujourdhui.politiques), `retour : politiques identiques (${aujourdhui.politiques.length})`);
ok(JSON.stringify(apresRetour.declencheurs) === JSON.stringify(aujourdhui.declencheurs), "retour : déclencheurs identiques");
ok(apresRetour.contrainte === aujourdhui.contrainte, "retour : contrainte de options identique");
ok((await un("select count(*)::int n from pg_policies where policyname like 'option %'")).n === 0, "plus de politique restrictive");
ok((await un("select to_regproc('option_active') is null as absente")).absente, "option_active retirée");
ok((await un("select to_regproc('option_assistant_memoire') is null as absente")).absente, "déclencheur de la mémoire retiré");
ok((await un("select count(*)::int n from organisations where 'ameliorations' = any (options)")).n === 0, "ameliorations retirée de la contrainte et des organisations");
ok((await lus("authenticated", u.A0.employe, "whatsapp_conversations", "A0")) === 1, "après retour : la règle d'avant (droits seuls) rouvre WhatsApp à l'agence sans option, comme avant le lot");
for (const [t] of TABLES) ok((await nombre(t, "Z")) === avant[t], `${t} : rien de perdu au retour`);
for (const m of NOTRES) await db.exec(lire(m));
for (const f of SUIVANTES) await db.exec(lire(f));
ok(SUIVANTES.length > 0 && SUIVANTES.at(-1) === migrations.at(-1), `puis les ${SUIVANTES.length} migrations suivantes, jusqu'à ${migrations.at(-1)}`);
// La migration 200 donne l'option « banque » à l'organisation éditrice (décision de Jérémy du 01.12.2026, en-tête de la 200).
OPT.Z.push("banque");
ok(JSON.stringify((await un("select options from organisations where id = $1", [Z])).options) === JSON.stringify(["ameliorations", "assistant", "banque", "whatsapp"]), "migrations rejouées : Zwald retrouve ses trois options, plus « banque » (migration 200)");
ok((await lus("authenticated", u.A0.employe, "whatsapp_conversations", "A0")) === 0, "migration rejouée : l'agence sans option est refermée");
await passerMatrice("après retour puis migration rejouée");

// MATRICE=<fichier.md> : une ligne par organisation et rôle, une colonne par surface ; chaque case dit l'obtenu, suivi de ✓ s'il est
// l'attendu (✗ et l'attendu sinon). Premier passage seulement (le second, après retour et rejeu, donne les mêmes cases).
if (process.env.MATRICE) {
  const premier = lignes.slice(0, lignes.length / 2);
  const surfaces = [...new Set(premier.map((l) => l.surface))];
  const cles = [...new Set(premier.map((l) => `${l.org}|${l.role}`))];
  const md = [`| Organisation | Rôle | ${surfaces.join(" | ")} |`, `|---|---|${surfaces.map(() => "---").join("|")}|`];
  for (const c of cles) {
    const [org, role] = c.split("|");
    md.push(`| ${org} | ${role} | ${surfaces.map((s) => { const l = premier.find((x) => x.org === org && x.role === role && x.surface === s); return l.bon ? `${l.obtenu} ✓` : `${l.obtenu} ✗ (${l.attendu})`; }).join(" | ")} |`);
  }
  fs.writeFileSync(process.env.MATRICE, md.join("\n") + "\n");
}
console.log(`\n${lignes.length} cases de matrice, ${lignes.filter((l) => !l.bon).length} en écart.`);
console.log(echecs ? `${echecs} échec(s)` : "Tout est vert.");
process.exit(echecs ? 1 : 0);
