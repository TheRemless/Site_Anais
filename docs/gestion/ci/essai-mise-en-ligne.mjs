// Les scénarios de mise en ligne (tests/aides-mise-en-ligne.mjs) sur un vrai Postgres en mémoire : le SQL du registre, du verrou et de la lecture du
// catalogue. Lancé par la CI depuis le dossier où PGlite est installé : GESTION_DEPOT=<dépôt> node essai-mise-en-ligne.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const { SCENARIOS, SQL_257 } = await import(pathToFileURL(path.resolve(process.env.GESTION_DEPOT || "../../..", "tests/aides-mise-en-ligne.mjs")).href);

async function nouvelleBase() {
  const pg = new PGlite();
  await pg.exec("create table public.clients (id uuid); create table public.a (id uuid);" + SQL_257);
  const ecrire = async (texte) => {
    try { await pg.exec(texte); }
    catch (err) { await pg.exec("rollback").catch(() => {}); throw err; }
  };
  return { ecrire, lire: async (texte) => (await pg.query(texte)).rows, poser: ([texte]) => ecrire(texte), defaire: () => ecrire("drop function public.c();") };
}
let echecs = 0;
for (const [titre, essai] of SCENARIOS) {
  try { await essai(nouvelleBase); console.log(`ok   ${titre}`); }
  catch (err) { echecs++; console.log(`RATÉ ${titre}\n${err.stack}`); }
}
// Le registre refuse lui-même un double passage et un jeton étranger, sans compter sur la commande.
const { SQL, avecInscription } = await import(pathToFileURL(path.resolve(process.env.GESTION_DEPOT || "../../..", "scripts/mise-en-ligne-lib.mjs")).href);
const base = await nouvelleBase();
const [jeton, autre] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
await base.ecrire(SQL.prendre({ jeton, qui: "un", commit: "a".repeat(40) }));
await base.ecrire(SQL.prendre({ jeton: autre, qui: "deux", commit: "a".repeat(40) }));
assert.equal((await base.lire(SQL.verrou))[0].jeton, jeton, "le second ne prend pas le verrou du premier");
const m = { numero: 21, nom: "migration-21-b.sql", contenu: "begin;\ninsert into public.clients values (gen_random_uuid());\ncommit;\n" };
const jouer = (j) => base.ecrire(avecInscription(m, { jeton: j, commit: "a".repeat(40), qui: "un" }));
await assert.rejects(jouer(autre), /le verrou n'est plus/);
await jouer(jeton);
await assert.rejects(jouer(jeton), /migration 21 déjà jouée/);
assert.equal((await base.lire("select count(*)::int as n from public.clients"))[0].n, 1, "la migration a eu un seul effet");
console.log("ok   le registre refuse seul un double passage et un jeton étranger");
// R444-19 et R444-21 : une préproduction neuve se monte avec TOUTES les vraies migrations, puis chaque migration que master n'a pas gelée se déclare
// « déjà jouée » sans être refusée. Vaut pour les suivantes : une migration que la commande ne saurait pas lire rougit ici.
{
  const fs = await import("node:fs");
  const racine = path.resolve(process.env.GESTION_DEPOT || "../../..");
  const { derouler, lireJournal, objetsAttendus, planFonctions, sqlPreuve, planMigrations, requeteObjets } = await import(pathToFileURL(path.join(racine, "scripts/mise-en-ligne-lib.mjs")).href);
  const d = path.join(racine, "docs/gestion/");
  const fichiers = Object.fromEntries(fs.readdirSync(d).filter((n) => n === "schema.sql" || n === "preuves-migrations.json" || /^(migration|retour)-.*\.sql$/.test(n)).map((n) => [n, fs.readFileSync(d + n, "utf8")]));
  const gel = JSON.parse(fs.readFileSync(path.join(racine, "tests/migrations-appliquees.json"), "utf8"));
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create publication supabase_realtime; create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    grant usage on schema public, auth, storage to authenticated, anon, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  const sansExt = (x) => x.replace("create extension if not exists pgcrypto;", "");
  await pg.exec(sansExt(fichiers["schema.sql"]) + fichiers["migration-257-mise-en-ligne.sql"]);
  const dossier = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "montage-"));
  const questions = [];
  const commit = "c".repeat(40);
  const lire = async (t) => (await pg.query(t)).rows;
  // Chaque preuve écrite est fausse juste avant sa migration, vraie juste après, et le reste à chaque migration suivante.
  const { preuves } = JSON.parse(fichiers["preuves-migrations.json"]);
  const tenir = [];
  const vraie = async (n) => (await lire(`select ${sqlPreuve(preuves[n])} as v`))[0].v;
  const ecrire = async (t) => {
    const n = Number((t.match(/declare n integer;[\s\S]*?values \((\d+),/) || [])[1] || 0);
    if (n && preuves[n]) assert.equal(await vraie(n), false, `preuve de la ${n} déjà vraie avant elle`);
    await brut(t);
    if (n && preuves[n]) tenir.push(n);
    if (n) for (const x of tenir) assert.equal(await vraie(x), true, `preuve de la ${x} fausse après la ${n}`);
  };
  const brut = async (t) => { try { await pg.exec(sansExt(t)); } catch (err) { await pg.exec("rollback").catch(() => {}); throw err; } };
  const fairePlan = (registre) => ({ fichiers, migrations: planMigrations({ fichiers, gel, registre, production: false, monter: true }), fonctions: planFonctions({ fonctions: [], journal: lireJournal(path.join(dossier, "j")), comparer: () => [] }) });
  try {
    const r = await derouler({ cible: "preproduction", commit, fairePlan, cheminJournal: path.join(dossier, "j"), ecrireGel: () => { throw new Error("pas de gel"); }, toutesLesFonctions: [], comparer: () => [], monter: true },
      { dire: () => {}, qui: "essai", jeton: () => jeton, maintenant: () => "2026-12-02T05:00:00Z", encoreValide: async () => {}, accorder: async () => null, confirmer: async (q, a) => (questions.push(a), true), lireSql: lire, ecrireSql: ecrire, fonctionsEnLigne: async () => [] });
    const attendues = Object.keys(fichiers).filter((n) => /^migration-/.test(n) && Number(n.split("-")[1]) >= 17).length;
    assert.equal(r.migrations.length, attendues);
    assert.equal(questions.length, 1 + Object.keys(fichiers).filter((n) => /^migration-/.test(n) && Number(n.split("-")[1]) >= 17 && Number(n.split("-")[1]) !== 257 && !gel.numeros.includes(Number(n.split("-")[1]))).length, "une phrase de départ, puis une par migration que master n'a pas gelée");
    console.log(`ok   une préproduction neuve se monte : ${attendues} migrations, ${questions.length} phrases`);
    assert.deepEqual(tenir.map(String).sort(), Object.keys(preuves).sort());
    console.log(`ok   ${tenir.length} preuves écrites : fausses avant leur migration, vraies après et jusqu'à la fin`);
    let vues = 0;
    const passees = new Set(Object.keys(fichiers).filter((n) => /^migration-/.test(n)).map((n) => Number(n.split("-")[1])));
    for (const nom of Object.keys(fichiers).filter((n) => /^migration-/.test(n))) {
      const numero = Number(nom.split("-")[1]);
      if (numero < 17 || gel.numeros.includes(numero)) continue;
      const objets = objetsAttendus({ numero, contenu: fichiers[nom] }, fichiers, passees);
      const absents = objets.length ? (await lire(requeteObjets(objets, fichiers))).filter((x) => !x.present).map((x) => x.objet) : [];
      assert.deepEqual(absents, [], `${nom} : --deja-jouee serait refusée`);
      vues++;
    }
    console.log(`ok   les ${vues} migrations en attente se déclarent « déjà jouée »`);
    // Première utilisation sur une production à jour : même base, registre vide. Chaque gelée est retrouvée ou montrée, les autres sont déclarées.
    await pg.exec("truncate mise_en_ligne.registre, mise_en_ligne.passages, mise_en_ligne.verrou");
    const numeros = Object.keys(fichiers).filter((n) => /^migration-/.test(n)).map((n) => Number(n.split("-")[1]));
    const nomDe = (n) => Object.keys(fichiers).find((x) => x.startsWith(`migration-${n}-`));
    const declarees = new Map(numeros.filter((n) => n >= 17 && n !== 257 && !gel.numeros.includes(n)).map((n) => [n, fichiers[nomDe(n)]]));
    const trous = new Set(Array.from({ length: 400 }, (_, i) => i).filter((n) => !numeros.includes(n)));
    const planProd = (registre) => ({ fichiers, migrations: planMigrations({ fichiers, gel, registre, dejaJouees: declarees, trous }), fonctions: planFonctions({ fonctions: [], journal: [], comparer: () => [] }) });
    questions.length = 0;
    const un = await derouler({ cible: "production", commit, amorcer: true, fairePlan: planProd, cheminJournal: path.join(dossier, "j"), ecrireGel: () => {}, toutesLesFonctions: [], comparer: () => [] },
      { dire: () => {}, qui: "essai", jeton: () => jeton, maintenant: () => "2026-12-02T05:00:00Z", encoreValide: async () => {}, accorder: async () => null, confirmer: async (q, a) => (questions.push(a), true), sauvegarder: async () => "s", verifierSauvegarde: async () => true, lireSql: lire, ecrireSql: brut, fonctionsEnLigne: async () => [] });
    assert.equal((await lire("select count(*)::int as n from mise_en_ligne.registre"))[0].n, numeros.length, "toutes les migrations du dépôt au registre, aucune rejouée");
    assert.equal(un.migrations.length, declarees.size + 1);
    console.log(`ok   première utilisation sur une production à jour : ${numeros.length} migrations au registre. À taper : ${questions.join(", ")}`);
    assert.match((await lire("select geste from mise_en_ligne.passages"))[0].geste, /affirmées sans preuve \d/);
    // Une gelée dont l'objet manque arrête tout.
    await pg.exec("truncate mise_en_ligne.registre, mise_en_ligne.passages; drop table public.assistant_alertes cascade");
    const sans = { dire: () => {}, confirmer: async () => true, encoreValide: async () => {}, lireSql: lire };
    await assert.rejects(derouler({ cible: "production", commit, amorcer: true, fairePlan: planProd, cheminJournal: path.join(dossier, "j"), toutesLesFonctions: [], comparer: () => [] }, sans), /pas entièrement dans la base[\s\S]*relation:public\.assistant_alertes/);
    console.log("ok   une migration gelée dont la table manque arrête la première utilisation");
  } catch (err) { echecs++; console.log(`RATÉ montage avec les vraies migrations\n${err.stack.slice(0, 1500)}`); }
  fs.rmSync(dossier, { recursive: true, force: true });
}
console.log(echecs ? `${echecs} scénario(s) en échec` : `${SCENARIOS.length + 6} essais passés sur Postgres`);
process.exit(echecs ? 1 : 0);
