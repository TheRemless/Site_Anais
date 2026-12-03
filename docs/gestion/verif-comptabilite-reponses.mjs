// Vérifie la migration 261 (réponses aux questions de la comptabilité) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations.
// Données inventées.
//   * une réponse s'écrit, se remplace et se retire avec « dossiers.ecrire » et le droit de voir la fiche ; sa signature vient de la base ;
//   * jamais sous une autre entreprise que celle de la fiche, même quand la personne a tous les droits dans les deux ;
//   * sans voir la fiche (pas de nets, pas de finances, dossiers d'une autre personne, autre organisation, sans compte) : ni lecture ni écriture ;
//   * clé, réponse et échéance hors du format : refusées ; le retour enlève tout et se rejoue.
//   cp <repo>/docs/gestion/ci/package*.json . && npm ci && cp <repo>/docs/gestion/verif-*.mjs .
//   GESTION_SQL=<repo>/docs/gestion/ node verif-comptabilite-reponses.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const NOTRE = "migration-261-comptabilite-reponses.sql";
const RETOUR = "retour-261-comptabilite-reponses.sql";
const migrations = migrationsDuDepot();
ok(migrations.includes(NOTRE), "la migration 261 est dans la liste");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire(NOTRE));
ok(true, "toutes les migrations passent, et la 261 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const Z = (await un("select organisation_editrice() id")).id;
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const ZTP = (await un("select id from entites where organisation_id = $1 and slug <> 'secret' order by ordre limit 1", [Z])).id;
const A = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{}') returning id")).id;
await un("insert into entites (nom, slug, organisation_id) values ('Entreprise A', 'essai-a', $1) returning id", [A]);
const compte = async (email, org, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
  return id;
};
const membre = async (u, ent, nom, permissions, portee = "toute") => {
  const r = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, $3, $4) returning id", [ent, nom, portee, permissions])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, ent, r]);
};
const TOUT = ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "partenaires.nets", "finances.voir", "paiements.ecrire"];
const deux = await compte("deux@essai.local", Z);
await membre(deux, SECRET, "Tout Secret", TOUT);
await membre(deux, ZTP, "Tout Ztp", TOUT);
const lecture = await compte("lecture@essai.local", Z);
await membre(lecture, SECRET, "Lecture", ["dossiers.lire", "partenaires.lire", "partenaires.nets", "finances.voir"]);
const sansNets = await compte("sansnets@essai.local", Z);
await membre(sansNets, SECRET, "Sans nets", ["dossiers.lire", "dossiers.ecrire"]);
const siens = await compte("siens@essai.local", Z);
await membre(siens, SECRET, "Ses dossiers", TOUT, "mes_dossiers");
const ailleurs = await compte("admin@ailleurs.local", A, true);

const P = (await un("insert into partenaires (entite_id, nom) values ($1, 'Grottes Essai') returning id", [SECRET])).id;
const C = (await un("insert into clients (entite_id, nom) values ($1, 'Client Essai') returning id", [SECRET])).id;
const D = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'ESSAI-261', $2) returning id", [SECRET, C])).id;
const R = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, $3, 'Tour essai', current_date - 5, 'confirme', 1000, true) returning id", [SECRET, D, P])).id;
await db.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue) values ($1, $2, 600) on conflict (reservation_id) do update set commission_prevue = 600", [SECRET, R]);
const N = (await un("select id from reservations_nets where reservation_id = $1", [R])).id;
const PAI = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, current_date - 3, 500, 'virement') returning id", [SECRET, D])).id;

const repondre = (qui, { entite = SECRET, cle = `commission:${N}`, empreinte = "e1", reponse = "normal", jusqua = null, motif = "" } = {}) =>
  essaie(qui, "insert into comptabilite_reponses (entite_id, cle, empreinte, reponse, jusqua, motif, cree_par) values ($1, $2, $3, $4, $5, $6, $7) on conflict (entite_id, cle) do update set empreinte = excluded.empreinte, reponse = excluded.reponse, jusqua = excluded.jusqua, motif = excluded.motif returning *", [entite, cle, empreinte, reponse, jusqua, motif, ailleurs]);
