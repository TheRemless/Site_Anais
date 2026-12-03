// Vérifie le lot V3 (langue des vouchers, 02.12.2026) contre le schéma réel : schema.sql puis toutes les migrations du dépôt, sur un Postgres en mémoire.
// Chaque champ que le lot écrit est enregistré puis relu, avec le même objet que l'écran envoie (la démo garde n'importe quelle clé, la base non) :
//   * fiche partenaire : toutes les colonnes que views/partenaires.mjs envoie, et regles.checkin_voucher_fr / regles.checkin_passeport_fr (JSON, sans migration) ;
//   * fiche prestation : details.libelle_fr ;
//   * réservation : details.langue_voucher et voucher_fige.valeurs.{langue, textes} ;
//   * réglages : voucher.langue et voucher.textes_fr.
// Et la preuve que ce contrôle voit le défaut de la première version : une colonne checkin_passeport_fr de partenaires est refusée (42703).
// Aucune migration n'est ajoutée (la 254 reste libre). Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-vouchers-langue.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import assert from "node:assert/strict";
import { migrations as toutes, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of toutes(W)) await db.exec(lire(f));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const refuse = async (sql, p = []) => { try { await db.query(sql, p); return null; } catch (e) { return e; } };

const org = (await un("select id from organisations limit 1")).id;
const ent = (await un("insert into entites (slug, nom, organisation_id) values ('essai-v3', 'Essai V3', $1) returning id", [org])).id;
const J = (o) => JSON.stringify(o);
// jsonb range les clés dans son propre ordre : on compare les valeurs, pas le texte.
const pareil = (a, b) => { try { assert.deepStrictEqual(a, b); return true; } catch { return false; } };

// Fiche partenaire : exactement les clés de views/partenaires.mjs (valeursSaisies), consignes françaises dans regles.
const fiche = {
  nom: "Compagnie fictive", nom_thai: "", categorie: "", groupe: "bateau", role: "", contact: { personne: "Alex", telephones: [], emails: [], embarcadere: "Quai fictif" },
  regles: { annulation: "", enfants: [], checkin: [], checkin_voucher: "Check-in 45 minutes before departure.", checkin_voucher_fr: "Enregistrement 45 minutes avant le départ.", checkin_passeport_fr: "Passeport obligatoire, enregistrement 90 minutes avant." },
  contrat: {}, notes: "", actif: true, payer_avant_veille: false, payer_avant_veille_sauf: "", checkin_passeport: "Check-in 90 minutes before departure.", tarif_zone: false, taxi_defaut: false,
};
const cles = Object.keys(fiche).filter((k) => !["regles", "contrat", "contact"].includes(k));
const colonnes = cles.concat(["contact", "regles", "contrat"]);
const p = await un(`insert into partenaires (entite_id, ${colonnes.join(", ")}) values ($1, ${colonnes.map((_, i) => `$${i + 2}`).join(", ")}) returning *`, [ent, ...cles.map((k) => fiche[k]), J(fiche.contact), J(fiche.regles), J(fiche.contrat)]);
ok(p.regles.checkin_voucher_fr === fiche.regles.checkin_voucher_fr && p.regles.checkin_passeport_fr === fiche.regles.checkin_passeport_fr, "la fiche partenaire se relit avec ses deux consignes françaises (regles)");
const maj = await un("update partenaires set regles = $2::jsonb, updated_at = now() where id = $1 returning regles", [p.id, J({ ...fiche.regles, checkin_voucher_fr: "Nouvelle consigne." })]);
ok(maj.regles.checkin_voucher_fr === "Nouvelle consigne." && maj.regles.checkin_passeport_fr, "la modification d'une fiche se relit");
const mauvaise = await refuse("update partenaires set checkin_passeport_fr = 'x' where id = $1", [p.id]);
ok(mauvaise && /checkin_passeport_fr/.test(mauvaise.message), "une colonne checkin_passeport_fr est refusée : c'est le défaut de la première version, que ce contrôle voit");

// Fiche prestation : libelle_fr dans details.
const presta = await un("insert into prestations (entite_id, partenaire_id, famille, groupe, libelle, libelle_en, details) values ($1, $2, 'excursion', 'Join', 'Tour des îles', 'Island tour', $3::jsonb) returning *", [ent, p.id, J({ libelle_fr: "Tour des îles, journée", duree: "4 h" })]);
ok(presta.details.libelle_fr === "Tour des îles, journée" && presta.details.duree === "4 h", "la fiche prestation se relit avec son libellé français (details)");

// Réservation : langue choisie et trace figée (langue, textes).
const client = await un("insert into clients (entite_id, nom) values ($1, 'Client fictif') returning id", [ent]);
const dossier = await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'ESS-1', $2) returning id", [ent, client.id]);
const details = { langue_voucher: "fr", voucher_fige: { le: "2026-12-02", premier_le: "2026-12-02", index: 1, numero: "ESS-1-1", empreinte: "abc", valeurs: { modele: "bateau", prestation: null, trajet: null, partenaire: { nom: "C", regles: { checkin_voucher: "x", checkin_voucher_fr: "y", checkin_passeport_fr: "z" } }, langue: "fr", textes: { titre_bateau: "Voucher d'excursion en bateau", merci: "Merci d'avoir réservé avec {entreprise}." } } } };
const r = await un("insert into reservations (entite_id, dossier_id, libelle, details) values ($1, $2, 'Tour des îles', $3::jsonb) returning details", [ent, dossier.id, J(details)]);
ok(pareil(r.details, details), "la réservation se relit avec sa langue et son voucher figé, clé pour clé");

// Réglages de l'entreprise : voucher.langue et voucher.textes_fr.
const valeur = { voucher: { langue: "fr", textes: { titre_bateau: "Island Tour Voucher" }, textes_fr: { titre_bateau: "Bon d'excursion" }, merci: "Thank you." } };
await db.query("insert into reglages (entite_id, valeur) values ($1, $2::jsonb)", [ent, J(valeur)]);
const g = await un("select valeur from reglages where entite_id = $1", [ent]);
ok(pareil(g.valeur, valeur), "les réglages se relisent avec la langue par défaut et les textes français");

if (echecs) { console.log(`\n${echecs} échec(s)`); process.exit(1); }
console.log("\nverif-vouchers-langue : tout est bon");
