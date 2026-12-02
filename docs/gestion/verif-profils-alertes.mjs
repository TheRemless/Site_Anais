// Vérifie la migration 244 (alertes des comptes, suite de la 242) sur un Postgres en mémoire, toutes migrations jouées. Deux organisations
// fictives et l'éditeur. A : suppression d'un compte. B : administration retirée. C : heures de silence. D : regroupement par tranche de dix
// minutes. E : rôle « tous droits ». Chaque point a son témoin (ce qui ne doit pas changer).
//   cp <repo>/docs/gestion/verif-{migrations,profils-alertes}.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-profils-alertes.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations, HARNAIS_SUPABASE, empreinte } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M244 = "migration-244-profils-alertes.sql", R244 = "retour-244-profils-alertes.sql";

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations(W)) {
  if (f !== M244) { await db.exec(lire(f)); continue; }
  console.log("== Migration 244 et retour ==");
  // Ni l'ordre des objets ni celui des droits dans une liste d'accès ne comptent.
  const tri = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, /^[\w ]+ \(/.test(k) ? String(v).split(/[ ,]/).sort().join() : v])));
  const avant = await empreinte(db);
  await db.exec(lire(f));
  const apres = await empreinte(db);
  await db.exec(lire(f));
  ok(tri(await empreinte(db)) === tri(apres), "la migration se rejoue sans rien changer");
  await db.exec(lire(R244));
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

console.log("== A. Suppression d'un compte ==");
{
  const voies = [
    ["SQL de maintenance", async (id) => db.query("delete from auth.users where id = $1", [id])],
    ["clé de service", async (id) => sous("service_role", null, "delete from profils where user_id = $1", [id])],
  ];
  for (const [nom, supprimer] of voies) {
    const id = await compte(`parti-${voies.findIndex((v) => v[0] === nom)}@corail.test`, A.org);
    await vider();
    await supprimer(id);
    const j = await journal(), a = await alertes("suppression");
    ok(!(await un("select 1 x from profils where user_id = $1", [id])), `${nom} : le compte est supprimé`);
    ok(j.length === 1 && j[0].action === "delete" && j[0].cible === id && j[0].o === A.org && j[0].d.actif.avant === true && !/@/.test(JSON.stringify(j[0])), `${nom} : une ligne au journal, sans adresse`);
    ok(qui(a) === gens(A.a1, A.a2, editeur) && neutre(a), `${nom} : l'éditeur et les administrateurs sont prévenus`);
  }
  // Le service d'authentification, avec son propre rôle de connexion. Sur une copie : PGlite ne revient pas d'un changement de session.
  const id = await compte("parti-auth@corail.test", A.org);
  await vider();
  await db.exec("create role service_comptes login bypassrls; grant usage on schema auth, public to service_comptes; grant select, delete on auth.users to service_comptes; grant select on profils, journal, notifications to service_comptes");
  const copie = new PGlite({ loadDataDir: await db.dumpDataDir() });
  await copie.exec("alter table auth.users owner to service_comptes; set session authorization service_comptes");
  await copie.query("delete from auth.users where id = $1", [id]);
  const j = (await copie.query("select count(*)::int n from journal where table_name = 'profils' and action = 'delete' and cible = $1", [id])).rows[0].n;
  const a = (await copie.query("select user_id u from notifications where donnees ->> 'evenement' = 'suppression'")).rows;
  ok(j === 1 && qui(a) === gens(A.a1, A.a2, editeur), "service d'authentification : journal et alertes");
  await copie.close();
  await db.exec("revoke all on profils, journal, notifications, auth.users from service_comptes; revoke all on schema auth, public from service_comptes; drop role service_comptes");
  await db.query("delete from auth.users where id = $1", [id]);
  const sans = await compte("sans-organisation@exemple.test");
  await vider();
  await db.query("delete from auth.users where id = $1", [sans]);
  ok((await journal()).length === 1 && (await alertes()).length === 0, "témoin : un compte sans organisation laisse sa ligne, personne à prévenir");
}

