// Vérifie les migrations 177 et 178 (notifications, lot L19) sur un Postgres en mémoire : schema.sql puis toutes les migrations.
// Une même cle_unique deux fois = une ligne ; une personne de B ne lit rien de A ; notifier() fermée aux connectés ; destinataires par droit,
// administrateurs, éditeur et personnes nommées ; préférence personne > rôle > organisation > défaut ; reprise de l'organisation d'origine
// rejouable ; heures de silence dans le fuseau de l'organisation ; regroupement et fenêtre ; distributeur (lu, expiré, 404/410, échec) ;
// purge à 90 jours ; relecture R382 (compte désactivé ou déplacé, portée, droit retiré, ligne générale, rappel_h1, TTL et silence,
// fuseau, langue imposée, écran verrouillé, gabarits, même clé pour deux types ; lien borné, fuseau refusé, archiver, lu par groupe,
// présence, regroupement par type, relance hors silence) ; retours arrière puis rejeu.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-notifications.mjs
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, autour, horsEtatFinal, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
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
const migrations = migrationsDuDepot();
ok(migrations.includes(M177) && migrations.indexOf(M178) === migrations.indexOf(M177) + 1, "les migrations 177 puis 178 passent avec les autres, dans l'ordre des numéros, sur une base vide");
for (const f of avecRejeu(migrations, "migration-177-notifications.sql", "migration-178-preferences-notifications.sql")) await db.exec(lire(f));
ok(true, "les migrations 177 et 178 se rejouent sans erreur");
// La reprise de la 178 sur des réglages changés depuis : la 178, puis toutes les suivantes dans l'ordre (la 242 remplace
// notification_canal_actif). La garde d'ordre du chargeur vérifie que la base est bien revenue à son état d'aujourd'hui avant la suite.
// La 255 se retire d'abord : la 222 refuse de passer par-dessus elle. Elle revient à sa place dans la suite.
const rejouer178 = async () => { for (const f of [...SANS_LISTES, "retour-255-nets-suivi-banque.sql", M178, ...autour(migrations, M178).apres]) await db.exec(lire(f)); };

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
// Autant de types que le catalogue du code (_socle/notifications-catalogue.js) : 21 à la migration 177, plus ceux des migrations suivantes (194).
const { CATALOGUE } = await import(new URL("../../supabase/functions/_socle/notifications-catalogue.js", pathToFileURL(path.resolve(W) + "/")).href);
const NB_TYPES = Object.keys(CATALOGUE).length;
ok(NB_TYPES >= 21 && (await un("select count(*)::int n from notifications_types")).n === NB_TYPES, `${NB_TYPES} types au catalogue`);
ok((await connecte(u.empB, "select count(*)::int n from notifications_types")).rows[0].n === NB_TYPES, "le catalogue se lit par un connecté");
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
await pref(u.empA, "insert into preferences_notifications (organisation_id, portee, portee_id, canal, actif) values ($1, 'personne', $2, 'push', false)", [A, u.empA]);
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
await rejouer178();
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

