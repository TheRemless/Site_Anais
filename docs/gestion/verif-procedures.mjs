// Vérifie la migration 310 (procédures de l'Assistant, lot C) sur un Postgres en mémoire : schema.sql, les données de départ, toutes les
// migrations. L'administratrice seule écrit ; qui utilise l'Assistant lit ; une entreprise et une organisation ne voient jamais les
// procédures d'une autre ; refus (comptes, téléphones, IBAN, mots de passe, nets chiffrés) identiques à procedures-regles.js ; 30 actives et
// 100 au total ; titre unique ; entreprise et auteur figés ; la carte « procedure » s'ajoute aux genres sans en retirer ; la migration se
// rejoue ; le retour efface la table et le genre.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-procedures.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
const W = process.env.GESTION_SQL || fileURLToPath(new URL("./", import.meta.url));
const { migrations: migrationsDuDepot, avecRejeu, horsEtatFinal, SANS_LISTES, AVEC_LISTES } = await import(pathToFileURL(W + "verif-migrations.mjs").href);
const { raisonRefus, validerProcedure } = await import(pathToFileURL(W + "../../supabase/functions/agent/procedures-regles.js").href);
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const MIG = "migration-310-procedures-assistant.sql";
for (const f of avecRejeu(migrationsDuDepot(W), MIG)) await db.exec(lire(f));
ok(true, "la migration 310 passe à sa place et se rejoue sans erreur, sur une base vide");