console.log("== B. Administration retirée ==");
{
  await db.query("update profils set super_admin = true where user_id = $1", [A.e1]);
  await vider();
  const r = await connecte(A.a1, "update profils set super_admin = false where user_id = $1", [A.e1]);
  const a = await alertes("retrait"), p = await alertes("retrait_personne");
  ok(r.n === 1 && (await journal()).length === 1, "une ligne au journal");
  ok(qui(a) === gens(A.a2, editeur) && neutre(a), "l'éditeur et les autres administrateurs sont prévenus, pas la personne qui agit");
  ok(qui(p) === A.e1 && p[0].lien === "#/" && neutre(p), "la personne écartée est prévenue, avec un lien qu'elle peut ouvrir");
  ok((await connecte(A.e1, "select titre from notifications")).rows.length === 1, "elle lit son alerte alors qu'elle n'administre plus");
  ok((await pushs()).some((x) => x.u === A.e1), "et la reçoit sur son téléphone");
  await vider();
  await db.query("update profils set super_admin = true where user_id = $1", [A.e1]);
  await vider();
  await connecte(A.e1, "update profils set super_admin = false where user_id = $1", [A.e1]);
  ok((await alertes("retrait_personne")).length === 0 && qui(await alertes("retrait")) === gens(A.a1, A.a2, editeur), "témoin : qui se retire soi-même ne se prévient pas, les autres si");
  await vider();
  await connecte(B.a1, "update profils set super_admin = false where user_id = $1", [B.a2]);
  ok((await alertes()).every((x) => x.o === B.org && ![A.a1, A.a2, A.e1].includes(x.u)), "témoin : rien chez l'administration d'une autre organisation");
  await db.query("update profils set super_admin = true where user_id = $1", [B.a2]);
}

console.log("== C. Heures de silence ==");
{
  const maintenant = (await un("select to_char(now() at time zone 'UTC', 'HH24:MI') h")).h;
  const plage = async (portee, id, urgent) => db.query("insert into preferences_notifications (organisation_id, portee, portee_id, silence_debut, silence_fin, laisser_urgent) values ($1, $2, $3, $4::time, $4::time - interval '1 minute', $5)", [A.org, portee, id, maintenant, urgent]);
  const promouvoir = async () => { await db.query("update profils set super_admin = false where user_id = $1", [A.e2]); await vider(); await connecte(A.a1, "update profils set super_admin = true where user_id = $1", [A.e2]); return (await pushs()).find((x) => x.u === A.a2).dans; };
  await plage("organisation", null, false);
  ok((await un("select extract(epoch from notification_fin_silence($1, $2, now(), 'urgente') - now())::int s", [A.a2, A.org])).s > 80000, "témoin : cette plage d'organisation retarde une notification ordinaire de presque un jour");
  ok((await promouvoir()) <= 0, "une alerte de compte part tout de suite malgré la plage de l'organisation");
  await db.query("update notifications_envois set etat = 'en_cours'");
  const envoi = await un("select id from notifications_envois where user_id = $1", [A.a2]);
  await db.query("select notifications_distribuees($1::jsonb)", [JSON.stringify([{ envois: [envoi.id], etat: "echec", erreur: "500" }])]);
  ok((await un("select extract(epoch from prevu_le - now())::int s from notifications_envois where id = $1", [envoi.id])).s <= 600, "sa relance après un échec d'envoi aussi");
  await db.query("select notifier($1, 'rappel.veille', $2, $3, 'temoin')", [A.org, { personnes: [A.a2] }, { textes: { fr: { titre: "Rappel" } } }]);
  ok((await un("select extract(epoch from e.prevu_le - now())::int s from notifications_envois e join notifications n on n.id = e.notification_id where n.type = 'rappel.veille'")).s > 80000, "témoin : les autres types suivent toujours la plage de l'organisation");
  await plage("personne", A.a2, false);
  ok((await promouvoir()) > 80000, "la plage de la personne, qui refuse les urgences, est gardée");
  await db.query("update preferences_notifications set laisser_urgent = true where portee = 'personne'");
  ok((await promouvoir()) <= 0, "la personne qui laisse passer les urgences est prévenue tout de suite");
  await db.exec("delete from preferences_notifications where silence_debut is not null");
  await db.query("update profils set super_admin = false where user_id = $1", [A.e2]);
}

