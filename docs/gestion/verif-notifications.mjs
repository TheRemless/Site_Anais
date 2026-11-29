// Vérifie les migrations 177 et 178 (notifications, lot L19) sur un Postgres en mémoire : schema.sql puis toutes les migrations.
// Une même cle_unique deux fois = une ligne ; une personne de B ne lit rien de A ; notifier() fermée aux connectés ; destinataires par droit,
// administrateurs, éditeur et personnes nommées ; préférence personne > rôle > organisation > défaut ; reprise de l'organisation d'origine
// rejouable ; heures de silence dans le fuseau de l'organisation ; regroupement et fenêtre ; distributeur (lu, expiré, 404/410, échec) ;
// purge à 90 jours ; retours arrière puis rejeu.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-notifications.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb);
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
const M177 = "migration-177-notifications.sql";
const M178 = "migration-178-preferences-notifications.sql";

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = fs.readdirSync(W).filter((n) => /^migration-(1[789]|[2-9]\d|1\d\d)-.*\.sql$/.test(n)).sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]));
ok(migrations.includes(M177) && migrations.indexOf(M178) === migrations.indexOf(M177) + 1, "les migrations 177 puis 178 passent après les autres, sur une base vide");
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire(M177));
await db.exec(lire(M178));
ok(true, "les migrations 177 et 178 se rejouent sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
async function essaie(role, userId, sql, params = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const connecte = (u, sql, p) => essaie("authenticated", u, sql, p);
const service = (sql, p) => essaie("service_role", null, sql, p);
const notifier = async (org, type, cible, donnees, cle = null, groupe = null) => {
  const r = await service("select notifier($1, $2, $3::jsonb, $4::jsonb, $5, $6) r", [org, type, JSON.stringify(cible), JSON.stringify(donnees), cle, groupe]);
  if (!r.ok) throw new Error(r.err);
  return r.rows[0].r;
};
const textes = (fr, en = fr) => ({ fr: { titre: fr, corps: `${fr} (corps)` }, en: { titre: en, corps: `${en} (body)` } });

// ---- Deux organisations ------------------------------------------------------------------------------------------------------------
const A = "00000000-0000-0000-0000-00000000a000"; // organisation d'origine (donnees-ztp-depart.sql puis migration 42)
const B = (await un("insert into organisations (nom, fuseau, langue) values ('Agence B', 'Europe/Lisbon', 'en') returning id")).id;
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
ent.b1 = (await un("insert into entites (nom, slug, organisation_id) values ('B un', 'b1', $1) returning id", [B])).id;
ent.b2 = (await un("insert into entites (nom, slug, organisation_id) values ('B deux', 'b2', $1) returning id", [B])).id;
const compte = async (email, org, { admin = false, langue = null, plateforme = false } = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, langue = $4, plateforme = $5, actif = true where user_id = $1", [id, org, admin, langue, plateforme]);
  return id;
};
const role = async (entite, nom, permissions) => (await un("insert into roles (entite_id, nom, permissions) values ($1, $2, $3) returning id", [entite, nom, permissions])).id;
const u = {};
u.adminA = await compte("admin-a@test.local", A, { admin: true, langue: "en" });
u.empA = await compte("emp-a@test.local", A, { langue: "fr" });
u.emp2A = await compte("emp2-a@test.local", A);
u.inactifA = await compte("inactif-a@test.local", A);
u.adminB = await compte("admin-b@test.local", B, { admin: true });
u.empB = await compte("emp-b@test.local", B);
u.editeur = await compte("editeur@test.local", null, { plateforme: true });
await db.query("update profils set actif = false where user_id = $1", [u.inactifA]);
const rVendeurA = await role(ent.secret, "Vendeur test", ["dossiers.lire", "dossiers.ecrire"]);
const rLecteurA = await role(ent.taxi, "Lecteur test", ["dossiers.lire"]);
const rVendeurB = await role(ent.b1, "Vendeur B", ["dossiers.ecrire", "taches.ecrire"]);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3), ($4, $5, $6), ($7, $2, $3), ($8, $9, $10)",
  [u.empA, ent.secret, rVendeurA, u.emp2A, ent.taxi, rLecteurA, u.inactifA, u.empB, ent.b1, rVendeurB]);
let n = 0;
const abo = async (user) => (await un("insert into abonnements_push (user_id, endpoint, p256dh, auth) values ($1, $2, 'cle', 'auth') returning id", [user, `https://push.test/${user}/${n++}`])).id;
const abos = {};
for (const k of ["adminA", "empA", "emp2A", "adminB", "empB", "editeur"]) abos[k] = await abo(u[k]);
abos.empA2 = await abo(u.empA); // un second appareil

