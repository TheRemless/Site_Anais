// Chargeur partagé des contrôles SQL (docs/gestion/verif-*.mjs) : toutes les migrations du dépôt, triées par numéro, jusqu'à la dernière.
// Un contrôle ne choisit plus ses migrations par un filtre de nom : il prend cette liste, qui suit le dépôt sans qu'on y pense
// (défaut du 02.12.2026 : des contrôles figés sur « 18 à 99 » restaient verts sans voir les migrations récentes).
// Garde-fous dans tests/gestion-verif-migrations.test.js : aucun contrôle ne lit le dossier lui-même, la dernière migration est chargée.
// La CI copie les contrôles à plat dans un même dossier : l'import « ./verif-migrations.mjs » marche pour tous, sous-dossiers compris.
// Lancé seul (la CI le fait, comme tout verif-*.mjs), il vérifie la liste : numéros uniques, noms au bon format, la dernière chargée.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-migrations.mjs
import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

// Numéro d'une migration (« migration-137-whatsapp-pieces.sql » → 137).
export const numero = (f) => parseInt(String(f).split("-")[1], 10);

// La première migration jouée sur schema.sql. Les migrations 2 à 16 sont déjà dans schema.sql (documents_nets de la 16 y est) :
// elles ne servent qu'à mettre à jour une base v1 (verif-securite.mjs les rejoue sur schema-v1-reference.sql, une à une).
export const PREMIERE = 17;

// Exclusions nommées, une par une, avec leur raison datée ou la décision qui les porte (garde-fou R420-09). Vide : aucune migration du
// dépôt n'est mise de côté.
// Hors de ce chargeur sans avoir à les exclure, parce qu'ils ne s'appellent pas « migration-<numéro>-… » :
//   cron-*.sql (tâches pg_cron, posées à part avec le secret de la fonction, pg_cron absent de PGlite),
//   donnees-*.sql et le SQL privé hors du dépôt (nets des partenaires), retour-*.sql (retours arrière, joués par les contrôles qui les testent).
export const EXCLUES = Object.freeze({});

const MOTIF = /^migration-(\d+)-[a-z0-9][a-z0-9-]*\.sql$/;

// Tous les fichiers « migration*.sql » du dossier, contrôlés : un nom hors du motif ou un numéro en double fait lever une erreur,
// sinon ce fichier ne serait joué par aucun contrôle.
function lister(W) {
  const fichiers = fs.readdirSync(W).filter((n) => /^migration.*\.sql$/i.test(n));
  const mal = fichiers.filter((n) => !MOTIF.test(n));
  if (mal.length) throw new Error(`verif-migrations : nom hors du motif « migration-<numéro>-<objet>.sql » : ${mal.join(", ")}`);
  const vus = new Map();
  for (const n of fichiers) {
    const k = numero(n);
    if (vus.has(k)) throw new Error(`verif-migrations : deux migrations portent le numéro ${k} (${vus.get(k)}, ${n})`);
    vus.set(k, n);
  }
  for (const n of Object.keys(EXCLUES)) if (!vus.has(numero(n)) || vus.get(numero(n)) !== n) throw new Error(`verif-migrations : exclusion sans fichier : ${n}`);
  return fichiers.sort((a, b) => numero(a) - numero(b));
}

// Les migrations à jouer sur schema.sql, de la 17 à la dernière du dépôt, dans l'ordre des numéros.
export function migrations(W = process.env.GESTION_SQL || "./") {
  return lister(W).filter((n) => numero(n) >= PREMIERE && !(n in EXCLUES));
}

// La liste avec certaines migrations jouées deux fois de suite, à leur place : « se rejoue sans erreur ni doublon » se vérifie là, jamais en
// rejouant une ancienne migration sur la base finale. Rejouée après les suivantes, une migration sur trois remet ses anciennes définitions
// et défait une migration plus récente (relevé du 02.12.2026 : 43 sur 125 défont quelque chose, 7 échouent ; la 52 remet
// agent_ma_conversation d'avant la 133, la 186 retire le verrou d'option de la 192…) : le contrôle vérifierait alors une base qui n'existe pas.
export function avecRejeu(liste, ...noms) {
  for (const n of noms) if (!liste.includes(n)) throw new Error(`verif-migrations : ${n} n'est pas dans la liste`);
  return liste.flatMap((f) => (noms.includes(f) ? [f, f] : [f]));
}

