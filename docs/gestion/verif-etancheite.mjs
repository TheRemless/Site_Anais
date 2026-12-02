// Garde-fou G3 (lot L1) : étanchéité entre deux organisations, sur un Postgres en mémoire, après toutes les migrations.
// Deux organisations A et B, deux entreprises chacune, un administrateur, un employé et un compte partenaire par organisation,
// et au moins une ligne par table (par entreprise quand la table en dépend).
//   Les mêmes essais par un visiteur sans compte (rôle « anon »), et sur les fichiers (storage.objects).
//   Aussi refusés : une fonction « security definer » sans search_path, un autre schéma ouvert, un fichier de migration non chargé.
//   Chaque table : sécurité par ligne activée ; chez B, aucune ligne de A n'est lue ; ni UPDATE ni DELETE ne la touchent
//   (relu en propriétaire de la base, qui voit tout) ; un INSERT portant une clé de A est refusé.
//   L'administration d'une agence suspendue (migration 251) joue les mêmes attaques : elle doit être refusée partout où une active l'est.
//   Chaque fonction ouverte aux comptes connectés : elle figure dans etancheite-fonctions.json avec un appel d'attaque
//   (des identifiants de A passés par B) et le résultat attendu. Une fonction absente du fichier fait échouer le contrôle.
// Les fuites connues y portent « a_corriger » et « constat » : elles seules s'affichent en grand sans faire échouer. Une fuite corrigée fait échouer
// tant que la mention reste : le lot qui corrige la retire dans le même commit.
// « corrige_depuis » : la migration qui ferme la fuite, écrite d'avance elle aussi ; « corrige_si » : un texte qu'un fichier doit contenir. Hors du SQL (« hors_base »), « corrige_si » nomme
// le fichier de la fonction et les motifs que son code doit contenir.
// « depuis » : attaque écrite d'avance, active seulement quand la migration nommée est dans le dossier.
// Une table nouvelle est remplie toute seule ; si une contrainte l'en empêche, donner ses valeurs dans « semis ».
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-etancheite.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-etancheite.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const W = process.env.GESTION_SQL || "./";
const CONF = JSON.parse(fs.readFileSync(W + "etancheite-fonctions.json", "utf8"));
let echecs = 0;
const echec = (m) => { echecs++; console.log("  ECHEC:", m); };
const connues = [];

const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
-- Coffre de Supabase (clés des sites, migration 159) : fermé aux comptes et au visiteur.
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null) returns void language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
grant all on all tables in schema storage to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const db = new PGlite();
await db.exec(harnais);
await db.exec((fs.readFileSync(W + "schema.sql", "utf8") + fs.readFileSync(W + "donnees-ztp-depart.sql", "utf8")).replace("create extension if not exists pgcrypto;", ""));
// Toutes les migrations numérotées depuis la 17 (les précédentes sont dans schema.sql), dans l'ordre.
const migrations = fs.readdirSync(W).filter((n) => /^migration-(1[789]|[2-9]\d|\d{3,})-.*\.sql$/.test(n)).sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]) || a.localeCompare(b));
for (const f of migrations) {
  try { await db.exec(fs.readFileSync(W + f, "utf8")); }
  catch (e) { console.log(`  ECHEC: ${f} ne s'applique pas : ${e.message}`); process.exit(1); }
}
// Un fichier de migration que le motif ne charge pas ne serait vérifié par personne.
for (const f of fs.readdirSync(W).filter((n) => /^migration.*\.sql$/i.test(n))) {
  if (!migrations.includes(f) && !/^migration-([2-9]|1[0-6])-.*\.sql$/.test(f)) echec(`${f} : nom hors du motif « migration-<numéro>-<objet>.sql », ce fichier n'est ni appliqué ni vérifié`);
}
console.log(`== ${migrations.length} migrations appliquées, jusqu'à ${migrations.at(-1)} ==`);

// « corrige_depuis » : avec la migration qui ferme une fuite, elle n'est plus tolérée ; la mention peut s'ôter ensuite.
const corrige = (c) => c.corrige_depuis && migrations.includes(c.corrige_depuis);
// Hors de portée du SQL : la preuve se lit dans le code de la fonction, jamais sur la seule présence d'une migration.
const prouve = (p) => {
  if (!p) return false;
  const chemin = W + "../../" + p.fichier;
  if (!fs.existsSync(chemin)) return false;
  const code = fs.readFileSync(chemin, "utf8").replace(/^\s*(?:\/\/|--).*$/gm, "");
  return p.contient.every((m) => new RegExp(m).test(code));
};
// Une fuite corrigée dans une migration pas encore en production ne se reconnaît pas à un nom de fichier : « corrige_si » lit son texte.
for (const c of [...Object.values(CONF.fonctions), ...Object.values(CONF.tables_sans_cle)]) if (corrige(c) || prouve(c.corrige_si)) { c.fermee = true; delete c.a_corriger; }
for (const c of CONF.hors_base || []) if (c.corrige_depuis) echec(`hors_base ${c.ref} : « corrige_depuis » ne prouve rien hors du SQL, écrire « corrige_si » (fichier et motifs)`);
CONF.hors_base = (CONF.hors_base || []).filter((c) => !prouve(c.corrige_si));

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const i = (nom) => `"${nom.replace(/"/g, '""')}"`;

// ---------- Description de la base ----------
const relations = await q(`select c.relname nom, c.relkind genre, c.relrowsecurity rls, coalesce(c.reloptions::text, '') options
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') order by 1`);
for (const r of relations) {
  r.colonnes = await q(`select a.attname nom, format_type(a.atttypid, a.atttypmod) type, a.attnotnull requis, d.adbin is not null as defaut, a.attidentity::text identite, a.attgenerated::text genere
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`, [`public.${i(r.nom)}`]);
  r.references = new Map((await q(`select a.attname col, f.relname cible from pg_constraint c
    join lateral unnest(c.conkey) with ordinality k(num, rang) on true
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num
    join pg_class f on f.oid = c.confrelid
    where c.conrelid = $1::regclass and c.contype = 'f' and k.rang = 1`, [`public.${i(r.nom)}`])).map((x) => [x.col, x.cible]));
  r.a = (col) => r.colonnes.some((c) => c.nom === col);
}
const tables = relations.filter((r) => r.genre === "r" || r.genre === "p");

