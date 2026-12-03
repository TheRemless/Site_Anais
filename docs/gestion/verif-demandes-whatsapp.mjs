// Vérifie la migration 72 (demandes du site et conversations WhatsApp reliées) sur un Postgres en mémoire : schema.sql puis toutes les
// migrations. Une demande ne se relie qu'à un dossier de son entreprise (jamais Secret vers Taxi, fiche partagée ou non), au même numéro ;
// une demande traitée ne prend pas de second dossier ; la conversation WhatsApp se relie sans écraser la liaison de Nani, jamais pour un
// contact personnel ; Mook, ZTP et les rôles sans le droit ne relient rien hors de leurs droits ; la migration se rejoue sans effet ; retour.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-demandes-whatsapp.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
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
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
for (const f of migrations) await db.exec(lire(f));
ok(migrations.indexOf("migration-72-demandes-whatsapp.sql") > migrations.indexOf("migration-70-whatsapp-nom.sql"), "la migration 72 passe après la 70, sur une base vide");

async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl]))?.id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
const u = {};
for (const k of ["nani", "adminSecret", "mook", "lecteur", "ztp"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
// Mook chez Secret : elle lit et écrit tous les dossiers (elle confirme une demande à l'écran), sans les réglages (pas la boîte WhatsApp).
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Mook test', 'toute', array['clients.lire', 'clients.ecrire', 'dossiers.lire', 'dossiers.ecrire', 'partenaires.lire']),
  ('${ent.secret}', 'Lecteur test', 'toute', array['clients.lire', 'dossiers.lire'])`);
const membre = (user, entite, role) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${role}')) on conflict do nothing`);
await membre("nani", ent.secret, "Administrateur");
await membre("nani", ent.taxi, "Administrateur");
await membre("adminSecret", ent.secret, "Administrateur");
await membre("mook", ent.secret, "Mook test");
await membre("lecteur", ent.secret, "Lecteur test");
if (ent.ztp) await membre("ztp", ent.ztp, "Administrateur");

// ---- Données, écrites comme le font la fonction « demande-site », la fonction « whatsapp » et l'outil ---------------------------------
const client = async (e, prenom, telephone) => (await un("insert into clients (entite_id, prenom, nom, telephone) values ($1, $2, 'Test', $3) returning id", [ent[e], prenom, telephone])).id;
let nDos = 0;
const dossier = async (e, clientId, o = {}) => (await un("insert into dossiers (entite_id, ref, client_id, annule) values ($1, $2, $3, $4) returning id", [ent[e], `${e.toUpperCase()}-72-${++nDos}`, clientId, !!o.annule])).id;
let nDem = 0;
const demande = async (e, telephone) => (await un(`insert into demandes_site (entite_id, marque, ref, produit_id, produit, date_service, adultes, nom, telephone)
  values ($1, $2, $3, '4-islands', '4 Islands', current_date + 3, 2, 'Client test', $4) returning id`, [ent[e], e, `REF-${String(++nDem).padStart(4, "0")}`, telephone])).id;
let nMsg = 0;
const ranger = async (tel, nom = null) =>
  (await un("select whatsapp_ranger($1, $2, $3, $4::jsonb) r", [ORG, tel, nom, JSON.stringify({ evenement_id: `e72-${++nMsg}`, telnyx_id: `tx72-${nMsg}`, meta_id: `wamid.72.${nMsg}`, sens: "entrant", origine: "client", type: "text", texte: "Hello Nani", medias: [], envoye_le: new Date(Date.now() - (500 - nMsg) * 60000).toISOString() })])).r.conversation_id;
const relier = (user, dem, dos) => essaie(user, "select demande_site_relier($1, $2) r", [dem, dos]);
const relierWa = (user, dem) => essaie(user, "select whatsapp_relier_apres_demande($1) r", [dem]);
const motif = (r) => (r.ok ? r.rows[0].r.motif : `erreur ${r.err}`);
const etatDemande = (id) => un("select statut, dossier_id, traitee_par, decision from demandes_site where id = $1", [id]);
const conv = (id) => un("select entite_id, entite_source, client_id, dossier_id, reponses from whatsapp_conversations where id = $1", [id]);
// Confirmer depuis l'écran « Demandes du site » : la mise à jour directe de views/demandes-site.mjs.
const confirmerEcran = (user, dem, dos) => essaie(user, "update demandes_site set statut = 'confirmee', dossier_id = $2, decision = '{\"final\":{}}' where id = $1", [dem, dos]);

// ---- Structure ----------------------------------------------------------------------------------------------------------------------
for (const f of ["demande_site_relier(uuid, uuid)", "demande_site_delier(uuid)", "whatsapp_relier_apres_demande(uuid)"]) {
  const x = await un(`select has_function_privilege('authenticated', '${f}', 'execute') a, has_function_privilege('anon', '${f}', 'execute') b`);
  ok(x.a === true && x.b === false, `${f} : ouverte aux personnes connectées, fermée au public`);
}
for (const f of ["meme_telephone(text, text)", "demandes_site_une_fois()"]) {
  const x = await un(`select has_function_privilege('authenticated', '${f}', 'execute') a, has_function_privilege('anon', '${f}', 'execute') b`);
  ok(x.a === false && x.b === false, `${f} : execute retiré à authenticated et anon`);
}
const meme = async (a, b) => (await un("select meme_telephone($1, $2) m", [a, b])).m;
ok(await meme("081 234 5678", "+66 81 234 5678"), "meme_telephone : sans indicatif d'un côté, les 9 derniers chiffres (notation thaïe)");
ok(!(await meme("+33612345678", "+66612345678")), "meme_telephone : +33 et +66 aux mêmes 9 derniers chiffres ne sont pas le même numéro");
ok(await meme("0033 6 12 34 56 78", "+33612345678") && !(await meme("0033612345678", "+66612345678")), "meme_telephone : « 00 » vaut un indicatif");
ok(!(await meme("12345", "12345")) && !(await meme(null, null)), "meme_telephone : un numéro trop court ou vide ne compte pas");
ok(!(await un("select 1 x from pg_proc where proname = 'cle_telephone'")), "l'ancienne cle_telephone (9 chiffres seulement) est retirée");
let r = await essaie(u.nani, "select demande_site_relier(gen_random_uuid(), gen_random_uuid())");
ok(r.ok, "Nani appelle la fonction");
r = await db.query("select demande_site_relier(gen_random_uuid(), gen_random_uuid())").then(() => ({ ok: true }), (e) => ({ ok: false, err: e.message }));
ok(!r.ok && /Connexion requise/.test(r.err), "sans personne connectée, la fonction refuse");

// ---- 1. Dossier créé depuis WhatsApp ou l'Assistant : la demande du même numéro --------------------------------------------------------
console.log("== Demande reliée au dossier ==");
const cAnna = await client("secret", "Anna", "+44 7700 900123");
const dAnna = await dossier("secret", cAnna);
const qAnna = await demande("secret", "+447700900123");
r = await relier(u.nani, qAnna, dAnna);
ok(motif(r) === "relie", "Nani : la demande Secret d'Anna se relie au dossier Secret créé pour elle" + ` (${motif(r)})`);
let q = await etatDemande(qAnna);
ok(q.statut === "confirmee" && q.dossier_id === dAnna && q.traitee_par === u.nani && q.decision.relie && q.decision.relie.depuis === "dossier", "… confirmée, avec le dossier, qui et d'où vient le lien");
ok(r.ok && r.rows[0].r.demande && r.rows[0].r.demande.id === qAnna, "… la fonction rend la demande à jour pour l'écran");

console.log("== Pas de second dossier ==");
const dAnna2 = await dossier("secret", cAnna);
r = await relier(u.nani, qAnna, dAnna2);
ok(motif(r) === "deja_traitee" && r.rows[0].r.dossier_id === dAnna, "une demande confirmée ne se relie pas à un second dossier (rend le dossier déjà relié)");
r = await confirmerEcran(u.nani, qAnna, dAnna2);
ok(!r.ok && /déjà été traitée/.test(r.err), "« Confirmer » à l'écran sur une demande déjà confirmée est refusé (second dossier impossible)");
r = await essaie(u.nani, "update demandes_site set statut = 'refusee' where id = $1", [qAnna]);
ok(!r.ok, "une demande confirmée ne passe pas « refusée » après coup");
r = await essaie(u.nani, "update demandes_site set statut = 'classee' where id = $1", [qAnna]);
ok(!r.ok, "ni « classée »");
q = await etatDemande(qAnna);
ok(q.statut === "confirmee" && q.dossier_id === dAnna, "… elle garde son premier dossier");
const qAnnaBis = await demande("secret", "+447700900123");
r = await confirmerEcran(u.nani, qAnnaBis, dAnna2);
ok(r.ok && r.n === 1, "une demande nouvelle se confirme toujours à l'écran (règle de la migration 30)");
r = await relier(u.nani, qAnnaBis, dAnna);
ok(motif(r) === "deja_traitee", "… et ne se relie plus ensuite depuis l'Assistant");
// Un dossier supprimé vide le lien : la règle « on delete set null » passe, même avec une personne connectée.
const dJetable = await dossier("secret", cAnna);
const qJetable = await demande("secret", "+447700900123");
await relier(u.nani, qJetable, dJetable);
await db.exec(`select set_config('request.jwt.claim.sub', '${u.nani}', false)`);
r = await db.query("delete from dossiers where id = $1", [dJetable]).then(() => ({ ok: true }), (e) => ({ ok: false, err: e.message }));
await db.exec("select set_config('request.jwt.claim.sub', '', false)");
q = await etatDemande(qJetable);
ok(r.ok && q.statut === "confirmee" && q.dossier_id === null, "un dossier supprimé laisse la demande confirmée, sans dossier" + (r.ok ? "" : ` (${r.err})`));

console.log("== Une demande traitée reste figée (sonde C) ==");
const cC = await client("secret", "Cc", "+66 81 999 0001");
const dC = await dossier("secret", cC);
const qC = await demande("secret", "+66819990001");
await relier(u.nani, qC, dC);
r = await essaie(u.mook, "update demandes_site set dossier_id = null where id = $1", [qC]);
ok(!r.ok, "sonde C : Mook ne vide pas le dossier d'une demande confirmée (il existe encore)");
r = await essaie(u.mook, "update demandes_site set decision = '{}' where id = $1", [qC]);
ok(!r.ok, "sonde C : ni la décision (clé « relie » figée)");
r = await essaie(u.nani, "update demandes_site set decision = decision || '{\"final\":{\"total\":1}}' where id = $1", [qAnnaBis]);
ok(!r.ok, "la clé « final » d'une demande confirmée à l'écran est figée");
r = await essaie(u.nani, "update demandes_site set decision = decision || '{\"note\":\"vu\"}' where id = $1", [qAnnaBis]);
ok(r.ok && r.n === 1, "le reste de la décision s'écrit encore");
const qForge = await demande("secret", "+447700900123");
r = await essaie(u.nani, "update demandes_site set statut = 'confirmee', dossier_id = $2, decision = jsonb_build_object('relie', jsonb_build_object('le', now())) where id = $1", [qForge, dAnna2]);
ok(!r.ok, "une personne ne pose pas la clé « relie » elle-même (le lien défaisable vient seulement de demande_site_relier)");
ok((await etatDemande(qC)).dossier_id === dC, "… la demande garde son dossier");

console.log("== Annuler un lien (24 heures) ==");
const delier = (user, dem) => essaie(user, "select demande_site_delier($1) r", [dem]);
r = await delier(u.lecteur, qC);
ok(motif(r) === "droit", "un rôle qui lit sans écrire les dossiers n'annule rien");
r = await delier(u.ztp, qC);
ok(motif(r) === "introuvable", "ZTP non plus");
r = await delier(u.nani, qAnnaBis);
ok(motif(r) === "pas_relie", "une demande confirmée à l'écran ne se délie pas ici (elle n'a pas de lien posé d'office)");
r = await delier(u.mook, qC);
q = await etatDemande(qC);
ok(motif(r) === "delie" && q.statut === "nouvelle" && q.dossier_id === null && q.traitee_par === null && !q.decision.relie && q.decision.delie && q.decision.delie.dossier_id === dC, "Mook annule le lien dans ses droits : la demande redevient « nouvelle », sans dossier ni traitement");
ok(!!(await un("select 1 x from dossiers where id = $1", [dC])), "… le dossier reste");
r = await delier(u.nani, qC);
ok(motif(r) === "pas_relie", "rejouée, rien ne change");
r = await relier(u.nani, qC, dC);
ok(motif(r) === "relie", "la demande se relie de nouveau");
await db.query("update demandes_site set decision = jsonb_set(decision, '{relie,le}', to_jsonb(now() - interval '25 hours')) where id = $1", [qC]);
r = await delier(u.nani, qC);
ok(motif(r) === "trop_tard" && (await etatDemande(qC)).statut === "confirmee", "après 24 heures, le lien ne s'annule plus");

console.log("== Chaque entreprise ses éléments ==");
const cPaul = await client("taxi", "Paul", "+33 6 39 98 00 02");
const dPaulTaxi = await dossier("taxi", cPaul);
const qPaulSecret = await demande("secret", "+33639980002");
r = await relier(u.nani, qPaulSecret, dPaulTaxi);
ok(motif(r) === "autre_entreprise", "une demande Secret n'est pas reliée à un dossier Taxi d'un client Taxi");
// Fiche partagée (migration 63) : le dossier Taxi d'une fiche Secret reste un dossier de Taxi.
const wMia = await ranger("+447700900200", "Mia");
const cMia = await client("secret", "Mia", "+44 7700 900200");
const dMiaTaxi = await dossier("taxi", cMia);
const qMiaSecret = await demande("secret", "+447700900200");
r = await relier(u.nani, qMiaSecret, dMiaTaxi);
ok(motif(r) === "autre_entreprise", "ni à un dossier Taxi d'une fiche Secret partagée");
await db.exec(`delete from partages_clients where organisation_id = '${ORG}' and source_id in ('${ent.secret}', '${ent.taxi}') and cible_id in ('${ent.secret}', '${ent.taxi}')`);
r = await relier(u.nani, qMiaSecret, dMiaTaxi);
ok(motif(r) === "autre_entreprise", "… ni sans le partage (client non partagé)");
await db.exec(`insert into partages_clients (source_id, cible_id, organisation_id) values ('${ent.secret}', '${ent.taxi}', '${ORG}'), ('${ent.taxi}', '${ent.secret}', '${ORG}') on conflict do nothing`);
ok((await etatDemande(qPaulSecret)).statut === "nouvelle" && (await etatDemande(qMiaSecret)).statut === "nouvelle", "… les deux demandes restent à traiter");
r = await confirmerEcran(u.nani, qPaulSecret, dPaulTaxi);
ok(!r.ok || r.n === 0, "l'écran non plus ne relie pas une demande Secret à un dossier Taxi (politique de la migration 30)");
const qMiaTaxi = await demande("taxi", "+447700900200");
r = await relier(u.nani, qMiaTaxi, dMiaTaxi);
ok(motif(r) === "relie", "la demande Taxi de Mia se relie au dossier Taxi de sa fiche partagée");

console.log("== Le numéro ==");
// Sonde A (l'hôtel est typé « partenaire » : « hotel » et « chauffeur » n'existent plus depuis la migration 110, demande de Jérémy du
// 22.11.2026) : une conversation d'hôtel reliée au dossier de l'invité X ne donne pas son numéro au dossier (la réception réserve pour Y).
const wHotel = await ranger("+6675111222");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1, type_contact = 'partenaire' where id = $2", [ent.secret, wHotel]), "ligne 202 : u.nani, \"update whatsapp_conversations set entite_id = $1, type_contact = 'partenaire' where id", true);
const cX = await client("secret", "InviteX", "+33 6 00 00 00 01");
const dX = await dossier("secret", cX);
exige(await essaie(u.nani, "update whatsapp_conversations set client_id = $1, dossier_id = $2 where id = $3", [cX, dX, wHotel]), "ligne 205 : u.nani, \"update whatsapp_conversations set client_id = $1, dossier_id = $2 where id = $3\",", true);
ok((await conv(wHotel)).dossier_id === dX, "sonde A : la conversation de l'hôtel est reliée au dossier de l'invité X");
const qHotel = await demande("secret", "+6675111222");
r = await relier(u.nani, qHotel, dX);
ok(motif(r) === "numero" && (await etatDemande(qHotel)).statut === "nouvelle", "sonde A : la demande de l'hôtel (pour l'invité Y) n'est pas reliée au dossier de X");
exige(await essaie(u.nani, "update whatsapp_conversations set type_contact = null, reponses = 'jamais' where id = $1", [wHotel]), "ligne 210 : u.nani, \"update whatsapp_conversations set type_contact = null, reponses = 'jamais' where ", true);
r = await relier(u.nani, qHotel, dX);
ok(motif(r) === "numero", "un contact personnel relié au dossier ne donne pas son numéro non plus");
const qAutre = await demande("secret", "+12025550199");
r = await relier(u.nani, qAutre, dAnna2);
ok(motif(r) === "numero", "un autre numéro ne se relie pas");
const cThai = await client("secret", "Somsak", "081 234 5678");
const dThai = await dossier("secret", cThai);
const qThai = await demande("secret", "+66812345678");
r = await relier(u.nani, qThai, dThai);
ok(motif(r) === "relie", "« 081 234 5678 » et « +66 81 234 5678 » : même client (9 derniers chiffres)");
// Numéro absent de la fiche, mais conversation WhatsApp déjà reliée à ce dossier (relierWhatsApp passe avant dans l'Assistant).
const cSans = await client("secret", "Jade", null);
const dSans = await dossier("secret", cSans);
const wJade = await ranger("+12025550199", "Jade");
await db.query("update whatsapp_conversations set entite_id = $1, entite_source = 'manuel', client_id = $2, dossier_id = $3 where id = $4", [ent.secret, cSans, dSans, wJade]);
r = await relier(u.nani, qAutre, dSans);
ok(motif(r) === "relie", "le numéro de la conversation WhatsApp reliée au dossier compte aussi");
const qSansNumero = await demande("secret", null);
r = await relier(u.nani, qSansNumero, dAnna2);
ok(motif(r) === "numero", "une demande sans numéro ne se relie pas d'office");
const dAnnule = await dossier("secret", cAnna, { annule: true });
const qAnnule = await demande("secret", "+447700900123");
r = await relier(u.nani, qAnnule, dAnnule);
ok(motif(r) === "annule", "jamais à un dossier annulé");