// Une migration et ses voisines dans la liste : celles d'avant (une base qui a servi, préparée avant elle) et celles d'après, jouées ensuite
// pour finir sur l'état réel de la base. Remplace les filtres « numéro < N » et « numéro > N » des contrôles.
export function autour(liste, nom) {
  const i = liste.indexOf(nom);
  if (i < 0) throw new Error(`verif-migrations : ${nom} n'est pas dans la liste`);
  return { avant: liste.slice(0, i), apres: liste.slice(i + 1) };
}

// Les migrations de « premiere » à « derniere » comprises (un lot, par exemple les sept migrations Banque 200 à 206).
export function lot(liste, premiere, derniere) {
  const i = liste.indexOf(premiere), j = liste.indexOf(derniere);
  if (i < 0 || j < i) throw new Error(`verif-migrations : lot ${premiere} à ${derniere} introuvable`);
  return liste.slice(i, j + 1);
}

// La 320 réécrit les politiques de lecture de presque toutes les tables. Un contrôle qui rejoue ou défait une migration plus ancienne qu'elle
// sur la base finale la défait d'abord (SANS_LISTES), puis la repose (AVEC_LISTES) : sinon l'ancienne politique reviendrait par-dessus la
// nouvelle, et la garde de la 320 refuserait. Une chaîne volontairement incomplète (une migration plus ancienne écartée) ne les joue pas, ou
// les joue à la fin, une fois l'écartée posée. Quand c'est possible, rejouer à sa place avec avecRejeu plutôt.
export const SANS_LISTES = Object.freeze(["retour-321-chemins-chauds.sql", "retour-320-droits-une-fois.sql"]);
export const AVEC_LISTES = Object.freeze(["migration-320-droits-une-fois.sql", "migration-321-chemins-chauds.sql"]);

// Les retours à jouer avant celui de « nom »: ceux des migrations suivantes, du plus grand numéro au plus petit (règle des retours,
// exploitation.md). Tirés du dépôt : une liste écrite à la main se trompe d'ordre à la migration d'après (verif-salaires, 02.12.2026 :
// la 216 ajoutée en fin de liste, son retour joué après celui de la 213 dont il dépend).
export function retoursApres(liste, nom, W = process.env.GESTION_SQL || "./") {
  return autour(liste, nom).apres.map((f) => f.replace("migration-", "retour-")).filter((f) => fs.existsSync(W + f)).reverse();
}

// La dernière migration du dépôt, exclusions comprises : un contrôle qui ne la joue pas ne voit pas l'état réel de la base.
export function derniere(W = process.env.GESTION_SQL || "./") {
  return lister(W).at(-1);
}

// Écriture de préparation d'un contrôle : elle doit passer, sinon la suite vérifierait autre chose que ce qu'elle croit (défaut du
// 02.12.2026 : un « update … type_contact = 'hotel' » refusé par la contrainte de la 110 passait en silence). « r » est le résultat d'un
// essai qui attrape l'erreur ({ ok, err, n }) ; « lignes » exige au moins une ligne touchée (update, delete ou insert que la sécurité par
// ligne pourrait filtrer sans erreur).
export function exige(r, quoi, lignes = false) {
  if (!r || r.ok === false) throw new Error(`Préparation refusée (${quoi}) : ${r?.err ?? "aucun résultat"}`);
  if (lignes && typeof r.n === "number" && r.n === 0) throw new Error(`Préparation sans effet, aucune ligne touchée (${quoi})`);
  return r;
}

// Harnais Supabase le plus complet (rôles, auth, storage, vault) : verif-retours.mjs et releve-rejeu.mjs.
export const HARNAIS_SUPABASE = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null) returns void language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;

