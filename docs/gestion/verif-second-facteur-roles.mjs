// Vérifie la migration 259 (à qui s'applique l'obligation du second facteur) sur un Postgres en mémoire, toutes migrations jouées.
//   * elle se rejoue, son retour rend la base d'avant, elle s'arrête si elle devait fermer l'outil à quelqu'un ;
//   * obligation éteinte ou délai en cours : chaque compte voit exactement ce qu'il voyait. Date passée : l'administration, « tous droits », salaires et
//     banque sont fermés sans leur code, les autres ne voient aucune différence ;
//   * un droit à la fois, tout le catalogue ; la liste des alertes de l'éditeur (256), même vide, ne change pas le périmètre ;
//   * un rôle donné, élargi, réduit, retiré ou rendu compte à la requête suivante ; la personne fermée active elle-même et retrouve tout ;
//   * la vue d'équipe ; les mutations.
// Ce qu'il ne prouve pas : un vrai jeton et un vrai code, voir docs/gestion/second-facteur.md.
//   cp <repo>/docs/gestion/verif-{migrations,second-facteur-roles}.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-second-facteur-roles.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import * as outils from "./verif-migrations.mjs";
const { migrations, HARNAIS_SUPABASE, empreinte } = outils;
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M = "migration-259-second-facteur-roles.sql", RETOUR = "retour-259-second-facteur-roles.sql";

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(`create type auth.factor_status as enum ('unverified', 'verified');
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, friendly_name text, status auth.factor_status not null, created_at timestamptz default now());
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade);`);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const liste = migrations(W);
const rang = liste.indexOf(M);
for (const f of liste.slice(0, rang)) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const sous = async (u, niveau, sql, params = []) => {
  await db.query("insert into auth.sessions (id, user_id) values ($1, $1) on conflict do nothing", [u]);
  const jeton = JSON.stringify({ sub: u, role: "authenticated", aal: niveau, session_id: u });
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false), set_config('request.jwt.claims', '${jeton}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false);"); }
};

// ---- Deux agences fictives ----------------------------------------------------------------------------------------------------------------
const ORDINAIRES = ["clients.lire", "clients.ecrire", "dossiers.lire"];
const entite = async (org, slug) => (await un("insert into entites (nom, slug, actif, ordre, organisation_id) values ($1, $1, true, 1, $2) returning id", [slug, org])).id;
const role = async (ent, nom, permissions, tous = false) => (await un("insert into roles (entite_id, nom, description, portee, permissions, tous_droits) values ($1, $2, '', 'toute', $3, $4) returning id", [ent, nom, permissions, tous])).id;
const agence = async (nom) => {
  const org = (await un("insert into organisations (nom, fuseau, langue) values ($1, 'Europe/Lisbon', 'fr') returning id", [nom])).id;
  const a = { org, ent: await entite(org, `${nom}-un`), ent2: await entite(org, `${nom}-deux`) };
  a.compte = async (quoi, { admin = false, acces = [] } = {}) => {
    const id = (await un("insert into auth.users (email) values ($1) returning id", [`${quoi}@${nom}.test`])).id;
    await db.query("update profils set organisation_id = $2, super_admin = $3, nom = $4 where user_id = $1", [id, org, admin, `${quoi} ${nom}`]);
    for (const [e, r] of acces) await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [id, e, r]);
    return id;
  };
  a.bureau = await role(a.ent, "Bureau", ORDINAIRES);
  a.bureau2 = await role(a.ent2, "Bureau", ORDINAIRES);
  a.tous = await role(a.ent, "Direction", [], true);
  a.paie = await role(a.ent2, "Paie", [...ORDINAIRES, "salaires.voir"]);
  a.banque = await role(a.ent, "Banque", [...ORDINAIRES, "banque.rapprocher"]);
  a.autres = await role(a.ent, "Autres droits", [...ORDINAIRES, "exports.faire", "journal.voir", "whatsapp.repondre", "reglages.ecrire", "finances.voir"]);
  await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"fonctionnement\": \"taxi\"}')", [a.ent]);
  await db.query("insert into clients (entite_id, nom) values ($1, 'Un'), ($2, 'Deux')", [a.ent, a.ent2]);
  return a;
};
const A = await agence("corail"), B = await agence("pin");
const admin = await A.compte("admin", { admin: true }), adminB = await B.compte("admin", { admin: true });
const C = {
  "administration": admin,
  "rôle « tous droits »": await A.compte("direction", { acces: [[A.ent, A.tous]] }),
  "droit salaires, dans la seconde entreprise seulement": await A.compte("paie", { acces: [[A.ent, A.bureau], [A.ent2, A.paie]] }),
  "droit banque": await A.compte("banque", { acces: [[A.ent, A.banque]] }),
  "rôle ordinaire": await A.compte("employe", { acces: [[A.ent, A.bureau]] }),
  "autres droits sensibles": await A.compte("autres", { acces: [[A.ent, A.autres]] }),
  "sans accès": await A.compte("sans"),
  "accès partenaire": await A.compte("partenaire"),
  "rôle « tous droits » d'une autre agence": await B.compte("direction", { acces: [[B.ent, B.tous]] }),
};
const OBLIGES = new Set(Object.keys(C).slice(0, 4));
{
  const part = (await un("insert into partenaires (entite_id, nom) values ($1, 'Chauffeur') returning id", [A.ent])).id;
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [C["accès partenaire"], part]);
}
const desactive = await A.compte("desactive", { acces: [[A.ent, A.tous]] });
await db.query("update profils set actif = false where user_id = $1", [desactive]);
const editeur = (await un("insert into auth.users (email) values ('editeur@logiciel.test') returning id")).id;
await db.query("update profils set plateforme = true where user_id = $1", [editeur]);
const employe = C["rôle ordinaire"];

