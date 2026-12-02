// Vérifie la migration 247 (second facteur de connexion) sur un Postgres en mémoire, toutes migrations jouées, avec les deux tables de Supabase
// Auth que ses fonctions lisent (auth.mfa_factors, auth.sessions). Deux organisations fictives.
//   * la migration se rejoue, son retour rend la base d'avant et ne laisse personne dehors ;
//   * juste après elle, réglages éteints et sans facteur, chaque compte voit exactement ce qu'il voyait ;
//   * la matrice : sept comptes, avec et sans facteur, réglage éteint, délai de grâce, date passée, session aal1 et aal2. Chaque essai est comparé
//     à ce que le même compte voyait avant la migration (témoin) ou à une session fermée ;
//   * les codes de secours, le retrait par une autre personne, les réglages, le journal et les alertes ;
//   * les mutations : sans la condition aal2, ou sans la greffe dans une fonction d'identité, la matrice rougit.
// Ce qu'il ne prouve pas : un vrai jeton et un vrai code, voir docs/gestion/second-facteur.md (essai sur un vrai projet).
//   cp <repo>/docs/gestion/verif-{migrations,second-facteur}.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-second-facteur.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import * as outils from "./verif-migrations.mjs";
const { migrations, HARNAIS_SUPABASE, empreinte } = outils;
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M = "migration-247-second-facteur.sql", RETOUR = "retour-247-second-facteur.sql";

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
// Comme Supabase Auth : le statut est un type énuméré, une session supprimée emporte ses jetons de rafraîchissement.
await db.exec(`create type auth.factor_status as enum ('unverified', 'verified');
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, friendly_name text, status auth.factor_status not null, created_at timestamptz default now());
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade);
create table auth.refresh_tokens (id uuid primary key default gen_random_uuid(), session_id uuid references auth.sessions (id) on delete cascade);`);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const liste = migrations(W);
const rang = liste.indexOf(M);

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
// Une requête comme PostgREST la joue : le rôle, l'identifiant et les déclarations du jeton. `niveau` null : un jeton sans « aal ».
// Chaque personne a une session, dont l'identifiant est le sien, sauf quand l'essai en donne une : elle doit exister comme dans Supabase Auth.
const sous = async (u, niveau, sql, params = [], session = u) => {
  if (session === u) await db.query("insert into auth.sessions (id, user_id) select $1, $1 where exists (select 1 from auth.users where id = $1) on conflict do nothing", [u]);
  const jeton = JSON.stringify({ sub: u, role: "authenticated", ...(niveau ? { aal: niveau } : {}), ...(session ? { session_id: session } : {}) });
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false), set_config('request.jwt.claims', '${jeton}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false);"); }
};

// ---- Les comptes, posés avant la migration ------------------------------------------------------------------------------------------------
for (const f of liste.slice(0, rang)) await db.exec(lire(f));
const compte = async (email) => (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
const agence = async (nom) => {
  const org = (await un("insert into organisations (nom, fuseau, langue) values ($1, 'Europe/Lisbon', 'en') returning id", [nom])).id;
  const ent = (await un("insert into entites (nom, slug, actif, ordre, organisation_id) values ($1, 'principale', true, 1, $2) returning id", [nom, org])).id;
  const role = (await un("insert into roles (entite_id, nom, description, portee, permissions) values ($1, 'Bureau', '', 'toute', '{clients.lire,clients.ecrire,dossiers.lire}') returning id", [ent])).id;
  const profil = async (quoi, admin = false) => {
    const id = await compte(`${quoi}@${nom}.test`);
    await db.query("update profils set organisation_id = $2, super_admin = $3, nom = $4 where user_id = $1", [id, org, admin, `${quoi} ${nom}`]);
    return id;
  };
  const a = { org, ent, role, admin: await profil("admin", true), admin2: await profil("admin2", true), employe: await profil("employe"), partenaire: await profil("partenaire"), desactive: await profil("desactive", true) };
  await db.query("update profils set actif = false where user_id = $1", [a.desactive]);
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [a.employe, ent, role]);
  await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"fonctionnement\": \"taxi\"}')", [ent]);
  const part = (await un("insert into partenaires (entite_id, nom) values ($1, 'Chauffeur') returning id", [ent])).id;
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [a.partenaire, part]);
  await db.query("insert into clients (entite_id, nom) values ($1, 'Client un'), ($1, 'Client deux')", [ent]);
  return a;
};
const A = await agence("corail"), B = await agence("pin");
const editeur = await compte("editeur@logiciel.test"), editeur2 = await compte("editeur2@logiciel.test");
await db.query("update profils set plateforme = true where user_id = any($1)", [[editeur, editeur2]]);
const COMPTES = { "éditeur": editeur, "administratrice": A.admin, "employé": A.employe, "accès partenaire": A.partenaire, "compte désactivé": A.desactive, "administratrice d'une autre organisation": B.admin, "employé d'une autre organisation": B.employe };
const CONCERNES = { "éditeur": null, "administratrice": A.org };

// Ce qu'une session atteint : des tables, des fonctions, une écriture. Le même relevé sert de témoin.
const RELEVE = [
  "select count(*)::int v from clients", "select count(*)::int v from organisations", "select count(*)::int v from profils", "select count(*)::int v from entites",
  "select count(*)::int v from membres", "select count(*)::int v from notifications_types", "select count(*)::int v from plateforme_reglages", "select count(*)::int v from partenaires_acces", "select (count(*) > 0)::int v from journal",
  "select est_super_admin() v", "select est_plateforme() v", "select mon_organisation() v", "select count(*)::int v from clients_plateforme()", "select count(*)::int v from partenaire_mon_acces()",
];
const atteint = async (u, niveau) => {
  const vu = [];
  for (const sql of RELEVE) {
    const r = await sous(u, niveau, sql);
    vu.push(r.ok ? r.rows[0].v : r.code);
  }
  await db.exec("begin");
  const e = await sous(u, niveau, "update clients set nom = nom");
  vu.push(e.ok ? e.n : e.code);
  await db.exec("rollback");
  return JSON.stringify(vu);
};
const temoins = {};
for (const [nom, u] of Object.entries(COMPTES)) temoins[nom] = await atteint(u, "aal1");
const ferme = async (u, vu) => {
  const v = JSON.parse(vu);
  // Sa propre fiche, et rien d'autre : zéro, faux, vide ou refus partout.
  return v[2] === 1 && v.every((x, i) => i === 2 || x === 0 || x === false || x === null || x === "42501");
};
ok(new Set(Object.values(temoins)).size >= 5 && !(await ferme(A.admin, temoins["administratrice"])), "les témoins : chaque compte voit autre chose, l'administratrice voit son agence");

