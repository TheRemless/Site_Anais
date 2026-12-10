// Vérifie la migration 256 (droits sensibles) sur un Postgres en mémoire, toutes migrations jouées : alertes quand une personne gagne ou perd un
// rôle à droits sensibles et quand un rôle en gagne un, regroupement, liste réglable par l'éditeur. Chaque point a son témoin.
//   cp <repo>/docs/gestion/verif-{migrations,droits-sensibles}.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-droits-sensibles.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations, HARNAIS_SUPABASE, empreinte, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M256 = "migration-256-droits-sensibles.sql", R256 = "retour-256-droits-sensibles.sql";

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations(W)) {
  if (f !== M256) { await db.exec(lire(f)); continue; }
  console.log("== Migration 256 et retour ==");
  // Ni l'ordre des objets ni celui des droits dans une liste d'accès ne comptent.
  const tri = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, /^[\w ]+ \(/.test(k) ? String(v).split(/[ ,]/).sort().join() : v])));
  const avant = await empreinte(db);
  await db.exec(lire(f));
  const apres = await empreinte(db);
  await db.exec(lire(f));
  ok(tri(await empreinte(db)) === tri(apres), "la migration se rejoue sans rien changer");
  horsEtatFinal("retour de la 256 essayé à sa place, avant les migrations suivantes", 1);
  await db.exec(lire(R256));
  ok(tri(await empreinte(db)) === tri(avant), "le retour rend le schéma d'avant");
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
const compte = async (email, org = null, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  if (org) await db.query("update profils set organisation_id = $2, super_admin = $3, nom = split_part($4, '@', 1) where user_id = $1", [id, org, admin, email]);
  return id;
};
const agence = async (nom) => {
  const org = (await un("insert into organisations (nom, fuseau, langue) values ($1, 'UTC', 'fr') returning id", [nom])).id;
  const ent = (await un("insert into entites (nom, slug, actif, ordre, organisation_id) values ($1, 'principale', true, 1, $2) returning id", [nom, org])).id;
  const role = async (n, tous) => (await un("insert into roles (entite_id, nom, description, portee, permissions, systeme, tous_droits) values ($1, $2, '', 'toute', '{clients.lire}', false, $3) returning id", [ent, n, tous])).id;
  return { org, ent, tous: await role("Direction", true), simple: await role("Saisie", false), a1: await compte(`a1@${nom}.test`, org, true), a2: await compte(`a2@${nom}.test`, org, true), e1: await compte(`e1@${nom}.test`, org), e2: await compte(`e2@${nom}.test`, org) };
};
const A = await agence("corail"), B = await agence("pin");
const editeur = await compte("editeur@logiciel.test");
await db.query("update profils set plateforme = true where user_id = $1", [editeur]);
for (const u of [A.a1, A.a2, A.e1, B.a1, editeur]) await db.query("insert into abonnements_push (user_id, endpoint, p256dh, auth) values ($1, $2, 'k', 's')", [u, `https://push.test/${u}`]);

const vider = () => db.exec("delete from notifications; delete from journal");
const alertes = async (evt = null) => (await db.query("select user_id u, organisation_id o, titre, corps, titre_push, corps_push, lien, donnees, raison, cle_unique from notifications where type = 'compte.acces_modifie' and ($1::text is null or donnees ->> 'evenement' = $1) order by user_id", [evt])).rows;
const pushs = async () => (await db.query("select e.user_id u, extract(epoch from e.prevu_le - now())::int dans from notifications_envois e join notifications n on n.id = e.notification_id")).rows;
const journal = async (t = "profils") => (await db.query("select organisation_id o, user_id par, action, cible, libelle, details d from journal where table_name = $1 order by id", [t])).rows;
const qui = (l) => l.map((x) => x.u).sort().join();
const gens = (...u) => u.sort().join();
const NOMINATIF = /@|\b[ae][12]\b|[0-9a-f]{8}-[0-9a-f]{4}/i;
const neutre = (l) => l.every((x) => !NOMINATIF.test([x.titre, x.corps, x.titre_push, x.corps_push, JSON.stringify(x.donnees)].join(" ")) && !/corail|pin/i.test(x.titre_push + x.corps_push));

