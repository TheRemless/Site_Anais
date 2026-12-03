// Les retours arrière, tous ensemble, dans l'ordre d'exploitation (règle écrite dans exploitation.md, « Retours arrière ») :
// sur une base montée avec toutes les migrations du dépôt (chargeur partagé), chaque retour-<N>.sql se joue une fois, du plus grand numéro au
// plus petit ; puis toutes les migrations depuis la plus ancienne défaite se rejouent dans l'ordre des numéros. Tout doit passer, et la base finale doit être identique à
// celle d'avant les retours : tables et colonnes, fonctions (corps sans commentaires, droits), contraintes, politiques, déclencheurs,
// droits des tables, index, définition des vues, et les données de référence (lignes de roles et de reglages, sans identifiants).
// Hors de l'empreinte (relecture R420-08) : types, valeur des séquences, extensions, commentaires, autres données.
// Un retour qui échoue dans cet ordre est un défaut du retour (ou de la migration qu'il défait), jamais une affaire d'ordre.
// Et chaque retour, juste après lui, doit avoir défait ce que sa migration a ajouté ou changé (relecture R420-01 : un retour vidé passait),
// sauf ce que son en-tête dit garder (GARDES) et ce que touche aussi une migration suivante sans retour, toujours en place.
// Données inventées : schema.sql, donnees-ztp-depart.sql, rien d'autre (les retours qui refusent d'effacer des données ne sont pas en cause).
//   GESTION_SQL=<repo>/docs/gestion/ node verif-retours.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, HARNAIS_SUPABASE as harnais, empreinte, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };

// Retours exclus nommément, avec leur raison. Vide : tous les retours du dépôt se jouent.
const EXCLUS = {};
// Éléments qu'un retour garde exprès (début de la clé d'empreinte), avec la raison écrite dans son en-tête. Rien d'autre n'est toléré.
const GARDES = {
  // « Garde exprès (relecture R421-09) : definir_ma_langue revient à sa règle d'avant […], avec search_path = public, pg_temp »
  "retour-237-langue-thai.sql": ["fonction definir_ma_langue(text)"],
  // « Un droit reste, exprès (R399-13) : grant execute on assistant_cout_depuis(timestamptz) to service_role, posé par la 231. »
  "retour-231-quota-ia.sql": ["fonction assistant_cout_depuis(timestamp with time zone)"],
  // « la table journaux_archives est GARDÉE avec ce qu'elle contient (c'est la trace qu'on voulait garder) »
  "retour-215-journaux-archives.sql": ["relation journaux_archives", "colonne journaux_archives.", "contrainte journaux_archives ", "index journaux_archives", "politique public.journaux_archives "],
  // « Les définitions et les valeurs restent en base, inertes et illisibles depuis l'application : rejouer la 187 les remet telles quelles. »
  "retour-187-champs-propres.sql": ["relation champs_", "colonne champs_", "contrainte champs_", "index champs_", "politique public.champs_", "colonne clients.champs", "colonne dossiers.champs", "colonne reservations.champs", "contrainte clients clients_champs_objet", "contrainte dossiers dossiers_champs_objet", "contrainte reservations reservations_champs_objet"],
  // « Les commissions déjà saisies par le partenaire restent dans reservations_nets […] avec leur marquage »
  "retour-115-acces-partenaire.sql": ["colonne reservations_nets.commission_partenaire", "contrainte reservations_nets reservations_nets_commission_partenaire_check"],
  // « Gardés volontairement : la fusion corrigée (plus stricte que celle de la 46) et whatsapp_ecrit / whatsapp_peut_ecrire »
  // « Les valeurs écrites dans des clés déjà connues (taux, devises, couleurs, textes des vouchers, liste des moyens, traduction de
  // départ) restent : ce sont celles que le code d'avant le lot complétait de lui-même, il les lit à l'identique. »
  "retour-171-images-entreprises.sql": ["données reglages"],
  "retour-63-espace-unifie.sql": ["fonction fusionner_clients(", "fonction whatsapp_ecrit(", "fonction whatsapp_peut_ecrire("],
  // La clé à deux colonnes revient sous le nom de la migration 2 (dossiers_client_entite_fkey), pas sous celui de schema.sql
  // (dossiers_client_id_entite_id_fkey) : même clé (en-tête de la migration 46, « Les anciens noms de la clé à deux colonnes »).
  "retour-46-partage-clients.sql": ["contrainte dossiers dossiers_client_id_entite_id_fkey"],
};


const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");


const migrations = migrationsDuDepot();
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
// L'empreinte après chaque migration : ce qu'une migration ajoute ou change, que son retour doit défaire (relecture R420-01).
const apresChaque = [await empreinte(db)];
for (const f of migrations) { await db.exec(lire(f)); apresChaque.push(await empreinte(db)); }
ok(true, `${migrations.length} migrations jouées, jusqu'à ${migrations.at(-1)}`);
const avant = apresChaque.at(-1);
const differe = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
// Ce que la migration d'indice i change (i dans la liste du chargeur).
const changeDe = (i) => differe(apresChaque[i], apresChaque[i + 1]);