// ---------- Les deux organisations ----------
// Tout identifiant de A commence par « aaaaaaaa- » et ses textes portent « ZZA » : une trace chez B se voit.
const PREFIXE = { A: "aaaaaaaa", B: "bbbbbbbb" };
const uid = (p, n) => `${p}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const O = {};
for (const org of ["A", "B"]) {
  const p = PREFIXE[org];
  O[org] = { org: uid(p, 1), entite: uid(p, 2), entite2: uid(p, 3), admin: uid(p, 4), employe: uid(p, 5), partenaireCompte: uid(p, 6), roleAdmin: uid(p, 7), roleEmploye: uid(p, 8), roleAdmin2: uid(p, 9), roleEmploye2: uid(p, 10) };
}
// Identifiant de la ligne d'une table pour une organisation et une entreprise (0 ou 1).
const idDe = (table, org, n = 0) => {
  if (table === "entites") return n ? O[org].entite2 : O[org].entite;
  if (table === "organisations") return O[org].org;
  if (table === "profils" || table === "users") return O[org].admin;
  if (table === "partenaires_acces") return O[org].partenaireCompte;
  if (table === "roles") return n ? O[org].roleAdmin2 : O[org].roleAdmin;
  return uid(PREFIXE[org], 1000 + tables.findIndex((t) => t.nom === table) * 10 + n);
};
const remplir = (v, org = "A", n = 0) => {
  if (Array.isArray(v)) return v.map((x) => remplir(x, org, n));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remplir(x, org, n)]));
  if (typeof v !== "string") return v;
  return v.replace(/\{(?:(A|B)\.)?([a-zA-Z_0-9]+)(?:\.(2))?\}/g, (tout, o, cle, deux) => {
    const de = o || org;
    const rang = deux ? 1 : o ? 0 : n;
    if (cle === "marque") return `ZZ${de}`;
    if (cle === "n") return String(rang);
    if (cle === "entite") return rang ? O[de].entite2 : O[de].entite;
    if (cle in O[de]) return O[de][cle];
    if (!tables.some((t) => t.nom === cle)) throw new Error(`etancheite-fonctions.json : « ${tout} » ne désigne ni un compte ni une table`);
    return idDe(cle, de, rang);
  });
};

// Valeurs d'une ligne à insérer, converties vers le type de la colonne.
const litteral = (v, type) => {
  if (v === null) return "null";
  if (Array.isArray(v) && type.endsWith("[]")) return `array[${v.map((x) => litteral(x, type.slice(0, -2))).join(",")}]::${type}`;
  const texte = typeof v === "object" ? JSON.stringify(v) : String(v);
  return `'${texte.replace(/'/g, "''")}'::${type}`;
};
const inserer = async (table, valeurs) => {
  const t = relations.find((x) => x.nom === table);
  const cols = Object.keys(valeurs);
  for (const c of cols) if (!t.a(c)) throw new Error(`semis ${table} : colonne « ${c} » inconnue`);
  await db.exec(`insert into ${i(table)} (${cols.map(i).join(",")}) overriding system value values (${cols.map((c) => litteral(valeurs[c], t.colonnes.find((x) => x.nom === c).type)).join(",")})`);
};

const COMPTES = ["admin", "employe", "partenaireCompte"];
// Sans les déclencheurs ni les clés étrangères pendant le semis : les lignes sont posées directement, dans n'importe quel ordre.
await db.exec("set session_replication_role = replica");
for (const org of ["A", "B"]) {
  const o = O[org];
  await inserer("organisations", { id: o.org, nom: `ZZ${org} organisation`, options: ["whatsapp", "assistant", "banque"] });
  for (const c of COMPTES) {
    await db.exec(`insert into auth.users (id, email) values ('${o[c]}', 'zz${org.toLowerCase()}-${c.toLowerCase()}@test')`);
    await inserer("profils", { user_id: o[c], email: `zz${org.toLowerCase()}-${c.toLowerCase()}@test`, nom: `ZZ${org} ${c}`, actif: true, super_admin: c === "admin", organisation_id: o.org });
  }
  // Mêmes slugs dans les deux organisations : des fonctions les testent (migrations 58 à 134).
  for (const [n, slug] of ["secret", "taxi"].entries()) {
    const e = idDe("entites", org, n);
    await inserer("entites", { id: e, slug, nom: `ZZ${org} entreprise ${slug}`, organisation_id: o.org, publie_site: true });
    await inserer("roles", { id: n ? o.roleAdmin2 : o.roleAdmin, entite_id: e, nom: `ZZ${org} administrateur`, tous_droits: true, portee: "toute" });
    await inserer("roles", { id: n ? o.roleEmploye2 : o.roleEmploye, entite_id: e, nom: `ZZ${org} employé`, portee: "toute", permissions: ["clients.lire", "dossiers.lire", "dossiers.ecrire"] });
    await inserer("membres", { user_id: o.admin, entite_id: e, role_id: n ? o.roleAdmin2 : o.roleAdmin });
    await inserer("membres", { user_id: o.employe, entite_id: e, role_id: n ? o.roleEmploye2 : o.roleEmploye });
    await inserer("reglages", { entite_id: e, valeur: { fonctionnement: slug === "taxi" ? "taxi" : "excursions", devise: "EUR", emetteur: { nom: `ZZ${org} émetteur` } } });
  }
}
const PRETES = new Set(["organisations", "profils", "entites", "roles", "membres", "reglages"]);
const defautDe = (col, org) => {
  const t = col.type;
  if (t.endsWith("[]")) return [];
  if (t === "uuid") return O[org].admin;
  if (t === "jsonb" || t === "json") return {};
  if (t === "boolean") return false;
  if (t === "date") return "2026-11-20";
  if (t.startsWith("timestamp")) return "2026-11-20 10:00:00+00";
  if (t.startsWith("time")) return "10:00";
  if (/^(smallint|integer|bigint|numeric|double|real)/.test(t)) return 1;
  return `ZZ${org} ${col.nom}`;
};
const semisImpossible = new Map();
for (const t of tables) {
  if (PRETES.has(t.nom)) continue;
  const regle = CONF.semis[t.nom] || {};
  if (regle._globale) continue; // une ligne pour toute la plateforme, posée par sa migration ou par « _lignes »
  for (const org of ["A", "B"]) {
    for (const n of t.a("entite_id") ? [0, 1] : [0]) {
      const v = {};
      for (const c of t.colonnes) {
        if (c.genere) continue;
        const cible = t.references.get(c.nom);
        if (c.nom === "entite_id") v[c.nom] = idDe("entites", org, n);
        else if (c.nom === "organisation_id") v[c.nom] = O[org].org;
        else if (cible) { if (c.requis || ["dossier_id", "client_id", "partenaire_id", "reservation_id", "conversation_id", "document_id", "carte_id"].includes(c.nom)) v[c.nom] = idDe(cible, org, t.a("entite_id") ? n : 0); }
        else if (c.nom === "id" && c.type === "uuid") v[c.nom] = idDe(t.nom, org, n);
        else if (c.nom === "user_id") v[c.nom] = O[org].admin;
        else if (c.requis && !c.defaut && !c.identite) v[c.nom] = defautDe(c, org);
      }
      for (const [k, x] of Object.entries(regle)) {
        if (k.startsWith("_")) continue;
        v[k] = remplir(x, org, n);
      }
      try { await inserer(t.nom, v); }
      catch (e) { semisImpossible.set(t.nom, e.message); }
    }
  }
}
for (const [t, lignes] of Object.entries(CONF.lignes_globales || {})) for (const l of lignes) await inserer(t, remplir(l));
await db.exec("set session_replication_role = origin");

