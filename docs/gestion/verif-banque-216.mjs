// Vérifie la migration 216 (module Banque, natures nouvelles, plafond d'une commission corrigée, masque) sur un Postgres en mémoire :
// schema.sql, données de départ, toutes les migrations dans l'ordre (216 comprise), puis :
//   * les trois natures nouvelles passent la contrainte, une nature inconnue non ;
//   * le sens : remboursement reçu sur une entrée seulement, remboursement client et retrait sur une sortie seulement ;
//   * plafond d'une commission inchangé (décision du 02.12.2026) : reçu noté 200, prévu corrigé à 225 → le complément de 25 reste refusé ;
//     le reçu relevé à 225 → il passe, au-delà refusé ;
//   * prêt de l'associée et son remboursement, virement reçu par erreur et renvoyé ;
//   * remboursement client plafonné au remboursement noté, fiche d'une autre organisation refusée ;
//   * masque : « banque.voir » seul ne lit pas le libellé d'un remboursement ; l'administratrice le lit ;
//   * retour refusé tant qu'une nature nouvelle existe, puis joué, puis la 216 rejouée deux fois.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-banque-216.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, autour, retoursApres, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const NUM = (n) => parseInt(n.split("-")[1]);
const migrations = migrationsDuDepot();
const M216 = "migration-216-banque-natures.sql";
const R216 = "retour-216-banque-natures.sql";
ok(migrations.includes(M216), "la migration 216 est dans la liste");

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avecRejeu(migrations, M216)) await db.exec(lire(f));
ok(true, "toutes les migrations passent, la 216 se rejoue à sa place");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Organisation, entreprises, personnes ------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
await db.query("update organisations set options = array(select distinct unnest(options || array['banque'])) where id = $1", [Z]);
const ents = (await db.query("select id, slug from entites where organisation_id = $1 order by ordre", [Z])).rows;
const SECRET = ents.find((e) => e.slug === "secret").id;
const AUTRE = ents.find((e) => e.slug !== "secret").id;
const A = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{banque}') returning id")).id;
const ENT_A = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise A', 'secret', $1) returning id", [A])).id;
const compte = async (email, org, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
  return id;
};
const role = async (ent, nom, permissions) => (await un("insert into roles (entite_id, nom, permissions) values ($1, $2, $3) returning id", [ent, nom, permissions])).id;
const membre = async (u, ent, r) => db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, ent, r]);
const admin = await compte("admin@essai.local", Z, true);
const comptable = await compte("comptable@essai.local", Z);
await membre(comptable, SECRET, await role(SECRET, "Comptable", ["banque.voir", "banque.rapprocher", "finances.voir", "partenaires.nets", "salaires.voir"]));
await membre(comptable, AUTRE, await role(AUTRE, "Comptable", ["finances.voir", "partenaires.nets"]));
const lecteur = await compte("lecteur@essai.local", Z);
await membre(lecteur, SECRET, await role(SECRET, "Lecture", ["banque.voir"]));

// ---- Compte, relevé, mouvements ----------------------------------------------------------------------------------------------------
// La devise des entreprises d'essai, comme en production : celle du compte (THB).
await db.query("insert into reglages (entite_id, valeur) select id, '{\"devise\": \"THB\"}' from entites where organisation_id = $1 on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [Z]);
const CPT = (await essaie(admin, "select banque_compte_enregistrer($1) id", [{ entite_id: SECRET, format: "krungthai", banque: "Banque Essai", libelle: "Courant", numero: "111-1-11111-1", devise: "THB", titulaire: "Société Essai" }])).rows[0].id;
const IMP = (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, entrees, montant_entrees, sorties, montant_sorties, importe_par)
  values ($1, $2, $3, '2026-11', 'xls', 'essai.xls', repeat('a', 64), 1000, 1000, 0, 0, 0, 0, $4) returning id`, [Z, SECRET, CPT, admin])).id;
let rang = 0;
const mv = async (montant, contrepartie = {}) => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
  values ($1, $2, $3, $4, $5, '2026-11-16', '20:41', 'NBSDT', 'essai', $6, 0, $7, $8) returning id`, [IMP, CPT, Z, SECRET, ++rang, montant, contrepartie, `e${rang}`])).id;