const voit = async (qui) => ((await essaie(qui, "select cle from comptabilite_reponses")).rows || []).map((x) => x.cle.split(":")[0]).sort().join();

let r = await repondre(deux, { motif: "Compensé avec un autre service" });
ok(r.ok && r.rows[0].cree_par === deux, "une réponse s'écrit, signée par la base et non par ce que le navigateur envoie");
r = await repondre(deux, { empreinte: "e2", reponse: "attendre", jusqua: "2026-12-10" });
ok(r.ok && (await un("select count(*)::int n from comptabilite_reponses")).n === 1 && r.rows[0].empreinte === "e2", "répondre à nouveau remplace : une ligne par fiche");
ok((await repondre(deux, { cle: `paiement:${PAI}` })).ok, "un paiement de client aussi");
ok(!(await repondre(deux, { entite: ZTP })).ok && !(await repondre(deux, { entite: ZTP, cle: `paiement:${PAI}` })).ok, "jamais sous une autre entreprise que celle de la fiche, même avec tous les droits dans les deux");
r = await essaie(deux, "update comptabilite_reponses set entite_id = $1", [ZTP]);
ok(!r.ok, "ni en la déplaçant ensuite");

ok((await voit(deux)) === "commission,paiement" && (await voit(lecture)) === "commission,paiement", "qui voit la fiche lit la réponse");
ok(!(await repondre(lecture)).ok, "sans « dossiers.ecrire », on ne répond pas");
r = await essaie(lecture, "delete from comptabilite_reponses");
ok((await un("select count(*)::int n from comptabilite_reponses")).n === 2, "ni n'efface une réponse");
for (const [qui, nom] of [[sansNets, "sans les nets ni les finances"], [siens, "sur le dossier de quelqu'un d'autre"], [ailleurs, "d'une autre organisation"], [null, "sans compte"]]) {
  ok((await voit(qui)) === "" && !(await repondre(qui)).ok && !(await repondre(qui, { cle: `paiement:${PAI}` })).ok, `${nom} : rien ne se lit, rien ne s'écrit`);
}

for (const [x, nom] of [[{ cle: "autre:1" }, "clé inconnue"], [{ cle: `depense:${N}` }, "sorte de fiche inconnue"], [{ reponse: "peut-etre" }, "réponse inconnue"], [{ reponse: "attendre" }, "« attendre » sans échéance"], [{ jusqua: "2026-12-10" }, "« normal » avec une échéance"], [{ empreinte: "" }, "empreinte vide"], [{ motif: "x".repeat(301) }, "motif trop long"], [{ cle: "commission:00000000-0000-0000-0000-000000000000" }, "fiche qui n'existe pas"]])
  ok(!(await repondre(deux, x)).ok, `${nom} : refusé`);
r = await essaie(deux, "delete from comptabilite_reponses where cle = $1 returning id", [`commission:${N}`]);
ok(r.ok && r.rows.length === 1, "une réponse se retire : la question revient");

horsEtatFinal("retour arrière et rejeu de la migration 261", 1);
await db.exec(lire(RETOUR));
await db.exec(lire(RETOUR));
ok((await un("select to_regclass('comptabilite_reponses') t")).t === null && (await un("select count(*)::int n from pg_proc where proname = 'comptabilite_reponse_signer'")).n === 0 && (await un("select commission_prevue::float8 v from reservations_nets where id = $1", [N])).v === 600, "le retour enlève la table et sa fonction, se rejoue, et ne touche aucune fiche");
await db.exec(lire(NOTRE));
ok((await repondre(deux)).ok, "la 261 se remet après son retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon");
process.exit(echecs ? 1 : 0);