console.log("== Droits ==");
const qMook = await demande("secret", "+447700900123");
const dMook = await dossier("secret", cAnna);
r = await relier(u.mook, qMook, dMook);
ok(motif(r) === "relie", "Mook relie une demande Secret dans ses droits (elle confirme déjà à l'écran)");
const qTaxiMook = await demande("taxi", "+447700900200");
r = await relier(u.mook, qTaxiMook, dMiaTaxi);
ok(motif(r) === "introuvable", "Mook ne relie pas une demande Taxi (pas de rôle chez Taxi)");
r = await relier(u.adminSecret, qTaxiMook, dMiaTaxi);
ok(motif(r) === "introuvable", "l'administratrice de Secret seule non plus");
// Sonde D : pas d'oracle sur les dossiers d'une entreprise qu'on ne lit pas.
const qD = await demande("secret", "+447700900200");
r = await relier(u.adminSecret, qD, dMiaTaxi);
ok(motif(r) === "introuvable", "sonde D : un dossier Taxi est « introuvable » pour qui ne lit pas Taxi (pas « autre_entreprise »)");
r = await relier(u.adminSecret, qD, "00000000-0000-4000-8000-000000000000");
ok(motif(r) === "introuvable", "sonde D : la même réponse qu'un dossier qui n'existe pas");
r = await relier(u.nani, qD, dMiaTaxi);
ok(motif(r) === "autre_entreprise", "Nani, qui lit Taxi, apprend que c'est l'autre entreprise");
const qZtpEssai = await demande("secret", "+447700900123");
r = await relier(u.ztp, qZtpEssai, dAnna2);
ok(motif(r) === "introuvable", "l'administrateur de ZTP ne relie aucune demande de Secret");
const qLecteur = await demande("secret", "+447700900123");
r = await relier(u.lecteur, qLecteur, dAnna2);
ok(motif(r) === "droit", "un rôle qui lit sans écrire les dossiers ne relie rien");
ok((await etatDemande(qLecteur)).statut === "nouvelle" && (await etatDemande(qTaxiMook)).statut === "nouvelle", "… les demandes refusées restent « nouvelle »");
r = await essaie(u.mook, "select count(*)::int n from whatsapp_conversations");
ok(r.ok && r.rows[0].n === 0, "Mook ne voit aucune conversation WhatsApp");