console.log("== Catalogue ==");
ok((await un("select count(*)::int n from notifications_types")).n === 21, "21 types au catalogue");
ok((await connecte(u.empB, "select count(*)::int n from notifications_types")).rows[0].n === 21, "le catalogue se lit par un connecté");
ok(!(await connecte(u.adminA, "insert into notifications_types values ('x.y', 'x', 'basse', false, false, 0, 60)")).ok, "le catalogue ne s'écrit pas depuis l'outil");

console.log("== Émission fermée aux connectés ==");
for (const [qui, role] of [["admin A", "authenticated"], ["anonyme", "anon"]]) {
  const r = await essaie(role, qui === "anonyme" ? null : u.adminA, "select notifier($1, 'site.demande_recue', '{\"administrateurs\": true}', $2::jsonb)", [A, JSON.stringify({ textes: textes("x") })]);
  ok(!r.ok && /permission denied/.test(r.err), `${qui} ne peut pas appeler notifier()`);
}
for (const f of ["notifications_a_distribuer(10)", "notifications_distribuees('[]'::jsonb)", "purger_notifications()", "notification_canal_actif(null, null, null, 'rappel.h1', 'push')", "notification_fin_silence(null, null, now(), 'basse')", "notification_permet(null, null, 'x')"]) {
  const r = await connecte(u.adminA, `select ${f}`);
  ok(!r.ok && /permission denied/.test(r.err), `${f.split("(")[0]} est fermée aux connectés`);
}

console.log("== Destinataires ==");
let r = await notifier(A, "site.demande_recue", { permission: "dossiers.ecrire" }, { textes: textes("Nouvelle demande", "New request"), entite: ent.secret, lien: "#/demandes?d=1", demande: 1 }, "demande:1", `demandes:${ent.secret}`);
let dest = await tous("select user_id, raison, titre, corps, lien, entite_id, donnees from notifications where cle_unique = 'demande:1' order by user_id");
const ids = (rows) => rows.map((x) => x.user_id).sort().join();
ok(ids(dest) === [u.adminA, u.empA].sort().join(), "droit dossiers.ecrire dans l'entreprise : l'administrateur et le vendeur, ni le lecteur, ni l'inactif, ni B");
ok(dest.every((x) => x.raison === "permission:dossiers.ecrire"), "raison : le droit qui a ouvert l'accès");
ok(dest.find((x) => x.user_id === u.adminA).titre === "New request" && dest.find((x) => x.user_id === u.empA).titre === "Nouvelle demande", "texte dans la langue de chaque personne");
ok(dest.every((x) => x.lien === "#/demandes?d=1" && x.entite_id === ent.secret && x.donnees.demande === 1 && !("textes" in x.donnees)), "lien, entreprise et données gardés, sans les textes");
ok(r.creees === 2 && r.doublons === 0 && r.envois === 3 && r.immediats === 0, "deux notifications, trois appareils, rien d'immédiat (fenêtre de 2 min)");

console.log("== Même cle_unique deux fois ==");
r = await notifier(A, "site.demande_recue", { permission: "dossiers.ecrire" }, { textes: textes("Nouvelle demande"), entite: ent.secret }, "demande:1", `demandes:${ent.secret}`);
ok(r.creees === 0 && r.doublons === 2 && r.envois === 0, "le second appel n'écrit rien et le dit");
ok((await un("select count(*)::int n from notifications where cle_unique = 'demande:1'")).n === 2, "toujours une ligne par personne");
ok((await un("select count(*)::int n from notifications_envois e join notifications n on n.id = e.notification_id where n.cle_unique = 'demande:1'")).n === 3, "et aucun envoi de plus");
r = await notifier(B, "site.demande_recue", { administrateurs: true }, { textes: textes("Autre") }, "demande:1");
ok(r.creees === 1, "la même clé dans une autre organisation (autres personnes) écrit sa ligne");