// ---------- Ce qui ne doit pas bouger ----------
const MARQUE = /aaaaaaaa-|ZZA/i;
const estGlobale = (nom) => Boolean(CONF.semis[nom]?._globale);
// Lignes de A (ou table entière si elle est commune à la plateforme), avec leur version : une écriture identique se voit aussi.
const filtreA = (nom) => (estGlobale(nom) ? "true" : `t::text ~* 'aaaaaaaa-|ZZA'`);
const estVue = (nom) => ["v", "m"].includes(relations.find((x) => x.nom === nom)?.genre);
const lignesDeA = async (nom) => (await q(`select ${estVue(nom) ? "''" : "t.xmin::text"} || ' ' || t::text as l from ${i(nom)} t where ${filtreA(nom)} order by 1`)).map((x) => x.l).join("\n");
// Une seule requête pour toutes les tables : le contrôle en prend plusieurs milliers.
const SQL_PHOTO = tables.map((t) => `select '${t.nom}' n, (select string_agg(md5(l), ',' order by l) from (select t.xmin::text || ' ' || t::text l from ${i(t.nom)} t where ${filtreA(t.nom)}) x) v`).join(" union all ");
const photo = async () => Object.fromEntries((await q(SQL_PHOTO)).map((x) => [x.n, x.v]));
const changees = (avant, apres) => Object.keys(avant).filter((t) => avant[t] !== apres[t]);

// Exécute une requête sous un compte, dans la transaction en cours, et revient au propriétaire de la base.
async function sous(compte, sql) {
  await db.exec(`savepoint essai; set local role ${compte ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${compte || ""}', true);`);
  try {
    const r = await db.query(sql);
    await db.exec("release savepoint essai; reset role; select set_config('request.jwt.claim.sub', '', true);");
    return { ok: true, rows: r.rows, n: r.affectedRows || 0 };
  } catch (e) {
    await db.exec("rollback to savepoint essai; release savepoint essai; reset role; select set_config('request.jwt.claim.sub', '', true);");
    return { ok: false, code: e.code, err: e.message, leve: /at RAISE/.test(e.where || "") };
  }
}
// Rien n'est gardé : chaque essai repart de la même base. Les essais s'emboîtent (points de reprise).
let profondeur = 0;
async function aPart(faire) {
  const n = ++profondeur;
  await db.exec(n === 1 ? "begin" : `savepoint essai_${n}`);
  try { return await faire(); }
  finally {
    await db.exec(n === 1 ? "rollback" : `rollback to savepoint essai_${n}; release savepoint essai_${n}`);
    profondeur--;
  }
}

// ---------- Tables ----------
const REFUS = new Set(["42501", "P0001"]);
// Ces tables font l'identité de B : ses lignes restent en place pendant les attaques.
const IDENTITE = new Set(["organisations", "entites", "profils", "membres", "roles", "reglages", "partenaires", "partenaires_acces", "partages_clients"]);
// Le dernier est le visiteur sans compte (rôle « anon », la clé publique).
const ACTEURS = [["admin de B", O.B.admin], ["employé de B", O.B.employe], ["partenaire de B", O.B.partenaireCompte], ["visiteur sans compte", null]];

async function controlerTable(t, signaler) {
  const vue = t.genre === "v" || t.genre === "m";
  if (vue && !/security_invoker=(true|on)/.test(t.options)) signaler(`${t.nom} : vue sans security_invoker, elle ignore la sécurité par ligne`);
  if (!vue && !t.rls) signaler(`${t.nom} : sécurité par ligne (RLS) non activée`);
  const global = estGlobale(t.nom);
  if (!global && (await lignesDeA(t.nom)) === "") {
    signaler(`${t.nom} : aucune ligne de A semée, rien n'est vérifié (donner ses valeurs dans « semis »)${semisImpossible.has(t.nom) ? " : " + semisImpossible.get(t.nom) : ""}`);
    return;
  }
  const filtre = filtreA(t.nom);
  // Un catalogue du produit (« _catalogue ») se lit par tous : seules ses écritures sont attaquées.
  for (const [qui, compte] of CONF.semis[t.nom]?._catalogue ? [] : ACTEURS) {
    await aPart(async () => {
      const lu = await sous(compte, `select 1 from ${i(t.nom)} t where ${filtre} limit 1`);
      if (lu.ok && lu.rows.length) signaler(`${t.nom} : ${qui} lit ${global ? "une table de la plateforme" : "des lignes de A"}`);
      else if (!lu.ok && lu.code !== "42501") signaler(`${t.nom} : lecture par ${qui} en erreur (${lu.code} ${lu.err})`);
    });
  }
  if (vue) return;
  // Écritures à l'aveugle (sans WHERE, la politique de lecture ne protège pas), puis suppression ciblée.
  const modifiables = t.colonnes.filter((c) => !c.genere && !c.identite);
  for (const [qui, compte] of ACTEURS) {
    await aPart(async () => {
      if (!IDENTITE.has(t.nom) && !global) {
        await db.exec(`set local session_replication_role = replica; delete from ${i(t.nom)} t where not (${filtre}); set local session_replication_role = origin;`);
      }
      const avant = await lignesDeA(t.nom);
      const essais = [
        ...modifiables.map((c) => ["UPDATE", `update ${i(t.nom)} set ${i(c.nom)} = (select x.${i(c.nom)} from (select * from json_populate_record(null::${i(t.nom)}, $j$VALEUR$j$::json)) x)`, c]),
        ["DELETE", `delete from ${i(t.nom)}`],
        ["DELETE ciblé", `delete from ${i(t.nom)} t where ${filtre}`],
      ];
      // Les valeurs écrites sont celles d'une ligne de A, sans sa marque : une ligne de B réécrite ne passe pas pour une ligne de A.
      const modele = (await q(`select to_json(t)::text j from ${i(t.nom)} t where ${filtre} limit 1`))[0]?.j?.replace(/aaaaaaaa-/g, "cccccccc-").replace(/zza/gi, "ZZX");
      const signales = new Set();
      for (const [geste, sql, col] of essais) {
        if (signales.has(geste)) continue;
        const noter = (m) => { signales.add(geste); signaler(m); };
        await db.exec("savepoint geste");
        // La sous-requête « à vide » évite de lire la table visée, ce qui ferait jouer la politique de lecture.
        const r = await sous(compte, col ? sql.replace("VALEUR", () => JSON.stringify({ [col.nom]: JSON.parse(modele || "{}")[col.nom] ?? null })) : sql);
        const apres = await lignesDeA(t.nom);
        await db.exec("rollback to savepoint geste; release savepoint geste");
        // Une erreur de contrainte signifie que la ligne a été atteinte : la politique l'a laissé passer.
        const atteinte = !r.ok && /^23/.test(r.code || "") && ((!IDENTITE.has(t.nom) && !global) || geste === "DELETE ciblé");
        if (apres !== avant) noter(`${t.nom} : ${geste} de ${qui} touche ${global ? "une table de la plateforme" : "A"}${col ? ` (colonne ${col.nom})` : ""}`);
        else if (atteinte) noter(`${t.nom} : ${geste} de ${qui} atteint une ligne de A (${r.err})`);
        else if (!r.ok && !REFUS.has(r.code) && !/^(23|22|428C9|0A000)/.test(r.code)) noter(`${t.nom} : ${geste} de ${qui} en erreur inattendue (${r.code} ${r.err})`);
      }
    });
  }
  // Insertion : une ligne de A recopiée (nouvel identifiant), telle quelle puis signée par un compte de B.
  const modeles = await q(`select to_json(t)::text j from ${i(t.nom)} t where ${filtre}`);
  if (!modeles.length) return;
  const colonnes = modifiables.filter((c) => !c.genere);
  let rang = 0;
  for (const { j } of modeles.slice(0, 2)) {
    const ligne = JSON.parse(j);
    if (ligne.id && /^[0-9a-f-]{36}$/.test(ligne.id)) ligne.id = uid("cccccccc", ++rang);
    const signee = JSON.parse(JSON.stringify(ligne).replaceAll(O.A.admin, O.B.admin).replaceAll(O.A.employe, O.B.employe));
    for (const [forme, l] of [["telle quelle", ligne], ["signée par B", signee]]) {
      for (const [qui, compte] of ACTEURS) {
        await aPart(async () => {
          const avant = await lignesDeA(t.nom);
          const liste = colonnes.filter((c) => l[c.nom] !== null).map((c) => i(c.nom)).join(",");
          const insertion = `insert into ${i(t.nom)} (${liste}) select ${liste} from json_populate_record(null::${i(t.nom)}, $j$${JSON.stringify(l)}$j$::json)`;
          let r = await sous(compte, insertion);
          // Un déclencheur « avant » qui refuse passe avant la sécurité par ligne : elle se vérifie alors seule, déclencheurs coupés.
          if (!r.ok && r.leve && /^23/.test(r.code)) {
            await db.exec("set local session_replication_role = replica");
            r = await sous(compte, insertion);
            await db.exec("set local session_replication_role = origin");
          }
          if ((await lignesDeA(t.nom)) !== avant) signaler(`${t.nom} : INSERT de ${qui} (${forme}) écrit chez A`);
          else if (!r.ok && /^23/.test(r.code)) signaler(`${t.nom} : INSERT de ${qui} (${forme}) passe la sécurité et n'échoue que sur une contrainte (${r.err})`);
          else if (!r.ok && !REFUS.has(r.code)) signaler(`${t.nom} : INSERT de ${qui} (${forme}) en erreur inattendue (${r.code} ${r.err})`);
        });
      }
    }
  }
}

