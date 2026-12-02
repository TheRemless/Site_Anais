// Vérifie la migration 190 (lot L7, 29.11.2026 : reprise des réglages de documents) sur un Postgres en mémoire : schema.sql, les données de
// départ de Zwald puis toutes les migrations. Chaque entreprise rend la même chose avant et après (langue, civilité, Booking confirmation,
// textes, WhatsApp de la responsable), une entreprise déjà réglée n'est pas touchée, la migration et le retour se rejouent sans effet et le
// retour rend les réglages d'avant à l'octet.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-reprise-documents.mjs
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
const ZWALD = "00000000-0000-0000-0000-00000000a000";

const SRC = process.env.GESTION_SRC || new URL("../../src/gestion/js/", import.meta.url).href;
const R = await import(new URL("documents-reglages-calc.mjs", SRC));
const T = await import(new URL("textes-voucher.mjs", SRC));
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const M190 = "migration-190-reprise-documents.sql";
const migrations = migrationsDuDepot();
for (const f of migrations.slice(0, migrations.indexOf(M190))) await db.exec(lire(f));
const tous = async () => Object.fromEntries((await db.query("select e.slug || '@' || e.organisation_id k, r.valeur v from reglages r join entites e on e.id = r.entite_id order by 1")).rows.map((x) => [x.k, x.v]));
const id = async (slug, org = ZWALD) => (await db.query("select id from entites where slug = $1 and organisation_id = $2", [slug, org])).rows[0].id;
const poser = async (slug, chemin, valeur, org = ZWALD) => db.query(`update reglages set valeur = jsonb_set(valeur, $1::text[], $2::jsonb, true) where entite_id = $3`, [chemin, JSON.stringify(valeur), await id(slug, org)]);

// Les réglages de Zwald avant le lot : fonctionnement de chaque entreprise, un texte de booking changé à la main chez Taxi, un texte fait
// d'espaces chez Secret (vaut le défaut), le WhatsApp de la responsable dans l'ancienne clé.
await poser("ztp", ["fonctionnement"], "sur_mesure");
await poser("secret", ["fonctionnement"], "excursions");
await poser("taxi", ["fonctionnement"], "taxi");
await poser("taxi", ["voucher"], { whatsapp_anais: "+66 00 000 0000", textes: { b_merci: "Merci écrit à la main", b_titre_1: "BOOKING" } });
await poser("secret", ["voucher"], { textes: { b_paiement_wise: "   " } });
// Une autre organisation : une entreprise déjà créée par un modèle après le lot (bloc documents), jamais touchée.
await db.exec(`insert into organisations (id, nom, fuseau, langue) values ('00000000-0000-0000-0000-00000000b000', 'Agence Test', 'Europe/Lisbon', 'fr')`);
await db.exec(`insert into entites (id, slug, nom, organisation_id) values ('00000000-0000-4000-8000-00000000b002', 'agence-test', 'Agence Test', '00000000-0000-0000-0000-00000000b000')`);
await db.exec(`insert into reglages (entite_id, valeur) values ('00000000-0000-4000-8000-00000000b002', '{"fonctionnement": "excursions", "documents": {"langue": "fr", "civilite": true}, "voucher": {"booking_direct": false}}')`);
const avant = await tous();

// Ce que le code rend : avant la migration (repli190, textes d'avant) et après (réglages écrits) doit être identique, clé par clé.
const cles = Object.keys(T.DEFAUTS_TEXTES);
const rendu = (r) => ({
  langue: R.langueDocuments(r), civilite: R.civiliteImprimee(r), direct: R.bookingDirect(r), image: R.imageBookingDirect(r), environ: R.pickupEnviron(r),
  whatsapp: R.whatsappResponsable(r), textes: cles.map((k) => T.textesVoucher(r)(k)),
});

// Garde R394-03 : sans devise chez Secret et Taxi (cas des données de départ), la migration le signale sans s'arrêter (vérifié plus bas
// par la reprise elle-même) ; sans lien CGV chez une entreprise sur mesure, elle s'arrête et n'écrit rien.
// Sans lien CGV chez ZTP : arrêt aussi.
const cgv = (await db.query("select valeur #>> '{conditions,cgv_url}' u from reglages where entite_id = $1", [await id("ztp")])).rows[0].u;
await poser("ztp", ["conditions", "cgv_url"], "");
// La garde ne regarde qu'une entreprise qui a déjà émis un devis.
const cliZ = (await db.query("insert into clients (entite_id, nom) values ($1, 'Client Z') returning id", [await id("ztp")])).rows[0].id;
const dosZ = (await db.query("insert into dossiers (entite_id, ref, client_id) values ($1, 'Z-0001', $2) returning id", [await id("ztp"), cliZ])).rows[0].id;
const devisZtp = (await db.query("insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'devis', '2026-11-01', '{}') returning id", [await id("ztp"), dosZ])).rows[0].id;
const essaiCgv = await db.exec(lire("migration-190-reprise-documents.sql")).then(() => null, (e) => e.message);
await db.exec("rollback").catch(() => {});
ok(/ZTP.*sans lien CGV|sans lien CGV/.test(essaiCgv || ""), "garde : une entreprise sur mesure sans lien CGV arrête la migration");
ok(isDeepStrictEqual(Object.keys(await tous()).length, Object.keys(avant).length) && (await db.query("select count(*)::int n from reglages where valeur ? 'documents'")).rows[0].n === 1, "garde : rien n'est écrit quand elle s'arrête");
// L'écart accepté explicitement : la migration passe (puis on remet l'état de départ pour la suite du contrôle).
await db.exec("begin; set local gestion.reprise_l7 = 'ecarts_acceptes';");
await db.exec(lire("migration-190-reprise-documents.sql").replace("begin;", "").replace(/commit;\s*$/, ""));
ok((await db.query("select count(*)::int n from reglages where valeur ? 'documents'")).rows[0].n >= 3, "garde : « ecarts_acceptes » la laisse passer");
await db.exec("rollback;");
await poser("ztp", ["conditions", "cgv_url"], cgv);
await db.query("delete from documents where id = $1", [devisZtp]);
ok(isDeepStrictEqual(await tous(), avant), "état de départ remis");