// Un service d'un partenaire dans l'autre entreprise de l'organisation, commission notée reçue à 200.
const cli = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Client', 'Essai') returning id", [AUTRE])).id;
const dos = (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, 'ESSAI-216') returning id", [AUTRE, cli])).id;
const par = (await un("insert into partenaires (entite_id, nom) values ($1, 'Bateaux Essai') returning id", [AUTRE])).id;
const res = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente) values ($1, $2, $3, 'Tour essai', '2026-11-16', 2000) returning id", [AUTRE, dos, par])).id;
const NET = (await un("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue) values ($1, $2, 200, 200) returning id", [AUTRE, res])).id;

// ---- Natures nouvelles : contrainte et sens -----------------------------------------------------------------------------------------
const E1 = await mv(200), E2 = await mv(25), E3 = await mv(10), REM = await mv(1600), SAL = await mv(-9000), RET = await mv(-500), RCL = await mv(-300);
let r = await essaie(comptable, "select banque_classer($1, $2)", [E3, [{ cible: "inconnue", montant: 10 }]]);
ok(!r.ok, "une nature inconnue est refusée par la contrainte");
r = await essaie(comptable, "select banque_classer($1, $2)", [SAL, [{ cible: "rembourse_recu", montant: 9000 }]]);
ok(!r.ok && /sens/.test(r.err), "un remboursement reçu sur une sortie est refusé");
r = await essaie(comptable, "select banque_classer($1, $2)", [E3, [{ cible: "retrait", montant: 10 }]]);
ok(!r.ok && /sens/.test(r.err), "un retrait de l'associée sur une entrée est refusé");
r = await essaie(comptable, "select banque_classer($1, $2)", [RET, [{ cible: "retrait", montant: 500 }]]);
ok(r.ok, `retrait de l'associée sur une sortie ${r.err || ""}`);
r = await essaie(comptable, "select banque_classer($1, $2)", [REM, [{ cible: "rembourse_recu", cible_id: NET, montant: 1600, libelle: "Bateaux Essai · ESSAI-216 · Tour essai" }]]);
ok(r.ok, `remboursement reçu d'un partenaire, relié au service, sans plafond ${r.err || ""}`);
ok((await un("select cible_entite_id from banque_rapprochements where mouvement_id = $1 and statut = 'valide'", [REM])).cible_entite_id === AUTRE, "l'entreprise du service est posée");

// ---- Cas réel : commission notée reçue à 200, en réalité 225 (plafond inchangé : relever le reçu) ---------------------------------------
// Reçue, donc avec sa date, comme l'écran la note : c'est une commission soldée, dont le plafond est le reçu.
ok((await db.query("update reservations_nets set commission_recue_le = '2026-11-20' where id = $1 and commission_recue = 200", [NET])).affectedRows === 1, "(préparation) la commission de 200 est notée reçue, à sa date");
r = await essaie(comptable, "select banque_classer($1, $2)", [E1, [{ cible: "commission", cible_id: NET, montant: 200 }]]);
ok(r.ok, `200 sur la commission ${r.err || ""}`);
r = await essaie(comptable, "select banque_classer($1, $2)", [E2, [{ cible: "commission", cible_id: NET, montant: 25 }]]);
ok(!r.ok && /tout son montant/.test(r.err), "tant que la commission vaut 200, le complément de 25 est refusé");
await db.query("update reservations_nets set commission_prevue = 225 where id = $1", [NET]);
r = await essaie(comptable, "select banque_classer($1, $2)", [E2, [{ cible: "commission", cible_id: NET, montant: 25 }]]);
ok(!r.ok && /tout son montant/.test(r.err), "plafond inchangé : prévu corrigé à 225 mais reçu noté 200, le complément reste refusé");
await db.query("update reservations_nets set commission_recue = 225 where id = $1", [NET]);
r = await essaie(comptable, "select banque_classer($1, $2)", [E2, [{ cible: "commission", cible_id: NET, montant: 25 }]]);
ok(r.ok, `reçu relevé à 225 : le complément de 25 passe ${r.err || ""}`);
r = await essaie(comptable, "select banque_classer($1, $2)", [E3, [{ cible: "commission", cible_id: NET, montant: 10 }]]);
ok(!r.ok && /tout son montant/.test(r.err), "au-delà de 225, refusé");

