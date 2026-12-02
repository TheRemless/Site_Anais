// Vérifie la migration 146 (droits WhatsApp par permission : lire, répondre, régler) sur un Postgres en mémoire. Reprise sans changement
// pour qui avait l'accès, personne d'autre ne gagne rien, et pour chaque politique et fonction touchée, la preuve qu'un employé sans droit
// ne lit ni n'écrit, y compris par appel direct de l'API. Migration rejouée, retour en arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-droits.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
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
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
ok(migrations.includes("migration-146-whatsapp-droits.sql"), "la migration 146 passe avec les autres, sur une base vide");
// Dans l'ordre des numéros : la base jusqu'à la 145, les rôles posés comme en production avant elle, la 146 (deux fois) et sa reprise, puis
// toutes les suivantes. Rejouée après elles, la 146 remettrait whatsapp_peut sans la garde d'option de la 162.
const M146 = "migration-146-whatsapp-droits.sql";
const { avant: AVANT146, apres: APRES146 } = autour(migrations, M146);
for (const f of AVANT146) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, p = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
const u = {};
for (const k of ["admin", "adminTaxi", "lecteur", "repondeur", "regleur", "employe", "ancienAdmin", "ztp"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
const role = (nom, perms, portee = "toute", e = ent.secret) => db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, $3, $4::text[])", [e, nom, portee, `{${perms.join(",")}}`]);
await role("Lecture WhatsApp", ["dossiers.lire", "whatsapp.lire"]);
await role("Réponse WhatsApp", ["dossiers.lire", "whatsapp.lire", "whatsapp.repondre"]);
await role("Réglages WhatsApp", ["whatsapp.lire", "whatsapp.regler"]);
await role("Saisie", ["dossiers.lire", "dossiers.ecrire", "clients.lire"]);
const membre = (user, entite, r) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${r}')) on conflict do nothing`);
await membre("admin", ent.secret, "Administrateur");
await membre("adminTaxi", ent.taxi, "Administrateur");
await membre("lecteur", ent.secret, "Lecture WhatsApp");
await membre("repondeur", ent.secret, "Réponse WhatsApp");
await membre("regleur", ent.secret, "Réglages WhatsApp");
await membre("employe", ent.secret, "Saisie");
await membre("ztp", ent.ztp, "Administrateur");

// ---- Reprise : un ancien rôle « administrateur à la main » (reglages.ecrire, portée toute) de Secret reçoit les trois, rien d'autre ne bouge.
await role("Admin manuel", ["reglages.ecrire", "dossiers.lire"]);
await role("Réglages limités", ["reglages.ecrire", "dossiers.lire"], "mes_dossiers");
await role("Admin ZTP manuel", ["reglages.ecrire"], "toute", ent.ztp);
await membre("ancienAdmin", ent.secret, "Admin manuel");
// R371-01 : la requête de comptage de whatsapp.md (lecture seule, jouée avant la mise en ligne) trouve ce rôle et lui seul.
const comptage = fs.readFileSync(W + "whatsapp.md", "utf8").match(/```sql\n(-- Lecture seule : rôles que la migration 146 complète[\s\S]*?)```/)[1];
const avantReprise = (await db.query(comptage)).rows;
ok(avantReprise.length === 1 && avantReprise[0].role === "Admin manuel" && Number(avantReprise[0].membres) === 1 && avantReprise[0].deja_repris === false, "comptage avant la mise en ligne : le seul rôle du troisième cas, un membre, pas encore repris");
await db.exec(lire(M146));
ok((await db.query(comptage)).rows.every((x) => x.deja_repris === true), "comptage après la 146 : tous repris");
// L'écran lit le catalogue (toutes_permissions) avec la session de la personne pour choisir sa règle (ceinture de R371-01).
const cat = await essaie(u.employe, "select toutes_permissions() t");
ok(cat.ok && cat.rows[0].t.includes("whatsapp.lire"), "le catalogue se lit avec une session ordinaire et connaît whatsapp.lire après la 146");
const perms = async (nom, e = ent.secret) => (await un("select permissions from roles where entite_id = $1 and nom = $2", [e, nom])).permissions;
const pm = await perms("Admin manuel");
ok(["whatsapp.lire", "whatsapp.repondre", "whatsapp.regler"].every((p) => pm.includes(p)), "reprise : l'administrateur « à la main » de Secret reçoit les trois droits");
ok(!(await perms("Réglages limités")).some((p) => p.startsWith("whatsapp.")), "un rôle à portée limitée n'en gagne aucun");
ok(!(await perms("Admin ZTP manuel", ent.ztp)).some((p) => p.startsWith("whatsapp.")), "ni un rôle d'une entreprise sans WhatsApp");
ok(!(await perms("Saisie")).some((p) => p.startsWith("whatsapp.")), "ni l'employé de saisie");
await db.exec(lire(M146));
ok((await perms("Admin manuel")).filter((p) => p === "whatsapp.lire").length === 1, "rejouée à sa place, la reprise n'ajoute rien deux fois");
for (const f of APRES146) await db.exec(lire(f));
ok(/option_active/.test((await un("select pg_get_functiondef(oid) d from pg_proc where proname = 'whatsapp_peut'")).d), `puis les suivantes, jusqu'à ${migrations.at(-1)} : whatsapp_peut porte la garde d'option de la 162`);

// ---- Données
const TEL = "+66800000006";
const entrant = (texte) => JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte, medias: [], envoye_le: new Date().toISOString() });
const CONV = (await un("select whatsapp_ranger($1, $2, null, $3::jsonb) r", [ORG, TEL, entrant("Hello, any boat tomorrow?")])).r.conversation_id;
await db.query("update whatsapp_conversations set entite_id = $1 where id = $2", [ent.secret, CONV]);
const TRI = (await un("select whatsapp_ranger($1, $2, null, $3::jsonb) r", [ORG, "+66800000007", entrant("Hi")])).r.conversation_id;
const P = (await un("insert into whatsapp_propositions (conversation_id, entite_id, statut, texte) values ($1, $2, 'a_faire', 'Hi!') returning id", [CONV, ent.secret])).id;
const lit = async (qui) => (await essaie(u[qui], "select id from whatsapp_conversations where id = $1", [CONV])).rows?.length === 1;
const msgs = async (qui) => (await essaie(u[qui], "select id from whatsapp_messages where conversation_id = $1", [CONV])).rows?.length || 0;
const rpc = (qui, sql, p = []) => essaie(u[qui], sql, p);

