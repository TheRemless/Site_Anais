// Vérifie la migration 191 (lot L7, 29.11.2026 : fiduciaire disponible par réglage) sur un Postgres en mémoire : schema.sql, les données
// de départ de Zwald puis toutes les migrations. Chaque entreprise garde son écran et ses réglages de fiduciaire, une agence sur mesure
// l'allume par le réglage, la fonction reste fermée aux connectés, la migration et le retour se rejouent sans effet.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-fiduciaire-module.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
import { isDeepStrictEqual } from "node:util";
const W = process.env.GESTION_SQL || "./";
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
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const ZWALD = "00000000-0000-0000-0000-00000000a000";

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const M191 = "migration-191-fiduciaire-module.sql";
const migrations = migrationsDuDepot();
for (const f of autour(migrations, M191).avant) await db.exec(lire(f));
const tous = async () => Object.fromEntries((await db.query("select e.slug || '@' || e.organisation_id k, r.valeur v from reglages r join entites e on e.id = r.entite_id order by 1")).rows.map((x) => [x.k, x.v]));
const id = async (slug, org = ZWALD) => (await db.query("select id from entites where slug = $1 and organisation_id = $2", [slug, org])).rows[0].id;
const poser = async (slug, chemin, valeur, org = ZWALD) => db.query(`update reglages set valeur = jsonb_set(valeur, $1::text[], $2::jsonb, true) where entite_id = $3`, [chemin, JSON.stringify(valeur), await id(slug, org)]);
const rendu = async () => Object.fromEntries((await db.query("select e.slug || '@' || e.organisation_id k, fiduciaire_concernee(e.id) c, fiduciaire_reglages(e.id) f from entites e order by 1")).rows.map((x) => [x.k, [x.c, x.f]]));

// Zwald avant le lot : ZTP sans bloc fiduciaire, Secret avec un bloc sans « actif », Taxi éteinte à la main. Une agence sur mesure d'une
// autre organisation, sans réglage, puis allumée par le nouveau réglage.
await poser("ztp", ["fonctionnement"], "sur_mesure");
await db.query("update reglages set valeur = valeur - 'fiduciaire' where entite_id = $1", [await id("ztp")]);
await poser("secret", ["fonctionnement"], "excursions");
await poser("secret", ["fiduciaire"], { prefixe_facture: "COM" });
await poser("taxi", ["fonctionnement"], "taxi");
await poser("taxi", ["fiduciaire"], { actif: false });
await db.exec(`insert into organisations (id, nom, fuseau, langue) values ('00000000-0000-0000-0000-00000000b000', 'Agence Test', 'Europe/Paris', 'fr')`);
await db.exec(`insert into entites (id, slug, nom, organisation_id) values ('00000000-0000-4000-8000-00000000b002', 'agence-test', 'Agence Test', '00000000-0000-0000-0000-00000000b000')`);
await db.exec(`insert into reglages (entite_id, valeur) values ('00000000-0000-4000-8000-00000000b002', '{"fonctionnement": "sur_mesure", "fiduciaire": {}}')`);
const avant = await tous();
const renduAvant = await rendu();

await db.exec(lire("migration-191-fiduciaire-module.sql"));
ok(true, "la migration 191 passe à sa place");
ok(isDeepStrictEqual(await rendu(), renduAvant), "même écran et mêmes réglages de fiduciaire pour chaque entreprise (fiduciaire_concernee, fiduciaire_reglages)");
const apres = await tous();
ok(apres[`ztp@${ZWALD}`].fiduciaire.disponible === false && apres[`secret@${ZWALD}`].fiduciaire.disponible === true && apres[`taxi@${ZWALD}`].fiduciaire.disponible === true, "disponible : ZTP non, Secret et Taxi oui, comme avant");
ok(apres[`secret@${ZWALD}`].fiduciaire.actif === true && apres[`taxi@${ZWALD}`].fiduciaire.actif === false, "actif : la valeur d'avant écrite (Secret oui, Taxi réglée à non)");
// Une agence sur mesure qui a une fiduciaire l'allume par le réglage : plus de mode exigé.
await poser("agence-test", ["fiduciaire", "disponible"], true, "00000000-0000-0000-0000-00000000b000");
ok((await rendu())["agence-test@00000000-0000-0000-0000-00000000b000"][0] === true, "une agence sur mesure qui allume le réglage a l'écran Fiduciaire");
// Puis toutes les migrations suivantes du dépôt (chargeur partagé), dans l'ordre des numéros : la suite vérifie la base telle qu'elle est
// aujourd'hui, la migration du contrôle à sa place et non rejouée après les plus récentes.
for (const f of autour(migrations, M191).apres) await db.exec(lire(f));
ok(true, `puis les migrations suivantes, jusqu'à ${migrations.at(-1)}`);