console.log("== Autres cibles ==");
r = await notifier(A, "whatsapp.conversation_attribuee", { personnes: [u.empA, u.adminA, u.adminB, u.inactifA], raison: "attribuee", sauf: [u.adminA] }, { textes: textes("Conversation attribuée") }, "attr:1");
dest = await tous("select user_id, raison from notifications where cle_unique = 'attr:1'");
ok(ids(dest) === u.empA && dest[0].raison === "attribuee", "personnes nommées : seulement celles de l'organisation, actives, moins « sauf »");
r = await notifier(A, "plateforme.budget", { plateforme: true, administrateurs: true }, { textes: textes("Budget") }, "budget:1");
dest = await tous("select user_id, raison, organisation_id from notifications where cle_unique = 'budget:1'");
ok(ids(dest) === [u.adminA, u.editeur].sort().join() && dest.find((x) => x.user_id === u.editeur).raison === "plateforme", "éditeur et administrateurs, chacun avec sa raison");
r = await notifier(A, "tache.due", { personnes: [u.empA], permission: "dossiers.lire", entites: [ent.taxi], raison: "responsable" }, { textes: textes("Tâche") }, "tache:1");
dest = await tous("select user_id, raison from notifications where cle_unique = 'tache:1' order by raison");
ok(ids(dest) === [u.adminA, u.empA, u.emp2A].sort().join() && dest.find((x) => x.user_id === u.empA).raison === "responsable", "plusieurs clés : union sans doublon, la personne nommée garde sa raison");
for (const [quoi, appel] of [
  ["entreprise de B dans une notification de A", () => notifier(A, "tache.due", { administrateurs: true }, { textes: textes("x"), entite: ent.b1 })],
  ["entreprise de B dans la liste d'entreprises de A", () => notifier(A, "tache.due", { permission: "dossiers.lire", entites: [ent.b1] }, { textes: textes("x") })],
  ["type inconnu", () => notifier(A, "inconnu.type", { administrateurs: true }, { textes: textes("x") })],
  ["sans textes", () => notifier(A, "tache.due", { administrateurs: true }, { lien: "#/" })],
  ["lien extérieur", () => notifier(A, "tache.due", { administrateurs: true }, { textes: textes("x"), lien: "https://ailleurs.test/" })],
]) {
  let refuse = false;
  try { await appel(); } catch { refuse = true; }
  ok(refuse, `refusé : ${quoi}`);
}

r = await notifier(A, "tache.due", { personnes: [u.adminA] }, { textes: { en: { titre: "Task" }, fr: { titre: "Tâche", corps: "Corps français" } } }, "langue:1");
dest = await un("select titre, corps from notifications where cle_unique = 'langue:1'");
ok(dest.titre === "Task" && dest.corps === "", "corps toujours de la langue du titre (vide s'il manque, jamais celui d'une autre langue)");
await db.query("insert into preferences_notifications (organisation_id, portee, categorie, canal, actif) values ($1, 'organisation', 'plateforme', 'centre', false)", [B]);
await db.query("insert into preferences_notifications (organisation_id, portee, silence_debut, silence_fin) values ($1, 'organisation', '00:00', '23:59')", [B]);
r = await notifier(B, "plateforme.credit", { plateforme: true, administrateurs: true }, { textes: textes("Crédit") }, "credit:b");
dest = await tous("select n.user_id, e.prevu_le from notifications n left join notifications_envois e on e.notification_id = n.id where n.cle_unique = 'credit:b'");
ok(ids(dest) === u.editeur && new Date(dest[0].prevu_le) - new Date() < 60_000, "alerte de l'éditeur : ni les préférences ni le silence de l'organisation cliente ne la coupent ou la retardent");
await db.query("delete from preferences_notifications where organisation_id = $1", [B]);

console.log("== Étanchéité ==");
ok((await connecte(u.adminB, "select * from notifications")).rows.length === 1, "l'administrateur de B ne lit que la sienne");
ok((await connecte(u.empB, "select * from notifications")).rows.length === 0, "un employé de B ne lit rien de A");
ok((await connecte(u.adminB, "select * from notifications where organisation_id = $1", [A])).rows.length === 0, "même en filtrant sur A");
const lignesEmpA = (await connecte(u.empA, "select user_id from notifications")).rows;
ok(lignesEmpA.length > 0 && lignesEmpA.every((x) => x.user_id === u.empA), "l'employé de A ne lit que les siennes");
ok((await connecte(u.adminA, "select * from notifications where user_id = $1", [u.empA])).rows.length === 0, "l'administrateur de A ne lit pas celles de son employé");
const idA = (await un("select id from notifications where user_id = $1 limit 1", [u.empA])).id;
r = await connecte(u.adminB, "select marquer_notifications_lues(array[$1::uuid]) n", [idA]);
ok(r.ok && r.rows[0].n === 0 && (await un("select lu_le from notifications where id = $1", [idA])).lu_le === null, "B ne marque pas lue une notification de A");
ok(!(await connecte(u.empA, "update notifications set lu_le = now() where id = $1", [idA])).ok, "pas d'écriture directe sur la table");
ok(!(await connecte(u.empA, "delete from notifications")).ok || (await un("select count(*)::int n from notifications where user_id = $1", [u.empA])).n > 0, "pas d'effacement direct");
ok((await connecte(u.adminA, "select * from notifications_envois")).rows.length === 0, "les envois ne se lisent pas par un administrateur");
ok((await connecte(u.editeur, "select * from notifications_envois")).rows.length > 0, "l'éditeur lit les envois");
// Un compte passé dans une autre organisation ne relit pas les anciennes.
const changerOrg = async (user, org) => { await db.exec("set session_replication_role = replica"); await db.query("update profils set organisation_id = $2 where user_id = $1", [user, org]); await db.exec("set session_replication_role = origin"); };
await changerOrg(u.emp2A, B);
ok((await connecte(u.emp2A, "select * from notifications")).rows.length === 0, "un compte passé dans B ne relit pas ses notifications de A");
await changerOrg(u.emp2A, A);

