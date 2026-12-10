#!/usr/bin/env node
// Passe un incident à « vérifié » seulement quand son cas du banc de rejeu passe. Par défaut, rien n'est écrit : la commande joue le cas et
// montre le SQL. Avec --appliquer (après la fusion ET la mise en ligne de la correction), elle écrit en production.
//
//   node scripts/verifier-incident.mjs <id de l'incident> [--pr https://github.com/…/pull/12] [--appliquer]
import { execFileSync } from "node:child_process";
import path from "node:path";
import { lireArgs, arreter, requete, UUID } from "./assistant-incidents/lib.mjs";
import { lireCas } from "../tests/assistant-rejeu/banc.mjs";
import { PR_VALIDE } from "../src/gestion/js/incidents-calc.mjs";

const args = lireArgs(process.argv.slice(2));
const id = args._[0];
if (!id || !UUID.test(id)) arreter("Usage : node scripts/verifier-incident.mjs <uuid> [--pr <lien>] [--appliquer]");
const cas = lireCas().filter((c) => c.incident === id);
if (!cas.length) arreter(`Aucun cas du banc ne porte l'incident ${id} (champ « incident »). Créez-le : node scripts/incident-vers-cas.mjs ${id}`);
const brouillons = cas.filter((c) => c.brouillon);
if (brouillons.length) arreter(`Cas encore en brouillon : ${brouillons.map((c) => c.fichier).join(", ")}`);
const racine = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
for (const c of cas) {
  try {
    execFileSync(process.execPath, ["--test", "tests/assistant-rejeu/rejeu.test.mjs"], { cwd: racine, env: { ...process.env, REJEU_CAS: c.id }, stdio: "inherit" });
  } catch {
    arreter(`Le cas ${c.id} échoue : l'incident reste en l'état.`);
  }
}
const pr = typeof args.pr === "string" ? args.pr : "";
if (pr && !PR_VALIDE.test(pr)) arreter("Lien de PR non reconnu.");
const sql = `update assistant_incidents set etat = 'verifie', cas = '${cas[0].id}', ${pr ? `pr = '${pr}', ` : ""}verifie_le = now() where id = '${id}' and etat <> 'sans_suite' returning id, etat, cas, pr;`;
if (!args.appliquer) {
  console.log(`\nLe cas passe. Après la fusion et la mise en ligne, relancer avec --appliquer, ou exécuter :\n\n${sql}`);
  process.exit(0);
}
try {
  const l = requete(sql, { lecture: false });
  if (!l.length) arreter("Aucune ligne changée (incident introuvable ou classé sans suite).");
  console.log(`Incident vérifié : ${JSON.stringify(l[0])}`);
} catch (err) {
  // Sans PR notée sur l'incident ni --pr, la base refuse « vérifié » (contrainte assistant_incidents_verifie).
  arreter(`Écriture refusée : ${String(err.stderr || err.message).slice(0, 600)}`);
}