console.log("== Relecture R382 ==");
const passer = async (idAbo) => { await db.query("update notifications_envois set prevu_le = now() - interval '1 second' where abonnement_id = $1 and etat = 'a_envoyer'", [idAbo]); const g = (await service("select notifications_a_distribuer(500) g")).rows[0].g; await service(`select notifications_distribuees('${JSON.stringify(g.map((x) => ({ envois: x.envois, etat: "envoye" })))}'::jsonb)`); return g; };
await service(`select notifications_distribuees('${JSON.stringify(((await service("select notifications_a_distribuer(1000) g")).rows[0].g).map((x) => ({ envois: x.envois, etat: "envoye" })))}'::jsonb)`);
// R382-01 : compte désactivé, compte passé dans une autre organisation
u.depart = await compte("depart-a@test.local", A, { admin: true, langue: "fr" });
const aboDepart = await abo(u.depart);
await notifier(A, "site.demande_recue", { administrateurs: true }, { textes: textes("Demande 382-1") }, "r382:1");
await db.query("update profils set actif = false where user_id = $1", [u.depart]);
let g382 = await passer(aboDepart);
ok(!g382.some((x) => x.user_id === u.depart) && (await un("select e.etat, e.erreur from notifications_envois e join notifications n on n.id = e.notification_id where n.cle_unique = 'r382:1' and n.user_id = $1", [u.depart])).erreur === "destinataire retire", "R382-01 : compte désactivé avant l'envoi, push annulé");
u.deplace = await compte("deplace-a@test.local", A, { langue: "fr" });
const aboDeplace = await abo(u.deplace);
await notifier(A, "site.demande_recue", { personnes: [u.deplace] }, { textes: textes("Demande 382-2") }, "r382:2");
await changerOrg(u.deplace, B);
g382 = await passer(aboDeplace);
ok(!g382.some((x) => x.user_id === u.deplace), "R382-01 : compte passé dans une autre organisation, push annulé");
// R382-03 : portée « mes dossiers »
const rMes = (await un("insert into roles (entite_id, nom, permissions, portee) values ($1, 'Mes dossiers', '{dossiers.lire}', 'mes_dossiers') returning id", [ent.secret])).id;
const rTdm = (await un("insert into roles (entite_id, nom, permissions, portee, tous_droits) values ($1, 'Tous droits mes dossiers', '{}', 'mes_dossiers', true) returning id", [ent.taxi])).id;
u.mes = await compte("mes-a@test.local", A); u.tdm = await compte("tdm-a@test.local", A);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3), ($4, $5, $6)", [u.mes, ent.secret, rMes, u.tdm, ent.taxi, rTdm]);
await notifier(A, "site.demande_recue", { permission: "dossiers.lire", entites: [ent.secret, ent.taxi] }, { textes: textes("Dossier 382-3") }, "r382:3");
ok((await un("select count(*)::int n from notifications where cle_unique = 'r382:3' and user_id in ($1, $2)", [u.mes, u.tdm])).n === 0, "R382-03 : un rôle « mes dossiers » (tous droits compris) n'est pas atteint par la cible permission");
// R382-04 : droit retiré après l'émission
const rLit = await role(ent.secret, "Lecteur 382", ["dossiers.lire"]);
u.perd = await compte("perd-a@test.local", A, { langue: "fr" });
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u.perd, ent.secret, rLit]);
const aboPerd = await abo(u.perd);
await notifier(A, "site.demande_recue", { permission: "dossiers.lire", entites: [ent.secret] }, { textes: textes("Demande 382-4") }, "r382:4");
ok((await connecte(u.perd, "select count(*)::int n from notifications where cle_unique = 'r382:4'")).rows[0].n === 1, "R382-04 : avec le droit, la notification se lit");
await db.query("delete from membres where user_id = $1", [u.perd]);
ok((await connecte(u.perd, "select count(*)::int n from notifications where cle_unique = 'r382:4'")).rows[0].n === 0, "R382-04 : droit retiré, la notification ne se lit plus");
g382 = await passer(aboPerd);
ok(!g382.some((x) => x.user_id === u.perd), "R382-04 : droit retiré, le push en file est annulé");
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u.perd, ent.secret, rLit]);
ok((await connecte(u.perd, "select count(*)::int n from notifications where cle_unique = 'r382:4'")).rows[0].n === 1, "R382-04 : droit rendu, elle se relit");
ok(!(await essaie("anon", null, "select notification_encore_due($1, null, null, 'personne')", [A])).ok && !(await connecte(u.perd, "select notification_toujours_due($1, $2, null, null, 'personne')", [u.adminA, A])).ok, "R382-04 : la question ne se pose que pour soi (anonyme refusé, autre personne refusée)");
// R382-05 : une ligne générale ne rallume rien
r = await connecte(u.empA, "insert into preferences_notifications (organisation_id, portee, portee_id, canal, actif) values ($1, 'personne', $2, 'push', true)", [A, u.empA]);
ok(!r.ok && /generale_coupe/.test(r.err), "R382-05 : une ligne générale « push oui » est refusée");
ok(!(await connecte(u.empA, "insert into preferences_notifications (organisation_id, portee, portee_id, actif) values ($1, 'personne', $2, true)", [A, u.empA])).ok, "R382-05 : une ligne générale « tout oui » aussi");
r = await connecte(u.empA, "insert into preferences_notifications (organisation_id, portee, portee_id, categorie, canal, actif) values ($1, 'personne', $2, 'whatsapp', 'push', true)", [A, u.empA]);
ok(r.ok && (await canal(u.empA, A, ent.secret, "whatsapp.conversation_attribuee", "push")) === true && (await canal(u.emp2A, A, ent.secret, "whatsapp.conversation_attribuee", "push")) === false, "R382-05 : rallumer WhatsApp se fait par catégorie, pour soi seul");
await db.query("delete from preferences_notifications where portee = 'personne' and portee_id = $1", [u.empA]);
// R382-06 : rappel_h1 coupé dans le profil
await db.query("update profils set rappel_h1 = false where user_id = $1", [u.emp2A]);
await changerOrg(u.emp2A, A);
await rejouer178();
ok((await canal(u.emp2A, A, ent.secret, "rappel.h1", "push")) === false && (await canal(u.emp2A, A, ent.secret, "rappel.depart_demain", "push")) === false && (await canal(u.emp2A, A, ent.secret, "rappel.veille", "push")) === true, "R382-06 : « Rappel 1 h avant » coupé dans le profil devient la préférence (une heure avant, départ de demain)");
ok((await canal(u.adminA, A, ent.secret, "rappel.h1", "push")) === true, "R382-06 : les autres gardent le rappel une heure avant");
await rejouer178();
ok((await un("select count(*)::int n from preferences_notifications where portee_id = $1", [u.emp2A])).n === 2, "R382-06 : rejouée, toujours deux lignes");
await db.query("delete from preferences_notifications where portee_id = $1", [u.emp2A]);
await db.query("update profils set rappel_h1 = true where user_id = $1", [u.emp2A]);
await changerOrg(u.emp2A, B);
// R382-07 : TTL compté depuis la fin du silence
await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, silence_debut, silence_fin) values ($1, 'personne', $2, (now() at time zone (select fuseau from organisations where id = $1))::time - interval '1 hour', (now() at time zone (select fuseau from organisations where id = $1))::time + interval '3 hours')", [B, u.empB]);
await notifier(B, "assistant.reponse_terminee", { personnes: [u.empB] }, { textes: textes("Réponse 382-7") }, "r382:7");
const e7 = await un("select e.prevu_le, e.expire_le from notifications_envois e join notifications n on n.id = e.notification_id where n.cle_unique = 'r382:7'");
ok(e7.prevu_le - new Date() > 2.9 * 3600_000 && e7.expire_le - e7.prevu_le === 3600_000, "R382-07 : retenu 3 h par le silence, il expire une heure (TTL) après la fin du silence, pas avant");
await db.query("delete from preferences_notifications where portee_id = $1", [u.empB]);
// R382-02 : fuseau invalide sans pg_timezone_names, et coût
await db.query("insert into preferences_notifications (organisation_id, portee, silence_debut, silence_fin) values ($1, 'organisation', '22:00', '07:00')", [B]);
ok(!(await connecte(u.adminB, "update organisations set fuseau = 'Mars/Olympus' where id = $1", [B])).ok && !(await service("update organisations set fuseau = 'Mars/Olympus' where id = $1", [B])).ok, "R382-15 : un fuseau inconnu est refusé à l'écriture de l'organisation");
ok((await service("update organisations set fuseau = 'Asia/Bangkok' where id = $1", [B])).ok, "R382-15 : un fuseau connu passe");
await db.exec("set session_replication_role = replica"); await db.query("update organisations set fuseau = 'Mars/Olympus' where id = $1", [B]); await db.exec("set session_replication_role = origin");
ok((await fin(u.empB, B, "2026-11-29T23:30:00Z")) === "2026-11-30T07:00:00.000Z", "R382-02 : fuseau inconnu, repli UTC sans erreur");
await db.query("update organisations set fuseau = 'Europe/Lisbon' where id = $1", [B]);
const declFuseau = (await db.query("select t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'organisations' and not t.tgisinternal and t.tgname like '%fuseau%' order by 1")).rows.map((r) => r.tgname);
ok(declFuseau.join(",") === "organisations_fuseau_valide", `un seul contrôle du fuseau sur organisations, celui de la 157 (${declFuseau.join(", ")})`);
await db.exec("drop trigger organisations_fuseau_valide on organisations");
let sans157 = null;
try { await db.exec(lire(M178)); } catch (e) { sans157 = e.message; await db.exec("rollback").catch(() => {}); }
ok(/migration 157/.test(sans157 || ""), `sans la 157, la 178 échoue tout de suite avec un message clair (${(sans157 || "aucune erreur").slice(0, 90)})`);
await db.exec("create trigger organisations_fuseau_valide before insert or update of fuseau on organisations for each row execute function organisations_fuseau_valide()");
ok(!/from pg_timezone_names/.test((await un("select prosrc from pg_proc where proname = 'notification_fin_silence'")).prosrc), "R382-02 : notification_fin_silence ne lit plus pg_timezone_names");
let t382 = performance.now();
for (let i = 0; i < 30; i++) await fin(u.empB, B, "2026-11-29T23:30:00Z");
const msParAppel = (performance.now() - t382) / 30;
ok(msParAppel < 20, `R382-02 : fin de silence en ${msParAppel.toFixed(1)} ms par appel (moins de 20 ms)`);
await db.query("delete from preferences_notifications where organisation_id = $1 and portee = 'organisation'", [B]);
// R382-08 : langue imposée (partenaire en thaï), textes sans français
r = await notifier(B, "rappel.veille", { personnes: [u.empB], langue: "th" }, { textes: { th: { titre: "ทดสอบ", corps: "หนึ่ง" }, en: { titre: "Test", corps: "one" } } }, "r382:8");
let n8 = await un("select titre, langue from notifications where cle_unique = 'r382:8'");
ok(r.creees === 1 && n8.titre === "ทดสอบ" && n8.langue === "th", "R382-08 : langue imposée par la cible, texte thaï gardé");
await notifier(B, "rappel.veille", { personnes: [u.empB] }, { textes: { th: { titre: "ทดสอบ" } } }, "r382:8b");
ok((await un("select titre, langue from notifications where cle_unique = 'r382:8b'")).langue === "th", "R382-08 : une seule langue fournie, elle est prise");
ok(!(await service("select notifier($1, 'rappel.veille', '{\"personnes\": [], \"langue\": \"thai\"}', $2::jsonb)", [B, JSON.stringify({ textes: textes("x") })])).ok, "R382-08 : langue mal formée refusée");
// R382-09 : texte de l'écran verrouillé
await notifier(B, "rappel.h1", { personnes: [u.empB] }, { textes: { fr: { titre: "Dans 1 h : M. Client", corps: "Hôtel X", titre_push: "Dans 1 h : un service", corps_push: "" } } }, "r382:9");
g382 = (await service("select notifications_a_distribuer(500) g")).rows[0].g.filter((x) => x.user_id === u.empB && x.type === "rappel.h1");
ok(g382.length > 0 && g382.every((x) => x.titre === "Dans 1 h : un service" && x.corps === "") && (await un("select titre from notifications where cle_unique = 'r382:9'")).titre === "Dans 1 h : M. Client", "R382-09 : le push montre le texte de l'écran verrouillé, le centre garde le texte complet");
await service(`select notifications_distribuees('${JSON.stringify(g382.map((x) => ({ envois: x.envois, etat: "envoye" })))}'::jsonb)`);
// R382-10 : gabarits, notifier_sans_echec, réveil sans pg_net
await db.query(`update notifications_types set gabarits = '{"fr": {"titre": "Message de {nom}", "titre_push": "Nouveau message"}, "en": {"titre": "Message from {nom}"}}' where type = 'whatsapp.envoi_echoue'`);
await db.query("update profils set langue = 'fr' where user_id = $1", [u.empB]);
r = await notifier(B, "whatsapp.envoi_echoue", { personnes: [u.empB, u.adminB] }, { valeurs: { nom: "Client B" }, conversation: "c1" }, "r382:10");
const n10 = await tous("select user_id, titre, titre_push, donnees from notifications where cle_unique = 'r382:10'");
ok(r.creees === 2 && n10.some((x) => x.titre === "Message de Client B" && x.titre_push === "Nouveau message") && n10.some((x) => x.titre === "Message from Client B") && n10.every((x) => !("valeurs" in x.donnees) && x.donnees.conversation === "c1"), "R382-10 : textes tirés des gabarits du type, dans la langue de chacun, valeurs non gardées");
ok(r.reveil_sql === false, "R382-10 : sans pg_net ni Vault, la base ne réveille rien et le dit");
await db.query("update notifications_types set gabarits = '{}' where type = 'whatsapp.envoi_echoue'");
await db.query("update profils set langue = null where user_id = $1", [u.empB]);
r = await service("select notifier_sans_echec($1, 'type.inconnu', '{}', '{}') r", [B]);
ok(r.ok && /inconnu/.test(r.rows[0].r.erreur), "R382-10 : notifier_sans_echec rend l'erreur sans casser la transaction de l'appelant");
ok(!(await connecte(u.adminA, "select notifier_sans_echec($1, 'site.demande_recue', '{\"administrateurs\": true}', $2::jsonb)", [A, JSON.stringify({ textes: textes("x") })])).ok, "R382-10 : notifier_sans_echec fermée aux connectés");
// R382-12 : même clé pour deux types
const c1 = await notifier(B, "tache.due", { personnes: [u.empB] }, { textes: textes("Tâche 382") }, "objet:12");
const c2 = await notifier(B, "quota.seuil", { personnes: [u.empB] }, { textes: textes("Quota 382") }, "objet:12");
const c3 = await notifier(B, "quota.seuil", { personnes: [u.empB] }, { textes: textes("Quota 382") }, "objet:12");
ok(c1.creees === 1 && c2.creees === 1 && c3.doublons === 1, "R382-12 : la même clé pour deux types donne deux notifications, le rejeu reste un doublon");
await service(`select notifications_distribuees('${JSON.stringify(((await service("select notifications_a_distribuer(1000) g")).rows[0].g).map((x) => ({ envois: x.envois, etat: "envoye" })))}'::jsonb)`);