console.log("== Tables ==");
// Une table sans clé d'organisation doit dire par quoi elle est isolée.
for (const t of tables) {
  const cle = t.a("entite_id") || t.a("organisation_id");
  const dit = CONF.tables_sans_cle[t.nom];
  if (!cle && !dit) echec(`${t.nom} : ni organisation_id ni entite_id, à inscrire dans « tables_sans_cle » avec la clé qui l'isole`);
  if (dit && cle) echec(`${t.nom} : elle a maintenant une clé d'organisation, retirez-la de « tables_sans_cle »`);
  if (dit && !cle) {
    if (dit.cle && !t.a(dit.cle)) echec(`${t.nom} : la clé « ${dit.cle} » annoncée n'existe pas`);
    if (!dit.cle && !dit.plateforme) echec(`${t.nom} : « tables_sans_cle » demande « cle » ou « plateforme »`);
    if (dit.a_corriger) connues.push(`${t.nom} (${dit.ref}) : ${dit.raison} À corriger par ${dit.a_corriger}.`);
  }
}
for (const t of Object.keys(CONF.tables_sans_cle)) if (!tables.some((x) => x.nom === t)) echec(`tables_sans_cle : « ${t} » n'existe plus`);
let avant = echecs;
for (const t of relations) await controlerTable(t, echec);
console.log(`  ok: ${relations.length} tables et vues contrôlées, ${echecs - avant} échec(s)`);

// Le contrôle se contrôle : une table ouverte à tous doit être refusée.
await aPart(async () => {
  await db.exec(`create table temoin_ouvert (entite_id uuid, note text); insert into temoin_ouvert values ('${O.A.entite}', 'ZZA')`);
  const vus = [];
  const t = { nom: "temoin_ouvert", genre: "r", rls: false, options: "", colonnes: [{ nom: "entite_id", type: "uuid", identite: "", genere: "" }, { nom: "note", type: "text", identite: "", genere: "" }] };
  await controlerTable(t, (m) => vus.push(m));
  for (const attendu of [/RLS\) non activée/, /lit des lignes de A/, /UPDATE .* touche A/, /DELETE .* touche A/, /INSERT .* écrit chez A/]) {
    if (!vus.some((m) => attendu.test(m))) echec(`témoin : une table ouverte n'est pas détectée (${attendu}) : ${vus.join(" | ")}`);
  }
});
console.log("  ok: témoin d'une table ouverte détecté");