await db.exec(lire("migration-190-reprise-documents.sql"));
ok(true, "la migration 190 passe à sa place");
const apres = await tous();
for (const k of Object.keys(avant)) ok(isDeepStrictEqual(rendu(avant[k]), rendu(apres[k])), `${k} : même rendu avant et après la reprise (langue, civilité, booking, textes, WhatsApp)`);
const z = (slug) => apres[`${slug}@${ZWALD}`];
// Le bloc voucher de ZTP existe déjà ou non selon les migrations d'avant (la 171 en pose un) : la reprise note ce qu'elle a trouvé.
const ztpAvant = avant[`ztp@${ZWALD}`];
const voucherAvant = !!ztpAvant.voucher && typeof ztpAvant.voucher === "object";
ok(isDeepStrictEqual(z("ztp").documents, { langue: "fr", civilite: true, reprise_190: { textes: { b_merci: null, b_paiement_wise: null, m_paiement: null }, voucher: voucherAvant, voucher_textes: voucherAvant && !!ztpAvant.voucher.textes && typeof ztpAvant.voucher.textes === "object" } }), "ZTP : français, civilité, ce que la reprise a changé noté pour le retour");
ok(z("secret").documents.langue === "en" && z("secret").documents.civilite === false && z("secret").voucher.booking_direct === true && z("secret").voucher.booking_image === "assets/secret-lignes.png", "Secret : anglais, sans civilité, Booking confirmation des transferts sans partenaire avec son image");
ok(z("secret").voucher.textes.b_paiement_wise === T.HISTORIQUE_190.b_paiement_wise, "Secret : un texte fait d'espaces reçoit le texte d'avant");
ok(z("taxi").voucher.textes.b_merci === "Merci écrit à la main", "Taxi : un texte écrit à la main est gardé");
ok(!("whatsapp_responsable" in z("taxi").voucher) && R.whatsappResponsable(z("taxi")) === "+66 00 000 0000", "Taxi : l'ancienne clé du WhatsApp gardée telle quelle et lue, rien de recopié");
ok(isDeepStrictEqual(apres["agence-test@00000000-0000-0000-0000-00000000b000"], avant["agence-test@00000000-0000-0000-0000-00000000b000"]), "une entreprise qui a déjà le bloc documents n'est pas touchée");
ok(!R.bookingDirect(apres["agence-test@00000000-0000-0000-0000-00000000b000"]) && R.langueDocuments(apres["agence-test@00000000-0000-0000-0000-00000000b000"]) === "fr", "agence d'excursions française : français, pas de booking directe");
// Les textes historiques de la migration sont ceux du code, mot pour mot.
for (const [k, v] of Object.entries(T.HISTORIQUE_190)) ok(z("secret").voucher.textes[k] === v || z("taxi").voucher.textes[k] === v, `texte « ${k} » identique à HISTORIQUE_190`);

await db.exec(lire("migration-190-reprise-documents.sql"));
ok(isDeepStrictEqual(await tous(), apres), "rejouée : aucun changement");

await db.exec(lire("retour-190-reprise-documents.sql"));
ok(isDeepStrictEqual(await tous(), avant), "retour : les réglages d'avant, à l'octet");
await db.exec(lire("retour-190-reprise-documents.sql"));
ok(isDeepStrictEqual(await tous(), avant), "retour rejoué : aucun changement");
// Le nouvel écran a déplacé le WhatsApp (ancienne clé vidée) : le retour la remplit pour l'ancien écran.
await db.exec(lire("migration-190-reprise-documents.sql"));
await poser("taxi", ["voucher", "whatsapp_anais"], "");
await poser("taxi", ["voucher", "whatsapp_responsable"], "+66 11 111 1111");
await db.exec(lire("retour-190-reprise-documents.sql"));
ok((await tous())[`taxi@${ZWALD}`].voucher.whatsapp_anais === "+66 11 111 1111", "retour : le numéro saisi dans le nouvel écran revient dans l'ancienne clé");
ok(isDeepStrictEqual(rendu((await tous())[`secret@${ZWALD}`]), rendu(avant[`secret@${ZWALD}`])), "migration puis retour : Secret rend comme avant");

// Contrôle d'une reprise de données : vérifiée à sa place (avant les migrations suivantes, comme en production), retour compris. Puis toutes
// les migrations suivantes du dépôt (chargeur partagé) : elles passent sur la base reprise, jusqu'à la dernière.
for (const f of migrations.slice(migrations.indexOf(M190) + 1)) await db.exec(lire(f));
ok(true, `puis les migrations suivantes passent sur la base reprise, jusqu'à ${migrations.at(-1)}`);

console.log(echecs ? `${echecs} échec(s)` : "verif-reprise-documents : tout est bon");
process.exit(echecs ? 1 : 0);