// ---- La migration, son rejeu, son retour --------------------------------------------------------------------------------------------------
console.log("== Migration 247 et retour ==");
const tri = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, k.startsWith("relation ") || / \(r\)$/.test(k) ? String(v).split(/[ ,]/).sort().join() : v])));
const avant = await empreinte(db);
await db.exec(lire(M));
const apres = await empreinte(db);
ok(tri(apres) !== tri(avant), "la migration change la base");
await db.exec(lire(M));
ok(tri(await empreinte(db)) === tri(apres), "elle se rejoue sans rien changer");
for (const [nom, u] of Object.entries(COMPTES)) for (const niveau of ["aal1", "aal2", null]) ok((await atteint(u, niveau)) === temoins[nom], `réglages éteints, sans facteur, session ${niveau || "sans niveau"} : ${nom} voit exactement ce qu'il voyait avant`);
ok((await un("select count(*)::int n from second_facteur_exigences")).n === 0, "aucun réglage n'est allumé par la migration");
{
  // Retour avec tout allumé : des facteurs, des exigences dépassées, des codes. Personne ne reste dehors.
  await db.query("insert into auth.mfa_factors (user_id, status) select x, 'verified' from unnest($1::uuid[]) x", [[A.admin, A.employe]]);
  await db.query("insert into second_facteur_exigences (organisation_id, exige_le) values (null, now() - interval '1 day'), ($1, now() - interval '1 day')", [A.org]);
  ok((await ferme(A.admin, await atteint(A.admin, "aal1"))) && (await ferme(editeur, await atteint(editeur, "aal1"))), "avant le retour : administratrice et éditeur bien fermés en aal1 (témoin)");
  // Garde d'ordre du chargeur, quand il l'a : ces huit vérifications portent exprès sur la base après le retour.
  outils.horsEtatFinal?.("le retour de la 247 rend la base d'avant et ne laisse personne dehors", 8);
  await db.exec(lire(RETOUR));
  ok(tri(await empreinte(db)) === tri(avant) && (await un("select count(*)::int n from pg_trigger where tgrelid = 'auth.mfa_factors'::regclass and not tgisinternal")).n === 0, "le retour rend le schéma d'avant, politiques, fonctions et droits compris, sans déclencheur sur la table du service d'authentification");
  for (const [nom, u] of Object.entries(COMPTES)) ok((await atteint(u, "aal1")) === temoins[nom], `après le retour, ${nom} voit ce qu'il voyait, facteur ou exigence compris`);
  await db.exec("delete from auth.mfa_factors");
}
// Les migrations suivantes, comme en production.
for (const f of liste.slice(rang)) await db.exec(lire(f));
for (const [nom, u] of Object.entries(COMPTES)) if ((await atteint(u, "aal1")) !== temoins[nom]) temoins[nom] = await atteint(u, "aal1");

// ---- La matrice ---------------------------------------------------------------------------------------------------------------------------
// Posé sans déclencheur : l'alerte d'activation a ses propres essais, plus bas.
const facteur = async (u, oui, statut = "verified") => {
  await db.exec("set session_replication_role = replica");
  await db.query("delete from auth.mfa_factors where user_id = $1", [u]);
  if (oui) await db.query("insert into auth.mfa_factors (user_id, friendly_name, status) values ($1, 'Téléphone', $2)", [u, statut]);
  await db.exec("set session_replication_role = origin");
};
const regler = async (etat) => {
  await db.exec("delete from second_facteur_exigences");
  if (etat !== "éteint") await db.query(`insert into second_facteur_exigences (organisation_id, exige_le) select x, now() ${etat === "grâce" ? "+" : "-"} interval '3 days' from unnest($1::uuid[]) x`, [[null, A.org]]);
};
// `compter` : rend le nombre d'écarts au lieu de les afficher (mutations).
async function matrice({ compter = false } = {}) {
  let ecarts = 0;
  for (const reglage of ["éteint", "grâce", "passé"]) {
    await regler(reglage);
    for (const [nom, u] of Object.entries(COMPTES)) {
      for (const avec of [false, true]) {
        await facteur(u, avec);
        for (const niveau of ["aal1", "aal2"]) {
          // Avec un facteur : la session doit être aal2. Sans : admise, sauf si un réglage dont la date est passée concerne ce compte.
          const admise = avec ? niveau === "aal2" : !(reglage === "passé" && nom in CONCERNES);
          const vu = await atteint(u, niveau);
          const bon = admise ? vu === temoins[nom] : nom === "compte désactivé" ? vu === temoins[nom] || (await ferme(u, vu)) : await ferme(u, vu);
          const etat = (await sous(u, niveau, "select mon_second_facteur() e")).rows[0].e;
          const dit = nom === "compte désactivé" ? etat === null : etat.admise === admise && etat.actif === avec && etat.exige === (reglage === "passé" && nom in CONCERNES) && (etat.exige_le !== null) === (reglage !== "éteint" && nom in CONCERNES);
          if (!bon || !dit) ecarts++;
          if (!compter) ok(bon && dit, `${nom} · ${avec ? "avec" : "sans"} facteur · réglage ${reglage} · ${niveau} : ${admise ? "comme avant" : "sa fiche et rien d'autre"}${bon && dit ? "" : ` (${vu}, ${JSON.stringify(etat)})`}`);
        }
        await facteur(u, false);
      }
    }
  }
  await regler("éteint");
  return ecarts;
}
console.log("== Matrice des comptes ==");
await matrice();
{
  await regler("passé");
  await facteur(A.admin, true, "unverified");
  ok(await ferme(A.admin, await atteint(A.admin, "aal2")), "un appareil commencé et jamais confirmé ne compte pas");
  await facteur(A.admin, true);
  ok((await atteint(A.admin, "aal2")) === temoins["administratrice"], "dernier facteur : avant le retrait, l'administratrice travaille (témoin)");
  await facteur(A.admin, false);
  {
    // La réponse gardée le temps d'une instruction ne survit ni à la personne suivante ni à l'instruction suivante, dans la même transaction.
    await facteur(A.admin, true);
    await db.exec("begin");
    const vu = [];
    // L'horloge de la base en mémoire avance par millisecondes (Postgres : par microsecondes) : deux instructions n'y partagent pas leur instant.
    const battre = () => new Promise((fin) => setTimeout(fin, 5));
    for (const [u, n] of [[A.admin, "aal2"], [A.admin, "aal1"], [A.employe, "aal1"], [A.admin, "aal2"]]) await battre(), vu.push((await sous(u, n, "select session_admise() a, est_super_admin() s")).rows[0]);
    await db.exec("delete from auth.mfa_factors where user_id = '" + A.admin + "'");
    await battre();
    vu.push((await sous(A.admin, "aal2", "select session_admise() a, est_super_admin() s")).rows[0]);
    await db.exec("rollback");
    ok(JSON.stringify(vu.map((x) => [x.a, x.s])) === "[[true,true],[false,false],[true,false],[true,true],[false,false]]", `la réponse se relit à chaque instruction, même dans une transaction (${JSON.stringify(vu)})`);
    await facteur(A.admin, false);
  }
  {
    // Le temps réel juge tous ses abonnés dans une seule instruction, en changeant de jeton entre chacun : deux sessions d'une même personne,
    // l'une avec le code et l'autre sans, n'ont jamais la même réponse.
    await facteur(A.admin, true);
    await db.query("insert into auth.sessions (id, user_id) values ($1, $1) on conflict do nothing", [A.admin]);
    await db.exec(`create or replace function essai_abonnes(niveaux text[]) returns boolean[] language plpgsql as $$
      declare n text; r boolean[] := '{}';
      begin
        perform set_config('request.jwt.claim.sub', '${A.admin}', true);
        foreach n in array niveaux loop
          perform set_config('request.jwt.claims', jsonb_build_object('sub', '${A.admin}', 'aal', n, 'session_id', '${A.admin}')::text, true);
          r := r || (session_admise() and est_super_admin());
        end loop;
        perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
        return r;
      end $$`);
    for (const ordre of [["aal2", "aal1"], ["aal1", "aal2"], ["aal1", "aal2", "aal1", "aal2"]]) {
      const r = (await un("select essai_abonnes($1) r", [ordre])).r;
      ok(JSON.stringify(r) === JSON.stringify(ordre.map((n) => n === "aal2")), `temps réel, une instruction pour ${ordre.join(", ")} : chacun sa réponse (${r})`);
    }
    await db.exec("drop function essai_abonnes(text[])");
    await facteur(A.admin, false);
  }
  ok(await ferme(A.admin, await atteint(A.admin, "aal2")), "dernier facteur retiré pendant que c'est exigé : fermé aussitôt, même avec un jeton encore aal2");
  ok((await sous(A.admin, "aal1", "select mon_second_facteur() e")).rows[0].e.exige === true, "et elle lit ce qu'il lui reste à faire");
  ok((await atteint(B.admin, "aal1")) === temoins["administratrice d'une autre organisation"], "le réglage d'une organisation ne touche pas l'autre");
  await regler("éteint");
  await facteur(A.admin, true);
  for (const sql of ["select abonner_rappels('https://push.test/x', 'a', 'b')", "select signaler_presence()"]) {
    ok((await sous(A.admin, "aal1", sql)).code === "42501" && (await sous(A.admin, "aal2", sql)).ok, `${sql.slice(7, 25)}… : refusé en aal1, accepté en aal2`);
  }
  // Les fonctions qui n'écrivent que par l'identifiant : fermées par le déclencheur commun, sans être réécrites.
  // choisir_ma_langue : la même chose avec le thaï (migration 237), quand elle est là.
  const langues = ["select definir_ma_langue('en')", ...((await un("select to_regprocedure('public.choisir_ma_langue(text)') f")).f ? ["select choisir_ma_langue('en')"] : [])];
  for (const sql of [...langues, "select definir_rappel_h1(false)"]) ok((await sous(A.admin, "aal1", sql)).code === "42501" && (await sous(A.admin, "aal2", sql)).ok && (await sous(A.employe, "aal1", sql)).ok, `${sql.slice(7)} : refusé sans le code, accepté avec, accepté pour un compte ordinaire`);
  await facteur(A.admin, false);
  // Les chemins sans personne connectée : clé de service, tâches planifiées.
  await regler("passé");
  await db.exec("set role service_role");
  const service = (await db.query("select count(*)::int n from clients where entite_id = $1", [A.ent])).rows[0].n;
  // La fonction « invitation » et les rappels écrivent avec cette clé dans les tables gardées.
  let ecrits = 0;
  for (const sql of ["update profils set nom = nom", "update membres set role_id = role_id", "delete from abonnements_push where false", "update notifications_presence set vu_le = vu_le"]) await db.query(sql).then(() => ecrits++, (e) => console.log("  ", sql, e.message));
  await db.exec("reset role");
  ok(ecrits === 4, "clé de service : elle écrit toujours dans les tables gardées, exigence dépassée ou non");
  ok(service === 2 && (await db.query("select * from partenaire_acces_de($1)", [A.partenaire])).rows.length === 1, "clé de service et tâches planifiées : rien ne change");
  await regler("éteint");
}

