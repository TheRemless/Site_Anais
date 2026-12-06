// Sauvegarde automatique de la base de Gestion : export logique en JSON, chiffrement, rotation, script de restauration.
// Aucune dépendance : Node seul. Les fonctions qui touchent la base reçoivent `requete(sql) -> lignes`, branchée sur `supabase db query --read-only`
// en production (une lecture, jamais une écriture) et sur PGlite dans les contrôles (docs/gestion/verif-sauvegarde-archive.mjs).
import crypto from "node:crypto";
import zlib from "node:zlib";

const MAGIC = Buffer.from("GSB1");
const ident = (s) => `"${String(s).replaceAll('"', '""')}"`;
const sha256 = (texte) => crypto.createHash("sha256").update(texte).digest("hex");

// ---- Chiffrement : AES-256-GCM (authentifié : un fichier modifié est refusé), clé dérivée de la phrase par scrypt -----------------------------------------
// Format : « GSB1 » + sel (16) + vecteur (12) + étiquette (16) + contenu chiffré.
const cle = (phrase, sel) => crypto.scryptSync(String(phrase), sel, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });

export function chiffrer(contenu, phrase) {
  const sel = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", cle(phrase, sel), iv);
  const chiffre = Buffer.concat([c.update(contenu), c.final()]);
  return Buffer.concat([MAGIC, sel, iv, c.getAuthTag(), chiffre]);
}

export function dechiffrer(fichier, phrase) {
  if (!Buffer.isBuffer(fichier) || fichier.length < 48 || !fichier.subarray(0, 4).equals(MAGIC)) throw new Error("Ce fichier n'a pas le format d'une sauvegarde Gestion.");
  const sel = fichier.subarray(4, 20);
  const iv = fichier.subarray(20, 32);
  const etiquette = fichier.subarray(32, 48);
  const d = crypto.createDecipheriv("aes-256-gcm", cle(phrase, sel), iv);
  d.setAuthTag(etiquette);
  try {
    return Buffer.concat([d.update(fichier.subarray(48)), d.final()]);
  } catch {
    throw new Error("Phrase de chiffrement incorrecte, ou fichier modifié ou abîmé.");
  }
}

export const serialiser = (sauvegarde) => zlib.gzipSync(Buffer.from(JSON.stringify(sauvegarde)), { level: 9 });
export const deserialiser = (octets) => JSON.parse(zlib.gunzipSync(octets).toString("utf8"));

// ---- Noms et rotation -------------------------------------------------------------------------------------------------------------------------------
export const nomSauvegarde = (jour) => `gestion-${jour}.gsb`;
export const dateDuNom = (nom) => (/^gestion-(\d{4}-\d{2}-\d{2})\.gsb$/.exec(nom) || [])[1] || null;

// 30 sauvegardes quotidiennes (les 30 fichiers les plus récents, même s'il manque des jours : Mac éteint) et 12 mensuelles (la plus ancienne de chacun des 12 derniers
// mois). Un fichier qui n'a pas le format d'une sauvegarde n'est jamais proposé à la suppression.
export function retention(noms, aujourdhui, { quotidiennes = 30, mensuelles = 12 } = {}) {
  const valides = noms.filter((n) => dateDuNom(n) && dateDuNom(n) <= aujourdhui).sort((a, b) => dateDuNom(a).localeCompare(dateDuNom(b)));
  const garder = new Set(valides.slice(-quotidiennes));
  const mois = [...new Set(valides.map((n) => dateDuNom(n).slice(0, 7)))].slice(-mensuelles);
  for (const m of mois) garder.add(valides.find((n) => dateDuNom(n).startsWith(m)));
  // Les fichiers datés d'après aujourd'hui (horloge déréglée) ne sont jamais supprimés non plus.
  for (const n of noms) if (dateDuNom(n) && dateDuNom(n) > aujourdhui) garder.add(n);
  return { garder: [...garder].sort(), supprimer: noms.filter((n) => dateDuNom(n) && !garder.has(n)).sort() };
}