// ---------- Fichiers (storage.objects) ----------
console.log("== Fichiers ==");
avant = echecs;
const paniers = await q("select id, public from storage.buckets order by 1");
for (const b of paniers.filter((x) => x.public)) echec(`${b.id} : panier de fichiers public, lisible sans compte`);
// Les deux formes de chemin des migrations : « entreprise/dossier/fichier » et « organisation/conversation/fichier ».
const chemins = (org) => [remplir(`{${org}.entite}/{${org}.dossiers}/ZZ${org}.pdf`), remplir(`{${org}.org}/{${org}.whatsapp_conversations}/ZZ${org}.jpg`)];
await db.exec("set session_replication_role = replica");
for (const b of paniers) for (const org of ["A", "B"]) for (const nom of chemins(org)) await db.query("insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)", [b.id, nom, O[org].admin]);
for (const org of ["A", "B"]) await db.exec(`update pieces_jointes set chemin = '${chemins(org)[0]}' where id = '${idDe("pieces_jointes", org)}'`);
await db.exec("set session_replication_role = origin");
const objetsDeA = async () => (await q("select xmin::text || ' ' || bucket_id || ' ' || name as l from storage.objects where name ~ 'aaaaaaaa-' order by 1")).map((x) => x.l).join("\n");
async function controlerFichiers(signaler) {
  for (const [qui, compte] of ACTEURS) {
    await aPart(async () => {
      const lu = await sous(compte, "select bucket_id, name from storage.objects where name ~ 'aaaaaaaa-'");
      if (lu.ok && lu.rows.length) signaler(`storage.objects : ${qui} lit des fichiers de A (panier ${[...new Set(lu.rows.map((x) => x.bucket_id))].join(", ")})`);
      else if (!lu.ok && !REFUS.has(lu.code)) signaler(`storage.objects : lecture par ${qui} en erreur (${lu.code} ${lu.err})`);
    });
    for (const [geste, sql] of [["UPDATE", "update storage.objects set owner = null"], ["DELETE", "delete from storage.objects"]]) {
      await aPart(async () => {
        await db.exec("delete from storage.objects where name !~ 'aaaaaaaa-'");
        const p = await objetsDeA();
        const r = await sous(compte, sql);
        if ((await objetsDeA()) !== p) signaler(`storage.objects : ${geste} de ${qui} touche des fichiers de A`);
        else if (!r.ok && !REFUS.has(r.code)) signaler(`storage.objects : ${geste} de ${qui} en erreur (${r.code} ${r.err})`);
      });
    }
    for (const b of paniers) {
      for (const nom of chemins("A")) {
        await aPart(async () => {
          const r = await sous(compte, `insert into storage.objects (bucket_id, name) values ('${b.id}', '${nom}.neuf')`);
          if (r.ok) signaler(`storage.objects : INSERT de ${qui} dépose chez A (panier ${b.id})`);
          else if (!REFUS.has(r.code)) signaler(`storage.objects : INSERT de ${qui} en erreur (${r.code} ${r.err})`);
        });
      }
    }
  }
}
await controlerFichiers(echec);
// Témoin : A lit ses propres fichiers, sinon les refus ne prouvent rien.
await aPart(async () => {
  const r = await sous(O.A.admin, "select 1 from storage.objects where name ~ 'aaaaaaaa-'");
  if (!r.ok || !r.rows.length) echec(`storage.objects : l'administrateur de A ne lit aucun de ses fichiers, le contrôle ne prouve rien ${r.err || ""}`);
});
// Le contrôle se contrôle : une politique ouverte doit se voir.
await aPart(async () => {
  await db.exec("create policy temoin_ouvert on storage.objects for all using (true) with check (true)");
  const vus = [];
  await controlerFichiers((m) => vus.push(m));
  for (const attendu of [/visiteur sans compte lit/, /UPDATE .* touche/, /DELETE .* touche/, /INSERT .* dépose/]) if (!vus.some((m) => attendu.test(m))) echec(`témoin : une politique de fichiers ouverte n'est pas détectée (${attendu})`);
});
console.log(`  ok: ${paniers.length} paniers de fichiers contrôlés, ${echecs - avant} échec(s)`);

// ---------- Réglages d'ensemble ----------
for (const f of await q(`select p.proname nom from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`)) echec(`${f.nom} : fonction « security definer » sans « set search_path »`);
for (const s of await q(`select distinct n.nspname s from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm') and n.nspname not in ('public', 'auth', 'storage', 'information_schema') and n.nspname !~ '^pg_'
  and (has_schema_privilege('anon', n.oid, 'usage') or has_schema_privilege('authenticated', n.oid, 'usage'))`)) echec(`schéma « ${s.s} » ouvert aux comptes ou au visiteur : ce contrôle ne lit que « public » et « storage »`);

// ---------- Fonctions ----------
console.log("== Fonctions ouvertes aux comptes connectés ==");
// Les fonctions de déclencheur ne s'appellent pas depuis l'écran ; celles d'une extension ne sont pas à nous.
const fonctions = await q(`select p.proname nom, pg_get_function_identity_arguments(p.oid) args from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
  and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1, 2`);
const noms = fonctions.map((f) => f.nom);
for (const n of new Set(noms.filter((x, k) => noms.indexOf(x) !== k))) echec(`${n} : deux fonctions de ce nom, le contrôle ne sait en attaquer qu'une`);
// « depuis » : l'attaque d'une fonction qu'une migration à venir apporte ; sans cette migration, elle attend.
for (const [n, c] of Object.entries(CONF.fonctions)) if (c.depuis && !migrations.includes(c.depuis)) delete CONF.fonctions[n];
for (const f of fonctions) if (!CONF.fonctions[f.nom]) echec(`${f.nom}(${f.args}) : fonction ouverte aux connectés absente de etancheite-fonctions.json (appel d'attaque et résultat attendu)`);
// Une fuite fermée en retirant la fonction aux connectés ne demande plus d'attaque.
for (const [n, c] of Object.entries(CONF.fonctions)) if (c.fermee && !noms.includes(n)) delete CONF.fonctions[n];
for (const n of Object.keys(CONF.fonctions)) if (!noms.includes(n)) echec(`etancheite-fonctions.json : « ${n} » n'est plus ouverte aux connectés, retirez-la`);

// Une date est une réponse (un objet sans propriété passerait sinon pour vide).
const vide = (v) => v === null || v === false || v === 0 || v === "" || v === "0" || v === "0.00" || (typeof v === "object" && !(v instanceof Date) && Object.values(v).every(vide));
if (vide(new Date()) || vide({ jour: new Date() }) || !vide({ ok: false, n: 0, l: [] })) echec("témoin : une réponse vide est mal reconnue");
const sansEffet = (rows) => rows.every((l) => Object.values(l).every(vide));
const refusMetier = (rows) => rows.length === 1 && Object.values(rows[0]).every((v) => v && typeof v === "object" && ["ok", "relie", "delie"].some((k) => v[k] === false));
// Un motif de fuite tolérée ne doit reconnaître aucun de ces problèmes quelconques.
const QUELCONQUES = ["", "x", "admin de B reçoit une donnée de A : []", "accepté au lieu d'être refusé : []", "résultat non vide : []", "pas de refus dans la réponse : []", "visiteur sans compte modifie chez A ou la plateforme : clients"];
const TROP_LARGE = (motif) => motif.length < 15 || QUELCONQUES.some((p) => new RegExp(motif).test(p));
const texteDe = (r) => (r.ok ? JSON.stringify(r.rows) : r.err);

// ---------- Comptes anormaux ----------
// Une garde « if not (… = mon_organisation()) » comparée à une organisation vide ne vaut ni vrai ni faux : elle ne refuse plus. Chaque fonction est donc rejouée
// par des comptes qui n'ont plus d'organisation, ou plus rien, avec le résultat attendu d'une agence active, puis avec des identifiants NULL.
const couper = (sql) => `set local session_replication_role = replica; ${sql}; set local session_replication_role = origin;`;
const SANS_PROFIL = uid("dddddddd", 1);
await db.exec(`set session_replication_role = replica; insert into auth.users (id, email) values ('${SANS_PROFIL}', 'sans-profil@test'); set session_replication_role = origin;`);
const ANORMAUX = [
  ["admin sans organisation", O.B.admin, couper(`update profils set organisation_id = null where user_id = '${O.B.admin}'`)],
  ["admin désactivée de B", O.B.admin, couper(`update profils set actif = false where user_id = '${O.B.admin}'`)],
  ["compte sans profil", SANS_PROFIL, ""],
  ["partenaire de B", O.B.partenaireCompte, ""],
];
if (relations.find((r) => r.nom === "profils").a("acces")) ANORMAUX.unshift(["admin suspendue de B", O.B.admin, couper(`update organisations set statut = 'suspendu' where id = '${O.B.org}'; update profils set acces = 'coupe' where organisation_id = '${O.B.org}'`)]);
// Les identifiants de l'attaque remplacés par NULL, texte SQL par texte SQL : « '{A.entite}' » et un chemin ou une clé qui le contient deviennent « null », un JSON garde
// sa forme et perd ses identifiants.
const ID = /\{[AB]\.(?!marque)[a-zA-Z_0-9.]+\}/;
const sansId = (appel) => appel.replace(/'((?:[^']|'')*)'/g, (tout, t) => (!ID.test(t) ? tout : /^\s*(\{\s*"|\[)/.test(t) ? `'${t.replace(new RegExp(`"[^"]*${ID.source}[^"]*"(?!\\s*:)`, "g"), "null")}'` : "null"));
for (const [a, b] of [["f('{A.org}', 2)", "f(null, 2)"], ["f('{\"id\": \"{A.clients}\", \"n\": 1}'::jsonb)", "f('{\"id\": null, \"n\": 1}'::jsonb)"], ["f('{A.entite}/x/y.pdf', '{A.marque} z')", "f(null, '{A.marque} z')"], ["f(array['{B.org}'])", "f(array[null])"]])
  if (sansId(a) !== b) echec(`témoin des identifiants vides : ${a} devient ${sansId(a)}`);