// Empreinte du schéma : ce qu'un retour puis la migration doivent rendre à l'identique.
export async function empreinte(db, { donnees = true } = {}) {
  const q = async (s) => (await db.query(s)).rows;
  const o = {};
  // Corps sans commentaires ni blancs : un retour qui remet la même fonction avec d'autres commentaires la rend à l'identique. Les droits
  // d'une fonction de déclencheur ne comptent pas : Postgres ne vérifie pas EXECUTE quand un déclencheur l'appelle.
  // Le résultat de toutes_permissions() compte, pas son écriture (retour-200 la remet en liste littérale, même contenu).
  const corps = (t) => createHash("md5").update(t.split("\n").map((l) => l.replace(/--.*$/, "").trim()).filter(Boolean).join("\n")).digest("hex");
  for (const r of await q("select p.oid::regprocedure::text k, pg_get_functiondef(p.oid) d, coalesce(array_to_string(p.proacl, ','), '') a, p.prorettype = 'trigger'::regtype t from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'storage') and p.prokind in ('f', 'p')")) o["fonction " + r.k] = corps(r.d) + " " + (r.t ? "déclencheur" : r.a);
  if (o["fonction toutes_permissions()"]) o["fonction toutes_permissions()"] = "valeur " + JSON.stringify((await q("select toutes_permissions() t"))[0].t.slice().sort()) + " " + o["fonction toutes_permissions()"].split(" ").slice(1).join(" ");
  for (const r of await q("select c.relname k, md5(pg_get_viewdef(c.oid)) v from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')")) o["vue " + r.k] = r.v;
  // Données de référence (relecture R420-08) : rôles et réglages, sans identifiants ni horodatages qu'un rejeu renouvelle.
  if (donnees) for (const t of ["roles", "reglages"]) o["données " + t] = (await q(`select md5(coalesce(string_agg(x, ';' order by x), '')) v from (select (to_jsonb(r) - 'id' - 'created_at' - 'updated_at')::text x from ${t} r) s`))[0].v;
  for (const r of await q("select schemaname || '.' || tablename || ' ' || policyname k, md5(coalesce(qual, '') || coalesce(with_check, '') || cmd || permissive || array_to_string(roles::text[], ',')) v from pg_policies")) o["politique " + r.k] = r.v;
  for (const r of await q("select tgrelid::regclass || ' ' || tgname k, md5(pg_get_triggerdef(oid)) || tgenabled::text v from pg_trigger where not tgisinternal")) o["déclencheur " + r.k] = r.v;
  for (const r of await q("select conrelid::regclass || ' ' || conname k, md5(pg_get_constraintdef(oid)) v from pg_constraint where connamespace = 'public'::regnamespace")) o["contrainte " + r.k] = r.v;
  for (const r of await q("select c.relname || ' (' || c.relkind::text || ')' k, coalesce(array_to_string(c.relacl, ','), '') || ' rls ' || c.relrowsecurity::text v from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'S')")) o["relation " + r.k] = r.v;
  for (const r of await q("select table_name || '.' || column_name k, data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') v from information_schema.columns where table_schema = 'public'")) o["colonne " + r.k] = r.v;
  for (const r of await q("select indexrelid::regclass::text k, md5(pg_get_indexdef(indexrelid)) v from pg_index i join pg_class c on c.oid = i.indrelid where c.relnamespace = 'public'::regnamespace")) o["index " + r.k] = r.v;
  return o;
}

// Garde à l'exécution (relecture R420-02) : un contrôle verif-*.mjs qui importe ce chargeur voit chaque migration-*.sql qu'il lit noté ; à
// la sortie, s'il en a lu au moins une, il doit les avoir toutes lues, de la 17 à la dernière du dépôt, sinon il échoue (code 1). Un filtre,
// une coupe de la liste ou une liste écrite à la main ne passent donc plus, quelle que soit leur écriture. GESTION_MAX (verif-sauvegarde,
// essai à la main) l'éteint.
// Section d'un contrôle qui vérifie exprès une base défaite : un retour, un rejeu hors de l'ordre. Elle se déclare juste avant le premier
// retour ou rejeu, avec sa raison et le nombre exact de vérifications qu'elle fait sur cette base (voir la garde d'ordre plus bas). Tout le
// reste se vérifie sur la base d'aujourd'hui. Un nombre qui change fait échouer : une vérification ne s'y glisse pas sans être vue.
const sections = [];
export function horsEtatFinal(raison, nombre) {
  if (typeof raison !== "string" || raison.trim().length < 15 || !Number.isInteger(nombre) || nombre < 1) throw new Error("horsEtatFinal : une raison écrite et le nombre de vérifications de la section");
  sections.push({ raison, nombre, faites: 0 });
}

