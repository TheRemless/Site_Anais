// Vérifie la migration 171 (lot L3, 29.11.2026 : images des entreprises dans le Storage, reprise des valeurs de départ de Zwald) sur un
// Postgres en mémoire : schema.sql, les données de départ de Zwald puis toutes les migrations.
//  * cloison du bucket « images-entreprises » : une agence B ne lit, n'écrit, ne remplace ni ne supprime rien sous une entreprise de A ;
//    un membre de A lit sans écrire, l'administrateur de A écrit, anon ne voit rien, un chemin sans entreprise est refusé ;
//  * reprise : les réglages de ZTP, Secret et Taxi, complétés par le code du lot, restent ceux d'avant le lot
//    (tests/instantanes/zwald-reglages-l3.json), avec les clés nouvelles aux valeurs de js/demo-anais.mjs ;
//  * les images « assets/… » de Zwald reçoivent leur référence Storage, le champ garde l'ancien chemin ;
//  * le SQL écrit ce qu'écrit repriseZwald sur chaque variante partielle, une entreprise de Zwald sans ligne de réglages en reçoit une ;
//  * la migration se rejoue sans effet, une autre organisation n'est pas touchée, le retour retire ce que la migration a ajouté.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-images-entreprises.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal } from "./verif-migrations.mjs";
import { isDeepStrictEqual } from "node:util";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC || new URL("../../src/gestion/js/", "file://" + fs.realpathSync(W) + "/").href;
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const racine = new URL("../../", "file://" + fs.realpathSync(W) + "/");
const INSTANTANE = JSON.parse(fs.readFileSync(new URL("tests/instantanes/zwald-reglages-l3.json", racine), "utf8"));
const { completerReglages } = await import(SRC + "defauts.mjs");
const { REPRISE_ZWALD, repriseZwald } = await import(SRC + "demo-anais.mjs");
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const AUTRE = "00000000-0000-0000-0000-00000000b000";

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
// Les migrations d'avant la 171 d'abord : celles qui viennent après (190 et 191 du lot L7 écrivent des réglages) se jouent en production
// après elle, la comparaison « réglages d'avant le lot » se fait donc sur l'état que la 171 trouve. Elles passent en fin de contrôle.
const M171 = "migration-171-images-entreprises.sql";
const migrations = migrationsDuDepot();
const { avant: AVANT171, apres: APRES171 } = autour(migrations, M171);
for (const f of AVANT171) await db.exec(lire(f));
const un = async (sql, p) => (await db.query(sql, p)).rows[0];
const id = async (slug, org = ZWALD) => (await un("select id from entites where slug = $1 and organisation_id = $2", [slug, org])).id;
const reglagesDe = async (slug, org = ZWALD) => (await un("select r.valeur v from reglages r join entites e on e.id = r.entite_id where e.slug = $1 and e.organisation_id = $2", [slug, org])).v;
const ent = { ztp: await id("ztp"), secret: await id("secret"), taxi: await id("taxi") };

// Une autre organisation, avec une entreprise aux mêmes slugs et une image « assets/… » : jamais touchée par la reprise.
await db.exec(`insert into organisations (id, nom, fuseau, langue) values ('${AUTRE}', 'Agence Test', 'Europe/Lisbon', 'fr')`);
await db.exec(`insert into entites (id, slug, nom, organisation_id) values ('00000000-0000-4000-8000-00000000b002', 'ztp', 'Agence Test', '${AUTRE}')`);
await db.exec(`insert into reglages (entite_id, valeur) values ('00000000-0000-4000-8000-00000000b002', '{"apparence": {"logo": "assets/logo.png"}}')`);
const avantAutre = await reglagesDe("ztp", AUTRE);

// Comptes : administrateur de A (Zwald), membre de A sans droit d'administration, administrateur de B.
const compte = async (email, org, admin) => {
  const u = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("insert into profils (user_id, email, organisation_id, super_admin, actif) values ($1, $2, $3, $4, true) on conflict (user_id) do update set organisation_id = excluded.organisation_id, super_admin = excluded.super_admin, actif = true", [u, email, org, admin]);
  return u;
};
const U = { adminA: await compte("admin-a@test", ZWALD, true), membreA: await compte("membre-a@test", ZWALD, false), adminB: await compte("admin-b@test", AUTRE, true) };
await db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Lecteur test', 'toute', array['clients.lire'])", [ent.secret]);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, (select id from roles where entite_id = $2 and nom = 'Lecteur test'))", [U.membreA, ent.secret]);

await db.exec(lire("migration-171-images-entreprises.sql"));
ok(true, "la migration 171 passe à sa place");