// ---- Codes de secours ---------------------------------------------------------------------------------------------------------------------
console.log("== Codes de secours ==");
const journal = async () => (await db.query("select organisation_id o, user_id par, action a, cible, libelle, details d from journal where table_name = 'comptes' order by id")).rows;
const alertes = async () => (await db.query("select user_id u, titre, corps, titre_push, corps_push, type from notifications order by user_id")).rows;
const vider = () => db.exec("delete from notifications; delete from journal where table_name = 'comptes'");
const vider2 = () => db.exec("delete from notifications");
const qui = (l) => l.map((x) => x.u).sort().join();
const attendus = (...u) => u.sort().join();
const PERSONNEL = /@|[0-9a-f]{8}-[0-9a-f]{4}/i;
// L'écran verrouillé ne dit ni qui ni où : ni nom, ni adresse, ni organisation (règle de la migration 242). Le centre, lui, nomme l'organisation.
// Avec la migration 244, l'alerte vient de alerter_compte (son texte nomme l'écran Administration) et non du repli par notifier().
const aEvenement = liste.includes("migration-244-profils-alertes.sql");
const ecranVerrouille = (l, nommee = true) => l.length > 0 && l.every((x) => x.titre_push && x.corps_push && !PERSONNEL.test(x.titre_push + x.corps_push) && !/corail|pin\b|admin2?|employe|editeur/i.test(`${x.titre_push} ${x.corps_push}`)) && l.some((x) => /corail/.test(x.corps)) === nommee;
{
  for (const [cas, avec, niveau] of [["sans facteur", false, "aal2"], ["session aal1", true, "aal1"]]) {
    await facteur(A.admin, avec);
    ok((await sous(A.admin, niveau, "select creer_codes_secours()")).code === "42501", `créer ses codes, ${cas} : refusé`);
  }
  await facteur(A.admin, true);
  const r = await sous(A.admin, "aal2", "select creer_codes_secours() c");
  const codes = r.rows[0].c;
  ok((await journal()).some((x) => x.a === "codes_secours_crees" && x.par === A.admin), "créer ses codes, donc activer, s'écrit au journal, sans les codes");
  ok(codes.length === 10 && new Set(codes).size === 10 && codes.every((c) => /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/.test(c)), "dix codes différents, seize signes sans I, O, 0 ni 1");
  const enBase = JSON.stringify((await db.query("select encode(empreinte, 'hex') e, encode(empreinte, 'escape') x, sel from second_facteur_codes")).rows);
  ok(codes.every((c) => !enBase.includes(c) && !enBase.includes(c.replaceAll("-", ""))), "en base, aucun code lisible : empreinte et sel");
  for (const t of ["second_facteur_codes", "second_facteur_exigences", "second_facteur_revocations"]) for (const geste of [`select * from ${t}`, `delete from ${t}`]) ok((await sous(A.admin, "aal2", geste)).code === "42501", `« ${geste} » par l'API : refusé`);
  const s1 = (await un("insert into auth.sessions (user_id) values ($1) returning id", [A.admin])).id, s2 = (await un("insert into auth.sessions (user_id) values ($1) returning id", [A.admin])).id;
  const sB = (await un("insert into auth.sessions (user_id) values ($1) returning id", [B.admin])).id;
  await db.query("insert into auth.refresh_tokens (session_id) values ($1), ($2)", [s1, s2]);
  await vider();
  const faux = await sous(A.admin, "aal1", "select utiliser_code_secours('AAAA-AAAA-AAAA-AAAA') r", [], s1);
  ok(faux.rows[0].r.ok === false && faux.rows[0].r.erreur === "code_faux" && (await journal())[0]?.a === "code_secours_refuse", "un code faux : refusé, écrit au journal");
  await facteur(B.admin, true);
  ok((await sous(B.admin, "aal1", "select utiliser_code_secours($1) r", [codes[0]])).rows[0].r.ok === false, "le code d'une autre personne : refusé");
  await facteur(B.admin, false);
  await vider();
  const bon = await sous(A.admin, "aal1", "select utiliser_code_secours($1) r", [` ${codes[0].toLowerCase().replaceAll("-", " ")} `], s1);
  ok(bon.rows[0].r.ok === true && bon.rows[0].r.codes === 9, "un bon code, recopié en minuscules et sans tirets : accepté, neuf restent");
  ok((await un("select count(*)::int n from auth.mfa_factors where user_id = $1", [A.admin])).n === 0, "ses appareils sont retirés");
  ok((await db.query("select id from auth.sessions where user_id = any($1)", [[A.admin, B.admin]])).rows.map((x) => x.id).sort().join() === attendus(s1, sB, B.admin) && (await un("select count(*)::int n from auth.refresh_tokens")).n === 1, "ses autres sessions sont fermées, la sienne reste, celles des autres aussi");
  ok((await sous(A.admin, "aal1", "select count(*)::int n from clients", [], s1)).rows[0].n === 2, "réglage éteint : elle travaille aussitôt, dans la session gardée");
  // Avant même d'activer le nouveau téléphone : le jeton de l'ancien est fermé, un jeton émis ensuite pour une nouvelle session passe.
  for (const niveau of ["aal2", "aal1"]) ok((await sous(A.admin, niveau, "select count(*)::int n from clients", [], s2)).rows[0].n === 0 && (await sous(A.admin, niveau, "select mon_second_facteur() e", [], s2)).rows[0].e.fermee === true, `aussitôt après le secours, le jeton ${niveau} du téléphone perdu ne lit rien et sait que sa session est fermée`);
  ok((await atteint(A.admin, "aal1")) === temoins["administratrice"] && (await sous(A.admin, "aal1", "select mon_second_facteur() e")).rows[0].e.fermee === false, "une nouvelle connexion marche normalement");
  {
    // Le téléphone perdu (session s2, jeton aal2 encore valable une heure) après le secours et l'activation du nouveau (session s1).
    await facteur(A.admin, true);
    const perdu = async (sql) => sous(A.admin, "aal2", sql, [], s2), neuf = async (sql) => sous(A.admin, "aal2", sql, [], s1);
    ok((await perdu("select count(*)::int n from clients")).rows[0].n === 0 && (await neuf("select count(*)::int n from clients")).rows[0].n === 2, "le jeton du téléphone perdu ne lit plus rien dès que le nouveau est actif, la nouvelle session travaille (témoin)");
    ok((await perdu("select creer_codes_secours()")).code === "42501" && (await un("select count(*)::int n from second_facteur_codes where user_id = $1", [A.admin])).n === 9, "il ne remplace pas les codes de secours");
    ok((await perdu("select regler_second_facteur(null, false)")).code === "42501" && (await sous(A.admin, "aal2", "select retirer_second_facteur($1)", [A.employe], s2)).code === "42501", "ni ne règle, ni ne retire le facteur d'une autre personne");
    ok((await sous(A.admin, "aal2", "select session_admise() a", [], null)).rows[0].a === false && (await sous(A.admin, "aal2", "select session_admise() a", [], sB)).rows[0].a === false, "un jeton sans session, ou avec celle d'une autre personne : non admis");
    await facteur(A.admin, false);
  }
  const j = await journal(), al = await alertes();
  ok(j.length === 1 && j[0].a === "code_secours_utilise" && j[0].o === A.org && j[0].par === A.admin && j[0].libelle === "admin corail" && !/@/.test(JSON.stringify(j)), "une ligne au journal, sans adresse");
  ok(qui(al) === attendus(A.admin, A.admin2, editeur, editeur2) && al.every((x) => x.type === "compte.acces_modifie"), "alerte à l'administration, elle comprise, et à l'éditeur");
  ok(ecranVerrouille(al), `code de secours : rien sur l'organisation ni sur la personne à l'écran verrouillé (${al[0]?.titre_push} / ${al[0]?.corps_push})`);
  await facteur(A.admin, true);
  ok((await sous(A.admin, "aal1", "select utiliser_code_secours($1) r", [codes[0]])).rows[0].r.ok === false, "le même code une seconde fois : refusé");
  await regler("passé");
  ok((await sous(A.admin, "aal1", "select utiliser_code_secours($1) r", [codes[1]])).rows[0].r.ok && (await ferme(A.admin, await atteint(A.admin, "aal1"))), "c'est exigé : le code de secours ouvre l'activation, pas l'outil");
  await regler("éteint");
  await facteur(A.admin, true);
  await vider();
  for (let k = 0; k < 9; k++) await sous(A.admin, "aal1", "select utiliser_code_secours('BBBBBBBBBBBBBBBB')");
  ok((await alertes()).length === 0, "neuf codes faux : pas encore d'alerte");
  await sous(A.admin, "aal1", "select utiliser_code_secours('BBBBBBBBBBBBBBBB')");
  const ar = await alertes();
  ok(qui(ar) === attendus(A.admin, A.admin2, editeur, editeur2) && /votre compte|your account/.test(ar.find((x) => x.u === A.admin).corps) && ecranVerrouille(ar), "au dixième : la personne, l'administration et l'éditeur sont prévenus, rien de personnel à l'écran verrouillé");
  const bloque = await sous(A.admin, "aal1", "select utiliser_code_secours('CCCCCCCCCCCCCCCC') r");
  ok(bloque.rows[0].r.erreur === "trop_essais" && (await journal()).filter((x) => x.a === "code_secours_refuse").length === 10, "après dix codes faux, un faux de plus attend et n'écrit plus au journal");
  ok((await sous(A.admin, "aal1", "select utiliser_code_secours($1) r", [codes[2]])).rows[0].r.ok, "mais un bon code passe toujours : personne ne bloque le secours d'une autre");
  {
    // L'attente des codes faux double à chaque dizaine, jusqu'à quatre heures. Rien n'est définitif.
    await facteur(A.admin, true);
    const minutes = [];
    for (let dizaine = 1; dizaine <= 7; dizaine++) {
      const x = (await sous(A.admin, "aal1", "select utiliser_code_secours('DDDDDDDDDDDDDDDD') r")).rows[0].r;
      minutes.push(x.minutes);
      await db.query("insert into journal (organisation_id, user_id, table_name, action, cible, libelle) select $1::uuid, $2::uuid, 'comptes', 'code_secours_refuse', $2::uuid::text, '' from generate_series(1, 10)", [A.org, A.admin]);
    }
    await db.query("delete from journal where id in (select id from journal where action = 'code_secours_refuse' order by id desc limit 1)");
    await vider2();
    await sous(A.admin, "aal1", "select utiliser_code_secours('DDDDDDDDDDDDDDDD')");
    ok((await alertes()).length === 0, "une seule alerte par jour et par compte : les dizaines suivantes n'en envoient plus");
    {
      // Essais espacés : un ancien sort de la fenêtre de 24 heures à chaque nouveau, le compte repasse sans cesse de neuf à dix.
      const garde = (await db.query("select id from journal where action = 'code_secours_refuse'")).rows.length;
      await db.exec("create temp table mis_de_cote as select * from journal where action = 'code_secours_refuse'; delete from journal where action = 'code_secours_refuse'");
      await db.query("insert into journal (organisation_id, user_id, table_name, action, cible, libelle) select $1::uuid, $2::uuid, 'comptes', 'code_secours_refuse', $2::uuid::text, '' from generate_series(1, 9)", [A.org, A.admin]);
      for (let k = 0; k < 4; k++) {
        await sous(A.admin, "aal1", "select utiliser_code_secours('DDDDDDDDDDDDDDDD')");
        await db.exec("delete from journal where id = (select min(id) from journal where action = 'code_secours_refuse')");
      }
      ok((await alertes()).length === 0, "essais espacés, neuf puis dix quatre fois de suite : l'alerte du jour est déjà partie, aucune de plus");
      await db.exec("update journal set created_at = now() - interval '25 hours' where action = 'codes_secours_alerte'");
      await sous(A.admin, "aal1", "select utiliser_code_secours('DDDDDDDDDDDDDDDD')");
      ok((await alertes()).length === 4, "le lendemain, une nouvelle alerte part");
      await db.exec("delete from journal where action = 'code_secours_refuse'; insert into journal overriding system value select * from mis_de_cote; drop table mis_de_cote");
      ok((await db.query("select id from journal where action = 'code_secours_refuse'")).rows.length === garde, "(journal de l'essai remis en place)");
    }
    ok(minutes.join() === "15,30,60,120,240,240,240", `attente après dix codes faux, puis vingt, puis trente : ${minutes.join(", ")} minutes`);
    await db.query("delete from journal where action = 'code_secours_refuse' and id not in (select id from journal where action = 'code_secours_refuse' order by id limit 10)");
  }
  await db.exec("update journal set created_at = now() - interval '16 minutes' where action = 'code_secours_refuse'");
  await facteur(A.admin, true);
  ok((await sous(A.admin, "aal1", "select utiliser_code_secours('BBBBBBBBBBBBBBBB') r")).rows[0].r.erreur === "code_faux", "quinze minutes plus tard, un faux est de nouveau noté");
  await facteur(A.admin, true);
  const neufs = (await sous(A.admin, "aal2", "select creer_codes_secours() c")).rows[0].c;
  ok((await sous(A.admin, "aal1", "select utiliser_code_secours($1) r", [codes[5]])).rows[0].r.ok === false && (await sous(A.admin, "aal1", "select utiliser_code_secours($1) r", [neufs[9]])).rows[0].r.ok, "de nouveaux codes remplacent les anciens");
  await db.query("update profils set actif = false where user_id = $1", [A.admin2]);
  ok((await sous(A.admin2, "aal1", "select utiliser_code_secours($1) r", [neufs[1]])).code === "42501", "un compte désactivé n'a rien à débloquer");
  await db.query("update profils set actif = true where user_id = $1", [A.admin2]);
  // L'éditeur, sans organisation : ses codes sont son premier secours.
  await facteur(editeur, true);
  await regler("passé");
  await vider();
  const ce = (await sous(editeur, "aal2", "select creer_codes_secours() c")).rows[0].c;
  ok((await sous(editeur, "aal1", "select utiliser_code_secours($1) r", [ce[0]])).rows[0].r.ok && (await un("select count(*)::int n from journal where action = 'code_secours_utilise' and cible = $1 and organisation_id is null", [editeur])).n === 1, "l'éditeur se débloque avec ses propres codes, au journal aussi");
  const ae = await alertes();
  ok(qui(ae) === attendus(editeur, editeur2) && ae.every((x) => x.titre_push && !PERSONNEL.test([x.titre, x.corps, x.titre_push, x.corps_push].join(" ")) && !/corail|Zwald/i.test(x.corps)), `éditeur sans organisation : les comptes éditeur sont prévenus, aucune agence ni aucun nom (${ae.length})`);
  await regler("éteint");
}

