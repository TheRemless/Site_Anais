// Vérifie la migration 194 (demandes d'essai) sur un Postgres en mémoire : qui lit, suit et efface une demande (anon, employé et administratrice
// d'une agence, éditeur, clé de service), le dépôt et ses quotas (clé d'envoi, e-mail, appareil, plafond, formulaire fermé), la clé Turnstile dans
// Vault, la purge, le type de notification, la migration rejouée deux fois, le retour rejoué deux fois puis la migration reposée.
// Comptes, agences et prospects inventés.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-demandes-essai.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-demandes-essai.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
let oks = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else { oks++; console.log("  ok:", msg); } };
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid language sql as $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
revoke all on schema vault from public;
grant usage on schema public, auth to authenticated, anon, service_role;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const num = (n) => parseInt(n.split("-")[1]);
const M = "migration-194-demandes-essai.sql";
const R = "retour-194-demandes-essai.sql";
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
ok(migrations.includes(M), "la migration 194 est dans le dossier");
for (const f of migrations) await db.exec(lire(f));
const m194 = lire(M);
ok(/^begin;$/m.test(m194) && /^commit;$/m.test(m194), "la migration est en une transaction");
await db.exec(m194);
ok(true, "la migration 194 se rejoue sans erreur (deuxième passage)");
// Droits des tables comme sur Supabase (tout ouvert par défaut), puis les « revoke » et « grant » de la 194 rejoués : la migration referme elle-même ses tables.
await db.exec("grant all on all tables in schema public to anon, authenticated;");
await db.exec(m194);

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const ORG_B = (await un("insert into organisations (nom, fuseau, langue) values ('Agence Test', 'Europe/Lisbon', 'en') returning id")).id;
const U = {};
for (const k of ["anais", "employe", "marc", "editeur", "ancien"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test.invalid"])).id;
const profil = (u, champs) => db.exec(`insert into profils (user_id, email) values ('${U[u]}', '${u}@test.invalid') on conflict (user_id) do nothing; update profils set ${champs} where user_id = '${U[u]}'`);
await profil("anais", `super_admin = true, actif = true, organisation_id = '${ZWALD}'`);
await profil("employe", `super_admin = false, actif = true, organisation_id = '${ZWALD}'`);
await profil("marc", `super_admin = true, actif = true, organisation_id = '${ORG_B}'`);
await profil("editeur", `super_admin = false, plateforme = true, actif = true, organisation_id = '${ZWALD}'`);
await profil("ancien", `super_admin = false, plateforme = true, actif = false, organisation_id = '${ZWALD}'`);

const essaie = async (role, userId, sql, params = []) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
const comme = (u, sql, p) => essaie("authenticated", U[u], sql, p);
const anon = (sql, p) => essaie("anon", null, sql, p);
const service = (sql, p) => essaie("service_role", null, sql, p);

const demande = (o = {}) => JSON.stringify({ nom: "Personne Fictive", agence: "Agence Fictive", email: "prospect@example.invalid", telephone: "+66812345678", whatsapp: true, pays: "TH", activite: "tour_agency", personnes: 4, message: "Bonjour", langue: "fr", ...o });
const cle = () => crypto.randomUUID();
const IP1 = "0123456789abcdef0123456789abcdef";
const IP2 = "fedcba9876543210fedcba9876543210";
const deposer = async (o, ip = IP1, k = cle()) => {
  const r = await service("select deposer_demande_essai($1::jsonb, $2, $3::uuid) r", [demande(o), ip, k]);
  return r.ok ? r.rows[0].r : { erreur: r.err };
};

console.log("== Dépôt par la clé de service ==");
const k1 = cle();
const d1 = await deposer({}, IP1, k1);
ok(d1.resultat === "ecrite" && /^[0-9a-f-]{36}$/.test(d1.id), "envoi normal : la demande est écrite (" + JSON.stringify(d1) + ")");
const ligne1 = await un("select * from demandes_essai where id = $1", [d1.id]);
ok(ligne1.etat === "nouvelle" && ligne1.email === "prospect@example.invalid" && ligne1.whatsapp === true && ligne1.personnes === 4 && ligne1.consentement_le, "état « nouvelle », champs repris, consentement daté");
ok(ligne1.ip_empreinte === IP1 && !JSON.stringify(ligne1).includes("127.0.0.1"), "seule l'empreinte de l'IP est gardée");
const double = await deposer({}, IP1, k1);
ok(double.resultat === "deja_recue" && (await un("select count(*)::int n from demandes_essai")).n === 1, "double clic (même clé d'envoi) : rien de plus n'est écrit");
const d2 = await deposer({ email: "PROSPECT@example.invalid", nom: "Autre Nom" }, IP2);
ok(d2.resultat === "ecrite", "même e-mail une seconde fois (casse différente) : écrite (correction d'une faute de frappe)");
const d3 = await deposer({}, IP2);
ok(d3.resultat === "quota_email" && (await un("select count(*)::int n from demandes_essai where email = 'prospect@example.invalid'")).n === 2, "même e-mail une troisième fois en 24 h : quota_email, rien d'écrit");
const rafale = [];
for (let i = 0; i < 100; i++) rafale.push((await deposer({ email: `robot${i}@example.invalid` }, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).resultat);
ok(rafale.filter((r) => r === "ecrite").length === 3 && rafale.slice(3).every((r) => r === "quota_ip"), "cent envois d'une même adresse IP : 3 écrits, 97 refusés (quota_ip)");
await db.exec("update demandes_essai set cree_le = now() - interval '2 hours' where ip_empreinte = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'");
const apres1h = [];
for (let i = 0; i < 5; i++) apres1h.push((await deposer({ email: `robot-b${i}@example.invalid` }, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).resultat);
ok(JSON.stringify(apres1h) === JSON.stringify(["ecrite", "ecrite", "quota_ip", "quota_ip", "quota_ip"]), "après une heure, la même adresse a encore 2 demandes sur ses 5 du jour");
const sansIp = await deposer({ email: "sans-ip@example.invalid" }, null);
ok(sansIp.resultat === "ecrite", "sans IP connue, seuls l'e-mail et le plafond comptent");
await db.exec("update essai_reglages set plafond_jour = (select count(*) from demandes_essai where cree_le > now() - interval '24 hours')");
const plafond = await deposer({ email: "tard@example.invalid" }, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
ok(plafond.resultat === "plafond" && plafond.alerter === true, "plafond global du jour atteint : plafond, rien d'écrit, et alerte à l'éditeur au premier refus (R393-02)");
const plafond2 = await deposer({ email: "tard2@example.invalid" }, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbc");
const cpt = await un("select refus_plafond, leurres, compteurs_depuis from essai_reglages");
ok(plafond2.resultat === "plafond" && plafond2.alerter === false && cpt.refus_plafond === 2 && cpt.compteurs_depuis, "second refus : pas de seconde alerte, le compteur dit 2");
await db.exec("update essai_reglages set compteurs_depuis = now() - interval '25 hours'");
const plafond3 = await deposer({ email: "tard3@example.invalid" }, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd");
ok(plafond3.alerter === true && (await un("select refus_plafond from essai_reglages")).refus_plafond === 1, "fenêtre de 24 heures passée : compteur remis à 1, nouvelle alerte");
ok((await service("select noter_essai('leurre') r")).rows[0].r === false && (await un("select leurres from essai_reglages")).leurres === 1, "un leurre se compte sans alerte (R393-14)");
ok(!(await service("select noter_essai('autre')")).ok, "un genre de refus inconnu est refusé");
await db.exec("update essai_reglages set plafond_jour = 30, ouvert = false");
ok((await deposer({ email: "ferme@example.invalid" }, "cccccccccccccccccccccccccccccccc")).resultat === "fermee", "formulaire fermé : fermee");
await db.exec("update essai_reglages set ouvert = true");
const mauvaiseIp = await service("select deposer_demande_essai($1::jsonb, 'pas-une-empreinte', $2::uuid)", [demande({ email: "x@example.invalid" }), cle()]);
ok(!mauvaiseIp.ok, "une empreinte d'IP mal formée est refusée");
const sansCle = await service("select deposer_demande_essai($1::jsonb, null, null)", [demande({ email: "y@example.invalid" })]);
ok(!sansCle.ok, "sans clé d'envoi : refusé");

console.log("== Contraintes de la table (seconde ligne de défense) ==");
for (const [cas, o] of [
  ["un caractère de contrôle dans le nom", { nom: "Nom\u0007" }],
  ["un retour à la ligne dans l'agence", { agence: "Agence\nFictive" }],
  ["un e-mail sans domaine", { email: "pas-un-email" }],
  ["un téléphone hors E.164", { telephone: "0812345678" }],
  ["un pays en minuscules", { pays: "th" }],
  ["une activité mal écrite", { activite: "<script>" }],
  ["0 personne", { personnes: 0 }],
  ["un message de 601 caractères", { message: "a".repeat(601) }],
  ["une tabulation dans le message", { message: "a\tb" }],
  ["une langue inconnue", { langue: "de" }],
]) {
  const r = await deposer({ ...o, email: o.email || `contrainte-${cas.length}@example.invalid` }, "dddddddddddddddddddddddddddddddd");
  ok(!!r.erreur, `refusé par la base : ${cas}`);
}
const html = await deposer({ email: "html@example.invalid", nom: "<b>Nom</b>", message: "<script>alert(1)</script>\nDeuxième ligne" }, "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee");
ok(html.resultat === "ecrite", "du HTML est gardé comme texte (l'écran l'affiche en texte, jamais en HTML) ; le retour à la ligne du message est permis");

console.log("== Accès : anon ==");
const n = (await un("select count(*)::int n from demandes_essai")).n;
for (const [geste, sql] of [["lire", "select * from demandes_essai"], ["écrire", `insert into demandes_essai (nom, agence, email, telephone, pays, activite, personnes, langue, consentement_le, cle_envoi) values ('a','b','c@d.ef','+66812345678','TH','autre',1,'fr',now(),'${cle()}')`],
  ["modifier", "update demandes_essai set etat = 'sans_suite'"], ["effacer", "delete from demandes_essai"], ["lire les réglages", "select * from essai_reglages"], ["changer les réglages", "update essai_reglages set ouvert = false"]]) {
  const r = await anon(sql);
  ok(!r.ok, `anon ne peut pas ${geste} (${r.err || "accepté"})`);
}
for (const f of ["select deposer_demande_essai('{}'::jsonb, null, gen_random_uuid())", "select essai_config()", "select essai_turnstile()", "select purger_demandes_essai()", "select noter_essai('plafond')", "select essai_poser_turnstile('0x4AAAAAAAsite', '0x4AAAAAAAsecret')"]) {
  ok(!(await anon(f)).ok, `anon : ${f.split("(")[0].replace("select ", "")} refusée`);
}

console.log("== Accès : employé et administratrice d'agence ==");
for (const u of ["employe", "anais", "marc", "ancien"]) {
  const qui = { employe: "employé de Zwald", anais: "administratrice de Zwald", marc: "administrateur d'Agence Test", ancien: "ancien éditeur désactivé" }[u];
  const lu = await comme(u, "select * from demandes_essai");
  ok(lu.ok && lu.rows.length === 0, `${qui} : ne lit aucune demande`);
  const maj = await comme(u, "update demandes_essai set etat = 'sans_suite', note = 'x'");
  ok(maj.ok && maj.n === 0, `${qui} : ne modifie aucune demande`);
  const eff = await comme(u, "delete from demandes_essai");
  ok(eff.ok && eff.n === 0, `${qui} : n'efface aucune demande`);
  ok(!(await comme(u, `insert into demandes_essai (nom, agence, email, telephone, pays, activite, personnes, langue, consentement_le, cle_envoi) values ('a','b','c@d.ef','+66812345678','TH','autre',1,'fr',now(),'${cle()}')`)).ok, `${qui} : ne crée pas de demande`);
  const reg = await comme(u, "select * from essai_reglages");
  ok(reg.ok && reg.rows.length === 0, `${qui} : ne lit pas les réglages`);
  const regMaj = await comme(u, "update essai_reglages set ouvert = false");
  ok(regMaj.ok && regMaj.n === 0, `${qui} : ne change pas les réglages`);
  ok(!(await comme(u, "select essai_poser_turnstile('0x4AAAAAAAsite', '0x4AAAAAAAsecret')")).ok, `${qui} : ne pose pas la clé Turnstile`);
  for (const f of ["select deposer_demande_essai('{}'::jsonb, null, gen_random_uuid())", "select essai_config()", "select essai_turnstile()", "select purger_demandes_essai()", "select noter_essai('plafond')"]) ok(!(await comme(u, f)).ok, `${qui} : ${f.split("(")[0].replace("select ", "")} refusée`);
}
ok((await un("select count(*)::int n from demandes_essai")).n === n && (await un("select ouvert from essai_reglages")).ouvert === true, "rien n'a changé après ces essais");

console.log("== Accès : éditeur ==");
const luEd = await comme("editeur", "select id, email, etat from demandes_essai order by cree_le");
ok(luEd.ok && luEd.rows.length === n, `l'éditeur lit les ${n} demandes`);
const suivi = await comme("editeur", "update demandes_essai set etat = 'rappelee', note = '  Rappelé mardi  ' where id = $1 returning etat, note, traitee_par, etat_le", [d1.id]);
ok(suivi.ok && suivi.rows[0].etat === "rappelee" && suivi.rows[0].note === "Rappelé mardi" && suivi.rows[0].traitee_par === U.editeur, "l'éditeur change l'état et la note ; le changement est signé et daté");
ok(!(await comme("editeur", "update demandes_essai set email = 'autre@example.invalid' where id = $1", [d1.id])).ok, "l'éditeur ne réécrit pas ce que le prospect a envoyé (e-mail)");
ok(!(await comme("editeur", "update demandes_essai set etat = 'gagnee' where id = $1", [d1.id])).ok, "un état inconnu est refusé");
ok(!(await comme("editeur", "update demandes_essai set note = $2 where id = $1", [d1.id, "n".repeat(2001)])).ok, "une note de plus de 2000 caractères est refusée");
const avantNote = (await un("select etat_le from demandes_essai where id = $1", [d1.id])).etat_le;
exige(await comme("editeur", "update demandes_essai set note = 'Autre note' where id = $1", [d1.id]), "ligne 183 : écriture de préparation", true);
ok(String((await un("select etat_le from demandes_essai where id = $1", [d1.id])).etat_le) === String(avantNote), "la note seule ne change pas la date d'état (qui compte pour la purge)");
const effEd = await comme("editeur", "delete from demandes_essai where id = $1", [html.id]);
ok(effEd.ok && effEd.n === 1, "l'éditeur efface une demande (à la demande du prospect)");
const regEd = await comme("editeur", "update essai_reglages set delai_jours = 3, plafond_jour = 40 returning delai_jours, plafond_jour");
ok(regEd.ok && regEd.rows[0].delai_jours === 3, "l'éditeur règle le délai annoncé et le plafond");
ok(!(await comme("editeur", "update essai_reglages set delai_jours = 0")).ok, "un délai de 0 jour est refusé");
ok(!(await comme("editeur", "update essai_reglages set turnstile_secret_id = gen_random_uuid()")).ok, "la référence de la clé ne se change que par essai_poser_turnstile");
ok(!(await comme("editeur", "select deposer_demande_essai('{}'::jsonb, null, gen_random_uuid())")).ok, "même l'éditeur ne dépose pas de demande en direct (clé de service seulement)");

console.log("== Clé Turnstile dans Vault ==");
const cfg0 = (await service("select essai_config() c")).rows[0].c;
ok(cfg0.turnstile === false && cfg0.cle_site === null && cfg0.ouvert === true && cfg0.delai_jours === 3, "sans clé : turnstile faux, délai et ouverture rendus");
ok(!(await comme("editeur", "select essai_poser_turnstile('court', '0x4AAAAAAAsecretsecret')")).ok, "une clé publique mal formée est refusée");
ok(!(await comme("editeur", "select essai_poser_turnstile('0x4AAAAAAAsitesite', 'pas une clé')")).ok, "une clé secrète mal formée est refusée");
const pose = await comme("editeur", "select essai_poser_turnstile('0x4AAAAAAAsitesite', '0x4AAAAAAAsecretsecret') r");
ok(pose.ok && pose.rows[0].r === true, "l'éditeur pose les deux clés");
ok((await service("select essai_turnstile() c")).rows[0].c === "0x4AAAAAAAsecretsecret", "la clé de service lit la clé secrète");
ok(!JSON.stringify((await comme("editeur", "select * from essai_reglages")).rows).includes("secretsecret"), "la clé secrète n'est jamais dans la table");
const cfg1 = (await service("select essai_config() c")).rows[0].c;
ok(cfg1.turnstile === true && cfg1.cle_site === "0x4AAAAAAAsitesite" && !JSON.stringify(cfg1).includes("secret"), "essai_config rend la clé publique, jamais la secrète");
await comme("editeur", "select essai_poser_turnstile('0x4AAAAAAAsitesite', '0x4AAAAAAAautrecle')");
ok((await un("select count(*)::int n from vault.secrets where name = 'turnstile-demande-essai'")).n === 1 && (await service("select essai_turnstile() c")).rows[0].c === "0x4AAAAAAAautrecle", "changer la clé remplace le secret, sans doublon");
await comme("editeur", "select essai_poser_turnstile('', '')");
ok((await un("select count(*)::int n from vault.secrets where name = 'turnstile-demande-essai'")).n === 0 && (await service("select essai_config() c")).rows[0].c.turnstile === false, "retirer la clé l'efface de Vault");
await comme("editeur", "select essai_poser_turnstile('0x4AAAAAAAsitesite', '0x4AAAAAAAsecretsecret')");

console.log("== Purge ==");
// Les quatre d'abord, vieillies ensuite : chaque dépôt purge déjà (vérifié plus bas).
const AGES = [["essai_ouvert", 100, 91], ["sans_suite", 100, 30], ["nouvelle", 181, 181], ["rappelee", 179, 179]];
const vieux = [];
for (const [etat] of AGES) vieux.push((await deposer({ email: `purge-${etat}@example.invalid` }, null)).id);
for (const [i, [etat, cree, change]] of AGES.entries()) {
  await db.exec(`update demandes_essai set etat = '${etat}' where id = '${vieux[i]}'`);
  await db.exec(`update demandes_essai set cree_le = now() - interval '${cree} days', etat_le = now() - interval '${change} days' where id = '${vieux[i]}'`);
}
const purgees = (await service("select purger_demandes_essai() n")).rows[0].n;
const restent = (await q("select id from demandes_essai where id = any($1)", [vieux])).map((r) => r.id);
ok(purgees === 2 && !restent.includes(vieux[0]) && restent.includes(vieux[1]) && !restent.includes(vieux[2]) && restent.includes(vieux[3]), "traitée depuis plus de 90 jours et arrivée il y a plus de 180 jours : effacées ; les autres restent");
await db.exec(`update demandes_essai set cree_le = now() - interval '200 days' where id = '${vieux[3]}'`);
await deposer({ email: "declenche@example.invalid" }, null);
ok(!(await q("select id from demandes_essai where id = $1", [vieux[3]])).length, "un nouveau dépôt purge aussi (sans attendre le job de la nuit)");

console.log("== Notification ==");
const t = await un("select * from notifications_types where type = 'plateforme.essai_demande'");
ok(t && t.categorie === "plateforme" && t.push === true && t.email === false, "le type plateforme.essai_demande est au catalogue de la base");
const tp = await un("select * from notifications_types where type = 'plateforme.essai_plafond'");
ok(tp && tp.categorie === "plateforme" && tp.urgence === "urgente" && tp.email === false, "le type plateforme.essai_plafond aussi (R393-02)");
const notif = await service(`select notifier($1, 'plateforme.essai_demande', '{"plateforme": true}'::jsonb, '{"textes": {"fr": {"titre": "Nouvelle demande d''essai", "corps": "Une agence demande un essai."}, "en": {"titre": "New trial request", "corps": "An agency is asking for a trial."}}, "lien": "#/demandes-essai"}'::jsonb, 'essai:x', 'essais') r`, [ZWALD]);
ok(notif.ok && notif.rows[0].r.creees === 1, "notifier() pour l'éditeur : une notification, pour le seul éditeur actif" + (notif.ok ? "" : ` (${notif.err})`));
const recue = await q("select user_id, titre, corps from notifications where type = 'plateforme.essai_demande'");
ok(recue.length === 1 && recue[0].user_id === U.editeur && !/prospect|Fictive|\+66/.test(JSON.stringify(recue)), "reçue par l'éditeur seul, sans nom, agence, e-mail ni téléphone");

console.log("== Retour arrière ==");
const avantRetour = (await un("select count(*)::int n from vault.secrets")).n;
await db.exec(lire(R));
await db.exec(lire(R));
ok((await un("select to_regclass('public.demandes_essai') t")).t === null && (await un("select to_regclass('public.essai_reglages') t")).t === null, "le retour, rejoué deux fois, retire les deux tables");
ok((await un("select count(*)::int n from pg_proc where proname in ('deposer_demande_essai','purger_demandes_essai','essai_config','essai_turnstile','essai_poser_turnstile','demande_essai_suivre','essai_reglages_dater','noter_essai')")).n === 0, "et ses huit fonctions");
ok((await un("select count(*)::int n from vault.secrets")).n === avantRetour - 1, "la clé Turnstile du formulaire quitte Vault");
ok(!!(await un("select 1 x from notifications_types where type = 'plateforme.essai_demande'")), "le type de notification reste tant qu'une notification l'utilise");
await db.exec("delete from notifications where type = 'plateforme.essai_demande'");
await db.exec(lire(R));
ok(!(await un("select 1 x from notifications_types where type = 'plateforme.essai_demande'")), "puis part avec le retour suivant");
await db.exec(m194);
await db.exec(m194);
ok((await un("select count(*)::int n from essai_reglages")).n === 1 && (await deposer({ email: "retour@example.invalid" }, null)).resultat === "ecrite", "la 194 se repose deux fois après le retour : une ligne de réglages, le dépôt marche");

console.log(echecs ? `\n${echecs} échec(s) sur ${oks + echecs}` : `\nTout est bon (${oks} contrôles).`);
process.exit(echecs ? 1 : 0);
