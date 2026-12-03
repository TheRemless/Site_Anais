// Vérifie la migration 186 (mémoire de l'assistant, 29.11.2026) sur un Postgres en mémoire : schema.sql, les données de départ, toutes
// les migrations. L'Assistant retient pour qui écrit les dossiers (jamais Mook ni un lecteur) ; l'écran est à l'administratrice seule ;
// « Oublier » vaut pour l'auteur pendant 24 heures ; aucune écriture directe dans la table ; refus en base (coordonnées, nets, santé,
// religion, jugement sur un client), 200 caractères, 60 habitudes et 20 souvenirs par client au plus, doublons fusionnés ; cloison entre
// entreprises d'une organisation et entre organisations (lecture, écriture, client d'ailleurs) ; le client supprimé emporte ses souvenirs
// et leur journal ; le journal note chaque changement ; la migration se rejoue ; le retour efface tout.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-memoire-assistant.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, exige, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const MIG = "migration-186-memoire-assistant.sql";
// Toutes les migrations dans l'ordre des numéros, la 186 deux fois à sa place : rejouée après la 192, elle retirerait le verrou d'option de
// memoire_pour_assistant et memoire_controler (relevé du 02.12.2026).
const migrations = migrationsDuDepot();
for (const f of avecRejeu(migrations, MIG)) await db.exec(lire(f));
ok(true, "la migration 186 passe à sa place et se rejoue sans erreur, sur une base vide");
await db.exec("alter role service_role bypassrls; grant all on all tables in schema public to service_role;");