console.log("== Marquer lu ==");
const avant = (await un("select count(*)::int n from notifications where user_id = $1 and lu_le is null", [u.empA])).n;
r = await connecte(u.empA, "select marquer_notifications_lues(array[$1::uuid]) n", [idA]);
ok(r.rows[0].n === 1, "une notification marquée lue");
r = await connecte(u.empA, "select marquer_notifications_lues() n");
ok(r.rows[0].n === avant - 1 && (await un("select count(*)::int n from notifications where user_id = $1 and lu_le is null", [u.empA])).n === 0, "toutes les autres d'un coup");
ok(!(await essaie("anon", null, "select marquer_notifications_lues()")).ok, "un anonyme ne marque rien");

console.log("== Préférences : personne > rôle > organisation > défaut ==");
const canal = async (user, org, entite, type, c) => (await un("select notification_canal_actif($1, $2, $3, $4, $5) v", [user, org, entite, type, c])).v;
const pref = (user, sql, p) => connecte(user, sql, p);
ok((await canal(u.empB, B, ent.b1, "tache.due", "push")) === true, "défaut du catalogue : push allumé");
r = await pref(u.adminB, "insert into preferences_notifications (organisation_id, portee, categorie, canal, actif) values ($1, 'organisation', 'tache', 'push', false)", [B]);
ok(r.ok && (await canal(u.empB, B, ent.b1, "tache.due", "push")) === false, "l'organisation coupe le push de la catégorie");
r = await pref(u.adminB, "insert into preferences_notifications (organisation_id, portee, portee_id, type, canal, actif) values ($1, 'role', $2, 'tache.due', 'push', true)", [B, rVendeurB]);
ok(r.ok && (await canal(u.empB, B, ent.b1, "tache.due", "push")) === true, "le rôle le rallume");
ok((await canal(u.empB, B, ent.b2, "tache.due", "push")) === false, "le rôle ne vaut que dans son entreprise");
ok((await canal(u.empB, B, null, "tache.due", "push")) === false, "sans entreprise, pas de niveau rôle");
r = await pref(u.empB, "insert into preferences_notifications (organisation_id, portee, portee_id, canal, actif) values ($1, 'personne', $2, 'push', false)", [B, u.empB]);
ok(r.ok && (await canal(u.empB, B, ent.b1, "tache.due", "push")) === false, "la personne coupe tous ses push : elle l'emporte sur son rôle");
ok((await canal(u.adminB, B, ent.b1, "tache.due", "push")) === false && (await canal(u.adminB, B, ent.b1, "rappel.h1", "push")) === true, "les autres gardent l'organisation, puis le défaut");
await db.query("delete from preferences_notifications where portee = 'personne' and portee_id = $1", [u.empB]);
ok((await canal(u.empB, B, ent.b1, "tache.due", "push")) === true, "sans la ligne de la personne : le rôle");
await db.query("delete from preferences_notifications where portee = 'role' and portee_id = $1", [rVendeurB]);
ok((await canal(u.empB, B, ent.b1, "tache.due", "push")) === false, "sans le rôle : l'organisation");
await db.query("insert into preferences_notifications (organisation_id, portee, type, canal, actif) values ($1, 'organisation', 'tache.due', 'push', true)", [B]);
ok((await canal(u.empB, B, ent.b1, "tache.due", "push")) === true, "dans un niveau, le type l'emporte sur la catégorie");
await db.query("delete from preferences_notifications where organisation_id = $1", [B]);
ok((await canal(u.empB, B, ent.b1, "tache.due", "push")) === true, "sans rien : le défaut du catalogue");
ok((await canal(u.empB, B, ent.b1, "whatsapp.message_recu", "push")) === false, "défaut du catalogue : pas de push pour un message WhatsApp reçu");
await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, type, canal, actif) values ($1, 'personne', $2, 'tache.due', 'centre', false)", [B, u.empB]);
r = await notifier(B, "tache.due", { personnes: [u.empB, u.adminB] }, { textes: textes("Tâche B") }, "tache:b1");
ok(r.creees === 1 && r.coupees === 1, "centre coupé par la personne : aucune ligne pour elle, les autres la reçoivent");
await db.query("update preferences_notifications set canal = 'push' where portee_id = $1", [u.empB]);
r = await notifier(B, "tache.due", { personnes: [u.empB] }, { textes: textes("Tâche B") }, "tache:b2");
ok(r.creees === 1 && r.envois === 0, "push coupé : la notification est au centre, sans envoi");
await db.query("delete from preferences_notifications where organisation_id = $1", [B]);