// ---- Prêt de l'associée, virement reçu par erreur ---------------------------------------------------------------------------------------
const PR = await mv(5000), PRR = await mv(-1000), ERR_E = await mv(70), ERR_S = await mv(-70);
r = await essaie(comptable, "select banque_classer($1, $2)", [PRR, [{ cible: "pret_recu", montant: 1000 }]]);
ok(!r.ok && /sens/.test(r.err), "un prêt reçu sur une sortie est refusé");
r = await essaie(comptable, "select banque_classer($1, $2)", [PR, [{ cible: "pret_rembourse", montant: 5000 }]]);
ok(!r.ok && /sens/.test(r.err), "un remboursement de prêt sur une entrée est refusé");
r = await essaie(comptable, "select banque_classer($1, $2)", [PR, [{ cible: "pret_recu", montant: 5000 }]]);
ok(r.ok, `prêt de l'associée sur une entrée ${r.err || ""}`);
r = await essaie(comptable, "select banque_classer($1, $2)", [PRR, [{ cible: "pret_rembourse", montant: 1000 }]]);
ok(r.ok, `remboursement du prêt sur une sortie ${r.err || ""}`);
r = await essaie(comptable, "select banque_classer($1, $2)", [ERR_E, [{ cible: "erreur", montant: 70, libelle: "Virement de Client Essai reçu par erreur" }]]);
const r2 = await essaie(comptable, "select banque_classer($1, $2)", [ERR_S, [{ cible: "erreur", montant: 70 }]]);
ok(r.ok && r2.ok, `virement reçu par erreur puis renvoyé : « erreur » dans les deux sens ${r.err || r2.err || ""}`);

// ---- Remboursement fait à un client : plafond, autre organisation -------------------------------------------------------------------
const PREM = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-20', -250, 'virement') returning id", [AUTRE, dos])).id;
r = await essaie(comptable, "select banque_classer($1, $2)", [RCL, [{ cible: "rembourse_client", cible_id: PREM, montant: 300 }]]);
// Migration 217, point 4 : le message dit ce qui se passe quand rien n'est encore rapproché de la fiche.
ok(!r.ok && /Ce montant dépasse celui de la fiche/.test(r.err), `un remboursement client ne dépasse pas le remboursement noté (250) ${r.err || ""}`);
r = await essaie(comptable, "select banque_classer($1, $2)", [RCL, [{ cible: "rembourse_client", cible_id: PREM, montant: 250 }, { cible: "autre", montant: 50 }]]);
ok(r.ok, `remboursement client de 250 + 50 autre ${r.err || ""}`);
const PPOS = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-20', 300, 'virement') returning id", [AUTRE, dos])).id;
r = await essaie(comptable, "select banque_classer($1, $2)", [SAL, [{ cible: "rembourse_client", cible_id: PPOS, montant: 300 }]]);
ok(!r.ok && /remboursement noté/.test(r.err), "un remboursement client ne vise jamais un paiement reçu (montant positif)");
const cliA = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Autre', 'Agence') returning id", [ENT_A])).id;
const dosA = (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, 'A-1') returning id", [ENT_A, cliA])).id;
const PAIA = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-20', -300, 'virement') returning id", [ENT_A, dosA])).id;
r = await essaie(comptable, "select banque_classer($1, $2)", [SAL, [{ cible: "rembourse_client", cible_id: PAIA, montant: 300 }]]);
ok(!r.ok && /introuvable/.test(r.err), "la fiche d'une autre organisation est refusée");

