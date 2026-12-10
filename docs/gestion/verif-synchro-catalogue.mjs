// Synchronisation de l'écran et dates de modification (migration 322), sur un Postgres en mémoire après toutes les migrations.
// Le vrai magasin de l'écran (store-supabase.mjs) lit et écrit dans cette base par un petit PostgREST, avec le compte et les règles de lecture de
// chaque personne. Deux sessions : ce que l'une change, l'autre doit le voir à sa synchronisation suivante, sans attendre les quinze minutes.
// 1. Les tables gardées en mémoire d'une synchronisation à l'autre ne sont pas écrites ici : on regarde lesquelles l'écran ne relit pas. Une table
//    ajoutée au catalogue, ou gardée par un autre moyen, est donc jugée d'elle-même.
// 2. Chacune porte updated_at, obligatoire, avec une valeur par défaut, et un déclencheur sans condition qui la pose à l'ajout
//    et à chaque modification (une ligne importée avec sa propre date, ancienne ou future, fausserait sinon le marqueur : R464-01).
// 3. Chacune est changée de toutes les façons : écran, fonction security definer, déclencheur d'une autre table, clé de service, import, suppression.
// 4. Toute table où l'écran demande « ce qui a changé depuis » (filtre sur updated_at) porte la colonne et le déclencheur à la modification.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-synchro-catalogue.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, horsEtatFinal, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC || new URL("../../src/gestion/js/", import.meta.url).href;
const { creer } = await import(new URL("store-supabase.mjs", SRC));
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M = "migration-322-catalogue-dates.sql";

const db = new PGlite();
const q = async (s, p) => (await db.query(s, p)).rows;
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avecRejeu(migrationsDuDepot(), M)) await db.exec(lire(f));
ok(true, "toutes les migrations jouées, la 322 deux fois de suite");

