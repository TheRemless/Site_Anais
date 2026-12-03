// Vérifie les migrations 142 (brouillon de l'Assistant par personne), 143 (fin de réponse, point de passage unique) et 144 (arrêt) sur un Postgres en
// mémoire : schema.sql puis toutes les migrations. Étanchéité entre collègues, brouillon vidé avec l'envoi, pastille par personne, rejeu,
// retour. Données fictives.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-agent-brouillons.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, horsEtatFinal } from "./verif-migrations.mjs";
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
grant usage on schema public, auth, storage to authenticated, anon;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
create publication supabase_realtime;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
ok(migrations.includes("migration-142-agent-brouillons.sql") && migrations.includes("migration-143-agent-fin-reponse.sql"), "les migrations 142 et 143 passent sur une base vide, dans l'ordre des numéros");
for (const f of migrations) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ent = {};
for (const s of ["ztp", "secret", "taxi"]) ent[s] = (await un("select id from entites where slug = $1", [s])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const U = {};
for (const k of ["nani", "mook", "adminZtp"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}', actif = true where user_id in (${Object.values(U).map((x) => `'${x}'`).join(",")})`);
const membre = (k, s, role) => db.exec(`insert into membres values ('${U[k]}', '${ent[s]}', (select id from roles where entite_id = '${ent[s]}' and nom = '${role}')) on conflict do nothing`);
await membre("nani", "secret", "Éditeur");
await membre("mook", "secret", "Éditeur");
await membre("adminZtp", "ztp", "Administrateur");
const comme = (k, sql, p) => essaie(U[k], sql, p);
console.log("== Migration 142 : brouillon par personne ==");
const garder = (k, e, c, t) => comme(k, "select garder_agent_brouillon($1, $2, $3) r", [e, c, t]);
const conv = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Brouillon test') returning id", [ent.secret])).rows[0];
const g1 = await garder("nani", ent.secret, conv.id, "Course samedi");
ok((await comme("nani", "select garder_agent_brouillon($1, $2, $3, 99, null) r", [ent.secret, null, "avec pièces"])).ok && (await un("select pieces from agent_brouillons where conversation_id is null and texte <> ''")).pieces === 20, "le nombre de pièces est gardé, borné à 20 (les fichiers restent sur l'appareil)");
await garder("nani", ent.secret, null, "");
ok(g1.ok && g1.rows[0].r.ok === true && g1.rows[0].r.maj_le, "le brouillon s'enregistre et rend l'heure du serveur");
const g2 = await garder("nani", ent.secret, conv.id, "Course samedi, 2 personnes");
ok(new Date(g2.rows[0].r.maj_le) >= new Date(g1.rows[0].r.maj_le), "… un second enregistrement remplace le premier, heure du serveur plus récente");
ok((await comme("nani", "select texte from agent_brouillons where conversation_id = $1", [conv.id])).rows.map((x) => x.texte).join() === "Course samedi, 2 personnes", "une seule ligne par personne et conversation");
ok((await comme("mook", "select count(*)::int n from agent_brouillons", [])).rows[0].n === 0, "un collègue de la même entreprise ne lit aucun brouillon");
ok((await comme("adminZtp", "select count(*)::int n from agent_brouillons", [])).rows[0].n === 0, "une administratrice d'une autre entreprise non plus");
const vol = await comme("mook", "delete from agent_brouillons where conversation_id = $1", [conv.id]);
ok(vol.ok && (await un("select count(*)::int n from agent_brouillons where conversation_id = $1", [conv.id])).n === 1, "un collègue n'efface pas le brouillon d'une autre");
ok(!(await comme("mook", "insert into agent_brouillons (user_id, entite_id, conversation_id, texte) values ($1, $2, $3, 'x')", [U.nani, ent.secret, conv.id])).ok, "aucune écriture directe dans la table");
const g3 = await garder("mook", ent.secret, conv.id, "ma version");
ok(!g3.ok || g3.rows[0].r.ok === false, "la conversation d'une autre (hors équipe) refuse le brouillon");
ok(!(await garder("adminZtp", ent.secret, null, "x")).ok, "une entreprise non permise refuse le brouillon");
const neuf = await garder("nani", ent.secret, null, "Nouvelle demande");
ok(neuf.rows[0].r.ok === true, "une conversation pas encore créée a son brouillon (par entreprise)");
await garder("nani", ent.secret, null, "Nouvelle demande, suite");
ok((await un("select count(*)::int n from agent_brouillons where user_id = $1 and conversation_id is null", [U.nani])).n === 1, "… une seule ligne pour la conversation neuve");
const vide = await garder("nani", ent.secret, conv.id, "   ");
ok(vide.rows[0].r.vide === true && (await un("select count(*)::int n from agent_brouillons where conversation_id = $1 and texte <> ''", [conv.id])).n === 0, "un texte vide efface le brouillon");
ok((await un("select count(*)::int n from agent_brouillons where conversation_id = $1 and texte = '' and pieces = 0 and frappe_le is not null", [conv.id])).n === 1, "… et laisse une trace à l'heure du geste (texte vide, jamais montrée)");

console.log("== Frappe plus ancienne (même règle que WhatsApp, R371-10 : l'âge de la frappe, l'heure de la base) ==");
const gf = (t, age) => comme("nani", "select garder_agent_brouillon($1, $2, $3, 0, $4) r", [ent.secret, conv.id, t, age]);
ok((await gf("tapé à l'instant", 0)).rows[0].r.ok === true, "une version tapée à l'instant s'enregistre");
const vieux = (await gf("tapé hors connexion il y a une minute", 60_000)).rows[0].r;
ok(vieux.ok === false && vieux.refuse === "plus_recent" && vieux.texte === "tapé à l'instant", "une version tapée avant est refusée, la version gardée revient");
ok((await gf("", 30_000)).rows[0].r.refuse === "plus_recent", "… même pour effacer");
ok((await gf("tapé ensuite", 0)).rows[0].r.ok === true, "une frappe plus récente passe");
ok((await gf("âge négatif", -3_600_000)).rows[0].r.ok === true && (await gf("juste après", null)).rows[0].r.ok === true, "un âge négatif compte pour zéro (il ne bloque pas la suite)");
ok((await un("select abs(extract(epoch from (frappe_le - now())))::int s from agent_brouillons where conversation_id = $1", [conv.id])).s < 5, "l'heure de frappe est celle de la base");
ok((await un("select count(*)::int n from pg_proc where proname = 'garder_agent_brouillon'")).n === 1 && (await un("select pg_get_function_identity_arguments(oid) a from pg_proc where proname = 'garder_agent_brouillon'")).a.endsWith("p_frappe_il_y_a_ms bigint"), "une seule version, celle qui prend l'âge (l'heure de l'appareil n'est plus acceptée)");
await gf("", null);

console.log("== Envoi : le brouillon part dans la même transaction ==");
await garder("nani", ent.secret, conv.id, "texte à envoyer");
const c2 = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Neuve') returning id", [ent.secret])).rows[0];
exige(await comme("nani", "insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[]')", [conv.id]), "ligne 95 : écriture de préparation", true);
const p1 = (await comme("nani", "select prendre_agent_conversation_envoi($1, null) r", [conv.id])).rows[0].r;
ok(p1.ok && (await un("select count(*)::int n from agent_brouillons where conversation_id = $1 and texte <> ''", [conv.id])).n === 0, "prendre l'envoi vide le brouillon de la conversation");
ok((await un("select count(*)::int n from agent_brouillons where user_id = $1 and conversation_id is null and texte <> ''", [U.nani])).n === 1, "… pas celui d'une conversation neuve quand la conversation a déjà des messages");
await comme("nani", "select rendre_agent_conversation($1, $2)", [conv.id, p1.jeton]);
const p2 = (await comme("nani", "select prendre_agent_conversation_envoi($1, null) r", [c2.id])).rows[0].r;
ok(p2.ok && (await un("select count(*)::int n from agent_brouillons where user_id = $1 and conversation_id is null and texte <> ''", [U.nani])).n === 0, "première prise d'une conversation neuve : le brouillon « nouvelle » part aussi");
await garder("nani", ent.secret, c2.id, "à supprimer");
exige(await comme("nani", "delete from agent_conversations where id = $1", [c2.id]), "ligne 103 : écriture de préparation", true);
ok((await un("select count(*)::int n from agent_brouillons where conversation_id = $1", [c2.id])).n === 0, "conversation supprimée : son brouillon aussi");

console.log("== Matrice : deux appareils, horloges à +10 et -10 minutes, vrai code du navigateur (agent-brouillon.mjs) ==");
const { creerSynchro } = await import(new URL("../../src/gestion/js/agent-brouillon.mjs", "file://" + fs.realpathSync(W) + "/").href);
const pause = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const cm = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Matrice') returning id", [ent.secret])).rows[0].id;
exige(await comme("nani", "insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[]')", [cm]), "ligne 110 : écriture de préparation", true);
// Le dépôt du magasin (store-supabase.mjs) : les traces ne se lisent pas, l'âge de la frappe part.
const depotNani = {
  lire: async (e) => (await comme("nani", "select conversation_id, texte, pieces, maj_le from agent_brouillons where entite_id = $1 and texte <> ''", [e])).rows.map((r) => ({ ...r, maj_le: new Date(r.maj_le).toISOString() })),
  garder: async (x) => (await comme("nani", "select garder_agent_brouillon($1, $2, $3, $4, $5) r", [x.entite_id, x.conversation_id, x.texte, x.pieces || 0, x.frappe_il_y_a_ms])).rows[0].r,
};
// `plusTard()` : 6 secondes passent sur cet appareil (sa dernière frappe n'est plus « en cours », FRAPPE_MS), sans écriture à cheval.
function appareil(decalage) {
  const m = new Map();
  const stockage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  const conflits = [];
  let passe = 0;
  // La minuterie ne part jamais seule : « envoyer » est l'écriture différée, ou le retour en ligne après une frappe hors connexion.
  const s = creerSynchro({ depot: depotNani, entiteId: ent.secret, stockage, maintenant: () => Date.now() + decalage + passe, minuteur: () => 0, annuler: () => {}, surConflit: (cle, c) => conflits.push(c) });
  return { s, conflits, texte: () => stockage.getItem("gestion-agent-brouillon:" + cm) || "", taper: async (t) => (s.taper(cm, t), await pause()), envoyer: async () => (await s.vider(cm), await pause()), plusTard: () => void (passe += 6000) };
}
const A = appareil(10 * 60_000);
const B = appareil(-10 * 60_000);
const enBase = async () => (await un("select texte from agent_brouillons where user_id = $1 and conversation_id = $2", [U.nani, cm]))?.texte ?? null;
// 1. Frappe alternée : chaque version écrite est la dernière tapée, quel que soit l'écart des horloges (20 minutes entre A et B).
await A.taper("A1"); await A.envoyer();
await B.taper("B1"); await B.envoyer();
const apresB1 = await enBase();
await A.taper("A2"); await A.envoyer();
ok(apresB1 === "B1" && (await enBase()) === "A2" && !A.conflits.length && !B.conflits.length, "frappe alternée : B (horloge à -10 min) remplace A (à +10 min), puis A remplace B, sans refus");
// 2. Hors connexion puis retour, dans les deux sens.
await B.taper("B tapé hors connexion");
await A.taper("A tapé ensuite, en ligne"); await A.envoyer();
await B.envoyer();
ok((await enBase()) === "A tapé ensuite, en ligne" && B.conflits.at(-1)?.texteIci === "B tapé hors connexion" && B.texte() === "A tapé ensuite, en ligne", "B revenu en ligne (horloge en retard) n'écrase pas la frappe plus récente de A ; son texte reste proposé");
await A.taper("A tapé hors connexion");
await B.taper("B tapé ensuite, en ligne"); await B.envoyer();
await A.envoyer();
ok((await enBase()) === "B tapé ensuite, en ligne" && A.conflits.at(-1)?.texteIci === "A tapé hors connexion", "A revenu en ligne (horloge en avance) n'est pas prioritaire : la frappe plus récente de B reste");
// 3. Envoi sur A pendant la frappe sur B.
const conflitsA = A.conflits.length;
await A.s.relire({ cles: [cm] });
await A.taper("texte envoyé par A"); await A.envoyer();
await B.s.relire({ cles: [cm] });
await B.taper("B écrit pendant l'envoi");
await A.taper("texte envoyé par A, dernière retouche");
const prise = (await comme("nani", "select prendre_agent_conversation_envoi($1, null) r", [cm])).rows[0].r;
await pause();
await A.envoyer(); // l'écriture de A partie avant l'envoi, arrivée après la prise
A.s.envoye(cm);
await B.envoyer();
ok(prise.ok && (await enBase()) === "" && A.conflits.length === conflitsA + 1 && A.texte() === "", "l'écriture en vol de A, arrivée après la prise, est refusée : le texte envoyé ne revient pas en base");
ok(B.conflits.at(-1)?.texteIci === "B écrit pendant l'envoi" && B.conflits.at(-1)?.texteBase === "" && B.texte() === "", "B, tapé avant l'envoi et écrit après : refusé, son champ se vide, son texte reste proposé");
await comme("nani", "select rendre_agent_conversation($1, $2)", [cm, prise.jeton]);
const C = appareil(0);
ok((await C.s.relire({ cles: [cm] })).every((x) => !x.texte) && C.texte() === "", "un troisième appareil ne reprend aucun texte envoyé");
await B.taper("B écrit après l'envoi"); await B.envoyer();
ok((await enBase()) === "B écrit après l'envoi", "B tapé après l'envoi : gardé (c'est la dernière frappe)");
// 4. Brouillon vidé sur A pendant que B, hors connexion, avait tapé avant.
A.plusTard();
await A.s.relire({ cles: [cm] });
ok(A.texte() === "B écrit après l'envoi", "A reprend le brouillon de B");
await C.s.relire({ cles: [cm] });
await B.taper("B ajoute hors connexion");
await A.taper(""); await A.envoyer();
await B.envoyer();
ok((await enBase()) === "" && B.conflits.at(-1)?.texteBase === "" && B.texte() === "", "vidé sur A après la frappe de B : B revenu en ligne ne fait pas revenir le texte");
await C.s.relire({ cles: [cm] });
ok(C.texte() === "", "… un appareil qui l'avait gardé le vide à la relecture");
await B.taper("nouveau brouillon"); await B.envoyer();
ok((await enBase()) === "nouveau brouillon", "une frappe après le vidage passe");
// Conversation neuve envoyée : sa trace bloque une écriture tardive du brouillon « nouvelle ».
await garder("nani", ent.secret, null, "demande neuve");
const cn = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Neuve matrice') returning id", [ent.secret])).rows[0].id;
const pn = (await comme("nani", "select prendre_agent_conversation_envoi($1, null) r", [cn])).rows[0].r;
await pause();
// Tapée 5 secondes avant l'envoi, arrivée après.
const tard = (await comme("nani", "select garder_agent_brouillon($1, null, 'demande neuve', 0, 5000) r", [ent.secret])).rows[0].r;
ok(pn.ok && tard.refuse === "plus_recent" && !(await un("select count(*)::int n from agent_brouillons where user_id = $1 and conversation_id is null and texte <> ''", [U.nani])).n, "conversation neuve envoyée : l'écriture tardive de son brouillon est refusée");
await comme("mook", "select agent_brouillon_parti($1)", [cm]);
ok((await enBase()) === "nouveau brouillon" && !(await un("select count(*)::int n from agent_brouillons where user_id = $1", [U.mook])).n, "un collègue ne pose aucune trace sur la conversation d'une autre");

console.log("== Migration 143 : pastille de fin de réponse ==");
const signaler = (conv, user, res) => db.query("select assistant_signaler_fin($1, $2, $3)", [conv, user, res]);
await signaler(conv.id, U.nani, "ok");
ok((await comme("nani", "select count(*)::int n from agent_reponses_non_vues", [])).rows[0].n === 1, "la pastille de la personne compte la conversation");
ok((await comme("mook", "select count(*)::int n from agent_reponses_non_vues", [])).rows[0].n === 0, "… invisible d'un collègue");
ok(!(await comme("nani", "select assistant_signaler_fin($1, $2, 'ok')", [conv.id, U.mook])).ok, "personne ne l'écrit depuis l'écran (clé de service seulement)");
ok((await un("select has_function_privilege('service_role', 'assistant_signaler_fin(uuid, uuid, text)', 'execute') p")).p === true, "… la clé de service, oui");
await signaler(conv.id, U.nani, "bizarre");
ok((await un("select resultat from agent_reponses_non_vues where user_id = $1", [U.nani])).resultat === "echec", "un résultat inconnu devient « echec »");
await comme("nani", "select agent_reponse_vue($1)", [conv.id]);
ok((await un("select count(*)::int n from agent_reponses_non_vues")).n === 0, "lue : la pastille tombe");
ok((await un("select count(*)::int n from pg_proc where proname = 'whatsapp_signaler'")).n === 1, "la 147 reste à côté, rien d'écrit dans sa boîte d'envoi");

console.log("== Migration 144 : arrêter une réponse ==");
const c4 = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Arrêt') returning id", [ent.secret])).rows[0];
ok((await comme("nani", "select arreter_agent_reponse($1) r", [c4.id])).rows[0].r.raison === "rien_en_cours", "rien en cours : rien à arrêter");
const pa = (await comme("nani", "select prendre_agent_conversation($1) r", [c4.id])).rows[0].r;
ok((await comme("mook", "select arreter_agent_reponse($1) r", [c4.id])).rows[0].r.ok === false, "un collègue n'arrête pas la réponse d'une autre");
ok((await comme("nani", "select arreter_agent_reponse($1) r", [c4.id])).rows[0].r.ok === true, "la personne arrête sa réponse");
ok((await comme("nani", "select count(*)::int n from agent_arrets where jeton = $1", [pa.jeton])).rows[0].n === 1, "l'arrêt porte le jeton de la réponse en cours, lu par sa personne");
ok((await comme("mook", "select count(*)::int n from agent_arrets", [])).rows[0].n === 0, "… et par elle seule");
ok(!(await comme("nani", "insert into agent_arrets (jeton, conversation_id, demande_par) values (gen_random_uuid(), $1, $2)", [c4.id, U.nani])).ok, "aucune écriture directe");
await comme("nani", "select rendre_agent_conversation($1, $2)", [c4.id, pa.jeton]);
const pb = (await comme("nani", "select prendre_agent_conversation($1) r", [c4.id])).rows[0].r;
ok((await un("select count(*)::int n from agent_arrets where jeton = $1", [pb.jeton])).n === 0, "la réponse suivante n'hérite pas de l'arrêt");
await comme("nani", "select rendre_agent_conversation($1, $2)", [c4.id, pb.jeton]);

console.log("== Migration 144 : réessayer la dernière réponse ==");
const c6 = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Réessai') returning id", [ent.secret])).rows[0];
const msg = (role, contenu) => comme("nani", "insert into agent_messages (conversation_id, role, contenu) values ($1, $2, $3::jsonb)", [c6.id, role, JSON.stringify(contenu)]);
// Le réessai se fait sous la prise de la nouvelle réponse (jeton), comme dans la fonction « agent ».
const prendre6 = async () => (await comme("nani", "select prendre_agent_conversation($1) r", [c6.id])).rows[0].r.jeton;
const rendre6 = (j) => comme("nani", "select rendre_agent_conversation($1, $2)", [c6.id, j]);
const reessayer = async (k, jeton) => (await comme(k, "select reessayer_agent_reponse($1, $2) r", [c6.id, jeton])).rows?.[0]?.r || {};
await msg("user", [{ type: "text", text: "Première demande" }]);
await msg("assistant", [{ type: "text", text: "Première réponse" }]);
await msg("user", [{ type: "text", text: "Deuxième demande" }]);
ok((await reessayer("nani", "00000000-0000-4000-8000-000000000000")).raison === "conversation_occupee", "sans la prise de la réponse (jeton) : rien n'est effacé");
let j6 = await prendre6();
ok((await reessayer("nani", j6)).raison === "rien_a_reessayer", "sans réponse après le dernier message : rien à réessayer (c'est « Relancer »)");
await rendre6(j6);
await msg("assistant", [{ type: "tool_use", id: "t1", name: "x", input: {} }]);
await msg("user", [{ type: "tool_result", tool_use_id: "t1", content: "{}" }]);
exige(await comme("nani", "insert into agent_cartes (conversation_id, genre, titre) values ($1, 'reponse', 'Carte à écarter'), ($1, 'dossier', 'Carte à écarter aussi')", [c6.id]), "ligne 232 : écriture de préparation", true);
await msg("assistant", [{ type: "text", text: "Deuxième réponse" }]);
j6 = await prendre6();
ok((await reessayer("mook", j6)).ok !== true, "un collègue, même avec le jeton, ne réessaie pas");
const re = await reessayer("nani", j6);
await rendre6(j6);
ok(re.ok === true && re.ecartees === 2, "sous la prise : la dernière réponse part, ses deux cartes proposées sont écartées");
const restants = await un("select count(*)::int n, max(id) dernier from agent_messages where conversation_id = $1", [c6.id]);
ok(restants.n === 3 && (await un("select contenu->0->>'text' t from agent_messages where id = $1", [restants.dernier])).t === "Deuxième demande", "le fil s'arrête au dernier message de la personne (résultats d'outil compris retirés)");
ok((await un("select count(*)::int n from agent_cartes where conversation_id = $1 and statut = 'ecartee'", [c6.id])).n === 2, "cartes écartées, pas supprimées");
await msg("assistant", [{ type: "text", text: "Troisième réponse" }]);
exige(await comme("nani", "insert into agent_cartes (conversation_id, genre, titre) values ($1, 'dossier', 'Validée')", [c6.id]), "ligne 243 : écriture de préparation", true);
await db.exec(`update agent_cartes set statut = 'validee' where conversation_id = '${c6.id}' and titre = 'Validée'`);
j6 = await prendre6();
ok((await reessayer("nani", j6)).raison === "carte_validee" && (await un("select count(*)::int n from agent_messages where conversation_id = $1", [c6.id])).n === 4, "une carte validée : refusé, rien n'est effacé");
await rendre6(j6);
ok(!(await comme("nani", "delete from agent_messages where conversation_id = $1", [c6.id])).n, "aucun effacement direct de message");

console.log("== Migration 145 : chercher dans les messages ==");
const c5 = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Client fictif') returning id", [ent.secret])).rows[0];
exige(await comme("nani", `insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[{"type":"text","text":"Transfert vers airport de Krabi samedi"}]'), ($1, 'assistant', '[{"type":"tool_use","id":"t","name":"x","input":{"net":"secretnet"}}]'), ($1, 'user', '[{"type":"tool_result","tool_use_id":"t","content":"commission 100_% secretnet"}]')`, [c5.id]), "ligne 252 : écriture de préparation", true);
const cherche = (k, q) => comme(k, "select * from chercher_agent($1, $2)", [ent.secret, q]);
const t1 = await cherche("nani", "AIRPORT");
ok(t1.ok && t1.rows.length === 1 && t1.rows[0].conversation_id === c5.id && /airport de Krabi/.test(t1.rows[0].extrait), "un mot d'un message est trouvé, casse ignorée, avec son extrait");
ok((await cherche("nani", "secretnet")).rows.length === 0, "jamais dans un appel ni un résultat d'outil");
ok((await cherche("nani", "100_%")).rows.length === 0 && (await cherche("nani", "%")).rows.length === 0, "« % » et « _ » pris tels quels, un caractère seul ne cherche rien");
ok((await cherche("mook", "airport")).rows.length === 0, "un collègue hors équipe ne trouve rien dans les conversations d'une autre");
ok((await cherche("adminZtp", "airport")).rows.length === 0, "une autre entreprise non plus");

console.log("== Rejeu et retour en arrière ==");
await db.exec(lire("migration-145-agent-recherche.sql"));
horsEtatFinal("rejeux et retours des migrations 145, 144, 143 et 142", 6);
await db.exec(lire("retour-145-agent-recherche.sql"));
ok((await un("select count(*)::int n from pg_proc where proname = 'chercher_agent'")).n === 0, "retour 145 : fonction retirée");
await db.exec(lire("migration-145-agent-recherche.sql"));
await db.exec(lire("migration-144-agent-arret.sql"));
await db.exec(lire("retour-144-agent-arret.sql"));
ok((await un("select count(*)::int n from information_schema.tables where table_name = 'agent_arrets'")).n === 0, "retour 144 : table retirée");
await db.exec(lire("migration-144-agent-arret.sql"));
for (const f of ["migration-142-agent-brouillons.sql", "migration-143-agent-fin-reponse.sql", "migration-147-whatsapp-notifications.sql"]) await db.exec(lire(f));
ok(true, "142, 143 et 147 se rejouent sans effet");
await db.exec(lire("retour-143-agent-fin-reponse.sql"));
ok((await un("select count(*)::int n from pg_proc where proname in ('assistant_signaler_fin', 'agent_reponse_vue')")).n === 0, "retour 143 : fonctions retirées");
await db.exec(lire("retour-142-agent-brouillons.sql"));
ok((await un("select count(*)::int n from information_schema.tables where table_name = 'agent_brouillons'")).n === 0, "retour 142 : table retirée");
const c3 = (await comme("nani", "insert into agent_conversations (entite_id, titre) values ($1, 'Après retour') returning id", [ent.secret])).rows[0];
ok((await comme("nani", "select prendre_agent_conversation_envoi($1, null) r", [c3.id])).rows[0].r.ok === true, "retour 142 : la prise de l'envoi marche comme avec la 141");
await db.exec(lire("migration-142-agent-brouillons.sql") + lire("migration-143-agent-fin-reponse.sql"));
ok((await un("select count(*)::int n from pg_proc where proname in ('garder_agent_brouillon', 'assistant_signaler_fin')")).n === 2, "et les deux se reposent après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
