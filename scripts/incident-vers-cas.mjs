#!/usr/bin/env node
// Tire d'un incident un cas FICTIF du banc de rejeu : noms, hôtels, partenaires, numéros, liens et montants remplacés. Le cas naît en
// brouillon : à relire et à corriger avant de le committer (le dépôt est public). Lecture seule de la production.
//
//   node scripts/incident-vers-cas.mjs <id de l'incident> [--entreprise excursions|taxi|agence]
import fs from "node:fs";
import path from "node:path";
import { lireArgs, arreter, requete, sqlIncidents, casDepuis, UUID } from "./assistant-incidents/lib.mjs";

const args = lireArgs(process.argv.slice(2));
const id = args._[0];
if (!id || !UUID.test(id)) arreter("Usage : node scripts/incident-vers-cas.mjs <uuid de l'incident>");
const SLUGS = { secret: "excursions", taxi: "taxi", ztp: "agence" };

let ligne, noms, catalogue, entreprise;
try {
  const [l] = requete(sqlIncidents({ id }));
  if (!l) arreter("Incident introuvable.");
  ligne = typeof l.j === "string" ? JSON.parse(l.j) : l.j;
  const e = ligne.incident.entite_id;
  entreprise = args.entreprise || SLUGS[(requete(`select slug from entites where id = '${e}'`)[0] || {}).slug] || "excursions";
  const n = requete(`select 'client' g, trim(coalesce(prenom, '') || ' ' || coalesce(nom, '')) n from clients where entite_id in (select id from entites where organisation_id = (select organisation_id from entites where id = '${e}'))
    union select 'partenaire', nom from partenaires where entite_id in (select id from entites where organisation_id = (select organisation_id from entites where id = '${e}'))
    union select 'hotel', nom from hotels_lieux`);
  noms = { client: n.filter((x) => x.g === "client").map((x) => x.n), partenaire: n.filter((x) => x.g === "partenaire").map((x) => x.n), hotel: n.filter((x) => x.g === "hotel").map((x) => x.n) };
  // Les hôtels et les noms écrits sur les cartes, même absents des fiches.
  for (const k of ligne.cartes) {
    const d = k.donnees || {};
    if (d.client) noms.client.push(d.client.nom), noms.hotel.push(d.client.hotel);
    for (const s of [...(d.services || []), d.service].filter(Boolean)) noms.hotel.push(s.lieu_pickup, s.vers, s.de), noms.partenaire.push(s.partenaire_nom);
  }
  const refs = [...new Set(JSON.stringify(ligne.messages).match(/P-[0-9a-f]{8}/g) || [])].map((r) => r.slice(2));
  catalogue = refs.length
    ? requete(`select p.id, p.famille, p.groupe, p.libelle, p.prix_vente, p.unite, pa.nom partenaire, pa.categorie, pa.regles ->> 'mode_reglement' mode_reglement, n.net
        from prestations p left join partenaires pa on pa.id = p.partenaire_id left join prestations_nets n on n.prestation_id = p.id where ${refs.map((r) => `p.id::text like '${r}%'`).join(" or ")}`)
    : [];
} catch (err) {
  arreter(`Lecture impossible : ${String(err.stderr || err.message).slice(0, 600)}`);
}

const { cas, restes } = casDepuis(ligne, { catalogue, noms, entreprise });
if (restes.length) arreter(`Rien écrit : ${restes.length} élément(s) privé(s) subsistent après remplacement. Écrivez le cas à la main.\n${restes.join("\n")}`);
const dossier = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "tests/assistant-rejeu/cas");
const fichier = path.join(dossier, `${cas.id}.json`);
if (fs.existsSync(fichier)) arreter(`${fichier} existe déjà : rien n'est écrasé.`);
fs.writeFileSync(fichier, `${JSON.stringify(cas, null, 2)}\n`);
const mots = [...new Set(JSON.stringify([cas.titre, cas.messages, cas.etapes, cas.catalogue]).match(/\b\p{Lu}\p{Ll}{2,}\b/gu) || [])];
console.log(`Cas en brouillon : ${path.relative(process.cwd(), fichier)}`);
console.log(`À relire avant de committer (le dépôt est public). Mots à majuscule qui restent : ${mots.join(", ") || "aucun"}.`);