const lance = path.basename(process.argv[1] || "");
// La lecture d'origine, pour ce que le chargeur lit lui-même : passées par la lecture surveillée, toutes les migrations paraîtraient lues par le contrôle, et un contrôle
// qui en saute une sortait vert (RG-01, 03.12.2026).
const lireSansNoter = fs.readFileSync;
if (/^verif-.*\.mjs$/.test(lance) && lance !== "verif-migrations.mjs" && !process.env.GESTION_MAX) {
  const lues = new Map();
  const lire = fs.readFileSync;
  fs.readFileSync = function (f, ...reste) {
    const nom = typeof f === "string" ? path.basename(f) : f instanceof URL ? path.basename(f.pathname) : "";
    if (MOTIF.test(nom)) lues.set(nom, path.dirname(typeof f === "string" ? path.resolve(f) : f.pathname) + path.sep);
    return lire.call(this, f, ...reste);
  };
  syncBuiltinESMExports();
  process.on("exit", (code) => {
    if (!lues.size || code !== 0) return;
    const dossiers = [...new Set(lues.values())];
    const manquent = dossiers.flatMap((d) => migrations(d).filter((m) => !lues.has(m)));
    if (manquent.length) {
      console.log(`  ECHEC: ${lance} n'a pas lu ${manquent.length} migration(s) du dépôt : ${manquent.slice(0, 8).join(", ")}${manquent.length > 8 ? "…" : ""} (chargeur partagé, garde R420-02)`);
      process.exitCode = 1;
    }
  });
}

