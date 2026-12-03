// Vérifie la migration 136 (brouillons WhatsApp partagés entre les appareils d'une personne) sur un Postgres en mémoire : schema.sql puis
// toutes les migrations. Étanchéité entre deux personnes de la même entreprise (lecture, écriture, effacement, appel direct), perte du droit
// de lire, brouillon vidé dans la transaction de l'envoi, proposition traitée qui emporte son brouillon, migration rejouée, retour en arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-brouillons.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal, avecRejeu, SANS_LISTES } from "./verif-migrations.mjs";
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
ok(migrations.includes("migration-136-whatsapp-brouillons.sql"), "la migration 136 passe avec les autres, sur une base vide");
for (const f of avecRejeu(migrations, "migration-136-whatsapp-brouillons.sql")) await db.exec(lire(f));
ok(true, "la migration 136 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, p = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const ent = {};
for (const sl of ["secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
const u = {};
for (const k of ["a", "b", "employe", "taxi"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Éditeur sans réglages', 'toute', array['dossiers.lire', 'dossiers.ecrire'])`);
const membre = (user, entite, role) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${role}')) on conflict do nothing`);
await membre("a", ent.secret, "Administrateur");
await membre("b", ent.secret, "Administrateur");
await membre("employe", ent.secret, "Éditeur sans réglages");
await membre("taxi", ent.taxi, "Administrateur");

const TEL = "+66800000002";
const r0 = await un("select whatsapp_ranger($1, $2, null, $3::jsonb) r", [ORG, TEL, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Hello", medias: [], envoye_le: new Date().toISOString() })]);
const CONV = r0.r.conversation_id;
await db.query("update whatsapp_conversations set entite_id = $1 where id = $2", [ent.secret, CONV]);
const P = (await un("insert into whatsapp_propositions (conversation_id, entite_id, statut, texte) values ($1, $2, 'a_faire', 'Hi!') returning id", [CONV, ent.secret])).id;
const garder = (qui, texte, prop = null, envoi = null) => essaie(qui, "select whatsapp_garder_brouillon($1, $2, $3, $4) r", [CONV, prop, texte, envoi]);

let r = await garder(u.a, "Bonjour, je regarde");
ok(r.ok && r.rows[0].r.maj_le, "A enregistre son brouillon, la base rend maj_le");
const premier = r.rows[0].r.maj_le;
r = await garder(u.a, "Bonjour, je regarde et je reviens");
ok(r.ok && r.rows[0].r.maj_le >= premier, "un second enregistrement remplace le premier (même ligne, maj_le plus récent)");
r = await essaie(u.a, "select texte from whatsapp_brouillons where conversation_id = $1", [CONV]);
ok(r.ok && r.rows.length === 1 && r.rows[0].texte === "Bonjour, je regarde et je reviens", "A relit son brouillon (une seule ligne)");
r = await garder(u.a, "Hi! Retouché", P);
ok(r.ok, "A enregistre une réponse préparée retouchée, à côté du message libre");
r = await essaie(u.a, "select count(*)::int n from whatsapp_brouillons where conversation_id = $1", [CONV]);
ok(r.rows[0].n === 2, "deux brouillons pour A : le libre et la réponse préparée");

// Étanchéité entre deux personnes de la même entreprise
r = await essaie(u.b, "select * from whatsapp_brouillons");
ok(r.ok && r.rows.length === 0, "B, administrateur de la même entreprise, ne voit aucun brouillon de A");
r = await garder(u.b, "Le mien");
ok(r.ok, "B a son propre brouillon sur la même conversation");
r = await essaie(u.a, "select texte from whatsapp_brouillons where proposition_id is null and conversation_id = $1", [CONV]);
ok(r.rows.length === 1 && r.rows[0].texte === "Bonjour, je regarde et je reviens", "le brouillon de B ne remplace pas celui de A");
r = await essaie(u.b, "delete from whatsapp_brouillons where user_id = $1", [u.a]);
ok(r.ok && r.n === 0, "B ne peut pas effacer le brouillon de A");
r = await essaie(u.b, "update whatsapp_brouillons set texte = 'pirate'");
ok(!r.ok || r.n === 0, "B ne peut pas modifier un brouillon par la table");
r = await essaie(u.b, "insert into whatsapp_brouillons (user_id, organisation_id, conversation_id, texte) values ($1, $2, $3, 'pirate')", [u.a, ORG, CONV]);
ok(!r.ok, "B ne peut pas écrire un brouillon au nom de A par la table (appel direct de l'API)");
r = await essaie(u.a, "insert into whatsapp_brouillons (user_id, organisation_id, conversation_id, texte) values ($1, $2, $3, 'direct')", [u.a, ORG, CONV]);
ok(!r.ok, "même pour soi, l'écriture passe par whatsapp_garder_brouillon (aucune insertion directe)");
r = await garder(u.employe, "texte");
ok(!r.ok && /droit_manquant/.test(r.err), "un employé qui ne lit pas WhatsApp ne peut pas enregistrer de brouillon");
r = await essaie(u.employe, "select * from whatsapp_brouillons");
ok(r.ok && r.rows.length === 0, "un employé sans droit ne lit aucun brouillon");
// Migration 63 : la boîte se lit en commun (administrateur de Taxi compris). Il peut donc avoir son brouillon, jamais lire ceux des autres.
r = await garder(u.taxi, "texte taxi");
ok(r.ok, "l'administrateur de Taxi lit la boîte commune (migration 63) : il a son propre brouillon");
r = await essaie(u.taxi, "select user_id from whatsapp_brouillons");
ok(r.ok && r.rows.length === 1 && r.rows[0].user_id === u.taxi, "il ne lit que le sien, ni celui de A ni celui de B");
await garder(u.taxi, "");
const autre = (await un("insert into whatsapp_propositions (conversation_id, entite_id, statut, texte) values ((select whatsapp_ranger($1, '+66800000003', null, $2::jsonb)->>'conversation_id')::uuid, $3, 'a_faire', 'x') returning id", [ORG, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "x", medias: [], envoye_le: new Date().toISOString() }), ent.secret])).id;
r = await garder(u.a, "texte", autre);
ok(!r.ok && /proposition_inconnue/.test(r.err), "une proposition d'une autre conversation est refusée");
r = await essaie(u.a, "select whatsapp_garder_brouillon($1, null, 'x')", ["99999999-9999-4999-8999-999999999999"]);
ok(!r.ok && /droit_manquant/.test(r.err), "une conversation inconnue est refusée sans dire si elle existe");
r = await essaie("", "select whatsapp_garder_brouillon($1, null, 'x')", [CONV]).catch((e) => ({ ok: false, err: e.message }));
ok(!r.ok, "sans session : refusé");

// R371-10 : une frappe plus ancienne que la version en base (appareil revenu en ligne) est refusée, la version gardée est rendue.
// L'appareil envoie l'âge de sa frappe (ms), mesuré sur sa seule horloge ; la base en tire l'heure sur la sienne (revue de code du 29.11).
const frappe = (qui, texte, ilYaMs, prop = null) => essaie(qui, "select whatsapp_garder_brouillon($1, $2, $3, null, $4::bigint) r", [CONV, prop, texte, ilYaMs]);
const min = (n) => n * 60000;
await garder(u.a, "");
r = await frappe(u.a, "Tapé sur la tablette", min(2));
ok(r.ok && !r.rows[0].r.refuse, "B (autre appareil de A, en ligne) : la version tapée il y a 2 min est gardée");
r = await frappe(u.a, "Tapé hors connexion sur le téléphone", min(10));
ok(r.ok && r.rows[0].r.refuse === "plus_recent" && r.rows[0].r.texte === "Tapé sur la tablette", "A revient en ligne avec une frappe de il y a 10 min : refusée, la version plus récente est rendue");
r = await essaie(u.a, "select texte from whatsapp_brouillons where proposition_id is null and conversation_id = $1", [CONV]);
ok(r.rows[0].texte === "Tapé sur la tablette", "la base garde la plus récente");
r = await frappe(u.a, "", min(10));
ok(r.ok && r.rows[0].r.refuse === "plus_recent", "un effacement tapé avant la version en base est refusé aussi");
r = await frappe(u.a, "Plus tard sur le téléphone", min(1));
ok(r.ok && !r.rows[0].r.refuse, "une frappe plus récente passe");
// L'heure de l'appareil n'entre plus : un téléphone qui retarde de 5 min et vient de taper envoie un âge de 0, il passe (avant : refusé 5 min).
r = await frappe(u.a, "Téléphone dont l'horloge retarde, frappe à l'instant", 0);
ok(r.ok && !r.rows[0].r.refuse, "horloge de l'appareil en retard : la frappe faite à l'instant passe");
r = await frappe(u.a, "Âge négatif", -3600e3);
const futur = await un("select frappe_le <= now() + interval '1 second' ok from whatsapp_brouillons where user_id = $1 and proposition_id is null and conversation_id = $2", [u.a, CONV]);
ok(r.ok && futur.ok, "un âge négatif compte pour zéro : il ne verrouille pas le brouillon");
r = await frappe(u.a, "Puis de nouveau la tablette", 0);
ok(r.ok && !r.rows[0].r.refuse, "après lui, une frappe faite maintenant passe encore");
r = await garder(u.a, "Bonjour, je regarde et je reviens");
ok(r.ok && !r.rows[0].r.refuse, "sans heure de frappe (ancienne version de l'écran) : maintenant");

// Perte du droit de lire : les brouillons deviennent invisibles
await db.query("update membres set role_id = (select id from roles where entite_id = $1 and nom = 'Éditeur sans réglages') where user_id = $2 and entite_id = $1", [ent.secret, u.b]);
r = await essaie(u.b, "select * from whatsapp_brouillons");
ok(r.ok && r.rows.length === 0, "B a perdu le droit de lire la boîte : son brouillon ne se lit plus");
await db.query("update membres set role_id = (select id from roles where entite_id = $1 and nom = 'Administrateur') where user_id = $2 and entite_id = $1", [ent.secret, u.b]);

// Texte vide : effacé
r = await garder(u.b, "   ");
ok(r.ok && r.rows[0].r.efface === true, "un texte vide efface le brouillon");
r = await essaie(u.b, "select count(*)::int n from whatsapp_brouillons");
ok(r.rows[0].n === 0, "B n'a plus de brouillon");

// Vidé dans la transaction de l'envoi, pour l'auteur seulement, et seulement le brouillon de ce qui part (R371-11)
await garder(u.b, "Le mien encore");
await garder(u.a, "Mon message libre");
await garder(u.a, "Hi! Retouchée avant le message libre", P);
const E1 = "11111111-1111-4111-8111-111111111111";
const message = (texte) => JSON.stringify({ sens: "sortant", origine: "gestion", type: "text", texte, medias: [], envoye_le: new Date().toISOString(), statut_envoi: "envoi" });
const env = await un("select whatsapp_ranger_envoi($1, $2, $3::jsonb, $4::uuid, $5::uuid) r", [ORG, TEL, message("Bonjour, je regarde et je reviens"), E1, u.a]);
ok(env.r.nouveau === true, "l'envoi de A est rangé");
const restants = await db.query("select user_id, proposition_id from whatsapp_brouillons where conversation_id = $1", [CONV]);
ok(!restants.rows.some((x) => x.user_id === u.a && x.proposition_id === null), "le message libre de A est vidé dans la même transaction");
ok(restants.rows.some((x) => x.user_id === u.a && x.proposition_id === P), "la réponse préparée retouchée de A reste (R371-11)");
ok(restants.rows.some((x) => x.user_id === u.b), "le brouillon de B reste");
await garder(u.a, "Un autre message libre");
const envP = await un("select whatsapp_ranger_envoi($1, $2, $3::jsonb, $4::uuid, $5::uuid, $6::uuid) r", [ORG, TEL, message("Hi! Retouchée avant le message libre"), "44444444-4444-4444-8444-444444444444", u.a, P]);
ok(envP.r.nouveau === true, "la réponse préparée part");
const apresP = await db.query("select proposition_id from whatsapp_brouillons where conversation_id = $1 and user_id = $2", [CONV, u.a]);
ok(apresP.rows.length === 1 && apresP.rows[0].proposition_id === null, "seul son brouillon part : le message libre en cours reste");
await garder(u.a, "", null);
const env2 = await un("select whatsapp_ranger_envoi($1, $2, $3::jsonb, $4::uuid, $5::uuid) r", [ORG, TEL, message("Bonjour, je regarde et je reviens"), E1, u.a]);
ok(env2.r.deja_recu === true, "même identifiant : « deja_recu », comme la 135");
let refuse = await essaie(u.a, "select whatsapp_ranger_envoi($1, $2, $3::jsonb, $4::uuid, $5::uuid)", [ORG, TEL, message("x"), "33333333-3333-4333-8333-333333333333", u.a]);
ok(!refuse.ok && /permission|denied/i.test(refuse.err), "une session ordinaire ne peut pas appeler whatsapp_ranger_envoi de la 136");

// Proposition traitée : son brouillon part, sur tous les appareils
await garder(u.a, "Hi! Retouché", P);
await db.query("update whatsapp_propositions set statut = 'envoi' where id = $1", [P]);
ok((await un("select count(*)::int n from whatsapp_brouillons where proposition_id = $1", [P])).n === 1, "« envoi » garde le brouillon (un refus sûr le rendra)");
await db.query("update whatsapp_propositions set statut = 'traitee' where id = $1", [P]);
ok((await un("select count(*)::int n from whatsapp_brouillons where proposition_id = $1", [P])).n === 0, "proposition traitée : son brouillon est effacé");

// Retour en arrière
horsEtatFinal("retour arrière et rejeu de la migration 136", 1);
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire("retour-136-whatsapp-brouillons.sql"));
const t = await un("select count(*)::int n from information_schema.tables where table_name = 'whatsapp_brouillons'");
const fn = await un("select count(*)::int n from pg_proc where proname in ('whatsapp_garder_brouillon', 'whatsapp_brouillons_suivre_proposition')");
const f4 = await un("select count(*)::int n from pg_proc where proname = 'whatsapp_ranger_envoi'");
ok(t.n === 0 && fn.n === 0 && f4.n === 1, "retour en arrière : table et fonctions retirées, whatsapp_ranger_envoi de la 135 garde");
await db.exec(lire("migration-136-whatsapp-brouillons.sql"));
ok(true, "la migration 136 repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