// ---- Export ------------------------------------------------------------------------------------------------------------------------------------------
// Tables sauvegardées : tout `public`, les comptes (`auth.users` et `auth.identities`, mots de passe hachés compris : la sauvegarde est chiffrée) et la liste des dossiers
// de fichiers (`storage.buckets`, `storage.objects` : les fichiers eux-mêmes ne sont pas dans la base).
// Le journal d'usage (migrations 275 à 277) n'est JAMAIS sauvegardé : la personne peut l'effacer ou l'éteindre à tout moment, et un journal effacé ne doit pas
// revenir d'une sauvegarde de 30 jours. Sa structure reste dans la photo du schéma (la restauration ne la prend pas pour une table « plus récente »), ses lignes
// sont vidées avec les tables dont elles dépendent (truncate … cascade) : une base restaurée repart d'un journal vide.
// L'accord (usage_accords) non plus (relecture de l'assemblage) : restaurer une copie d'avant « Éteindre » rallumerait le journal d'une personne qui l'a refusé.
// Vidé avec les profils, il repart éteint pour tous : chacun le rallume s'il le veut.
export const NON_SAUVEGARDEES = ["usage_evenements", "usage_taches", "usage_assistant", "usage_paquets", "usage_pauses", "usage_accords"];
const SQL_TABLES = `select table_schema, table_name from information_schema.tables where table_type = 'BASE TABLE' and (table_schema = 'public' or (table_schema = 'auth' and table_name in ('users', 'identities')) or (table_schema = 'storage' and table_name in ('buckets', 'objects'))) order by 1, 2`;

const json = (valeur) => (typeof valeur === "string" ? JSON.parse(valeur) : valeur);
async function agreger(requete, sql) {
  const lignes = await requete(`select coalesce(json_agg(t), '[]'::json) as donnees from (${sql}) t`);
  return json(lignes[0].donnees) || [];
}

export async function exporter(requete, { projet = "", maintenant = new Date() } = {}) {
  const toutes = await requete(SQL_TABLES);
  const liste = toutes.filter((x) => !(x.table_schema === "public" && NON_SAUVEGARDEES.includes(x.table_name)));
  const tables = {};
  const manifest = { version: 1, projet, date: maintenant.toISOString(), tables: {}, total_lignes: 0, fichiers_joints: 0 };
  for (const { table_schema: s, table_name: t } of liste) {
    const lignes = await agreger(requete, `select * from ${ident(s)}.${ident(t)}`);
    tables[`${s}.${t}`] = lignes;
    manifest.tables[`${s}.${t}`] = { lignes: lignes.length, sha256: sha256(JSON.stringify(lignes)) };
    manifest.total_lignes += lignes.length;
  }
  manifest.fichiers_joints = (tables["storage.objects"] || []).length;
  const noms = toutes.map((x) => `'${x.table_schema}.${x.table_name}'`).join(", ") || "''";
  const schema = {
    colonnes: await agreger(requete, `select table_schema, table_name, column_name, data_type, udt_name, is_nullable, column_default, is_identity from information_schema.columns where table_schema || '.' || table_name in (${noms}) order by table_schema, table_name, ordinal_position`),
    contraintes: await agreger(requete, `select conrelid::regclass::text as table_name, conname, pg_get_constraintdef(oid) as definition from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`),
    index: await agreger(requete, `select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2`),
    fonctions: await agreger(requete, `select p.proname, pg_get_functiondef(p.oid) as definition from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' order by 1`),
    declencheurs: await agreger(requete, `select tgrelid::regclass::text as table_name, tgname, pg_get_triggerdef(oid) as definition from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace) order by 1, 2`),
    politiques: await agreger(requete, `select schemaname, tablename, policyname, cmd, roles::text as roles, qual, with_check from pg_policies where schemaname in ('public', 'storage') order by 1, 2, 3`),
  };
  return { manifest, tables, schema };
}

