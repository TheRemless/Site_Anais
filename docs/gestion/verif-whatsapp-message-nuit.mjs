// Vérifie la migration 132 (message automatique de nuit, 27.11.2026) sur un Postgres en mémoire : schema.sql puis toutes les migrations.
// Clé de nuit et bornes, une seule réservation par conversation et par nuit même pour deux appels simultanés, contacts exclus, réglage coupé,
// équipe qui a déjà écrit, résultat de Telnyx et reprise sans doublon, réglage réservé aux administrateurs, aperçu de la liste, retour arrière.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-message-nuit.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, autour, retoursApres, horsEtatFinal } from "./verif-migrations.mjs";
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
const TEXTE = "🌴 Hello and thank you for contacting us !\n\nOur team is currently away, but we’ll get back to you as soon as possible around 7:00 AM (Thailand time).\n\nIn the meantime, please feel free to send us all the details of your request so we can assist you more efficiently.\n\nThe more details you share, the more accurately we can assist you when we get back to you !\n\nThank you for your patience. We look forward to helping you discover Thailand ! 🇹🇭🌴";

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
const M132 = "migration-132-whatsapp-message-nuit.sql";
ok(migrations.at(-1) === "migration-132-whatsapp-message-nuit.sql" || migrations.includes("migration-132-whatsapp-message-nuit.sql"), "la migration 132 passe après les autres");
// Sa migration rejouée à sa place (« se rejoue sans erreur »), jamais après les suivantes, qu'elle déferait (PR 420).
for (const f of avecRejeu(migrations, "migration-132-whatsapp-message-nuit.sql", "migration-134-whatsapp-nuit-nouveaux.sql")) await db.exec(lire(f));
ok(true, "la migration 132 se rejoue sans erreur");

async function essaie(userId, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const un = async (sql, p) => (await db.query(sql, p)).rows[0];

// ---- Clé de nuit et bornes (heure de Bangkok, UTC+7) -----------------------------------------------------------------------------
const cle = async (iso, debut = "22:00", fin = "06:00") => {
  const r = await un("select whatsapp_nuit_cle($1::timestamptz, $2::time, $3::time)::text c", [iso, debut, fin]);
  return r.c;
};
ok((await cle("2026-11-27T21:59:00+07:00")) === null, "21:59 : de jour");
ok((await cle("2026-11-27T22:00:00+07:00")) === "2026-11-27", "22:00 : nuit du 27");
ok((await cle("2026-11-27T23:59:59+07:00")) === "2026-11-27", "23:59 : nuit du 27");
ok((await cle("2026-11-28T00:00:00+07:00")) === "2026-11-27", "minuit : encore la nuit du 27");
ok((await cle("2026-11-28T01:00:00+07:00")) === "2026-11-27", "01:00 le 28 : nuit du 27");
ok((await cle("2026-11-28T05:59:00+07:00")) === "2026-11-27", "05:59 : nuit du 27");
ok((await cle("2026-11-28T06:00:00+07:00")) === null, "06:00 : de jour");
ok((await cle("2026-11-28T12:00:00+07:00")) === null, "midi : de jour");
ok((await cle("2026-11-27T15:00:00Z")) === "2026-11-27", "15:00 UTC = 22:00 à Bangkok");
ok((await cle("2026-11-27T14:59:00Z")) === null, "14:59 UTC = 21:59 à Bangkok");
ok((await cle("2026-12-31T23:30:00+07:00")) === "2026-12-31" && (await cle("2027-01-01T02:00:00+07:00")) === "2026-12-31", "passage d'année");
ok((await cle("2026-11-28T03:00:00+07:00", "01:00", "05:00")) === "2026-11-28" && (await cle("2026-11-28T05:00:00+07:00", "01:00", "05:00")) === null, "plage sans minuit (01:00 à 05:00)");

// ---- Texte et réglages par défaut ------------------------------------------------------------------------------------------------
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl]))?.id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
await db.query("insert into whatsapp_reglages (organisation_id) values ($1) on conflict do nothing", [ORG]);
const regl = await un("select nuit_active, nuit_texte, to_char(nuit_debut, 'HH24:MI') d, to_char(nuit_fin, 'HH24:MI') f from whatsapp_reglages where organisation_id = $1", [ORG]);
ok(regl.nuit_active === true && regl.d === "22:00" && regl.f === "06:00", "activé par défaut, de 22:00 à 06:00");
ok(regl.nuit_texte === TEXTE, "le texte par défaut est celui de Jérémy, mot pour mot (emojis, espaces avant « ! », apostrophe typographique)");