// ---- Lecture (RLS des conversations, messages, propositions, réglages ; whatsapp_rechercher)
for (const q of ["admin", "adminTaxi", "lecteur", "repondeur", "regleur", "ancienAdmin"]) ok(await lit(q), `${q} lit la conversation`);
ok(await msgs("lecteur") === 1, "le lecteur lit les messages");
ok(!(await lit("employe")) && (await msgs("employe")) === 0, "l'employé sans droit ne lit ni la conversation ni ses messages");
ok(!(await lit("ztp")), "l'administrateur de ZTP ne lit pas (point de jonction : slugs de la migration 58)");
let r = await rpc("employe", "select * from whatsapp_propositions");
ok(r.ok && r.rows.length === 0, "l'employé ne lit aucune réponse préparée");
r = await rpc("employe", "select * from whatsapp_reglages");
ok(r.ok && r.rows.length === 0, "ni les réglages");
r = await rpc("employe", "select * from whatsapp_rechercher('boat', 20)");
ok(r.ok && r.rows.length === 0, "whatsapp_rechercher ne rend rien à l'employé (appel direct)");
r = await rpc("lecteur", "select * from whatsapp_rechercher('boat', 20)");
ok(r.ok && r.rows.length === 1, "whatsapp_rechercher trouve pour le lecteur");

