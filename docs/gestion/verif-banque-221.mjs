// Vérifie la migration 221 (une commission validée en banque se note reçue) sur un Postgres en mémoire, toutes les migrations dans l'ordre.
// Données inventées. Cas : un virement, deux virements, partiel puis solde, saisie humaine jamais écrasée (avant ou après la banque), correction faite
// depuis la Banque, rouvrir, valider un lot, annuler un relevé, net payé jamais écrit, journal, droits, restauration, rattrapage, retour et rejeu.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-banque-221.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as toutes } from "./verif-migrations.mjs";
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
const M221 = "migration-221-banque-commission-recue.sql";
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of toutes(W)) await db.exec(lire(f));
await db.exec(lire(M221));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const Z = (await un("select organisation_editrice() id")).id;
await db.query("update organisations set options = array(select distinct unnest(options || array['banque'])) where id = $1", [Z]);
const E = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"devise\": \"THB\"}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [E]);
const admin = (await un("insert into auth.users (email) values ('admin@essai.local') returning id")).id;
await db.query("update profils set organisation_id = $2, super_admin = true, actif = true where user_id = $1", [admin, Z]);
const CPT = (await essaie(admin, "select banque_compte_enregistrer($1) id", [{ entite_id: E, format: "krungthai", banque: "Banque Essai", libelle: "Courant", numero: "111-1-11111-1", devise: "THB", titulaire: "Société Essai" }])).rows[0].id;
const releve = async (periode) => (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, entrees, montant_entrees, sorties, montant_sorties, importe_par)
  values ($1, $2, $3, $4, 'xls', 'essai.xls', repeat('a', 64), 1000, 1000, 0, 0, 0, 0, $5) returning id`, [Z, E, CPT, periode, admin])).id;
const IMP = await releve("2026-11");
let rang = 0;
const mv = async (montant, date, imp = IMP) => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
  values ($1, $2, $3, $4, $5, $6, '20:41', 'NBSDT', 'essai', $7, 0, '{}', $8) returning id`, [imp, CPT, Z, E, ++rang, date, montant, `e${rang}`])).id;
const cl = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Client', 'Essai') returning id", [E])).id;
const D = (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, 'E-221') returning id", [E, cl])).id;
const net = async (valeurs) => {
  const r = (await un("insert into reservations (entite_id, dossier_id, libelle, date_service, montant_vente, paye_sur_place) values ($1, $2, 'Service essai', '2026-11-10', 5000, true) returning id", [E, D])).id;
  await db.query("insert into reservations_nets (entite_id, reservation_id) values ($1, $2) on conflict (reservation_id) do nothing", [E, r]);
  const cles = Object.keys(valeurs);
  await db.query(`update reservations_nets set ${cles.map((k, i) => `${k} = $${i + 2}`).join(", ")} where reservation_id = $1`, [r, ...cles.map((k) => valeurs[k])]);
  return (await un("select id from reservations_nets where reservation_id = $1", [r])).id;
};
const classer = async (m, id, montant) => { const r = await essaie(admin, "select banque_classer($1, $2)", [m, [{ cible: "commission", cible_id: id, montant }]]); if (!r.ok) ok(false, `classer ${montant} : ${r.err}`); return r; };
const etat = async (id) => Object.values(await un("select commission_recue::float r, commission_recue_le::text s, commission_partielle_le::text p from reservations_nets where id = $1", [id])).map((x) => x ?? "-").join(" ");
const suivies = async (id) => Number((await un("select count(*) n from banque_commissions_notees where net_id = $1", [id])).n);
const egal = async (id, attendu, msg) => { const e = await etat(id); ok(e === attendu, `${msg} (${e}${e === attendu ? "" : `, attendu ${attendu}`})`); };

const A = await net({ commission_prevue: 200, net_paye: 70 });
const mA = await mv(200, "2026-11-08");
await classer(mA, A, 200);
await egal(A, "200 2026-11-08 2026-11-08", "un virement de 200 sur 200 prévus : reçu et soldé à la date du mouvement");
ok(Number((await un("select net_paye from reservations_nets where id = $1", [A])).net_paye) === 70, "le net payé au partenaire n'est jamais touché");
const j = await un("select user_id, details from journal where table_name = 'reservations_nets' and details ? 'commission_recue' order by id desc limit 1");
ok(j && j.user_id === admin && Number(j.details.commission_recue.apres) === 200, "trace au journal, avec la personne");
ok((await essaie(admin, "select banque_rouvrir($1)", [mA])).ok, "rouvrir passe");
await egal(A, "- - -", "rouvert : comme avant"); ok((await suivies(A)) === 0, "plus rien de suivi");

