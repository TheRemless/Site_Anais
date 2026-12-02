// Prouve l'export et la restauration d'UNE organisation (lot L14) sur Postgres en mémoire (PGlite), jamais sur une vraie base : deux organisations,
// export de la seconde, restauration sur une base neuve, puis dans une base qui contient déjà la première, restée identique.
// Passe aussi sur toutes les migrations du dépôt : une table nouvelle sans organisation connue le fait échouer.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/sauvegarde/verif-organisation.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-organisation.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
const W = process.env.GESTION_SQL || fileURLToPath(new URL("../", import.meta.url));
// Le chargeur partagé des migrations, lu dans le dossier des migrations : ce contrôle tourne seul (gestion-organisation.yml), copié à plat
// avec les autres (ci.yml) ou depuis docs/gestion/sauvegarde/.
const { migrations: migrationsDuDepot } = await import(pathToFileURL(W + "verif-migrations.mjs").href);
const { exporterOrganisation, verifierOrganisation, sqlDeRestaurationOrganisation, copiePourLeClient } = await import(pathToFileURL(`${W}sauvegarde/organisation-lib.mjs`));
const { chiffrer, dechiffrer, serialiser, deserialiser } = await import(pathToFileURL(`${W}sauvegarde/sauvegarde-lib.mjs`));
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
// Comme Supabase : `confirmed_at` et `identities.email` sont des colonnes calculées, qu'un insert ne peut pas remplir.
const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, encrypted_password text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb,
  email_confirmed_at timestamptz, confirmed_at timestamptz generated always as (email_confirmed_at) stored);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade, identity_data jsonb, email text generated always as (identity_data->>'email') stored);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
async function base() {
  const db = new PGlite();
  await db.exec(harnais);
  await db.exec(fs.readFileSync(W + "schema.sql", "utf8").replace("create extension if not exists pgcrypto;", ""));
  const migs = migrationsDuDepot();
  for (const f of migs) await db.exec(fs.readFileSync(W + f, "utf8"));
  return db;
}
const requeteDe = (db) => async (sql) => (await db.query(sql)).rows;
// Le script SQL commence par une commande psql (arrêt à la première erreur) que PGlite ne connaît pas.
const executer = async (db, sql) => {
  try { await db.exec(sql.replace(/^\\set .*$/m, "")); return null; }
  catch (e) { await db.exec("rollback").catch(() => {}); return e.message; }
};
// Empreinte de toutes les lignes de la base (toutes les tables, tous les clients).
async function photo(db) {
  const tables = (await db.query("select table_schema s, table_name t from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('public', 'auth', 'storage') order by 1, 2")).rows;
  const p = {};
  for (const { s, t } of tables) p[`${s}.${t}`] = (await db.query(`select to_jsonb(x)::text j from "${s}"."${t}" x`)).rows.map((r) => r.j).sort();
  return p;
}

