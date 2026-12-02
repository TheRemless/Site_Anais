// Les clés de plateforme_reglages : chaque migration qui en ajoute une ÉTEND la contrainte en place, son retour ne retire que la sienne. Sinon la
// dernière jouée efface les clés des autres (constat du 02.12.2026 sur les 243, 250 et 256).
// Le contrôle trouve tout seul les migrations concernées, les joue dans tous les ordres puis les défait dans tous les ordres. Tant qu'elles sont
// moins de trois dans le dossier, des doublures (le bloc de la 250 avec une autre clé) complètent : six ordres à chaque fois.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-reglages-cles.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, lot, numero, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const toutes = migrationsDuDepot(), textes = new Map(toutes.map((f) => [f, lire(f)]));
const concernees = autour(toutes, toutes.find((f) => numero(f) === 162)).apres.filter((f) => /plateforme_reglages_cle_check/.test(textes.get(f)));
for (const f of concernees) ok(!/plateforme_reglages_cle_check\s+check\s*\(cle in \('/i.test(textes.get(f) + lire(f.replace("migration", "retour"))), `${f} et son retour n'écrivent aucune liste entière`);

const M250 = textes.get(toutes.find((f) => numero(f) === 250)), R250 = lire(toutes.find((f) => numero(f) === 250).replace("migration", "retour"));
const bloc = (t) => t.match(/do \$cles\$[\s\S]*?\$cles\$;/)[0];
const acteurs = concernees.map((f) => ({ nom: String(numero(f)), aller: textes.get(f), retour: lire(f.replace("migration", "retour")) }));
for (const cle of ["doublure_a", "doublure_b"]) if (acteurs.length < 3) acteurs.push({ nom: cle, aller: bloc(M250).replaceAll("abonnement", cle), retour: `delete from plateforme_reglages where cle = '${cle}'; ` + bloc(R250).replaceAll("abonnement", cle) });

// La base : tout sauf les concernées et les migrations du lot Abonnement qui suivent la 250 (son retour les refuse). Une seule, chaque ordre y est
// joué dans une transaction annulée : les « begin » et « commit » des fichiers sont retirés.
const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const suite = lot(toutes, toutes.find((f) => numero(f) === 251), toutes.find((f) => numero(f) === 253));
for (const f of toutes) if (!concernees.includes(f) && !suite.includes(f)) await db.exec(textes.get(f));
const nu = (t) => t.replace(/^\s*(begin|commit);\s*$/gim, "");
const def = async () => (await db.query("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'plateforme_reglages_cle_check'")).rows[0].d;
const cles = async () => [...(await def()).matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).sort().join();
const ordres = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => ordres([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));
const depart = await def();
let finales = null;
for (const aller of ordres(acteurs)) {
  const nom = aller.map((x) => x.nom).join(", ");
  const faux = [];
  await db.exec("begin");
  try {
    for (const x of aller) for (let i = 0; i < 2; i++) await db.exec(nu(x.aller));
    const c = await cles();
    finales = finales || c;
    if (c !== finales || c.split(",").length < acteurs.length + 1) faux.push(`clés ${c}`);
    for (const retour of ordres(acteurs)) {
      await db.exec("savepoint r");
      for (const x of retour) await db.exec(nu(x.retour));
      if ((await def()) !== depart) faux.push(`défaites dans l'ordre ${retour.map((x) => x.nom).join(", ")} : ${await def()}`);
      await db.exec("rollback to r");
    }
  } catch (e) { faux.push(e.message); }
  await db.exec("rollback");
  ok(faux.length === 0, `jouées ${nom} (deux fois chacune) puis défaites dans les ${ordres(acteurs).length} ordres : clés complètes, contrainte d'origine rendue${faux.length ? " ; " + faux.join(" | ").slice(0, 400) : ""}`);
}
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