// ---- 2. Demande acceptée : la conversation WhatsApp ----------------------------------------------------------------------------------
console.log("== Conversation reliée après la demande ==");
const wLucia = await ranger("+12025550147", "Lucia");
ok((await conv(wLucia)).entite_id === null, "la conversation de Lucia est à trier");
const cLucia = await client("secret", "Lucia", "+1 202 555 0147");
const dLucia = await dossier("secret", cLucia);
const qLucia = await demande("secret", "+12025550147");
r = await relierWa(u.nani, qLucia);
ok(motif(r) === "non_confirmee", "une demande pas encore confirmée ne relie pas la conversation");
await confirmerEcran(u.nani, qLucia, dLucia);
r = await relierWa(u.mook, qLucia);
ok(motif(r) === "droit_whatsapp", "Mook confirme, mais ne relie pas la conversation (pas la boîte)");
r = await relierWa(u.lecteur, qLucia);
ok(motif(r) === "droit", "un rôle sans « dossiers.ecrire » non plus");
r = await relierWa(u.ztp, qLucia);
ok(motif(r) === "introuvable", "ZTP non plus");
ok((await conv(wLucia)).dossier_id === null, "… la conversation n'a pas bougé");
r = await relierWa(u.nani, qLucia);
let c = await conv(wLucia);
ok(motif(r) === "relie" && c.entite_id === ent.secret && c.client_id === cLucia && c.dossier_id === dLucia, "Nani : la conversation à trier se range chez Secret, reliée au client et au dossier" + ` (${motif(r)})`);
ok(c.entite_source === "client", "sonde E : rangée pour le client d'une demande acceptée, la source est « client » (pas « manuel »)");
const main = await essaie(u.nani, "update whatsapp_conversations set entite_id = $1 where id = $2 returning entite_source", [ent.taxi, wLucia]);
ok(main.ok && main.rows[0].entite_source === "manuel", "… un rangement à la main par Nani reste « manuel »");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1, client_id = $2, dossier_id = $3 where id = $4", [ent.secret, cLucia, dLucia, wLucia]), "ligne 287 : u.nani, \"update whatsapp_conversations set entite_id = $1, client_id = $2, dossier_id = $3", true);
ok(r.rows[0].r.conversation && r.rows[0].r.conversation.id === wLucia && !("resume" in r.rows[0].r.conversation), "… la fonction rend seulement la liaison");
r = await relierWa(u.nani, qLucia);
ok(motif(r) === "deja_fait" && r.rows[0].r.relie === true, "rejouée, rien ne change (déjà fait)");