// ---- Activer un appareil, refaire ses codes -----------------------------------------------------------------------------------------------
console.log("== Appareil activé, codes refaits ==");
{
  // Comme le service d'authentification : sans personne connectée, l'appareil arrive « unverified » puis passe « verified ».
  const activer = async (u, nom) => {
    const id = (await un("insert into auth.mfa_factors (user_id, friendly_name, status) values ($1, $2, 'unverified') returning id", [u, nom])).id;
    const avant = (await alertes()).length;
    await db.query("update auth.mfa_factors set status = 'verified' where id = $1", [id]);
    return { id, avant };
  };
  for (const [nom, u, autres, nommee] of [["une administratrice", A.admin, [A.admin2, editeur, editeur2], true], ["un employé", A.employe, [A.admin, A.admin2, editeur, editeur2], true], ["un éditeur sans organisation", editeur, [editeur2], false]]) {
    await facteur(u, false);
    await db.query("delete from second_facteur_codes where user_id = $1", [u]);
    await vider();
    const a = await activer(u, "Essai");
    const al = await alertes();
    ok(a.avant === 0 && qui(al) === attendus(u, ...autres) && /votre compte|your account/i.test(al.find((x) => x.u === u).corps) && ecranVerrouille(al, nommee) && (await journal()).some((x) => x.a === "appareil_active" && x.cible === u), `${nom} active un appareil : la personne et l'administration sont prévenues, au journal`);
    await vider();
    await db.query("update auth.mfa_factors set updated_at = now() where id = $1", [a.id]).catch(() => db.query("update auth.mfa_factors set friendly_name = 'Autre nom' where id = $1", [a.id]));
    ok(!(await alertes()).length, `${nom}, l'appareil sert ou change de nom : pas d'alerte de plus`);
    await sous(u, "aal2", "select creer_codes_secours()");
    ok(!(await alertes()).length, `${nom}, ses premiers codes, juste après l'activation : pas une seconde alerte`);
    await sous(u, "aal2", "select creer_codes_secours()");
    const cr = await alertes();
    ok(qui(cr) === attendus(u, ...autres) && ecranVerrouille(cr, nommee) && cr.every((x) => /code/i.test(x.titre)), `${nom} refait ses codes : la personne et l'administration sont prévenues`);
    // Deux cents fois de suite, codes puis appareils : une alerte par personne et par tranche de dix minutes. Le journal, lui, garde tout.
    await vider();
    for (let k = 0; k < 200; k++) await sous(u, "aal2", "select creer_codes_secours()");
    const beaucoup = await alertes();
    // Deux si l'essai passe d'une tranche de dix minutes à la suivante.
    const maximum = (l) => Math.max(...[...new Set(l.map((x) => x.u))].map((id) => l.filter((x) => x.u === id).length));
    const parPersonne = maximum(beaucoup);
    ok(new Set(beaucoup.map((x) => x.u)).size === autres.length + 1 && parPersonne <= 2 && (await journal()).filter((x) => x.a === "codes_secours_crees").length === 200, `${nom} refait ses codes deux cents fois : ${parPersonne} alerte par personne, deux cents lignes au journal`);
    await vider();
    for (let k = 0; k < 200; k++) await activer(u, `Essai ${k}`);
    const actifs = await alertes();
    ok(new Set(actifs.map((x) => x.u)).size === autres.length + 1 && maximum(actifs) <= 2 && (await journal()).filter((x) => x.a === "appareil_active").length === 200, `${nom} active deux cents appareils : ${maximum(actifs)} alerte par personne, deux cents lignes au journal`);
    await facteur(u, false);
    await db.query("delete from second_facteur_codes where user_id = $1", [u]);
  }
  // Une alerte impossible n'empêche jamais d'activer : sinon une panne de notification enfermerait dehors.
  const def = (await un("select pg_get_functiondef(to_regprocedure('notifier(uuid,text,jsonb,jsonb,text,text)')) d")).d;
  await db.exec("create or replace function notifier(p_org uuid, p_type text, p_cible jsonb, p_donnees jsonb, p_cle_unique text default null, p_cle_groupe text default null) returns jsonb language plpgsql security definer set search_path = public as $$ begin raise exception 'panne'; end $$");
  await activer(A.admin, "Panne").then(async () => ok((await un("select count(*)::int n from auth.mfa_factors where user_id = $1 and status = 'verified'", [A.admin])).n === 1, "notifications en panne : l'appareil s'active quand même"), (e) => ok(false, `notifications en panne : activation refusée (${e.message})`));
  await db.exec(def);
  await facteur(A.admin, false);
  await vider();
}