console.log("== Préférences : droits d'écriture ==");
ok(!(await pref(u.empB, "insert into preferences_notifications (organisation_id, portee, portee_id, canal, actif) values ($1, 'personne', $2, 'push', false)", [B, u.adminB])).ok, "un employé n'écrit pas les préférences d'un autre");
ok(!(await pref(u.empB, "insert into preferences_notifications (organisation_id, portee, canal, actif) values ($1, 'organisation', 'push', false)", [B])).ok, "un employé n'écrit pas les défauts de l'organisation");
ok(!(await pref(u.adminB, "insert into preferences_notifications (organisation_id, portee, canal, actif) values ($1, 'organisation', 'push', false)", [A])).ok, "l'administrateur de B n'écrit rien chez A");
ok(!(await pref(u.adminB, "insert into preferences_notifications (organisation_id, portee, portee_id, canal, actif) values ($1, 'role', $2, 'push', false)", [B, rVendeurA])).ok, "ni un rôle de A dans B");
ok(!(await pref(u.adminB, "insert into preferences_notifications (organisation_id, portee, categorie, canal, actif) values ($1, 'organisation', 'inconnue', 'push', false)", [B])).ok, "catégorie inconnue refusée");
ok(!(await pref(u.empB, "insert into preferences_notifications (organisation_id, portee, portee_id, type, silence_debut, silence_fin) values ($1, 'personne', $2, 'tache.due', '22:00', '07:00')", [B, u.empB])).ok, "les heures de silence ne vont que sur la ligne générale");
await pref(u.empA, "insert into preferences_notifications (organisation_id, portee, portee_id, canal, actif) values ($1, 'personne', $2, 'push', true)", [A, u.empA]);
ok((await pref(u.adminA, "select * from preferences_notifications where portee = 'personne'")).rows.length === 0, "l'administrateur ne lit pas les réglages personnels de son équipe");
ok((await pref(u.adminB, "select * from preferences_notifications where organisation_id = $1", [A])).rows.length === 0, "B ne lit aucune préférence de A");
ok((await pref(u.empA, "select * from preferences_notifications where portee = 'organisation'")).rows.length > 0, "un employé lit les défauts de son organisation");
await db.query("delete from preferences_notifications where portee = 'personne' and portee_id = $1", [u.empA]);

console.log("== Reprise de l'organisation d'origine ==");
ok((await canal(u.adminA, A, ent.secret, "whatsapp.conversation_attribuee", "push")) === false && (await canal(u.adminA, A, ent.secret, "whatsapp.envoi_echoue", "push")) === false, "aucun push WhatsApp chez l'organisation d'origine");
ok((await canal(u.adminB, B, ent.b1, "whatsapp.conversation_attribuee", "push")) === true, "une autre organisation garde le défaut du catalogue");
for (const t of ["site.demande_recue", "rappel.veille", "rappel.lendemain", "rappel.h1", "rappel.depart_demain", "amelioration.suivi", "plateforme.budget"]) ok((await canal(u.adminA, A, ent.secret, t, "push")) === true, `push gardé : ${t}`);
for (const t of ["assistant.reponse_terminee", "tache.due", "quota.seuil", "paiement.recu", "version.nouvelle"]) ok((await canal(u.adminA, A, ent.secret, t, "push")) === false, `pas de push nouveau : ${t}`);
ok((await canal(u.adminA, A, ent.secret, "quota.seuil", "email")) === false && (await canal(u.adminA, A, ent.secret, "whatsapp.message_recu", "centre")) === true, "aucun courriel ; le centre reçoit tout");
const nReprise = (await un("select count(*)::int n from preferences_notifications where organisation_id = $1", [A])).n;
await db.query("update preferences_notifications set actif = true where organisation_id = $1 and categorie = 'tache'", [A]);
await db.exec(lire(M178));
ok((await un("select count(*)::int n from preferences_notifications where organisation_id = $1", [A])).n === nReprise && nReprise === 8, "rejouée : toujours 8 lignes");
ok((await canal(u.adminA, A, ent.secret, "tache.due", "push")) === true, "rejouée : un réglage changé depuis n'est pas écrasé");
await db.query("update preferences_notifications set actif = false where organisation_id = $1 and categorie = 'tache'", [A]);