// ---- Bucket et cloison ----------------------------------------------------------------------------------------------------------------
const b = await un("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'images-entreprises'");
ok(b && b.public === false, "bucket images-entreprises privé");
ok(b && Number(b.file_size_limit) === 2097152 && isDeepStrictEqual(b.allowed_mime_types, ["image/png", "image/jpeg", "image/webp"]), "2 Mo au plus, png, jpeg ou webp");
async function comme(user, sql, p = []) {
  await db.exec(user ? `set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false);` : "set role anon; select set_config('request.jwt.claim.sub', '', false);");
  try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.affectedRows }; } catch (e) { return { ok: false, err: e.message }; } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const ajouter = (user, nom) => comme(user, "insert into storage.objects (bucket_id, name) values ('images-entreprises', $1)", [nom]);
ok((await ajouter(U.adminA, `${ent.ztp}/logo.png`)).ok, "l'administrateur de A ajoute une image sous ZTP");
ok((await ajouter(U.adminA, `${ent.taxi}/logo-vip-taxi.webp`)).ok, "l'administrateur de A ajoute une image sous Taxi");
ok(!(await ajouter(U.adminB, `${ent.ztp}/pirate.png`)).ok, "B n'écrit rien sous une entreprise de A");
ok(!(await ajouter(U.membreA, `${ent.secret}/logo.png`)).ok, "un membre de A sans administration n'écrit pas");
ok(!(await ajouter(null, `${ent.ztp}/anon.png`)).ok, "anon n'écrit pas");
ok(!(await ajouter(U.adminA, "logo.png")).ok && !(await ajouter(U.adminA, "pas-un-uuid/logo.png")).ok, "un chemin sans entreprise est refusé");
ok((await ajouter(U.adminB, "00000000-0000-4000-8000-00000000b002/logo.png")).ok, "B écrit sous sa propre entreprise");
const voir = async (user) => ((await comme(user, "select name from storage.objects where bucket_id = 'images-entreprises' order by name")).rows || []).map((r) => r.name);
ok(isDeepStrictEqual((await voir(U.adminB)), ["00000000-0000-4000-8000-00000000b002/logo.png"]), "B ne lit que ses images, aucune de A");
ok((await voir(U.membreA)).length === 2 && (await voir(U.membreA)).every((n) => n.startsWith(ent.ztp) || n.startsWith(ent.taxi)), "un membre de A lit les images de toute son organisation, pas celles de B");
ok((await voir(null)).length === 0, "anon ne lit rien");
const majB = await comme(U.adminB, "update storage.objects set name = name where bucket_id = 'images-entreprises' and name like $1", [`${ent.ztp}/%`]);
const supB = await comme(U.adminB, "delete from storage.objects where bucket_id = 'images-entreprises' and name like $1", [`${ent.ztp}/%`]);
ok(majB.ok && majB.n === 0 && supB.ok && supB.n === 0, "B ne remplace ni ne supprime une image de A");
const supM = await comme(U.membreA, "delete from storage.objects where bucket_id = 'images-entreprises' and name like $1", [`${ent.ztp}/%`]);
ok(supM.ok && supM.n === 0, "un membre de A sans administration ne supprime pas");
const supA = await comme(U.adminA, "delete from storage.objects where bucket_id = 'images-entreprises' and name = $1", [`${ent.taxi}/logo-vip-taxi.webp`]);
ok(supA.ok && supA.n === 1, "l'administrateur de A supprime son image");