console.log("== Nani garde sa liaison ==");
const cTom = await client("taxi", "Tom", "+44 7700 900311");
const dTom1 = await dossier("taxi", cTom);
const dTom2 = await dossier("taxi", cTom);
const wTom = await ranger("+447700900311", "Tom");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1 where id = $2", [ent.taxi, wTom]), "ligne 297 : u.nani, \"update whatsapp_conversations set entite_id = $1 where id = $2\", [ent.taxi, wTom]", true);
exige(await essaie(u.nani, "update whatsapp_conversations set client_id = $1, dossier_id = $2 where id = $3", [cTom, dTom1, wTom]), "ligne 298 : u.nani, \"update whatsapp_conversations set client_id = $1, dossier_id = $2 where id = $3\",", true);
const avantTom = await conv(wTom);
ok(avantTom.entite_id === ent.taxi && avantTom.client_id === cTom && avantTom.dossier_id === dTom1, "Nani a relié la conversation de Tom à son premier dossier Taxi");
const qTom = await demande("taxi", "+447700900311");
await confirmerEcran(u.nani, qTom, dTom2);
r = await relierWa(u.nani, qTom);
ok(motif(r) === "deja_relie" && JSON.stringify(await conv(wTom)) === JSON.stringify(avantTom), "une demande acceptée n'écrase pas le dossier relié par Nani");
const cAutreTom = await client("taxi", "Thomas", "+44 7700 900311");
const dAutreTom = await dossier("taxi", cAutreTom);
const wClient = await ranger("+447700900312", "Client seul");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1 where id = $2", [ent.taxi, wClient]), "ligne 308 : u.nani, \"update whatsapp_conversations set entite_id = $1 where id = $2\", [ent.taxi, wClie", true);
exige(await essaie(u.nani, "update whatsapp_conversations set client_id = $1 where id = $2", [cTom, wClient]), "ligne 309 : u.nani, \"update whatsapp_conversations set client_id = $1 where id = $2\", [cTom, wClient]", true);
const cClient = await client("taxi", "Autre", "+44 7700 900312");
const dClient = await dossier("taxi", cClient);
const qClient = await demande("taxi", "+447700900312");
await confirmerEcran(u.nani, qClient, dClient);
r = await relierWa(u.nani, qClient);
c = await conv(wClient);
ok(motif(r) === "deja_relie" && c.client_id === cTom && c.dossier_id === null, "ni le client choisi par Nani (sans dossier)");
ok(!!dAutreTom, "(dossier d'une autre fiche au même numéro créé pour la suite)");