console.log("== Heures de silence (fuseau de l'organisation) ==");
const fin = async (user, org, iso, urgence = "normale") => new Date((await un("select notification_fin_silence($1, $2, $3::timestamptz, $4) v", [user, org, iso, urgence])).v).toISOString();
ok((await fin(u.empB, B, "2026-11-29T23:30:00Z")) === "2026-11-29T23:30:00.000Z", "sans heures de silence, rien n'est retenu");
await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, silence_debut, silence_fin) values ($1, 'personne', $2, '22:00', '07:00')", [B, u.empB]);
ok((await fin(u.empB, B, "2026-11-29T23:30:00Z")) === "2026-11-30T07:00:00.000Z", "Lisbonne 23:30 : retenu jusqu'à 07:00 le lendemain");
ok((await fin(u.empB, B, "2026-11-30T05:00:00Z")) === "2026-11-30T07:00:00.000Z", "Lisbonne 05:00 : retenu jusqu'à 07:00 le même jour");
ok((await fin(u.empB, B, "2026-11-30T07:00:00Z")) === "2026-11-30T07:00:00.000Z" && (await fin(u.empB, B, "2026-11-30T12:00:00Z")) === "2026-11-30T12:00:00.000Z", "de jour : envoyé à l'heure");
ok((await fin(u.empB, B, "2026-07-15T21:30:00Z")) === "2026-07-16T06:00:00.000Z", "en été (UTC+1) : 22:30 à Lisbonne, retenu jusqu'à 07:00 heure locale");
await db.query("update organisations set fuseau = 'Asia/Bangkok' where id = $1", [B]);
ok((await fin(u.empB, B, "2026-11-29T23:30:00Z")) === "2026-11-30T00:00:00.000Z", "même plage à UTC+7 : 06:30 locale, retenu jusqu'à 07:00 locale");
ok((await fin(u.empB, B, "2026-11-29T12:00:00Z")) === "2026-11-29T12:00:00.000Z", "même instant que 13:00 à Lisbonne mais 19:00 à UTC+7 : hors plage, envoyé");
await db.query("update organisations set fuseau = 'Europe/Lisbon' where id = $1", [B]);
ok((await fin(u.empB, B, "2026-11-29T23:30:00Z", "urgente")) === "2026-11-29T23:30:00.000Z", "urgent : passe (laisser passer l'urgent par défaut)");
await db.query("update preferences_notifications set laisser_urgent = false where portee_id = $1", [u.empB]);
ok((await fin(u.empB, B, "2026-11-29T23:30:00Z", "urgente")) === "2026-11-30T07:00:00.000Z", "urgent retenu quand la personne ne laisse pas passer l'urgent");
await db.query("delete from preferences_notifications where portee_id = $1", [u.empB]);
await db.query("insert into preferences_notifications (organisation_id, portee, silence_debut, silence_fin) values ($1, 'organisation', '12:00', '14:00')", [B]);
ok((await fin(u.empB, B, "2026-11-29T13:00:00Z")) === "2026-11-29T14:00:00.000Z" && (await fin(u.empB, B, "2026-11-29T14:00:00Z")) === "2026-11-29T14:00:00.000Z", "défaut de l'organisation, plage sans minuit");
await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, silence_debut, silence_fin) values ($1, 'personne', $2, '01:00', '02:00')", [B, u.empB]);
ok((await fin(u.empB, B, "2026-11-29T13:00:00Z")) === "2026-11-29T13:00:00.000Z", "la plage de la personne prime sur celle de l'organisation");
await db.query("delete from preferences_notifications where organisation_id = $1", [B]);
// De bout en bout : un push normal émis pendant le silence part à la fin du silence, pas avant.
const hm = (d, tz) => d.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
const now = new Date();
await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, silence_debut, silence_fin) values ($1, 'personne', $2, $3, $4)", [B, u.empB, hm(new Date(now - 3600_000), "Europe/Lisbon"), hm(new Date(+now + 3 * 3600_000), "Europe/Lisbon")]);
r = await notifier(B, "rappel.veille", { personnes: [u.empB, u.adminB] }, { textes: textes("Demain") }, "veille:silence");
const prevus = await tous("select n.user_id, e.prevu_le from notifications_envois e join notifications n on n.id = e.notification_id where n.cle_unique = 'veille:silence'");
const pEmp = new Date(prevus.find((x) => x.user_id === u.empB).prevu_le), pAdm = new Date(prevus.find((x) => x.user_id === u.adminB).prevu_le);
ok(pEmp - now > 2.9 * 3600_000 && pEmp - now < 3.1 * 3600_000 && pAdm - now < 60_000, "notifier() : push retenu jusqu'à la fin du silence pour la personne, tout de suite pour les autres");
ok(r.immediats === 1, "un seul envoi immédiat");
await db.query("delete from preferences_notifications where organisation_id = $1", [B]);