console.log("== D. Regroupement par tranche de dix minutes ==");
{
  // Une seule transaction : now() ne change pas, la tranche non plus.
  await vider();
  await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${A.a1}', true);`);
  for (let i = 0; i < 500; i++) await db.query("update profils set actif = not actif where user_id = $1", [A.e2]);
  await db.exec("commit");
  const a = await alertes();
  const parPersonne = [A.a2, editeur].map((u) => a.filter((x) => x.u === u).length);
  ok((await journal()).length === 500, "500 bascules d'un compte : 500 lignes au journal");
  ok(parPersonne.every((n) => n === 2) && a.length === 4, "deux alertes par personne prévenue (désactivation, réactivation)");
  ok((await pushs()).length === 4, "et autant d'envois au téléphone");
  ok(a.every((x) => x.cle_unique && !x.cle_unique.includes(A.e2)), "la clé ne porte pas l'identifiant du compte en clair");
  const tranche = (n) => db.query("update notifications set cle_unique = regexp_replace(cle_unique, '\\d+$', ((regexp_match(cle_unique, '(\\d+)$'))[1]::bigint - $1)::text)", [n]);
  await tranche(1);
  await connecte(A.a1, "update profils set actif = false where user_id = $1", [A.e2]);
  ok((await alertes("desactivation")).filter((x) => x.u === editeur).length === 2, "dans la tranche suivante, l'alerte repart");
  await vider();
  await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${A.a1}', true);`);
  for (const u of [A.e1, A.e2]) await db.query("update profils set super_admin = true where user_id = $1", [u]);
  await db.exec("commit");
  ok((await alertes("promotion")).filter((x) => x.u === editeur).length === 2, "témoin : deux personnes promues dans la même tranche, deux alertes");
  await db.query("update profils set super_admin = false, actif = true where user_id = any($1)", [[A.e1, A.e2]]);
  await vider();
  for (let i = 0; i < 3; i++) await sous("service_role", null, "select alerter_compte(p_org => $1, p_evenement => 'lien', p_sauf => $2, p_compte => $3)", [A.org, [A.a1], A.e1]);
  await sous("service_role", null, "select alerter_compte(p_org => $1, p_evenement => 'lien', p_sauf => $2)", [A.org, [A.a1]]);
  ok((await alertes("lien")).filter((x) => x.u === editeur && x.cle_unique).length === 1, "trois liens de mot de passe pour un même compte : une alerte");
  ok((await alertes("lien")).filter((x) => x.u === editeur && !x.cle_unique).length === 1, "témoin : l'appel de la fonction d'avant, sans le compte, alerte encore");
}

console.log("== E. Rôle « tous droits » ==");
{
  await vider();
  ok((await connecte(A.a1, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [A.e1, A.ent, A.simple])).ok && (await alertes()).length === 0, "témoin : un rôle ordinaire donné, aucune alerte");
  await connecte(A.a1, "update membres set role_id = $2 where user_id = $1", [A.e1, A.tous]);
  let a = await alertes("tous_droits");
  ok(qui(a) === gens(A.a2, editeur) && neutre(a), "un accès qui passe à « tous droits » : l'éditeur et les autres administrateurs");
  ok((await journal("membres")).length === 2, "le journal des accès reste tel quel");
  await vider();
  await connecte(A.a1, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [A.e2, A.ent, A.tous]);
  ok(qui(await alertes("tous_droits")) === gens(A.a2, editeur), "un accès créé avec « tous droits » : alerte");
  await connecte(A.a1, "update membres set role_id = role_id where user_id = $1", [A.e2]);
  ok((await alertes("tous_droits")).length === 2, "témoin : rien de plus quand le rôle ne change pas");
  // Un accès « tous droits » qui change de personne ou d'entreprise, sans que le rôle change de nature.
  await db.query("delete from membres where user_id = any($1)", [[A.e1, A.e2]]);
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [A.e1, A.ent, A.tous]);
  await vider();
  const passe = await connecte(A.a1, "update membres set user_id = $2 where user_id = $1", [A.e1, A.e2]);
  ok(passe.n === 1 && qui(await alertes("tous_droits")) === gens(A.a2, editeur), "un accès « tous droits » passé à une autre personne : alerte");
  const ent2 = (await un("insert into entites (nom, slug, actif, ordre, organisation_id) values ('Seconde', 'seconde', true, 2, $1) returning id", [A.org])).id;
  const tous2 = (await un("insert into roles (entite_id, nom, description, portee, permissions, systeme, tous_droits) values ($1, 'Direction', '', 'toute', '{clients.lire}', false, true) returning id", [ent2])).id;
  await vider();
  const ailleurs = await connecte(A.a1, "update membres set entite_id = $2, role_id = $3 where user_id = $1", [A.e2, ent2, tous2]);
  ok(ailleurs.n === 1 && qui(await alertes("tous_droits")) === gens(A.a2, editeur), "un accès « tous droits » passé à une autre entreprise : alerte");
  await vider();
  await connecte(A.a1, "update membres set user_id = user_id, entite_id = entite_id, role_id = role_id where user_id = $1", [A.e2]);
  ok((await alertes()).length === 0, "témoin : le même accès réécrit à l'identique, aucune alerte");
  await db.query("delete from membres where user_id = any($1)", [[A.e1, A.e2]]);
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $3, $4), ($2, $3, $4)", [A.e1, A.e2, A.ent, A.simple]);
  await vider();
  await connecte(A.a1, "update roles set tous_droits = true where id = $1", [A.simple]);
  a = await alertes("tous_droits");
  ok(a.filter((x) => x.u === editeur).length === 2 && a.filter((x) => x.u === A.a2).length === 2, "un rôle qui devient « tous droits » : une alerte par personne qui le porte");
  await vider();
  await connecte(A.a1, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [A.a2, A.ent, A.tous]);
  ok((await alertes()).length === 0, "témoin : une personne qui administre déjà l'organisation n'y gagne rien, aucune alerte");
  await vider();
  await connecte(A.a1, "delete from membres where user_id = $1 and entite_id = $2", [A.a2, A.ent]);
  ok((await alertes()).length === 0, "témoin : ni n'y perd rien");

}