// ---- Masque ---------------------------------------------------------------------------------------------------------------------------
const lu = async (u) => (await essaie(u, "select cible, libelle, libelle_masque from banque_rapprochements_import($1) where cible in ('rembourse_recu', 'rembourse_client') order by cible", [IMP])).rows;
const vuAdmin = await lu(admin);
ok(vuAdmin.length === 2 && vuAdmin.every((x) => !x.libelle_masque) && vuAdmin.find((x) => x.cible === "rembourse_recu").libelle.includes("ESSAI-216"), "l'administratrice lit le détail des remboursements");
const vuLecteur = await lu(lecteur);
ok(vuLecteur.length === 2 && vuLecteur.every((x) => x.libelle_masque && x.libelle === ""), "« banque.voir » seul ne lit pas le détail d'un remboursement (client ou partenaire)");
const err = async (u) => (await essaie(u, "select libelle, libelle_masque from banque_rapprochements_import($1) where cible = 'erreur' and montant = 70 and libelle_masque is not null order by libelle desc limit 1", [IMP])).rows[0];
ok((await err(admin)).libelle.includes("Client Essai"), "l'administratrice lit le libellé d'un virement reçu par erreur");
ok((await err(lecteur)).libelle === "", "« banque.voir » seul ne lit pas le libellé tapé d'une nature sans fiche de la 216");

// ---- Retour -------------------------------------------------------------------------------------------------------------------------
// Règle des retours (exploitation.md) : ceux des migrations suivantes d'abord, dans l'ordre inverse.
horsEtatFinal("retours des migrations suivantes puis de la 216, avec son refus", 5);
for (const f of retoursApres(migrations, M216)) await db.exec(lire(f));
let refus = null;
try { await db.exec(lire(R216)); } catch (e) { refus = e.message; await db.exec("rollback"); }
ok(refus && /7 rapprochement/.test(refus), `le retour est refusé tant que des natures nouvelles existent (${refus})`);
// Une proposition refusée d'une nature nouvelle ne bloque pas le retour : elle passe en « autre ».
const LOTR = (await un("select gen_random_uuid() id")).id;
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, $4, 'rembourse_recu', $5, 10, 'ia', 'refuse')", [Z, SECRET, E3, LOTR, NET]);
await db.exec("delete from banque_rapprochements where cible in ('rembourse_recu', 'rembourse_client', 'retrait', 'pret_recu', 'pret_rembourse', 'erreur') and statut <> 'refuse'");
await db.exec(lire(R216));
ok(true, "le retour passe une fois les natures nouvelles retirées (une proposition refusée reste)");
ok((await un("select cible, cible_id from banque_rapprochements where lot = $1", [LOTR])).cible === "autre", "la proposition refusée passe en « autre », sans fiche");
r = await essaie(comptable, "select banque_classer($1, $2)", [E3, [{ cible: "apport", montant: 10 }]]);
ok(r.ok, "après le retour, les natures d'avant marchent toujours");
let ancien = null;
try { await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, montant, origine) values ($1, $2, $3, gen_random_uuid(), 'retrait', 1, 'personne')", [Z, SECRET, RET]); } catch (e) { ancien = e.message; }
ok(!!ancien, "après le retour, « retrait » est refusé par la contrainte d'avant");
await db.exec(lire(M216));
await db.exec(lire(M216));
for (const f of autour(migrations, M216).apres) await db.exec(lire(f));
const E5 = await mv(40);
r = await essaie(comptable, "select banque_classer($1, $2)", [E5, [{ cible: "erreur", montant: 40 }]]);
ok(r.ok, `216 rejouée deux fois après le retour : les natures nouvelles reviennent ${r.err || ""}`);

console.log(echecs ? `${echecs} ÉCHEC(S)` : "TOUT EST BON");
process.exit(echecs ? 1 : 0);
