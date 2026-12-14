// Vérifie la migration 355 (« Mes automatismes » : fait ou écarté) sur un Postgres en mémoire : schema.sql puis toutes les migrations.
// Deux organisations fictives. Contrôles : droits par rôle, portée « mes dossiers », cloison entre organisations, une marque par clé, qui et
// quand écrits par la base, la marque part avec son dossier, retour rejoué deux fois puis migration reposée.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-automatismes-faits.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, horsEtatFinal, HARNAIS_SUPABASE } from "./verif-migrations.mjs";

const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const MIG = "migration-355-automatismes-faits.sql";
const liste = migrationsDuDepot();
ok(liste.includes(MIG), "la migration 355 est dans la liste");
// Jouée deux fois de suite à sa place : elle se rejoue sans erreur.
for (const f of avecRejeu(liste, MIG)) await db.exec(lire(f));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

const OA = (await un("insert into organisations (nom) values ('Agence Alpha (fictive)') returning id")).id;
const OB = (await un("insert into organisations (nom) values ('Agence Beta (fictive)') returning id")).id;
const A = (await un("insert into entites (organisation_id, slug, nom) values ($1, 'alpha', 'Alpha') returning id", [OA])).id;
const B = (await un("insert into entites (organisation_id, slug, nom) values ($1, 'beta', 'Beta') returning id", [OB])).id;
const compte = async (email) => (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
const membre = async (u, entite, portee, droits) => {
  await db.query("update profils set organisation_id = (select organisation_id from entites where id = $1) where user_id = $2", [entite, u]);
  const role = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, $3, $4) returning id", [entite, `r-${u.slice(0, 8)}`, portee, droits])).id;
  await db.query("insert into membres values ($1, $2, $3)", [u, entite, role]);
};
const ADMIN_A = await compte("admin@alpha.test");
await membre(ADMIN_A, A, "toute", ["clients.lire", "dossiers.lire", "dossiers.ecrire", "dossiers.supprimer"]);
const LECTURE = await compte("lecture@alpha.test");
await membre(LECTURE, A, "toute", ["clients.lire", "dossiers.lire"]);
const SIENS = await compte("siens@alpha.test");
await membre(SIENS, A, "mes_dossiers", ["clients.lire", "dossiers.lire", "dossiers.ecrire"]);
const ADMIN_B = await compte("admin@beta.test");
await membre(ADMIN_B, B, "toute", ["clients.lire", "dossiers.lire", "dossiers.ecrire"]);

const dossier = async (entite, ref, responsable = null) => {
  const c = (await un("insert into clients (entite_id, nom) values ($1, 'Client fictif') returning id", [entite])).id;
  return (await un("insert into dossiers (entite_id, ref, client_id, responsable_id) values ($1, $2, $3, $4) returning id", [entite, ref, c, responsable])).id;
};
const D1 = await dossier(A, "A-1");
const D2 = await dossier(A, "A-2", SIENS);
const DB = await dossier(B, "B-1");

const comme = async (u, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
const noter = (u, entite, d, cle, statut = "fait") => comme(u, "insert into automatismes_faits (entite_id, dossier_id, cle, statut, cree_par) values ($1, $2, $3, $4, $5) on conflict (entite_id, cle) do update set statut = excluded.statut returning cree_par, statut", [entite, d, cle, statut, ADMIN_B]);
const lues = async (u) => (await comme(u, "select cle from automatismes_faits order by cle")).rows.map((x) => x.cle).join(" ");

console.log("Droits :");
const r = await noter(ADMIN_A, A, D1, "a_x:d1:2026-12-20");
ok(r.ok && r.rows[0].cree_par === ADMIN_A, "noter, et « qui » est écrit par la base, pas par le navigateur");
ok((await noter(ADMIN_A, A, D1, "a_x:d1:2026-12-20", "ecarte")).rows[0].statut === "ecarte", "la même clé deux fois : une seule marque, mise à jour");
ok((await un("select count(*)::int n from automatismes_faits")).n === 1, "une seule ligne");
ok((await lues(LECTURE)) === "a_x:d1:2026-12-20", "un rôle en lecture voit les marques");
ok(!(await noter(LECTURE, A, D1, "a_x:autre")).ok, "mais n'en écrit pas");
ok((await comme(LECTURE, "delete from automatismes_faits returning id")).rows.length === 0, "ni n'en reprend");
ok((await noter(SIENS, A, D2, "a_x:d2")).ok, "« mes dossiers » : sur son dossier");
ok(!(await noter(SIENS, A, D1, "a_x:d1bis")).ok, "pas sur le dossier d'une autre");
ok((await lues(SIENS)) === "a_x:d2", "et ne lit que les marques de ses dossiers");

console.log("Cloison :");
ok((await lues(ADMIN_B)) === "", "B ne lit rien de A");
ok(!(await noter(ADMIN_B, A, D1, "a_x:vol")).ok, "B n'écrit pas chez A");
ok(!(await noter(ADMIN_B, B, D1, "a_x:vol")).ok, "ni chez lui avec un dossier de A");
ok((await comme(ADMIN_B, "delete from automatismes_faits returning id")).rows.length === 0, "ni n'efface");
ok((await noter(ADMIN_B, B, DB, "a_x:d1:2026-12-20")).ok, "la même clé vit à part chez B");
ok(!(await noter(ADMIN_A, A, D1, "x")).ok && !(await noter(ADMIN_A, A, D1, "a_x:z", "peut-être")).ok, "clé et statut contrôlés");

console.log("Effacement et retour :");
await db.query("delete from dossiers where id = $1", [D2]);
ok((await un("select count(*)::int n from automatismes_faits where dossier_id = $1", [D2])).n === 0, "le dossier supprimé emporte ses marques");
ok((await comme(ADMIN_A, "delete from automatismes_faits where cle = 'a_x:d1:2026-12-20' returning id")).rows.length === 1, "reprendre une marque la retire");
const RETOUR = "retour-355-automatismes-faits.sql";
horsEtatFinal("retour de la 355 puis la migration reposée", 1);
await db.exec(lire(RETOUR));
await db.exec(lire(RETOUR));
ok((await un("select to_regclass('public.automatismes_faits') t")).t === null, "retour rejoué deux fois : la table est partie");
await db.exec(lire(MIG));
ok((await noter(ADMIN_A, A, D1, "a_x:retour")).ok, "la migration se repose ensuite");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
