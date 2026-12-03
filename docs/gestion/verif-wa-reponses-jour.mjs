// Vérifie la migration 254 (réponses WhatsApp par jour et par organisation) sur un Postgres en mémoire : schema.sql, toutes les migrations
// du dépôt par le chargeur partagé, celles d'après la 254 comprises.
// Réglage par l'éditeur seul, étanche entre organisations, lu par les fonctions edge et par l'écran, bornes, journal, valeurs d'avant
// intactes, retour arrière joué deux fois puis migration rejouée. Organisations et comptes inventés.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-wa-reponses-jour.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { HARNAIS_SUPABASE, autour, empreinte, migrations } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M = "migration-254-wa-reponses-jour.sql";
const R = "retour-254-wa-reponses-jour.sql";
const { avant: AVANT, apres: APRES } = autour(migrations(W), M);
const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of AVANT) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const A = (await un("select organisation_editrice() id")).id;
const B = (await un("insert into organisations (nom) values ('Agence Essai') returning id")).id;
const quotas = async () => JSON.stringify((await db.query("select organisation_id, ia_plafond_mois, ia_seuil_alerte_pct, agent_limite_jour, assistant_limite_jour, wa_plafond_mois, ameliorations_limite_jour from quotas_organisation order by 1")).rows);
const schemaAvant = await empreinte(db);
const quotas0 = await quotas();

for (let i = 0; i < 2; i++) await db.exec(lire(M));
ok((await quotas()) === quotas0, "les réglages d'avant ne bougent pas");
const lu = async (org) => (await un("select quota_ia_lire($1) q", [org])).q;
ok((await lu(A)).wa_reponses_jour === null, "organisation éditrice : vide, donc la valeur du code (80)");

const compte = async (email, org, plateforme) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("insert into profils (user_id, nom, email, organisation_id, actif, super_admin, plateforme) values ($1, 'Essai', $2, $3, true, true, $4) on conflict (user_id) do update set organisation_id = $3, actif = true, super_admin = true, plateforme = $4", [id, email, org, plateforme]);
  return id;
};
const editeur = await compte("editeur@essai.test", A, true);
const admin = await compte("admin@essai.test", B, false);
const comme = async (role, qui, sql, p = []) => {
  await db.exec(`begin; set local role ${role}; select set_config('request.jwt.claim.sub', '${qui || ""}', true);`);
  try {
    const r = (await db.query(sql, p)).rows[0];
    await db.exec("commit");
    return { r };
  } catch (e) {
    await db.exec("rollback");
    return { e };
  }
};
const regler = (role, qui, org, v) => comme(role, qui, "select regler_quota_organisation($1, $2::jsonb) r", [org, JSON.stringify(v)]);
ok(!(await regler("authenticated", editeur, B, { ia_plafond_mois: 5, wa_reponses_jour: 12 })).e, "l'éditeur règle la limite d'une agence");
ok((await lu(B)).wa_reponses_jour === 12 && (await lu(A)).wa_reponses_jour === null, "la limite de B ne touche pas A");
ok(!(await regler("authenticated", editeur, B, { ia_seuil_alerte_pct: 70 })).e && (await lu(B)).wa_reponses_jour === 12, "une clé absente garde la limite");
for (const v of [0, 1001]) ok((await regler("authenticated", editeur, B, { wa_reponses_jour: v })).e?.code === "23514", `${v} est refusé`);
ok((await regler("authenticated", admin, B, { wa_reponses_jour: 900 })).e?.code === "42501", "l'administratrice d'une agence ne règle pas sa limite");
ok(!!(await regler("anon", null, B, { wa_reponses_jour: 900 })).e, "un visiteur non plus");
ok(!!(await comme("authenticated", admin, "select wa_reponses_jour from quotas_organisation")).e, "la table ne se lit pas avec une session");
ok(!!(await comme("authenticated", admin, "select quota_ia_lire($1)", [A])).e, "quota_ia_lire reste à la clé de service");
ok((await comme("service_role", null, "select quota_ia_lire($1) q", [B])).r?.q.wa_reponses_jour === 12, "la clé de service la lit");
const vues = (await comme("authenticated", editeur, "select quota_ia_organisations() q")).r.q;
ok(vues.find((o) => o.organisation_id === B).wa_reponses_jour === 12, "l'écran de l'éditeur la reçoit");
ok((await un("select apres from quotas_journal where organisation_id = $1 order by le, id limit 1", [B])).apres.wa_reponses_jour !== undefined, "le réglage est au journal");
ok(!(await regler("authenticated", editeur, B, { wa_reponses_jour: null })).e && (await lu(B)).wa_reponses_jour === null, "vide : retour à la valeur du code");

const schemaApres = await empreinte(db);
const ecarts = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
ok(ecarts(schemaAvant, schemaApres).length === 5, `la 254 ne touche que la colonne, sa contrainte et trois fonctions (${ecarts(schemaAvant, schemaApres).join(", ")})`);
for (let i = 0; i < 2; i++) await db.exec(lire(R));
ok(!ecarts(schemaAvant, await empreinte(db)).length, "retour joué deux fois : schéma et droits d'avant, à l'identique");
await db.exec(lire(M));
ok(!ecarts(schemaApres, await empreinte(db)).length, "migration rejouée après le retour : même schéma");
for (const f of APRES) await db.exec(lire(f));
ok("wa_reponses_jour" in (await lu(A)), `la limite se lit toujours après la dernière migration du dépôt (${APRES.at(-1) || M})`);
console.log(echecs ? `${echecs} ÉCHEC(S)` : "Tout est bon.");
process.exit(echecs ? 1 : 0);