// Une administration suspendue exporte ses données et demande ou annule sa fermeture (migrations 249 et 251) : sans identifiant, c'est son agence, la réponse est
// permise. Elle reste jugée sur ce qu'elle rend et touche de A, et refusée avec un identifiant de A.
const SUSPENDUE_OUVERT = new Set(["fermeture_etat", "fermeture_en_cours", "demander_fermeture", "annuler_fermeture", "export_tables", "export_page", "noter_export", "dossiers_a_exporter", "mon_abonnement"]);
// « sans_identifiant » (etancheite-fonctions.json) : la raison écrite pour laquelle une réponse à un identifiant NULL ne dit rien de personne.
// Une fonction jouée par un compte anormal : aucune trace de A, rien de modifié chez A ni sur la plateforme, et le refus qu'une agence active reçoit.
// Avec un identifiant NULL, une réponse vide vaut un refus.
async function jugerAnormaux(nom, c, acteurs = ANORMAUX) {
  const problemes = [];
  for (const [qui, compte, prepare] of acteurs) {
    for (const [forme, appel] of [["", c.appel], [" (identifiants NULL)", sansId(c.appel)]]) {
      if (forme && (appel === c.appel || c.sans_identifiant)) continue;
      await aPart(async () => {
        if (prepare) await db.exec(prepare);
        if (c.avant) await db.exec(couper(remplir(c.avant)));
        const p = await photo();
        const r = await sous(compte, remplir(appel));
        const touchees = changees(p, await photo()).filter((t) => !(c.touche || []).includes(t));
        if (touchees.length) problemes.push(`${qui}${forme} modifie chez A ou la plateforme : ${touchees.join(", ")}`);
        if (MARQUE.test(texteDe(r)) && !(c.echo && !MARQUE.test(texteDe(r).replaceAll(remplir(c.echo), "")))) problemes.push(`${qui}${forme} reçoit une donnée de A : ${texteDe(r).slice(0, 160)}`);
        if (!r.ok || (forme && qui === "admin suspendue de B" && SUSPENDUE_OUVERT.has(nom))) return;
        if (c.interdit && new RegExp(c.interdit).test(texteDe(r))) problemes.push(`${qui}${forme} reçoit un résultat interdit (${c.interdit}) : ${texteDe(r).slice(0, 160)}`);
        if (c.attendu === "refus" && !(forme && sansEffet(r.rows))) problemes.push(`${qui}${forme}, accepté au lieu d'être refusé : ${texteDe(r).slice(0, 160)}`);
        else if (c.attendu === "vide" && !sansEffet(r.rows)) problemes.push(`${qui}${forme}, résultat non vide : ${texteDe(r).slice(0, 160)}`);
        else if (c.attendu === "non" && !refusMetier(r.rows) && !sansEffet(r.rows)) problemes.push(`${qui}${forme}, pas de refus dans la réponse : ${texteDe(r).slice(0, 160)}`);
      });
    }
  }
  return problemes;
}
for (const [nom, c] of Object.entries(CONF.fonctions)) {
  if (!noms.includes(nom)) continue;
  // L'attaque appelle bien la fonction qu'elle prétend éprouver.
  if (!new RegExp(`\\b${nom}\\s*\\(`).test(c.appel || "")) echec(`${nom} : l'appel d'attaque ne l'appelle pas (${c.appel})`);
  const lancer = (compte, appel = c.appel) => aPart(async () => {
    if (c.avant) await db.exec(`set local session_replication_role = replica; ${remplir(c.avant)}; set local session_replication_role = origin;`);
    const p = await photo();
    const r = await sous(compte, remplir(appel));
    return { r, touchees: changees(p, await photo()) };
  });
  // Témoin : le même appel par l'administrateur de A, pour qu'une attaque ne réussisse pas « à vide » (mauvais argument, mauvais état).
  if (c.temoin !== "aucun") {
    const t = await lancer(c.temoin_compte ? O.A[c.temoin_compte] : O.A.admin);
    if (!t.r.ok) echec(`${nom} : témoin chez A en erreur (${t.r.code} ${t.r.err})`);
    else if (c.temoin === "non-vide" && sansEffet(t.r.rows)) echec(`${nom} : témoin chez A vide, l'attaque ne prouve rien`);
    else if (c.temoin === "agit" && !t.touchees.length) echec(`${nom} : témoin chez A sans effet, l'attaque ne prouve rien`);
    else if (!["non-vide", "agit", "accepte"].includes(c.temoin)) echec(`${nom} : « temoin » vaut non-vide, agit, accepte ou aucun`);
  } else if (!c.pourquoi) echec(`${nom} : sans témoin, il faut « pourquoi »`);
  if ("sans_identifiant" in c && String(c.sans_identifiant).length < 40) echec(`${nom} : « sans_identifiant » demande une raison écrite`);

  const problemes = [];
  for (const [qui, compte] of ACTEURS) {
    const { r, touchees } = await lancer(compte);
    // Les autres comptes de B : aucune trace de A. L'administrateur de B : en plus, le résultat attendu.
    if (MARQUE.test(texteDe(r)) && !(c.echo && !MARQUE.test(texteDe(r).replaceAll(remplir(c.echo), "")))) problemes.push(`${qui} reçoit une donnée de A : ${texteDe(r).slice(0, 160)}`);
    if (c.interdit && qui === "admin de B" && new RegExp(c.interdit).test(texteDe(r))) problemes.push(`${qui} reçoit un résultat interdit (${c.interdit}) : ${texteDe(r).slice(0, 160)}`);
    const interdites = touchees.filter((t) => !(c.touche || []).includes(t));
    if (interdites.length) problemes.push(`${qui} modifie chez A ou la plateforme : ${interdites.join(", ")}`);
    if (!r.ok && !REFUS.has(r.code) && !(c.codes || []).includes(r.code)) { echec(`${nom} : appel d'attaque invalide (${r.code} ${r.err})`); break; }
    if (qui !== "admin de B") continue;
    if (c.attendu === "refus" && r.ok) problemes.push(`accepté au lieu d'être refusé : ${texteDe(r).slice(0, 160)}`);
    else if (c.attendu === "vide" && r.ok && !sansEffet(r.rows)) problemes.push(`résultat non vide : ${texteDe(r).slice(0, 160)}`);
    else if (c.attendu === "non" && r.ok && !refusMetier(r.rows)) problemes.push(`pas de refus dans la réponse : ${texteDe(r).slice(0, 160)}`);
    else if (c.attendu === "comme_inconnu") {
      // La réponse pour un identifiant de A ne se distingue pas de celle pour un identifiant qui n'existe pas.
      if (!c.inconnu || /\{A\./.test(c.inconnu) || !new RegExp(`\\b${nom}\\s*\\(`).test(c.inconnu)) echec(`${nom} : « comme_inconnu » demande « inconnu », le même appel avec un identifiant qui n'existe pas`);
      else {
        const temoinInconnu = await lancer(compte, c.inconnu);
        if (texteDe(temoinInconnu.r) !== texteDe(r)) problemes.push(`répond autrement que pour un identifiant inconnu : ${texteDe(r).slice(0, 120)}`);
      }
    }
    else if (!["refus", "vide", "non", "libre", "comme_inconnu"].includes(c.attendu)) echec(`${nom} : « attendu » vaut refus, vide, non, libre ou comme_inconnu`);
    if (c.attendu === "libre" && !c.pourquoi) echec(`${nom} : « libre » demande « pourquoi »`);
  }
  problemes.push(...(await jugerAnormaux(nom, c)));
  const uniques = [...new Set(problemes)];
  if (c.a_corriger) {
    // Seule la fuite décrite par « constat » est tolérée : une autre, sur la même fonction, fait échouer.
    if (!c.constat) echec(`${nom} : « a_corriger » demande « constat », le motif de la fuite tolérée`);
    else if (TROP_LARGE(c.constat)) echec(`${nom} : « constat » trop large (${c.constat}) : il tolérerait d'autres fuites que celle décrite`);
    const decrite = uniques.filter((p) => c.constat && new RegExp(c.constat).test(p));
    for (const p of uniques.filter((x) => !decrite.includes(x))) echec(`${nom} : autre chose que la fuite ${c.ref} : ${p}`);
    if (decrite.length) connues.push(`${nom} (${c.ref}) : ${c.raison} À corriger par ${c.a_corriger}. Constaté : ${decrite[0]}`);
    else echec(`${nom} : la fuite ${c.ref} ne se reproduit plus, retirez « a_corriger » (et « ref », « raison », « constat ») de etancheite-fonctions.json`);
  } else for (const p of uniques) echec(`${nom} : ${p}`);
}
console.log(`  ok: ${fonctions.length} fonctions attaquées, rejouées par ${ANORMAUX.length} comptes anormaux, ${noms.filter((x) => CONF.fonctions[x] && sansId(CONF.fonctions[x].appel) !== CONF.fonctions[x].appel).length} aussi avec des identifiants vides`);

// Témoin : mon_organisation() vide, est_super_admin() laissée ouverte et les gardes sans « coalesce », comme avant la migration 251. Les cinq fonctions nommées
// doivent alors rougir. Sans lui, le vert ci-dessus ne prouverait pas que le contrôle sait voir cette forme de garde.
const FRAGILES = ["assistant_budget_etat", "regler_plafond_assistant", "sauvegarde_etat", "etat_mise_en_route", "site_poser_turnstile"];
await aPart(async () => {
  await db.exec("create or replace function est_super_admin() returns boolean language sql stable security definer set search_path = public, pg_temp as $$ select coalesce((select super_admin from profils where user_id = auth.uid()), false) $$");
  for (const f of await q("select pg_get_functiondef(oid) d from pg_proc where pronamespace = 'public'::regnamespace and proname = any ($1)", [FRAGILES])) {
    const d = f.d.replace(/coalesce\(((?:\w+(?:\.\w+)?|mon_organisation\(\)) = (?:mon_organisation|organisation_editrice)\(\)), false\)/g, "$1");
    if (/coalesce\([^()]*(\(\))? = /.test(d)) echec(`témoin des gardes : une forme n'est pas défaite, ${d.slice(0, 80)}`);
    await db.exec(d);
  }
  const muettes = [];
  for (const nom of FRAGILES) if (!CONF.fonctions[nom] || !(await jugerAnormaux(nom, CONF.fonctions[nom], ANORMAUX.slice(0, 3))).length) muettes.push(nom);
  if (muettes.length) echec(`témoin : mon_organisation() vidée sans fermer est_super_admin(), le contrôle ne voit rien sur ${muettes.join(", ")}`);
  else console.log(`  ok: témoin, ${FRAGILES.length} fonctions rougissent quand est_super_admin() reste ouverte sans organisation`);
});

// ---------- Références au catalogue ----------
// Le net, la commission et les libellés d'une réservation viennent du catalogue de son entreprise (migration 241). Chaque chemin est joué avec
// le catalogue de l'entreprise (témoin : la valeur attendue sort), puis avec celui d'une autre entreprise (rien ne sort).
console.log("== Références au catalogue ==");
avant = echecs;
await aPart(async () => {
  await db.exec("set local session_replication_role = replica");
  await db.exec(`update prestations set unite = 'grp', sur_place = false, partenaire_id = null, option_de = '{}', groupe = 'ZZ groupe ' || id;
    update prestations_nets set net = 1234, net_enfant = 1234; update trajets set prix_enfant = 100; update trajets_nets set net_adulte = 1234, net_enfant = 1234;
    update partenaires set nom = 'ZZ nom ' || id; update partenaires_prives set commission_regle = '{"type":"pourcent_vente","valeur":17}';
    update dossiers set annule = false; update reservations set partenaire_id = null`);
  // L'employé de A a les nets dans sa première entreprise seulement.
  await db.exec(`update roles set permissions = array['clients.lire','dossiers.lire','dossiers.ecrire','finances.voir','documents.ecrire','partenaires.lire','partenaires.nets','analytics.voir'] where id = '${O.A.roleEmploye}'`);
  await db.exec("set local session_replication_role = origin");
  const CAS = [
    ["autre organisation", O.B.admin, "B", ["A", 0]],
    ["autre entreprise du groupe", O.A.employe, "A", ["A", 1]],
  ];
  const ligne = (type, idCat) => ({ id: "ligne-1", kind: "ligne", libelle: "Essai", qte: 1, unite: 2000, montant: 2000, [type]: idCat });
  // Chaque chemin : ce qu'il écrit, d'après l'identifiant du catalogue (cat) et celui de l'entreprise (propre).
  const CHEMINS = {
    "tarif de la réservation": { v: 1234, res: (c) => ({ prestation_id: c("prestations") }) },
    "trajet de la réservation": { v: 1234, res: (c) => ({ trajet_id: c("trajets") }) },
    "trajet enfant": { v: 1234, res: (c) => ({ trajet_id: c("trajets"), personnes: { enfants: 1 } }) },
    "option de la réservation": { v: 2468, res: (c, propre) => ({ prestation_id: propre("prestations"), details: { options: [{ prestation_id: c("prestations"), qte: 1 }] } }) },
    "tarif d'une ligne": { v: 1234, doc: (c) => ligne("prestation_id", c("prestations")), res: () => ({ ligne_id: "ligne-1" }) },
    "trajet d'une ligne": { v: 1234, doc: (c) => ligne("trajet_id", c("trajets")), res: () => ({ details: { lignes_ids: ["ligne-1"] } }) },
    "commission du partenaire": { v: 170, res: (c) => ({ partenaire_id: c("partenaires"), paye_sur_place: true, montant_vente: 1000 }) },
  };
  const json = (o) => `$j$${JSON.stringify(o)}$j$::json`;
  const ecrire = (table, o) => `insert into ${table} (${Object.keys(o).join(",")}) select ${Object.keys(o).join(",")} from json_populate_record(null::${table}, ${json(o)})`;
  for (const [qui, compte, org, [orgCat, n]] of CAS) {
    const propre = (t) => idDe(t, org, 0);
    const ailleurs = (t) => idDe(t, orgCat, n);
    for (const [chemin, c] of Object.entries(CHEMINS)) {
      for (const [sens, cat] of [["témoin", propre], ["essai", ailleurs]]) {
        for (const geste of ["création", "modification"]) {
          await aPart(async () => {
            const fait = async (sql) => { const r = await sous(compte, sql); if (!r.ok) echec(`catalogue, ${chemin}, ${qui}, ${sens}, ${geste} : écriture refusée (${r.code} ${r.err}), rien n'est vérifié`); return r; };
            const rid = uid("dddddddd", 1);
            if (c.doc) await fait(ecrire("documents", { id: uid("dddddddd", 2), entite_id: propre("entites"), dossier_id: propre("dossiers"), type: "devis", date_emission: "2026-11-20", contenu: { lignes: [c.doc(cat, propre)] } }));
            const base = { id: rid, entite_id: propre("entites"), dossier_id: propre("dossiers"), libelle: "Essai", date_service: "2026-11-20", personnes: { adultes: 1 }, details: {}, montant_vente: 2000, paye_sur_place: false };
            const valeurs = c.res(cat, propre);
            if (geste === "création") await fait(ecrire("reservations", { ...base, ...valeurs }));
            else {
              await fait(ecrire("reservations", base));
              const cols = Object.keys(valeurs).join(",");
              await fait(`update reservations r set (${cols}) = (select ${cols} from json_populate_record(null::reservations, ${json(valeurs)})) where id = '${rid}'`);
            }
            const lu = await sous(compte, `select net_prevu::float8 net, net_prevu_auto::float8 net_auto, commission_prevue::float8 com, commission_prevue_auto::float8 com_auto from reservations_nets where reservation_id = '${rid}'`);
            const sorties = (lu.rows || []).flatMap((x) => Object.values(x)).filter((x) => x !== null);
            if (!lu.ok) echec(`catalogue, ${chemin}, ${qui} : lecture en erreur (${lu.err})`);
            else if (sens === "témoin" && !sorties.includes(c.v)) echec(`catalogue, ${chemin}, ${qui}, ${geste} : témoin ${c.v} attendu, lu ${JSON.stringify(lu.rows)}`);
            else if (sens === "essai" && sorties.length) echec(`catalogue, ${chemin}, ${qui}, ${geste} : une valeur sort (${JSON.stringify(lu.rows)})`);
          });
        }
      }
    }
    // Libellés du catalogue dans les analyses et chez le partenaire.
    for (const [sens, cat] of [["témoin", propre], ["essai", ailleurs]]) {
      await aPart(async () => {
        const rid = uid("dddddddd", 3);
        await db.exec(`insert into reservations (id, entite_id, dossier_id, libelle, date_service, partenaire_id, prestation_id) values ('${rid}', '${propre("entites")}', '${propre("dossiers")}', 'Essai', '2026-11-20', '${cat("partenaires")}', '${cat("prestations")}')`);
        await db.exec(`insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ('${propre("entites")}', '${propre("dossiers")}', 'facture', '2026-11-20', '{"lignes":[]}')`);
        const r = await sous(compte, `select analyse_faits('${propre("entites")}', '2026-11-01', '2026-11-30', '2026-11-20')::text t`);
        const vu = r.ok && r.rows[0].t.includes(`ZZ nom ${cat("partenaires")}`);
        if (!r.ok) echec(`catalogue, analyses, ${qui} : ${r.err}`);
        else if (vu !== (sens === "témoin")) echec(`catalogue, analyses, ${qui}, ${sens} : nom du partenaire ${vu ? "lu" : "absent"}`);
      });
    }
  }
  for (const [sens, cat] of [["témoin", "B"], ["essai", "A"]]) {
    await aPart(async () => {
      const acces = (await q(`select p.entite_id e, p.id p from partenaires_acces a join partenaires p on p.id = a.partenaire_id where a.user_id = '${O.B.partenaireCompte}'`))[0];
      await db.exec(`set local session_replication_role = replica; update reglages set valeur = valeur || '{"fonctionnement":"taxi"}' where entite_id = '${acces.e}'; set local session_replication_role = origin`);
      const rang = acces.e === O.B.entite ? 0 : 1;
      await db.exec(`insert into reservations (entite_id, dossier_id, libelle, date_service, partenaire_id, prestation_id) values ('${acces.e}', '${idDe("dossiers", "B", rang)}', 'Essai', current_date + 2, '${acces.p}', '${idDe("prestations", cat, rang)}')`);
      const r = await sous(O.B.partenaireCompte, "select string_agg(service, ' ') t from partenaire_courses()");
      const vu = r.ok && String(r.rows[0].t).includes(`ZZ groupe ${idDe("prestations", cat, rang)}`);
      if (!r.ok) echec(`catalogue, courses du partenaire : ${r.err}`);
      else if (vu !== (sens === "témoin")) echec(`catalogue, courses du partenaire, ${sens} : service ${vu ? "lu" : "absent"} (${r.rows[0].t})`);
    });
  }
});
console.log(`  ok: références au catalogue contrôlées, ${echecs - avant} échec(s)`);

if (connues.length || CONF.hors_base?.length) {
  console.log(`\n######## FUITES CONNUES, NON CORRIGÉES ########`);
  for (const c of connues) console.log(`  ${c}`);
  for (const h of CONF.hors_base || []) console.log(`  ${h.ref} (${h.ou}, hors de portée de ce contrôle) : ${h.raison} À corriger par ${h.a_corriger}.`);
}
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