// Un client complet : deux entreprises, un compte, un dossier avec devis, paiement, réservation, pièce jointe, WhatsApp et journal.
async function client(db, n) {
  const u = (x) => `00000000-0000-4000-8000-${String(n).padStart(2, "0")}${String(x).padStart(10, "0")}`;
  const [O, E1, E2, A, CL, D, DOC, R, P, C, PA, CONV, MSG, ROLE] = Array.from({ length: 14 }, (_, i) => u(i + 1));
  await db.exec(`
    set session_replication_role = replica;
    insert into organisations (id, nom) values ('${O}', 'Agence ${n}');
    insert into entites (id, slug, nom, organisation_id) values ('${E1}', 'une-${n}', 'Entreprise une ${n}', '${O}'), ('${E2}', 'deux-${n}', 'Entreprise deux ${n}', '${O}');
    insert into auth.users (id, email, encrypted_password) values ('${A}', 'admin${n}@test.local', '$2a$10$hache${n}');
    insert into auth.identities (user_id, identity_data) values ('${A}', '{"email":"admin${n}@test.local"}');
    insert into profils (user_id, email, super_admin, organisation_id) values ('${A}', 'admin${n}@test.local', true, '${O}');
    insert into roles (id, entite_id, nom) values ('${ROLE}', '${E1}', 'Lecteur ${n}');
    insert into membres (user_id, entite_id, role_id) values ('${A}', '${E1}', '${ROLE}');
    insert into reglages (entite_id, valeur) values ('${E1}', '{"devise":"EUR"}');
    insert into clients (id, entite_id, nom) values ('${CL}', '${E1}', 'Client ${n} « $gso$ »');
    insert into dossiers (id, entite_id, ref, client_id, responsable_id) values ('${D}', '${E1}', 'D${n}', '${CL}', '${A}');
    insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ('${DOC}', '${E1}', '${D}', 'devis', '2026-10-01', '{"lignes":[{"unite":1000.5}]}');
    insert into paiements (entite_id, dossier_id, date, montant) values ('${E1}', '${D}', '2026-10-02', 100.25);
    insert into partenaires (id, entite_id, nom) values ('${P}', '${E2}', 'Partenaire ${n}');
    insert into reservations (id, entite_id, dossier_id, libelle) values ('${R}', '${E1}', '${D}', 'Course ${n}');
    insert into rappels_h1_envois (reservation_id, debut) values ('${R}', '2026-10-03T08:00:00Z');
    insert into pieces_jointes (id, entite_id, dossier_id, nom, chemin, taille) values ('${PA}', '${E1}', '${D}', 'passeport.pdf', '${E1}/${D}/passeport.pdf', 1234), ('${u(30)}', '${E1}', '${D}', 'perdu.pdf', '${E1}/${D}/perdu.pdf', 10);
    insert into storage.objects (bucket_id, name, metadata) values ('pieces', '${E1}/${D}/passeport.pdf', '{"size":1234}'), ('whatsapp', '${O}/${CONV}/${MSG}-1.jpg', '{"size":99}');
    insert into abonnements_push (user_id, endpoint, p256dh, auth) values ('${A}', 'https://push.test/${n}', 'p', 'a');
    insert into agent_conversations (id, entite_id, user_id) values ('${C}', '${E1}', '${A}');
    insert into agent_messages (conversation_id, role, contenu) values ('${C}', 'user', '"bonjour"');
    insert into whatsapp_conversations (id, organisation_id, telephone) values ('${CONV}', '${O}', '+4179000000${n}');
    insert into whatsapp_messages (id, conversation_id, sens, origine, type, texte, envoye_le) values ('${MSG}', '${CONV}', 'entrant', 'client', 'text', 'salut', now());
    insert into whatsapp_propositions (conversation_id, message_id, texte) values ('${CONV}', '${MSG}', 'réponse');
    insert into journal (entite_id, table_name, action) values ('${E1}', 'clients', 'insert');
    insert into journal (organisation_id, table_name, action, user_id) values ('${O}', 'comptes', 'insert', '${A}');
    insert into assistant_journal (user_id, usage, statut) values ('${A}', 'agent', 'ok');
    insert into whatsapp_evenements (id, type, brut) values ('sans-organisation-${n}', 'message.received', '{}');
    set session_replication_role = origin;
  `);
  return { O, E1, E2, A, CL, D, C };
}

console.log("== Base de deux clients ==");
const origine = await base();
let a, b;
try {
  a = await client(origine, 1);
  b = await client(origine, 2);
} catch (e) {
  console.log("  ECHEC: données d'essai refusées par le schéma :", e.message);
  process.exit(1);
}
const requete = requeteDe(origine);
const avant = await photo(origine);