// ---- Rétabli par une autre personne -------------------------------------------------------------------------------------------------------
console.log("== Téléphone perdu, rétabli par une autre personne ==");
{
  const GESTE = "select retirer_second_facteur($1) r";
  const essai = async (par, cible, niveau = "aal1") => {
    await facteur(cible, true);
    await db.query("insert into second_facteur_codes (user_id, empreinte) values ($1, '\\x00')", [cible]);
    await db.query("delete from auth.sessions where user_id = $1", [cible]);
    await db.query("insert into auth.sessions (id, user_id) values ($1, $1)", [cible]);
    await vider();
    const r = await sous(par, niveau, GESTE, [cible]);
    const reste = (await un("select (select count(*) from auth.mfa_factors where user_id = $1)::int f, (select count(*) from second_facteur_codes where user_id = $1)::int c, (select count(*) from auth.sessions where user_id = $1)::int s", [cible]));
    const sortie = { r, retire: r.ok && r.rows[0].r === true && reste.f + reste.c + reste.s === 0, intact: reste.f === 1 && reste.c === 1 && reste.s === 1, j: await journal(), a: await alertes() };
    await facteur(cible, false);
    await db.query("delete from second_facteur_codes where user_id = $1", [cible]);
    await db.query("delete from auth.sessions where user_id = $1", [cible]);
    return sortie;
  };
  const PERMIS = [["une autre administratrice de l'organisation", A.admin2, A.admin], ["une administratrice, pour un employé", A.admin, A.employe], ["l'éditeur, pour une administratrice", editeur, A.admin], ["un autre compte éditeur", editeur2, editeur]];
  for (const [nom, par, cible] of PERMIS) {
    const x = await essai(par, cible);
    ok(x.retire && x.j.length === 1 && x.j[0].a === "second_facteur_retire" && x.j[0].par === par && x.j[0].cible === cible, `${nom} : facteur, codes et sessions effacés, une ligne au journal`);
    if (cible === editeur) {
      ok(x.a.length === 1 && x.a[0].u === editeur && /^(Votre|Your) /.test(x.a[0].titre) && !/corail|Zwald/i.test(x.a[0].corps), `${nom} : l'éditeur concerné est prévenu, pas la personne qui agit`);
      continue;
    }
    const autres = x.a.filter((y) => y.u !== cible), sienne = x.a.filter((y) => y.u === cible);
    ok(qui(autres) === attendus(...[A.admin, A.admin2, editeur, editeur2].filter((u) => u !== par && u !== cible)) && autres.every((y) => /^Second fact/.test(y.titre)) && (!aEvenement || autres.every((y) => /dans Administration|in Administration/.test(y.corps))), `${nom} : l'administration et l'éditeur sont prévenus, pas la personne qui agit`);
    ok(sienne.length === 1 && /^(Votre|Your) /.test(sienne[0].titre), `${nom} : la personne concernée reçoit la sienne, une seule`);
    ok(ecranVerrouille(x.a), `${nom} : rien sur l'organisation ni sur la personne à l'écran verrouillé, dans les deux alertes`);
  }
  const REFUSES = [["soi-même", A.admin, A.admin], ["un employé", A.employe, A.admin], ["un accès partenaire", A.partenaire, A.employe], ["une administratrice d'une autre organisation", B.admin, A.admin], ["une administratrice, pour l'éditeur", A.admin, editeur], ["l'éditeur, pour un employé d'un client", editeur, A.employe], ["un compte désactivé", A.desactive, A.admin]];
  for (const [nom, par, cible] of REFUSES) {
    const x = await essai(par, cible);
    ok(x.r.code === "42501" && x.intact && !x.j.length && !x.a.length, `${nom} : refusé, rien ne bouge`);
  }
  // L'éditeur rattaché à l'organisation : son administration ne le touche pas.
  await db.query("update profils set organisation_id = $2, super_admin = true where user_id = $1", [editeur2, A.org]);
  ok((await essai(A.admin, editeur2)).r.code === "42501", "un compte éditeur qui administre l'organisation : refusé à ses collègues");
  ok((await essai(editeur2, A.employe)).retire, "un éditeur qui administre l'organisation agit dans la sienne comme une administratrice");
  await db.query("update profils set organisation_id = $1, super_admin = false where user_id = $2", [A.org, editeur2]);
  // Exigence allumée, délai de grâce compris : il faut avoir activé le sien. Éteinte : permis (cas ci-dessus), toujours avec les alertes.
  for (const reglage of ["grâce", "passé"]) {
    await regler(reglage);
    for (const [nom, par, cible] of [["une administratrice", A.admin2, A.admin], ["une administratrice, pour un employé", A.admin2, A.employe], ["l'éditeur", editeur, A.admin], ["un éditeur, pour un autre", editeur2, editeur]]) {
      const sans = await essai(par, cible);
      ok(sans.r.code === "42501" && sans.intact && !sans.j.length && !sans.a.length && (reglage === "passé" || /facteur_requis/.test(sans.r.err)), `exigence, ${reglage} · ${nom} sans le sien : refusé, rien ne bouge`);
      await facteur(par, true);
      ok((await essai(par, cible, "aal1")).r.code === "42501" && (await essai(par, cible, "aal2")).retire, `exigence, ${reglage} · ${nom} avec le sien : refusé sans son code, accepté avec`);
      await facteur(par, false);
    }
  }
  await regler("grâce");
  ok((await essai(B.admin, B.employe)).retire, "l'exigence d'une organisation ne change rien dans l'autre");
  await regler("éteint");
  await facteur(A.admin2, true);
  ok((await essai(A.admin2, A.admin, "aal1")).r.code === "42501", "une administratrice qui a un facteur mais n'a pas saisi son code : refusé");
  ok((await essai(A.admin2, A.admin, "aal2")).retire, "son code saisi : accepté (témoin)");
  await facteur(A.admin2, false);
  ok((await sous(A.admin2, "aal1", GESTE, [A.admin])).rows[0].r === false, "sans facteur à retirer : dit non, sans ligne au journal");
}