console.log("== Relecture R382, mineurs ==");
// R382-14 : lien borné
ok(!(await service("select notifier($1, 'rappel.h1', $2::jsonb, $3::jsonb)", [B, JSON.stringify({ personnes: [u.empB] }), JSON.stringify({ textes: textes("x"), lien: "#/" + "a".repeat(600) })])).ok, "R382-14 : un lien de plus de 500 caractères est refusé");
// R382-16 : archiver
await notifier(B, "tache.due", { personnes: [u.empB] }, { textes: textes("Tâche à archiver") }, "r382:16");
const id16 = (await un("select id from notifications where cle_unique = 'r382:16'")).id;
ok((await connecte(u.adminB, "select archiver_notifications(array[$1::uuid]) n", [id16])).rows[0].n === 0, "R382-16 : on n'archive pas la notification d'un autre");
ok((await connecte(u.empB, "select archiver_notifications(array[$1::uuid]) n", [id16])).rows[0].n === 1 && (await un("select archive_le is not null a, lu_le is not null l from notifications where id = $1", [id16])).a, "R382-16 : la personne archive la sienne (elle devient lue)");
g382 = await passer(abos.empB);
ok(!g382.some((x) => x.titre === "Tâche à archiver"), "R382-16 : archivée avant l'envoi, son push ne part pas");
ok(!(await essaie("anon", null, "select archiver_notifications()")).ok, "R382-16 : un anonyme n'archive rien");
// R382-20 : lu par groupe
await notifier(B, "assistant.reponse_terminee", { personnes: [u.empB, u.adminB] }, { textes: textes("Réponse prête") }, "r382:20", "assistant:c20");
ok((await connecte(u.empB, "select marquer_notifications_lues_groupe('assistant:c20') n")).rows[0].n === 1, "R382-20 : ouvrir la conversation marque lue sa notification");
ok((await un("select count(*)::int n from notifications where cle_unique = 'r382:20' and lu_le is null")).n === 1, "R382-20 : celle de l'autre personne reste non lue");
await service(`select notifications_distribuees('${JSON.stringify(((await service("select notifications_a_distribuer(1000) g")).rows[0].g).map((x) => ({ envois: x.envois, etat: "envoye" })))}'::jsonb)`);
// R382-19 : présence et absence
await db.query("update notifications_envois set etat = 'annule' where etat = 'a_envoyer'");
ok((await connecte(u.empB, "select signaler_presence()")).ok && (await connecte(u.empB, "select count(*)::int n from notifications_presence")).rows[0].n === 1 && (await connecte(u.adminB, "select count(*)::int n from notifications_presence")).rows[0].n === 0, "R382-19 : la présence se signale, chacun ne voit que la sienne");
await notifier(B, "assistant.reponse_terminee", { personnes: [u.empB, u.adminB] }, { textes: textes("Réponse 19") }, "r382:19");
await db.query("update notifications_envois set prevu_le = now() - interval '1 second' where etat = 'a_envoyer'");
g382 = (await service("select notifications_a_distribuer(500) g")).rows[0].g;
ok(!g382.some((x) => x.user_id === u.empB) && g382.some((x) => x.user_id === u.adminB) && (await un("select e.erreur from notifications_envois e join notifications n on n.id = e.notification_id where n.cle_unique = 'r382:19' and n.user_id = $1", [u.empB])).erreur === "outil ouvert", "R382-19 : outil ouvert depuis moins de 30 s, pas de push de l'Assistant ; les autres le reçoivent");
await service(`select notifications_distribuees('${JSON.stringify(g382.map((x) => ({ envois: x.envois, etat: "envoye" })))}'::jsonb)`);
await db.query("update notifications_presence set vu_le = now() - interval '5 minutes' where user_id = $1", [u.empB]);
await notifier(B, "assistant.reponse_terminee", { personnes: [u.empB] }, { textes: textes("Réponse 19b") }, "r382:19b");
await db.query("update notifications_envois set prevu_le = now() - interval '1 second' where etat = 'a_envoyer'");
g382 = (await service("select notifications_a_distribuer(500) g")).rows[0].g;
ok(g382.some((x) => x.user_id === u.empB && x.titre === "Réponse 19b"), "R382-19 : outil quitté depuis 5 min, le push part");
await service(`select notifications_distribuees('${JSON.stringify(g382.map((x) => ({ envois: x.envois, etat: "envoye" })))}'::jsonb)`);
await db.query("update notifications_types set push = true where type = 'whatsapp.message_recu'");
for (const c of ["c1", "c2", "c3"]) await notifier(B, "whatsapp.message_recu", { personnes: [u.empB] }, { textes: textes(`Message ${c}`) }, `r382:19:${c}`, `whatsapp:${c}`);
await db.query("update notifications_envois set prevu_le = now() - interval '1 second' where etat = 'a_envoyer'");
g382 = (await service("select notifications_a_distribuer(500) g")).rows[0].g.filter((x) => x.user_id === u.empB);
ok(g382.length === 1 && g382[0].nombre === 3 && g382[0].cle_groupe === "type:whatsapp.message_recu", "R382-19 : trois conversations WhatsApp dans la fenêtre, un seul push « 3 nouveaux messages »");
await db.query("update notifications_types set push = false where type = 'whatsapp.message_recu'");
// R382-18 : relance hors silence
const gEchec = g382[0];
await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, silence_debut, silence_fin) values ($1, 'personne', $2, (now() at time zone (select fuseau from organisations where id = $1))::time - interval '1 hour', (now() at time zone (select fuseau from organisations where id = $1))::time + interval '2 hours')", [B, u.empB]);
await service(`select notifications_distribuees('${JSON.stringify([{ envois: gEchec.envois, etat: "echec", erreur: "500" }])}'::jsonb)`);
const relance18 = await un("select etat, prevu_le from notifications_envois where id = $1", [gEchec.envois[0]]);
ok(relance18.etat === "a_envoyer" && relance18.prevu_le - new Date() > 1.9 * 3600_000, "R382-18 : une relance tombée dans le silence attend la fin du silence");
await db.query("delete from preferences_notifications where portee_id = $1", [u.empB]);
await db.query("update notifications_envois set etat = 'annule' where etat in ('a_envoyer', 'en_cours')");