const B = await net({ commission_prevue: 400 });
const b1 = await mv(200, "2026-11-20"), b2 = await mv(200, "2026-11-21");
await classer(b1, B, 200); await egal(B, "200 - 2026-11-20", "premier de deux virements : partiel, pas soldé");
await classer(b2, B, 200); await egal(B, "400 2026-11-21 2026-11-21", "second virement accepté, soldé");
await essaie(admin, "select banque_rouvrir($1)", [b1]); await egal(B, "200 - 2026-11-21", "un des deux rouvert : partiel, à la date de celui qui reste");
await essaie(admin, "select banque_rouvrir($1)", [b2]); await egal(B, "- - -", "les deux rouverts : comme avant");

const C = await net({ commission_prevue: 225, commission_recue: 100, commission_partielle_le: "2026-11-05" });
const mC = await mv(125, "2026-11-12");
await classer(mC, C, 125); await egal(C, "100 - 2026-11-05", "acompte saisi par quelqu'un : la banque n'écrit rien");
await essaie(admin, "select banque_rouvrir($1)", [mC]); await egal(C, "100 - 2026-11-05", "ni en rouvrant");
const C2 = await net({ commission_prevue: 300 });
const c1 = await mv(100, "2026-11-12"), c2 = await mv(100, "2026-11-13");
await classer(c1, C2, 100);
await db.query("update reservations_nets set commission_recue = 250, commission_partielle_le = '2026-11-14' where id = $1", [C2]);
await classer(c2, C2, 100); await egal(C2, "250 - 2026-11-14", "repris à la main après la banque : plus touché");
await essaie(admin, "select banque_rouvrir($1)", [c1]); await egal(C2, "250 - 2026-11-14", "ni en rouvrant ensuite");

// Correction depuis la Banque (PR 434) : 200 soldés, complément de 25, l'écran écrit 225 juste avant le classement.
const F = await net({ commission_prevue: 200 });
const f1 = await mv(200, "2026-11-16"), f2 = await mv(25, "2026-11-19");
await classer(f1, F, 200);
await db.query("update reservations_nets set commission_prevue = 225, commission_recue = 225 where id = $1", [F]);
await classer(f2, F, 25); await egal(F, "225 2026-11-19 2026-11-19", "complément de 25 après correction à 225 : soldé à la date du complément");
await essaie(admin, "select banque_rouvrir($1)", [f2]); await egal(F, "200 - 2026-11-16", "complément rouvert : 200 reçus sur 225");

const G = await net({ commission_prevue: 400 });
const g = [await mv(200, "2026-11-22"), await mv(200, "2026-11-23")], lots = [];
for (const m of g) { lots.push((await un("select gen_random_uuid() id")).id); await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine) values ($1, $2, $3, $4, 'commission', $5, 200, 'ia')", [Z, E, m, lots.at(-1), G]); }
await egal(G, "- - -", "une proposition n'écrit rien");
ok((await essaie(admin, "select banque_valider($1)", [lots])).ok, "deux propositions de la même commission validées en un lot");
await egal(G, "400 2026-11-23 2026-11-23", "lot : total et dernière date");

const IMP2 = await releve("2026-10"); const H = await net({ commission_prevue: 400 });
await classer(await mv(150, "2026-10-30", IMP2), H, 150); await classer(await mv(250, "2026-11-02"), H, 250);
await egal(H, "400 2026-11-02 2026-11-02", "deux relevés : total des deux");
ok((await essaie(admin, "select banque_import_annuler($1)", [IMP2])).ok, "relevé d'octobre annulé"); await egal(H, "250 - 2026-11-02", "reste celui de novembre");

const I = await net({ commission_prevue: 60 }); const mI = await mv(60, "2026-11-25");
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'commission', $4, 60, 'personne', 'valide')", [Z, E, mI, I]);
await egal(I, "- - -", "ligne restaurée déjà validée (ou validée avant la 221) : rien n'est écrit tout seul");
await db.query("select banque_commission_noter($1)", [I]); await egal(I, "60 2026-11-25 2026-11-25", "rattrapage sur demande");
await db.query("select banque_commission_noter($1)", [I]); await egal(I, "60 2026-11-25 2026-11-25", "rattrapage rejoué : inchangé");
ok(!(await essaie(admin, "select banque_commission_noter($1)", [I])).ok, "fonction interne fermée aux connectés");
ok(!(await essaie(admin, "select * from banque_commissions_notees")).ok, "table de suivi fermée aux connectés");

const avant = await etat(G);
await db.exec(lire("retour-221-banque-commission-recue.sql")); await db.exec(lire("retour-221-banque-commission-recue.sql"));
await egal(G, avant, "retour (joué deux fois) : ce qui est noté reste");
const K = await net({ commission_prevue: 30 }); await classer(await mv(30, "2026-11-26"), K, 30); await egal(K, "- - -", "après le retour, comme avant la 221");
await db.exec(lire(M221)); const L = await net({ commission_prevue: 31 }); await classer(await mv(31, "2026-11-27"), L, 31); await egal(L, "31 2026-11-27 2026-11-27", "rejouée");
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon");
process.exit(echecs ? 1 : 0);