// ---------- Un petit PostgREST : chaque requête dans sa transaction, avec le compte de la session ----------
let file = Promise.resolve();
const tour = (fn) => (file = file.then(fn, fn));
const ident = (c) => c.split(",").map((x) => (x.trim() === "*" ? "*" : `"${x.trim()}"`)).join(", ");
const valeur = (v) => (v === null || v === undefined ? "null" : typeof v === "object" ? `'${JSON.stringify(v).replaceAll("'", "''")}'` : `'${String(v).replaceAll("'", "''")}'`);
function client(compte, { role = "authenticated" } = {}) {
  const lectures = [];
  const enBase = (fn) => tour(async () => {
    await db.exec(`begin; set local role ${role}; select set_config('request.jwt.claim.sub', '${compte || ""}', true)`);
    try {
      const r = await fn();
      await db.exec("commit");
      return { data: null, error: null, ...r };
    } catch (e) {
      await db.exec("rollback");
      return { data: null, count: null, error: { code: e.code, message: e.message } };
    }
  });
  const from = (t) => {
    const e = { op: "select", cols: "*", ou: [], tri: [], suite: "" };
    const r = {
      select(cols = "*", o = {}) { if (e.op === "select") Object.assign(e, { cols, head: !!o.head, compte: !!o.count }); return r; },
      insert(l) { return Object.assign(e, { op: "insert", l }), r; }, upsert(l, o = {}) { return Object.assign(e, { op: "upsert", l, cible: o.onConflict || "id" }), r; },
      update(l) { return Object.assign(e, { op: "update", l }), r; }, delete() { return (e.op = "delete"), r; },
      eq(c, v) { return e.ou.push(`"${c}" = ${valeur(v)}`), r; }, gte(c, v) { return e.ou.push(`"${c}" >= ${valeur(v)}`), r; }, gt(c, v) { return e.ou.push(`"${c}" > ${valeur(v)}`), r; },
      in(c, v) { return e.ou.push(v.length ? `"${c}" in (${v.map(valeur)})` : "false"), r; }, or() { return r; }, is(c) { return e.ou.push(`"${c}" is null`), r; },
      order(c, o = {}) { return e.tri.push(`"${c}" ${o.ascending === false ? "desc" : "asc"}`), r; },
      limit(n) { return (e.suite = ` limit ${n}`), r; }, range(a, b) { return (e.suite = ` limit ${b - a + 1} offset ${a}`), r; },
      single() { return (e.un = true), r; }, maybeSingle() { return (e.un = true), r; },
      then(bien, mal) { return enBase(jouer).then(bien, mal); },
    };
    const ou = () => (e.ou.length ? ` where ${e.ou.join(" and ")}` : "");
    async function jouer() {
      const rendre = (l) => ({ data: e.un ? l[0] ?? null : l });
      if (e.op === "select") {
        lectures.push({ t, lignes: !e.head && e.cols !== "updated_at" });
        const count = e.compte ? (await q(`select count(*)::int n from "${t}"${ou()}`))[0].n : null;
        if (e.head) return { count };
        return { ...rendre((await q(`select coalesce(json_agg(x), '[]') j from (select ${ident(e.cols)} from "${t}"${ou()}${e.tri.length ? ` order by ${e.tri.join(", ")}` : ""}${e.suite}) x`))[0].j), count };
      }
      if (e.op === "delete") return rendre(await q(`delete from "${t}"${ou()} returning id`));
      if (e.op === "update") return rendre((await q(`with x as (update "${t}" set ${Object.entries(e.l).map(([c, v]) => `"${c}" = ${valeur(v)}`).join(", ")}${ou()} returning *) select to_json(x) j from x`)).map((x) => x.j));
      // Comme PostgREST : les colonnes de toutes les lignes, celle qui manque à une ligne est nulle.
      const lignes = [e.l].flat(), cols = [...new Set(lignes.flatMap((l) => Object.keys(l)))];
      const conflit = e.op === "upsert" ? ` on conflict (${ident(e.cible)}) do update set ${cols.map((c) => `"${c}" = excluded."${c}"`).join(", ")}` : "";
      return rendre((await q(`with x as (insert into "${t}" (${ident(cols.join(","))}) select ${ident(cols.join(","))} from json_populate_recordset(null::"${t}", $1)${conflit} returning *) select to_json(x) j from x`, [JSON.stringify(lignes)])).map((x) => x.j));
    }
    return r;
  };
  const rpc = (f, args = {}) => enBase(async () => ({ data: (await q(`select coalesce(json_agg(x), '[]') j from ${f}(${Object.entries(args).map(([c, v]) => `${c} => ${valeur(v)}`).join(", ")}) x`))[0].j }));
  return { from, rpc, lectures };
}

// ---------- Une agence, deux collègues, une ligne au moins dans chaque table ----------
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [E] = (await q("select id, organisation_id from entites order by ordre, nom limit 1"));
await db.exec(`insert into auth.users (id, email) values ('${id(1)}', 'a@agence.test'), ('${id(2)}', 'b@agence.test') on conflict do nothing;
insert into profils (user_id, email, nom, super_admin, actif, organisation_id) values ('${id(1)}', 'a@agence.test', 'A', true, true, '${E.organisation_id}'), ('${id(2)}', 'b@agence.test', 'B', true, true, '${E.organisation_id}')
  on conflict (user_id) do update set super_admin = true, actif = true, organisation_id = excluded.organisation_id;
update organisations set options = '{whatsapp}' where id = '${E.organisation_id}';
insert into partenaires (id, entite_id, nom, categorie) values ('${id(10)}', '${E.id}', 'Bateaux du Sud', 'bateau'), ('${id(11)}', '${E.id}', 'Second', 'bateau'), ('${id(12)}', '${E.id}', 'Troisième', 'bateau');
insert into partenaires_prives (entite_id, partenaire_id) values ('${E.id}', '${id(10)}'), ('${E.id}', '${id(12)}');
insert into prestations (id, entite_id, partenaire_id, famille, libelle, prix_vente) values ('${id(20)}', '${E.id}', '${id(10)}', 'excursion', 'Sortie', 1000), ('${id(21)}', '${E.id}', '${id(10)}', 'excursion', 'Sortie B', 1100), ('${id(22)}', '${E.id}', '${id(10)}', 'excursion', 'Sortie C', 1200);
insert into prestations_nets (entite_id, prestation_id, net) values ('${E.id}', '${id(20)}', 700), ('${E.id}', '${id(22)}', 800);
insert into trajets (id, entite_id, partenaire_id, de, vers, prix_adulte) select ('00000000-0000-4000-8000-' || lpad((30 + i)::text, 12, '0'))::uuid, '${E.id}', '${id(10)}', 'Port A', 'Port ' || i, 400 from generate_series(0, 39) i;
insert into trajets_nets (entite_id, trajet_id, net_adulte) values ('${E.id}', '${id(30)}', 300), ('${E.id}', '${id(33)}', 310);`);

