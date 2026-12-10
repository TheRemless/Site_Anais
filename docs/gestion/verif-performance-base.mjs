// Garde-fou de vitesse de la base (migrations 320 et 321), sur un Postgres en mémoire après toutes les migrations.
// 1. Aucune politique de lecture n'appelle une fonction à chaque ligne. a_permission(entite_id, …) dans une politique relit les droits pour
//    chaque ligne de la table, celles des autres agences comprises : c'est ce qui rendait l'écran 20 fois plus lent à 20 agences. La forme
//    permise est un (select …) sans colonne de la ligne, évalué une fois par requête :
//        entite_id = any ((select entites_avec('clients.lire'))::uuid[])        et non   a_permission(entite_id, 'clients.lire')
//        cree_par = (select auth.uid())                                        et non   cree_par = auth.uid()
//    Un (select a_permission(entite_id, …)) ne compte pas comme enveloppé : il dépend de la ligne, Postgres le refait à chaque fois.
//    Seules les politiques qui servent à lire (SELECT et ALL) sont jugées : celles d'écriture voient une ligne à la fois.
//    Une exception s'inscrit dans EXCEPTIONS avec sa raison ; une exception qui ne sert plus fait échouer.
// 2. Chaque clé étrangère d'une table qui n'est pas dans tables-petites.json a un index : sans lui, supprimer la ligne
//    visée relit toute la table. Un index partiel « … is not null » convient. Une clé vers une liste fixe dont aucune ligne ne se supprime
//    s'inscrit dans CLES_FIXES avec sa raison.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-performance-base.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");

// « table / politique : fonction » → pourquoi l'appel par ligne reste.
const EXCEPTIONS = {
  "public.notifications / lire ses notifications : notification_encore_due": "jugée sur les seules notifications de la personne (user_id, par l'index), gardées 90 jours ; le droit dépend de la notification elle-même",
  "public.fiduciaire_factures / lire les factures fiduciaire : fiduciaire_voit": "jugée après le filtre par entreprise, sur les factures de l'agence ; dépend du dossier de chaque facture",
  "public.banque_questions / banque : salaires, questions : banque_mouvements_masques": "sans argument, dans un FROM : Postgres l'exécute une fois et relit son résultat gardé en mémoire pour chaque question",
  "storage.objects / banque : lire les pièces : banque_peut": "un fichier se lit par son nom, une ligne à la fois ; l'entreprise est dans le chemin",
  "storage.objects / banque : salaires, pièces : banque_piece_masquee": "idem, et seulement pour le panier de la Banque",
  "storage.objects / images : lire dans son organisation : organisation_de": "idem, seulement pour le panier des images",
  "storage.objects / images : lire dans son organisation : mon_organisation": "idem",
  "public.comptabilite_reponses / lire les réponses de la comptabilité : comptabilite_fiche_visible": "la fiche visée dépend de la clé de chaque réponse ; jugée après le filtre par entreprise (hors les parts de la Banque)",
  "public.comptabilite_reponses / répondre aux questions de la comptabilité : comptabilite_fiche_visible": "idem, après le filtre par entreprise",
  "storage.objects / lire les médias WhatsApp : whatsapp_lit_chemin": "idem ; la fonction lit la conversation par sa clé primaire depuis la 321",
};

// « table (colonnes) » → pourquoi la clé reste sans index. Une clé qui ne sert plus fait échouer.
const CLES_FIXES = {
  "usage_evenements (g_ecran, ecran)": "vers usage_codes, liste fixe : aucune ligne ne s'en supprime, un index alourdirait chaque écriture du journal",
  "usage_evenements (g_geste, code)": "idem",
  "usage_taches (g_tache, type)": "idem",
};

const db = new PGlite();
const q = async (s) => (await db.query(s)).rows;
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
for (const f of migrations) await db.exec(lire(f));
ok(true, `${migrations.length} migrations jouées, jusqu'à ${migrations.at(-1)}`);