console.log("== Contact personnel et autres contacts ==");
const wSomchai = await ranger("+447700900844", "Driver Somchai");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1, reponses = 'jamais' where id = $2", [ent.taxi, wSomchai]), "ligne 321 : u.nani, \"update whatsapp_conversations set entite_id = $1, reponses = 'jamais' where id = ", true);
const cSomchai = await client("taxi", "Somchai", "+44 7700 900844");
const dSomchai = await dossier("taxi", cSomchai);
const qSomchai = await demande("taxi", "+447700900844");
await confirmerEcran(u.nani, qSomchai, dSomchai);
r = await relierWa(u.nani, qSomchai);
c = await conv(wSomchai);
ok(motif(r) === "personnel" && c.client_id === null && c.dossier_id === null, "un contact personnel n'est pas relié");
const wChauffeur = await ranger("+447700900845", "Chauffeur");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1, type_contact = 'partenaire' where id = $2", [ent.taxi, wChauffeur]), "ligne 330 : u.nani, \"update whatsapp_conversations set entite_id = $1, type_contact = 'partenaire' wher", true);
const qChauffeur = await demande("taxi", "+447700900845");
const dChauffeur = await dossier("taxi", await client("taxi", "Chauffeur", "+44 7700 900845"));
await confirmerEcran(u.nani, qChauffeur, dChauffeur);
r = await relierWa(u.nani, qChauffeur);
ok(motif(r) === "autre_contact" && (await conv(wChauffeur)).dossier_id === null, "un chauffeur (typé « partenaire » depuis la migration 110, autre que client) non plus");
// Sonde G : une conversation reliée à une fiche partenaire, sans type, n'est pas le client non plus.
const pG = (await un("insert into partenaires (entite_id, nom) values ($1, 'Hotel G') returning id", [ent.taxi])).id;
const wG = await ranger("+447700900846", "Hotel G");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1 where id = $2", [ent.taxi, wG]), "ligne 339 : u.nani, \"update whatsapp_conversations set entite_id = $1 where id = $2\", [ent.taxi, wG]", true);
exige(await essaie(u.nani, "update whatsapp_conversations set partenaire_id = $1 where id = $2", [pG, wG]), "ligne 340 : u.nani, \"update whatsapp_conversations set partenaire_id = $1 where id = $2\", [pG, wG]", true);
ok((await un("select partenaire_id, type_contact from whatsapp_conversations where id = $1", [wG])).partenaire_id === pG, "sonde G : conversation reliée à la fiche d'un hôtel, sans type");
const dG = await dossier("taxi", await client("taxi", "Gg", null));
await db.query("update whatsapp_conversations set dossier_id = $1 where id = $2", [dG, wG]);
const qG = await demande("taxi", "+447700900846");
r = await relier(u.nani, qG, dG);
ok(motif(r) === "numero", "sonde G : son numéro ne relie pas une demande au dossier");
const dG2 = await dossier("taxi", await client("taxi", "Gg2", "+44 7700 900846"));
await confirmerEcran(u.nani, qG, dG2);
r = await relierWa(u.nani, qG);
ok(motif(r) === "autre_contact", "sonde G : ni la conversation à une demande acceptée");
// Une conversation rangée chez Taxi n'est jamais reliée à un dossier Secret.
const wSven = await ranger("+447700900733", "Sven");
exige(await essaie(u.nani, "update whatsapp_conversations set entite_id = $1 where id = $2", [ent.taxi, wSven]), "ligne 353 : u.nani, \"update whatsapp_conversations set entite_id = $1 where id = $2\", [ent.taxi, wSven", true);
const dSven = await dossier("secret", await client("secret", "Sven", "+44 7700 900733"));
const qSven = await demande("secret", "+447700900733");
await confirmerEcran(u.nani, qSven, dSven);
r = await relierWa(u.nani, qSven);
c = await conv(wSven);
ok(motif(r) === "autre_entreprise" && c.entite_id === ent.taxi && c.dossier_id === null, "une demande Secret ne relie pas une conversation rangée chez Taxi");
// Remise à trier par Nani : elle reste à trier.
const wTrie = await ranger("+447700900746", "Trié");
await db.query("update whatsapp_conversations set entite_source = 'manuel' where id = $1", [wTrie]);
const dTrie = await dossier("secret", await client("secret", "Trié", "+44 7700 900746"));
const qTrie = await demande("secret", "+447700900746");
await confirmerEcran(u.nani, qTrie, dTrie);
r = await relierWa(u.nani, qTrie);
ok(motif(r) === "a_trier_par_nani" && (await conv(wTrie)).entite_id === null, "une conversation remise à trier par Nani reste à trier");
// Deux pays, mêmes 9 derniers chiffres : seule la conversation du même indicatif se relie (sonde B de la revue).
const wDouble1 = await ranger("+447700900777", "Double A");
const wDouble2 = await ranger("+337700900777", "Double B");
const dDouble = await dossier("secret", await client("secret", "Double", "+44 7700 900777"));
const qDouble = await demande("secret", "+447700900777");
await confirmerEcran(u.nani, qDouble, dDouble);
r = await relierWa(u.nani, qDouble);
ok(motif(r) === "relie" && (await conv(wDouble1)).dossier_id === dDouble && (await conv(wDouble2)).dossier_id === null, "+44 et +33 aux mêmes 9 chiffres : seule la conversation +44 est reliée");
const wFr = await ranger("+33612345678", "Français");
const cFr = await client("secret", "Francais", "+33612345678");
const cTh = await client("secret", "Thai", "+66612345678");
const dTh = await dossier("secret", cTh);
const qTh = await demande("secret", "+66612345678");
await confirmerEcran(u.nani, qTh, dTh);
r = await relierWa(u.nani, qTh);
ok(motif(r) === "aucune" && (await conv(wFr)).dossier_id === null, "sonde B : la demande thaïe +66 ne relie pas la conversation française +33");
const qTh2 = await demande("secret", "+66612345678");
r = await relier(u.nani, qTh2, await dossier("secret", cFr));
ok(motif(r) === "numero", "sonde B : ni le dossier du client français");