async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl]))?.id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.secret])).organisation_id;
const ORG2 = (await un("insert into organisations (nom) values ('Autre agence') returning id")).id;
const U = {};
for (const k of ["admin", "assistante", "lecteur", "ztp", "ailleurs"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null and user_id <> '${U.ailleurs}'`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Assistante', 'toute', array['clients.lire','dossiers.lire','dossiers.ecrire','partenaires.lire'])`);
const membre = (u, eid, role) => db.exec(`insert into membres values ('${U[u]}', '${eid}', (select id from roles where entite_id = '${eid}' and nom = '${role}')) on conflict do nothing`);
await membre("admin", ent.secret, "Administrateur");
await membre("assistante", ent.secret, "Assistante");
await membre("lecteur", ent.secret, "Lecteur");
await membre("ztp", ent.ztp, "Administrateur");
await db.query("update profils set organisation_id = $1 where user_id = $2", [ORG2, U.ailleurs]);
const ent2 = (await un("insert into entites (nom, slug, organisation_id) values ('Autre entreprise', 'autre-ent', $1) returning id", [ORG2])).id;
await db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Responsable', 'toute', array['dossiers.lire','dossiers.ecrire','reglages.ecrire'])", [ent2]);
await db.query("insert into membres values ($1, $2, (select id from roles where entite_id = $2 and nom = 'Responsable'))", [U.ailleurs, ent2]);
await db.query("update profils set super_admin = false where user_id = any($1)", [[U.assistante, U.lecteur, U.ztp, U.ailleurs]]);

const creer = (u, eid, titre, extra = {}) =>
  essaie(U[u], "insert into agent_procedures (entite_id, titre, quand, corps, actif) values ($1, $2, $3, $4, $5) returning *", [eid, titre, extra.quand || "Quand le cas se présente", extra.corps || "1. Demander la date.\n2. Demander le lieu.", extra.actif ?? true]);

console.log("Droits");
const p1 = await creer("admin", ent.secret, "Tour à la journée");
ok(p1.ok && p1.rows[0].auteur === U.admin, "l'administratrice écrit, l'auteur est la personne");
ok(!(await creer("assistante", ent.secret, "Billet de bateau")).ok, "qui utilise l'Assistant sans « reglages.ecrire » n'écrit pas");
ok(!(await creer("ztp", ent.secret, "Billet de bateau")).ok, "l'administratrice d'une autre entreprise n'écrit pas");
const pz = await creer("ztp", ent.ztp, "Voyage sur mesure");
ok(pz.ok, "elle écrit dans la sienne");
ok((await essaie(U.assistante, "select titre from agent_procedures")).rows.map((x) => x.titre).join() === "Tour à la journée", "qui utilise l'Assistant lit celles de son entreprise, jamais celles d'une autre");
ok((await essaie(U.lecteur, "select titre from agent_procedures")).rows.length === 0, "un lecteur (sans « dossiers.ecrire ») ne lit rien");
ok((await essaie(U.ailleurs, "select titre from agent_procedures")).rows.length === 0, "une autre organisation ne lit rien");
ok((await essaie(U.ailleurs, "update agent_procedures set titre = 'Prise' where entite_id = $1", [ent.secret])).n === 0, "ni ne modifie");
ok((await essaie(U.assistante, "update agent_procedures set actif = false")).n === 0, "l'assistante ne désactive rien");
ok((await essaie(U.assistante, "delete from agent_procedures")).n === 0, "ni ne supprime");
const anon = await db.exec("set role anon").then(() => db.query("select * from agent_procedures")).then(() => false, () => true);
await db.exec("reset role");
ok(anon, "anonyme : aucun accès");

console.log("Écriture");
const dep = await essaie(U.admin, "update agent_procedures set entite_id = $1, auteur = $2, corps = 'Nouveau texte de la procédure.' where id = $3 returning *", [ent.ztp, U.assistante, p1.rows[0].id]);
ok(dep.ok && dep.rows[0].entite_id === ent.secret && dep.rows[0].auteur === U.admin, "l'entreprise et l'auteur sont figés");
ok(dep.rows[0].modifie_le > p1.rows[0].modifie_le, "la date de modification avance (une correction lue avant se refuse à l'écran)");
ok(!(await creer("admin", ent.secret, " tour À LA journée ")).ok, "le même titre deux fois : refusé");
ok((await creer("admin", ent.ztp, "Tour à la journée")).ok === false, "l'administratrice de Secret n'écrit pas chez ZTP");
ok(!(await creer("admin", ent.secret, "Titre\nsur deux lignes")).ok, "titre sur deux lignes : refusé");
ok(!(await creer("admin", ent.secret, "Trop long", { corps: "x".repeat(2001) })).ok, "corps de plus de 2 000 caractères : refusé");
ok((await creer("admin", ent.secret, "Juste assez", { corps: "x".repeat(2000) })).ok, "2 000 caractères : accepté");

console.log("Refus (mêmes que procedures-regles.js)");
const PHRASES = [
  "Pickup à 8 h 00 pour le départ du 09.12.2026 à 14:00.",
  "Le 2026-12-09 le bateau part à 9:00, 12 personnes au plus.",
  "Demander le numéro de vol (FD3217) et 2 bagages.",
  "Envoyer au +66 81 234 5678 la confirmation.",
  "Virer sur le compte 123-4-56789-0.",
  "CH93 0076 2011 6238 5295 7",
  "Le mot de passe du portail est dans le tiroir.",
  "Our API key is in the drawer.",
  "Le net 1200 pour Phi Phi.",
  "Commission de 300 THB par personne.",
  "Garder 250 baht de commission.",
  "Marge : 15 % sur le tour, à noter.",
  "La commission se note au retour, jamais dite au client.",
  "Le prix net ne se dit jamais au client.",
  "Siège enfant : 2 places, hôtel Sunset, chambre 214.",
  "Dépôt de 30 % puis solde sur place.",
];
let differences = 0;
for (const t of PHRASES) {
  const sql = (await un("select procedure_refus($1) as r", [t])).r;
  if (sql !== raisonRefus(t)) { differences++; console.log("    différence :", JSON.stringify(t), "base", sql, "code", raisonRefus(t)); }
}
ok(!differences, `les ${PHRASES.length} phrases sont refusées ou acceptées pareil en base et dans le code`);
ok(!(await essaie(U.admin, "select procedure_refus('essai')")).ok, "aucun compte n'appelle procedure_refus directement : le déclencheur seul");
const refuse = await creer("admin", ent.secret, "Paiement", { corps: "Virer sur le compte 123-4-56789-0 puis confirmer." });
ok(!refuse.ok && /procedure_refusee:coordonnees/.test(refuse.err), "un numéro de compte est refusé en base, avec son motif");

console.log("Limites");
await db.exec("delete from agent_procedures");
for (let i = 0; i < 30; i++) await creer("admin", ent.secret, `Procédure ${i}`);
const trop = await creer("admin", ent.secret, "La trente et unième");
ok(!trop.ok && /trop_actives/.test(trop.err), "30 procédures actives au plus");
ok((await creer("admin", ent.secret, "Rangée", { actif: false })).ok, "une désactivée s'ajoute encore");
const allumer = await essaie(U.admin, "update agent_procedures set actif = true where titre = 'Rangée'");
ok(!allumer.ok && /trop_actives/.test(allumer.err), "et ne s'active pas tant qu'il y en a 30");
ok((await essaie(U.admin, "update agent_procedures set corps = 'Texte corrigé, toujours actif.' where titre = 'Procédure 0'")).n === 1, "une active se corrige quand même");
for (let i = 0; i < 69; i++) await creer("admin", ent.secret, `Rangée ${i}`, { actif: false });
const plein = await creer("admin", ent.secret, "La cent unième", { actif: false });
ok(!plein.ok && /plein/.test(plein.err), "100 procédures au total au plus");
ok((await essaie(U.admin, "delete from agent_procedures where titre = 'Rangée'")).n === 1, "l'administratrice supprime");

const ailleurs = await creer("ailleurs", ent.secret, "Une de plus", { actif: false });
ok(!ailleurs.ok && /row-level security/.test(ailleurs.err), "une entreprise pleine ne dit rien de ses limites à qui n'y écrit pas");
console.log("Cartes et journal");
const genres = async () => (await un("select pg_get_constraintdef(oid) as d from pg_constraint where conrelid = 'public.agent_cartes'::regclass and conname = 'agent_cartes_genre_check'")).d.match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1));
const g = await genres();
ok(["procedure", "dossier", "reponse", "argent", "annulation"].every((x) => g.includes(x)), "la carte « procedure » s'ajoute sans retirer les autres genres");
ok((await un("select count(*)::int as n from journal where table_name = 'agent_procedures'")).n > 0, "le journal note les changements");
await db.exec(`delete from agent_procedures where entite_id = '${ent.ztp}'`);