// ---- Reprise de Zwald --------------------------------------------------------------------------------------------------------------
const NOUVELLES = ["options", "paiement_chauffeur", "bandeau_site", "facture_locale", "exemples"];
const sansNouvelles = (o) => {
  const c = structuredClone(o);
  for (const k of [...NOUVELLES, "images_stockage"]) delete c[k];
  if (c.dossier) delete c.dossier.moyens_attente;
  if (c.textes) c.textes.variantes = c.textes.variantes.map(({ traduction_depart, ...v }) => v);
  // R394-07 (lot L7) : le défaut vide du WhatsApp de la responsable s'appelle whatsapp_responsable ; une valeur écrite garde son ancienne clé.
  if (c.voucher && "whatsapp_responsable" in c.voucher) {
    if (!("whatsapp_anais" in c.voucher)) c.voucher.whatsapp_anais = c.voucher.whatsapp_responsable;
    delete c.voucher.whatsapp_responsable;
  }
  return c;
};
const apres = {};
for (const slug of ["ztp", "secret", "taxi"]) {
  apres[slug] = await reglagesDe(slug);
  ok(isDeepStrictEqual(sansNouvelles(completerReglages(apres[slug])), INSTANTANE.complete[slug]), `${slug} : réglages complétés identiques à ceux d'avant le lot`);
  for (const k of NOUVELLES) ok(isDeepStrictEqual(apres[slug][k], REPRISE_ZWALD[k]), `${slug} : ${k} écrit par la reprise`);
  const js = repriseZwald(INSTANTANE.brut[slug]);
  delete js.images_stockage;
  const sql = structuredClone(apres[slug]);
  delete sql.images_stockage;
  ok(isDeepStrictEqual(sql, js), `${slug} : le SQL écrit exactement ce que repriseZwald (js/demo-anais.mjs) écrit`);
}
ok(apres.ztp.apparence.logo === "assets/logo.png", "ZTP : le champ du logo garde l'ancien chemin (repli, ancien écran)");
ok(isDeepStrictEqual(apres.ztp.images_stockage, { "apparence.logo": `${ent.ztp}/logo.png`, "apparence.titre_image": `${ent.ztp}/title.png`, "apparence.qr_image": `${ent.ztp}/qr-wise.png`, "apparence.type_images.devis": `${ent.ztp}/devis.png`, "apparence.type_images.facture": `${ent.ztp}/facture.png` }), "ZTP : une référence Storage par image « assets/… »");
ok(apres.ztp.textes.variantes.every((v) => !["qr", "email"].includes(v.id) || Array.isArray(v.traduction_depart.fr)), "ZTP : les conditions qr et email ont leur traduction de départ");
ok(isDeepStrictEqual(await reglagesDe("ztp", AUTRE), avantAutre), "une autre organisation n'est pas touchée");

// Une clé déjà écrite n'est jamais remplacée.
await db.query("update reglages set valeur = jsonb_set(valeur, '{taux}', '{\"eur\": 2}') where entite_id = $1", [ent.secret]);
await db.exec(lire("migration-171-images-entreprises.sql"));
const secret2 = await reglagesDe("secret");
ok(secret2.taux.eur === 2 && secret2.taux.thb === 40.54, "rejouée : une valeur écrite reste, seule la clé absente est écrite");
ok(isDeepStrictEqual(await reglagesDe("ztp"), apres.ztp), "rejouée : ZTP inchangé");
ok((await un("select count(*)::int n from pg_policies where schemaname = 'storage' and policyname like 'images : %'")).n === 4, "rejouée : quatre politiques, pas de doublon");

// ---- Variantes partielles et entreprise sans ligne de réglages, par le SQL (R395-03, R395-10) -------------------------------------
// Chaque variante est posée sur une entreprise de Zwald de test, la migration est rejouée, et le SQL doit écrire ce qu'écrit repriseZwald.
const variantes = [];
for (const slug of ["ztp", "secret", "taxi"]) {
  const brut = INSTANTANE.brut[slug];
  variantes.push([`${slug} brut`, brut], [`${slug} vide`, {}], [`${slug} façon de travailler seule`, brut.fonctionnement ? { fonctionnement: brut.fonctionnement } : {}]);
  for (const k of Object.keys(brut)) {
    const { [k]: _, ...sans } = structuredClone(brut);
    variantes.push([`${slug} sans ${k}`, sans]);
    if (brut[k] && typeof brut[k] === "object" && !Array.isArray(brut[k])) for (const k2 of Object.keys(brut[k])) {
      const c = structuredClone(brut);
      delete c[k][k2];
      variantes.push([`${slug} sans ${k}.${k2}`, c]);
    }
  }
}
const hex = (n) => n.toString(16).padStart(12, "0");
for (const [i, [, valeur]] of variantes.entries()) {
  const eid = `00000000-0000-4000-8000-${hex(0xc000 + i)}`;
  await db.query("insert into entites (id, slug, nom, organisation_id) values ($1, $2, $3, $4)", [eid, `variante-${i}`, `Variante ${i}`, ZWALD]);
  await db.query("insert into reglages (entite_id, valeur) values ($1, $2)", [eid, JSON.stringify(valeur)]);
}
const SANS_LIGNE = "00000000-0000-4000-8000-00000000cfff";
await db.query("insert into entites (id, slug, nom, organisation_id) values ($1, 'sans-reglages', 'Sans réglages', $2)", [SANS_LIGNE, ZWALD]);
await db.exec(lire("migration-171-images-entreprises.sql"));
let differentes = [];
for (const [i, [nom, valeur]] of variantes.entries()) {
  const sql = (await un("select valeur v from reglages where entite_id = $1", [`00000000-0000-4000-8000-${hex(0xc000 + i)}`])).v;
  delete sql.images_stockage;
  if (!isDeepStrictEqual(sql, repriseZwald(structuredClone(valeur)))) differentes.push(nom);
}
ok(variantes.length > 60 && differentes.length === 0, `${variantes.length} variantes partielles : le SQL écrit ce qu'écrit repriseZwald${differentes.length ? " (écarts : " + differentes.join(", ") + ")" : ""}`);
const sansLigne = await un("select valeur v from reglages where entite_id = $1", [SANS_LIGNE]);
const sansLigneSql = sansLigne ? structuredClone(sansLigne.v) : null;
if (sansLigneSql) delete sansLigneSql.images_stockage;
ok(!!sansLigne && isDeepStrictEqual(sansLigneSql, repriseZwald({})), "une entreprise de Zwald sans ligne de réglages reçoit une ligne et la reprise entière");
const complete = completerReglages(sansLigne && sansLigne.v);
ok(complete.taux.eur === 1.058 && complete.listes.devises.includes("CHF") && complete.apparence.couleur === "#0b9999" && complete.exemples === "lanta", "sans ligne : taux, devises, couleur et exemples de Zwald, pas les valeurs neutres");
ok(!(await un("select 1 x from reglages r join entites e on e.id = r.entite_id where e.organisation_id = $1 and e.id not in (select entite_id from reglages)", [AUTRE])), "une autre organisation ne reçoit aucune ligne");