// ---------- 1. Politiques de lecture ----------
// Les fonctions de l'outil et de Supabase (celles de Postgres, comme split_part, ne lisent aucune table).
const fonctions = new Set((await q("select distinct p.proname n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'auth', 'storage') and p.prokind = 'f'")).map((x) => x.n));
// Un (SELECT …) dont rien ne dépend de la ligne : des appels de fonctions sur des constantes, emboîtés ou non. Répété jusqu'à ce que plus
// rien ne se retire. Pas de FROM : « … IN (SELECT liste()) » en est un aussi.
const CONSTANTE = String.raw`'(?:[^']|'')*'(?:::[a-z_ ]+(?:\[\])?)?|NULL(?:::[a-z_ ]+)?|\d+|true|false`;
function sansEnveloppes(texte) {
  let t = texte.replace(/\s+/g, " ");
  const appel = new RegExp(String.raw`\b(?:[a-z_]+\.)?[a-z_0-9]+\((?:(?:@|${CONSTANTE})(?:, (?:@|${CONSTANTE}))*)?\)`, "g");
  // Seulement à l'intérieur d'un SELECT : on réduit chaque « ( SELECT … ) » à part.
  return t.replace(/\( ?SELECT ((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*)\)/g, (tout, dedans) => {
    if (/\b(?:FROM|WHERE)\b/.test(dedans)) return `(SELECT ${sansEnveloppes(dedans)})`;
    // Un (SELECT …) constant emboîté, « (select f((select g()), true)) », se réduit d'abord : il ne dépend pas de la ligne non plus.
    let d = sansEnveloppes(dedans).replace(/ AS [a-z_0-9]+$/, ""), avant;
    do { avant = d; d = d.replace(appel, "@"); } while (d !== avant);
    return /^\(?@(?: [<>=]+ \d+)?\)?$/.test(d.trim()) ? "@" : tout;
  });
}
const appelsParLigne = (texte) => [...new Set([...sansEnveloppes(texte).matchAll(/\b(?:[a-z_]+\.)?([a-z_0-9]+)\(/g)].map((m) => m[1]).filter((n) => fonctions.has(n)))];
async function fautives() {
  const trouve = [];
  for (const p of await q("select schemaname s, tablename t, policyname n, qual from pg_policies where schemaname in ('public', 'storage') and cmd in ('SELECT', 'ALL') and qual is not null order by 1, 2, 3"))
    for (const f of appelsParLigne(p.qual)) trouve.push(`${p.s}.${p.t} / ${p.n} : ${f}`);
  return trouve;
}
// Le contrôle lit un texte : quelques formes constantes lui échappent (relecture R440-07). Le message dit l'écriture qu'il reconnaît.
const AIDE = "Écriture acceptée : entite_id = any ((select entites_avec('dossiers.lire'))::uuid[]), cree_par = (select auth.uid()). Un seul appel par « (select …) », les « or », « and » et « not » dehors : (select est_super_admin()) or (select est_plateforme()). Deux droits : deux comparaisons reliées par « or ». Rien ne convient : une fonction sans argument de la ligne, ou une exception écrite avec sa raison";
const vues = await fautives();
const neuves = vues.filter((x) => !(x in EXCEPTIONS));
ok(neuves.length === 0, `aucune politique de lecture n'appelle une fonction à chaque ligne, hors ${Object.keys(EXCEPTIONS).length} exceptions écrites${neuves.length ? ` ; ${neuves.join(" | ")}. ${AIDE}` : ""}`);
const inutiles = Object.keys(EXCEPTIONS).filter((x) => !vues.includes(x));
ok(inutiles.length === 0, `chaque exception sert encore${inutiles.length ? ` ; à retirer : ${inutiles.join(" | ")}` : ""}`);

// Le contrôle se contrôle : les mauvaises formes sont vues, les bonnes passent.
for (const [forme, mauvaise] of [
  ["a_permission(entite_id, 'clients.lire')", true],
  ["(select a_permission(entite_id, 'clients.lire'))", true],
  ["entite_id = any ((select entites_avec('clients.lire'))::uuid[]) and user_id = auth.uid()", true],
  ["exists (select 1 from dossiers d where d.id = temoin.dossier_id and voit_tout(d.entite_id))", true],
  ["entite_id in (select e.id from entites e where a_permission(e.id, 'clients.lire'))", true],
  ["(select mon_organisation()) = organisation_de(entite_id)", true],
  ["entite_id = any ((select entites_avec('clients.lire'))::uuid[]) and user_id = (select auth.uid())", false],
  ["(select option_active(mon_organisation(), 'whatsapp'))", false],
  ["exists (select 1 from dossiers d where d.id = temoin.dossier_id and d.cree_par = (select auth.uid()))", false],
  ["(select cardinality(entites_banque('banque.voir')) > 0)", false],
  ["not (entite_id in (select banque_mouvements_masques()))", false],
  ["user_id = any ((select agent_mes_droits((select mon_organisation()), true))::uuid[])", false],
  ["user_id = any ((select agent_mes_droits(organisation_de(entite_id), true))::uuid[])", true],
]) {
  await db.exec(`begin; create table temoin (entite_id uuid, user_id uuid, dossier_id uuid); create policy temoin on temoin for select to authenticated using (${forme})`);
  const vue = (await fautives()).some((x) => x.startsWith("public.temoin"));
  await db.exec("rollback");
  ok(vue === mauvaise, `témoin ${mauvaise ? "refusé" : "accepté"} : ${forme}`);
}

// ---------- 2. Clés étrangères ----------
const PETITES = JSON.parse(fs.readFileSync(W + "tables-petites.json", "utf8")).petites;
const existantes = new Set((await q("select relname t from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')")).map((x) => x.t));
const disparues = PETITES.filter((t) => !existantes.has(t));
ok(disparues.length === 0, `tables-petites.json ne nomme que des tables existantes${disparues.length ? " ; à retirer : " + disparues.join(", ") : ""}`);
async function sansIndex(toutes = false) {
  // Couverte : un index, entier ou partiel « is not null », dont la première colonne est une colonne de la clé. Pour une clé à deux colonnes
  // (dossier_id, entite_id), celle qui choisit la ligne, pas l'entreprise.
  return (await q(`select c.conrelid::regclass::text t, (select string_agg(a.attname, ', ' order by k.o) from unnest(c.conkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) cols
    from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace and not exists (
      select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
      where i.indrelid = c.conrelid and a.attnum = any (c.conkey) and (cardinality(c.conkey) = 1 or a.attname not in ('entite_id', 'organisation_id'))
        and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) = '(' || a.attname || ' IS NOT NULL)'))
    order by 1, 2`)).filter((x) => !PETITES.includes(x.t)).map((x) => `${x.t} (${x.cols})`).filter((x) => toutes || !(x in CLES_FIXES));
}
const perimees = Object.keys(CLES_FIXES).filter((x) => !PETITES.includes(x.split(" ")[0]));
const vraiment = await sansIndex(true);
ok(perimees.every((x) => vraiment.includes(x)), `chaque clé dispensée sert encore${perimees.filter((x) => !vraiment.includes(x)).map((x) => " ; à retirer : " + x).join("")}`);
const nues = await sansIndex();
ok(nues.length === 0, `chaque clé étrangère a un index, hors ${PETITES.length} tables qui restent petites (tables-petites.json)${nues.length ? ` ; manquent : ${nues.join(" | ")}` : ""}`);
await db.exec("begin; create table temoin (id uuid primary key, dossier_id uuid references dossiers (id))");
ok((await sansIndex()).some((x) => x.startsWith("temoin (dossier_id)")), "témoin refusé : une table nouvelle, non inscrite, avec une clé étrangère sans index");
await db.exec("create index on temoin (dossier_id) where dossier_id is not null");
ok(!(await sansIndex()).length, "témoin accepté : la même avec un index partiel");
await db.exec("rollback");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