// Relit une sauvegarde : le contenu de chaque table correspond au manifeste (même nombre de lignes, même empreinte).
export function verifier(sauvegarde) {
  const problemes = [];
  const m = sauvegarde && sauvegarde.manifest;
  if (!m || m.version !== 1 || !sauvegarde.tables) return ["manifeste absent ou d'une autre version"];
  for (const [nom, attendu] of Object.entries(m.tables)) {
    const lignes = sauvegarde.tables[nom];
    if (!Array.isArray(lignes)) problemes.push(`${nom} : table absente`);
    else if (lignes.length !== attendu.lignes) problemes.push(`${nom} : ${lignes.length} ligne(s) au lieu de ${attendu.lignes}`);
    else if (sha256(JSON.stringify(lignes)) !== attendu.sha256) problemes.push(`${nom} : empreinte différente`);
  }
  if (!m.tables["public.dossiers"]) problemes.push("la table des dossiers manque : ce n'est pas la base de Gestion");
  return problemes;
}

// ---- Restauration ---------------------------------------------------------------------------------------------------------------------------------------
// Script SQL qui recharge les données dans une base dont le schéma est déjà recréé (docs/gestion/sauvegarde/README.md) : il vide d'abord les tables de la sauvegarde. Les déclencheurs et les clés étrangères sont
// coupés pendant le chargement (session_replication_role = replica) : l'ordre des tables n'a pas d'importance et les résumés ne sont pas recalculés. Les colonnes
// d'identité reçoivent leurs valeurs d'origine, puis leur séquence est remise après la plus grande.
// Il s'exécute avec le rôle postgres de Supabase, qui n'est pas propriétaire de auth ni de storage : pas de « restart identity », qui l'exige pour les séquences atteintes
// en cascade. Les colonnes écrites sont lues dans la base qui reçoit, au moment de l'exécution (le fichier .gsb ne dit pas lesquelles sont calculées) : les colonnes
// calculées sont refaites par la base, un schéma public plus récent que la sauvegarde est refusé, une colonne remplie qui n'existe plus arrête tout.
// Les lignes d'une table partent par paquets : PostgreSQL refuse un jsonb de plus de 256 Mo (les fichiers de l'assistant pèsent jusqu'à 14 Mo par ligne).
// Une ligne plus grosse qu'un paquet part seule.
function paquets(lignes, taille) {
  const sortie = [];
  let paquet = [], poids = 0;
  for (const ligne of lignes) {
    const json = JSON.stringify(ligne);
    if (paquet.length && poids + json.length > taille) { sortie.push(paquet); paquet = []; poids = 0; }
    paquet.push(json);
    poids += json.length;
  }
  if (paquet.length) sortie.push(paquet);
  return sortie.map((p) => `[${p.join(",")}]`);
}

