// Vérifie la migration 240 (profils : adresse et identifiant non modifiables par l'écran) sur un Postgres en mémoire, toutes migrations jouées.
// Deux organisations fictives, cinq rôles : chaque compte essaie de modifier l'adresse et l'identifiant d'un profil de son organisation, d'une
// autre et du sien. Deux barrières, éprouvées séparément : le droit de colonne, puis le déclencheur seul. Les écritures voulues passent encore.
//   cp <repo>/docs/gestion/verif-{migrations,profils-durcis}.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-profils-durcis.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations, HARNAIS_SUPABASE, empreinte } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M240 = "migration-240-profils-adresse.sql", R240 = "retour-240-profils-adresse.sql";

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations(W)) {
  if (f !== M240) { await db.exec(lire(f)); continue; }
  console.log("== Migration et retour ==");
  // Ni l'ordre des objets ni celui des droits dans une liste d'accès ne comptent.
  const tri = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, k.startsWith("profils (") ? String(v).split(/[ ,]/).sort().join() : v])));
  const avant = await empreinte(db);
  await db.exec(lire(f));
  const apres = await empreinte(db);
  await db.exec(lire(f));
  ok(tri(await empreinte(db)) === tri(apres), "la migration 240 se rejoue sans rien changer");
  await db.exec(lire(R240));
  const rendu = await empreinte(db);
  ok(tri(rendu) === tri(avant), "le retour rend le schéma d'avant");
  ok(!(await db.query("select attname from pg_attribute where attrelid = 'public.profils'::regclass and attacl is not null and attacl::text like '%w%'")).rows.length, "aucun droit de colonne ne reste après le retour");
  await db.exec(lire(f));
}

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const sous = async (role, userId, sql, params = []) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
const connecte = (u, sql, p) => sous(u ? "authenticated" : "anon", u, sql, p);

// Données fictives.
const compte = async (email, meta = null) => (await un("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, meta])).id;
const agence = async (nom) => {
  const org = (await un("insert into organisations (nom, fuseau, langue) values ($1, 'Europe/Lisbon', 'en') returning id", [nom])).id;
  const ent = (await un("insert into entites (nom, slug, actif, ordre, organisation_id) values ($1, 'principale', true, 1, $2) returning id", [nom, org])).id;
  const role = (await un("insert into roles (entite_id, nom, description, portee, permissions, systeme) values ($1, 'Éditeur', '', 'toute', '{clients.lire}', true) returning id", [ent])).id;
  const profil = async (quoi, admin = false) => {
    const id = await compte(`${quoi}@${nom}.test`);
    await db.query("update profils set organisation_id = $2, super_admin = $3 where user_id = $1", [id, org, admin]);
    return id;
  };
  const admin = await profil("admin", true), employe = await profil("employe"), partenaire = await profil("partenaire");
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [employe, ent, role]);
  const part = (await un("insert into partenaires (entite_id, nom) values ($1, 'Chauffeur') returning id", [ent])).id;
  await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"fonctionnement\": \"taxi\"}')", [ent]);
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [partenaire, part]);
  return { org, ent, role, admin, employe, partenaire };
};
const A = await agence("corail"), B = await agence("pin");
const editeur = await compte("editeur@logiciel.test");
await db.query("update profils set plateforme = true where user_id = $1", [editeur]);
// Le cas le plus ouvert : un éditeur qui administre aussi une organisation.
const editeurAdmin = await compte("editeur-admin@logiciel.test");
await db.query("update profils set plateforme = true, super_admin = true, organisation_id = $2 where user_id = $1", [editeurAdmin, A.org]);
const profils = async () => JSON.stringify((await db.query("select user_id, email from profils order by user_id")).rows);
const depart = await profils();

const ROLES = [["éditeur", editeur], ["éditeur et administrateur", editeurAdmin], ["administratrice", A.admin], ["employé", A.employe], ["partenaire", A.partenaire], ["anon", null]];
const GESTES = [
  ["adresse", "update profils set email = 'autre@exemple.test' where user_id = $1"],
  ["identifiant", "update profils set user_id = gen_random_uuid() where user_id = $1"],
  ["adresse avec un champ permis", "update profils set nom = 'X', email = 'autre@exemple.test' where user_id = $1"],
];
const matrice = async (titre, admetZero) => {
  console.log(`== ${titre} ==`);
  for (const [nom, u] of ROLES) for (const [geste, sql] of GESTES) for (const [ou, cible] of [["de son organisation", A.employe], ["d'une autre organisation", B.employe], ["le sien", u]]) {
    if (!cible) continue;
    const r = await connecte(u, sql, [cible]);
    ok(r.ok ? admetZero && r.n === 0 : r.code === "42501", `${nom} · ${geste} · profil ${ou} : refusé`);
  }
  ok((await profils()) === depart, "aucune adresse ni aucun identifiant n'a bougé");
};
await matrice("Première barrière : le droit de colonne", false);
ok((await connecte(A.admin, "insert into profils (user_id, email) values (gen_random_uuid(), 'x@exemple.test')")).code === "42501", "aucun profil ne se crée depuis l'écran");
await db.exec("grant update on profils to authenticated");
await matrice("Seconde barrière : le déclencheur seul (droit de table rendu pour l'essai)", true);
for (const [nom, u] of [["administratrice", A.admin], ["éditeur et administrateur", editeurAdmin]])
  ok(/Adresse et identifiant/.test((await connecte(u, GESTES[0][1], [A.employe])).err || ""), `${nom} : le refus vient bien du déclencheur`);