const RELEVE = ["select count(*)::int v from clients", "select count(*)::int v from entites", "select count(*)::int v from membres", "select count(*)::int v from profils", "select count(*)::int v from roles", "select count(*)::int v from notifications_types",
  "select count(*)::int v from journal", "select mon_organisation() v", "select count(*)::int v from partenaire_mon_acces()"];
const atteint = async (u, niveau = "aal1") => {
  const vu = [];
  for (const sql of RELEVE) { const r = await sous(u, niveau, sql); vu.push(r.ok ? r.rows[0].v : r.code); }
  await db.exec("begin");
  const e = await sous(u, niveau, "update clients set nom = nom");
  vu.push(e.ok ? e.n : e.code);
  await db.exec("rollback");
  return JSON.stringify(vu);
};
const FERME = JSON.stringify([0, 0, 0, 1, 0, 0, 0, null, 0, 0]);
const facteur = async (u, oui) => {
  await db.exec("set session_replication_role = replica");
  await db.query("delete from auth.mfa_factors where user_id = $1", [u]);
  if (oui) await db.query("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [u]);
  await db.exec("set session_replication_role = origin");
};
const regler = async (etat, org = A.org) => {
  await db.exec("delete from second_facteur_exigences");
  if (etat !== "éteint") await db.query(`insert into second_facteur_exigences (organisation_id, exige_le) values ($1, now() ${etat === "grâce" ? "+" : "-"} interval '3 days')`, [org]);
};
const etat = async (u, niveau = "aal1") => (await sous(u, niveau, "select mon_second_facteur() e")).rows[0].e;
const temoins = {};
const relever = async () => { for (const [nom, u] of Object.entries(C)) temoins[nom] = await atteint(u); };
await relever();

// ---- La migration, son rejeu, son retour, son arrêt ---------------------------------------------------------------------------------------
console.log("== Migration 259 et retour ==");
{
  const tri = (o) => JSON.stringify(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));
  const avant = await empreinte(db);
  await regler("passé");
  const arret = await db.exec(lire(M)).then(() => null, (e) => e.message);
  await db.exec("rollback");
  ok(/3 personne\(s\) seraient fermées/.test(arret || "") && tri(await empreinte(db)) === tri(avant), `une obligation déjà en vigueur : elle s'arrête et ne change rien (${arret})`);
  for (const nom of OBLIGES) await facteur(C[nom], true);
  await db.exec(lire(M));
  ok(true, "les personnes concernées l'ont toutes activé : elle passe");
  await db.exec(lire(RETOUR));
  for (const nom of OBLIGES) await facteur(C[nom], false);
  await regler("grâce");
  await db.exec(lire(M));
  const apres = await empreinte(db);
  ok(tri(apres) !== tri(avant), "délai en cours : elle passe");
  await regler("passé");
  await db.exec(lire(M));
  ok(tri(await empreinte(db)) === tri(apres), "elle se rejoue sans rien changer, obligation en vigueur comprise");
  // Garde d'ordre du chargeur, quand il l'a : ces deux vérifications portent exprès sur la base après le retour.
  outils.horsEtatFinal?.("le retour de la 259 rend la base d'après la 247", 2);
  await db.exec(lire(RETOUR));
  ok(tri(await empreinte(db)) === tri(avant), "le retour rend la base d'avant, fonctions et droits compris");
  ok((await atteint(admin)) === FERME && (await atteint(C["rôle « tous droits »"])) === temoins["rôle « tous droits »"], "après le retour, l'obligation ne vaut plus que pour l'administration");
  await regler("éteint");
}
for (const f of liste.slice(rang)) await db.exec(lire(f));
await relever();

