#!/usr/bin/env node
// Écrit les problèmes de l'Assistant (migration 290) avec, pour chacun, la discussion entière, les appels d'outils, les cartes, ce qui a
// été validé et les réservations créées. Lecture seule de la production. Méthode : docs/gestion/assistant-incidents.md.
//
//   node scripts/exporter-incidents-assistant.mjs                 les « nouveau » et « analyse »
//   node scripts/exporter-incidents-assistant.mjs --id <uuid>     un seul, quel que soit son état
//   node scripts/exporter-incidents-assistant.mjs --tous          tous
// Options : --sortie <dossier> (par défaut ~/Desktop/Claude Plugins/assistant-incidents), GESTION_WORKDIR (dossier lié à Supabase).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lireArgs, arreter, requete, sqlIncidents, rendreMarkdown } from "./assistant-incidents/lib.mjs";
import { masquerNumeros } from "../src/gestion/js/incidents-calc.mjs";

const args = lireArgs(process.argv.slice(2));
const sortie = typeof args.sortie === "string" ? args.sortie : path.join(os.homedir(), "Desktop/Claude Plugins/assistant-incidents");
// Aucun dossier d'un dépôt git (ce clone, un autre, un autre projet) : un fichier de clients ne doit pas pouvoir être committé.
for (let d = path.resolve(sortie); d !== path.dirname(d); d = path.dirname(d)) if (fs.existsSync(path.join(d, ".git"))) arreter(`La sortie contient des données de clients : jamais dans un dépôt (${d}).`);

let liste;
try {
  liste = requete(sqlIncidents({ id: typeof args.id === "string" ? args.id : null, tous: !!args.tous })).map((r) => (typeof r.j === "string" ? JSON.parse(r.j) : r.j));
} catch (err) {
  arreter(`Lecture impossible : ${String(err.stderr || err.message).slice(0, 600)}`);
}
const date = new Date().toISOString().slice(0, 10);
fs.mkdirSync(sortie, { recursive: true, mode: 0o700 });
const fichier = path.join(sortie, `${date}${typeof args.id === "string" ? `-${args.id.slice(0, 8)}` : ""}.md`);
// IBAN et longs numéros masqués dans ce qui a été écrit (messages, appels, résultats), jamais dans les dates ni les identifiants.
fs.writeFileSync(fichier, rendreMarkdown(liste, { date, masquer: masquerNumeros }), { mode: 0o600 });
console.log(`${liste.length} problème(s) écrit(s) dans ${fichier}`);