// L'horloge du magasin avance de 91 s par synchronisation : la relecture de confirmation est passée (90 s), celle des quinze minutes est loin.
// Seul le marqueur peut donc faire voir un changement.
let horloge = Date.parse("2026-12-03T02:00:00Z");
const clientA = client(id(1));
const A = creer({}, { client: clientA, maintenant: () => horloge });
const B = creer({}, { client: client(id(2)), maintenant: () => horloge });
let vu = await A.charger();
vu = await A.charger({ ancien: vu });
const apres = await A.charger({ ancien: vu });

// ---------- 1. Les tables que l'écran ne relit pas d'une synchronisation à l'autre ----------
const CONSTRUITES = new Set(["documents", "paiements"]); // vides à l'ouverture, relues à l'ouverture de chaque dossier
const gardees = Object.keys(apres).filter((t) => Array.isArray(apres[t]) && apres[t] === vu[t] && !CONSTRUITES.has(t)).sort();
ok(gardees.length >= 6 && gardees.includes("trajets") && gardees.includes("trajets_nets"), `gardées en mémoire quand rien ne change : ${gardees.join(", ")}`);
ok(gardees.every((t) => vu[t].length > 0), `chacune a une ligne dans cet essai${gardees.filter((t) => !vu[t].length).map((t) => ` ; ajouter une ligne à ${t}`).join("")}`);
const lues = new Set(clientA.lectures.filter((l) => l.lignes).map((l) => l.t));
clientA.lectures.length = 0;
vu = await A.charger({ ancien: apres });
const relues = new Set(clientA.lectures.filter((l) => l.lignes).map((l) => l.t));
const oubliees = [...lues].filter((t) => !relues.has(t) && !gardees.includes(t));
ok(oubliees.length === 0, `les ${relues.size} autres tables lues à l'ouverture sont relues à chaque synchronisation${oubliees.length ? " ; ni relues ni suivies : " + oubliees.join(", ") : ""}`);