// ---- Réglages et vue d'équipe -------------------------------------------------------------------------------------------------------------
console.log("== Réglages ==");
{
  const R = "select regler_second_facteur($1, $2, $3) le";
  ok(/facteur_requis/.test((await sous(A.admin, "aal1", R, [A.org, true, 14])).err || ""), "exiger sans avoir soi-même un second facteur : refusé");
  const collegue = await atteint(A.admin2, "aal1");
  await facteur(A.admin, true);
  ok((await sous(A.admin, "aal1", R, [A.org, true, 14])).code === "42501", "exiger sans avoir saisi son code : refusé");
  await vider();
  const r = await sous(A.admin, "aal2", R, [A.org, true, 14]);
  const jours = (new Date(r.rows[0].le) - Date.now()) / 864e5;
  ok(jours > 13.9 && jours < 14.1 && (await journal()).some((x) => x.a === "second_facteur_exige" && x.o === A.org), "exigé dans quatorze jours, au journal");
  ok((await atteint(A.admin2, "aal1")) === collegue && !(await ferme(A.admin2, collegue)), "pendant le délai, une administratrice sans facteur travaille");
  for (const n of [0, 91, null]) ok(!(await sous(A.admin, "aal2", R, [A.org, true, n])).ok, `délai ${n} : refusé (un délai de grâce est toujours laissé)`);
  ok((await sous(A.admin, "aal2", R, [A.org, true, 30])).ok && (await un("select count(*)::int n from second_facteur_exigences")).n === 1, "changer le délai remplace la date");
  for (const [nom, u, org] of [["l'organisation d'une autre", A.admin, B.org], ["le réglage de l'éditeur", A.admin, null], ["un employé", A.employe, A.org], ["une administratrice d'une autre organisation", B.admin, A.org]]) ok((await sous(u, "aal2", R, [org, false, 14])).code === "42501", `régler, ${nom} : refusé`);
  await facteur(editeur, true);
  ok((await sous(editeur, "aal2", R, [null, true, 7])).ok && (await sous(editeur, "aal2", R, [B.org, true, 7])).ok, "l'éditeur règle ses comptes et ceux d'un client");
  const e = (await sous(A.admin, "aal2", "select second_facteur_equipe($1) e", [A.org])).rows[0].e;
  ok(e.exige_le && e.comptes.length === 5 && e.comptes.find((c) => c.moi).actif === true && !e.comptes.some((c) => c.user_id === A.desactive), `l'administration voit son équipe active et qui a activé (${e.comptes.length} comptes)`);
  const vueEd = (await sous(editeur, "aal2", "select second_facteur_equipe($1) e", [A.org])).rows[0].e;
  ok(vueEd.comptes.length === 2 && vueEd.comptes.every((c) => c.admin), "l'éditeur ne voit d'un client que ses administrateurs");
  for (const u of [A.employe, A.partenaire, B.admin]) ok((await sous(u, "aal1", "select second_facteur_equipe($1)", [A.org])).code === "42501", "la vue d'équipe est refusée aux autres comptes");
  ok((await sous(A.admin, "aal2", R, [A.org, false, 14])).ok && (await sous(editeur, "aal2", R, [null, false, 14])).ok && (await sous(editeur, "aal2", R, [B.org, false, 14])).ok && (await un("select count(*)::int n from second_facteur_exigences")).n === 0, "éteindre efface la date");
  {
    // Éteindre demande autant qu'allumer : sinon une personne sans facteur éteint pendant le délai, puis retire celui d'une autre.
    const reste = async (o) => (await un("select count(*)::int n from second_facteur_exigences where organisation_id is not distinct from $1", [o])).n;
    for (const [nom, u, org, autre] of [["une administratrice", A.admin2, A.org, A.admin], ["l'éditeur, son réglage", editeur2, null, editeur], ["l'éditeur, pour une agence", editeur2, A.org, A.admin]]) {
      await regler("grâce");
      await facteur(autre, true);
      await facteur(u, false);
      await vider();
      const sans = await sous(u, "aal1", R, [org, false, 14]);
      const retrait = await sous(u, "aal1", "select retirer_second_facteur($1)", [autre]);
      ok(/facteur_requis/.test(sans.err || "") && (await reste(org)) === 1 && /facteur_requis/.test(retrait.err || "") && (await un("select count(*)::int n from auth.mfa_factors where user_id = $1", [autre])).n === 1 && !(await journal()).length && !(await alertes()).length, `délai de grâce, ${nom} sans facteur : ni éteindre, ni retirer ensuite`);
      await facteur(u, true);
      ok((await sous(u, "aal1", R, [org, false, 14])).code === "42501" && (await reste(org)) === 1, `${nom}, facteur sans son code : éteindre refusé`);
      const avec = await sous(u, "aal2", R, [org, false, 14]);
      const al = await alertes();
      ok(avec.ok && (await reste(org)) === 0 && al.length && !al.some((x) => x.u === u) && ecranVerrouille(al, org !== null) && (await journal()).some((x) => x.a === "second_facteur_libre"), `${nom}, code saisi : éteint, au journal, et les autres sont prévenus (${al[0]?.titre})`);
      await facteur(u, false);
      await facteur(autre, false);
    }
    await regler("éteint");
    await vider();
    ok((await sous(A.admin2, "aal1", R, [A.org, false, 14])).ok && !(await alertes()).length && !(await journal()).length, "éteindre ce qui l'est déjà : rien à protéger, rien ne s'écrit");
    await facteur(A.admin, true);
    await sous(A.admin, "aal2", R, [A.org, true, 7]);
    await vider();
    await sous(A.admin, "aal2", R, [A.org, true, 90]);
    const recul = await alertes();
    ok(recul.length && !recul.some((x) => x.u === A.admin) && ecranVerrouille(recul), `repousser la date : les autres sont prévenus (${recul[0]?.titre})`);
    await vider();
    await sous(A.admin, "aal2", R, [A.org, true, 7]);
    ok(!(await alertes()).length, "avancer la date : pas d'alerte");
    await regler("éteint");
  }
  // Une exigence dépassée n'empêche pas d'éteindre : qui a son facteur le peut toujours, et qui ne l'a pas peut toujours l'activer.
  await regler("passé");
  ok((await sous(A.admin, "aal2", R, [A.org, false, 14])).ok, "éteindre après la date : possible avec son code");
  await regler("éteint");
  await facteur(A.admin, false);
  await facteur(editeur, false);
}

