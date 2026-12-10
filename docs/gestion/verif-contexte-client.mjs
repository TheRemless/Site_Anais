// Vérifie la migration 243 (pays d'un client neuf, organisation de l'application d'origine) sur un Postgres en mémoire, toutes migrations jouées.
//   cp <repo>/docs/gestion/verif-{migrations,contexte-client}.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-contexte-client.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import * as chargeur from "./verif-migrations.mjs";
const { migrations, HARNAIS_SUPABASE, empreinte } = chargeur;
// Garde d'ordre du chargeur (PR 448) : une section qui vérifie exprès une base défaite se déclare. Un chargeur d'avant cette garde n'a rien à déclarer.
const horsEtatFinal = chargeur.horsEtatFinal ?? (() => {});
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M = "migration-243-contexte-client.sql", R = "retour-243-contexte-client.sql";

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const orgs = async () => JSON.stringify((await db.query("select * from organisations order by id")).rows);
for (const f of migrations(W)) {
  if (f !== M) { await db.exec(lire(f)); continue; }
  console.log("== Migration et retour ==");
  const [avant, lignes] = [JSON.stringify(await empreinte(db)), await orgs()];
  await db.exec(lire(f));
  const apres = JSON.stringify(await empreinte(db));
  ok((await orgs()) === lignes, "aucune organisation existante n'est modifiée");
  await db.exec(lire(f));
  ok(JSON.stringify(await empreinte(db)) === apres, "la migration 243 se rejoue sans rien changer");
  const posee = (await db.query("select valeur from plateforme_reglages where cle = 'application'")).rows[0].valeur;
  await db.query(`update plateforme_reglages set valeur = '{"origine": null}'::jsonb where cle = 'application'`);
  await db.exec(lire(f));
  ok((await db.query("select valeur -> 'origine' = 'null'::jsonb as vide from plateforme_reglages where cle = 'application'")).rows[0].vide, "une origine vidée exprès le reste quand la migration est rejouée");
  await db.query("update plateforme_reglages set valeur = $1 where cle = 'application'", [posee]);
  horsEtatFinal("retour de la 243 essayé à sa place, avant les migrations suivantes", 1);
  await db.exec(lire(R));
  ok(JSON.stringify(await empreinte(db)) === avant, "le retour rend le schéma d'avant");
  await db.exec(lire(R));
  await db.exec(lire(f));
}

const sous = async (role, userId, sql, params = []) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
const compte = async (email, org, champs = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("insert into profils (user_id, email, organisation_id, actif) values ($1, $2, $3, true) on conflict (user_id) do update set organisation_id = $3, actif = true", [id, email, org]);
  for (const [k, v] of Object.entries(champs)) await db.query(`update profils set ${k} = $1 where user_id = $2`, [v, id]);
  return id;
};
const premiere = (await un("select id from organisations order by created_at, id limit 1")).id;
const neuve = (await un("insert into organisations (nom, fuseau, langue) values ('Agence du Port', 'Europe/Lisbon', 'en') returning id")).id;
const voisine = (await un("insert into organisations (nom, fuseau, langue, pays) values ('Agence du Lac', 'Europe/Paris', 'fr', 'BE') returning id")).id;
const editeur = await compte("editeur@essai.test", premiere, { plateforme: true });
const admin = await compte("admin@essai.test", neuve, { super_admin: true });
const appel = "select regler_contexte_client($1, $2, $3, $4, $5)";
const PT = ["PT", "+351", "pt-PT", "EUR"];

console.log("== Qui peut ==");
ok((await sous("anon", "", appel, [neuve, ...PT])).code === "42501", "sans compte : refusé");
ok((await sous("authenticated", admin, appel, [neuve, ...PT])).code === "42501", "l'administrateur du client : refusé, il a son écran Administration");
ok((await sous("authenticated", editeur, appel, [neuve, ...PT])).ok, "l'éditeur : accepté sur un client neuf");
const o = await un("select pays, indicatif, locale, devise from organisations where id = $1", [neuve]);
ok(JSON.stringify(Object.values(o)) === JSON.stringify(PT), `pays, indicatif, locale et devise posés (${Object.values(o)})`);
ok((await un("select count(*)::int as n from journal where organisation_id = $1 and table_name = 'organisations'", [neuve])).n === 1, "une ligne au journal du client");