// ---------- 2. Le mécanisme, dans le catalogue de Postgres ----------
const AIDE = "ajouter la colonne et le déclencheur tenir_a_jour(), comme la migration 322";
// Bits de tgtype : 1 par ligne, 2 avant, 4 à l'ajout, 16 à la modification.
async function sansSuivi(tables, bits = 23) {
  const manque = [];
  for (const t of tables) {
    const [c] = await q("select is_nullable n, column_default d, data_type ty from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = 'updated_at'", [t]);
    // Avant l'écriture, ligne par ligne, sans condition ni liste de colonnes, actif, et qui pose new.updated_at à l'heure.
    const d = await q("select 1 from pg_trigger g join pg_proc p on p.oid = g.tgfoid where g.tgrelid = to_regclass('public.' || quote_ident($1)) and not g.tgisinternal and g.tgenabled in ('O', 'A') and g.tgtype & $2 = $2 and g.tgqual is null and g.tgattr::text = '' and p.prosrc ~ 'new\\.updated_at\\s*:?=\\s*(clock_timestamp|now)\\(\\)'", [t, bits]);
    if (!c || c.n !== "NO" || !/now\(\)|clock_timestamp\(\)/.test(c.d || "") || c.ty !== "timestamp with time zone" || !d.length) manque.push(t);
  }
  return manque;
}
let nues = await sansSuivi(gardees);
ok(nues.length === 0, `chaque table gardée porte updated_at et son déclencheur${nues.length ? ` ; manquent : ${nues.join(", ")} (${AIDE})` : ""}`);
// « Ce qui a changé depuis » : .from("table") puis .gte("updated_at", …), dans le magasin, seul fichier de l'écran qui lit les tables.
const code = fs.readFileSync(new URL("store-supabase.mjs", SRC), "utf8");
const depuis = (texte) => [...new Set([...texte.matchAll(/\.from\("([a-z_]+)"\)((?:(?!\.from\()[\s\S]){0,600}?)\.gte?\("updated_at"/g)].map((m) => m[1]))];
nues = await sansSuivi(depuis(code), 19);
ok(nues.length === 0, `chaque table lue par « ce qui a changé depuis » aussi (${depuis(code).join(", ") || "aucune aujourd'hui"})${nues.length ? ` ; manquent : ${nues.join(", ")} (${AIDE})` : ""}`);
ok(depuis('sb.from("a_b").select(x).gte("updated_at", d)').join() === "a_b", "témoin : cette écriture est reconnue");
await db.exec("begin; create table temoin (id uuid primary key); create table temoin2 (id uuid primary key, updated_at timestamptz not null default now())");
ok((await sansSuivi(["temoin", "temoin2"])).length === 2, "témoin refusé : une table sans la colonne, une autre avec la colonne mais sans déclencheur");
await db.exec("create trigger t before insert or update on temoin2 for each row when (new.id is not null) execute function tenir_a_jour()");
ok((await sansSuivi(["temoin2"])).length === 1, "témoin refusé : un déclencheur sous condition");
await db.exec("create trigger t2 before update on temoin2 for each row execute function tenir_a_jour()");
ok((await sansSuivi(["temoin2"])).length === 1 && (await sansSuivi(["temoin2"], 19)).length === 0, "témoin refusé : un déclencheur qui ne part pas à l'ajout (il suffit pour « ce qui a changé depuis »)");
await db.exec("create or replace trigger t2 before insert or update on temoin2 for each row execute function tenir_a_jour()");
ok((await sansSuivi(["temoin2"])).length === 0, "témoin accepté : la colonne et le déclencheur commun");
await db.exec("rollback");

// ---------- 3. Deux sessions ----------
// La colonne changée dans chaque table. Une table gardée qui n'est pas ici fait échouer : il faut dire ce qu'on y change.
const CHANGE = { partenaires: "nom", partenaires_prives: "paiement", prestations: "prix_vente", prestations_nets: "net", trajets: "prix_adulte", trajets_nets: "net_adulte" };
ok(gardees.every((t) => CHANGE[t]), `chaque table gardée a son essai${gardees.filter((t) => !CHANGE[t]).map((t) => ` ; ajouter ${t} à CHANGE`).join("")}`);
let n = 2000;
const synchro = async () => { horloge += 91_000; const avant = vu; vu = await A.charger({ ancien: vu }); return vu.trajets !== avant.trajets; };
const voit = (t, ligne, v) => String((vu[t].find((x) => x.id === ligne) || {})[CHANGE[t]]) === String(v);
async function essayer(quoi, ecrire) {
  for (const t of gardees.filter((x) => CHANGE[x])) {
    const ligne = vu[t][0].id, v = ++n;
    await ecrire(t, CHANGE[t], ligne, v);
    await synchro();
    const bien = voit(t, ligne, v);
    ok(bien && !(await synchro()), `${quoi}, ${t} : ${bien ? "vu à la synchronisation suivante, puis plus rien à relire" : "PAS VU"}`);
  }
}
await essayer("changé par une collègue à l'écran", (t, c, ligne, v) => B.modifier(t, ligne, { [c]: v }));
// Comme en production, où la clé de service exécute les fonctions (le harnais ne le pose pas).
await db.exec("grant execute on all functions in schema public to service_role");
const service = client(null, { role: "service_role" });
const verifie = ({ error }) => { if (error) throw new Error(error.message); };
await essayer("changé par la clé de service", async (t, c, ligne, v) => verifie(await service.from(t).update({ [c]: v }).eq("id", ligne)));
await db.exec(`create function essai_definer(t text, c text, l uuid, v text) returns void language plpgsql security definer set search_path = public as $$ begin execute format('update %I set %I = %L where id = %L', t, c, v, l); end $$;
create table essai_source (t text, c text, l uuid, v text); grant insert on essai_source to authenticated;
create function essai_declencheur() returns trigger language plpgsql security definer set search_path = public as $$ begin perform essai_definer(new.t, new.c, new.l, new.v); return new; end $$;
create trigger essai after insert on essai_source for each row execute function essai_declencheur();`);
await essayer("changé par une fonction security definer", (t, c, ligne, v) => tour(() => db.exec(`select essai_definer('${t}', '${c}', '${ligne}', '${v}')`)));
await essayer("changé par le déclencheur d'une autre table", (t, c, ligne, v) => tour(() => db.exec(`insert into essai_source values ('${t}', '${c}', '${ligne}', '${v}')`)));
await db.exec("drop table essai_source; drop function essai_declencheur(); drop function essai_definer(text, text, uuid, text)");
// L'import d'une sauvegarde renvoie les lignes avec leurs anciennes dates : la base pose la sienne.
await essayer("import en masse d'un fichier aux dates anciennes", async (t, c, ligne, v) => B.importer({ [t]: vu[t].map((x) => ({ ...x, updated_at: "2020-01-01T00:00:00Z", ...(x.id === ligne ? { [c]: v } : {}) })) }));

// La lecture d'une brochure écrit un trajet et son net d'un coup.
const brochure = await client(id(2)).rpc("brochure_ecrire_ligne", { p_op: { entite_id: E.id, table: "trajets", action: "modifier", id: id(30), valeurs: { prix_adulte: 555 }, nets: { valeurs: { net_adulte: 333 } } } });
await synchro();
ok(!brochure.error && voit("trajets", id(30), 555) && String(vu.trajets_nets.find((x) => x.trajet_id === id(30)).net_adulte) === "333", `une ligne de brochure (prix et net) écrite par une collègue est vue${brochure.error ? " ; " + brochure.error.message : ""}`);

// Suppressions.
await B.supprimer("trajets", id(31));
await synchro();
ok(!vu.trajets.some((x) => x.id === id(31)), "un trajet supprimé par une collègue disparaît à la synchronisation suivante");
// Une supprimée, une ajoutée avec la date d'un fichier : même nombre de lignes, seule la date posée par la base le dit. La ligne choisie n'en
// emporte aucune autre en cascade, sinon une autre table ferait relire le catalogue à la place de celle qu'on essaie.
const FEUILLE = { partenaires: id(11), prestations: id(21), trajets: id(32) };
let neuf = 200;
for (const t of gardees.filter((x) => CHANGE[x])) {
  const partie = vu[t].find((x) => x.id === (FEUILLE[t] || vu[t][0].id)), nouvelle = { ...partie, id: id(neuf++), [CHANGE[t]]: ++n, updated_at: "2020-01-01T00:00:00Z" };
  // La plus récente est une autre ligne : supprimer celle-là ferait reculer la date, et l'essai passerait sans rien prouver.
  await B.modifier(t, vu[t].find((x) => x.id !== partie.id).id, { [CHANGE[t]]: ++n });
  await synchro();
  nouvelle[CHANGE[t]] = ++n;
  await B.supprimer(t, partie.id);
  await B.importer({ [t]: [nouvelle] });
  await synchro();
  ok(!vu[t].some((x) => x.id === partie.id) && voit(t, nouvelle.id, n), `${t} : une ligne supprimée et une importée avec une date de 2020 entre deux synchronisations, les deux sont vues`);
}
// Une date future ne cache pas les changements suivants.
for (const t of ["partenaires", "prestations", "trajets"]) {
  const future = { ...vu[t].at(-1), id: id(neuf++), updated_at: "2099-01-01T00:00:00Z" };
  await B.importer({ [t]: [future] });
  await synchro();
  const autre = vu[t].find((x) => x.id !== future.id).id;
  await B.modifier(t, autre, { [CHANGE[t]]: ++n });
  await synchro();
  ok(voit(t, autre, n), `${t} : une ligne importée avec une date de 2099 ne cache pas le changement suivant d'une autre`);
}
await B.supprimer("partenaires", id(10));
await synchro();
ok(!vu.partenaires.some((x) => x.id === id(10)) && !vu.prestations_nets.some((x) => x.prestation_id === id(20)) && !vu.trajets.some((x) => x.partenaire_id === id(10)), "un partenaire supprimé emporte ses tarifs, ses trajets et leurs nets à l'écran des autres");

const P2 = vu.partenaires[0].id;
// Témoin : sans le déclencheur, ces essais verraient le défaut.
await B.inserer("trajets", { id: id(100), entite_id: E.id, partenaire_id: P2, de: "A", vers: "B", prix_adulte: 100 });
await synchro();
await db.exec("alter table trajets disable trigger tenir_a_jour");
ok((await sansSuivi(["trajets"])).length === 1, "témoin : un déclencheur coupé est vu");
await B.modifier("trajets", id(100), { prix_adulte: 101 });
await synchro();
ok(voit("trajets", id(100), 100), "témoin : sans le déclencheur, la collègue garde l'ancien prix (le défaut d'avant la 322)");
await db.exec("alter table trajets enable trigger tenir_a_jour");

// ---------- 4. L'écran publié avant la migration, ou après son retour ----------
horsEtatFinal("retour-322 joué : l'écran doit continuer sans la colonne", 4);
await db.exec(lire("retour-322-catalogue-dates.sql"));
await db.exec(lire("retour-322-catalogue-dates.sql"));
const clientC = client(id(1));
const C = creer({}, { client: clientC, maintenant: () => horloge });
let c1 = await C.charger();
let c2 = await C.charger({ ancien: c1 });
ok(c2.trajets === c1.trajets && c2.trajets.length > 0, "sans la colonne, l'écran s'ouvre et garde le catalogue en mémoire, comme avant");
clientC.lectures.length = 0;
await C.charger({ ancien: c2 });
ok(clientC.lectures.filter((l) => l.t === "trajets").length === 1, "la colonne absente n'est pas redemandée à chaque minute");
await B.inserer("trajets", { entite_id: E.id, partenaire_id: P2, de: "A", vers: "C", prix_adulte: 100 });
c2 = await C.charger({ ancien: c2 });
ok(c2.trajets.some((x) => x.vers === "C"), "un trajet ajouté se voit encore au nombre de lignes");
// L464-02 : une sauvegarde exportée pendant que la 322 était posée porte updated_at sur des tables qui ne l'ont plus.
const LE = "2026-12-01T00:00:00+00:00", commun = { entite_id: E.id, updated_at: LE };
const sauvegarde = {
  partenaires: [{ ...commun, id: id(300), nom: "Restauré", categorie: "bateau" }],
  partenaires_prives: [{ ...commun, id: id(301), partenaire_id: id(300), paiement: "x" }],
  prestations: [{ ...commun, id: id(302), partenaire_id: id(300), famille: "excursion", libelle: "Sortie restaurée", prix_vente: 900 }],
  prestations_nets: [{ ...commun, id: id(303), prestation_id: id(302), net: 600 }],
  trajets: [{ ...commun, id: id(304), partenaire_id: id(300), de: "A", vers: "Restauré", prix_adulte: 200 }],
  trajets_nets: [{ ...commun, id: id(305), trajet_id: id(304), net_adulte: 150 }],
};
let refusImport = "";
try { await B.importer(sauvegarde); } catch (e) { refusImport = e.message; }
const [arrives] = await q("select (select count(*) from partenaires_prives where partenaire_id = $1)::int + (select count(*) from prestations_nets where prestation_id = $2)::int + (select count(*) from trajets_nets where trajet_id = $3)::int n", [id(300), id(302), id(304)]);
ok(refusImport === "" && arrives.n === 3, `L464-02 : cette sauvegarde s'importe encore après le retour de la 322${refusImport ? " ; " + refusImport : ""}`);
await db.exec(lire(M));
ok((await sansSuivi(gardees)).length === 0, "la 322 rejouée après son retour remet le mécanisme");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