// ---- Une organisation vide ne donne aucun droit -------------------------------------------------------------------------------------------
// mon_organisation() rendue vide alors que est_super_admin() reste vrai : une comparaison avec elle vaut « inconnu », et « not inconnu » ne refuse
// rien. Les deux fonctions qui touchent au compte d'autrui se protègent par coalesce(…, false) (R453-11, R453-12).
console.log("== Organisation vide ==");
// La condition que la migration 251 ajoute à est_super_admin(). Sans elle, la retirer ne change rien.
const AUSSI_251 = " and mon_organisation() is not null";
{
  const defDe = async (fn) => (await un("select pg_get_functiondef(to_regprocedure($1)) d", [fn])).d;
  const ORG = "mon_organisation()", RETIRER = "retirer_second_facteur(uuid)", REGLER = "regler_second_facteur(uuid,boolean,integer)";
  const avantOrg = await defDe(ORG);
  await db.exec("create or replace function mon_organisation() returns uuid language sql stable security definer set search_path = public as $$ select null::uuid $$");
  // La 251 ferme l'administration sans organisation : l'essai la laisse ouverte, il porte sur les deux fonctions et leur coalesce.
  const avantAdmin = await defDe("est_super_admin()");
  await db.exec(avantAdmin.replace(AUSSI_251, ""));
  // Contre une autre organisation : retirer le facteur d'un employé, éteindre l'exigence. Rend ce qui a été refusé et laissé intact.
  const essais = async () => {
    await regler("éteint");
    await db.query("insert into second_facteur_exigences (organisation_id, exige_le) values ($1, now() + interval '3 days')", [B.org]);
    await facteur(A.admin, true);
    await facteur(B.employe, true);
    const r = await sous(A.admin, "aal2", "select retirer_second_facteur($1) r", [B.employe]);
    const e = await sous(A.admin, "aal2", "select regler_second_facteur($1, false)", [B.org]);
    const reste = await un("select (select count(*) from auth.mfa_factors where user_id = $1)::int f, (select count(*) from second_facteur_exigences where organisation_id = $2)::int x", [B.employe, B.org]);
    await facteur(A.admin, false);
    await facteur(B.employe, false);
    await regler("éteint");
    return { retirer: r.code === "42501" && reste.f === 1, regler: e.code === "42501" && reste.x === 1 };
  };
  await facteur(A.admin, true);
  ok((await sous(A.admin, "aal2", "select est_super_admin() and mon_organisation() is null v")).rows[0].v === true, "le cas est bien posé : administratrice, organisation vide");
  await facteur(A.admin, false);
  const vu = await essais();
  ok(vu.retirer, "retirer le second facteur d'une autre organisation : refusé, le facteur reste");
  ok(vu.regler, "régler l'exigence d'une autre organisation : refusé, le réglage reste");
  // L'essai se contrôle : sans le coalesce de l'une, c'est elle, et elle seule, qui laisse passer.
  for (const [fn, cle] of [[RETIRER, "retirer"], [REGLER, "regler"]]) {
    const d = await defDe(fn);
    const sans = d.replace(/not coalesce\(((?:.|\n)*?), false\) then/, "not ($1) then");
    await db.exec(sans);
    const x = await essais();
    await db.exec(d);
    ok(sans !== d && !x[cle] && x[cle === "retirer" ? "regler" : "retirer"], `sans le coalesce de ${fn.split("(")[0]}, l'essai rougit`);
  }
  await db.exec(avantAdmin);
  await db.exec(avantOrg);
}