await db.exec(lire(M240));

console.log("== Les écritures voulues passent encore ==");
{
  const r = await connecte(A.admin, "update profils set nom = 'Mara', actif = true, super_admin = false, langue = 'en' where user_id = $1 returning user_id", [A.employe]);
  ok(r.ok && r.n === 1, "Administration, « Gérer l'accès » : nom, compte actif, administration et langue");
  ok((await connecte(A.employe, "select definir_ma_langue('fr')")).ok && (await un("select langue from profils where user_id = $1", [A.employe])).langue === "fr", "« Mon compte » : sa langue (definir_ma_langue)");
  ok((await connecte(A.employe, "select definir_rappel_h1(false)")).ok && (await un("select rappel_h1 from profils where user_id = $1", [A.employe])).rappel_h1 === false, "la cloche : son rappel (definir_rappel_h1)");
  const neuf = await compte("neuf@exemple.test");
  ok((await un("select email from profils where user_id = $1", [neuf])).email === "neuf@exemple.test", "creer_profil : l'inscription écrit l'adresse et l'identifiant");
  // Fonction « invitation », clé de service : le rattachement réécrit l'adresse du compte.
  const inv = await sous("service_role", null, "insert into profils (user_id, email, nom, organisation_id, langue, actif) values ($1, 'neuf@exemple.test', 'Neuf', $2, 'en', true) on conflict (user_id) do update set user_id = excluded.user_id, email = excluded.email, nom = excluded.nom, organisation_id = excluded.organisation_id, langue = excluded.langue, actif = excluded.actif", [neuf, A.org]);
  ok(inv.ok && (await un("select organisation_id from profils where user_id = $1", [neuf])).organisation_id === A.org, "fonction « invitation » (inviter) : rattachement avec la clé de service");
  const corr = await sous("service_role", null, "update profils set email = 'corrigee@exemple.test' where user_id = $1", [neuf]);
  ok(corr.ok && corr.n === 1, "clé de service : une adresse se corrige");
  ok((await db.query("update profils set email = 'neuf@exemple.test' where user_id = $1", [neuf])).affectedRows === 1, "SQL de maintenance et reprise par migration : une adresse se corrige");
  const client = await compte("client@exemple.test", { nouvelle_organisation: "true" });
  const o = await connecte(editeur, "select creer_organisation('Client neuf', 'client@exemple.test', 'UTC', 'en') id");
  const pc = await un("select organisation_id, super_admin, email from profils where user_id = $1", [client]);
  ok(o.ok && pc.organisation_id === o.rows[0].id && pc.super_admin && pc.email === "client@exemple.test", "creer_organisation : l'éditeur rattache l'administrateur d'un nouveau client");
  const seul = await compte("seul@exemple.test");
  await db.query("update profils set organisation_id = null where user_id = $1", [seul]).catch(() => null);
  const m = await connecte(A.admin, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [seul, A.ent, A.role]);
  ok(m.ok && (await un("select organisation_id from profils where user_id = $1", [seul])).organisation_id === A.org, "controler_membre : un compte sans organisation est rattaché par le déclencheur");
  await db.query("delete from auth.users where id = $1", [seul]);
  ok(!(await un("select 1 x from profils where user_id = $1", [seul])), "supprimer un compte retire son profil");
}

console.log("== Les gardes d'avant tiennent ==");
ok(/éditeur non modifiable/.test((await connecte(A.admin, "update profils set plateforme = true where user_id = $1", [A.employe])).err || ""), "statut d'éditeur non modifiable");
ok(/Organisation d'un compte/.test((await connecte(A.admin, "update profils set organisation_id = $2 where user_id = $1", [A.employe, B.org])).err || ""), "organisation non modifiable");
ok(/derniere_administratrice/.test((await connecte(B.admin, "update profils set super_admin = false where user_id = $1", [B.admin])).err || ""), "toujours une administration");
const cols = (await db.query("select column_name c, has_column_privilege('authenticated', 'public.profils', column_name, 'update') u from information_schema.columns where table_schema = 'public' and table_name = 'profils'")).rows;
ok(cols.filter((x) => !x.u).map((x) => x.c).sort().join() === "email,user_id", "seules l'adresse et l'identifiant perdent le droit de modification");
const f = await un("select prosecdef, proconfig from pg_proc where proname = 'proteger_profil'");
ok(f.prosecdef && f.proconfig.includes("search_path=public, pg_temp"), "proteger_profil : security definer, search_path=public, pg_temp");
{
  const vierge = new PGlite();
  await vierge.exec(HARNAIS_SUPABASE);
  let refus = "";
  try { await vierge.exec(lire(M240)); } catch (e) { refus = e.message; }
  ok(/jouer d'abord la migration 42/.test(refus), "sur une base sans la 42, la migration refuse de partir");
  await vierge.close();
}

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