export function sqlDeRestauration(sauvegarde, { taillePaquet = 8 * 1024 * 1024 } = {}) {
  const tout = JSON.stringify(sauvegarde.tables);
  let alea;
  do alea = crypto.randomBytes(6).toString("hex"); while (tout.includes(alea));
  const donnees = `$gsb${alea}$`;
  const bloc = `$bloc${alea}$`;
  const texte = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const sortie = [
    `-- Restauration de la sauvegarde Gestion du ${sauvegarde.manifest.date}${sauvegarde.manifest.projet ? ` (projet ${sauvegarde.manifest.projet})` : ""}.`,
    "-- À exécuter APRÈS avoir recréé le schéma (voir README). Contient des données personnelles : ne pas conserver ce fichier.",
    "-- ATTENTION : ce script VIDE les tables de la sauvegarde avant de les recharger (le schéma recréé contient déjà des données de départ : entreprises, rôles).",
    "-- Ne l'exécutez que sur la base à reconstruire, jamais sur une base en service dont vous voulez garder le contenu.",
    // Sans cela, psql continue après une erreur et rend 0 : l'échec passerait pour une réussite.
    "\\set ON_ERROR_STOP on",
    "\\if :{?schema_different}",
    "\\else",
    "\\set schema_different non",
    "\\endif",
    "\\if :{?ecraser}",
    "\\else",
    "\\set ecraser non",
    "\\endif",
    "begin;",
    "set local session_replication_role = replica;",
    "set local gestion.ecraser = :'ecraser';",
    "set local gestion.schema_different = :'schema_different';",
    // Une base qui a déjà des comptes ou des organisations est peut-être en service : refus, sauf demande explicite (-v ecraser=oui).
    `do ${bloc}
declare
  occupee boolean := false;
begin
  if current_setting('gestion.ecraser') = 'oui' then
    return;
  end if;
  if to_regclass('auth.users') is not null then
    execute 'select exists (select 1 from auth.users)' into occupee;
  end if;
  if not occupee and to_regclass('public.organisations') is not null then
    execute 'select exists (select 1 from public.organisations)' into occupee;
  end if;
  if occupee then
    raise exception 'Cette base contient déjà des comptes ou des organisations : rien n''est écrit. La restauration remplace tout son contenu ; si c''est bien voulu, relancez psql avec -v ecraser=oui.';
  end if;
end
${bloc};`,
    `truncate table ${Object.keys(sauvegarde.tables).map((n) => n.split(".").map(ident).join(".")).join(", ")} cascade;`,
  ];
  // Le schéma de la base ne doit rien avoir de plus que la photo prise avec la sauvegarde : les reprises de données d'une migration passée sur la base vide
  // seraient écrasées par le chargement, sans message. Seul public est comparé : Supabase fait évoluer auth et storage lui-même.
  const photo = sauvegarde.schema;
  if (photo?.colonnes?.length) {
    const connu = { colonnes: {}, fonctions: photo.fonctions ? Object.fromEntries(photo.fonctions.map((f) => [f.proname, true])) : null };
    for (const c of photo.colonnes) if (c.table_schema === "public") (connu.colonnes[c.table_name] ||= {})[c.column_name] = true;
    sortie.push(`do ${bloc}
declare
  p jsonb := ${donnees}${JSON.stringify(connu)}${donnees}::jsonb;
  ecarts text;
begin
  if current_setting('gestion.schema_different') = 'oui' then
    return;
  end if;
  select string_agg(e, ', ' order by e) into ecarts from (
    select 'table ' || c.relname as e from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not (p -> 'colonnes') ? c.relname::text
    union all
    select 'colonne ' || c.relname || '.' || a.attname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and (p -> 'colonnes') ? c.relname::text and not (p -> 'colonnes' -> c.relname::text) ? a.attname::text
    union all
    select distinct 'fonction ' || f.proname from pg_proc f
      where jsonb_typeof(p -> 'fonctions') = 'object' and f.pronamespace = 'public'::regnamespace and f.prokind = 'f' and not (p -> 'fonctions') ? f.proname::text
        and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = f.oid and d.deptype = 'e')
  ) x;
  if ecarts is not null then
    raise exception 'Le schéma de la base est plus récent que la sauvegarde, rien n''est écrit. En plus dans la base : %. Recréez le schéma au commit de la date de la sauvegarde (README). Après vérification seulement : -v schema_different=oui.', ecarts;
  end if;
end
${bloc};`);
  }
  for (const [nom, lignes] of Object.entries(sauvegarde.tables)) {
    const table = nom.split(".").map(ident).join(".");
    const colonnes = `from pg_attribute a where a.attrelid = ${texte(table)}::regclass and a.attnum > 0 and not a.attisdropped`;
    for (const paquet of paquets(lignes, taillePaquet)) sortie.push(`do ${bloc}
declare
  d jsonb := ${donnees}${paquet}${donnees}::jsonb;
  ecrites text;
  lues text;
  absentes text;
begin
  select string_agg(k, ', ' order by k) into absentes from jsonb_object_keys(d -> 0) k
    where not exists (select 1 ${colonnes} and a.attname = k) and exists (select 1 from jsonb_array_elements(d) l where l -> k <> 'null'::jsonb);
  if absentes is not null then
    raise exception 'colonne(s) de la sauvegarde absente(s) de la table % : %. Recréez le schéma au commit de la date de la sauvegarde puis recommencez.', ${texte(nom)}, absentes;
  end if;
  -- Dans le fichier, la valeur JSON « null » et l'absence de valeur s'écrivent pareil. Une colonne json obligatoire ne pouvait contenir que la première.
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum),
      string_agg(case when a.attnotnull and a.atttypid in ('json'::regtype, 'jsonb'::regtype) then format('coalesce(%I, ''null'')', a.attname) else quote_ident(a.attname) end, ', ' order by a.attnum)
    into ecrites, lues ${colonnes} and a.attgenerated = '' and (d -> 0) ? a.attname::text;
  execute format('insert into %s (%s) overriding system value select %s from jsonb_populate_recordset(null::%s, $1)', ${texte(table)}, ecrites, lues, ${texte(table)}) using d;
end
${bloc};`);
  }
  for (const c of (sauvegarde.schema && sauvegarde.schema.colonnes) || []) {
    if ((c.is_identity === "YES" || String(c.column_default || "").startsWith("nextval(")) && (sauvegarde.tables[`${c.table_schema}.${c.table_name}`] || []).length) {
      sortie.push(`select setval(pg_get_serial_sequence('${ident(c.table_schema)}.${ident(c.table_name)}', '${c.column_name}'), coalesce((select max(${ident(c.column_name)}) from ${ident(c.table_schema)}.${ident(c.table_name)}), 1));`);
    }
  }
  // Avant de valider : chaque table contient autant de lignes que le manifeste en annonce, sinon tout est annulé.
  const attendues = Object.entries(sauvegarde.tables).map(([nom, lignes]) => ({ nom, t: nom.split(".").map(ident).join("."), n: sauvegarde.manifest.tables?.[nom]?.lignes ?? lignes.length }));
  sortie.push(`do ${bloc}
declare
  a record;
  n bigint;
begin
  for a in select * from jsonb_to_recordset(${donnees}${JSON.stringify(attendues)}${donnees}::jsonb) as x(nom text, t text, n bigint) loop
    execute format('select count(*) from %s', a.t) into n;
    if n <> a.n then
      raise exception 'table % : % ligne(s) après chargement au lieu de %. Rien n''est écrit.', a.nom, n, a.n;
    end if;
  end loop;
end
${bloc};`);
  const total = attendues.reduce((somme, a) => somme + a.n, 0);
  sortie.push("commit;", `\\echo 'Restauration terminée : ${total} lignes dans ${attendues.length} tables, comptées et conformes.'`, "");
  return sortie.join("\n");
}

