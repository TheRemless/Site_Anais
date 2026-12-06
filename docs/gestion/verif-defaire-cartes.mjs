// Vérifie la migration 271 (défaire une carte de l'Assistant hors argent : modification, dossier créé) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations. Données inventées.
// UNE SEULE PROPRIÉTÉ : ce qui permet de défaire n'est gardé que par la personne qui a validé la carte, une fois, dans la bonne forme, et la carte ne se défait qu'une fois, dans l'heure.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-defaire-cartes.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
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
const NOTRE = "migration-271-defaire-cartes.sql";
const RETOUR = "retour-271-defaire-cartes.sql";
const migrations = migrationsDuDepot();
ok(migrations.includes(NOTRE), "la migration 271 est dans la liste");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire(NOTRE));
ok(true, "toutes les migrations passent, et la 271 se rejoue sans erreur");
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const Z = (await un("select organisation_editrice() id")).id;
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const compte = async (email) => { const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id; await db.query("update profils set organisation_id = $2, actif = true where user_id = $1", [id, Z]); return id; };
const TOUT = ["dossiers.lire", "dossiers.ecrire", "clients.lire", "partenaires.lire", "finances.voir", "reglages.ecrire"];
const lea = await compte("lea@essai.local");
const rose = await compte("rose@essai.local");
for (const u of [lea, rose]) {
  const r = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [SECRET, `Tout ${u}`, TOUT])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, SECRET, r]);
}
const CONV = (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Essai') returning id", [SECRET, lea])).id;
const RES = randomUUID();
const valider = async (id, par = lea) => essaie(par, "update agent_cartes set statut = 'validee' where id = $1 returning statut", [id]);
const noter = (qui, id, d) => essaie(qui, "select agent_noter_defaire($1, $2) r", [id, JSON.stringify(d)]);
const marquer = (qui, id) => essaie(qui, "select agent_marquer_defait($1) r", [id]);
const r1 = (x) => x.ok && x.rows[0].r;
const DEFAIRE_MODIF = { type: "modification", reservation_id: RES, champ: "heure_pickup", avant: "08:00", valeur: "09:00", version: "2026-12-06T10:00:00.000000+00:00" };

// ---- Une modification --------------------------------------------------------------------------------------------------------------------------------
{
  const id = (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, 'modification', 'Essai', $2) returning id", [CONV, JSON.stringify({ reservation_id: RES, champ: "heure_pickup" })])).id;
  ok(r1(await noter(lea, id, DEFAIRE_MODIF)).ok === false, "une carte pas encore validée ne garde rien");
  await essaie(lea, "select prendre_agent_carte_equipe($1) r", [id]);
  ok((await valider(id)).ok, "la carte est validée par Léa");
  const faux = [{ ...DEFAIRE_MODIF, type: "dossier" }, { ...DEFAIRE_MODIF, reservation_id: randomUUID() }, { ...DEFAIRE_MODIF, extra: 1 }, { type: "modification", reservation_id: RES, champ: "x" }, { ...DEFAIRE_MODIF, avant: "x".repeat(25000) }];
  let refus = 0;
  for (const f of faux) { const r = await noter(lea, id, f); if (!r.ok && /Réponse invalide/.test(r.err)) refus++; }
  ok(refus === faux.length, `cinq formes fausses refusées (${refus})`);
  ok(r1(await noter(rose, id, DEFAIRE_MODIF)).ok === false, "une autre personne ne note pas ce qui permet de défaire");
  const bon = await noter(lea, id, DEFAIRE_MODIF);
  ok(r1(bon).ok === true && !r1(bon).deja, "la personne qui a validé le garde");
  const second = await noter(lea, id, { ...DEFAIRE_MODIF, avant: "07:00" });
  ok(r1(second).deja === true && (await un("select resultat -> 'defaire' ->> 'avant' a from agent_cartes where id = $1", [id])).a === "08:00", "une seule fois, la première valeur reste");
  await essaie(lea, "update agent_cartes set resultat = '{\"defaire\":{}}' where id = $1", [id]);
  ok((await un("select resultat -> 'defaire' ->> 'avant' a from agent_cartes where id = $1", [id])).a === "08:00", "la colonne ne s'écrit pas à la main");
  const m = await marquer(rose, id);
  ok(r1(m).ok === true && !r1(m).deja, "la carte se marque défaite (par une collègue)");
  ok(r1(await marquer(lea, id)).deja === true, "une seule fois");
}
// ---- Après une heure -------------------------------------------------------------------------------------------------------------------------------
{
  const id = (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, 'modification', 'Essai', $2) returning id", [CONV, JSON.stringify({ reservation_id: RES, champ: "heure_pickup" })])).id;
  await essaie(lea, "select prendre_agent_carte_equipe($1) r", [id]);
  await valider(id);
  await noter(lea, id, DEFAIRE_MODIF);
  await db.exec("select set_config('gestion.agent_annulation', '1', false)");
  await db.query("update agent_cartes set resultat = jsonb_set(resultat, '{fait_le}', to_jsonb(now() - interval '61 minutes')) where id = $1", [id]);
  await db.exec("select set_config('gestion.agent_annulation', '', false)");
  ok(r1(await marquer(lea, id)).raison === "delai", "après une heure, plus de défaire");
}
// ---- Un dossier créé -------------------------------------------------------------------------------------------------------------------------------
{
  const id = (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, 'dossier', 'Essai', '{}') returning id", [CONV])).id;
  await essaie(lea, "select prendre_agent_carte_equipe($1) r", [id]);
  await valider(id);
  ok(!(await noter(lea, id, { type: "dossier", dossiers: [] })).ok, "une liste vide est refusée");
  ok(!(await noter(lea, id, { type: "dossier", dossiers: [{ id: "pas-un-uuid" }] })).ok, "un identifiant qui n'en est pas un est refusé");
  ok(r1(await noter(lea, id, { type: "dossier", dossiers: [{ id: randomUUID() }, { id: randomUUID() }] })).ok === true, "deux dossiers liés se gardent");
  ok(r1(await marquer(lea, id)).ok === true, "et la carte se marque défaite");
}
// ---- Une carte d'un autre genre -------------------------------------------------------------------------------------------------------------------
{
  const id = (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, 'reponse', 'Essai', '{}') returning id", [CONV])).id;
  await essaie(lea, "select prendre_agent_carte_equipe($1) r", [id]);
  await valider(id);
  ok(r1(await noter(lea, id, { type: "reponse" })).ok === false, "une réponse au client ne se défait pas");
}
// ---- Retour --------------------------------------------------------------------------------------------------------------------------------------------
horsEtatFinal("retour arrière et rejeu de la migration 271", 1);
for (const f of [RETOUR, RETOUR]) await db.exec(lire(f));
ok(!(await un("select to_regprocedure('agent_noter_defaire(uuid, jsonb)') f")).f && (await un("select count(*)::int n from agent_cartes where resultat is not null")).n === 0, "le retour enlève tout et se rejoue");
await db.exec(lire(NOTRE));
ok(!!(await un("select to_regprocedure('agent_noter_defaire(uuid, jsonb)') f")).f, "et la migration se remet");
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