// ---- Le contrôle se contrôle --------------------------------------------------------------------------------------------------------------
console.log("== Mutations ==");
{
  // L'équipe a changé pendant les essais (un compte éditeur rattaché) : les témoins se relèvent de nouveau, réglages éteints et sans facteur.
  for (const [nom, u] of Object.entries(COMPTES)) temoins[nom] = await atteint(u, "aal1");
  ok((await matrice({ compter: true })) === 0 && !(await ferme(A.admin, temoins["administratrice"])), "la matrice est juste avant toute mutation (témoin)");
  const muter = async (titre, fn, ancre, par) => {
    const def = (await un("select pg_get_functiondef(to_regprocedure($1)) d", [fn])).d;
    if (!def.includes(ancre)) return ok(false, `${titre} : ancre introuvable`);
    // est_super_admin() : la condition de la 251 fermerait à la place de celle qu'on retire.
    await db.exec(def.replace(ancre, par).replace(fn === "est_super_admin()" ? AUSSI_251 : "", ""));
    const n = await matrice({ compter: true });
    await db.exec(def);
    ok(n > 0, `${titre} : la matrice rougit (${n} écarts)`);
  };
  await muter("sans la condition aal2", "session_admise_lue()", "niveau_session() = 'aal2'", "true");
  await muter("une exigence dépassée ignorée", "session_admise_lue()", "return not exists", "return true or not exists");
  await muter("un compte ordinaire concerné par erreur", "second_facteur_date(uuid)", "(p.super_admin or", "(true or");
  for (const fn of ["est_plateforme()", "est_super_admin()", "mon_organisation()", "partenaire_acces_de(uuid)"]) await muter(`${fn} sans la condition`, fn, " and session_admise()", "");
  await db.exec('drop policy "session admise" on membres');
  ok((await matrice({ compter: true })) > 0, "une politique « session admise » en moins : la matrice rougit");
}

// Une migration suivante qui réécrit l'une de ces fonctions sans la condition est nommée ici (R453-05).
{
  const sans = (await db.query(`select f from unnest(array['est_plateforme()', 'est_super_admin()', 'mon_organisation()', 'partenaire_acces_de(uuid)']) f
    where to_regprocedure('public.' || f) is null or (select regexp_replace(prosrc, '--[^\n]*', '', 'g') from pg_proc where oid = to_regprocedure('public.' || f)) !~* '(and|not)\\s+(public\\.)?session_admise\\(\\)'`)).rows;
  ok(sans.length === 0, `les fonctions d'identité gardent « session_admise() »${sans.length ? " ; perdue dans " + sans.map((x) => x.f).join(", ") : ""}`);
}

// Chaque fonction « security definer » ouverte aux connectés est couverte : elle appelle session_admise(), directement ou par les fonctions qu'elle
// appelle, ou bien elle n'écrit que dans des tables à déclencheur « session_admise ». Les autres sont nommées avec leur raison dans
// « session_non_admise » (etancheite-fonctions.json). verif-etancheite.mjs, lui, les appelle toutes avec une session non admise.
{
  const raisons = JSON.parse(fs.readFileSync(W + "etancheite-fonctions.json", "utf8")).session_non_admise || {};
  const nonCouvertes = async () => {
    const l = (await db.query("select proname n, regexp_replace(prosrc, '--[^\\n]*', '', 'g') s, prosecdef and prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', oid, 'execute') o from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'")).rows;
    const gardees = new Set((await db.query("select tgrelid::regclass::text t from pg_trigger where tgname = 'session_admise' and not tgisinternal")).rows.map((x) => x.t));
    const textes = new Map();
    for (const x of l) textes.set(x.n, `${textes.get(x.n) || ""}\n${x.s}`);
    const appels = (n) => [...textes.get(n).matchAll(/\b([a-z_0-9]+)\s*\(/g)].map((m) => m[1]).filter((m) => m !== n && textes.has(m));
    const atteint = (n, vus = new Set()) => n === "session_admise" || n === "session_admise_lue" || (!vus.has(n) && (vus.add(n), appels(n).some((m) => atteint(m, vus))));
    const ecrit = (n) => [...textes.get(n).matchAll(/\b(?:insert\s+into|update|delete\s+from)\s+(?:only\s+)?(?:public\.)?([a-z_][a-z_0-9]*)/gi)].map((m) => m[1]).filter((t) => t !== "set" && t !== "skip");
    const ouvertes = [...new Set(l.filter((x) => x.o).map((x) => x.n))];
    return { total: ouvertes.length, manquent: ouvertes.filter((n) => !raisons[n] && !atteint(n) && !(ecrit(n).length && ecrit(n).every((t) => gardees.has(t)))) };
  };
  const r = await nonCouvertes();
  ok(r.total > 140 && r.manquent.length === 0, `les ${r.total} fonctions ouvertes passent par session_admise() ou par la garde commune${r.manquent.length ? " ; non couvertes : " + r.manquent.join(", ") : ""}`);
  // Le contrôle se contrôle : trois fonctions neuves, une qui écrit ailleurs, une qui lit, une qui écrit dans une table gardée.
  await db.exec(`create function essai_ecrit() returns void language sql security definer set search_path = public as $$ update taches set titre = 'x' where assignee_id = auth.uid() $$;
    create function essai_lit() returns bigint language sql security definer set search_path = public as $$ select count(*) from taches where assignee_id = auth.uid() $$;
    create function essai_gardee() returns void language sql security definer set search_path = public as $$ update profils set langue = 'en' where user_id = auth.uid() $$;
    grant execute on function essai_ecrit(), essai_lit(), essai_gardee() to authenticated`);
  const m = (await nonCouvertes()).manquent.sort().join();
  ok(m === "essai_ecrit,essai_lit", `une fonction neuve sans garde fait rougir (${m})`);
  await facteur(A.admin, true);
  ok((await sous(A.admin, "aal1", "select essai_gardee()")).code === "42501" && (await sous(A.admin, "aal2", "select essai_gardee()")).ok, "une fonction neuve qui écrit dans une table gardée est fermée sans rien faire de plus");
  await facteur(A.admin, false);
  await db.exec("drop function essai_ecrit(), essai_lit(), essai_gardee()");
}

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