// ---- Écriture (whatsapp_peut_ecrire pour les fonctions d'envoi, propositions, rangement, épingle, notes, brouillons)
const peutEcrire = async (qui) => (await rpc(qui, "select whatsapp_peut_ecrire($1) r", [CONV])).rows?.[0]?.r === true;
ok(await peutEcrire("repondeur") && await peutEcrire("admin") && await peutEcrire("ancienAdmin"), "répondre : whatsapp_peut_ecrire vrai (envoi, préparation)");
ok(!(await peutEcrire("lecteur")) && !(await peutEcrire("regleur")) && !(await peutEcrire("employe")), "lire ou régler seuls ne permettent pas d'envoyer");
ok(!(await peutEcrire("adminTaxi")), "l'administrateur de Taxi n'écrit pas dans une conversation de Secret");
r = await rpc("lecteur", "update whatsapp_propositions set statut = 'ignoree' where id = $1", [P]);
ok(r.ok && r.n === 0, "le lecteur ne traite pas une réponse préparée (appel direct)");
r = await rpc("employe", "update whatsapp_propositions set statut = 'ignoree' where id = $1", [P]);
ok(r.ok && r.n === 0, "l'employé non plus");
r = await rpc("lecteur", "update whatsapp_conversations set entite_id = $1 where id = $2", [ent.taxi, CONV]);
ok(!r.ok || r.n === 0, "le lecteur ne range pas la conversation");
r = await rpc("lecteur", "select whatsapp_marquer($1, 'epingler', true)", [CONV]);
ok(!r.ok && /droit_manquant/.test(r.err), "le lecteur n'épingle pas (whatsapp_marquer)");
r = await rpc("repondeur", "select whatsapp_marquer($1, 'epingler', true)", [CONV]);
ok(r.ok, "qui répond épingle");
r = await rpc("lecteur", "insert into whatsapp_notes (organisation_id, conversation_id, texte) values ($1, $2, 'x')", [ORG, CONV]);
ok(!r.ok, "le lecteur n'écrit pas de note");
r = await rpc("repondeur", "insert into whatsapp_notes (organisation_id, conversation_id, texte) values ($1, $2, 'Note')", [ORG, CONV]);
ok(r.ok, "qui répond écrit une note");
r = await rpc("lecteur", "select id from whatsapp_notes");
ok(r.ok && r.rows.length === 1, "le lecteur lit la note");
r = await rpc("employe", "select id from whatsapp_notes");
ok(r.ok && r.rows.length === 0, "l'employé ne la lit pas");
r = await rpc("lecteur", "select whatsapp_garder_brouillon($1, null, 'brouillon')", [CONV]);
ok(r.ok, "un lecteur garde un brouillon (il lit la conversation)");
r = await rpc("employe", "select whatsapp_garder_brouillon($1, null, 'x')", [CONV]);
ok(!r.ok, "l'employé non");
r = await rpc("lecteur", "select whatsapp_confirmer_envoi($1, true)", [CONV]);
ok(!r.ok, "le lecteur ne confirme pas un envoi (appel direct)");
// ---- Réglages (régler)
r = await rpc("repondeur", "update whatsapp_reglages set reception_active = false where organisation_id = $1", [ORG]);
ok(r.ok && r.n === 0, "répondre ne suffit pas pour couper la réception");
r = await rpc("regleur", "update whatsapp_reglages set reception_active = false where organisation_id = $1", [ORG]);
ok(r.ok && r.n === 1, "régler coupe la réception");
await db.query("update whatsapp_reglages set reception_active = true where organisation_id = $1", [ORG]);
r = await rpc("repondeur", "select whatsapp_regler_nuit($1, true, 'Bonsoir, réponse demain matin.', '22:00', '07:00')", [ORG]);
ok(!r.ok && /droit_manquant/.test(r.err), "répondre ne règle pas le message de nuit");
r = await rpc("regleur", "select whatsapp_regler_nuit($1, true, 'Bonsoir, réponse demain matin.', '22:00', '07:00')", [ORG]);
ok(r.ok, "régler règle le message de nuit");
r = await rpc("repondeur", "select whatsapp_relancer_evenements()");
ok(r.ok && r.rows[0].whatsapp_relancer_evenements === 0, "répondre ne relance rien (aucune organisation réglable)");
r = await rpc("regleur", "select whatsapp_relancer_evenements()");
ok(r.ok, "régler relance");
// ---- Conversation à trier : lisible par qui lit, écrite par qui répond dans l'une des deux
ok((await rpc("lecteur", "select id from whatsapp_conversations where id = $1", [TRI])).rows.length === 1, "à trier : le lecteur la lit");
ok((await rpc("repondeur", "select whatsapp_peut_ecrire($1) r", [TRI])).rows[0].r === true, "à trier : qui répond dans Secret peut y écrire");
ok((await rpc("employe", "select whatsapp_peut_ecrire($1) r", [TRI])).rows[0].r === false, "à trier : l'employé non");
// ---- Les fonctions de droit ne s'appellent pas sans session, ni par anon
r = await essaie("", "select whatsapp_peut($1, 'whatsapp.lire') r", [ent.secret]);
ok(r.ok && r.rows[0].r === false, "sans session : aucun droit");
r = await rpc("admin", "select whatsapp_peut($1, 'reglages.ecrire') r", [ent.secret]);
ok(r.ok && r.rows[0].r === false, "whatsapp_peut ne répond que pour les trois droits WhatsApp");