console.log("== Urgence et fenêtre de regroupement ==");
r = await notifier(A, "rappel.h1", { personnes: [u.empA] }, { textes: textes("Dans 1 h") }, "h1:1");
const h1 = await tous("select e.prevu_le, e.expire_le from notifications_envois e join notifications n on n.id = e.notification_id where n.cle_unique = 'h1:1'");
ok(r.immediats === 2 && h1.every((x) => new Date(x.prevu_le) <= new Date()), "urgent : immédiat, sur les deux appareils");
ok(h1.every((x) => Math.abs(new Date(x.expire_le) - new Date() - 3600_000) < 60_000), "urgent : expire après le TTL du catalogue (1 h)");
await db.query("update notifications_envois set etat = 'annule' where etat = 'a_envoyer'"); // repart d'une file vide
const G = `demandes:${ent.taxi}`;
await notifier(A, "site.demande_recue", { personnes: [u.adminA] }, { textes: textes("Demande 1"), lien: "#/demandes?d=11" }, "d:11", G);
await new Promise((res) => setTimeout(res, 20));
await notifier(A, "site.demande_recue", { personnes: [u.adminA] }, { textes: textes("Demande 2"), lien: "#/demandes?d=12" }, "d:12", G);
const fen = await tous("select prevu_le from notifications_envois where cle_groupe = $1 and etat = 'a_envoyer'", [G]);
ok(fen.length === 2 && fen[0].prevu_le.getTime() === fen[1].prevu_le.getTime() && fen[0].prevu_le - new Date() > 100_000, "normal : les deux attendent la fin de la même fenêtre (2 min)");
r = await service("select notifications_a_distribuer(100) g");
ok(r.ok && r.rows[0].g.length === 0, "avant la fin de la fenêtre, le distributeur ne prend rien");

console.log("== Distributeur ==");
await db.query("update notifications_envois set prevu_le = now() - interval '1 second' where cle_groupe = $1", [G]);
await notifier(A, "whatsapp.envoi_echoue", { personnes: [u.empA] }, { textes: textes("Échec") }, "echec:1");
await db.query("update preferences_notifications set actif = true where organisation_id = $1 and categorie = 'whatsapp'", [A]);
await notifier(A, "whatsapp.envoi_echoue", { personnes: [u.empA] }, { textes: textes("Échec 2") }, "echec:2");
await db.query("update preferences_notifications set actif = false where organisation_id = $1 and categorie = 'whatsapp'", [A]);
const groupes = (await service("select notifications_a_distribuer(100) g")).rows[0].g;
const gAdmin = groupes.find((g) => g.user_id === u.adminA);
ok(gAdmin && gAdmin.nombre === 2 && gAdmin.titre === "Demande 2" && gAdmin.lien === "#/demandes?d=12" && gAdmin.cle_groupe === G, "un seul push pour le groupe, avec le dernier élément et son lien");
ok(gAdmin.endpoint && gAdmin.p256dh && gAdmin.auth && gAdmin.langue === "en" && gAdmin.nonlus >= 2, "avec l'appareil, la langue et le nombre de non lus");
const gEmp = groupes.filter((g) => g.user_id === u.empA);
ok(gEmp.length === 2 && gEmp.every((g) => g.nombre === 1 && g.urgence === "urgente" && g.cle_groupe === null), "échec 2 (push rallumé) sur les deux appareils de l'employé ; échec 1 jamais mis en file (push coupé)");
ok((await un("select count(*)::int n from notifications_envois where etat = 'en_cours'")).n === 4, "les envois pris sont « en cours »");
ok((await service("select notifications_a_distribuer(100) g")).rows[0].g.length === 0, "un second passage ne reprend pas ce qui est en cours");
r = await service("select notifications_distribuees($1::jsonb) r", [JSON.stringify([
  { envois: gAdmin.envois, etat: "envoye" },
  { envois: gEmp[0].envois, etat: "retire", erreur: "410" },
  { envois: gEmp[1].envois, etat: "echec", erreur: "500" },
])]);
ok(r.ok && r.rows[0].r.envoyes === 1 && r.rows[0].r.retires === 1 && r.rows[0].r.echecs === 1, "résultats enregistrés");
ok((await tous("select etat from notifications_envois where id = any($1)", [gAdmin.envois])).every((x) => x.etat === "envoye"), "envoyé : les deux éléments du groupe");
ok((await un("select count(*)::int n from abonnements_push where id = $1", [gEmp[0].abonnement_id])).n === 0, "410 : l'abonnement de l'appareil est retiré");
const relance = await un("select etat, tentatives, prevu_le from notifications_envois where id = $1", [gEmp[1].envois[0]]);
ok(relance.etat === "a_envoyer" && relance.tentatives === 1 && relance.prevu_le > new Date(), "échec ordinaire : retenté plus tard");
await db.query("update notifications_envois set prevu_le = now() - interval '1 second' where id = $1", [gEmp[1].envois[0]]);
for (let i = 0; i < 2; i++) {
  const g = (await service("select notifications_a_distribuer(100) g")).rows[0].g;
  await service("select notifications_distribuees($1::jsonb)", [JSON.stringify(g.map((x) => ({ envois: x.envois, etat: "echec", erreur: "500" })))]);
  await db.query("update notifications_envois set prevu_le = now() - interval '1 second' where id = $1 and etat = 'a_envoyer'", [gEmp[1].envois[0]]);
}
ok((await un("select etat from notifications_envois where id = $1", [gEmp[1].envois[0]])).etat === "echec", "abandonné après trois tentatives");
// Lu avant l'envoi, trop vieux, pris puis oublié.
await notifier(A, "rappel.veille", { personnes: [u.adminA] }, { textes: textes("Lu avant") }, "lu:1");
await connecte(u.adminA, "select marquer_notifications_lues()");
await notifier(A, "rappel.veille", { personnes: [u.adminA] }, { textes: textes("Trop vieux") }, "vieux:1");
await db.query("update notifications_envois e set expire_le = now() - interval '1 second' from notifications n where n.id = e.notification_id and n.cle_unique = 'vieux:1'");
const g3 = (await service("select notifications_a_distribuer(100) g")).rows[0].g;
const etat = async (cle) => (await un("select e.etat from notifications_envois e join notifications n on n.id = e.notification_id where n.cle_unique = $1", [cle])).etat;
ok(g3.length === 0 && (await etat("lu:1")) === "annule" && (await etat("vieux:1")) === "expire", "lu avant l'envoi : annulé ; passé le TTL : expiré");
await notifier(A, "rappel.veille", { personnes: [u.adminA] }, { textes: textes("Oublié") }, "oublie:1");
await service("select notifications_a_distribuer(100)");
await db.query("update notifications_envois e set pris_le = now() - interval '6 minutes' from notifications n where n.id = e.notification_id and n.cle_unique = 'oublie:1'");
const g4 = (await service("select notifications_a_distribuer(100) g")).rows[0].g;
ok(g4.length === 1 && g4[0].titre === "Oublié", "pris puis oublié (fonction coupée) : repris au passage suivant");
await service("select notifications_distribuees($1::jsonb)", [JSON.stringify(g4.map((x) => ({ envois: x.envois, etat: "envoye" })))]);
ok(!(await service("select notifications_distribuees('{}'::jsonb)")).ok, "résultats mal formés refusés");