console.log("== Purge à 90 jours ==");
await db.query("update notifications set cree_le = now() - interval '91 days' where cle_unique in ('demande:1', 'attr:1')");
const total = (await un("select count(*)::int n from notifications")).n; // demande:1 (deux chez A, une chez B) et attr:1
r = await service("select purger_notifications() n");
ok(r.rows[0].n === 4 && (await un("select count(*)::int n from notifications")).n === total - 4, "les notifications de plus de 90 jours partent, avec leurs envois");
ok((await un("select count(*)::int n from notifications_envois e where not exists (select 1 from notifications n where n.id = e.notification_id)")).n === 0, "aucun envoi orphelin");

console.log("== Retours arrière puis rejeu ==");
horsEtatFinal("retours 178 puis 177, puis rejeu des deux", 8);
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire("retour-178-preferences-notifications.sql"));
ok((await un("select to_regclass('preferences_notifications') t")).t === null, "retour-178 : la table des préférences est retirée");
ok((await canal(u.adminA, A, ent.secret, "whatsapp.conversation_attribuee", "push")) === true, "retour-178 : notifier() revient aux défauts du catalogue");
r = await notifier(A, "rappel.veille", { personnes: [u.adminA] }, { textes: textes("Après retour 178") }, "retour:178");
ok(r.creees === 1, "retour-178 : notifier() fonctionne encore");
ok((await un("select count(*)::int n from pg_trigger where tgname = 'organisations_fuseau_valide'")).n === 1, "retour-178 : le contrôle du fuseau de la 157 reste en place");
await db.exec(lire("retour-177-notifications.sql"));
ok((await un("select to_regclass('notifications') a, to_regclass('notifications_envois') b, to_regclass('notifications_types') c, to_regproc('notifier') d")).a === null, "retour-177 : tables et fonctions retirées");
ok((await un("select count(*)::int n from abonnements_push")).n > 0, "retour-177 : les abonnements des appareils restent");
await db.exec(lire(M177));
await db.exec(lire(M178));
for (const f of AVEC_LISTES) await db.exec(lire(f));
ok((await canal(u.adminA, A, ent.secret, "whatsapp.conversation_attribuee", "push")) === false, "rejeu : la reprise de l'organisation d'origine est reposée");
r = await notifier(A, "rappel.veille", { personnes: [u.adminA] }, { textes: textes("Après rejeu") }, "rejeu:1");
ok(r.creees === 1, "rejeu : notifier() fonctionne");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