console.log("== Droits sensibles ==");
{
  const sens = (await un("select permissions_sensibles('personne') p, permissions_sensibles('role') r, toutes_permissions() t"));
  ok(sens.r.every((x) => sens.t.includes(x)) && sens.p.every((x) => sens.r.includes(x)), "la liste ne nomme que des droits du catalogue");
  const role = async (nom, perms) => (await un("insert into roles (entite_id, nom, description, portee, permissions, systeme) values ($1, $2, '', 'toute', $3, false) returning id", [A.ent, nom, perms])).id;
  const courant = await role("Éditeur ordinaire", ["clients.lire", "dossiers.lire", "finances.voir", "paiements.ecrire", "partenaires.lire"]);
  const compta = await role("Comptable", ["clients.lire", "finances.voir", "partenaires.nets"]);
  const p = await compte("droits@corail.test", A.org);
  const geste = async (sql, params, u = A.a1) => { await vider(); const r = await connecte(u, sql, params); if (!r.ok) ok(false, `${sql} : ${r.err}`); return (await alertes()).filter((x) => x.u === editeur).map((x) => x.donnees.evenement).sort().join(); };
  ok((await geste("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [p, A.ent, courant])) === "", "témoin : une invitation avec un rôle ordinaire (montants compris) n'alerte pas");
  ok((await geste("update membres set role_id = $2 where user_id = $1", [p, compta])) === "droits_sensibles", "une personne qui reçoit un rôle à droits sensibles : alerte");
  const a = await alertes("droits_sensibles");
  ok(qui(a) === gens(A.a2, editeur) && neutre(a), "à l'éditeur et aux autres administrateurs, sans nom");
  ok((await geste("update membres set role_id = $2 where user_id = $1", [p, courant])) === "acces_retire", "elle le perd : alerte");
  await connecte(A.a1, "update membres set role_id = $2 where user_id = $1", [p, compta]);
  ok((await geste("delete from membres where user_id = $1", [p])) === "acces_retire", "son accès est supprimé : alerte");
  await connecte(A.a1, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [p, A.ent, A.tous]);
  ok((await geste("delete from membres where user_id = $1", [p])) === "acces_retire", "un accès « tous droits » supprimé : alerte");
  // Les droits donnés un par un au rôle, et un de moins que tous.
  await connecte(A.a1, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [p, A.ent, courant]);
  ok((await geste("update roles set permissions = permissions || 'clients.ecrire'::text where id = $1", [courant])) === "", "témoin : un droit ordinaire ajouté à un rôle n'alerte pas");
  const bruts = sens.r.filter((x) => !["finances.voir", "paiements.ecrire"].includes(x));
  const rates = [];
  for (const x of bruts) if ((await geste("update roles set permissions = permissions || $2::text where id = $1", [courant, x])) !== "role_elargi") rates.push(x);
  ok(rates.length === 0, `chacun des ${bruts.length} droits sensibles ajouté seul à un rôle alerte ${rates.join()}`);
  const vide = await role("Vide", ["clients.lire"]);
  ok((await geste("update roles set permissions = $2 where id = $1", [vide, ["clients.lire", "finances.voir"]])) === "role_elargi", "un rôle qui gagne les montants alerte, même porté par personne");
  ok((await geste("update roles set permissions = $2 where id = $1", [vide, ["clients.lire"]])) === "", "témoin : un rôle qui perd un droit n'alerte pas");
  ok((await geste("update roles set nom = 'Vide 2', description = 'x' where id = $1", [vide])) === "", "témoin : un rôle renommé n'alerte pas");
  await vider();
  await db.query("update roles set permissions = permissions || 'banque.regler'::text where id = $1", [vide]);
  ok((await alertes()).length === 0, "témoin : un rôle changé par une migration n'alerte pas");
  await vider();
  await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${A.a1}', true);`);
  for (let i = 0; i < 50; i++) { await db.query("update roles set permissions = array['clients.lire', 'exports.faire'] where id = $1", [vide]); await db.query("update roles set permissions = array['clients.lire'] where id = $1", [vide]); }
  for (let i = 0; i < 50; i++) { await db.query("update membres set role_id = $2 where user_id = $1", [p, compta]); await db.query("update membres set role_id = $2 where user_id = $1", [p, vide]); }
  await db.exec("commit");
  const tri = (await alertes()).filter((x) => x.u === editeur).map((x) => x.donnees.evenement).sort().join();
  ok(tri === "acces_retire,droits_sensibles,role_elargi", `cent bascules de rôle et d'accès : une alerte par événement (${tri})`);
  await connecte(A.a1, "update membres set role_id = $2 where user_id = $1", [p, compta]);
  await vider();
  await db.query("delete from auth.users where id = $1", [p]);
  ok((await alertes()).filter((x) => x.u === editeur).map((x) => x.donnees.evenement).join() === "suppression", "un compte supprimé avec son accès sensible : une seule alerte, celle de la suppression");
  await vider();
  await connecte(B.a1, "update roles set permissions = permissions || 'exports.faire'::text where id = $1", [B.simple]);
  ok((await alertes()).length === 2 && (await alertes()).every((x) => x.o === B.org && [B.a2, editeur].includes(x.u)), "témoin : rien chez l'administration d'une autre organisation");
  // La liste de droits d'un rôle : des droits du catalogue, sans valeur vide.
  const creux = await role("Creux", ["clients.lire"]), creuxSimple = await role("Creux simple", ["clients.lire"]);
  const droits = async (id) => JSON.stringify((await un("select permissions p from roles where id = $1", [id])).p);
  const poser = (l) => connecte(A.a1, "update roles set permissions = $2::text[] where id = $1", [creux, l]);
  for (const [quoi, l] of [["une valeur vide", ["clients.lire", null]], ["un droit hors du catalogue", ["clients.lire", "tout.faire"]], ["un texte vide", ["clients.lire", ""]]]) ok((await poser(l)).code === "22023" && (await droits(creux)) === '["clients.lire"]', `${quoi} dans la liste d'un rôle : refusé`);
  ok((await connecte(A.a1, "insert into roles (entite_id, nom, permissions) values ($1, 'Neuf', array['clients.lire', null])", [A.ent])).code === "22023", "pareil à la création");
  ok((await poser(["clients.lire", "vouchers.seul"])).ok && (await connecte(A.a1, "insert into roles (entite_id, nom, permissions) values ($1, 'Complet', $2)", [A.ent, sens.t])).ok, "témoin : tout le catalogue et l'écran simple passent");
  await db.query("update roles set permissions = array['clients.lire', 'ancien.droit'] where id = $1", [creux]);
  ok((await poser(["clients.lire", "ancien.droit", "clients.ecrire"])).ok && (await poser(["clients.lire"])).ok, "témoin : un droit déjà porté, sorti du catalogue, n'empêche pas de modifier le rôle");
  // Une liste ancienne à valeur vide, d'avant le contrôle : les comparaisons tiennent, et rejouer la migration la nettoie.
  const bloque = (await un("select count(*)::int n from pg_trigger where tgname = 'verifier_droits_role'")).n === 1;
  if (bloque) await db.exec("alter table roles disable trigger verifier_droits_role");
  // La 320 refuse aussi ces valeurs en base : sa contrainte est ôtée le temps de fabriquer la liste d'avant elle, puis reposée.
  const SANS_NULL = "roles_permissions_sans_null";
  const contrainte = (await un("select count(*)::int n from pg_constraint where conname = $1", [SANS_NULL])).n === 1;
  if (contrainte) await db.exec(`alter table roles drop constraint ${SANS_NULL}`);
  for (const r of [creux, creuxSimple]) await db.query("update roles set permissions = array['clients.lire', null] where id = $1", [r]);
  ok((await geste("update roles set permissions = array['clients.lire', null, 'salaires.gerer'] where id = $1", [creux])) === "role_elargi", "liste ancienne à valeur vide : un droit sensible gagné alerte");
  const n = await compte("vide@corail.test", A.org);
  await connecte(A.a1, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [n, A.ent, creuxSimple]);
  ok((await geste("update membres set role_id = $2 where user_id = $1", [n, creux])) === "droits_sensibles", "une personne passe d'une de ces listes à l'autre, plus large : alerte");
  ok((await geste("update membres set role_id = $2 where user_id = $1", [n, creuxSimple])) === "acces_retire", "et dans l'autre sens : alerte");
  if (bloque) await db.exec("alter table roles enable trigger verifier_droits_role");
  await db.exec(lire(M256));
  ok((await droits(creux)) === '["clients.lire","salaires.gerer"]' && (await droits(creuxSimple)) === '["clients.lire"]', "la migration retire la valeur vide et garde le reste dans l'ordre");
  if (contrainte) await db.exec(`alter table roles add constraint ${SANS_NULL} check (array_position(permissions, null) is null)`);
  // Beaucoup de rôles élargis d'un coup.
  await db.query("insert into roles (entite_id, nom, description, portee, permissions, systeme) select $1, 'Lot ' || i, '', 'toute', '{clients.lire}', false from generate_series(1, 300) i", [A.ent]);
  await vider();
  const lot = await connecte(A.a1, "update roles set permissions = permissions || 'exports.faire'::text where nom like 'Lot %'");
  const lotAlertes = await alertes();
  ok(lot.n === 300 && qui(lotAlertes) === gens(A.a2, editeur) && lotAlertes.every((x) => x.donnees.evenement === "role_elargi"), `300 rôles élargis en un geste : une alerte par destinataire (${lotAlertes.length} pour ${lot.n} rôles)`);
  // Un accès « tous droits » : les alertes de la 244 restent, sa perte alerte aussi.
  const t = await compte("tous@corail.test", A.org);
  ok((await geste("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [t, A.ent, A.tous])) === "tous_droits", "un accès « tous droits » créé : alerte");
  const t2 = await compte("tous2@corail.test", A.org);
  ok((await geste("update membres set user_id = $2 where user_id = $1", [t, t2])) === "acces_retire,tous_droits", "passé à une autre personne : l'une le gagne, l'autre le perd");
  ok((await geste("update membres set role_id = role_id where user_id = $1", [t2])) === "", "témoin : réécrit à l'identique, rien");
  ok((await geste("update membres set role_id = $2 where user_id = $1", [t2, compta])) === "acces_retire", "réduit à un rôle sensible : elle perd une partie de ses droits, une alerte");
  const admin = await compte("a3@corail.test", A.org, true);
  ok((await geste("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [admin, A.ent, compta])) === "" && (await geste("delete from membres where user_id = $1", [admin])) === "", "témoin : une personne qui administre déjà n'y gagne ni n'y perd rien");

  console.log("== L'éditeur ==");
  const edOrg = await compte("editeur-corail@logiciel.test", A.org, true);
  await db.query("update profils set plateforme = true where user_id = $1", [edOrg]);
  const r1 = await geste("update roles set permissions = permissions || 'banque.regler'::text where id = $1", [compta], edOrg);
  const r2 = await geste("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [t, A.ent, compta], edOrg);
  ok(r1 === "" && r2 === "" && (await alertes()).length === 0, "l'éditeur qui règle son organisation : aucune alerte de droits sensibles");
  ok((await geste("update membres set role_id = $2 where user_id = $1", [t, A.tous], edOrg)) === "tous_droits", "témoin : un accès « tous droits » alerte toujours, même donné par l'éditeur");
  const regler = (u, v) => connecte(u, "select regler_plateforme('droits_sensibles', $1::jsonb)", [JSON.stringify(v)]);
  ok((await regler(A.a1, { personne: [], role: [] })).code === "42501", "une administratrice ne règle pas la liste");
  for (const [quoi, v] of [["droit inconnu", { personne: ["tout.faire"], role: [] }], ["forme fausse", { personne: "x" }], ["liste nue", []]]) ok(!(await regler(editeur, v)).ok, `${quoi} : refusé`);
  ok((await regler(editeur, { personne: ["clients.supprimer"], role: ["documents.supprimer"] })).ok, "l'éditeur règle la liste");
  const autre = await role("Autre", ["clients.lire"]);
  ok((await geste("update roles set permissions = permissions || 'clients.supprimer'::text where id = $1", [autre])) === "role_elargi", "un droit ajouté à la liste alerte");
  const lues = async (u) => (await connecte(u, "select cle from plateforme_reglages order by cle")).rows.map((x) => x.cle).join();
  await connecte(editeur, "select regler_plateforme('contact_options', '{\"libelle\": \"Support\", \"lien\": \"https://exemple.test\"}')");
  // D'autres migrations ajoutent leurs clés lisibles par tous (243 : « application ») : on vérifie la présence et l'absence, pas la liste entière.
  const clesOrg = (await lues(A.a1)).split(","), clesEditeur = (await lues(editeur)).split(",");
  ok(clesOrg.includes("contact_options") && !clesOrg.includes("droits_sensibles") && clesEditeur.includes("contact_options") && clesEditeur.includes("droits_sensibles"), "une organisation lit le contact des options, pas la liste des droits ; l'éditeur lit les deux");
  ok((await geste("update roles set permissions = permissions || 'exports.faire'::text where id = $1", [autre])) === "", "un droit retiré de la liste n'alerte plus");
  ok((await regler(editeur, {})).ok && (await un("select permissions_sensibles('role') r")).r.length === sens.r.length, "une valeur vide rend la liste de départ");
  ok((await connecte(editeur, "select regler_plateforme('contact_options', '{\"libelle\": \"Support\", \"lien\": \"https://exemple.test\"}')")).ok, "témoin : le contact des options se règle toujours");
  ok((await connecte(A.a1, "select permissions_sensibles('role')")).code === "42501", "permissions_sensibles ne s'appelle pas depuis l'écran");
}

console.log("== Fonctions ==");
for (const f of ["suivre_acces", "suivre_role", "verifier_droits_role", "permissions_sensibles", "regler_plateforme", "alerter_compte"]) ok((await un("select count(*)::int n, bool_and(prosecdef and proconfig @> array['search_path=public, pg_temp']) v from pg_proc where proname = $1", [f])).v === true, `${f} : security definer, search_path=public, pg_temp`);

console.log("== Sans la 244 ==");
{
  const vierge = new PGlite();
  await vierge.exec(HARNAIS_SUPABASE);
  let refus = "";
  try { await vierge.exec(lire(M256)); } catch (e) { refus = e.message; }
  ok(/jouer d'abord les migrations 162 et 244/.test(refus), "sur une base sans la 244, la migration refuse de partir");
  await vierge.close();
}

console.log("== Les clés des autres migrations ==");
{
  // Les clés de cet essai. Celles que d'autres migrations du dépôt ont posées avant (243 : « application ») restent en place et ne se comptent pas.
  const NOS = ["contact_options", "autre_reglage", "droits_sensibles", "encore_un"];
  const toutes = async () => [...(await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'plateforme_reglages_cle_check'")).d.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const cles = async () => (await toutes()).filter((x) => NOS.includes(x)).sort().join();
  const poserCles = async (l) => { const l2 = [...l, ...(await toutes()).filter((x) => !NOS.includes(x))]; await db.exec(`alter table plateforme_reglages drop constraint plateforme_reglages_cle_check; alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in (${l2.map((x) => `'${x}'`).join()}))`); };
  const vues = async (u) => (await connecte(u, "select cle from plateforme_reglages order by cle")).rows.map((x) => x.cle).filter((x) => NOS.includes(x)).join();
  const essai = async (quoi, f) => { try { await db.exec(lire(f)); return true; } catch (e) { await db.exec("rollback"); ok(false, `${quoi} : ${e.message}`); return false; } };
  // Une autre migration est passée avant : sa clé et sa ligne sont là.
  horsEtatFinal("la 256 retirée, rejouée et retirée encore autour de clés fictives posées par d'autres migrations", 4);
  await db.exec(lire(R256));
  await poserCles(["contact_options", "autre_reglage"]);
  await db.exec("insert into plateforme_reglages (cle, valeur) values ('autre_reglage', '{}')");
  if (await essai("après une autre clé", M256)) ok((await cles()) === "autre_reglage,contact_options,droits_sensibles", "jouée après une autre migration, elle garde sa clé");
  await connecte(editeur, "select regler_plateforme('droits_sensibles', '{\"personne\": [], \"role\": [\"exports.faire\"]}')");
  ok((await vues(A.a1)) === "autre_reglage,contact_options" && (await vues(editeur)) === "autre_reglage,contact_options,droits_sensibles", "la clé de l'autre migration reste lue par les organisations, les droits sensibles par l'éditeur seul");
  // Une autre migration passe après, puis celle-ci se rejoue et se retire.
  await poserCles(["contact_options", "autre_reglage", "droits_sensibles", "encore_un"]);
  if (await essai("rejouée", M256)) ok((await cles()) === "autre_reglage,contact_options,droits_sensibles,encore_un", "rejouée après une autre, elle ne retire rien");
  if (await essai("retour", R256)) ok((await cles()) === "autre_reglage,contact_options,encore_un" && (await un("select count(*)::int n from plateforme_reglages where cle = 'autre_reglage'")).n === 1, "le retour ne retire que sa clé, les autres lignes restent");
  await db.exec("delete from plateforme_reglages where cle = 'autre_reglage'");
  await db.exec(lire(M256));
}

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