// Réponse de `supabase db query -o json` : la CLI peut écrire plusieurs objets JSON à la suite (un en-tête « target », un avertissement,
// la réponse avec `rows`), ou du texte autour. On découpe chaque objet de premier niveau en suivant les chaînes et les échappements,
// on rend les lignes du premier objet qui a `rows`, et on remonte le message d'un objet d'erreur s'il n'y en a aucun.
// Lancée hors d'un agent (la tâche launchd), la même CLI écrit les lignes en simple tableau, sans `rows` ni avertissement : un tableau de
// premier niveau est alors la réponse (constaté le 13.11.2026, toutes les sauvegardes horaires échouaient).
export function lignesDeLaReponse(sortie) {
  const objets = [];
  let profondeur = 0, debut = -1, enChaine = false, echappe = false;
  for (let i = 0; i < sortie.length; i++) {
    const c = sortie[i];
    if (enChaine) {
      if (echappe) echappe = false;
      else if (c === "\\") echappe = true;
      else if (c === '"') enChaine = false;
      continue;
    }
    if (c === '"' && profondeur > 0) enChaine = true;
    else if (c === "{" || c === "[") { if (profondeur === 0) debut = i; profondeur++; }
    else if ((c === "}" || c === "]") && profondeur > 0) {
      profondeur--;
      if (profondeur === 0) { try { objets.push(JSON.parse(sortie.slice(debut, i + 1))); } catch { /* texte entre accolades : ignoré */ } }
    }
  }
  const reponse = objets.find((o) => o && Array.isArray(o.rows));
  if (reponse) return reponse.rows;
  const tableau = objets.find((o) => Array.isArray(o));
  if (tableau) return tableau;
  const erreur = objets.find((o) => o && (o._tag === "Error" || o.error));
  throw new Error(erreur ? `supabase db query : ${(erreur.error && erreur.error.message) || JSON.stringify(erreur).slice(0, 300)}` : "réponse inattendue de supabase db query");
}