console.log("== Export du client 2 ==");
const e = await exporterOrganisation(requete, b.O, { projet: "essai", maintenant: new Date("2026-11-29T03:00:00Z") });
const dump = JSON.stringify(e.tables);
ok(e.manifest.evenements_sans_organisation.length === 2 && e.tables["public.whatsapp_evenements"].length === 0, "les événements WhatsApp sans organisation sont listés, pas exportés");
ok(verifierOrganisation(e).length === 0, `${e.manifest.total_lignes} lignes dans ${Object.keys(e.tables).length} tables, manifeste vérifié`);
ok(![a.O, a.E1, a.E2, a.A, a.D, "admin1@test.local", "Client 1"].some((x) => dump.includes(x)), "aucune donnée du client 1 dans l'export");
for (const t of ["organisations", "profils", "clients", "dossiers", "documents", "paiements", "reservations", "rappels_h1_envois", "pieces_jointes", "abonnements_push", "agent_messages", "whatsapp_messages", "whatsapp_propositions", "assistant_journal"]) ok(e.tables[`public.${t}`].length > 0, `public.${t} exportée`);
ok(e.tables["public.journal"].length === 2 && e.tables["auth.users"].length === 1 && e.tables["auth.identities"].length === 1, "journal (par entreprise et par organisation), compte et identité");
ok(e.manifest.fichiers.length === 2 && e.manifest.fichiers_absents_du_stockage.length === 1, "fichiers joints listés, la pièce sans fichier signalée");
ok(e.manifest.tables_plateforme.includes("public.sauvegarde_suivi") && !e.tables["public.assistant_budget"], "les tables de la plateforme restent dehors");
ok(e.manifest.references_coupees.length === 0, "aucune référence coupée");
ok(JSON.stringify(await photo(origine)) === JSON.stringify(avant), "l'export n'a rien écrit");
const copie = JSON.stringify(copiePourLeClient(e));
ok(!copie.includes("$2a$10$") && !copie.includes("p256dh") && !copie.includes("assistant_journal") && copie.includes("Client 2"), "la copie à remettre n'a ni mot de passe haché, ni clé de notification, ni coût de l'IA");
const globale = await import(pathToFileURL(`${W}sauvegarde/sauvegarde-lib.mjs`));
ok(globale.verifier(e).length > 0, "la restauration globale (qui vide les tables) refuse l'export d'une organisation");
const relu = deserialiser(dechiffrer(chiffrer(serialiser(e), "phrase"), "phrase"));
const sql = sqlDeRestaurationOrganisation(relu);
ok(!/\b(truncate|delete from|drop |update public)/i.test(sql.split("\n").filter((l) => !l.startsWith("insert ")).join("\n")), "le script ne vide, n'efface ni ne modifie rien");

console.log("== Restauration sur une base neuve ==");
const neuve = await base();
const platAvant = await photo(neuve);
const err = await executer(neuve, sql);
ok(err === null, "le script s'exécute" + (err ? ` : ${err}` : ""));
const comparer = async (db, nom) => {
  const e2 = await exporterOrganisation(requeteDe(db), b.O);
  const norme = (l) => JSON.stringify(l.map((x) => JSON.stringify(x, Object.keys(x).sort())).sort());
  // Les fiches du stockage ne sont pas restaurées : elles reviennent avec les fichiers (fichiers.mjs).
  ok(e2.tables["storage.objects"].length === 0, `${nom} : aucune fiche de fichier sans contenu`);
  const differentes = Object.keys(e.tables).filter((t) => t !== "storage.objects" && norme(e.tables[t]) !== norme(e2.tables[t]));
  ok(differentes.length === 0, `${nom} : le client 2 est identique à l'origine${differentes.length ? `, sauf ${differentes.join(", ")}` : ""}`);
};
await comparer(neuve, "base neuve");
const platApres = await photo(neuve);
ok(Object.keys(platAvant).filter((t) => !e.tables[t]).every((t) => JSON.stringify(platAvant[t]) === JSON.stringify(platApres[t])), "les tables de la plateforme de la base neuve sont intactes");
const suivant = (await neuve.query("insert into journal (organisation_id, table_name, action) values ($1, 'x', 'insert') returning id", [b.O])).rows[0].id;
ok(Number(suivant) > Math.max(...e.tables["public.journal"].map((l) => l.id)), "la numérotation du journal repart après les lignes restaurées");
const deux = await executer(neuve, sql);
ok(/existe déjà/.test(deux || ""), "un second passage est refusé");