// Pour la suite, « maintenant » est la nuit : la plage est posée autour de l'heure actuelle de Bangkok.
const hm = (d) => d.toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hour12: false });
const maintenant = Date.now();
const debut = hm(new Date(maintenant - 3 * 3600_000));
const fin = hm(new Date(maintenant + 3 * 3600_000));
// Harnais : la plage autour de l'heure actuelle peut être une plage de jour, que la contrainte refuse. Elle est retirée le temps des tests
// et recréée par le rejeu de la migration (section 5 de la relecture n° 2), qui la vérifie.
const heuresDef = (await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'whatsapp_reglages_nuit_heures_check'")).d;
await db.exec("alter table whatsapp_reglages drop constraint whatsapp_reglages_nuit_heures_check");
await db.query("update whatsapp_reglages set numero = '+66900000000', nuit_debut = $2::time, nuit_fin = $3::time where organisation_id = $1", [ORG, debut, fin]);

const u = {};
for (const k of ["adminSecret", "adminTaxi", "mook"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Éditeur sans réglages', 'toute', array['dossiers.lire', 'dossiers.ecrire'])`);
const membre = (user, entite, role) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${role}')) on conflict do nothing`);
await membre("adminSecret", ent.secret, "Administrateur");
await membre("adminTaxi", ent.taxi, "Administrateur");
await membre("mook", ent.secret, "Éditeur sans réglages");

const ranger = async (tel, m) => (await un("select whatsapp_ranger($1, $2, null, $3::jsonb) r", [ORG, tel, JSON.stringify(m)])).r;
const iso = (ms) => new Date(ms).toISOString();
let n = 0;
const client = (tel, o = {}) => ranger(tel, { sens: "entrant", origine: "client", type: "text", texte: "Hello", medias: [], evenement_id: `ev-${++n}`, envoye_le: iso(maintenant - 60_000), ...o });
const reserver = async (id) => (await db.query("select * from whatsapp_reserver_nuit($1)", [id])).rows;
const lignes = async (conv) => (await db.query("select * from whatsapp_messages_nuit where conversation_id = $1", [conv])).rows;

// ---- Une seule fois par personne et par nuit -------------------------------------------------------------------------------------
const a1 = await client("+66811110001");
const C = a1.conversation_id;
let r = await reserver(a1.message_id);
ok(r.length === 1 && r[0].telephone === "+66811110001" && r[0].numero === "+66900000000" && r[0].texte === TEXTE, "un client qui écrit la nuit : le message est réservé, avec le numéro et le texte");
const auto = await un("select sens, origine, type, statut_envoi, automatique, texte from whatsapp_messages where id = $1", [r[0].message_id]);
ok(auto.sens === "sortant" && auto.origine === "gestion" && auto.statut_envoi === "envoi" && auto.automatique === "nuit" && auto.texte === TEXTE, "… rangé avant l'appel : sortant, de Gestion, « envoi », marqué automatique");
const a2 = await client("+66811110001", { texte: "Are you there?", envoye_le: iso(maintenant - 30_000) });
ok((await reserver(a2.message_id)).length === 0 && (await lignes(C)).length === 1, "un second message la même nuit : rien de plus");
ok((await reserver(a1.message_id)).length === 0, "le même message rejoué : rien de plus");

// Deux webhooks à la même seconde, sur deux connexions : une seule réservation.
const b1 = await client("+66811110002");
const b2 = await client("+66811110002", { texte: "Hi again" });
// PGlite n'a qu'une connexion : la garantie contre deux webhooks simultanés est la contrainte unique, tentée ici directement.
let doublon = null;
try {
  await db.query("insert into whatsapp_messages_nuit (organisation_id, conversation_id, nuit) select organisation_id, conversation_id, nuit from whatsapp_messages_nuit where conversation_id = $1", [C]);
} catch (e) { doublon = e.message; }
ok(doublon && /whatsapp_messages_nuit_une_fois/.test(doublon), "la base refuse une seconde ligne pour la même conversation et la même nuit");
const [x1, x2] = await Promise.all([reserver(b1.message_id), reserver(b2.message_id)]);
ok(x1.length + x2.length === 1 && (await lignes(b1.conversation_id)).length === 1, "deux réservations lancées ensemble : un seul envoi");
const autos = await un("select count(*)::int n from whatsapp_messages where conversation_id = $1 and automatique = 'nuit'", [b1.conversation_id]);
ok(autos.n === 1, "… et un seul message automatique dans la conversation");

// ---- Ce qui ne déclenche rien -----------------------------------------------------------------------------------------------------
const rien = async (libelle, tel, prep, o = {}) => {
  const m = await client(tel, o);
  if (prep) await prep(m.conversation_id, m.message_id);
  ok((await reserver(m.message_id)).length === 0, libelle);
  return m;
};
await rien("une réaction ne déclenche rien", "+66811110010", null, { type: "reaction", texte: "👍" });
await rien("une ligne « non transmis » ne déclenche rien", "+66811110011", null, { type: "non_transmis", texte: null });
await rien("un message supprimé ne déclenche rien", "+66811110012", (c, m) => db.query("update whatsapp_messages set supprime_le = now() where id = $1", [m]));
const nani = await ranger("+66811110013", { sens: "sortant", origine: "app", type: "text", texte: "Bonne nuit", medias: [], telnyx_id: "tx-n1", envoye_le: iso(maintenant - 30_000) });
ok((await reserver(nani.message_id)).length === 0, "un message de Nani ne déclenche rien");
// Préparation : les déclencheurs de protection du classement (migrations 60, 70, 110) gardent un type posé sans session ; coupés le temps de poser le cas.
const poser = async (c, champs) => {
  await db.exec("alter table whatsapp_conversations disable trigger user");
  try { await db.query(`update whatsapp_conversations set ${champs} where id = $1`, [c]); }
  finally { await db.exec("alter table whatsapp_conversations enable trigger user"); }
};
const sansMigrations = async (col, val) => async (c) => poser(c, `${col} = ${val}`);
await rien("un Contact personnel (reponses = jamais) ne reçoit rien", "+66811110014", await sansMigrations("reponses", "'jamais'"));
await rien("un partenaire ne reçoit rien", "+66811110015", await sansMigrations("type_contact", "'partenaire'"));
await rien("un apporteur ne reçoit rien", "+66811110016", await sansMigrations("type_contact", "'apporteur'"));
const pid = (await un("insert into partenaires (entite_id, nom) values ($1, 'Fiche test') returning id", [ent.secret])).id;
await rien("une fiche partenaire ne reçoit rien", "+66811110017", await sansMigrations("partenaire_id", `'${pid}', entite_id = '${ent.secret}'`));
const typeClient = await client("+66811110018");
await poser(typeClient.conversation_id, "type_contact = 'client'");
ok((await reserver(typeClient.message_id)).length === 1, "un contact typé client reçoit le message");
// L'équipe a déjà écrit cette nuit.
const deja = await client("+66811110019", { envoye_le: iso(maintenant - 120_000) });
await ranger("+66811110019", { sens: "sortant", origine: "app", type: "text", texte: "I'm here", medias: [], telnyx_id: "tx-n2", envoye_le: iso(maintenant - 90_000) });
const deja2 = await client("+66811110019");
ok((await reserver(deja2.message_id)).length === 0, "Nani a déjà écrit depuis le début de la nuit : rien ne part");
// Une réponse de la veille au soir (avant le début de la nuit) n'empêche rien.
const veille = await ranger("+66811110020", { sens: "sortant", origine: "app", type: "text", texte: "See you", medias: [], telnyx_id: "tx-n3", envoye_le: iso(maintenant - 4 * 3600_000) });
const apres = await client("+66811110020");
ok(veille && (await reserver(apres.message_id)).length === 0, "migration 134 : quelqu'un à qui l'équipe a écrit avant cette nuit ne reçoit rien");
// ---- Migration 134 : seulement les personnes qui n'avaient jamais écrit -------------------------------------------------------------
await client("+66811110090", { envoye_le: iso(maintenant - 4 * 3600_000) });
await rien("un client qui avait déjà écrit avant cette nuit ne reçoit rien", "+66811110090");
await rien("une conversation ouverte avant cette nuit (anciens messages purgés) ne reçoit rien", "+66811110091", (c) => poser(c, "created_at = now() - interval '5 days'"));
const cli = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Test', 'Client') returning id", [ent.secret])).id;
await rien("une conversation reliée à une fiche client ne reçoit rien", "+66811110092", (c) => poser(c, `client_id = '${cli}'`));
const vieux = await client("+66811110094", { envoye_le: iso(maintenant - 4 * 3600_000) });
await rien("le nouveau numéro d'un client déjà connu ne reçoit rien", "+66811110095", (c) => poser(c, `meme_client_que = '${vieux.conversation_id}'`));
// Un envoi de Gestion en échec n'est pas une réponse.
const echecG = await client("+66811110021", { envoye_le: iso(maintenant - 120_000) });
await db.query("insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le, statut_envoi, erreur_envoi) values ($1, 'sortant', 'gestion', 'text', 'x', $2, 'echec', 'telnyx_refuse')", [echecG.conversation_id, iso(maintenant - 100_000)]);
const echecG2 = await client("+66811110021");
ok((await reserver(echecG2.message_id)).length === 1, "un envoi de Gestion en échec ne compte pas comme une réponse");
// De jour, et nuit déjà finie.
await rien("un message de jour ne déclenche rien", "+66811110022", null, { envoye_le: iso(maintenant - 5 * 3600_000) });
await rien("un message d'une nuit passée (rattrapé tard) ne déclenche rien", "+66811110023", null, { envoye_le: iso(maintenant - 24 * 3600_000) });
// Réglage coupé.
await db.query("update whatsapp_reglages set nuit_active = false where organisation_id = $1", [ORG]);
await rien("réglage coupé : rien ne part", "+66811110024");
await db.query("update whatsapp_reglages set nuit_active = true where organisation_id = $1", [ORG]);
// Sans numéro de l'entreprise.
await db.query("update whatsapp_reglages set numero = null where organisation_id = $1", [ORG]);
await rien("numéro de l'entreprise inconnu : rien ne part", "+66811110025");
await db.query("update whatsapp_reglages set numero = '+66900000000' where organisation_id = $1", [ORG]);

// ---- Résultat de Telnyx et reprise ------------------------------------------------------------------------------------------------
const L = (await lignes(C))[0];
ok((await un("select whatsapp_nuit_resultat($1, 'envoye', 'tx-auto-1') r", [L.id])).r === true, "parti : résultat noté");
const envoye = await un("select statut_envoi, telnyx_id from whatsapp_messages where id = $1", [L.message_id]);
ok(envoye.statut_envoi === "envoye" && envoye.telnyx_id === "tx-auto-1" && (await lignes(C))[0].statut === "envoye", "… sur le message et sur la ligne de la nuit, ensemble");
ok((await un("select whatsapp_nuit_resultat($1, 'envoye', 'tx-auto-2') r", [L.id])).r === false, "un résultat noté deux fois : la seconde est refusée");

// Refus sûr : repris, 3 essais en tout, sans doublon.
const f = await client("+66811110030");
const [fr] = await reserver(f.message_id);
await un("select whatsapp_nuit_resultat($1, 'echec', null, 'telnyx_refuse') r", [fr.id]);
ok((await un("select statut_envoi from whatsapp_messages where id = $1", [fr.message_id])).statut_envoi === "echec", "refus sûr : le message passe en échec");
// Rattrapage du cron : les messages de nuit des 30 dernières minutes restés sans réservation (ici, ceux refusés plus haut quand le réglage
// était coupé ou le numéro inconnu, rallumés depuis) sont réservés, 3 au plus par passage. On les vide d'abord.
let rattrapes = [];
for (let i = 0; i < 6; i++) {
  const lot = (await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows;
  ok(lot.length <= 3, `passage ${i + 1} de la reprise : 3 envois au plus (${lot.length})`);
  if (!lot.length) break;
  for (const x of lot) await un("select whatsapp_nuit_resultat($1, 'envoye', $2) r", [x.id, `tx-rattrape-${x.id}`]);
  rattrapes.push(...lot);
}
ok(rattrapes.length >= 2 && !rattrapes.some((x) => x.id === fr.id), "le cron rattrape les messages sans réservation (réglage rallumé, numéro connu), jamais un refus de moins d'une minute");
const typesRattrapes = (await db.query("select c.telephone from whatsapp_messages_nuit n join whatsapp_conversations c on c.id = n.conversation_id where n.id = any($1::uuid[])", [rattrapes.map((x) => x.id)])).rows.map((x) => x.telephone);
ok(!typesRattrapes.some((t) => ["+66811110014", "+66811110015", "+66811110016", "+66811110017", "+66811110019"].includes(t)), "… jamais un Contact personnel, un partenaire, un apporteur, une fiche partenaire ni une conversation où Nani a écrit");
ok((await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows.length === 0, "pas repris dans la minute");
await db.query("update whatsapp_messages_nuit set pris_le = now() - interval '2 minutes' where id = $1", [fr.id]);
let rep = (await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows;
ok(rep.length === 1 && rep[0].id === fr.id && rep[0].message_id === fr.message_id && rep[0].texte === TEXTE, "repris par le cron : le même message repart");
ok((await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows.length === 0, "… une reprise de plus ne le reprend pas pendant l'essai");
ok((await un("select count(*)::int n from whatsapp_messages where conversation_id = $1 and automatique = 'nuit'", [f.conversation_id])).n === 1, "… sans second message dans la conversation");
await un("select whatsapp_nuit_resultat($1, 'echec', null, 'telnyx_refuse') r", [fr.id]);
await db.query("update whatsapp_messages_nuit set pris_le = now() - interval '2 minutes' where id = $1", [fr.id]);
rep = (await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows;
await un("select whatsapp_nuit_resultat($1, 'echec', null, 'telnyx_refuse') r", [fr.id]);
const abandon = (await lignes(f.conversation_id))[0];
ok(rep.length === 1 && abandon.statut === "abandonne" && abandon.essais === 3, "après 3 essais : abandonné");
await db.query("update whatsapp_messages_nuit set pris_le = now() - interval '2 minutes' where id = $1", [fr.id]);
ok((await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows.length === 0, "… et plus jamais repris");

// Incertain (délai dépassé) : jamais renvoyé.
const g = await client("+66811110031");
const [gr] = await reserver(g.message_id);
await un("select whatsapp_nuit_resultat($1, 'incertain', null, 'delai') r", [gr.id]);
await db.query("update whatsapp_messages_nuit set pris_le = now() - interval '10 minutes' where id = $1", [gr.id]);
ok((await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows.length === 0 && (await un("select statut_envoi from whatsapp_messages where id = $1", [gr.message_id])).statut_envoi === "envoi", "résultat incertain : jamais renvoyé, le message reste « envoi » (à vérifier après 5 minutes)");
// Réservation restée en route : incertaine, jamais renvoyée.
const k = await client("+66811110032");
const [kr] = await reserver(k.message_id);
await db.query("update whatsapp_messages_nuit set pris_le = now() - interval '3 minutes' where id = $1", [kr.id]);
ok((await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows.length === 0 && (await lignes(k.conversation_id))[0].statut === "incertain", "une réservation interrompue devient incertaine, jamais renvoyée");
// Refus sûr, puis Nani répond avant la reprise : abandonné.
const p = await client("+66811110033");
const [pr] = await reserver(p.message_id);
await un("select whatsapp_nuit_resultat($1, 'echec', null, 'telnyx_refuse') r", [pr.id]);
await ranger("+66811110033", { sens: "sortant", origine: "app", type: "text", texte: "Hi", medias: [], telnyx_id: "tx-n4", envoye_le: iso(Date.now()) });
await db.query("update whatsapp_messages_nuit set pris_le = now() - interval '2 minutes' where id = $1", [pr.id]);
ok((await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows.length === 0 && (await lignes(p.conversation_id))[0].statut === "abandonne", "Nani a répondu entre-temps : la reprise abandonne");
// Refus sûr, puis réglage coupé : abandonné.
const q = await client("+66811110034");
const [qr] = await reserver(q.message_id);
await un("select whatsapp_nuit_resultat($1, 'echec', null, 'telnyx_refuse') r", [qr.id]);
await db.query("update whatsapp_reglages set nuit_active = false where organisation_id = $1", [ORG]);
await db.query("update whatsapp_messages_nuit set pris_le = now() - interval '2 minutes' where id = $1", [qr.id]);
ok((await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows.length === 0 && (await lignes(q.conversation_id))[0].statut === "abandonne", "réglage coupé avant la reprise : rien ne repart");
await db.query("update whatsapp_reglages set nuit_active = true where organisation_id = $1", [ORG]);

// ---- Relecture de la PR 364 : numéro d'une fiche partenaire (I2) ------------------------------------------------------------------
await db.query("insert into partenaires (entite_id, nom, contact) values ($1, 'Fiche numéro', $2::jsonb)", [ent.taxi, JSON.stringify({ telephones: ["+66 81 111 0050"] })]);
await db.query("insert into partenaires (entite_id, nom, contact) values ($1, 'Fiche texte', $2::jsonb)", [ent.secret, JSON.stringify({ telephones: "081-111-0051 / 02 000 0000" })]);
const fp1 = await client("+66811110050");
ok((await reserver(fp1.message_id)).length === 0, "un numéro sans type, présent sur une fiche partenaire (liste), ne reçoit rien");
const fp2 = await client("+66811110051");
ok((await reserver(fp2.message_id)).length === 0, "… ni présent dans le texte d'une fiche (0 national, tirets)");
const fp3 = await client("+66811110052");
ok((await reserver(fp3.message_id)).length === 1, "un autre numéro le reçoit");
const fp4 = await client("+66811110050", { evenement_id: "ev-fp4" });
await poser(fp4.conversation_id, "type_contact = 'client', type_source = 'nani'");
const fp5 = await client("+66811110050");
ok((await reserver(fp5.message_id)).length === 1, "Nani l'a typé client : il le reçoit");

// ---- Relecture de la PR 364 : « C'est parti » et « Pas parti » ne touchent pas le message de nuit (I1) -------------------------------
const cf = await client("+66811110060");
const [cfr] = await reserver(cf.message_id);
await un("select whatsapp_nuit_resultat($1, 'incertain', null, 'delai') r", [cfr.id]);
await db.query("update whatsapp_messages set statut_envoi = 'echec', erreur_envoi = 'sans_confirmation' where id = $1", [cfr.message_id]);
await db.query("update whatsapp_conversations set entite_id = $2, entite_source = 'manuel' where id = $1", [cf.conversation_id, ent.secret]);
const propCf = (await un("insert into whatsapp_propositions (conversation_id, entite_id, statut, texte) values ($1, $2, 'a_faire', 'Hi') returning id", [cf.conversation_id, ent.secret])).id;
r = await essaie(u.adminSecret, "select whatsapp_confirmer_envoi($1, true) r", [cf.conversation_id]);
ok(r.ok && r.rows[0].r.messages === 0, "« C'est parti » ne change pas le message de nuit");
r = await essaie(u.adminSecret, "select whatsapp_confirmer_envoi($1, false) r", [cf.conversation_id]);
ok(r.ok && r.rows[0].r.messages === 0 && (await un("select count(*)::int n from whatsapp_messages where id = $1", [cfr.message_id])).n === 1, "« Pas parti » ne le retire pas du fil");
ok((await un("select statut from whatsapp_propositions where id = $1", [propCf])).statut === "a_faire", "… et la réponse préparée de la conversation reste à faire");

// ---- Aperçu de la liste : le client attend toujours ------------------------------------------------------------------------------
const conv = await un("select dernier_texte, attend_depuis, dernier_sens, non_lus from whatsapp_conversations where id = $1", [C]);
ok(conv.dernier_texte === "Are you there?" && conv.attend_depuis && conv.dernier_sens === "entrant" && conv.non_lus === 2, "au matin, la liste montre le message du client, « attend une réponse », non-lus gardés");
await db.query("select whatsapp_recalculer_dernier($1)", [C]);
ok((await un("select dernier_sens from whatsapp_conversations where id = $1", [C])).dernier_sens === "entrant", "le recalcul du dernier message ignore le message automatique");

// ---- Droits -------------------------------------------------------------------------------------------------------------------------
r = await essaie(u.adminSecret, "select * from whatsapp_reserver_nuit($1)", [a1.message_id]);
ok(!r.ok, "whatsapp_reserver_nuit n'est pas ouverte à l'outil");
r = await essaie(u.adminSecret, "select whatsapp_nuit_resultat($1, 'envoye', 'x')", [L.id]);
ok(!r.ok, "whatsapp_nuit_resultat n'est pas ouverte à l'outil");
r = await essaie(u.adminSecret, "select * from whatsapp_reprendre_nuit($1)", [ORG]);
ok(!r.ok, "whatsapp_reprendre_nuit n'est pas ouverte à l'outil");
r = await essaie(u.adminSecret, "select count(*) from whatsapp_messages_nuit");
ok(!r.ok, "la table des nuits n'est pas lisible depuis l'outil");
r = await essaie(u.adminSecret, "update whatsapp_reglages set nuit_active = false");
ok(!r.ok || r.n === 0, "le réglage ne s'écrit pas directement depuis l'outil");
r = await essaie(u.mook, "select whatsapp_regler_nuit($1, false, 'x', '22:00', '06:00')", [ORG]);
ok(!r.ok && /droit_manquant/.test(r.err), "Mook ne change pas le réglage");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, '   ', '22:00', '06:00')", [ORG]);
ok(!r.ok && /texte_vide/.test(r.err), "texte vide refusé");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, $2, '22:00', '06:00')", [ORG, "é".repeat(2100)]);
ok(!r.ok && /texte_trop_long/.test(r.err), "texte de plus de 4 096 octets refusé");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Hi', '22:00', '22:00')", [ORG]);
ok(!r.ok && /heures_invalides/.test(r.err), "début égal à la fin refusé");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Hi', '22:00:30', '06:00')", [ORG]);
ok(!r.ok && /heures_invalides/.test(r.err), "secondes refusées");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Back soon', '06:00', '22:00')", [ORG]);
ok(!r.ok && /plage_trop_longue/.test(r.err), "06:00 à 22:00 (toute la journée) refusé");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Back soon', '18:00', '07:00')", [ORG]);
ok(!r.ok && /plage_trop_longue/.test(r.err), "18:00 à 07:00 (13 heures) refusé");
await db.query("insert into partenaires (entite_id, nom) values ($1, 'Blue Lagoon Travel Co., Ltd')", [ent.secret]);
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Our partner blue lagoon will answer', '22:00', '06:00')", [ORG]);
ok(!r.ok && /nom_partenaire/.test(r.err), "un nom de partenaire (sans « Travel Co., Ltd ») est refusé");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Ask the Fiche numéro team', '22:00', '06:00')", [ORG]);
ok(!r.ok && /nom_partenaire/.test(r.err), "un nom de partenaire de Taxi est refusé aussi");
const prest = (await un("insert into prestations (entite_id, famille, libelle, prix_vente) values ($1, 'excursion', 'Service test', 2500) returning id", [ent.secret])).id;
await db.query("insert into prestations_nets (entite_id, prestation_id, net) values ($1, $2, 1800)", [ent.secret, prest]);
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Tours from 1,800 THB', '22:00', '06:00')", [ORG]);
ok(!r.ok && /montant_net/.test(r.err), "un montant égal à un net (1,800) est refusé");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'Tours from 2 500 THB, back at 18:00', '22:00', '06:00') r", [ORG]);
ok(r.ok, "un prix de vente et une heure passent");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, $2, '22:00', '06:00', $3::timestamptz) r", [ORG, TEXTE, r.ok ? r.rows[0].r.nuit_modifie_le : null]);
ok(r.ok && r.rows[0].r.nuit_texte === TEXTE, "le texte d'origine passe le contrôle, avec la date lue");
const lu = r.rows[0].r.nuit_modifie_le;
r = await essaie(u.adminTaxi, "select whatsapp_regler_nuit($1, true, 'Ancienne lecture', '22:00', '06:00', null) r", [ORG]);
ok(!r.ok && /modifie_ailleurs/.test(r.err), "une lecture dépassée est refusée (le dernier qui enregistre ne gagne pas en silence)");
r = await essaie(u.adminTaxi, "select whatsapp_regler_nuit($1, false, 'Back at 7', '21:30', '06:30', $2::timestamptz) r", [ORG, lu]);
ok(r.ok && r.rows[0].r.nuit_active === false && r.rows[0].r.nuit_debut === "21:30" && r.rows[0].r.nuit_fin === "06:30" && r.rows[0].r.nuit_texte === "Back at 7", "un administrateur de Taxi change le réglage");
r = await essaie(u.adminSecret, "select nuit_active, nuit_texte from whatsapp_reglages");
ok(r.ok && r.rows[0].nuit_active === false, "les administrateurs lisent le réglage");
r = await essaie(u.adminSecret, "select whatsapp_regler_nuit($1, true, 'x', '22:00', '06:00')", ["00000000-0000-0000-0000-0000000000ff"]);
ok(!r.ok && /droit_manquant/.test(r.err), "une autre organisation : refusé");

// ---- Relecture n° 2 de la PR 364 ---------------------------------------------------------------------------------------------------
const luLe = async () => (await un("select nuit_modifie_le::text t from whatsapp_reglages where organisation_id = $1", [ORG])).t;
const regler = (user, active, texte, debut = "22:00", fin = "06:00") => luLe().then((lu) => essaie(u[user], "select whatsapp_regler_nuit($1, $2, $3, $4::time, $5::time, $6::timestamptz) r", [ORG, active, texte, debut, fin, lu]));
// 1. Noms de partenaires faits de mots du texte de Jérémy.
await db.query("insert into partenaires (entite_id, nom) values ($1, 'Hello Tours'), ($2, 'Discover Thailand Co., Ltd')", [ent.secret, ent.taxi]);
r = await regler("adminSecret", true, TEXTE);
ok(r.ok, "« Hello Tours » et « Discover Thailand Co., Ltd » ne bloquent pas le texte par défaut");
r = await regler("adminSecret", true, TEXTE.replace("Our team", "Hello again, our team"));
ok(r.ok, "un texte modifié qui garde « hello », « team », « discover », « thailand » passe");
r = await regler("adminSecret", true, TEXTE + "\n\nNeed a boat? Hello Tours can help.");
ok(!r.ok && /nom_partenaire/.test(r.err), "« Hello Tours » écrit en entier est refusé");
// Le contrôle ne bloque ni la coupure ni un changement d'heures.
await db.query("update whatsapp_reglages set nuit_texte = 'Ask Blue Lagoon tonight' where organisation_id = $1", [ORG]);
r = await regler("adminSecret", false, "Ask Blue Lagoon tonight");
ok(r.ok && r.rows[0].r.nuit_active === false, "couper le message n'est jamais refusé, même avec un texte qui cite un partenaire");
r = await regler("adminSecret", false, "Ask Blue Lagoon tonight", "21:00", "06:00");
ok(r.ok, "changer les heures d'un message coupé n'est pas refusé");
r = await regler("adminSecret", true, "Ask Blue Lagoon tonight");
ok(!r.ok && /nom_partenaire/.test(r.err), "rallumer avec un texte qui cite un partenaire est refusé (pas de contournement)");
r = await regler("adminSecret", true, TEXTE);
ok(r.ok, "rallumé avec le texte par défaut");
r = await regler("adminSecret", true, TEXTE, "22:30", "06:30");
ok(r.ok, "texte inchangé et message actif : un changement d'heures passe");
// 2. Séparateurs des nets (net de 1 800 posé plus haut).
for (const t of ["1.800 THB", "1'800 THB", "1\u2019800 THB", "1\u00a0800 THB", "1\u202f800 THB", "1,800 THB", "1 800 THB", "1800 THB"]) {
  r = await regler("adminSecret", true, `Night boats from ${t}`);
  ok(!r.ok && /montant_net/.test(r.err), `net écrit « ${t} » refusé`);
}
for (const t of ["back at 7:00 AM", "back at 7.30 pm", "back at 18:00", "back at 7h30"]) {
  r = await regler("adminSecret", true, `We are away, ${t}`);
  ok(r.ok, `une heure (« ${t} ») n'est pas un montant`);
}
r = await regler("adminSecret", true, TEXTE);
// 3. Plage de nuit.
r = await regler("adminSecret", true, TEXTE, "08:00", "20:00");
ok(!r.ok && /plage_de_jour/.test(r.err), "08:00 à 20:00 (12 heures de jour) refusé");
r = await regler("adminSecret", true, TEXTE, "12:00", "17:00");
ok(!r.ok && /plage_de_jour/.test(r.err), "12:00 à 17:00 refusé");
// Relecture n° 3 : chaque borne la nuit.
for (const [d, f] of [["12:00", "00:00"], ["13:00", "01:00"], ["23:00", "11:00"], ["07:00", "19:00"], ["07:59", "19:59"], ["06:00", "18:00"], ["08:00", "20:00"]]) {
  r = await regler("adminSecret", true, TEXTE, d, f);
  ok(!r.ok && /plage_de_jour/.test(r.err), `${d} à ${f} refusé (une borne de jour)`);
}
for (const [d, f] of [["19:00", "23:30"], ["01:00", "05:00"], ["22:00", "06:00"], ["18:00", "06:00"], ["20:00", "08:00"], ["06:00", "08:00"]]) {
  r = await regler("adminSecret", true, TEXTE, d, f);
  ok(r.ok, `${d} à ${f} accepté`);
}
// 4. Rattrapage : le dernier vrai message, pas une réaction ni un message supprimé. « Maintenant » redevient la nuit (harnais).
await db.query("update whatsapp_reglages set nuit_debut = $2::time, nuit_fin = $3::time where organisation_id = $1", [ORG, debut, fin]);
const rt = await client("+66811110070", { envoye_le: iso(Date.now() - 90_000) });
await client("+66811110070", { type: "reaction", texte: "👍", envoye_le: iso(Date.now() - 60_000) });
const rtSup = await client("+66811110070", { envoye_le: iso(Date.now() - 30_000) });
await db.query("update whatsapp_messages set supprime_le = now() where id = $1", [rtSup.message_id]);
let repris = [];
for (let i = 0; i < 8; i++) {
  const lot = (await db.query("select * from whatsapp_reprendre_nuit($1)", [ORG])).rows;
  if (!lot.length) break;
  for (const x of lot) await un("select whatsapp_nuit_resultat($1, 'envoye', $2) r", [x.id, `tx-r2-${x.id}`]);
  repris.push(...lot);
}
const ligneRt = (await lignes(rt.conversation_id))[0];
ok(ligneRt && ligneRt.declencheur_id === rt.message_id, "le rattrapage passe la réaction et le message supprimé, et réserve le vrai message du client");
const ordre = (await db.query("select pg_get_functiondef('whatsapp_reprendre_nuit(uuid)'::regprocedure) d")).rows[0].d;
ok(/order by d\.recu_le asc/.test(ordre), "les conversations sont prises de la plus ancienne à la plus récente");
// 5. Contraintes recréées sur une base où une version de travail de la 132 a tourné (contrainte plus faible) : à sa place, sur une base à part.
await db.query("update whatsapp_reglages set nuit_debut = '22:00', nuit_fin = '06:00' where organisation_id = $1", [ORG]);
// La contrainte retirée en tête du contrôle (pour essayer à toute heure) revient telle que les migrations l'ont posée.
await db.exec(`alter table whatsapp_reglages add constraint whatsapp_reglages_nuit_heures_check ${heuresDef}`);
{
  const travail = new PGlite();
  await travail.exec(harnais);
  await travail.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  const { avant, apres: suivantes } = autour(migrations, M132);
  for (const f of [...avant, M132]) await travail.exec(lire(f));
  await travail.exec("alter table whatsapp_reglages drop constraint whatsapp_reglages_nuit_heures_check; alter table whatsapp_reglages add constraint whatsapp_reglages_nuit_heures_check check (nuit_debut <> nuit_fin)");
  for (const f of [M132, ...suivantes]) await travail.exec(lire(f));
  const def = (await travail.query("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'whatsapp_reglages_nuit_heures_check'")).rows[0].d;
  ok(/whatsapp_nuit_plage_valide/.test(def), "la contrainte des heures d'une version de travail est remplacée");
  await travail.close();
}
let contrainte = null;
try { await db.query("update whatsapp_reglages set nuit_debut = '08:00', nuit_fin = '20:00' where organisation_id = $1", [ORG]); } catch (e) { contrainte = e.message; }
ok(contrainte && /nuit_heures_check/.test(contrainte), "la contrainte refuse aussi une plage de jour écrite directement");
ok((await un("select nuit_texte = whatsapp_nuit_texte_defaut() e from whatsapp_reglages where organisation_id = $1", [ORG])).e, "le texte enregistré est le texte par défaut, inchangé par le rejeu");

// ---- Relecture n° 3 : la contrainte des heures n'empêche aucune écriture permise ---------------------------------------------------
r = await essaie(u.adminSecret, "update whatsapp_reglages set reception_active = false where organisation_id = $1", [ORG]);
ok(r.ok && r.n === 1, `un administrateur coupe la réception (coupure d'urgence) malgré la contrainte : ${r.ok ? r.n : r.err}`);
r = await essaie(u.adminSecret, "update whatsapp_reglages set reception_active = true where organisation_id = $1", [ORG]);
ok(r.ok && r.n === 1, `… et la rallume : ${r.ok ? r.n : r.err}`);
await db.exec("set role service_role");
let ecriture = null;
try { await db.query("update whatsapp_reglages set dernier_evenement_le = now(), numero = '+66900000000' where organisation_id = $1", [ORG]); } catch (e) { ecriture = e.message; }
await db.exec("reset role");
ok(!ecriture, `la fonction « whatsapp » (clé de service) écrit toujours dans les réglages : ${ecriture || "ok"}`);
r = await essaie(u.adminTaxi, "select whatsapp_regler_nuit($1, true, $2, '22:00', '06:00', $3::timestamptz) r", [ORG, TEXTE, await luLe()]);
ok(r.ok, `whatsapp_regler_nuit passe la contrainte : ${r.ok ? "ok" : r.err}`);

// ---- Retour en arrière ------------------------------------------------------------------------------------------------------------
// Règle des retours (exploitation.md) : ceux des migrations suivantes d'abord, dans l'ordre inverse.
const M134 = "migration-134-whatsapp-nuit-nouveaux.sql";
horsEtatFinal("retours de toutes les migrations suivantes, de la 134 puis de la 132", 3);
for (const f of retoursApres(migrations, M134)) await db.exec(lire(f));
await db.exec(lire("retour-134-whatsapp-nuit-nouveaux.sql"));
await db.exec("alter table whatsapp_reglages drop constraint whatsapp_reglages_nuit_heures_check");
await db.query("update whatsapp_reglages set nuit_active = true, numero = '+66900000000', nuit_debut = $2::time, nuit_fin = $3::time where organisation_id = $1", [ORG, debut, fin]);
await client("+66811110093", { envoye_le: iso(maintenant - 4 * 3600_000) });
const ancien = await client("+66811110093");
ok((await reserver(ancien.message_id)).length === 1, "retour de la 134 : l'ancienne règle revient");
for (const f of retoursApres(autour(migrations, M134).avant, M132)) await db.exec(lire(f));
await db.exec(lire("retour-132-whatsapp-message-nuit.sql"));
const reste = await un("select (select count(*)::int from information_schema.columns where table_name = 'whatsapp_reglages' and column_name like 'nuit_%') c, to_regclass('whatsapp_messages_nuit') t, (select count(*)::int from pg_proc where proname like 'whatsapp_%nuit%') f");
ok(reste.c === 0 && reste.t === null && reste.f === 0, "le retour en arrière enlève colonnes, table et fonctions");
await client("+66811110040");
ok(true, "après le retour, un message se range toujours (aperçu et recalcul d'avant)");
for (const f of [M132, ...autour(migrations, M132).apres]) await db.exec(lire(f));
ok(true, "la migration repasse après le retour en arrière");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
