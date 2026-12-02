// Les scénarios de mise en ligne (tests/aides-mise-en-ligne.mjs) sur un vrai Postgres en mémoire : le SQL du registre, du verrou et de la lecture du
// catalogue. Lancé par la CI depuis le dossier où PGlite est installé : GESTION_DEPOT=<dépôt> node essai-mise-en-ligne.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const { SCENARIOS } = await import(pathToFileURL(path.resolve(process.env.GESTION_DEPOT || "../../..", "tests/aides-mise-en-ligne.mjs")).href);

async function nouvelleBase() {
  const pg = new PGlite();
  await pg.exec("create table public.clients (id uuid); create table public.a (id uuid);");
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
await base.ecrire(SQL.preparer);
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
console.log(echecs ? `${echecs} scénario(s) en échec` : `${SCENARIOS.length + 1} scénarios passés sur Postgres`);
process.exit(echecs ? 1 : 0);