console.log("Procédures de départ");
await db.exec("delete from agent_procedures");
await db.query("update reglages set valeur = coalesce(valeur, '{}'::jsonb) || jsonb_build_object('fonctionnement', 'excursions') where entite_id = $1", [ent.secret]);
await db.query("update reglages set valeur = coalesce(valeur, '{}'::jsonb) || jsonb_build_object('fonctionnement', 'taxi') where entite_id = $1", [ent.taxi]);
await db.exec(lire("donnees-procedures-depart.sql"));
await db.exec(lire("donnees-procedures-depart.sql"));
const depart = (await db.query("select entite_id, titre, quand, corps from agent_procedures")).rows;
const de = (id) => depart.filter((p) => p.entite_id === id).length;
ok(de(ent.secret) === 7 && de(ent.taxi) === 6 && de(ent.ztp) === 3, `chaque entreprise reçoit les siennes, une seule fois (excursions ${de(ent.secret)}, taxi ${de(ent.taxi)}, sur mesure ${de(ent.ztp)})`);
ok(depart.every((p) => !validerProcedure(p).erreur), "toutes passent les mêmes contrôles que l'écran");
ok(depart.every((p) => p.corps.length <= 2000 && !/Zwald|Secret|Taxi Lanta|Nani|Ana[iï]s|Lanta|Krabi|Phuket/.test(p.titre + p.quand + p.corps)), "aucun nom réel");

console.log("Retour");
horsEtatFinal("retour arrière de la migration 310", 2);
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire("retour-310-procedures-assistant.sql"));
await db.exec(lire("retour-310-procedures-assistant.sql"));
const g2 = await genres();
ok(!g2.includes("procedure") && g2.includes("dossier") && g2.includes("argent"), "le retour retire le genre, pas les autres, et se rejoue");
ok((await un("select to_regclass('public.agent_procedures') as t")).t === null, "la table est partie");
await db.exec(lire(MIG));
for (const f of AVEC_LISTES) await db.exec(lire(f));
ok((await genres()).includes("procedure"), "la migration repasse après le retour");

console.log(echecs ? `${echecs} ECHEC(S)` : "Tout passe.");
process.exit(echecs ? 1 : 0);
