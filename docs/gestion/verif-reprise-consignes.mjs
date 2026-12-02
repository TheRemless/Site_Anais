// Vérifie la migration 158 (lot L5, 29.11.2026 : reprise des consignes de l'agent de Zwald) sur un Postgres en mémoire : schema.sql, les
// données de départ de Zwald puis toutes les migrations. Les réglages de ZTP, Secret et Taxi reçoivent exactement les valeurs de
// tests/instantanes/zwald-reprise-158.json (celles qui gardent les prompts identiques), une clé déjà écrite n'est jamais touchée, la
// migration se rejoue sans effet, une autre organisation n'est pas touchée, et le retour rend les réglages d'avant.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-reprise-consignes.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot } from "./verif-migrations.mjs";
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
const REPRISE = JSON.parse(fs.readFileSync(new URL("../../tests/instantanes/zwald-reprise-158.json", "file://" + fs.realpathSync(W) + "/"), "utf8")).reprise;
const ZWALD = "00000000-0000-0000-0000-00000000a000";

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const M158 = "migration-158-reprise-consignes.sql";
const migrations = migrationsDuDepot();
for (const f of migrations.slice(0, migrations.indexOf(M158))) await db.exec(lire(f));
const un = async (sql, p) => (await db.query(sql, p)).rows[0];
const voix = async (slug, org = ZWALD) => (await un("select r.valeur -> 'assistant_voix' v from reglages r join entites e on e.id = r.entite_id where e.slug = $1 and e.organisation_id = $2", [slug, org])).v;
const id = async (slug, org = ZWALD) => (await un("select id from entites where slug = $1 and organisation_id = $2", [slug, org])).id;

// Réglages de Zwald avant le lot : ce que la production a (lieu, voix vide chez ZTP, règle des bateaux laissée à son défaut chez Taxi,
// un texte de règles déjà écrit à la main chez Secret).
const AVANT = {
  ztp: { lieu: "Koh Lanta (Thaïlande)", fr: "", en: "" },
  secret: { lieu: "Koh Lanta", fr: "", en: "", regles_reponse: "Toujours vouvoyer." },
  taxi: { lieu: "Koh Lanta", fr: "", en: "" },
};
for (const [slug, v] of Object.entries(AVANT)) await db.query("update reglages set valeur = jsonb_set(valeur, '{assistant_voix}', $1::jsonb) where entite_id = $2", [JSON.stringify(v), await id(slug)]);
// Une autre organisation avec des entreprises de mêmes slugs : jamais touchée.
await db.exec(`insert into organisations (id, nom, fuseau, langue) values ('00000000-0000-0000-0000-00000000b000', 'Agence Test', 'Europe/Lisbon', 'fr')`);
await db.exec(`insert into entites (id, slug, nom, organisation_id) values ('00000000-0000-4000-8000-00000000b002', 'secret', 'Agence Test Secret', '00000000-0000-0000-0000-00000000b000')`);
await db.exec(`insert into reglages (entite_id, valeur) values ('00000000-0000-4000-8000-00000000b002', '{"fonctionnement": "excursions", "assistant_voix": {"lieu": "Lisbonne"}}')`);
// Fiches d'apporteur : une sans accord noté, une déjà « convenue », une d'une autre organisation.
await db.query("insert into partenaires (id, entite_id, nom, categorie, contact) values ('00000000-0000-4000-8000-0000000000a1', $1, 'Jade', 'apporteur', '{}'), ('00000000-0000-4000-8000-0000000000a2', $2, 'Léa', 'apporteur', '{\"commission_apporteur\": \"convenue\"}'), ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-00000000b002', 'Tom', 'apporteur', '{}')", [await id("secret"), await id("taxi")]);
const avant = { ztp: await voix("ztp"), secret: await voix("secret"), taxi: await voix("taxi"), autre: await voix("secret", "00000000-0000-0000-0000-00000000b000") };

await db.exec(lire("migration-158-reprise-consignes.sql"));
ok(true, "la migration 158 passe à sa place");
// Attendu : comme tests/aides-zwald.mjs (une clé absente est écrite ; la voix fr ou en aussi quand elle est vide).
const attendu = (av, reprise) => {
  const o = { ...av };
  for (const [k, v] of Object.entries(reprise)) if (!(k in o) || (["fr", "en"].includes(k) && String(o[k]).trim() === "")) o[k] = v;
  return o;
};
for (const slug of ["ztp", "secret", "taxi"]) ok(isDeepStrictEqual(await voix(slug), attendu(AVANT[slug], REPRISE[slug])), `${slug} : exactement les valeurs de la reprise`);
ok((await voix("secret")).regles_reponse === "Toujours vouvoyer.", "un texte de règles écrit à la main est gardé");
ok((await voix("taxi")).regles_reponse.startsWith("Trajet en ferry ou en speedboat"), "Taxi reçoit la règle des bateaux qu'il avait par défaut");
ok((await voix("ztp")).fr.includes("Belle journée, {prenom}, {entreprise}"), "ZTP reçoit la voix d'Anaïs à la place d'une voix vide");
ok(isDeepStrictEqual(await voix("secret", "00000000-0000-0000-0000-00000000b000"), avant.autre), "l'autre organisation n'est pas touchée");
const accord = async (pid) => (await un("select contact ->> 'commission_apporteur' a from partenaires where id = $1", [pid])).a;
ok((await accord("00000000-0000-4000-8000-0000000000a1")) === "aucune", "apporteur de Zwald sans accord noté : « aucune »");
ok((await accord("00000000-0000-4000-8000-0000000000a2")) === "convenue", "un accord déjà noté est gardé");
ok((await accord("00000000-0000-4000-8000-0000000000a3")) === null, "apporteur d'une autre organisation : rien");