console.log("== Fiche partagée, conversation à trier ==");
ok((await conv(wMia)).entite_id === null, "la conversation de Mia est à trier");
r = await relierWa(u.nani, qMiaTaxi);
c = await conv(wMia);
ok(motif(r) === "relie" && c.entite_id === ent.taxi && c.dossier_id === dMiaTaxi && c.client_id === null, "Taxi : rangée chez Taxi avec le dossier, sans la fiche de Secret (chaque entreprise ses fiches)");
// Sonde F : conversation à trier, fiche Taxi partagée dans un dossier Secret, et un doublon Secret au même numéro. whatsapp_reclasser
// trouverait le doublon par le numéro : il est retiré, la conversation garde seulement le dossier.
const wF = await ranger("+66814440001");
const cTaxiF = await client("taxi", "Partagee", "+66 81 444 0001");
const cDoublonF = await client("secret", "Doublon", "+66 81 444 0001");
const dF = await dossier("secret", cTaxiF);
const qF = await demande("secret", "+66814440001");
await confirmerEcran(u.nani, qF, dF);
r = await relierWa(u.nani, qF);
c = await conv(wF);
ok(motif(r) === "relie" && c.entite_id === ent.secret && c.dossier_id === dF && c.client_id === null && c.client_id !== cDoublonF, "sonde F : fiche partagée, le doublon trouvé par le numéro n'est pas posé (client vide, dossier gardé)");
ok(r.rows[0].r.conversation.client_id === null, "… et la fonction rend la liaison finale");