// ---- R394-14 : cloisonnement entre organisations avec la fiduciaire ouverte par réglage ----------------------------------------------------
{
  const essaie = async (userId, sql, params = []) => {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
    try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
    catch (e) { return { ok: false, err: e.message }; }
    finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
  };
  const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const B = "00000000-0000-0000-0000-00000000b000";
  const entB = "00000000-0000-4000-8000-00000000b002";
  const entS = await id("secret");
  const droits = ["clients.lire", "dossiers.lire", "dossiers.ecrire", "finances.voir", "partenaires.lire", "partenaires.nets", "fiduciaire.preparer", "fiduciaire.gerer"];
  const compte = async (email, org) => {
    const u = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
    await db.query("insert into profils (user_id, email, organisation_id, super_admin, actif) values ($1, $2, $3, false, true) on conflict (user_id) do update set organisation_id = excluded.organisation_id, actif = true", [u, email, org]);
    return u;
  };
  const responsable = async (u, e) => {
    const role = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Responsable L7', 'toute', $2) returning id", [e, droits])).id;
    await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, e, role]);
  };
  const adminB = await compte("resp-b@test", B);
  const respS = await compte("resp-secret@test", ZWALD);
  await responsable(adminB, entB);
  await responsable(respS, entS);
  // Un service à facturer de chaque côté : commission reçue d'un partenaire, payée sur place.
  const service = async (e, nom) => {
    const c = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Jane', 'Example') returning id", [e])).id;
    const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [e, `L7-${nom}`, c])).id;
    const p = (await un("insert into partenaires (entite_id, nom, contact) values ($1, $2, '{\"adresse\": \"1 Example Road\"}') returning id", [e, `Partenaire ${nom}`])).id;
    const r = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place, statut) values ($1, $2, $3, 'Tour', '2026-11-10', 3000, true, 'confirme') returning id", [e, d, p])).id;
    await db.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_recue_le) values ($1, $2, 300, 300, '2026-11-12')", [e, r]);
    return r;
  };
  await poser("agence-test", ["fiduciaire", "disponible"], true, B);
  await poser("agence-test", ["fiduciaire", "actif"], true, B);
  const rB = await service(entB, "B");
  const rS = await service(entS, "S");
  const listeB = await essaie(adminB, "select reservation_id from fiduciaire_a_preparer()");
  const listeS = await essaie(respS, "select reservation_id from fiduciaire_a_preparer()");
  ok(listeB.ok && listeB.rows.some((x) => x.reservation_id === rB) && !listeB.rows.some((x) => x.reservation_id === rS), "agence B, fiduciaire ouverte par réglage : elle voit son service, jamais celui de Zwald " + (listeB.err || ""));
  ok(listeS.ok && listeS.rows.some((x) => x.reservation_id === rS) && !listeS.rows.some((x) => x.reservation_id === rB), "responsable de Secret : son service, jamais celui de B " + (listeS.err || ""));
  ok(!(await essaie(adminB, "select emettre_facture_fiduciaire($1)", [rS])).ok, "agence B : émettre sur un service de Zwald est refusé");
  ok(!(await essaie(respS, "select emettre_facture_fiduciaire($1)", [rB])).ok, "Zwald : émettre sur un service de B est refusé");
  ok((await un("select count(*)::int n from fiduciaire_factures where reservation_id in ($1, $2)", [rB, rS])).n === 0, "aucune facture écrite par ces refus");
  // Remise en l'état du réglage pour la suite du contrôle (les données ajoutées n'entrent pas dans « tous »).
  await db.query("update reglages set valeur = jsonb_set(valeur, '{fiduciaire}', (valeur -> 'fiduciaire') - 'actif') where entite_id = $1", [entB]);
}

await poser("agence-test", ["fiduciaire", "disponible"], false, "00000000-0000-0000-0000-00000000b000");
const apres2 = await tous();
await db.exec(lire("migration-191-fiduciaire-module.sql"));
ok(isDeepStrictEqual(await tous(), apres2), "rejouée : aucun changement");
const defs = (await db.query("select prosecdef, proconfig from pg_proc where proname = 'fiduciaire_concernee'")).rows[0];
ok(defs.prosecdef === true && String(defs.proconfig).includes("search_path=public"), "security definer, search_path fixé");
ok((await db.query("select has_function_privilege('authenticated', 'fiduciaire_concernee(uuid)', 'execute') x")).rows[0].x === false, "toujours fermée aux connectés");

await poser("agence-test", ["fiduciaire"], {}, "00000000-0000-0000-0000-00000000b000");
// R394-02 : Taxi allumée à l'écran après la migration garde son réglage au retour ; Secret éteinte aussi.
await poser("taxi", ["fiduciaire", "actif"], true);
await poser("secret", ["fiduciaire", "actif"], false);
horsEtatFinal("retour arrière et rejeu de la migration 191", 4);
await db.exec(lire("retour-191-fiduciaire-module.sql"));
const apresRetour = await tous();
ok(apresRetour[`taxi@${ZWALD}`].fiduciaire.actif === true && apresRetour[`secret@${ZWALD}`].fiduciaire.actif === false, "retour : un réglage changé à l'écran après la migration est gardé (R394-02)");
ok(!("disponible" in apresRetour[`taxi@${ZWALD}`].fiduciaire) && !("reprise_191" in apresRetour[`taxi@${ZWALD}`].fiduciaire), "retour : les clés restées telles que la reprise les a écrites sont retirées");
// Sans changement après la migration : état d'avant à l'octet.
await poser("taxi", ["fiduciaire"], { actif: false });
await poser("secret", ["fiduciaire"], { prefixe_facture: "COM" });
await db.exec(lire("migration-191-fiduciaire-module.sql"));
await poser("agence-test", ["fiduciaire"], {}, "00000000-0000-0000-0000-00000000b000");
await db.exec(lire("retour-191-fiduciaire-module.sql"));
ok(isDeepStrictEqual(await tous(), avant), "retour : les réglages d'avant, à l'octet");
ok(isDeepStrictEqual(await rendu(), renduAvant), "retour : même rendu qu'avant");
await db.exec(lire("retour-191-fiduciaire-module.sql"));
ok(isDeepStrictEqual(await tous(), avant), "retour rejoué : aucun changement");

console.log(echecs ? `${echecs} échec(s)` : "verif-fiduciaire-module : tout est bon");
process.exit(echecs ? 1 : 0);