// Rejouée : aucun effet ; un texte changé à l'écran après la reprise est gardé.
const apres = { ztp: await voix("ztp"), secret: await voix("secret"), taxi: await voix("taxi") };
await db.exec(lire("migration-158-reprise-consignes.sql"));
for (const slug of ["ztp", "secret", "taxi"]) ok(isDeepStrictEqual(await voix(slug), apres[slug]), `${slug} : rejouée sans effet`);
await db.query("update reglages set valeur = jsonb_set(valeur, '{assistant_voix,metier}', '\"un service de transferts\"') where entite_id = $1", [await id("taxi")]);
await db.exec(lire("migration-158-reprise-consignes.sql"));
ok((await voix("taxi")).metier === "un service de transferts", "rejouée : un métier changé à l'écran est gardé");

// Retour : les réglages d'avant (le métier changé à la main reste, c'est un choix de l'agence).
await db.exec(lire("retour-158-reprise-consignes.sql"));
ok(isDeepStrictEqual(await voix("ztp"), avant.ztp), "retour : ZTP comme avant");
ok(isDeepStrictEqual(await voix("secret"), avant.secret), "retour : Secret comme avant");
ok(isDeepStrictEqual(await voix("taxi"), { ...avant.taxi, metier: "un service de transferts" }), "retour : Taxi comme avant, le texte changé à la main gardé");
ok((await accord("00000000-0000-4000-8000-0000000000a1")) === null, "retour : l'accord « aucune » de la reprise est retiré");
ok((await accord("00000000-0000-4000-8000-0000000000a2")) === "convenue", "retour : un autre accord est gardé");
await db.exec(lire("migration-158-reprise-consignes.sql"));
for (const slug of ["ztp", "secret"]) ok(isDeepStrictEqual(await voix(slug), apres[slug]), `${slug} : rejouée après le retour, comme la première fois`);

// Relecture R377-02 : Zwald reçoit pays = TH (le code n'a plus de repli sur la Thaïlande), une autre organisation garde un pays vide.
ok((await un("select pays from organisations where id = $1", [ZWALD])).pays === "TH", "Zwald : pays = TH");
ok((await un("select pays from organisations where id = '00000000-0000-0000-0000-00000000b000'")).pays === null, "autre organisation : pays vide");
ok((await voix("secret")).prenom_whatsapp === "Nani" && (await voix("taxi")).prenom_whatsapp === "Nani", "R377-01 : Secret et Taxi répondent sur WhatsApp sous « Nani »");
ok((await voix("ztp")).accord_apporteur === "aucune", "R377-03 : accord par défaut « aucune »");
// Relecture R377-01 : un lieu de Secret ou de Taxi qui ne vaut pas « Koh Lanta » arrête la migration, sauf écart accepté.
const lieuTaxi = (await voix("taxi")).lieu;
await db.query("update reglages set valeur = jsonb_set(valeur, '{assistant_voix,lieu}', '\"Krabi\"') where entite_id = $1", [await id("taxi")]);
let arrete = "";
try {
  await db.exec(lire("migration-158-reprise-consignes.sql"));
} catch (e) {
  arrete = String(e.message || e);
}
await db.exec("rollback").catch(() => {});
ok(/Koh Lanta/.test(arrete), "lieu de Taxi « Krabi » : la migration s'arrête et dit pourquoi");
await db.exec("set gestion.reprise_l5 = 'ecarts_acceptes'");
let passe = true;
try {
  await db.exec(lire("migration-158-reprise-consignes.sql"));
} catch {
  passe = false;
}
await db.exec("reset gestion.reprise_l5");
ok(passe, "écart accepté explicitement : la migration passe");
await db.query("update reglages set valeur = jsonb_set(valeur, '{assistant_voix,lieu}', $1::jsonb) where entite_id = $2", [JSON.stringify(lieuTaxi), await id("taxi")]);

// Contrôle d'une reprise de données : vérifiée à sa place (avant les migrations suivantes, comme en production), retour compris. Puis toutes
// les migrations suivantes du dépôt (chargeur partagé) : elles passent sur la base reprise, jusqu'à la dernière.
for (const f of migrations.slice(migrations.indexOf(M158) + 1)) await db.exec(lire(f));
ok(true, `puis les migrations suivantes passent sur la base reprise, jusqu'à ${migrations.at(-1)}`);

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