// Garde d'ordre (02.12.2026) : lire toutes les migrations ne prouve pas qu'on vérifie leur résultat. Cinq contrôles verts rejouaient une
// ancienne migration après les autres, qui défaisait une plus récente, puis vérifiaient cette base-là (verif-banque sans la 216,
// verif-whatsapp-droits sans la garde d'option de la 162). La garde suit, base par base, les migrations et les retours vraiment exécutés.
// Avant un retour, ou le rejeu d'une migration quand une plus récente est en place, elle garde l'empreinte du schéma ; la base est « défaite »
// tant que son empreinte n'est pas redevenue celle-là. Une vérification (ligne « ok » ou « ECHEC ») faite après une requête sur une base
// défaite fait échouer le contrôle, hors d'une section déclarée par horsEtatFinal. Un rejeu sans effet et un rejeu à sa place ne comptent pas.
// GARDE_DETAIL=1 : écrit chaque vérification faite sur une base défaite, avec la ligne du retour ou du rejeu.
async function classePGlite() {
  for (let d = path.dirname(fs.realpathSync(process.argv[1])); ; d = path.dirname(d)) {
    const paquet = path.join(d, "node_modules", "@electric-sql", "pglite");
    if (fs.existsSync(path.join(paquet, "package.json"))) return (await import(pathToFileURL(path.join(fs.realpathSync(paquet), "dist", "index.js")).href)).PGlite;
    if (d === path.dirname(d)) return null;
  }
}
if (/^verif-.*\.mjs$/.test(lance) && lance !== "verif-migrations.mjs" && !process.env.GESTION_MAX) {
  const PGlite = await classePGlite();
  if (PGlite) {
    const W = process.env.GESTION_SQL || "./";
    const nettoyer = (t) => t.replace("create extension if not exists pgcrypto;", "").trim();
    const textes = new Map();
    for (const n of fs.existsSync(W) ? fs.readdirSync(W) : []) if (/^(migration|retour)-\d+-.*\.sql$/.test(n)) textes.set(nettoyer(lireSansNoter(W + n, "utf8")), n);
    // Les fichiers joués par une instruction : un fichier entier, ou plusieurs mis bout à bout.
    const fichiersDe = (sql) => {
      const t = nettoyer(String(sql));
      if (textes.has(t)) return [textes.get(t)];
      if (t.length < 400) return [];
      return [...textes].map(([x, n]) => [t.indexOf(x), n]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]).map(([, n]) => n);
    };
    const { exec, query, close } = PGlite.prototype;
    const bases = new Map();
    // Une base fermée sort de la liste, sinon sa mémoire (plus de cent mégaoctets) n'est jamais rendue : un contrôle qui en ouvre une centaine a tué la machine de la CI
    // (R451-B42, 03.12.2026). Son état reste jusqu'à la vérification suivante, qui peut encore parler d'elle.
    const fermees = new Set();
    const etat = (db) => { if (!bases.has(db)) bases.set(db, { enPlace: new Set(), vues: new Set(), reference: null, douteuse: false, defaite: false, cause: "", touchee: false }); return bases.get(db); };
    const photo = async (db) => JSON.stringify(Object.entries(await empreinte({ query: (...a) => query.apply(db, a) }, { donnees: false })).sort());
    // La base est-elle redevenue celle d'avant le retour ou le rejeu ? Regardé au premier usage suivant, une seule fois par série.
    const regarder = async (db, e) => {
      if (!e.douteuse) return;
      let p;
      try { p = await photo(db); } catch { return; }
      e.douteuse = false;
      e.defaite = p !== e.reference;
      if (!e.defaite) e.reference = null;
    };
    const ligne = () => (new Error().stack.split("\n").find((l) => l.includes(lance)) || "").match(/:(\d+):\d+\)?$/)?.[1] || "?";
    PGlite.prototype.exec = async function (sql, ...reste) {
      const ou = ligne(), e = etat(this), fichiers = fichiersDe(sql);
      if (!fichiers.length) {
        if (!/^\s*(rollback|commit)\b/i.test(String(sql))) await regarder(this, e);
        e.touchee = true;
        const r = await exec.call(this, sql, ...reste);
        // Le contrôle a pu remettre lui-même la base en état (une définition reposée à la main) : elle est regardée de nouveau.
        if (e.reference && /\b(create|drop|alter|grant|revoke)\b/i.test(String(sql))) e.douteuse = true;
        return r;
      }
      const max = Math.max(0, ...e.enPlace);
      const defait = fichiers.filter((f) => f.startsWith("retour-") || (e.vues.has(numero(f)) && numero(f) < max));
      if (defait.length || fichiers.some((f) => !e.vues.has(numero(f)))) await regarder(this, e);
      if (defait.length && !e.reference) { e.reference = await photo(this).catch(() => "illisible"); e.cause = `${defait[0]}, ligne ${ou}`; }
      if (e.reference) e.douteuse = true;
      const r = await exec.call(this, sql, ...reste);
      for (const f of fichiers) { const n = numero(f); if (f.startsWith("retour-")) e.enPlace.delete(n); else { e.enPlace.add(n); e.vues.add(n); } }
      return r;
    };
    PGlite.prototype.query = async function (...a) {
      const e = etat(this);
      await regarder(this, e);
      e.touchee = true;
      return query.apply(this, a);
    };
    PGlite.prototype.close = async function (...a) {
      const e = bases.get(this);
      bases.delete(this);
      if (e && e.touchee && e.defaite) fermees.add(e);
      return close.apply(this, a);
    };
    const horsSection = [];
    const ecrire = console.log;
    console.log = (...a) => {
      ecrire(...a);
      if (typeof a[0] !== "string" || !/^\s*(ok|ECHEC)\b/.test(a[0])) return;
      const fautive = [...bases.values(), ...fermees].find((e) => e.touchee && e.defaite);
      for (const e of bases.values()) e.touchee = false;
      fermees.clear();
      if (!fautive) return;
      const s = sections.at(-1);
      if (s) s.faites++; else horsSection.push(`« ${a.join(" ").replace(/^\s*(ok|ECHEC)\s*:?\s*/, "").slice(0, 90)} » (${fautive.cause})`);
      if (process.env.GARDE_DETAIL) ecrire(`  DÉFAITE [${fautive.cause}]${s ? " [section : " + s.raison + "]" : ""}`);
    };
    process.on("exit", (code) => {
      const fautes = sections.filter((s) => s.faites !== s.nombre).map((s) => `section « ${s.raison} » : ${s.nombre} vérification(s) déclarée(s) sur une base défaite, ${s.faites} faite(s)`);
      if (horsSection.length) fautes.push(`${horsSection.length} vérification(s) sur une base où une migration est défaite, la première : ${horsSection[0]}. Rejouer la migration à sa place (avecRejeu), vérifier avant le retour, ou déclarer la section (horsEtatFinal)`);
      for (const f of fautes) ecrire(`  ECHEC: garde d'ordre, ${lance} : ${f}`);
      if (fautes.length && code === 0) process.exitCode = 1;
    });
  }
}

// Lancé seul : vérifie la liste.
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/verif-migrations.mjs")) {
  const W = process.env.GESTION_SQL || "./";
  let echecs = 0;
  const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
  let liste = [];
  try { liste = migrations(W); ok(true, "noms au bon format, aucun numéro en double"); } catch (e) { ok(false, e.message); }
  if (liste.length) {
    ok(numero(liste[0]) === PREMIERE, `la première jouée est la ${PREMIERE} (${liste[0]})`);
    ok(liste.at(-1) === derniere(W), `la dernière du dépôt est jouée (${derniere(W)})`);
    ok(liste.every((n, i) => i === 0 || numero(n) > numero(liste[i - 1])), "ordre strictement croissant des numéros");
    console.log(`== ${liste.length} migrations, de ${liste[0]} à ${liste.at(-1)} ; exclues : ${Object.keys(EXCLUES).length} ==`);
  }
  if (echecs) { console.log(`${echecs} échec(s)`); process.exit(1); }
  console.log("Chargeur des migrations : rien à signaler.");
}
