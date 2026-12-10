// Vérifie les migrations 240 (profils : adresse et identifiant non modifiables par l'écran) et 242 (journal et alertes des comptes) sur un Postgres en mémoire, toutes migrations jouées.
// Deux organisations fictives, cinq rôles : chaque compte essaie de modifier l'adresse et l'identifiant d'un profil de son organisation, d'une
// autre et du sien. Deux barrières, éprouvées séparément : le droit de colonne, puis le déclencheur seul. Les écritures voulues passent encore.
//   cp <repo>/docs/gestion/verif-{migrations,profils-durcis}.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-profils-durcis.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations, HARNAIS_SUPABASE, empreinte, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M240 = "migration-240-profils-adresse.sql", M242 = "migration-242-profils-journal.sql";
const RETOURS = { [M240]: "retour-240-profils-adresse.sql", [M242]: "retour-242-profils-journal.sql" };

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
horsEtatFinal("retours 240 et 242 : le schéma et les droits d'avant reviennent", 4);
for (const f of migrations(W)) {
  if (!RETOURS[f]) { await db.exec(lire(f)); continue; }
  const num = f.split("-")[1];
  console.log(`== Migration ${num} et retour ==`);
  // Ni l'ordre des objets ni celui des droits dans une liste d'accès ne comptent.
  const tri = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, k.startsWith("profils (") ? String(v).split(/[ ,]/).sort().join() : v])));
  const avant = await empreinte(db);
  await db.exec(lire(f));
  const apres = await empreinte(db);
  await db.exec(lire(f));
  ok(tri(await empreinte(db)) === tri(apres), `la migration ${num} se rejoue sans rien changer`);
  await db.exec(lire(RETOURS[f]));
  const rendu = await empreinte(db);
  ok(tri(rendu) === tri(avant), "le retour rend le schéma d'avant");
  const droits = (await db.query("select column_name c from information_schema.columns where table_schema = 'public' and table_name = 'profils' and has_column_privilege('authenticated', 'public.profils', column_name, 'update')")).rows.map((x) => x.c);
  ok(f === M240 ? droits.includes("email") : droits.length > 4 && !droits.includes("email") && !droits.includes("user_id"), `après le retour ${num}, les droits d'avant`);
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
// Les droits de la migration 242, remis après un essai où le droit de table est rendu.
const DROITS_ECRAN = "revoke update on profils from authenticated; grant update (nom, actif, super_admin, langue) on profils to authenticated";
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
await db.exec(DROITS_ECRAN);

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
for (const droit of ["droit de colonne", "déclencheur seul"]) {
  if (droit !== "droit de colonne") await db.exec("grant update on profils to authenticated");
  for (const [quoi, sql, p] of [["statut d'éditeur", "update profils set plateforme = true where user_id = $1", [A.employe]], ["organisation", "update profils set organisation_id = $2 where user_id = $1", [A.employe, B.org]]])
    ok((await connecte(A.admin, sql, p)).code === "42501", `${quoi} non modifiable (${droit})`);
}
await db.exec(DROITS_ECRAN);
for (const champ of ["actif", "super_admin"]) ok(/Compte de l'éditeur/.test((await connecte(A.admin, `update profils set ${champ} = not ${champ} where user_id = $1`, [editeurAdmin])).err || ""), `compte éditeur : « ${champ} » non modifiable par l'administration d'une organisation`);
ok((await connecte(editeurAdmin, "update profils set actif = actif, super_admin = false where user_id = $1", [editeurAdmin])).n === 1, "l'éditeur garde la main sur son propre compte");
await db.query("update profils set super_admin = true where user_id = $1", [editeurAdmin]);
ok((await connecte(A.admin, "update profils set nom = 'Éditeur', actif = actif, super_admin = super_admin where user_id = $1", [editeurAdmin])).n === 1, "compte éditeur : le nom s'enregistre encore");
ok(/derniere_administratrice/.test((await connecte(B.admin, "update profils set super_admin = false where user_id = $1", [B.admin])).err || ""), "toujours une administration");
const cols = (await db.query("select column_name c, has_column_privilege('authenticated', 'public.profils', column_name, 'update') u from information_schema.columns where table_schema = 'public' and table_name = 'profils'")).rows;
ok(cols.filter((x) => x.u).map((x) => x.c).sort().join() === "actif,langue,nom,super_admin", "authenticated ne modifie que les quatre colonnes de « Gérer l'accès »");
for (const c of ["email", "user_id"]) ok((await un("select has_column_privilege('authenticated', 'public.profils', $1, 'update') d", [c])).d === false, `has_column_privilege(${c}) : faux`);
for (const [nom, u, n] of [["éditeur et administrateur", editeurAdmin, 1], ["administratrice", A.admin, 1], ["éditeur", editeur, 0], ["employé", A.employe, 0], ["partenaire", A.partenaire, 0]]) {
  const r = await connecte(u, "update profils set nom = nom, actif = actif, super_admin = super_admin, langue = langue where user_id = $1", [A.employe]);
  ok(r.ok && r.n === n, `« Gérer l'accès » par ${nom} : ${n ? "enregistré" : "aucune ligne, comme avant"}`);
  ok((await connecte(u, "select definir_ma_langue('en'), definir_rappel_h1(true)")).ok, `sa langue et son rappel, réglés par ${nom}`);
}
const f = await un("select prosecdef, proconfig from pg_proc where proname = 'proteger_profil'");
ok(f.prosecdef && f.proconfig.includes("search_path=public, pg_temp"), "proteger_profil : security definer, search_path=public, pg_temp");
{
  const vierge = new PGlite();
  await vierge.exec(HARNAIS_SUPABASE);
  let refus = "";
  try { await vierge.exec(lire(M240)); } catch (e) { refus = e.message; }
  ok(/jouer d'abord la migration 42/.test(refus), "sur une base sans la 42, la migration 240 refuse de partir");
  await vierge.exec("rollback");
  try { await vierge.exec(lire(M242)); } catch (e) { refus = e.message; }
  ok(/jouer d'abord les migrations 230 et 240/.test(refus), "sur une base sans la 240, la migration 242 refuse de partir");
  await vierge.close();
}

console.log("== Toujours une administration ==");
{
  const C = await agence("cedre");
  const deux = await compte("deux@cedre.test");
  await db.query("update profils set organisation_id = $2, super_admin = true where user_id = $1", [deux, C.org]);
  const actives = async () => (await un("select count(*)::int n from profils where organisation_id = $1 and super_admin and actif", [C.org])).n;
  for (const champ of ["super_admin", "actif"]) ok(/derniere_administratrice/.test((await connecte(C.admin, `update profils set ${champ} = false where organisation_id = $1`, [C.org])).err || "") && (await actives()) === 2, `retirer « ${champ} » à toute l'organisation d'un coup : refusé en entier`);
  ok((await connecte(C.admin, "update profils set actif = false where user_id = $1", [deux])).n === 1, "avec deux administrateurs, l'un désactive l'autre");
  ok(/derniere_administratrice/.test((await connecte(C.admin, "update profils set super_admin = false where user_id = $1", [C.admin])).err || ""), "un administrateur désactivé ne compte pas : le dernier actif reste");
  await db.query("update profils set plateforme = true where user_id = $1", [C.admin]);
  ok(/derniere_administratrice/.test((await connecte(C.admin, "update profils set super_admin = false where user_id = $1", [C.admin])).err || ""), "un éditeur connecté n'y échappe pas");
  await db.query("update profils set plateforme = false, super_admin = true, actif = true where user_id = any($1)", [[C.admin, deux]]);
  // Le service d'authentification supprime un compte sans session, avec son propre rôle de connexion. Sur une copie : PGlite ne revient pas
  // d'un changement de session.
  await db.exec("create role service_comptes login bypassrls; grant usage on schema auth, public to service_comptes; grant select, delete on auth.users to service_comptes; grant select on profils to service_comptes");
  const copie = new PGlite({ loadDataDir: await db.dumpDataDir() });
  await copie.exec("alter table auth.users owner to service_comptes");
  await copie.exec("set session authorization service_comptes");
  const auth = (id) => copie.query("delete from auth.users where id = $1", [id]).then(() => "ok", (e) => e.message);
  const restent = async () => (await copie.query("select count(*)::int n from profils where organisation_id = $1 and super_admin and actif", [C.org])).rows[0].n;
  ok((await auth(deux)) === "ok" && (await restent()) === 1, "supprimer un administrateur sur deux passe");
  ok(/derniere_administratrice/.test(await auth(C.admin)) && (await restent()) === 1, "supprimer le compte du dernier est refusé");
  ok((await auth(C.employe)) === "ok", "supprimer un compte ordinaire passe");
  await copie.close();
  await db.exec("revoke all on profils, auth.users from service_comptes; revoke all on schema auth, public from service_comptes; drop role service_comptes");
  ok((await db.query("delete from auth.users where id = any($1)", [[C.admin, deux]])).affectedRows === 2, "le SQL de maintenance garde la main");
}

console.log("== Journal et alertes des comptes ==");
{
  const admin2 = await compte("admin2@corail.test");
  await db.query("update profils set organisation_id = $2, super_admin = true where user_id = $1", [admin2, A.org]);
  const vider = () => db.exec("delete from notifications; delete from journal where table_name = 'profils'");
  const journal = async () => (await db.query("select organisation_id o, entite_id e, user_id par, cible, libelle, details d from journal where table_name = 'profils' order by id")).rows;
  const alertes = async () => (await db.query("select user_id u, organisation_id o, type, urgence, titre, corps, titre_push, corps_push, lien, donnees, raison from notifications order by user_id")).rows;
  const qui = (l) => l.map((x) => x.u).sort().join();
  const attendus = (...u) => u.sort().join();
  const geste = async (sql, p, u = A.admin) => { await vider(); const r = await connecte(u, sql, p); return { r, j: await journal(), a: await alertes() }; };

  const promo = await geste("update profils set super_admin = true where user_id = $1", [A.employe]);
  ok(promo.r.n === 1 && promo.j.length === 1 && promo.j[0].o === A.org && promo.j[0].e === null && promo.j[0].par === A.admin && promo.j[0].cible === A.employe && Object.keys(promo.j[0].d).join() === "super_admin" && promo.j[0].d.super_admin.avant === false && promo.j[0].d.super_admin.apres === true, "une administration accordée par l'API : une ligne au journal (qui, quelle fiche, avant, après)");
  ok(qui(promo.a) === attendus(admin2, editeur, editeurAdmin), "l'éditeur et les autres administrateurs sont prévenus, pas la personne qui agit ni celle de la fiche");
  ok(promo.a.every((x) => x.type === "compte.acces_modifie" && x.urgence === "urgente" && x.o === A.org && x.lien === "#/admin"), "notification urgente, rattachée à l'organisation");
  const PERSONNEL = /@|Mara|admin2|[0-9a-f]{8}-[0-9a-f]{4}/i;
  ok(promo.a.every((x) => !PERSONNEL.test([x.titre, x.corps, x.titre_push, x.corps_push, JSON.stringify(x.donnees)].join(" "))), "aucun nom, adresse ni identifiant dans le texte");
  ok(promo.a.every((x) => !/corail/i.test(x.titre_push + x.corps_push)), "rien sur l'organisation à l'écran verrouillé");
  const retrait = await geste("update profils set super_admin = false where user_id = $1", [A.employe]);
  ok(retrait.j.length === 1, "une administration retirée : une ligne au journal (alertes : verif-profils-alertes.mjs)");
  for (const [mot, sens, titre] of [["désactivation", "false", /désactivé|deactivated/], ["réactivation", "true", /réactivé|reactivated/]]) {
    const x = await geste(`update profils set actif = ${sens} where user_id = $1`, [A.employe]);
    ok(x.j.length === 1 && x.j[0].d.actif.apres === (sens === "true") && qui(x.a) === attendus(admin2, editeur, editeurAdmin) && x.a.every((l) => titre.test(l.titre)), `${mot} d'un compte : journal et alertes`);
  }
  ok((await geste("update profils set nom = 'Mara B', langue = 'fr', actif = actif, super_admin = super_admin where user_id = $1", [A.employe])).j.length === 0, "un nom ou une langue : ni ligne ni alerte");
  const chezB = await geste("update profils set super_admin = true where user_id = $1", [B.employe], B.admin);
  ok(chezB.a.length && chezB.a.every((x) => x.o === B.org) && qui(chezB.a) === attendus(editeur, editeurAdmin), "un geste dans une organisation ne prévient aucun administrateur d'une autre");
  ok((await connecte(A.admin, "select 1 from journal where organisation_id = $1", [B.org])).rows.length === 0 && (await connecte(B.admin, "select 1 from journal where table_name = 'profils'")).rows.length === 1, "chaque administration lit son journal, jamais celui d'une autre");
  ok((await connecte(B.partenaire, "select 1 from journal where table_name = 'profils'")).rows.length === 0, "un compte ordinaire ne lit pas le journal des comptes");
  ok((await geste("update profils set super_admin = true where user_id = $1", [B.partenaire], A.admin)).j.length === 0, "une tentative refusée n'écrit rien");

  await vider();
  await sous("service_role", null, "update profils set email = 'nouvelle@exemple.test' where user_id = $1", [A.employe]);
  const j = await journal();
  ok(j.length === 1 && JSON.stringify(j[0].d) === '{"email":"modifié"}' && !/@/.test(JSON.stringify(j[0])) && j[0].par === null, "une adresse changée par la maintenance : le fait au journal, sans valeur");
  await vider();
  await db.query("update profils set plateforme = true where user_id = $1", [admin2]);
  ok((await journal())[0].d.plateforme.apres === true, "statut d'éditeur : au journal");
  await db.query("update profils set plateforme = false where user_id = $1", [admin2]);

  console.log("== Préférences et droits ==");
  await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, categorie, type, canal, actif) values ($1, 'organisation', null, 'compte', null, null, false)", [A.org]).catch((e) => ok(false, `préférence d'organisation : ${e.message}`));
  const coupe = await geste("update profils set super_admin = true where user_id = $1", [A.employe]);
  ok(qui(coupe.a) === attendus(admin2, editeur, editeurAdmin), "un réglage de l'organisation ne coupe pas les alertes de compte");
  ok((await un("select notification_canal_actif($1, $2, null, 'compte.acces_modifie', 'push') p", [admin2, A.org])).p === true, "ni leur envoi au téléphone");
  await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, categorie, type, canal, actif) values ($1, 'personne', $2, 'compte', null, 'push', false)", [A.org, admin2]);
  ok((await un("select notification_canal_actif($1, $2, null, 'compte.acces_modifie', 'push') p, notification_canal_actif($1, $2, null, 'compte.acces_modifie', 'centre') c", [admin2, A.org])).p === false, "une personne coupe ses propres pushs");
  ok((await un("select notification_canal_actif($1, $2, null, 'compte.acces_modifie', 'centre') c", [admin2, A.org])).c === true, "l'alerte reste au centre");
  await db.query("insert into preferences_notifications (organisation_id, portee, portee_id, categorie, type, canal, actif) values ($1, 'organisation', null, 'site', null, null, false)", [A.org]);
  ok((await un("select notification_canal_actif($1, $2, null, 'site.demande_recue', 'centre') c", [admin2, A.org])).c === false, "les autres catégories suivent toujours le réglage de l'organisation");
  for (const [nom, u] of [["administratrice", A.admin], ["anon", null]]) ok((await connecte(u, "select alerter_compte($1, 'lien')", [A.org])).code === "42501", `alerter_compte fermée à ${nom}`);
  await vider();
  const lien = await sous("service_role", null, "select alerter_compte($1, 'lien', $2)", [A.org, [A.admin]]);
  ok(lien.ok && qui(await alertes()) === attendus(admin2, A.employe, editeur, editeurAdmin), "lien de mot de passe (fonction « invitation ») : l'éditeur et les administrateurs, sauf la personne qui agit");
  const cassee = await sous("service_role", null, "select alerter_compte($1, 'inconnu') r", [A.org]);
  ok(cassee.ok && cassee.rows[0].r === null, "une alerte impossible n'interrompt pas le geste");
  for (const n of ["suivre_profil", "alerter_compte", "notification_canal_actif"]) ok((await un("select prosecdef and proconfig @> array['search_path=public, pg_temp'] v from pg_proc where proname = $1", [n])).v, `${n} : security definer, search_path=public, pg_temp`);
}

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
