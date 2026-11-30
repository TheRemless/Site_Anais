// Vérifie la migration 191 (lot L7, 29.11.2026 : fiduciaire disponible par réglage) sur un Postgres en mémoire : schema.sql, les données
// de départ de Zwald puis toutes les migrations. Chaque entreprise garde son écran et ses réglages de fiduciaire, une agence sur mesure
// l'allume par le réglage, la fonction reste fermée aux connectés, la migration et le retour se rejouent sans effet.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-fiduciaire-module.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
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
const migrations = fs.readdirSync(W).filter((n) => /^migration-(1[89]|[2-9]\d|1\d\d)-.*\.sql$/.test(n) && n !== "migration-191-fiduciaire-module.sql").sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]));
for (const f of migrations) await db.exec(lire(f));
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
ok(true, "la migration 191 passe après les autres");
ok(isDeepStrictEqual(await rendu(), renduAvant), "même écran et mêmes réglages de fiduciaire pour chaque entreprise (fiduciaire_concernee, fiduciaire_reglages)");
const apres = await tous();
ok(apres[`ztp@${ZWALD}`].fiduciaire.disponible === false && apres[`secret@${ZWALD}`].fiduciaire.disponible === true && apres[`taxi@${ZWALD}`].fiduciaire.disponible === true, "disponible : ZTP non, Secret et Taxi oui, comme avant");
ok(apres[`secret@${ZWALD}`].fiduciaire.actif === true && apres[`taxi@${ZWALD}`].fiduciaire.actif === false, "actif : la valeur d'avant écrite (Secret oui, Taxi réglée à non)");
// Une agence sur mesure qui a une fiduciaire l'allume par le réglage : plus de mode exigé.
await poser("agence-test", ["fiduciaire", "disponible"], true, "00000000-0000-0000-0000-00000000b000");
ok((await rendu())["agence-test@00000000-0000-0000-0000-00000000b000"][0] === true, "une agence sur mesure qui allume le réglage a l'écran Fiduciaire");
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