console.log("== F. Droits sensibles ==");
{
  const sens = (await un("select permissions_sensibles(false) p, permissions_sensibles(true) r, toutes_permissions() t"));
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
}

console.log("== Journal des accès ==");
{
  const p = await compte("journal-secret@corail.test", A.org);
  await db.query("update profils set nom = 'Mara' where user_id = $1", [p]);
  const sans = await compte("sansnom@corail.test", A.org);
  await db.query("update profils set nom = null where user_id = $1", [sans]);
  await vider();
  for (const u of [p, sans]) await connecte(A.a1, "insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, A.ent, A.simple]);
  await connecte(A.a1, "delete from membres where user_id = $1", [p]);
  const l = await journal("membres");
  ok(l.map((x) => x.libelle).join("|") === "Mara||Mara" && !/@/.test(JSON.stringify(l)), "création et suppression d'un accès : le nom, jamais l'adresse");
  ok(l.every((x) => x.cible.startsWith(A.ent)), "témoin : la ligne désigne toujours l'accès");
  await connecte(A.a1, "update roles set nom = 'Saisie 2' where id = $1", [A.simple]);
  ok((await journal("roles"))[0].libelle === "Saisie 2", "témoin : les autres lignes du journal gardent leur libellé");
}

console.log("== Second facteur retiré (événement prêt, émis par une migration suivante) ==");
{
  await vider();
  await sous("service_role", null, "select alerter_compte(p_org => $1, p_evenement => 'second_facteur', p_sauf => $2, p_compte => $3)", [A.org, [A.a1, A.e1], A.e1]);
  await sous("service_role", null, "select alerter_compte(p_org => $1, p_evenement => 'second_facteur_personne', p_compte => $2)", [A.org, A.e1]);
  const a = await alertes("second_facteur"), p = await alertes("second_facteur_personne");
  ok(qui(a) === gens(A.a2, editeur) && neutre(a), "l'éditeur et les autres administrateurs");
  ok(qui(p) === A.e1 && p[0].lien === "#/" && neutre(p), "la personne concernée, seule, avec son propre texte");
  ok(a.every((x) => x.titre === "Second facteur retiré" && x.titre_push === x.titre && x.corps_push === "Ouvrez Gestion pour vérifier."), "titre et texte de l'écran verrouillé, sans l'organisation");
  await vider();
  await sous("service_role", null, "select alerter_compte($1, 'second_facteur', $2)", [A.org, [A.a1]]);
  ok(qui(await alertes("second_facteur")) === gens(A.a2, editeur), "l'appel court, à trois paramètres, marche");
}

console.log("== Fonctions ==");
for (const f of ["suivre_profil", "suivre_acces", "suivre_role", "alerter_compte", "garder_une_administration", "notification_fin_silence_type"]) ok((await un("select count(*)::int n, bool_and(prosecdef and proconfig @> array['search_path=public, pg_temp']) v from pg_proc where proname = $1", [f])).v === true, `${f} : security definer, search_path=public, pg_temp`);
ok((await un("select count(*)::int n from pg_proc where proname = 'alerter_compte'")).n === 1, "une seule alerter_compte");
for (const [nom, u] of [["administratrice", A.a1], ["anon", null]]) ok((await connecte(u, "select alerter_compte($1, 'lien')", [A.org])).code === "42501", `alerter_compte fermée à ${nom}`);
{
  const vierge = new PGlite();
  await vierge.exec(HARNAIS_SUPABASE);
  let refus = "";
  try { await vierge.exec(lire(M244)); } catch (e) { refus = e.message; }
  ok(/jouer d'abord la migration 242/.test(refus), "sur une base sans la 242, la migration refuse de partir");
  await vierge.close();
}

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
