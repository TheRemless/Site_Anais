// L'abonnement (250 à 253) et le départ d'une agence (248, 249) dans tous les ordres, et l'échéance recalculée. Sur PGlite comme les autres contrôles ;
// avec PGBIN, les mêmes essais sur un vrai serveur PostgreSQL, créé dans un dossier temporaire puis arrêté.
//   GESTION_SQL=<repo>/docs/gestion/ [PGBIN=/opt/homebrew/opt/postgresql@17/bin] [GESTION_DEPART=<dossier des 248 et 249>] node verif-abonnement-postgres.mjs
// 1. Les quinze ordres qui gardent 248 avant 249 et 250 à 253 à la suite. Après CHAQUE migration, deux propriétés : l'export d'une agence active ne rend jamais
//    ce que l'éditeur écrit sur elle ; une agence suspendue exporte ses données, demande sa fermeture, note son export et annule. Aucun geste entre deux
//    fichiers, et la 249 est jouée SANS l'appel final à poser_verrou_abonnement(). Témoin : le déclencheur d'événement coupé, l'ordre inverse est en faute.
// 2. L'échéance : des suites tirées au sort de règlements, partiels, remboursements, dates posées à la main et annulations dans un ordre quelconque. Après
//    chaque geste, elle vaut ce que donne la liste entière ; tout annulé, elle revient au départ.
// 3. Sur la même base : comptes en lecture seule, plafond de fermetures, réglage « gestion.effacement ».
// Les 248 et 249 viennent d'une autre PR : tant qu'elles ne sont pas dans le dossier, une doublure aux mêmes noms et aux mêmes gardes les remplace.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { migrations as migrationsDuDepot, lot, numero, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f, d = W) => fs.readFileSync(path.join(d, f), "utf8").replace("create extension if not exists pgcrypto;", "");
const toutes = migrationsDuDepot();
const LOT = lot(toutes, toutes.find((f) => numero(f) === 250), toutes.find((f) => numero(f) === 253));
const textes = Object.fromEntries(LOT.map((f) => [numero(f), lire(f)]));

// ---- Les 248 et 249, ou leur doublure ------------------------------------------------------------------------------------------------------
const DOUBLURE = {
  248: `begin;
create or replace function filtre_organisation(p_table text) returns text language sql stable set search_path = public, pg_temp as $$
  select case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'organisation_id') then 'x.organisation_id = $1'
    when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'entite_id') then 'x.entite_id in (select id from entites where organisation_id = $1)' end $$;
commit;`,
  249: `begin;
create table if not exists fermetures_organisation (organisation_id uuid primary key references organisations (id) on delete cascade, effacable_le timestamptz not null default now(), exporte_le timestamptz, annulee_le timestamptz);
alter table fermetures_organisation enable row level security;
create or replace function fermeture_en_cours(p_org uuid) returns timestamptz language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(est_plateforme() or coalesce(p_org = mon_organisation(), false) and est_super_admin(), false) then raise exception 'non' using errcode = '42501'; end if;
  return (select effacable_le from fermetures_organisation where organisation_id = p_org and annulee_le is null);
end $$;
create or replace function export_exclues() returns text[] language sql immutable set search_path = public, pg_temp as $$ select array['abonnements_push', 'assistant_journal'] $$;
${[["fermeture_etat", "p_org uuid default null", "jsonb", "return jsonb_build_object('org', org);"],
    ["demander_fermeture", "p_nom text", "jsonb", "insert into fermetures_organisation (organisation_id) values (org) on conflict (organisation_id) do update set annulee_le = null; return '{}';"],
    ["annuler_fermeture", "p_org uuid default null", "jsonb", "update fermetures_organisation set annulee_le = now() where organisation_id = org; return '{}';"],
    ["export_tables", "p_org uuid default null", "jsonb", "for t in select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and relname <> all (export_exclues()) loop f := filtre_organisation(t); continue when f is null; execute format('select count(*) from public.%I x where %s', t, f) into n using org; sortie := sortie || jsonb_build_object('table', t, 'lignes', n); end loop; return jsonb_build_object('tables', sortie);"],
    ["export_page", "p_table text, p_depuis integer default 0, p_lignes integer default 500, p_org uuid default null", "jsonb", "if p_table = any (export_exclues()) then raise exception 'Table inconnue'; end if; execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x where %s', p_table, filtre_organisation(p_table)) into sortie using org; return sortie;"]]
    .map(([n, a, r, c]) => `create or replace function ${n}(${a}) returns ${r} language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  t text; f text; n bigint; sortie jsonb := '[]';
begin
  if org is null or not coalesce(est_super_admin(), false) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  ${c}
end $$;`).join("\n")}
create or replace function noter_export(p_manquants integer default 0, p_org uuid default null) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare org uuid;
begin
  if to_regprocedure('public.organisation_du_compte()') is null then org := mon_organisation(); else execute 'select organisation_du_compte()' into org; end if;
  if org is null or not coalesce(est_super_admin(), false) then raise exception 'non' using errcode = '42501'; end if;
  update fermetures_organisation set exporte_le = now() where organisation_id = org and annulee_le is null;
  return found;
end $$;
commit;`,
};
const dossier = process.env.GESTION_DEPART || W;
const vraies = process.env.GESTION_DEPART ? ["migration-248-effacer-personne.sql", "migration-249-conservation-depart.sql"] : [248, 249].map((n) => toutes.find((f) => numero(f) === n));
const reel = vraies.every(Boolean);
// L'appel que la 249 fait elle-même en dernière ligne : retiré, pour que rien ne dépende de lui.
const sansAppel = (t) => t.replace(/^do \$\$ begin if to_regprocedure\('public\.poser_verrou_abonnement\(\)'\)[^\n]*\n/gm, "");
textes[248] = reel ? lire(vraies[0], dossier) : DOUBLURE[248];
textes[249] = reel ? sansAppel(lire(vraies[1], dossier)) : DOUBLURE[249];
ok(!/poser_verrou_abonnement\(\);? end if/.test(textes[249]), `248 et 249 : ${reel ? "les vraies, sans l'appel final de la 249" : "doublures (les vraies ne sont pas dans le dossier)"}`);

