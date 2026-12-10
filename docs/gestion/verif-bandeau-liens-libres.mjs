// Vérifie la migration 238 (lien libre du bandeau du site) sur un Postgres en mémoire : schema.sql puis toutes les migrations. Un lien libre
// s'enregistre, une autre sorte est refusée, la limite des valeurs, le rejeu, le retour puis le rejeu. Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-bandeau-liens-libres.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const migrations = migrationsDuDepot();
const M = migrations.find((f) => f.startsWith("migration-238-"));
ok(!!M, "la migration 238 est jouée avec les autres, dans l'ordre");

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
const secret = (await db.query("select id from entites where slug = 'secret'")).rows[0].id;
const pose = (lien, valeurs = {}) =>
  db.query("insert into bandeaux_site (entite_id, marques, type, modele, texte, lien, lien_page, valeurs) values ($1, '{secret}', 'info', 'libre', 'Test', $2, $3, $4::jsonb) returning id", [secret, lien, lien === "page" ? "/tours/" : null, JSON.stringify(valeurs)]).then((r) => r.rows[0].id, () => null);
const lu = async (id) => (await db.query("select lien, valeurs from bandeaux_site where id = $1", [id])).rows[0];

const url = await pose("url", { lien_url: "https://example.com/offer", lien_libelle: "See the offer" });
ok(!!url, "un lien libre s'enregistre");
const wa = await pose("whatsapp", { lien_libelle: "Write to us", lien_texte: "Hello", texte: "x".repeat(3000) });
ok(!(wa === null), "un bandeau aux valeurs de plus de 2500 caractères s'enregistre");
ok((await pose("mailto")) === null, "une autre sorte de lien est refusée");
ok((await pose("aucun", { texte: "x".repeat(4100) })) === null, "au-delà de 4000 caractères : refusé");
await db.exec(lire(M));
ok((await lu(url)).lien === "url", "la migration se rejoue sans toucher aux bandeaux");

// Les valeurs longues du témoin sont raccourcies : le retour repose la limite de 2500.
await db.query("update bandeaux_site set valeurs = valeurs - 'texte' where id = $1", [wa]);
const page = await pose("page", { lien_libelle: "See our tours" });
horsEtatFinal("retour de la 238 puis rejeu", 4);
await db.exec(lire("retour-238-bandeau-liens-libres.sql"));
await db.exec(lire("retour-238-bandeau-liens-libres.sql"));
const apres = await lu(url);
ok(apres.lien === "aucun" && !apres.valeurs.lien_url && !apres.valeurs.lien_libelle, "retour (joué deux fois) : le bandeau reste, sans lien libre");
ok(!(await lu(wa)).valeurs.lien_texte, "retour : le message écrit à la main est retiré");
ok((await lu(page)).valeurs.lien_libelle === "See our tours", "retour : le libellé d'un lien vers une page est gardé");
ok((await pose("url")) === null, "retour : un lien libre est de nouveau refusé");
await db.exec(lire(M));
ok(!!(await pose("url", { lien_url: "https://example.com/" })), "après le retour, la migration se rejoue");
ok((await lu(wa)).lien === "whatsapp", "après le rejeu, les autres bandeaux sont intacts");

console.log(echecs ? `${echecs} ECHEC(S)` : "verif-bandeau-liens-libres : tout passe");
process.exit(echecs ? 1 : 0);