// ---- La matrice ---------------------------------------------------------------------------------------------------------------------------
async function matrice({ compter = false } = {}) {
  let ecarts = 0;
  for (const reglage of ["éteint", "grâce", "passé"]) {
    await regler(reglage);
    for (const [nom, u] of Object.entries(C)) for (const avec of [false, true]) {
      await facteur(u, avec);
      for (const niveau of ["aal1", "aal2"]) {
        const concerne = OBLIGES.has(nom), admise = avec ? niveau === "aal2" : !(reglage === "passé" && concerne);
        const vu = await atteint(u, niveau), e = await etat(u, niveau);
        const bon = vu === (admise ? temoins[nom] : FERME) && e.admise === admise && e.exige === (reglage === "passé" && concerne) && (e.exige_le !== null) === (reglage !== "éteint" && concerne);
        if (!bon) ecarts++;
        if (!compter) ok(bon, `${nom} · ${avec ? "avec" : "sans"} facteur · obligation ${reglage} · ${niveau} : ${admise ? "comme avant" : "sa fiche et rien d'autre"}${bon ? "" : ` (${vu} ${JSON.stringify(e)})`}`);
      }
      await facteur(u, false);
    }
  }
  await regler("éteint");
  return ecarts;
}
console.log("== Matrice des comptes ==");
await matrice();

// ---- Un droit à la fois, et la liste de l'éditeur -----------------------------------------------------------------------------------------
console.log("== Les droits qui obligent ==");
const ATTENDUS = ["banque.rapprocher", "banque.regler", "banque.voir", "salaires.gerer", "salaires.voir"];
const essai = await role(A.ent, "Essai", ORDINAIRES);
const cobaye = await A.compte("cobaye", { acces: [[A.ent, essai]] });
const poser = (l) => db.query("update roles set permissions = $2 where id = $1", [essai, l]);
const exige = async (u = cobaye) => (await etat(u)).exige;
const obligent = async () => {
  const l = [];
  for (const x of (await un("select toutes_permissions() t")).t) { await poser([x]); if (await exige()) l.push(x); }
  await poser(ORDINAIRES);
  return l.sort().join();
};
{
  await regler("passé");
  ok((await obligent()) === ATTENDUS.join(), `chaque droit du catalogue, seul dans un rôle : obligent ${ATTENDUS.join(", ")}, et aucun autre`);
  // La liste des droits sensibles (256) ne règle que les alertes : vide, réduite ou élargie, l'obligation ne bouge pas.
  const R = "select regler_plateforme('droits_sensibles', $1)";
  // L'éditeur sans second facteur peut régler ses alertes, avec aussi : dans les deux cas, rien d'autre.
  for (const avec of [false, true]) for (const [nom, valeur] of [["vide", { personne: [], role: [] }], ["sans salaires ni banque", { personne: ["exports.faire"], role: ["whatsapp.lire"] }], ["de départ", {}]]) {
    await facteur(editeur, avec);
    ok((await sous(editeur, avec ? "aal2" : "aal1", R, [JSON.stringify(valeur)])).ok && (await obligent()) === ATTENDUS.join() && (await etat(C["droit banque"])).exige && (await etat(C["rôle « tous droits »"])).exige && (await etat(admin)).exige, `liste des alertes ${nom}, réglée par l'éditeur ${avec ? "avec" : "sans"} second facteur : les mêmes cinq droits obligent, l'administration et « tous droits » aussi`);
  }
  await facteur(editeur, false);
  // Le retour de la 256 joué seul : rien ne tombe en erreur, l'obligation tient.
  await db.exec("begin");
  await db.exec(lire("retour-256-droits-sensibles.sql").replace(/^\s*(begin|commit);\s*$/gim, ""));
  const apres256 = [];
  for (const nom of OBLIGES) { const r = await sous(C[nom], "aal1", "select count(*)::int n from clients"); apres256.push(r.ok && r.rows[0].n === 0 && (await etat(C[nom])).exige); }
  const ordinaire = await sous(employe, "aal1", "select count(*)::int n from clients");
  ok(apres256.every(Boolean) && ordinaire.ok && ordinaire.rows[0].n === 1, `retour de la 256 joué seul, 259 en place : aucune requête en erreur, l'obligation tient (${apres256.join()})`);
  await db.exec("rollback");
}