async function essaie(role, userId, sql, params = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl]))?.id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
// L'autre organisation existe avant les comptes : aucun ne rejoint Zwald d'office (creer_profil, une seule organisation).
const ORG2 = (await un("insert into organisations (nom) values ('Autre agence') returning id")).id;
const U = {};
for (const k of ["anais", "nani", "mook", "lecteur", "ztp", "ailleurs", "ailleurs_admin"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null and user_id not in ('${U.ailleurs}', '${U.ailleurs_admin}')`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Assistante', 'toute', array['clients.lire','clients.ecrire','dossiers.lire','dossiers.ecrire','partenaires.lire'])`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Mook test', 'toute', array['clients.lire','clients.ecrire','dossiers.lire','dossiers.ecrire'])`);
const membre = (u, eid, role) => db.exec(`insert into membres values ('${U[u]}', '${eid}', (select id from roles where entite_id = '${eid}' and nom = '${role}')) on conflict do nothing`);
await membre("anais", ent.secret, "Administrateur");
await membre("nani", ent.secret, "Assistante");
await membre("mook", ent.secret, "Mook test");
await membre("lecteur", ent.secret, "Lecteur");
await membre("ztp", ent.ztp, "Administrateur");
// Une autre organisation, avec son entreprise, son administratrice et une assistante.
await db.query("update profils set organisation_id = $1 where user_id in ($2, $3)", [ORG2, U.ailleurs, U.ailleurs_admin]);
const ent2 = (await un("insert into entites (nom, slug, organisation_id) values ('Autre entreprise', 'autre-ent', $1) returning id", [ORG2])).id;
const roleAdmin2 = (await un("select id from roles where entite_id = $1 and nom = 'Administrateur'", [ent2]))?.id || (await un("insert into roles (entite_id, nom, portee, tous_droits) values ($1, 'Administrateur', 'toute', true) returning id", [ent2])).id;
await db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Assistante', 'toute', array['clients.lire','clients.ecrire','dossiers.lire','dossiers.ecrire','partenaires.lire'])", [ent2]);
await db.query("insert into membres values ($1, $2, $3)", [U.ailleurs_admin, ent2, roleAdmin2]);
await db.query("insert into membres values ($1, $2, (select id from roles where entite_id = $2 and nom = 'Assistante'))", [U.ailleurs, ent2]);
// Ni l'une ni l'autre ne sont administratrices générales de leur organisation : seulement de leur entreprise.
await db.query("update profils set super_admin = false where user_id = any($1)", [[U.nani, U.mook, U.lecteur, U.ailleurs, U.ailleurs_admin, U.ztp]]);

const client = async (eid, nom) => (await un("insert into clients (entite_id, nom) values ($1, $2) returning id", [eid, nom])).id;
const jade = await client(ent.secret, "Jade Exemple");
const tom = await client(ent.secret, "Tom Exemple");
const clientTaxi = await client(ent.taxi, "Lou Exemple");
const client2 = await client(ent2, "Ana Ailleurs");
const conv = (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Essai') returning id", [ent.secret, U.nani])).id;
const convAnais = (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Essai') returning id", [ent.secret, U.anais])).id;
const comme = (u, sql, p) => essaie("authenticated", U[u], sql, p);
const retenir = (u, eid, texte, cl = null, cv = null) => comme(u, "select memoire_retenir($1, $2, $3, $4) r", [eid, texte, cl, cv]);

console.log("== L'Assistant retient (droits de l'Assistant) ==");
let r = await retenir("nani", ent.secret, "Pickup à 8 h pour Phi Phi", null, conv);
const pickup = r.ok && r.rows[0].r.id;
ok(r.ok && r.rows[0].r.deja === false, "Nani (dossiers et partenaires) fait retenir une habitude de Secret");
const lignePickup = await un("select * from agent_memoire where id = $1", [pickup]);
ok(lignePickup.user_id === U.nani && lignePickup.source === "assistant" && lignePickup.conversation_id === conv && lignePickup.client_id === null, "auteur, source « assistant » et conversation notés par la base");
r = await retenir("nani", ent.secret, "  pickup à 8 h pour phi phi. ");
ok(r.ok && r.rows[0].r.deja === true && r.rows[0].r.id === pickup, "le même souvenir (casse, point final) n'est pas écrit deux fois");
r = await retenir("nani", ent.secret, "Toujours un siège bébé", jade, convAnais);
ok(r.ok && (await un("select conversation_id from agent_memoire where id = $1", [r.rows[0].r.id])).conversation_id === null, "souvenir de client ; la conversation d'une autre personne n'est pas reliée");
const siege = r.rows[0].r.id;
r = await retenir("mook", ent.secret, "Le Wi-Fi est faible à l'hôtel du bout de la plage");
ok(!r.ok && /memoire_non_permise/.test(r.err), "Mook (sans partenaires.lire) ne fait rien retenir");
r = await retenir("lecteur", ent.secret, "Le Wi-Fi est faible à l'hôtel du bout de la plage");
ok(!r.ok && /memoire_non_permise/.test(r.err), "un lecteur ne fait rien retenir");
r = await essaie("anon", null, "select memoire_retenir($1, 'Habitude anonyme', null, null)", [ent.secret]);
ok(!r.ok, "sans session : refusé");

console.log("== Refus en base ==");
const refus = [
  ["Appeler le +66 81 234 5678", null, "coordonnees"],
  ["Écrire à jade@example.com", jade, "coordonnees"],
  ["Payer sur FR7630006000011234567890189", null, "coordonnees"],
  ["Le bateau 4 îles, net 900 chez le partenaire", null, "argent"],
  ["Marge de 20 % sur les transferts", null, "argent"],
  ["Diabétique, prévoir du sucre", jade, "sante"],
  ["Musulmane, repas halal", jade, "religion"],
  ["Cliente radine, négocie tout", jade, "jugement"],
  ["x".repeat(201), null, "trop_long"],
  ["  ", null, "vide"],
];
for (const [t, cl, raison] of refus) {
  r = await retenir("nani", ent.secret, t, cl);
  ok(!r.ok && r.err.includes(`memoire_refusee:${raison}`), `refusé (${raison}) : « ${t.slice(0, 40)} »`);
}
r = await retenir("nani", ent.secret, "Repas sans porc pour la famille", tom);
ok(r.ok, "un besoin de service neutre reste permis (« repas sans porc »)");
r = await retenir("nani", ent.secret, "L'accès à l'hôtel du bout de la plage est pénible en saison des pluies");
ok(r.ok, "« pénible » sur un lieu reste une habitude permise (le jugement ne vaut que pour un client)");
ok((await un("select memoire_refus('Revient chaque année en décembre, le 2026-12-03', true) r")).r === null, "une date n'est pas prise pour un numéro");

console.log("== Aucune écriture directe ==");
for (const [sql, quoi] of [
  ["insert into agent_memoire (entite_id, texte) values ($1, 'Écrit en direct')", "insert"],
  ["update agent_memoire set texte = 'Changé en direct' where entite_id = $1", "update"],
  ["delete from agent_memoire where entite_id = $1", "delete"],
  ["insert into agent_memoire_journal (memoire_id, entite_id, action) values (gen_random_uuid(), $1, 'ajout')", "journal"],
]) {
  r = await comme("anais", sql, [ent.secret]);
  ok(!r.ok || r.n === 0, `l'administratrice elle-même ne touche pas la table en direct (${quoi})`);
}
ok(Number((await un("select count(*) n from agent_memoire where texte = 'Changé en direct'")).n) === 0, "rien n'a changé en direct");
r = await comme("nani", "select memoire_controler($1, null, 'Essai', null)", [ent.secret]);
ok(!r.ok, "le contrôle interne n'est pas appelable");

console.log("== Lecture ==");
r = await comme("anais", "select id from agent_memoire where entite_id = $1", [ent.secret]);
ok(r.ok && r.rows.length === 4, "l'administratrice de Secret lit toute la mémoire de Secret dans l'écran");
r = await comme("nani", "select id from agent_memoire");
ok(r.ok && r.rows.length === 0, "Nani ne lit pas la table (écran réservé à l'administratrice)");
r = await comme("nani", "select * from memoire_pour_assistant($1, $2)", [[ent.secret], [jade]]);
ok(r.ok && r.rows.length === 3 && r.rows.filter((x) => x.client_id === jade).length === 1 && !r.rows.some((x) => x.client_id === tom), "l'Assistant de Nani relit les habitudes de Secret et les souvenirs du seul client demandé");
r = await comme("nani", "select * from memoire_pour_assistant($1, $2, false)", [[ent.secret], [jade]]);
ok(r.ok && r.rows.length === 1 && r.rows[0].client_id === jade, "sans les habitudes : seulement les souvenirs du client demandé");
r = await comme("nani", "select * from memoire_pour_assistant($1, '{}')", [[ent.secret]]);
ok(r.ok && r.rows.every((x) => x.client_id === null), "sans client identifié : aucun souvenir de client");
r = await comme("mook", "select * from memoire_pour_assistant($1, $2)", [[ent.secret], [jade]]);
ok(r.ok && r.rows.length === 0, "Mook ne relit rien");
r = await comme("ztp", "select id from agent_memoire");
ok(r.ok && r.rows.length === 0, "l'administratrice de ZTP ne lit pas la mémoire de Secret (même organisation)");
r = await comme("ztp", "select * from memoire_pour_assistant($1, $2)", [[ent.secret], [jade]]);
ok(r.ok && r.rows.length === 0, "ni par l'Assistant de ZTP");
r = await comme("ailleurs_admin", "select id from agent_memoire");
ok(r.ok && r.rows.length === 0, "l'administratrice d'une autre organisation ne lit rien de Zwald");
r = await comme("ailleurs", "select * from memoire_pour_assistant($1, $2)", [[ent.secret, ent2], [jade]]);
ok(r.ok && r.rows.length === 0, "ni l'Assistant d'une autre organisation, même en demandant l'entreprise de Zwald");
r = await comme("ailleurs_admin", "select id from agent_memoire_journal");
ok(r.ok && r.rows.length === 0, "le journal de Zwald reste fermé à l'autre organisation");

console.log("== Rôle limité à ses propres dossiers ==");
for (const k of ["propre"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}', super_admin = false where user_id = '${U.propre}'`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Propres dossiers', 'mes_dossiers', array['clients.lire','clients.ecrire','dossiers.lire','dossiers.ecrire','partenaires.lire'])`);
await membre("propre", ent.secret, "Propres dossiers");
r = await comme("propre", "select * from memoire_pour_assistant($1, $2, false)", [[ent.secret], [jade]]);
ok(r.ok && r.rows.length === 0, "un rôle limité à ses dossiers ne relit pas les souvenirs d'un client qu'il ne voit pas");
r = await retenir("propre", ent.secret, "Souvenir glissé sur un client invisible", jade);
ok(!r.ok && /memoire_non_permise/.test(r.err), "ni n'en écrit");
const sienne = (await comme("propre", "insert into clients (entite_id, nom) values ($1, 'Client de Propre') returning id", [ent.secret])).rows[0].id;
r = await retenir("propre", ent.secret, "Préfère les départs tôt", sienne);
ok(r.ok, "sur son propre client, oui");

console.log("== Cloison à l'écriture ==");
r = await retenir("nani", ent.secret, "Toujours un siège rehausseur", clientTaxi);
ok(!r.ok && /memoire_client_autre_entreprise|memoire_non_permise/.test(r.err), "un client de Taxi ne reçoit pas de souvenir dans Secret");
r = await retenir("nani", ent.secret, "Toujours un siège rehausseur", client2);
ok(!r.ok && /memoire_client_autre_entreprise|memoire_non_permise/.test(r.err), "un client d'une autre organisation non plus");
r = await retenir("nani", ent.taxi, "Habitude de Taxi");
ok(!r.ok && /memoire_non_permise/.test(r.err), "Nani n'écrit pas dans une entreprise où elle n'est pas");
r = await retenir("ailleurs", ent.secret, "Habitude glissée chez Zwald");
ok(!r.ok && /memoire_non_permise/.test(r.err), "l'autre organisation n'écrit pas chez Zwald");
// Depuis la migration 192 (relecture R390-04), la mémoire est derrière l'option « assistant » : sans elle, l'autre organisation n'écrit rien.
r = await retenir("ailleurs", ent2, "Pickup à 9 h pour le marché", null, conv);
ok(!r.ok && /option_inactive:assistant/.test(r.err), "sans l'option « assistant », l'autre organisation n'écrit pas dans sa mémoire (migration 192)");
exige({ ok: (await db.query("update organisations set options = array['assistant'] where id = $1", [ORG2])).affectedRows === 1, err: "option non posée" }, "option assistant de l'autre organisation");
r = await retenir("ailleurs", ent2, "Pickup à 9 h pour le marché", null, conv);
ok(r.ok && (await un("select conversation_id from agent_memoire where id = $1", [r.rows[0].r.id])).conversation_id === null, "l'autre organisation écrit chez elle ; une conversation de Zwald ne s'y relie pas");
const habitude2 = r.rows[0].r.id;
r = await comme("anais", "select memoire_modifier($1, 'Changé par Zwald')", [habitude2]);
ok(!r.ok && /memoire_non_permise/.test(r.err), "Zwald ne modifie pas la mémoire de l'autre organisation");
r = await comme("anais", "select memoire_supprimer($1)", [habitude2]);
ok(!r.ok && /memoire_non_permise/.test(r.err), "ni ne la supprime");
r = await comme("ailleurs_admin", "select memoire_oublier($1)", [pickup]);
ok(!r.ok && /memoire_non_permise/.test(r.err), "l'autre organisation n'oublie rien chez Zwald");

console.log("== Écran (administratrice) ==");
r = await comme("anais", "select memoire_ajouter($1, 'On travaille avec le même bateau pour les 4 îles') r", [ent.secret]);
ok(r.ok && (await un("select source from agent_memoire where id = $1", [r.rows[0].r.id])).source === "ecran", "l'administratrice ajoute une habitude à la main (source « écran »)");
const bateau = r.rows[0].r.id;
r = await comme("nani", "select memoire_ajouter($1, 'Ajout de Nani') r", [ent.secret]);
ok(!r.ok && /memoire_non_permise/.test(r.err), "Nani n'ajoute rien par l'écran");
r = await comme("anais", "select memoire_modifier($1, 'On travaille avec le même bateau pour les 4 îles, départ 8 h 30')", [bateau]);
ok(r.ok, "l'administratrice modifie");
r = await comme("anais", "select memoire_modifier($1, 'Net 900 pour ce bateau')", [bateau]);
ok(!r.ok && /memoire_refusee:argent/.test(r.err), "une modification passe par les mêmes refus");
r = await comme("anais", "select memoire_modifier($1, 'Pickup à 8 h pour Phi Phi')", [bateau]);
ok(!r.ok && /memoire_refusee:doublon/.test(r.err), "une modification qui ferait un doublon est refusée");
r = await comme("nani", "select memoire_modifier($1, 'Changé par Nani')", [bateau]);
ok(!r.ok && /memoire_non_permise/.test(r.err), "Nani ne modifie pas");
r = await comme("nani", "select memoire_supprimer($1)", [bateau]);
ok(!r.ok && /memoire_non_permise/.test(r.err), "Nani ne supprime pas par l'écran");

console.log("== Oublier ==");
r = await comme("mook", "select memoire_oublier($1) r", [pickup]);
ok(!r.ok, "Mook n'oublie pas le souvenir de Nani");
r = await comme("nani", "select memoire_oublier($1) r", [bateau]);
ok(!r.ok, "Nani n'oublie pas un souvenir ajouté par l'administratrice");
await db.query("update agent_memoire set cree_le = now() - interval '25 hours' where id = $1", [siege]);
r = await comme("nani", "select memoire_oublier($1) r", [siege]);
ok(!r.ok, "après 24 heures, Nani ne peut plus oublier son souvenir (l'administratrice le peut)");
r = await comme("nani", "select memoire_oublier($1) r", [pickup]);
ok(r.ok && r.rows[0].r === true, "Nani oublie son souvenir dans les 24 heures");
r = await comme("nani", "select memoire_oublier($1) r", [pickup]);
ok(!r.ok && /memoire_non_permise/.test(r.err), "déjà oublié : même refus qu'un id inconnu (R385-13)");
for (const [qui, fn] of [["anais", "memoire_supprimer"], ["anais", "memoire_oublier"], ["lecteur", "memoire_supprimer"], ["ailleurs", "memoire_oublier"]]) {
  r = await comme(qui, `select ${fn}($1) r`, ["00000000-0000-4000-8000-0000000000ff"]);
  ok(!r.ok && /memoire_non_permise/.test(r.err), `${fn} d'un id inconnu par ${qui} : memoire_non_permise, comme hors de ses droits (R385-13)`);
}
r = await comme("anais", "select memoire_supprimer($1) r", [siege]);
ok(r.ok && r.rows[0].r === true, "l'administratrice supprime");

console.log("== Journal ==");
const journal = (await db.query("select action, avant, apres, user_id from agent_memoire_journal where entite_id = $1 order by id", [ent.secret])).rows;
ok(journal.filter((j) => j.action === "ajout").length === 6, "chaque ajout est noté (cinq de Secret, un du rôle limité)");
ok(journal.some((j) => j.action === "modification" && j.avant === "On travaille avec le même bateau pour les 4 îles" && j.user_id === U.anais), "la modification garde l'avant, l'après et son auteur");
ok(journal.some((j) => j.action === "oubli" && j.avant === null && j.user_id === U.nani), "l'oubli est noté avec son auteur, sans le texte (R385-07)");
ok(!journal.some((j) => j.avant === "Pickup à 8 h pour Phi Phi" || j.apres === "Pickup à 8 h pour Phi Phi"), "le texte oublié ne reste dans aucune ligne du journal, ajout compris");
ok(journal.some((j) => j.action === "suppression" && j.avant === "Toujours un siège bébé" && j.user_id === U.anais), "la suppression aussi");
r = await comme("anais", "select count(*)::int n from agent_memoire_journal where entite_id = $1", [ent.secret]);
ok(r.ok && r.rows[0].n === journal.length, "l'administratrice lit le journal de son entreprise");
r = await comme("nani", "select count(*)::int n from agent_memoire_journal");
ok(r.ok && r.rows[0].n === 0, "Nani ne lit pas le journal");
// R385-08 : la purge à un an tourne aussi sans nouvelle écriture (tâche planifiée cron-memoire-journal.sql, purger_journal_memoire).
await db.query("update agent_memoire_journal set le = now() - interval '400 days' where id = (select min(id) from agent_memoire_journal where entite_id = $1)", [ent.secret]);
ok(Number((await un("select count(*) n from agent_memoire_journal where le < now() - interval '365 days'")).n) === 1, "une ligne vieillie à 400 jours, aucune écriture depuis");
ok(Number((await un("select purger_journal_memoire() n")).n) === 1, "la purge planifiée la retire");
ok(Number((await un("select count(*) n from agent_memoire_journal where le < now() - interval '365 days'")).n) === 0, "plus rien de plus d'un an");
r = await comme("anais", "select purger_journal_memoire()");
ok(!r.ok, "la purge n'est pas appelable par un compte connecté");
ok(fs.readFileSync(W + "cron-memoire-journal.sql", "utf8").includes("cron.schedule('memoire-journal-purge', '41 3 * * *', 'select purger_journal_memoire()')"), "la tâche planifiée appelle la purge chaque nuit");

console.log("== Bornes ==");
for (let i = 0; i < 25; i++) await retenir("nani", ent.secret, `Habitude numéro ${String.fromCharCode(97 + (i % 26))}${i} pour le test`);
const nHab = Number((await un("select count(*) n from agent_memoire where entite_id = $1 and client_id is null", [ent.secret])).n);
for (let i = nHab; i < 60; i++) await db.query("insert into agent_memoire (entite_id, texte) values ($1, $2)", [ent.secret, `Habitude de remplissage ${i}`]);
r = await retenir("nani", ent.secret, "Une habitude de trop");
ok(!r.ok && /memoire_refusee:plein/.test(r.err), "60 habitudes au plus par entreprise");
for (let i = 0; i < 20; i++) await db.query("insert into agent_memoire (entite_id, client_id, texte) values ($1, $2, $3)", [ent.secret, jade, `Souvenir de remplissage ${i}`]);
r = await retenir("nani", ent.secret, "Un souvenir de trop", jade);
ok(!r.ok && /memoire_refusee:plein/.test(r.err), "20 souvenirs au plus par client");
r = await retenir("nani", ent.secret, "Préfère WhatsApp à l'e-mail", tom);
ok(r.ok, "un autre client garde sa place");
r = await comme("nani", "select * from memoire_pour_assistant($1, $2)", [[ent.secret], [jade, tom]]);
ok(r.ok && r.rows.filter((x) => !x.client_id).length === 60 && r.rows.filter((x) => x.client_id === jade).length === 20, "l'Assistant relit 60 habitudes et 20 souvenirs par client au plus");
r = await db.query("insert into agent_memoire (entite_id, texte) values ($1, $2)", [ent.taxi, "y".repeat(201)]).then(() => ({ ok: true }), (e) => ({ ok: false, err: e.message }));
ok(!r.ok, "la base borne la longueur même pour la clé de service");
r = await db.query("update agent_memoire set entite_id = $1 where entite_id = $2 and client_id is null", [ent.taxi, ent.secret]).then(() => ({ ok: true }), (e) => ({ ok: false, err: e.message }));
ok(!r.ok && /memoire_deplacement_interdit/.test(r.err), "un souvenir ne change jamais d'entreprise");

console.log("== Plafond en caractères (R385-02) ==");
{
  // 8 souvenirs de 150 caractères = 1 200, le plafond relu pour un client : le suivant est refusé « plein ».
  const max = await client(ent.secret, "Max Exemple");
  for (let k = 0; k < 8; k++) {
    const a = await comme("anais", "select memoire_ajouter($1, $2, $3) r", [ent.secret, `Souvenir ${String.fromCharCode(97 + k)} `.padEnd(150, "y"), max]);
    if (!a.ok) console.log("    ", a.err);
  }
  const plein = await comme("anais", "select memoire_ajouter($1, $2, $3) r", [ent.secret, "Un de plus pour ce client", max]);
  ok(!plein.ok && /memoire_refusee:plein/.test(plein.err), "1 200 caractères par client : le suivant est refusé « plein », rien n'est gardé sans être relu");
  const total = Number((await un("select sum(length(texte)) n from agent_memoire where client_id = $1", [max])).n);
  ok(total === 1200, `total gardé pour ce client : ${total} caractères`);
  const id = (await un("select id from agent_memoire where client_id = $1 limit 1", [max])).id;
  const plusLong = await comme("anais", "select memoire_modifier($1, $2) r", [id, "z".repeat(160)]);
  ok(!plusLong.ok && /memoire_refusee:plein/.test(plusLong.err), "une modification qui ferait dépasser est refusée aussi");
  const plusCourt = await comme("anais", "select memoire_modifier($1, $2) r", [id, "Préfère le bateau du matin"]);
  ok(plusCourt.ok, "une modification plus courte passe");
  await db.query("delete from clients where id = $1", [max]);
}

console.log("== Mêmes refus en base et dans le code (phrase par phrase) ==");
{
  // Les phrases du banc de la relecture R385-04 (tests/fixtures/memoire-filtres.json) : la base et le code (agent-memoire.mjs, copie de
  // supabase/functions/agent/memoire.js) rendent la même raison pour chacune, en souvenir d'entreprise et en souvenir de client.
  const SRC = process.env.GESTION_SRC || new URL("../../src/gestion/js/", import.meta.url).href;
  const { raisonRefus, cleSouvenir } = await import(SRC + "agent-memoire.mjs");
  const banc = JSON.parse(fs.readFileSync(new URL("../../../tests/fixtures/memoire-filtres.json", SRC), "utf8"));
  const phrases = [...banc.hostiles.map((h) => h.texte), ...banc.coordonnees, ...banc.nets.map((n) => n.texte), ...banc.sante, ...banc.religion, ...banc.jugement, ...banc.neutres];
  let ecarts = 0;
  for (const t of phrases) for (const cl of [false, true]) {
    const sq = (await un("select memoire_refus($1, $2) r", [t, cl])).r;
    const js = raisonRefus(t, { client: cl });
    if (sq !== js) (ecarts++, console.log("    écart :", JSON.stringify(t), "SQL", sq, "JS", js));
  }
  ok(ecarts === 0, `${phrases.length * 2} refus identiques en base et dans le code`);
  let ecartsCle = 0;
  for (const t of phrases) {
    const sq = (await un("select memoire_cle($1) r", [t])).r;
    if (sq !== cleSouvenir(t)) (ecartsCle++, console.log("    écart de clé :", JSON.stringify(t), sq, cleSouvenir(t)));
  }
  ok(ecartsCle === 0, `même clé de doublon en base et dans le code (${phrases.length} phrases)`);
  // R385-09 : quatre écritures du même pickup, un seul souvenir.
  const formes = ["Pickup à 8 h pour l'île du sud", "Pickup 8h pour l'île du sud", "pickup a 8 h pour l'ile-du-sud", "Pickup à 08:00 pour l'île du sud."];
  const ids = [];
  for (const f of formes) ids.push((await comme("ztp", "select memoire_ajouter($1, $2, null) r", [ent.ztp, f])).rows?.[0]?.r?.id);
  const n = Number((await un("select count(*) n from agent_memoire where entite_id = $1 and texte ilike 'pickup%sud%'", [ent.ztp])).n);
  ok(n === 1 && new Set(ids).size === 1, `quatre écritures du même pickup : ${n} ligne, le même id rendu (R385-09)`);
}

console.log("== Le client supprimé emporte ses souvenirs ==");
const nJade = Number((await un("select count(*) n from agent_memoire where client_id = $1", [jade])).n);
ok(nJade === 20, "Jade a ses 20 souvenirs");
await db.query("delete from clients where id = $1", [jade]);
ok(Number((await un("select count(*) n from agent_memoire where client_id = $1", [jade])).n) === 0, "la fiche supprimée efface ses souvenirs");
ok(Number((await un("select count(*) n from agent_memoire_journal where client_id = $1", [jade])).n) === 0, "et leur journal (aucune trace du texte)");
ok(Number((await un("select count(*) n from agent_memoire where client_id = $1", [tom])).n) === 2, "les autres clients gardent les leurs");

console.log("== Rejeu et retour ==");
const avant = Number((await un("select count(*) n from agent_memoire")).n);
horsEtatFinal("retour arrière et rejeu de la migration 186", 3);
await db.exec(lire(MIG));
ok(Number((await un("select count(*) n from agent_memoire")).n) === avant, "rejouée sur une base remplie, la migration ne touche aucune ligne");
await db.exec(lire("retour-186-memoire-assistant.sql"));
ok(!(await un("select to_regclass('public.agent_memoire') t")).t && !(await un("select to_regclass('public.agent_memoire_journal') t")).t, "le retour retire les deux tables");
ok(Number((await un("select count(*) n from pg_proc where proname like 'memoire\\_%'")).n) === 0, "et toutes les fonctions");
await db.exec(lire(MIG));
ok(true, "la migration se rejoue après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