console.log("== ZTP n'a pas la boîte ==");
if (ent.ztp) {
  await db.query("update entites set publie_site = true where id = $1", [ent.ztp]);
  const cZ = (await un("insert into clients (entite_id, prenom, nom, telephone) values ($1, 'Zoé', 'Z', '+44 7700 900901') returning id", [ent.ztp])).id;
  const dZ = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'ZTP-72', $2) returning id", [ent.ztp, cZ])).id;
  const qZ = (await un("insert into demandes_site (entite_id, marque, produit_id, telephone) values ($1, 'ztp', 'voyage', '+447700900901') returning id", [ent.ztp])).id;
  const wZ = await ranger("+447700900901", "Zoé");
  r = await relier(u.ztp, qZ, dZ);
  ok(motif(r) === "relie", "ZTP relie sa demande à son dossier (dans ses droits)");
  r = await relierWa(u.ztp, qZ);
  ok(motif(r) === "sans_boite" && (await conv(wZ)).entite_id === null, "… mais aucune conversation WhatsApp chez ZTP");
  r = await relierWa(u.nani, qZ);
  ok(motif(r) === "introuvable", "Nani ne touche pas à une demande de ZTP");
  await db.query("update entites set publie_site = false where id = $1", [ent.ztp]);
}

// ---- Se rejoue sans effet -----------------------------------------------------------------------------------------------------------
console.log("== Rejeu et retour ==");
const photo = async () => JSON.stringify([(await db.query("select * from demandes_site order by id")).rows, (await db.query("select * from whatsapp_conversations order by id")).rows]);
const p1 = await photo();
horsEtatFinal("retour arrière et rejeu de la migration 72", 8);
await db.exec(lire("migration-72-demandes-whatsapp.sql"));
await db.exec(lire("migration-72-demandes-whatsapp.sql"));
ok((await photo()) === p1, "la migration 72 se rejoue (deux fois) sans toucher aux données");
r = await confirmerEcran(u.nani, qAnna, dAnna2);
ok(!r.ok, "après le rejeu, une demande confirmée refuse toujours un second dossier");
ok((await un("select count(*)::int n from pg_trigger where tgname = 'une_fois' and tgrelid = 'demandes_site'::regclass")).n === 1, "un seul déclencheur une_fois après le rejeu");

await db.exec(lire("retour-72-demandes-whatsapp.sql"));
ok(!(await un("select 1 x from pg_proc where proname in ('demande_site_relier', 'demande_site_delier', 'whatsapp_relier_apres_demande', 'meme_telephone', 'demandes_site_une_fois')")), "retour : les fonctions sont parties");
ok(!/rangement_client/.test((await un("select prosrc from pg_proc where proname = 'whatsapp_reclasser'")).prosrc), "retour : whatsapp_reclasser revient à la version de la migration 59");
ok((await photo()) === p1, "retour : les liens posés restent (aucune donnée touchée)");
r = await essaie(u.nani, "update demandes_site set decision = '{}' where id = $1", [qAnna]);
ok(r.ok, "retour : la règle d'avant (migration 30) reste en place");
await db.exec(lire("migration-72-demandes-whatsapp.sql"));
r = await relier(u.nani, await demande("secret", "+447700900123"), dAnna2);
ok(motif(r) === "relie", "la migration 72 se rejoue après le retour");

console.log(echecs ? `${echecs} échec(s)` : "tout est ok");
process.exit(echecs ? 1 : 0);