// ---- Un rôle qui change -------------------------------------------------------------------------------------------------------------------
console.log("== Un rôle donné, élargi, réduit, retiré, rendu ==");
{
  await facteur(admin, true);
  await regler("passé");
  const vuAvant = await atteint(cobaye);
  const geste = async (sql, params) => { const r = await sous(admin, "aal2", sql, params); if (!r.ok) ok(false, `${sql} : ${r.err}`); };
  const CAS = [
    ["le rôle porté reçoit un droit banque", ["update roles set permissions = $2 where id = $1", [essai, [...ORDINAIRES, "banque.voir"]]], ["update roles set permissions = $2 where id = $1", [essai, ORDINAIRES]]],
    ["le rôle porté devient « tous droits »", ["update roles set tous_droits = true where id = $1", [essai]], ["update roles set tous_droits = false where id = $1", [essai]]],
    ["la personne change de rôle", ["update membres set role_id = $2 where user_id = $1", [cobaye, A.tous]], ["update membres set role_id = $2 where user_id = $1", [cobaye, essai]]],
    ["elle reçoit un second accès, avec les salaires", ["insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [cobaye, A.ent2, A.paie]], ["delete from membres where user_id = $1 and entite_id = $2", [cobaye, A.ent2]]],
  ];
  for (const [nom, donner, reprendre] of CAS) {
    await geste(...donner);
    const ferme = (await atteint(cobaye)) === FERME && (await exige());
    await geste(...reprendre);
    const rouvert = (await atteint(cobaye)) === vuAvant && !(await exige());
    await geste(...donner);
    const referme = (await atteint(cobaye)) === FERME;
    // Elle active elle-même : le service d'authentification écrit l'appareil, sa session passe aal2, ses codes se créent.
    await facteur(cobaye, true);
    const e = await etat(cobaye, "aal2");
    const active = e.admise && JSON.parse(await atteint(cobaye, "aal2"))[0] > 0 && (await sous(cobaye, "aal2", "select creer_codes_secours() c")).rows[0].c.length === 10;
    await facteur(cobaye, false);
    await geste(...reprendre);
    ok(ferme && rouvert && referme && active, `${nom} après la date : fermée à la requête suivante, rouverte si on le lui reprend, refermée si on le lui rend, et tout revient dès qu'elle active${ferme && rouvert && referme && active ? "" : ` (${[ferme, rouvert, referme, active]})`}`);
  }
  await db.query("update membres set role_id = $2 where user_id = $1", [cobaye, A.tous]);
  await regler("grâce");
  ok((await atteint(cobaye)) !== FERME && (await etat(cobaye)).exige_le !== null, "pendant le délai de l'agence : elle travaille et sait jusqu'à quand");
  await regler("passé");
  // Téléphone perdu : l'administration de l'agence rétablit l'employé, l'éditeur non.
  await facteur(cobaye, true);
  await facteur(editeur, true);
  ok((await sous(editeur, "aal2", "select retirer_second_facteur($1) r", [cobaye])).code === "42501" && (await sous(admin, "aal2", "select retirer_second_facteur($1) r", [cobaye])).rows[0].r === true && (await atteint(cobaye, "aal2")) === FERME, "téléphone perdu : l'administration la rétablit, l'éditeur non, et l'outil attend son nouvel appareil");
  await db.query("insert into auth.sessions (id, user_id) values ($1, $1) on conflict do nothing", [cobaye]);
  await facteur(cobaye, true);
  const codes = (await sous(cobaye, "aal2", "select creer_codes_secours() c")).rows[0].c;
  ok((await sous(cobaye, "aal1", "select utiliser_code_secours($1) r", [codes[0]])).rows[0].r.ok === true && (await etat(cobaye)).actif === false && (await etat(cobaye)).fermee === false, "ou se débloque seule avec un code de secours");
  // La seule administratrice, sans facteur, après la date : elle active elle-même, personne d'autre n'est nécessaire.
  await facteur(admin, false);
  ok((await atteint(admin)) === FERME && (await etat(admin)).fermee === false, "seule administratrice sans facteur : fermée, mais elle lit ce qu'il lui reste à faire");
  await facteur(admin, true);
  ok(JSON.parse(await atteint(admin, "aal2"))[0] === 2, "et retrouve son agence dès qu'elle active");
  // Une fiche déplacée dans une autre agence avec un vieil accès : les rôles d'une autre organisation ne comptent pas, comme pour les droits.
  await db.query("update profils set organisation_id = $2 where user_id = $1", [cobaye, B.org]).catch(() => {});
  if ((await un("select organisation_id o from profils where user_id = $1", [cobaye])).o === B.org) {
    await regler("passé", B.org);
    ok((await etat(cobaye)).exige === false, "un accès resté dans une autre organisation ne donne aucun droit et n'oblige pas");
    await db.query("update profils set organisation_id = $2 where user_id = $1", [cobaye, A.org]);
  }
  ok((await un("select second_facteur_acces($1) a", [desactive])).a.length === 0, "un compte désactivé n'est pas concerné");
  await regler("passé");
  await db.exec("set role service_role");
  const ecrit = await db.query("update membres set role_id = role_id").then(() => true, () => false);
  await db.exec("reset role");
  ok(ecrit, "clé de service : elle écrit toujours les accès");
  await regler("éteint");
  await db.query("delete from membres where user_id = $1", [cobaye]);
  await db.query("update profils set actif = false where user_id = $1", [cobaye]);
  for (const u of [admin, editeur, cobaye]) await facteur(u, false);
}

// ---- La vue d'équipe ----------------------------------------------------------------------------------------------------------------------
console.log("== Vue d'équipe ==");
{
  const vue = async (u, org, niveau = "aal1") => (await sous(u, niveau, "select second_facteur_equipe($1) e", [org])).rows?.[0].e;
  await facteur(C["droit banque"], true);
  const v = await vue(admin, A.org);
  const de = (nom) => v.comptes.find((c) => c.user_id === C[nom]);
  ok(v.comptes.length === 8 && v.concernes === 4 && v.manquent === 3 && v.droits.join() === ATTENDUS.join(), `huit comptes actifs, quatre concernés, trois à activer (${v.comptes.length}, ${v.concernes}, ${v.manquent})`);
  ok(Object.keys(C).filter(de).every((nom) => de(nom).concerne === OBLIGES.has(nom)) && v.comptes.slice(0, 4).every((c) => c.concerne), "chacun dit s'il est concerné, les concernés d'abord");
  ok(de("rôle « tous droits »").acces.join() === "tous_droits" && de("droit salaires, dans la seconde entreprise seulement").acces.join() === "salaires.voir" && de("droit banque").acces.join() === "banque.rapprocher" && !de("autres droits sensibles").acces.length, "et par quels droits");
  const ve = await vue(editeur, A.org);
  ok(ve.comptes.length === 1 && ve.comptes[0].admin && ve.concernes === 4 && ve.manquent === 3, "l'éditeur ne voit que l'administration d'un client, avec le nombre de personnes concernées");
  const vp = await vue(editeur, null);
  ok(vp.comptes.length === 1 && vp.concernes === 1 && vp.comptes[0].concerne, "les comptes éditeur : tous concernés");
  for (const u of [employe, C["rôle « tous droits »"], C["accès partenaire"], adminB]) ok((await sous(u, "aal1", "select second_facteur_equipe($1)", [A.org])).code === "42501", "refusée aux autres comptes");
  for (const f of ["second_facteur_droits()", "second_facteur_acces(null)", "second_facteur_date(null)"]) ok((await sous(admin, "aal2", `select ${f}`)).code === "42501", `${f} ne s'appelle pas par l'API`);
  await facteur(C["droit banque"], false);
}

// ---- Le contrôle se contrôle --------------------------------------------------------------------------------------------------------------
console.log("== Mutations ==");
{
  await relever();
  ok((await matrice({ compter: true })) === 0, "la matrice est juste avant toute mutation (témoin)");
  for (const [titre, fn, ancre, par] of [
    ["les rôles ignorés", "second_facteur_date(uuid)", "second_facteur_acces(p.user_id) <> '{}'", "false"],
    ["tout le monde concerné", "second_facteur_date(uuid)", "second_facteur_acces(p.user_id) <> '{}'", "true"],
    ["« tous droits » oublié", "second_facteur_acces(uuid)", "case when r.tous_droits then", "case when false then"],
    ["les droits de la liste oubliés", "second_facteur_acces(uuid)", "or x = any (v_droits)", ""],
    ["un droit de plus", "second_facteur_droits()", "'banque.voir'", "'banque.voir', 'exports.faire'"],
    ["la banque oubliée", "second_facteur_droits()", "'banque.rapprocher', ", ""],
  ]) {
    const def = (await un("select pg_get_functiondef(to_regprocedure($1)) d", [fn])).d;
    if (!def.includes(ancre)) { ok(false, `${titre} : ancre introuvable`); continue; }
    await db.exec(def.replace(ancre, par));
    const n = await matrice({ compter: true });
    await db.exec(def);
    ok(n > 0, `${titre} : la matrice rougit (${n} écarts)`);
  }
}

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