// ---- Relecture de sécurité (29.11.2026) : un rôle « tous droits » à portée « mes dossiers » n'avait pas WhatsApp et ne l'a toujours pas ;
//      l'état de la réception (erreurs internes) demande de régler, pas seulement de lire.
u.tousLimite = (await un("insert into auth.users (email) values ('tous-limite@test') returning id")).id;
await db.query("insert into roles (entite_id, nom, portee, permissions, tous_droits) values ($1, 'Tous droits limité', 'mes_dossiers', '{}', true)", [ent.secret]);
await membre("tousLimite", ent.secret, "Tous droits limité");
ok(!(await lit("tousLimite")), "un rôle « tous droits » à portée « mes dossiers » ne gagne pas WhatsApp");
r = await rpc("tousLimite", "select whatsapp_peut_ecrire($1) r", [CONV]);
ok(r.ok && r.rows[0].r === false, "ni l'écriture");
r = await rpc("lecteur", "select whatsapp_etat_reception() r");
ok(r.ok && r.rows[0].r === null, "le lecteur ne voit pas l'état de la réception (erreurs internes)");
r = await rpc("regleur", "select whatsapp_etat_reception() r");
ok(r.ok && r.rows[0].r !== null, "qui règle le voit");

// ---- Retour en arrière : comme avant (administrateurs seulement)
horsEtatFinal("retour arrière et rejeu de la migration 146", 4);
// Les listes de la 245 recopient la règle de la boîte : leurs retours passent d'abord (ordre inverse des numéros, exploitation.md).
for (const f of ["retour-246-chemins-chauds.sql", "retour-245-droits-une-fois.sql"]) await db.exec(lire(f));
await db.exec(lire("retour-146-whatsapp-droits.sql"));
ok(await lit("admin") && await lit("ancienAdmin") && !(await lit("lecteur")) && !(await lit("employe")), "retour : seuls les administrateurs lisent, comme avant");
ok(!(await perms("Admin manuel")).some((p) => p.startsWith("whatsapp.")), "retour : les droits WhatsApp sont retirés des rôles");
r = await rpc("admin", "select whatsapp_regler_nuit($1, true, 'Bonsoir, réponse demain matin.', '22:00', '07:00')", [ORG]);
ok(r.ok || !/droit_manquant/.test(r.err), "retour : l'administrateur règle de nouveau le message de nuit (" + (r.err || "ok") + ")");
await db.exec(lire("migration-146-whatsapp-droits.sql"));
ok(await lit("ancienAdmin"), "la migration 146 repasse après le retour, l'ancien administrateur garde l'accès");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