// Tous les retours des migrations jouées, du plus grand numéro au plus petit.
const retours = migrations.map((m) => m.replace("migration-", "retour-")).filter((r) => fs.existsSync(W + r)).reverse();
const sansRetour = migrations.filter((m) => !fs.existsSync(W + m.replace("migration-", "retour-")));
console.log(`== ${retours.length} retours, de ${retours[0]} à ${retours.at(-1)} ; ${sansRetour.length} migrations sans retour ==`);
const refus = [];
const incomplets = [];
// Après le retour de la migration N, chaque élément que N a ajouté ou changé revient à son état d'avant N. Seuls les éléments que touche
// aussi une migration suivante sans retour (toujours en place) sont mis de côté, et ceux de GARDES (gardés exprès, avec leur raison).
const indicesSansRetour = sansRetour.map((m) => migrations.indexOf(m));
const dejaGardes = [];
horsEtatFinal("chaque retour défait ce que sa migration a ajouté : c'est le sujet du contrôle", 2);
for (const r of retours) {
  if (r in EXCLUS) { console.log(`  exclu : ${r} (${EXCLUS[r]})`); continue; }
  try { await db.exec(lire(r)); }
  catch (e) { refus.push(`${r} : ${e.message}`); await db.exec("rollback").catch(() => {}); continue; }
  const i = migrations.indexOf(r.replace("retour-", "migration-"));
  const encore = new Set(indicesSansRetour.filter((j) => j > i).flatMap((j) => changeDe(j)));
  const cur = await empreinte(db);
  for (const g of GARDES[r] || []) dejaGardes.push(g);
  // Ce qu'un retour déjà joué garde exprès reste aussi pour les suivants (même élément, même raison).
  const attendus = changeDe(i).filter((k) => !encore.has(k) && !dejaGardes.some((g) => k.startsWith(g)));
  const restes = attendus.filter((k) => cur[k] !== apresChaque[i][k]);
  if (!changeDe(i).length) incomplets.push(`${r} : la migration ne change aucun élément suivi, rien à vérifier`);
  else if (restes.length) incomplets.push(`${r} : ${restes.length} élément(s) pas défaits (${restes.slice(0, 4).join(", ")})`);
}
const vides = incomplets.filter((x) => x.includes("rien à vérifier"));
const faux = incomplets.filter((x) => !x.includes("rien à vérifier"));
ok(faux.length === 0, `chaque retour défait ce que sa migration a ajouté ou changé${faux.length ? " : " + faux.join(" | ") : ""}`);
if (vides.length) console.log(`  (migrations dont le retour ne se vérifie pas par l'empreinte, elles ne changent que des données : ${vides.map((x) => x.split(" ")[0]).join(", ")})`);
const defaite = await empreinte(db);
const changes = Object.keys(avant).filter((k) => avant[k] !== defaite[k]).length;
ok(changes > 500, `les retours défont bien la base (${changes} éléments retirés ou changés)`);
ok(refus.length === 0, `tous les retours passent dans l'ordre inverse des numéros${refus.length ? " : " + refus.join(" | ") : ""}`);

// Puis toutes les migrations depuis la plus ancienne défaite (celle du dernier retour joué), comme une remise en service. Celles d'avant
// n'ont pas de retour, n'ont pas été défaites et sont marquées « à exécuter une seule fois » (17, 18, 28, 30 et 36 ne se rejouent pas).
const premiereDefaite = retours.at(-1).replace("retour-", "migration-");
const aRejouer = [premiereDefaite, ...autour(migrations, premiereDefaite).apres];
const rejeu = [];
for (const f of aRejouer) {
  try { await db.exec(lire(f)); }
  catch (e) { rejeu.push(`${f} : ${e.message}`); await db.exec("rollback").catch(() => {}); }
}
ok(rejeu.length === 0, `les ${aRejouer.length} migrations de ${premiereDefaite} à ${migrations.at(-1)} se rejouent après les retours${rejeu.length ? " : " + rejeu.join(" | ") : ""}`);
const apres = await empreinte(db);
const ecarts = [...new Set([...Object.keys(avant), ...Object.keys(apres)])].filter((k) => avant[k] !== apres[k]).sort();
ok(ecarts.length === 0, `base finale identique à celle d'avant les retours (${Object.keys(avant).length} éléments comparés)${ecarts.length ? " : " + ecarts.slice(0, 40).join(" | ") + (ecarts.length > 40 ? ` … (${ecarts.length})` : "") : ""}`);

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