console.log("== Restauration à côté d'un autre client ==");
const partagee = await base();
await client(partagee, 1);
// Le journal du client 1 occupe aussi les numéros du client 2 : les lignes restaurées doivent en recevoir d'autres.
await partagee.exec(`insert into journal (id, organisation_id, table_name, action) overriding system value select g, '${a.O}', 'autre', 'insert' from generate_series(1, 40) g on conflict do nothing`);
const photoA = await photo(partagee);
const err2 = await executer(partagee, sql);
ok(err2 === null, "le script s'exécute" + (err2 ? ` : ${err2}` : ""));
const apres = await photo(partagee);
const perdues = Object.keys(photoA).filter((t) => { const s = new Set(apres[t]); return photoA[t].some((l) => !s.has(l)); });
ok(perdues.length === 0, `toutes les lignes du client 1 sont intactes${perdues.length ? `, sauf ${perdues.join(", ")}` : ""}`);
ok(Object.keys(photoA).every((t) => apres[t].length === photoA[t].length + (t === "storage.objects" ? 0 : e.tables[t]?.length || 0)), "seules les lignes du client 2 sont ajoutées");
const A2 = await exporterOrganisation(requeteDe(partagee), b.O);
ok(A2.tables["public.journal"].length === 2 && A2.tables["public.agent_messages"].length === 1, "journal et messages restaurés malgré des numéros déjà pris");

console.log("== Refus ==");
const refuse = async (db, motif, nom, org = b.O) => {
  let m = "";
  try { await exporterOrganisation(requeteDe(db), org); } catch (x) { m = x.message; }
  ok(motif.test(m), `${nom}${motif.test(m) ? "" : ` (reçu : ${m || "aucun refus"})`}`);
};
await refuse(origine, /aucune organisation/, "organisation inconnue", "00000000-0000-4000-8000-ffffffffffff");
await origine.exec(`set session_replication_role = replica; update taches set titre = titre; insert into taches (entite_id, titre, assignee_id) values ('${b.E1}', 'croisée', '${a.A}'); set session_replication_role = origin;`);
const coupee = await exporterOrganisation(requete, b.O);
ok(coupee.manifest.references_coupees.some((c) => c.table === "public.taches" && c.colonne === "assignee_id") && !JSON.stringify(coupee.tables).includes(a.A), "une référence facultative vers l'autre client est vidée et signalée");
await origine.exec(`set session_replication_role = replica; update dossiers set client_id = '${a.CL}' where id = '${b.D}'; set session_replication_role = origin;`);
await refuse(origine, /export refusé/, "une référence obligatoire vers l'autre client arrête l'export");
await neuve.exec("create table public.nouvelle_table (id int primary key)");
await refuse(neuve, /nouvelle_table/, "une table sans organisation connue arrête l'export");
const vieille = await base();
await vieille.exec("alter table clients drop column notes");
ok(/clients\.notes/.test((await executer(vieille, sql)) || "") && (await vieille.query("select count(*)::int n from organisations")).rows[0].n === 0, "un schéma trop ancien est refusé sans rien écrire");

const recente = await base();
await recente.exec("create or replace function migration_de_plus() returns int language sql as $$ select 1 $$");
ok(/n'est pas celui de l'export/.test((await executer(recente, sql)) || "") && (await recente.query("select count(*)::int n from organisations")).rows[0].n === 0, "un schéma plus récent que l'export est refusé sans rien écrire");
const forcee = await executer(recente, sqlDeRestaurationOrganisation(relu, { schemaDifferent: true }));
ok(forcee === null, "la demande expresse lève ce refus" + (forcee ? ` : ${forcee}` : ""));
console.log(echecs ? `\n${echecs} ÉCHEC(S)` : "\nTOUT EST BON");
process.exit(echecs ? 1 : 0);