console.log("== Purge à 90 jours ==");
await db.query("update notifications set cree_le = now() - interval '91 days' where cle_unique in ('demande:1', 'attr:1')");
const total = (await un("select count(*)::int n from notifications")).n; // demande:1 (deux chez A, une chez B) et attr:1
r = await service("select purger_notifications() n");
ok(r.rows[0].n === 4 && (await un("select count(*)::int n from notifications")).n === total - 4, "les notifications de plus de 90 jours partent, avec leurs envois");
ok((await un("select count(*)::int n from notifications_envois e where not exists (select 1 from notifications n where n.id = e.notification_id)")).n === 0, "aucun envoi orphelin");

console.log("== Retours arrière puis rejeu ==");
await db.exec(lire("retour-178-preferences-notifications.sql"));
ok((await un("select to_regclass('preferences_notifications') t")).t === null, "retour-178 : la table des préférences est retirée");
ok((await canal(u.adminA, A, ent.secret, "whatsapp.conversation_attribuee", "push")) === true, "retour-178 : notifier() revient aux défauts du catalogue");
r = await notifier(A, "rappel.veille", { personnes: [u.adminA] }, { textes: textes("Après retour 178") }, "retour:178");
ok(r.creees === 1, "retour-178 : notifier() fonctionne encore");
await db.exec(lire("retour-177-notifications.sql"));
ok((await un("select to_regclass('notifications') a, to_regclass('notifications_envois') b, to_regclass('notifications_types') c, to_regproc('notifier') d")).a === null, "retour-177 : tables et fonctions retirées");
ok((await un("select count(*)::int n from abonnements_push")).n > 0, "retour-177 : les abonnements des appareils restent");
await db.exec(lire(M177));
await db.exec(lire(M178));
ok((await canal(u.adminA, A, ent.secret, "whatsapp.conversation_attribuee", "push")) === false, "rejeu : la reprise de l'organisation d'origine est reposée");
r = await notifier(A, "rappel.veille", { personnes: [u.adminA] }, { textes: textes("Après rejeu") }, "rejeu:1");
ok(r.creees === 1, "rejeu : notifier() fonctionne");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