// ---- Le moteur : PGlite ou un serveur réel. « base(modele) » rend { exec } ; exec rend le message d'erreur, ou "" ----------------------------
let moteur;
if (process.env.PGBIN) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "abo-pg-")), bin = (x) => path.join(process.env.PGBIN, x), env = { ...process.env, LC_ALL: "C", PGOPTIONS: "-c client_min_messages=error" };
  execFileSync(bin("initdb"), ["-D", `${tmp}/d`, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"], { env, stdio: "ignore" });
  execFileSync(bin("pg_ctl"), ["-D", `${tmp}/d`, "-w", "-l", `${tmp}/journal`, "-o", `-c listen_addresses='' -c fsync=off -k ${tmp}`, "start"], { env, stdio: "ignore" });
  process.on("exit", () => { spawnSync(bin("pg_ctl"), ["-D", `${tmp}/d`, "-m", "immediate", "stop"], { env, stdio: "ignore" }); fs.rmSync(tmp, { recursive: true, force: true }); });
  const psql = (b, sql) => { const r = spawnSync(bin("psql"), ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-h", tmp, "-U", "postgres", "-d", b, "-f", "-"], { env, input: sql, encoding: "utf8", maxBuffer: 1 << 28 }); return r.status === 0 ? "" : r.stderr.trim() || `code ${r.status}`; };
  let n = 0;
  moteur = { nom: execFileSync(bin("postgres"), ["--version"], { encoding: "utf8" }).trim(), base: async (modele) => { const b = `essai_${++n}`; const e = psql("postgres", `create database ${b}${modele ? ` template ${modele.b}` : ""}`); if (e) throw new Error(e); return { b, exec: async (sql) => psql(b, sql), fermer: async () => void psql("postgres", `drop database ${b}`) }; } };
} else {
  const { PGlite } = await import("@electric-sql/pglite");
  moteur = { nom: "PGlite", base: async (modele) => { const db = modele ? await PGlite.create({ loadDataDir: await modele.image() }) : new PGlite(); return { exec: async (sql) => { try { await db.exec(sql); return ""; } catch (e) { await db.exec("rollback; reset role").catch(() => {}); return e.message; } }, image: () => db.dumpDataDir("none"), fermer: () => db.close() }; } };
}
console.log(`== ${moteur.nom} ==`);

// ---- La base d'avant : toutes les autres migrations, trois organisations -------------------------------------------------------------------
const doit = async (b, sql, quoi) => { const e = await b.exec(sql); if (e) throw new Error(`${quoi} : ${e}`); };
const A = { org: "aaaaaaaa-0000-4000-8000-000000000001", ent: "aaaaaaaa-0000-4000-8000-000000000002", u: "aaaaaaaa-0000-4000-8000-000000000003", e: "aaaaaaaa-0000-4000-8000-000000000004" };
const B = { org: "bbbbbbbb-0000-4000-8000-000000000001", ent: "bbbbbbbb-0000-4000-8000-000000000002", u: "bbbbbbbb-0000-4000-8000-000000000003", e: "bbbbbbbb-0000-4000-8000-000000000004" };
const ED = "eeeeeeee-0000-4000-8000-000000000001";
const modele = await moteur.base();
await doit(modele, HARNAIS_SUPABASE, "harnais");
await doit(modele, lire("schema.sql"), "schema");
await doit(modele, lire("donnees-ztp-depart.sql"), "données de départ");
// Le lot se joue entre celles d'avant et celles d'après : ni la 248, ni la 249, ni le lot. Les suivantes du dépôt ne dépendent pas d'eux.
for (const f of toutes) if (![248, 249].includes(numero(f)) && !LOT.includes(f)) await doit(modele, lire(f), f);
await doit(modele, [[A, "Alizé"], [B, "Bora"]].map(([x, n]) => `
insert into organisations (id, nom, fuseau, langue, statut) values ('${x.org}', '${n}', 'UTC', 'fr', 'actif');
insert into entites (id, nom, slug, actif, ordre, organisation_id) values ('${x.ent}', '${n}', 'p-${x.org.slice(0, 4)}', true, 1, '${x.org}');
insert into auth.users (id, email) values ('${x.u}', 'admin@${x.org.slice(0, 4)}.test'), ('${x.e}', 'employe@${x.org.slice(0, 4)}.test');
update profils set organisation_id = '${x.org}', super_admin = user_id = '${x.u}', actif = true, nom = '${n}' where user_id in ('${x.u}', '${x.e}');
insert into clients (entite_id, prenom, nom) values ('${x.ent}', 'Cliente', 'Fictive ${n}');`).join("\n") + `
insert into auth.users (id, email) values ('${ED}', 'editeur@logiciel.test');
update profils set plateforme = true where user_id = '${ED}';`, "organisations");

// ---- 1. Les deux propriétés, jugées dans un bloc qui s'annule lui-même ------------------------------------------------------------------------
const JUGER = `
do $juge$
declare
  faute text := '';
  r jsonb;
  t text;
  prive text[] := array['abonnements_historique', 'abonnements_encaissements'];
  x record;
begin
  foreach t in array prive loop
    if to_regclass('public.' || t) is null then prive := array_remove(prive, t); end if;
  end loop;
  for x in select * from (values ('${A.org}'::uuid, '${A.u}', 'Alizé', false), ('${B.org}'::uuid, '${B.u}', 'Bora', true)) v(org, u, nom, suspendre) loop
    if 'abonnements_historique' = any (prive) then execute 'insert into abonnements_historique (organisation_id, genre, motif) values ($1, ''reglage'', ''NOTE PRIVEE'')' using x.org; end if;
    if 'abonnements_encaissements' = any (prive) then execute 'insert into abonnements_encaissements (id, organisation_id, recu_le, montant, devise, moyen, reference) values (gen_random_uuid(), $1, ''2026-12-01'', 1, ''EUR'', ''x'', ''NOTE PRIVEE'')' using x.org; end if;
    if x.suspendre then
      if to_regprocedure('public.organisation_transition(uuid,text,text,boolean)') is null then update organisations set statut = 'suspendu' where id = x.org;
      else execute 'select organisation_transition($1, ''suspendu'', ''NOTE PRIVEE'')' using x.org; end if;
    end if;
    continue when to_regprocedure('public.export_tables(uuid)') is null;
    perform set_config('request.jwt.claim.sub', x.u, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', json_build_object('sub', x.u, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    set local role authenticated;
    begin
      execute 'select export_tables()' into r;
      if not exists (select 1 from jsonb_array_elements(r -> 'tables') e where e ->> 'table' = 'clients' and (e ->> 'lignes')::int = 1) then faute := faute || format(' [%s : ses clients manquent à l''export]', x.nom); end if;
      for t in select e ->> 'table' from jsonb_array_elements(r -> 'tables') e loop
        if t in ('abonnements_historique', 'abonnements_encaissements') then faute := faute || format(' [%s : %s est dans l''export]', x.nom, t); end if;
        execute 'select export_page($1)' into r using t;
        if r::text like '%NOTE PRIVEE%' then faute := faute || format(' [%s : %s rend une note de l''éditeur]', x.nom, t); end if;
      end loop;
    exception when others then faute := faute || format(' [%s : export refusé, %s]', x.nom, sqlerrm); end;
    foreach t in array prive loop
      begin execute 'select export_page($1)' into r using t; faute := faute || format(' [%s : export_page(%s) répond]', x.nom, t); exception when others then null; end;
    end loop;
    begin
      execute 'select demander_fermeture($1)' using x.nom;
      execute 'select to_jsonb(noter_export())' into r;
      if r <> 'true' then faute := faute || format(' [%s : export non noté]', x.nom); end if;
      execute 'select annuler_fermeture()';
    exception when others then faute := faute || format(' [%s : départ refusé, %s]', x.nom, sqlerrm); end;
    reset role;
    perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
  end loop;
  raise exception 'JUGE%', faute;
end
$juge$;`;
const juger = async (b) => { const e = await b.exec(JUGER); const m = e.match(/JUGE([\s\S]*)/); return m ? m[1].split("\nCONTEXT")[0].trim() : `le juge n'a pas fini : ${e}`; };
const ordres = [];
for (let i = 0; i <= 4; i++) for (let j = i; j <= 4; j++) { const o = [250, 251, 252, 253]; o.splice(j, 0, 249); o.splice(i, 0, 248); ordres.push(o); }
ok(ordres.length === 15 && (await juger(modele)) === "", "quinze ordres, et le juge ne dit rien sur la base d'avant");
let derniere = null, jugements = 0;
for (const o of ordres) {
  const b = await moteur.base(modele), fautes = [];
  for (const n of o) {
    const e = await b.exec(textes[n]);
    if (e) { fautes.push(`${n} refusée : ${e.slice(0, 200)}`); break; }
    const j = await juger(b); jugements++;
    if (j) fautes.push(`après la ${n} :${j}`);
  }
  // Rejouer la 249 seule, plus tard, n'ouvre rien non plus.
  if (!fautes.length) { const e = await b.exec(textes[249]); const j = e || (await juger(b)); jugements++; if (j) fautes.push(`249 rejouée : ${j}`); }
  ok(!fautes.length, `${o.join(", ")}, puis 249 rejouée${fautes.length ? " ; " + fautes.join(" | ").slice(0, 700) : ""}`);
  if (o === ordres[0]) derniere = b; else await b.fermer();
}
console.log(`  ${jugements} états jugés`);
{
  const b = await moteur.base(modele);
  for (const n of [250, 251, 252, 253]) await doit(b, textes[n], String(n));
  if (await b.exec("alter event trigger abonnement_ddl disable")) ok(false, "pas de déclencheur d'événement abonnement_ddl");
  else {
    await doit(b, textes[248] + textes[249], "248 et 249");
    const j = await juger(b);
    ok(/Alizé : abonnements_historique est dans l'export/.test(j) && /Bora : export refusé/.test(j), `témoin : le déclencheur coupé, les deux propriétés tombent${j ? "" : " ; rien vu"}`);
    await doit(b, "select poser_verrou_abonnement()", "rattrapage");
    ok((await juger(b)) === "", "et poser_verrou_abonnement() les rend");
    // Une 249 réécrite autrement : l'ordre s'arrête, il ne laisse pas une fonction sans raccord.
    await doit(b, "alter event trigger abonnement_ddl enable", "déclencheur remis");
    const e = await b.exec("create or replace function export_exclues() returns text[] language sql immutable as $$ select array['autre_table'] $$");
    ok(/a changé de forme/.test(e) && /organisation_du_compte\(\) et administre_son_compte\(\), ou redéfinissez abonnement_raccorder\(\)/.test(e) && (await juger(b)) === "", "une définition que la greffe ne reconnaît pas est refusée, le message dit quoi écrire, la base ne bouge pas");
    // Une forme inconnue déjà en place (posée déclencheur coupé) n'arrête pas une table sans rapport.
    await doit(b, "alter event trigger abonnement_ddl disable; alter function export_exclues() rename to export_exclues_v6; create function export_exclues() returns text[] language sql immutable as $$ select array['autre_table'] $$; alter event trigger abonnement_ddl enable", "forme inconnue");
    const table = await b.exec("create table sans_rapport_v6 (id int)");
    ok(table === "", `une fonction du départ dans une forme inconnue n'arrête pas la création d'une table${table ? " ; " + table.slice(0, 200) : ""}`);
    await doit(b, "alter event trigger abonnement_ddl disable; drop function export_exclues(); alter function export_exclues_v6() rename to export_exclues; alter event trigger abonnement_ddl enable", "remise");
    // Un rôle qui n'est pas le propriétaire de la base : sa table passe, le contrôle la nomme, et elle n'empêche pas de verrouiller les autres.
    const autre = await b.exec("create role autre_role_v6; grant usage, create on schema public to autre_role_v6; set role autre_role_v6; create table table_d_un_autre_v6 (id int); reset role;");
    ok(autre === "", `un autre rôle crée sa table sans être arrêté${autre ? " ; " + autre.slice(0, 200) : ""}`);
    const nommee = await b.exec("do $$ begin if abonnement_tables_sans_verrou() <> array['table_d_un_autre_v6'] then raise exception 'sans verrou : %', abonnement_tables_sans_verrou(); end if; end $$");
    ok(nommee === "", `… et le contrôle la nomme, elle seule${nommee ? " ; " + nommee.slice(0, 300) : ""}`);
    await doit(b, "grant execute on function poser_verrou_abonnement(), verifier_verrou_abonnement(), abonnement_tables_sans_verrou(), verrou_abonnement_exemptions(), abonnement_raccorder(boolean) to autre_role_v6; create table table_du_proprietaire_v6 (id int); drop trigger a_verrou_abonnement on table_du_proprietaire_v6", "rôle étroit");
    const etroit = await b.exec("set role autre_role_v6; select verifier_verrou_abonnement()");
    ok(/table\(s\) sans verrou de lecture seule : table_du_proprietaire_v6\./.test(etroit), `la migration suivante échoue et nomme la table qu'elle ne peut pas verrouiller ; celles qu'elle peut le sont${/table_du_proprietaire_v6\./.test(etroit) ? "" : " ; " + etroit.slice(0, 400)}`);
    // Une panne quelconque de la pose n'arrête pas une création.
    await doit(b, "alter function poser_verrou_abonnement() rename to poser_v6; create function poser_verrou_abonnement() returns integer language plpgsql as $$ begin raise exception 'panne'; end $$", "panne de la pose");
    const panne = await b.exec("create table pendant_la_panne_v6 (id int)");
    ok(panne === "", `la pose des verrous en panne n'arrête pas une création de table${panne ? " ; " + panne.slice(0, 200) : ""}`);
    // Une panne dans le corps même du déclencheur non plus ; une fonction du départ, elle, est toujours refusée.
    const corps = async (avant, apres) => doit(b, `do $x$ declare d text := pg_get_functiondef('abonnement_ddl()'::regprocedure); begin if position($a$${avant}$a$ in d) = 0 then raise exception 'ancre perdue'; end if; execute replace(d, $a$${avant}$a$, $b$${apres}$b$); end $x$`, "corps du déclencheur");
    const ANCRE = "perform set_config('gestion.raccord', 'oui', true);";
    await corps(ANCRE, ANCRE + " perform 1 / 0;");
    const division = await b.exec("create table pendant_la_division_v6 (id int)"), fonction = await b.exec("create or replace function noter_export(p_manquants integer default 0, p_org uuid default null) returns boolean language sql as $$ select true $$");
    ok(division === "" && /division by zero/.test(fonction), `une panne dans le déclencheur n'arrête pas une création de table, et refuse toujours une fonction du départ${division ? " ; " + division.slice(0, 200) : ""}${fonction ? "" : " ; fonction acceptée"}`);
    await corps(ANCRE + " perform 1 / 0;", ANCRE);
    // La toute première instruction en panne, avant de savoir quel ordre passe : une table passe encore, une fonction du départ non.
    const DEBUT = "if coalesce(current_setting('gestion.raccord', true), '') = 'oui' then return; end if;";
    await doit(b, "alter event trigger abonnement_ddl disable", "coupé");
    await corps(DEBUT, "perform 1 / 0; " + DEBUT);
    await doit(b, "alter event trigger abonnement_ddl enable", "remis");
    const debut = await b.exec("create table panne_au_debut_v6 (id int)"), fonction2 = await b.exec("create or replace function noter_export(p_manquants integer default 0, p_org uuid default null) returns boolean language sql as $$ select true $$");
    ok(debut === "" && /division by zero/.test(fonction2), `une panne à la première ligne du déclencheur non plus${debut ? " ; " + debut.slice(0, 200) : ""}${fonction2 ? "" : " ; fonction acceptée"}`);
    await doit(b, "alter event trigger abonnement_ddl disable", "coupé");
    await corps("perform 1 / 0; " + DEBUT, DEBUT);
    await doit(b, "alter event trigger abonnement_ddl enable; drop table panne_au_debut_v6", "remise");
    await doit(b, "drop table pendant_la_division_v6", "remise");
    await doit(b, "drop function poser_verrou_abonnement(); alter function poser_v6() rename to poser_verrou_abonnement; reset role; select verifier_verrou_abonnement(); drop owned by autre_role_v6; drop role autre_role_v6; drop table pendant_la_panne_v6, table_du_proprietaire_v6", "remise");
    await doit(b, "create table table_neuve_v6 (id int)", "table neuve");
    const v = await b.exec("do $$ begin if not exists (select 1 from pg_trigger where tgrelid = 'table_neuve_v6'::regclass and tgname = 'a_verrou_abonnement') then raise exception 'sans verrou'; end if; end $$");
    ok(v === "", "une table créée plus tard est verrouillée aussitôt, sans appel ni tâche planifiée");
  }
  await b.fermer();
}
{
  // Un rôle sans droit de créer un déclencheur d'événement : la 250 refuse l'ordre dangereux, et passe si le départ est déjà là.
  const prive = textes[250].replace("create event trigger abonnement_ddl on", "raise exception using errcode = '42501', message = 'refusé'; create event trigger abonnement_ddl on");
  const b = await moteur.base(modele);
  ok(/Jouer d'abord les migrations 248 et 249/.test(await b.exec(prive)), "sans droit de créer le déclencheur : la 250 refuse de passer avant les 248 et 249");
  await doit(b, textes[248] + textes[249], "248 et 249");
  ok((await b.exec(prive)) === "" && (await juger(b)) === "", "… et passe après elles");
  await b.fermer();
}

// ---- 2. L'échéance --------------------------------------------------------------------------------------------------------------------------
const b = derniere;
const SUITES = 250;
const e2 = await b.exec(`
do $$
declare
  j date := jour_organisation('${A.org}');
  ids uuid[]; dates date[]; vivants boolean[];
  depart date; attendue date; lue date; d date; id uuid;
  k integer; i integer; n integer; gestes integer := 0; annulations integer := 0; tirage numeric; trace text;
begin
  perform setseed(0.4242);
  perform set_config('request.jwt.claim.sub', '${ED}', true), set_config('request.jwt.claim.role', 'authenticated', true);
  for k in 1..${SUITES} loop
    ids := '{}'; dates := '{}'; vivants := '{}'; trace := '';
    -- Le départ : une date posée à la main, ou aucune.
    d := case when random() < 0.2 then null else j + (random() * 60)::int + 1 end;
    perform editeur_regler_abonnement('${A.org}', jsonb_build_object('prochaine_echeance', d));
    select prochaine_echeance into depart from abonnements_organisation where organisation_id = '${A.org}';
    if depart is distinct from d then raise exception 'suite % : départ % au lieu de %', k, depart, d; end if;
    n := 2 + (random() * 8)::int;
    -- Des gestes mêlés, puis tout ce qui vit encore s'annule au hasard.
    while n > 0 or true = any (vivants) loop
      tirage := random();
      if n > 0 and (tirage < 0.65 or not true = any (vivants)) then
        n := n - 1; id := gen_random_uuid(); d := null;
        if tirage < 0.1 then perform editeur_noter_encaissement('${A.org}', id, jsonb_build_object('recu_le', j, 'montant', -5, 'devise', 'EUR', 'moyen', 'x'));
        elsif tirage < 0.2 then perform editeur_noter_encaissement('${A.org}', id, jsonb_build_object('recu_le', j, 'montant', 3, 'devise', 'EUR', 'moyen', 'x'));
        else
          -- Souvent la même échéance qu'un autre : plusieurs règlements pour la même période.
          d := case when random() < 0.3 and cardinality(dates) > 0 then coalesce(dates[1 + (random() * (cardinality(dates) - 1))::int], j + 30) else j - 300 + (random() * 700)::int end;
          perform editeur_noter_encaissement('${A.org}', id, jsonb_build_object('recu_le', j, 'montant', 10, 'devise', 'EUR', 'moyen', 'x', 'echeance', d));
        end if;
        ids := ids || id; dates := array_append(dates, d); vivants := vivants || true; trace := trace || format(' +%s:%s', cardinality(ids), d);
      else
        loop i := 1 + floor(random() * cardinality(ids))::int; exit when vivants[i]; end loop;
        perform editeur_annuler_encaissement(ids[i], 'essai'); vivants[i] := false; annulations := annulations + 1; trace := trace || format(' -%s', i);
      end if;
      gestes := gestes + 1;
      attendue := depart;
      for i in 1..cardinality(ids) loop if vivants[i] then attendue := greatest(attendue, dates[i]); end if; end loop;
      select prochaine_echeance into lue from abonnements_organisation where organisation_id = '${A.org}';
      if lue is distinct from attendue then raise exception 'suite % :% donne % au lieu de %', k, trace, lue, attendue; end if;
    end loop;
    if lue is distinct from depart then raise exception 'suite % : tout annulé, % au lieu de %', k, lue, depart; end if;
  end loop;
  raise exception 'FINI % suites, % gestes, % annulations', ${SUITES}, gestes, annulations;
end $$;`);
ok(/FINI/.test(e2), `échéance : ${(e2.match(/FINI ([^\n]*)/) || [0, e2.slice(0, 400)])[1]} ; après chaque geste elle vient de la liste entière, tout annulé elle revient au départ`);
// Les bords : une date posée à la main, un remboursement qui en demande une.
// Les mêmes règlements saisis dans des ordres différents, dates passées et à venir mêlées : le même résultat, jamais avant la date de départ.
const eo = await b.exec(`
do $$
declare
  j date := jour_organisation('${A.org}');
  dates date[]; ordre integer[]; ids uuid[]; depart date; premier date; v date; k integer; p integer; i integer; id uuid; paires integer := 0;
begin
  perform setseed(0.2121);
  perform set_config('request.jwt.claim.sub', '${ED}', true);
  for k in 1..80 loop
    depart := case when random() < 0.25 then null else j + (random() * 90)::int + 1 end;
    dates := (select array_agg(case when random() < 0.2 then null else j - 400 + (random() * 800)::int end) from generate_series(1, 2 + (random() * 5)::int));
    perform editeur_regler_abonnement('${A.org}', jsonb_build_object('prochaine_echeance', depart));
    for p in 1..4 loop
      -- Par date croissante, décroissante, puis au hasard.
      ordre := (select array_agg(n order by case p when 1 then dates[n] - date '2000-01-01' when 2 then date '2000-01-01' - dates[n] else random() * 1000 end nulls last) from generate_subscripts(dates, 1) n);
      ids := '{}';
      foreach i in array ordre loop
        id := gen_random_uuid(); ids := ids || id;
        perform editeur_noter_encaissement('${A.org}', id, jsonb_build_object('recu_le', least(coalesce(dates[i], j) - 30, j), 'montant', 10, 'devise', 'EUR', 'moyen', 'x', 'echeance', dates[i]));
      end loop;
      select prochaine_echeance into v from abonnements_organisation where organisation_id = '${A.org}';
      if p = 1 then premier := v; elsif v is distinct from premier then raise exception 'jeu %, ordre % : % au lieu de %', k, ordre, v, premier; else paires := paires + 1; end if;
      if v is distinct from greatest(depart, (select max(d) from unnest(dates) d)) then raise exception 'jeu % : % n''est pas la plus tardive', k, v; end if;
      if depart is not null then
        perform abonnement_echeances();
        if (select statut from organisations o where o.id = '${A.org}') <> 'actif' then raise exception 'jeu % : l''agence est fermée alors que son échéance est le %', k, v; end if;
      end if;
      foreach id in array ids loop perform editeur_annuler_encaissement(id, 'x'); end loop;
      select prochaine_echeance into v from abonnements_organisation where organisation_id = '${A.org}';
      if v is distinct from depart then raise exception 'jeu % : départ perdu', k; end if;
    end loop;
  end loop;
  raise exception 'FINI % jeux de règlements, % comparaisons', 80, paires;
end $$;`);
ok(/FINI/.test(eo), `échéance : ${(eo.match(/FINI ([^\n]*)/) || [0, eo.slice(0, 400)])[1]} ; l'ordre de saisie ne change pas le résultat et un ancien règlement ne ferme jamais l'agence`);
const e3 = await b.exec(`
do $$
declare j date := jour_organisation('${A.org}'); a uuid := gen_random_uuid(); c uuid := gen_random_uuid(); v date;
begin
  perform set_config('request.jwt.claim.sub', '${ED}', true);
  perform editeur_noter_encaissement('${A.org}', a, jsonb_build_object('recu_le', j, 'montant', 10, 'devise', 'EUR', 'moyen', 'x', 'echeance', j + 30));
  perform editeur_noter_encaissement('${A.org}', c, jsonb_build_object('recu_le', j, 'montant', 10, 'devise', 'EUR', 'moyen', 'x', 'echeance', j + 60));
  -- Une date posée à la main entre-temps l'emporte, et un encaissement plus ancien annulé ne la bouge pas.
  perform editeur_regler_abonnement('${A.org}', jsonb_build_object('prochaine_echeance', j + 90));
  v := editeur_annuler_encaissement(a, 'x'); if v <> j + 90 then raise exception 'date posée à la main perdue : %', v; end if;
  v := editeur_annuler_encaissement(c, 'x'); if v <> j + 90 then raise exception 'date posée à la main perdue : %', v; end if;
  -- Un ancien règlement saisi après coup, avec sa propre échéance passée : rien ne recule, et le passage daté suivant ne ferme pas l'agence.
  perform editeur_noter_encaissement('${A.org}', gen_random_uuid(), jsonb_build_object('recu_le', j, 'montant', 10, 'devise', 'EUR', 'moyen', 'x', 'echeance', j + 180));
  perform editeur_noter_encaissement('${A.org}', gen_random_uuid(), jsonb_build_object('recu_le', j - 180, 'montant', 10, 'devise', 'EUR', 'moyen', 'x', 'echeance', j - 150));
  select prochaine_echeance into v from abonnements_organisation where organisation_id = '${A.org}'; if v <> j + 180 then raise exception 'un ancien règlement saisi après coup recule l''échéance à %', v; end if;
  perform abonnement_echeances(); if (select statut from organisations where id = '${A.org}') <> 'actif' then raise exception 'et ferme l''agence'; end if;
  -- L'éditeur peut toujours la ramener à la main.
  perform editeur_regler_abonnement('${A.org}', jsonb_build_object('prochaine_echeance', j + 20));
  select prochaine_echeance into v from abonnements_organisation where organisation_id = '${A.org}'; if v <> j + 20 then raise exception 'la date écrite à la main ne s''applique pas : %', v; end if;
  begin perform editeur_noter_encaissement('${A.org}', gen_random_uuid(), jsonb_build_object('recu_le', j, 'montant', -5, 'devise', 'EUR', 'moyen', 'x', 'echeance', j + 400)); raise exception 'remboursement avec échéance accepté';
  exception when sqlstate '22023' then null; end;
  begin insert into abonnements_encaissements (id, organisation_id, recu_le, montant, devise, moyen, echeance) values (gen_random_uuid(), '${A.org}', j, -5, 'EUR', 'x', j); raise exception 'ligne négative avec échéance acceptée';
  exception when check_violation then null; end;
  raise exception 'FINI';
end $$;`);
ok(/FINI/.test(e3), `une date posée à la main l'emporte sur les encaissements d'avant ; un ancien règlement saisi après coup ne recule rien ; un remboursement ne pose jamais d'échéance${/FINI/.test(e3) ? "" : " ; " + e3.slice(0, 300)}`);

// ---- 3. Comptes en lecture seule, plafond, réglage d'effacement -------------------------------------------------------------------------------
const e4 = await b.exec(`
create function autre_fonction_v6() returns void language plpgsql security definer set search_path = public as $$ begin update clients set notes = 'x'; end $$;
create function effacer_personne(p_essai integer) returns void language plpgsql security definer set search_path = public as $$ begin update clients set notes = 'x'; end $$;
grant execute on function autre_fonction_v6(), effacer_personne(integer) to authenticated;
do $$
declare faute text := ''; s text; n integer;
begin
  perform organisation_transition('${B.org}', 'lecture_seule', 'essai');
  perform set_config('request.jwt.claim.sub', '${B.u}', true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', '{"sub": "${B.u}", "role": "authenticated", "aal": "aal2"}', true);
  set local role authenticated;
  foreach s in array array['super_admin = true', 'nom = ''Autre''', 'actif = true'] loop
    if s = 'actif = true' then update profils set actif = false where user_id = '${B.e}'; get diagnostics n = row_count; if n <> 1 then faute := faute || ' retirer un accès refusé'; end if; end if;
    begin execute format('update profils set %s where user_id = %L', s, '${B.e}'); faute := faute || ' accepté : ' || s; exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('gestion.effacement', 'oui', true);
  foreach s in array array['update clients set notes = ''effacer_personne(''', 'select autre_fonction_v6()', 'insert into clients (entite_id, prenom, nom) values (''${B.ent}'', ''a'', ''b'')'] loop
    begin execute s; faute := faute || ' drapeau posé par le compte, accepté : ' || s; exception when insufficient_privilege then null; end;
  end loop;
  begin perform effacer_personne(1); exception when others then faute := faute || ' effacement refusé : ' || sqlerrm; end;
  reset role;
  for s in select r from unnest(array['authenticated', 'anon', 'service_role']) r where has_function_privilege(r, 'abonnement_echeances(boolean)', 'execute') loop faute := faute || ' plafond ouvert à ' || s; end loop;
  raise exception 'FINI%', faute;
end $$;`);
ok(/FINI\s*(\n|$)/.test(e4), `lecture seule : un compte se retire mais ne se promeut, ne se réactive ni ne se renomme ; le réglage d'effacement posé par le compte n'ouvre rien ; le plafond n'est ouvert à aucun rôle${/FINI\s*(\n|$)/.test(e4) ? "" : " ; " + e4.slice(0, 500)}`);
// ---- 4. Les gardes qui comparent à mon_organisation() --------------------------------------------------------------------------------------------
// Les cinq fonctions nommées par la revue, jouées par une administration suspendue, sans organisation puis désactivée, avec l'identifiant de l'autre agence puis
// NULL : refus ou réponse vide. « ouvertes » : le même juge, est_super_admin() et les gardes remises comme avant la 251 ; il doit les voir toutes.
const gardes = (ouvrir) => `
do $$
declare faute text := ''; s text; a record; c record; r jsonb; d text; site uuid; e text;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into sites (organisation_id, nom, origines, marques) values ('${A.org}', 'Site A', '{https://a.test}', '{p-aaaa}') returning id into site;
  perform set_config('session_replication_role', 'origin', true);
  ${ouvrir ? `execute 'create or replace function est_super_admin() returns boolean language sql stable security definer set search_path = public as $x$ select coalesce((select super_admin from profils where user_id = auth.uid()), false) $x$';
  for d in select regexp_replace(pg_get_functiondef(oid), 'coalesce\\(((?:\\w+(?:\\.\\w+)?|mon_organisation\\(\\)) = (?:mon_organisation|organisation_editrice)\\(\\)), false\\)', '\\1', 'g') from pg_proc where pronamespace = 'public'::regnamespace and proname in ('assistant_budget_etat', 'regler_plafond_assistant', 'sauvegarde_etat', 'etat_mise_en_route', 'site_poser_turnstile') loop execute d; end loop;` : ""}
  for a in select * from (values ('suspendue', 1), ('sans organisation', 2), ('désactivée', 3)) v(nom, n) loop
    perform set_config('session_replication_role', 'replica', true);
    update organisations set statut = case when a.n = 1 then 'suspendu' else 'actif' end where id = '${B.org}';
    update profils set actif = a.n <> 3, organisation_id = case when a.n = 2 then null else '${B.org}'::uuid end, acces = case when a.n = 1 then 'coupe' else 'complet' end where user_id = '${B.u}';
    perform set_config('session_replication_role', 'origin', true);
    for c in select * from (values ('assistant_budget_etat', 'select to_jsonb(assistant_budget_etat())'), ('sauvegarde_etat', 'select to_jsonb(sauvegarde_etat())'), ('regler_plafond_assistant', 'select to_jsonb(''réglé''::text) from regler_plafond_assistant(5, 80::smallint)'),
      ('regler_plafond_assistant NULL', 'select to_jsonb(''réglé''::text) from regler_plafond_assistant(null, null)'), ('etat_mise_en_route', 'select jsonb_agg(x) from etat_mise_en_route(''${A.org}'') x'), ('etat_mise_en_route NULL', 'select jsonb_agg(x) from etat_mise_en_route(null) x'),
      ('site_poser_turnstile', format('select to_jsonb(site_poser_turnstile(%L, ''cle-inventee''))', site)), ('site_poser_turnstile NULL', 'select to_jsonb(site_poser_turnstile(null, null))')) v(nom, appel) loop
      perform set_config('request.jwt.claim.sub', '${B.u}', true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', '{"sub": "${B.u}", "role": "authenticated", "aal": "aal2"}', true);
      begin
        set local role authenticated;
        execute c.appel into r;
        if r is not null and r not in ('null', 'false', '[]', '{}') then faute := faute || format(' [%s, %s : %s]', c.nom, a.nom, left(r::text, 60)); end if;
        raise exception 'annuler' using errcode = 'ZZ001';
      exception when sqlstate 'ZZ001' or insufficient_privilege then null;
        when others then faute := faute || format(' [%s, %s : pas un refus de droit, %s]', c.nom, a.nom, sqlerrm); end;
      reset role;
    end loop;
    if a_permission('${B.ent}', null) is null or a_permission(null, 'clients.lire') is null or est_super_admin() is null then faute := faute || format(' [%s : un droit inconnu au lieu de refusé]', a.nom); end if;
  end loop;
  raise exception 'GARDES%', faute;
end $$;`;
{
  const lire4 = (e) => (e.match(/GARDES([^\n]*)/) || [0, `n'a pas fini : ${e.slice(0, 400)}`])[1].trim();
  const ferme = lire4(await b.exec(gardes(false))), ouverte = lire4(await b.exec(gardes(true)));
  ok(ferme === "", `cinq gardes, trois comptes sans droit, identifiant donné ou NULL : refus partout, et aucun droit « inconnu »${ferme ? " ; " + ferme : ""}`);
  const vues = ["assistant_budget_etat", "sauvegarde_etat", "regler_plafond_assistant", "etat_mise_en_route", "site_poser_turnstile"].filter((f) => ouverte.includes(`[${f}, `));
  ok(vues.length === 5, `témoin : droit d'administration laissé sans organisation, les cinq se voient (${vues.length} sur 5${vues.length < 5 ? " ; " + ouverte.slice(0, 600) : ""})`);
}
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