console.log("== Ce qu'elle ne fait pas ==");
ok((await sous("authenticated", editeur, appel, [neuve, "FR", "+33", "fr-FR", "USD"])).ok && (await un("select pays from organisations where id = $1", [neuve])).pays === "PT", "une valeur déjà là n'est jamais remplacée");
ok((await sous("authenticated", editeur, appel, [voisine, "ZZZ", "", "", ""])).ok && (await un("select pays from organisations where id = $1", [voisine])).pays === "BE", "un pays déjà réglé reste, quoi qu'on envoie");
const sans = (await un("insert into organisations (nom, fuseau, langue) values ('Sans pays', 'UTC', 'en') returning id")).id;
for (const mauvais of [["PRT", "", "", ""], ["", "351", "", ""], ["", "", "portugais", ""], ["", "", "", "euro"]]) ok((await sous("authenticated", editeur, appel, [sans, ...mauvais])).code === "23514", `format refusé par la base : ${mauvais.join("|")}`);
ok((await sous("authenticated", editeur, appel, [sans, "", "", "", ""])).ok && (await un("select pays is null and locale is null as vide from organisations where id = $1", [sans])).vide, "« Autre pays » : rien n'est inventé");
ok((await sous("authenticated", editeur, appel, ["00000000-0000-4000-8000-00000000dead", ...PT])).code === "22023", "organisation inconnue : refusé");
await db.query("update auth.users set last_sign_in_at = now() where id = $1", [admin]);
ok((await sous("authenticated", editeur, appel, [neuve, ...PT])).code === "42501", "un client déjà en service : refusé, même à l'éditeur");

console.log("== Application d'origine ==");
const app = await un("select valeur from plateforme_reglages where cle = 'application'");
ok(app && app.valeur.origine === premiere, "l'organisation la plus ancienne garde son application");
ok((await sous("authenticated", admin, "select valeur from plateforme_reglages where cle = 'application'")).rows.length === 1, "lisible par un compte connecté");
ok(!(await sous("anon", "", "select valeur from plateforme_reglages")).ok, "pas sans compte");
ok(!(await sous("authenticated", admin, "update plateforme_reglages set valeur = '{}' where cle = 'application'")).ok, "personne ne l'écrit par l'API");
ok((await sous("authenticated", editeur, "select regler_plateforme('application', '{\"lien\":\"https://x.test\"}'::jsonb)")).code === "22023", "regler_plateforme ne touche toujours que contact_options");

console.log("== Avec une autre migration qui ajoute sa clé de la même façon ==");
// La même règle que la 243, pour une clé fictive : l'ordre des migrations ne doit rien changer, ni à l'aller ni au retour.
const fictive = lire(M).match(/do \$\$\ndeclare\n  cles[\s\S]*?\n\$\$;\n/)[0].replaceAll("application", "cle_fictive");
const permises = async () => [...(await un("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'plateforme_reglages_cle_check'")).d.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort().join();
const poser = (cle) => db.query("insert into plateforme_reglages (cle, valeur) values ($1, '{}') on conflict (cle) do nothing", [cle]);
const socle = (await permises()).split(",").filter((c) => c !== "application");
const avec = (...c) => [...socle, ...c].sort().join();
ok(/cle_fictive/.test(fictive) && !/application/.test(fictive), "la migration fictive est bien la même règle, sur une autre clé");
await db.exec(fictive); await poser("cle_fictive"); await db.exec(lire(M));
ok((await permises()) === avec("application", "cle_fictive"), `243, puis l'autre, puis 243 rejouée : ${await permises()}`);
let refus = "";
try { await poser("inconnue"); } catch (e) { refus = e.code; }
ok(refus === "23514", "une clé inconnue reste refusée");
horsEtatFinal("retour de la 243 seule alors qu'une autre clé est en place, puis la 243 et l'autre rejouées dans l'ordre inverse", 3);
await db.exec(lire(R));
ok((await permises()) === avec("cle_fictive") && (await un("select count(*)::int as n from plateforme_reglages where cle = 'cle_fictive'")).n === 1, "le retour de la 243 ne retire que sa clé, la ligne de l'autre reste");
await db.exec(lire(M));
ok((await permises()) === avec("application", "cle_fictive") && !!(await un("select 1 as x from plateforme_reglages where cle = 'application'")), "l'autre d'abord, puis la 243 : les deux clés, la ligne « application » écrite");
await db.exec(fictive);
ok((await permises()) === avec("application", "cle_fictive"), "l'autre rejouée ne change rien");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