// ---- Retour ----------------------------------------------------------------------------------------------------------------------
// Secret : une règle changée dans Réglages après la migration et une sous-clé ajoutée plus tard à « options » restent (R395-08).
await db.query(`update reglages set valeur = jsonb_set(jsonb_set(valeur, '{paiement_chauffeur,frais_pct}', '5'), '{options,autre}', 'true') where entite_id = $1`, [ent.secret]);
horsEtatFinal("retour arrière et rejeu de la migration 171", 5);
await db.exec(lire("retour-171-images-entreprises.sql"));
const secretRetour = await reglagesDe("secret");
ok(secretRetour.paiement_chauffeur && secretRetour.paiement_chauffeur.frais_pct === 5 && secretRetour.options && secretRetour.options.autre === true, "retour : une valeur changée après la migration reste");
ok(!("bandeau_site" in secretRetour) && !("exemples" in secretRetour) && !("moyens_attente" in (secretRetour.dossier || {})), "retour : les clés restées à la valeur de la reprise sont retirées");
ok((await un("select count(*)::int n from pg_policies where schemaname = 'storage' and policyname like 'images : %'")).n === 0, "retour : politiques retirées");
ok(!(await un("select 1 x from pg_proc where proname = 'entite_de_l_image'")), "aucune fonction ouverte aux connectés ajoutée, ni avant ni après le retour");
const ztpRetour = await reglagesDe("ztp");
ok(!("images_stockage" in ztpRetour) && NOUVELLES.every((k) => !(k in ztpRetour)) && !("moyens_attente" in (ztpRetour.dossier || {})), "retour : les clés ajoutées par la reprise sont retirées");
ok(ztpRetour.apparence.logo === "assets/logo.png", "retour : le logo garde son chemin d'avant");
ok(!!(await un("select 1 x from storage.buckets where id = 'images-entreprises'")), "retour : le bucket qui a encore des fichiers reste (rien n'est perdu)");

// ---- Migrations suivantes -------------------------------------------------------------------------------------------------------------
// La 171 reposée, puis toutes les migrations suivantes du dépôt (chargeur partagé) : la cloison du bucket tient sur la base d'aujourd'hui.
await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)");
await db.exec(lire(M171));
for (const f of APRES171) await db.exec(lire(f));
ok(true, `puis les migrations suivantes, jusqu'à ${migrations.at(-1)}`);
const bFinal = await un("select public, file_size_limit from storage.buckets where id = 'images-entreprises'");
ok(bFinal && bFinal.public === false && Number(bFinal.file_size_limit) === 2097152, "base d'aujourd'hui : bucket images-entreprises privé, 2 Mo");
ok((await ajouter(U.adminA, `${ent.secret}/logo-final.png`)).ok, "base d'aujourd'hui : l'administrateur de A ajoute une image sous Secret");
ok(!(await ajouter(U.adminB, `${ent.secret}/pirate-final.png`)).ok, "base d'aujourd'hui : B n'écrit rien sous une entreprise de A");
ok(!(await ajouter(U.membreA, `${ent.secret}/membre-final.png`)).ok, "base d'aujourd'hui : un membre sans droit d'administration n'écrit rien");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
