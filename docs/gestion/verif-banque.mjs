// Vérifie les migrations 200 à 206 (module Banque) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations.
// Données inventées. Deux organisations (Zwald, qui reçoit l'option, et une agence sans l'option) et cinq comptes (administratrice,
// comptable avec « banque.voir » et « banque.rapprocher », employé avec « banque.voir » seul, employé sans droit banque, administratrice
// de l'autre agence). Puis les gestes : créer un compte, importer (clé de service), classer un dépôt sur un paiement d'une autre
// entreprise, frais en dépense, proposition de l'IA en deux parts validée en lot, dépassement refusé, refus, rouvrir, ignorer, réponse à
// une question, annulation de l'import, option retirée, retour arrière rejoué deux fois puis migrations rejouées.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-banque.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, lot, avecRejeu, autour, retoursApres, horsEtatFinal } from "./verif-migrations.mjs";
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
const NOTRES = lot(migrations, "migration-200-banque-option-droits.sql", "migration-206-banque-fonctions.sql");
// La 213 (masquage des salaires, contrôle verif-banque-salaires.mjs) se défait avant les sept et se rejoue après.
const MASQUE = "migration-213-banque-masque-salaires.sql";
const ENTREPRISE = "migration-214-banque-entreprise-des-propositions.sql";
const RETOURS = [ENTREPRISE, MASQUE, ...[...NOTRES].reverse()].map((m) => m.replace("migration-", "retour-"));
ok(NOTRES.length === 7, `sept migrations Banque (${NOTRES.join(", ")})`);

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
// Les 200 à 206 et la 213 rejouées à leur place : rejouées après la 216, la 206 et la 213 remettraient leurs fonctions d'avant elle
// (banque_cible_visible, banque_valider_ligne, banque_rapprochements_import) et tout le contrôle porterait sur une base sans la 216.
for (const f of avecRejeu(migrations, ...NOTRES, MASQUE)) await db.exec(lire(f));
ok(true, "toutes les migrations passent, et les 200 à 206 se rejouent sans erreur, à leur place");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Organisations, entreprises, comptes -------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
ok((await un("select 'banque' = any (options) b from organisations where id = $1", [Z])).b, "l'organisation éditrice reçoit l'option banque");
const A = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{}') returning id")).id;
ok(!(await un("select 'banque' = any (options) b from organisations where id = $1", [A])).b, "une nouvelle organisation n'a pas l'option");
const ents = (await db.query("select id, slug from entites where organisation_id = $1 order by ordre", [Z])).rows;
const SECRET = ents.find((e) => e.slug === "secret").id;
const AUTRE = ents.find((e) => e.slug !== "secret").id;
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
await membre(comptable, SECRET, await role(SECRET, "Comptable", ["banque.voir", "banque.rapprocher", "finances.voir", "salaires.voir"]));
await membre(comptable, AUTRE, await role(AUTRE, "Comptable", ["finances.voir"]));
const lecteur = await compte("lecteur@essai.local", Z);
await membre(lecteur, SECRET, await role(SECRET, "Lecture", ["banque.voir"]));
const employe = await compte("employe@essai.local", Z);
await membre(employe, SECRET, await role(SECRET, "Équipe", ["dossiers.lire", "finances.voir"]));
const adminA = await compte("admin-a@essai.local", A, true);
ok((await un("select 'banque.regler' = any (toutes_permissions()) b")).b, "toutes_permissions() porte les droits banque");

// ---- Compte bancaire --------------------------------------------------------------------------------------------------------------
// La devise des entreprises d'essai, comme en production : celle du compte (THB).
await db.query("insert into reglages (entite_id, valeur) select id, '{\"devise\": \"THB\"}' from entites where organisation_id = $1 on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [Z]);
const pCompte = { entite_id: SECRET, format: "krungthai", banque: "Banque Essai", libelle: "Épargne", numero: "111-1-11111-1", devise: "THB", titulaire: "Société Essai" };
let r = await essaie(comptable, "select banque_compte_enregistrer($1) id", [pCompte]);
ok(!r.ok && /banque.regler/.test(r.err), "sans « banque.regler », pas de compte");
r = await essaie(admin, "select banque_compte_enregistrer($1) id", [pCompte]);
ok(r.ok, "l'administratrice crée le compte");
const CPT = r.rows[0].id;
ok((await un("select count(*)::int n from banque_categories where organisation_id = $1", [Z])).n === 10, "dix catégories de départ");
r = await essaie(adminA, "select banque_compte_enregistrer($1) id", [{ ...pCompte, entite_id: ENT_A, numero: "222-2-22222-2" }]);
ok(!r.ok, "sans l'option, l'administratrice de l'autre agence ne crée pas de compte");
r = await essaie(admin, "select * from banque_comptes_secrets");
ok(!r.ok || r.rows.length === 0, "personne ne lit les mots de passe chiffrés");

// ---- Import (clé de service, comme la fonction « banque ») ----------------------------------------------------------------------------
const IMP = (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, entrees, montant_entrees, sorties, montant_sorties, importe_par)
  values ($1, $2, $3, '2026-11', 'xls', 'essai.xls', repeat('a', 64), 1000, 1695, 2, 1900, 2, 1205, $4) returning id`, [Z, SECRET, CPT, admin])).id;
const mv = async (rang, montant, solde, code, contrepartie) => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
  values ($1, $2, $3, $4, $5, $10::date, '10:00', $6, 'essai', $7, $8, $9, $11) returning id`, [IMP, CPT, Z, SECRET, rang, code, montant, solde, contrepartie, `2026-11-0${rang}`, `e${rang}`])).id;
const DEP = await mv(1, 1500, 2500, "IORSDT", { banque: "014", compte: "9990001111" });
const VIR = await mv(2, -1200, 1300, "IORSWT", { compte: "9990002222", nom: "PERSONNE ESSAI", reference: "20261102000000000001" });
const FRA = await mv(3, -5, 1295, "IORSFE", { frais: true });
const DEP2 = await mv(4, 400, 1695, "IORSDT", { banque: "014", compte: "9990003333" });
await db.query("update banque_mouvements set frais_de = $1 where id = $2", [VIR, FRA]);
let double = null;
try { await db.query("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'xls', repeat('b', 64), 0, 0)", [Z, SECRET, CPT]); } catch (e) { double = e.message; }
ok(!!double, "un seul relevé gardé par compte et par mois");

// ---- Lecture selon les droits ------------------------------------------------------------------------------------------------------
const voir = async (u) => (await essaie(u, "select count(*)::int n from banque_mouvements")).rows?.[0]?.n;
ok((await voir(lecteur)) === 4 && (await voir(comptable)) === 4, "« banque.voir » lit les mouvements");
ok((await voir(employe)) === 0, "sans « banque.voir », aucun mouvement");
ok((await voir(adminA)) === 0, "l'autre organisation ne lit rien");

// ---- Paiement d'une autre entreprise, net d'un partenaire ------------------------------------------------------------------------------
const cli = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Client', 'Essai') returning id", [AUTRE])).id;
const dos = (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, 'ESSAI-1') returning id", [AUTRE, cli])).id;
const PAI = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-01', 1500, 'especes') returning id", [AUTRE, dos])).id;
const PAI2 = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-03', 250, 'especes') returning id", [AUTRE, dos])).id;
const PAI3 = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-03', 150, 'especes') returning id", [AUTRE, dos])).id;

r = await essaie(lecteur, "select banque_classer($1, $2)", [DEP, [{ cible: "paiement", cible_id: PAI, apprendre: { genre: "client", client_id: cli } }]]);
ok(!r.ok && /rapprocher/.test(r.err), "« banque.voir » seul ne classe pas");
r = await essaie(comptable, "select banque_classer($1, $2)", [DEP, [{ cible: "paiement", cible_id: PAI, apprendre: { genre: "client", client_id: cli } }]]);
ok(r.ok, `le dépôt se classe sur un paiement d'une autre entreprise de l'organisation ${r.err || ""}`);
ok((await un("select statut from banque_mouvements where id = $1", [DEP])).statut === "rapproche", "le dépôt est rapproché");
ok((await un("select genre, vu_fois from banque_contreparties where compte = '9990001111'")).genre === "client", "la contrepartie est apprise (client)");
r = await essaie(employe, "select banque_classer($1, $2)", [DEP2, [{ cible: "paiement", cible_id: PAI2 }]]);
ok(!r.ok, "un employé sans droit banque ne classe rien");

// Frais : en dépense « frais bancaires », créée à la validation.
r = await essaie(comptable, "select banque_classer($1, $2)", [FRA, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Frais de virement" }]]);
ok(r.ok, `les frais deviennent une dépense ${r.err || ""}`);
ok((await un("select count(*)::int n from banque_depenses where categorie = 'frais_bancaires' and montant = 5")).n === 1, "une dépense de 5,00 en frais bancaires");
r = await essaie(comptable, "select banque_classer($1, $2)", [VIR, [{ cible: "depense", categorie: "inexistante" }]]);
ok(!r.ok && /Catégorie/.test(r.err), "catégorie inconnue refusée");

// Proposition de l'IA en deux parts (un dépôt couvre deux paiements en espèces), validée en lot.
const LOT = (await un("select gen_random_uuid() id")).id;
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, confiance, apprendre) values ($1, $2, $3, $4, 'paiement', $5, 250, 'ia', 80, '{\"genre\":\"associe\"}'), ($1, $2, $3, $4, 'paiement', $6, 150, 'ia', 80, '{\"genre\":\"associe\"}')", [Z, SECRET, DEP2, LOT, PAI2, PAI3]);
await db.query("select banque_mouvement_recalculer($1)", [DEP2]);
ok((await un("select statut from banque_mouvements where id = $1", [DEP2])).statut === "propose", "le dépôt porte une proposition");
r = await essaie(comptable, "select banque_valider($1) n", [[LOT]]);
ok(r.ok && r.rows[0].n === 2, `les deux parts se valident d'un clic ${r.err || ""}`);
ok((await un("select statut from banque_mouvements where id = $1", [DEP2])).statut === "rapproche", "400 = 250 + 150 : rapproché");

// Sens et montant de la fiche : un paiement ne s'attache pas à une sortie, ni au-delà de son montant.
r = await essaie(comptable, "select banque_classer($1, $2)", [VIR, [{ cible: "paiement", cible_id: PAI3, montant: 150 }]]);
ok(!r.ok && /sens/.test(r.err), "un paiement client sur une sortie est refusé");
const DEP3 = await mv(5, 150, 1845, "IORSDT", { banque: "014", compte: "9990005555" });
r = await essaie(comptable, "select banque_classer($1, $2)", [DEP3, [{ cible: "paiement", cible_id: PAI3 }]]);
ok(!r.ok && /tout son montant/.test(r.err), "un paiement déjà rapproché en entier ne sert pas une seconde fois");

// Dépassement : plus que le montant du mouvement.
r = await essaie(comptable, "select banque_classer($1, $2)", [VIR, [{ cible: "salaire", montant: 1000 }, { cible: "autre", montant: 300 }]]);
ok(!r.ok && /dépassent/.test(r.err), "des parts qui dépassent le mouvement sont refusées");
// Salaire (contrat avec la session « salaires » : pas de fiche ici).
r = await essaie(comptable, "select banque_classer($1, $2)", [VIR, [{ cible: "salaire", apprendre: { genre: "personne" } }]]);
ok(r.ok && (await un("select statut from banque_mouvements where id = $1", [VIR])).statut === "rapproche", "le virement se classe en salaire, sans fiche");
r = await essaie(comptable, "select banque_rouvrir($1)", [VIR]);
ok(r.ok && (await un("select statut from banque_mouvements where id = $1", [VIR])).statut === "a_expliquer", "rouvrir défait la validation");
// Refus d'une proposition.
const LOT2 = (await un("select gen_random_uuid() id")).id;
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, montant, origine) values ($1, $2, $3, $4, 'apport', 1200, 'ia')", [Z, SECRET, VIR, LOT2]);
r = await essaie(comptable, "select banque_refuser($1) n", [[LOT2]]);
ok(r.ok && (await un("select statut from banque_rapprochements where lot = $1", [LOT2])).statut === "refuse", "une proposition refusée reste, marquée refusée");
r = await essaie(comptable, "select banque_ignorer($1, 'essai')", [VIR]);
ok(r.ok && (await un("select statut from banque_mouvements where id = $1", [VIR])).statut === "ignore", "ignorer un mouvement");

// Question et réponse.
const Q = (await un("insert into banque_questions (organisation_id, entite_id, import_id, mouvements, question, choix) values ($1, $2, $3, $4, 'À qui est ce compte ?', '[]') returning id", [Z, SECRET, IMP, [DEP2]])).id;
ok((await essaie(lecteur, "select count(*)::int n from banque_questions")).rows[0].n === 0, "les questions (qui peuvent nommer un client) ne se lisent pas avec « banque.voir » seul");
ok((await essaie(admin, "select count(*)::int n from banque_questions")).rows[0].n === 1, "l'administratrice lit la question");
r = await essaie(lecteur, "select banque_repondre($1, 'Compte de l''associée')", [Q]);
ok(!r.ok, "« banque.voir » seul ne répond pas");
r = await essaie(comptable, "select banque_repondre($1, 'Compte de l''associée')", [Q]);
ok(r.ok && (await un("select statut from banque_questions where id = $1", [Q])).statut === "repondue", "la réponse est gardée");

// Dépense à la main, pièce jointe au bon chemin seulement.
r = await essaie(comptable, "select banque_depense_enregistrer($1) id", [{ entite_id: SECRET, date: "2026-11-20", montant: 350, categorie: "fournitures", libelle: "Papier", moyen: "especes", piece: { chemin: `${AUTRE}/00000000-0000-4000-8000-000000000001/x.pdf` } }]);
ok(!r.ok && /Pièce/.test(r.err), "une pièce d'une autre entreprise est refusée");
r = await essaie(comptable, "select banque_depense_enregistrer($1) id", [{ entite_id: SECRET, date: "2026-11-20", montant: 350, categorie: "fournitures", libelle: "Papier", moyen: "especes" }]);
ok(r.ok, `dépense en espèces au registre ${r.err || ""}`);
r = await essaie(lecteur, "select count(*)::int n from banque_depenses");
ok(r.rows[0].n === 2, "le lecteur voit le registre");

// Libellés : lus par la fonction, masqués à qui ne voit pas la cible (décision du 01.12.2026) ; la colonne ne se lit pas en direct.
await db.query("update banque_rapprochements set libelle = 'Client Essai · ESSAI-1', raison = 'Client Essai' where cible = 'paiement' and cible_id = $1", [PAI]);
const libelles = async (u) => (await essaie(u, "select cible, libelle, raison, libelle_masque from banque_rapprochements_import($1) where cible = 'paiement' and cible_id = $2", [IMP, PAI])).rows;
ok((await libelles(comptable))[0]?.libelle === "Client Essai · ESSAI-1", "« finances.voir » dans l'entreprise du paiement : libellé lisible");
const masque = (await libelles(lecteur))[0];
ok(masque && masque.libelle === "" && masque.raison === "" && masque.libelle_masque === true, "« banque.voir » seul : libellé et raison masqués");
ok(((await essaie(employe, "select * from banque_rapprochements_import($1)", [IMP])).rows || []).length === 0, "sans « banque.voir » : rien");
ok(!(await essaie(lecteur, "select libelle from banque_rapprochements limit 1")).ok, "la colonne libellé ne se lit pas en direct");
ok((await essaie(lecteur, "select id, montant from banque_rapprochements limit 1")).ok, "les autres colonnes se lisent");

// ---- Défaut du 01.12.2026 : propositions « Compte connu » sans l'entreprise de leur fiche (migration 214) ----------------------------
// La fonction « banque » écrivait les propositions des règles du code sans cible_entite_id : détail masqué à tous, administratrice comprise.
{
  const res = (await un("insert into reservations (entite_id, dossier_id, libelle, date_service, statut, montant_vente) values ($1, $2, 'Tour essai', '2026-11-12', 'confirme', 1000) returning id", [AUTRE, dos])).id;
  const COM = (await un("insert into reservations_nets (entite_id, reservation_id, net_prevu, commission_prevue) values ($1, $2, 800, 200) returning id", [AUTRE, res])).id;
  const PAI4 = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-12', 600, 'virement') returning id", [AUTRE, dos])).id;
  const cliA = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Client', 'Autre agence') returning id", [ENT_A])).id;
  const dosA = (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, 'AUTRE-1') returning id", [ENT_A, cliA])).id;
  const PAI_A = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-12', 700, 'virement') returning id", [ENT_A, dosA])).id;
  const COMM = await mv(7, 200, 2445, "IORSDT", { compte: "9990007777" });
  const DEP4 = await mv(8, 600, 3045, "IORSDT", { compte: "9990008888" });
  const DEP5 = await mv(9, 700, 3745, "IORSDT", { compte: "9990009999" });
  const propose = (m, cible, id, montant) => db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, libelle, origine, confiance, raison) values ($1, $2, $3, gen_random_uuid(), $4, $5, $6, 'Libellé essai', 'contrepartie', 90, 'Compte déjà connu.') ", [Z, SECRET, m, cible, id, montant]);
  await propose(COMM, "commission", COM, 200);
  await propose(DEP4, "paiement", PAI4, 600);
  await propose(DEP5, "paiement", PAI_A, 700);
  const vu = async (m) => (await essaie(admin, "select libelle, libelle_masque from banque_rapprochements_import($1) where mouvement_id = $2", [IMP, m])).rows[0];
  ok((await vu(COMM)).libelle_masque === true && (await vu(DEP4)).libelle_masque === true, "avant la 214 : sans entreprise de fiche, le détail est masqué même à l'administratrice (défaut reproduit)");
  await db.exec(lire(ENTREPRISE));
  await db.exec(lire(ENTREPRISE));
  const apres = async (m) => (await un("select cible_entite_id from banque_rapprochements where mouvement_id = $1", [m])).cible_entite_id;
  ok((await apres(COMM)) === AUTRE && (await apres(DEP4)) === AUTRE, "la 214 pose l'entreprise de la fiche (commission et paiement), rejouée sans effet");
  ok((await vu(COMM)).libelle === "Libellé essai" && (await vu(DEP4)).libelle_masque === false, "après la 214 : l'administratrice voit ce qu'elle valide");
  ok((await apres(DEP5)) === null, "une fiche d'une autre organisation n'est jamais posée (étanchéité)");
  ok((await essaie(lecteur, "select libelle_masque from banque_rapprochements_import($1) where mouvement_id = $2", [IMP, COMM])).rows[0].libelle_masque === true, "« banque.voir » seul : la commission reste masquée");
  await db.exec(lire(ENTREPRISE.replace("migration-", "retour-")));
  ok((await apres(COMM)) === null && (await apres(DEP4)) === null, "le retour 214 remet l'état d'avant");
  await db.exec(lire(ENTREPRISE));
  await db.query("delete from banque_rapprochements where mouvement_id = any ($1)", [[COMM, DEP4, DEP5]]);
  await db.query("delete from banque_mouvements where id = any ($1)", [[COMM, DEP4, DEP5]]);
}

// ---- Relecture de la PR 407 (01.12.2026) ---------------------------------------------------------------------------------------------
// R407-01 : un mouvement ignoré ne se classe pas, et le dépassement se contrôle même sur un mouvement ignoré.
const IGN = await mv(6, 400, 2245, "IORSDT", { banque: "014", compte: "9990006666" });
exige(await essaie(comptable, "select banque_ignorer($1, 'essai')", [IGN]), "ligne 233 : comptable, \"select banque_ignorer($1, 'essai')\", [IGN]");
r = await essaie(comptable, "select banque_classer($1, $2)", [IGN, [{ cible: "apport", montant: 400 }, { cible: "autre", montant: 9999 }]]);
ok(!r.ok && (await un("select coalesce(sum(montant), 0)::numeric n from banque_rapprochements where mouvement_id = $1 and statut = 'valide'", [IGN])).n == 0, `R407-01 : un mouvement ignoré ne se classe pas (400 + 9999 sur un dépôt de 400) ${r.err || ""}`);
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'autre', 9999, 'personne', 'valide')", [Z, SECRET, IGN]);
let depasse = null;
try { await db.query("select banque_mouvement_recalculer($1)", [IGN]); } catch (e) { depasse = e.message; }
ok(/dépassent/.test(depasse || ""), "R407-01 : le recalcul d'un mouvement ignoré contrôle aussi le dépassement");
await db.query("delete from banque_rapprochements where mouvement_id = $1", [IGN]);

// R407-03 : une dépense existante ne s'explique pas au-delà de son montant ; une dépense rapprochée garde son montant et sa date.
const D5 = (await un("select id from banque_depenses where categorie = 'frais_bancaires' and montant = 5 and annule_le is null")).id;
const FRA2 = await mv(7, -5, 2240, "IORSFE", { frais: true });
r = await essaie(comptable, "select banque_classer($1, $2)", [FRA2, [{ cible: "depense", cible_id: D5 }]]);
ok(!r.ok && /tout son montant/.test(r.err), `R407-03 : une dépense de 5 déjà rapprochée n'explique pas un second mouvement ${r.err || ""}`);
const pD5 = { id: D5, date: "2026-11-03", montant: 5, categorie: "frais_bancaires", libelle: "Frais de virement" };
r = await essaie(comptable, "select banque_depense_enregistrer($1) id", [{ ...pD5, montant: 7 }]);
ok(!r.ok && /rapprochée/.test(r.err), `R407-03 : le montant d'une dépense rapprochée ne change pas ${r.err || ""}`);
r = await essaie(comptable, "select banque_depense_enregistrer($1) id", [{ ...pD5, date: "2026-11-25" }]);
ok(!r.ok && /rapprochée/.test(r.err), "R407-03 : la date d'une dépense rapprochée ne change pas");
r = await essaie(comptable, "select banque_depense_enregistrer($1) id", [{ ...pD5, libelle: "Frais du virement" }]);
ok(r.ok, `R407-03 : son libellé, lui, se corrige ${r.err || ""}`);

// R407-05 : un client, un partenaire ou une catégorie d'une autre organisation ne s'apprennent pas.
const cliA = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Client', 'Autre') returning id", [ENT_A])).id;
const parA = (await un("insert into partenaires (entite_id, nom) values ($1, 'Partenaire Autre') returning id", [ENT_A])).id;
const APP = await mv(8, 300, 2540, "IORSDT", { banque: "014", compte: "9990008888" });
r = await essaie(comptable, "select banque_classer($1, $2)", [APP, [{ cible: "apport", apprendre: { genre: "client", client_id: cliA, partenaire_id: parA, categorie: "inexistante" } }]]);
const appris = await un("select client_id, partenaire_id, categorie from banque_contreparties where compte = '9990008888'");
ok(r.ok && appris && appris.client_id === null && appris.partenaire_id === null && appris.categorie === "", `R407-05 : client, partenaire et catégorie étrangers ne sont pas appris ${r.err || JSON.stringify(appris)}`);

// R407-08 : une question répondue ou close ne se répond plus ; répondre demande « finances.voir », comme la lire.
r = await essaie(comptable, "select banque_repondre($1, 'Autre réponse')", [Q]);
ok(!r.ok && (await un("select reponse from banque_questions where id = $1", [Q])).reponse === "Compte de l'associée", "R407-08 : une question déjà répondue ne se répond pas de nouveau");
const rapprocheur = await compte("rapprocheur@essai.local", Z);
await membre(rapprocheur, SECRET, await role(SECRET, "Rapprochement", ["banque.voir", "banque.rapprocher"]));
const Q2 = (await un("insert into banque_questions (organisation_id, entite_id, import_id, mouvements, question, choix) values ($1, $2, $3, $4, 'Qui a versé ce montant ?', '[]') returning id", [Z, SECRET, IMP, [APP]])).id;
r = await essaie(rapprocheur, "select banque_repondre($1, 'Une cliente')", [Q2]);
ok(!r.ok && /finances/.test(r.err), `R407-08 : sans « finances.voir », pas de réponse à une question qu'on ne lit pas ${r.err || ""}`);

// R409-01 : une garde d'écriture sur les dépenses, comme celles de la migration 213 (masquage des salaires), laisse passer l'annulation
// et le remplacement d'un relevé grâce au réglage de transaction gestion.banque_annulation. Garde d'essai, retirée plus bas.
await db.exec(`create function essai_garde_depense() returns trigger language plpgsql as $g$
begin
  if new.annule_le is distinct from old.annule_le and current_setting('gestion.banque_annulation', true) is distinct from 'on' then raise exception 'garde d''essai : dépense masquée'; end if;
  return new;
end $g$;
create trigger essai_garde before update on banque_depenses for each row execute function essai_garde_depense();`);

// Annulation de l'import.
r = await essaie(comptable, "select banque_import_annuler($1)", [IMP]);
ok(r.ok, `R409-01 : l'annulation d'un relevé passe une garde d'écriture des dépenses (gestion.banque_annulation) ${r.err || ""}`);
ok(r.ok && (await un("select count(*)::int n from banque_rapprochements r join banque_mouvements m on m.id = r.mouvement_id where m.import_id = $1 and r.statut = 'valide'", [IMP])).n === 0, "annuler l'import retire ses rapprochements");
r = await essaie(comptable, "select banque_classer($1, $2)", [DEP, [{ cible: "autre" }]]);
ok(!r.ok && /annulé/.test(r.err), "plus rien ne se classe dans un relevé annulé");
// R407-02 : la dépense créée par une validation de ce relevé est annulée avec lui ; celle saisie à la main reste.
ok((await un("select annule_le is not null a from banque_depenses where id = $1", [D5])).a, "R407-02 : annuler le relevé annule la dépense créée par sa validation");
ok((await un("select count(*)::int n from banque_depenses where categorie = 'fournitures' and annule_le is null")).n === 1, "R407-02 : la dépense saisie à la main reste au registre");

// R407-09 et R407-02 : remplacer un relevé en une transaction ; ses dépenses créées ne restent pas en double.
const impDec = async (statut, lettre) => (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, importe_par, statut)
  values ($1, $2, $3, '2026-12', 'xls', 'essai.xls', repeat($4, 64), 0, -20, $5, $6) returning id`, [Z, SECRET, CPT, lettre, admin, statut])).id;
const mvDec = async (imp, empreinte, rang = 1) => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
  values ($1, $2, $3, $4, $6, '2026-12-02', '10:00', 'IORSFE', 'essai', -20, -20, '{}', $5) returning id`, [imp, CPT, Z, SECRET, empreinte, rang])).id;
const ANCIEN = await impDec("garde", "c");
const FRA_A = await mvDec(ANCIEN, "dec-ancien");
r = await essaie(comptable, "select banque_classer($1, $2)", [FRA_A, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Frais de décembre" }]]);
ok(r.ok, `frais de décembre en dépense ${r.err || ""}`);
// R409-04 : une dépense qui a reçu une note (ou une pièce) depuis sa création.
const FRA_P = await mvDec(ANCIEN, "dec-avec-note", 2);
exige(await essaie(comptable, "select banque_classer($1, $2)", [FRA_P, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Frais annotés" }]]), "ligne 302 : comptable, \"select banque_classer($1, $2)\", [FRA_P, [{ cible: \"depense\", categorie: \"frais");
const DEP_NOTE = (await un("select id from banque_depenses where libelle = 'Frais annotés'")).id;
r = await essaie(comptable, "select banque_depense_enregistrer($1) id", [{ id: DEP_NOTE, date: "2026-12-02", montant: 20, categorie: "frais_bancaires", libelle: "Frais annotés", note: "Facture demandée à la banque" }]);
ok(r.ok, `note posée sur la dépense ${r.err || ""}`);
// R409-05 : une dépense dont le rapprochement a été défait (mouvement rouvert) reste au registre ; le relevé annulé l'emporte quand même.
const FRA_R = await mvDec(ANCIEN, "dec-rouvert", 3);
exige(await essaie(comptable, "select banque_classer($1, $2)", [FRA_R, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Frais rouverts" }]]), "ligne 308 : comptable, \"select banque_classer($1, $2)\", [FRA_R, [{ cible: \"depense\", categorie: \"frais");
exige(await essaie(comptable, "select banque_rouvrir($1)", [FRA_R]), "ligne 309 : comptable, \"select banque_rouvrir($1)\", [FRA_R]");
const NOUVEAU = await impDec("annule", "d");
const FRA_N = await mvDec(NOUVEAU, "dec-nouveau");
const FRA_PN = await mvDec(NOUVEAU, "dec-avec-note", 2);
r = await essaie(lecteur, "select banque_import_remplacer($1, $2)", [ANCIEN, NOUVEAU]);
ok(!r.ok, "R407-09 : « banque.voir » seul ne remplace pas un relevé");
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [ANCIEN, ANCIEN]);
ok(!r.ok && (await un("select statut from banque_imports where id = $1", [ANCIEN])).statut === "garde", "R407-09 : un remplacement invalide laisse l'ancien relevé gardé");
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [ANCIEN, NOUVEAU]);
const statuts = (await db.query("select id, statut, remplace_par from banque_imports where id in ($1, $2)", [ANCIEN, NOUVEAU])).rows;
ok(r.ok && statuts.find((x) => x.id === ANCIEN)?.statut === "remplace" && statuts.find((x) => x.id === ANCIEN)?.remplace_par === NOUVEAU && statuts.find((x) => x.id === NOUVEAU)?.statut === "garde",
  `R407-09 : l'ancien relevé est remplacé et le nouveau gardé, en une fois ${r.err || ""}`);
// Une ligne qui ne se retrouve pas (autre empreinte, plusieurs lignes de même date, montant et solde) suit la règle d'avant.
r = await essaie(comptable, "select banque_classer($1, $2)", [FRA_N, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Frais de décembre" }]]);
ok(r.ok && (await un("select count(*)::int n from banque_depenses where libelle = 'Frais de décembre' and annule_le is null")).n === 1, `R407-02 : revalider le relevé qui remplace ne crée pas de dépense en double ${r.err || ""}`);
const suivie = await un("select r.statut, r.cible_id, m.statut mstatut from banque_rapprochements r join banque_mouvements m on m.id = r.mouvement_id where r.mouvement_id = $1 and r.cible = 'depense'", [FRA_PN]);
ok((await un("select annule_le is null and note <> '' a from banque_depenses where id = $1", [DEP_NOTE])).a && suivie?.statut === "valide" && suivie?.cible_id === DEP_NOTE && suivie?.mstatut === "rapproche",
  `360 : la dépense annotée reste validée sur la ligne du nouveau relevé, avec sa note ${JSON.stringify(suivie || null)}`);
ok((await un("select annule_le is not null a from banque_depenses where libelle = 'Frais rouverts'")).a, "R409-05 : une dépense créée par ce relevé, au rapprochement défait depuis, est annulée avec lui");
await db.exec("drop trigger essai_garde on banque_depenses; drop function essai_garde_depense();");

// ---- Migration 360 : relevé partiel puis relevé complet -------------------------------------------------------------------------
const impJan = async (statut, lettre) => (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, importe_par, statut)
  values ($1, $2, $3, '2027-01', 'xls', 'essai.xls', repeat($4, 64), 0, 0, $5, $6) returning id`, [Z, SECRET, CPT, lettre, admin, statut])).id;
const mvJan = async (imp, rang, montant, solde, empreinte, jour = "2027-01-02", heure = "10:00") => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
  values ($1, $2, $3, $4, $5, $9, $10, 'X', 'essai', $6, $7, '{"banque": "014", "compte": "5550001111"}', $8) returning id`, [imp, CPT, Z, SECRET, rang, montant, solde, empreinte, jour, heure])).id;
const PARTIEL = await impJan("garde", "e");
const P1 = await mvJan(PARTIEL, 1, -30, -30, "j1");
const P2 = await mvJan(PARTIEL, 2, -40, -70, "j2", "2027-01-03");
const P3 = await mvJan(PARTIEL, 3, -50, -120, "j3", "2027-01-04");
const P4 = await mvJan(PARTIEL, 4, 500, 380, "j4", "2027-01-05");
const P5 = await mvJan(PARTIEL, 5, -60, 320, "j5-disparue", "2027-01-06");
exige(await essaie(comptable, "select banque_classer($1, $2)", [P1, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Janvier sans pièce" }]]), "360 : dépense sans pièce ni note");
exige(await essaie(comptable, "select banque_ignorer($1, 'Retrait à revoir')", [P2]), "360 : ligne ignorée avec une note");
exige(await essaie(comptable, "select banque_classer($1, $2)", [P3, [{ cible: "autre", montant: 20 }]]), "360 : une part sur deux");
exige(await essaie(comptable, "select banque_classer($1, $2)", [P5, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Ligne disparue" }]]), "360 : ligne absente du mois complet");
await db.query(`insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'apport', 500, 'ia', 'refuse')`, [Z, SECRET, P4]);
const QJ = (await un("insert into banque_questions (organisation_id, entite_id, import_id, mouvements, question, choix) values ($1, $2, $3, $4, 'Qui a versé ce montant ?', '[]') returning id", [Z, SECRET, PARTIEL, [P4]])).id;
const COMPLET = await impJan("annule", "f");
const C1 = await mvJan(COMPLET, 1, -30, -30, "j1");
const C2 = await mvJan(COMPLET, 2, -40, -70, "j2", "2027-01-03");
// Même opération lue d'un PDF : description différente, pas d'heure.
const C3 = await mvJan(COMPLET, 3, -50, -120, "j3-pdf", "2027-01-04", "");
const C4 = await mvJan(COMPLET, 4, 500, 380, "j4", "2027-01-05");
const C6 = await mvJan(COMPLET, 6, -10, 370, "j6", "2027-01-20");
const depAvant = (await un("select id from banque_depenses where libelle = 'Janvier sans pièce'")).id;
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [PARTIEL, COMPLET]);
ok(r.ok, `360 : le mois complet remplace le partiel ${r.err || ""}`);
const etatDe = async (id) => un("select statut, note from banque_mouvements where id = $1", [id]);
const partsDe = async (id) => (await db.query("select statut, cible, montant::float m from banque_rapprochements where mouvement_id = $1 order by cible", [id])).rows;
ok((await etatDe(C1)).statut === "rapproche" && (await un("select annule_le is null a from banque_depenses where id = $1", [depAvant])).a, "360 : une validation sans pièce ni note reste, sa dépense aussi");
ok((await etatDe(C2)).statut === "ignore" && (await etatDe(C2)).note === "Retrait à revoir", "360 : ignoré et sa note suivent");
ok((await partsDe(C3)).some((x) => x.statut === "valide" && x.m === 20) && (await etatDe(C3)).statut === "a_expliquer", "360 : la part validée suit, lue d'un PDF, le reste reste à expliquer");
ok((await partsDe(C4)).some((x) => x.statut === "refuse" && x.cible === "apport"), "360 : un refus suit, l'IA ne le reproposera pas");
ok((await un("select import_id, mouvements from banque_questions where id = $1", [QJ])).import_id === COMPLET && (await un("select mouvements from banque_questions where id = $1", [QJ])).mouvements[0] === C4, "360 : la question suit sa ligne");
ok((await etatDe(C6)).statut === "a_expliquer" && (await partsDe(C6)).length === 0, "360 : une ligne nouvelle arrive à expliquer");
ok((await un("select annule_le is not null a from banque_depenses where libelle = 'Ligne disparue'")).a, "360 : une ligne absente du mois complet suit la règle d'avant");

// 360 : une personne qui rapproche sans voir les salaires remplace un relevé : la ligne de salaire et sa note suivent, masquées.
const impFev = async (statut, lettre) => (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, importe_par, statut)
  values ($1, $2, $3, '2027-02', 'xls', 'essai.xls', repeat($4, 64), 0, -900, $5, $6) returning id`, [Z, SECRET, CPT, lettre, admin, statut])).id;
const SAL_A = await impFev("garde", "1");
const S1 = await mvJan(SAL_A, 1, -900, -900, "f1", "2027-02-01");
exige(await essaie(comptable, "select banque_classer($1, $2)", [S1, [{ cible: "salaire", libelle: "Salaire d'essai" }]]), "360 : salaire classé");
await db.query("update banque_mouvements set note = 'Prime comprise' where id = $1", [S1]);
const SAL_B = await impFev("annule", "2");
const S2 = await mvJan(SAL_B, 1, -900, -900, "f1", "2027-02-01");
r = await essaie(rapprocheur, "select banque_import_remplacer($1, $2)", [SAL_A, SAL_B]);
const s2 = await un("select statut, note from banque_mouvements where id = $1", [S2]);
ok(r.ok && s2.statut === "rapproche" && s2.note === "Prime comprise", `360 : sans « salaires.voir », le remplacement garde le salaire et sa note ${r.err || ""}`);
r = await essaie(rapprocheur, "select banque_rouvrir($1)", [S2]);
ok(!r.ok && /salaires/.test(r.err), `360 : et la ligne reste protégée après le remplacement ${r.err || ""}`);

// 360 : un compte retient QUEL client. L'écran envoie le genre seul : la personne se lit sur le paiement validé.
const cliC = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Payeuse', 'Essai') returning id", [SECRET])).id;
const dosC = (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, 'ESSAI-360') returning id", [SECRET, cliC])).id;
const payC = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2027-03-01', 700, 'virement') returning id", [SECRET, dosC])).id;
const MARS = (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, importe_par)
  values ($1, $2, $3, '2027-03', 'xls', 'essai.xls', repeat('3', 64), 0, 700, $4) returning id`, [Z, SECRET, CPT, admin])).id;
const M1 = await mvJan(MARS, 1, 700, 700, "m1", "2027-03-01");
const M2 = await mvJan(MARS, 2, 100, 800, "m2", "2027-03-02");
r = await essaie(comptable, "select banque_classer($1, $2)", [M1, [{ cible: "paiement", cible_id: payC, apprendre: { genre: "client" } }]]);
const connu = () => un("select client_id, genre from banque_contreparties where organisation_id = $1 and compte = '5550001111'", [Z]);
ok(r.ok && (await connu()).client_id === cliC, `360 : le compte retient le client du paiement validé ${r.err || ""}`);
r = await essaie(comptable, "select banque_classer($1, $2)", [M2, [{ cible: "autre", apprendre: { genre: "client" } }]]);
ok(r.ok && (await connu()).client_id === cliC, `360 : une validation qui ne dit pas qui ne l'efface pas ${r.err || ""}`);
// Rattrapage : un compte retenu avant la 360, sans la personne.
await db.query("update banque_contreparties set client_id = null where compte = '5550001111'");
await db.exec(lire("migration-360-banque-reprise-rapprochements.sql"));
ok((await connu()).client_id === cliC, "360 : la migration rejouée retrouve la personne des validations passées");

// 360 : une opération ajoutée plus haut dans le mois décale les soldes : les lignes se retrouvent quand même.
const impAvr = async (statut, lettre) => (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, importe_par, statut)
  values ($1, $2, $3, '2027-04', 'xls', 'essai.xls', repeat($4, 64), 0, 0, $5, $6) returning id`, [Z, SECRET, CPT, lettre, admin, statut])).id;
const AV_A = await impAvr("garde", "4");
const A1 = await mvJan(AV_A, 1, 90, 90, "av1", "2027-04-10");
exige(await essaie(comptable, "select banque_classer($1, $2)", [A1, [{ cible: "autre" }]]), "360 : ligne validée avant le décalage");
const AV_B = await impAvr("annule", "5");
await mvJan(AV_B, 1, 15, 15, "av0", "2027-04-02");
const B1 = await mvJan(AV_B, 2, 90, 105, "av1-decale", "2027-04-10");
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [AV_A, AV_B]);
ok(r.ok && (await un("select statut from banque_mouvements where id = $1", [B1])).statut === "rapproche", `360 : soldes décalés, la ligne validée se retrouve ${r.err || ""}`);

// ---- 360, relecture du 14.12.2026 : les cinq défauts reproduits -------------------------------------------------------------------
const imp360 = async (periode, statut, lettre) => (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, importe_par, statut)
  values ($1, $2, $3, $7, 'xls', 'essai.xls', repeat($4, 64), 0, 0, $5, $6) returning id`, [Z, SECRET, CPT, lettre, admin, statut, periode])).id;
const mv360 = async (imp, rang, montant, solde, description, jour, contrepartie = "{}") => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
  values ($1, $2, $3, $4, $5, $6, '10:00', 'X', $7, $8, $9, $10, $11) returning id`, [imp, CPT, Z, SECRET, rang, jour, description, montant, solde, contrepartie, [jour, montant, solde, description].join("|")])).id;
// 1. Soldes décalés : la description passe avant le solde.
const D_A = await imp360("2027-05", "garde", "6");
const ALICE = await mv360(D_A, 1, -100, 900, "ALICE", "2027-05-03");
const BOB = await mv360(D_A, 2, -100, 800, "BOB", "2027-05-03");
exige(await essaie(comptable, "select banque_classer($1, $2)", [ALICE, [{ cible: "autre", libelle: "Loyer Alice" }]]), "360-1 : Alice");
exige(await essaie(comptable, "select banque_ignorer($1, 'Note de Bob')", [BOB]), "360-1 : Bob");
const D_B = await imp360("2027-05", "annule", "7");
await mv360(D_B, 1, 100, 1100, "AJOUT", "2027-05-02");
const ALICE2 = await mv360(D_B, 2, -100, 1000, "ALICE", "2027-05-03");
const BOB2 = await mv360(D_B, 3, -100, 900, "BOB", "2027-05-03");
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [D_A, D_B]);
const etat360 = async (id) => un("select statut, note from banque_mouvements where id = $1", [id]);
ok(r.ok && (await etat360(ALICE2)).statut === "rapproche" && (await etat360(BOB2)).statut === "ignore" && (await etat360(BOB2)).note === "Note de Bob", `360-1 : chaque décision suit sa ligne ${r.err || ""}`);
// 5. Un écran en retard ne défait rien sur le relevé remplacé, et le dit.
for (const [sql, p] of [["select banque_rouvrir($1)", [ALICE]], ["select banque_ignorer($1, 'x')", [BOB]]]) {
  r = await essaie(comptable, sql, p);
  ok(!r.ok && /annulé ou remplacé/.test(r.err), `360-5 : geste refusé sur le relevé remplacé ${r.err || "passé"}`);
}
// 2. La fiche de salaire suit ; l'ancienne ligne reste masquée, même sans compte ni nom et avec une description différente.
const E_A = await imp360("2027-06", "garde", "8");
const PAYE = await mv360(E_A, 1, -900, -900, "VIREMENT XLS", "2027-06-02");
exige(await essaie(comptable, "select banque_classer($1, $2)", [PAYE, [{ cible: "salaire", libelle: "Salaire" }]]), "360-2 : salaire");
const E_B = await imp360("2027-06", "annule", "9");
const PAYE2 = await mv360(E_B, 1, -900, -900, "VIREMENT PDF", "2027-06-02");
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [E_A, E_B]);
ok(r.ok && (await un("select $1::uuid in (select banque_salaire_mouvements($2)) a", [PAYE, Z])).a && (await un("select $1::uuid in (select banque_salaire_mouvements($2)) a", [PAYE2, Z])).a, `360-2 : ancienne et nouvelle ligne de salaire restent masquées ${r.err || ""}`);
ok((await un("select prosrc from pg_proc where proname = 'paie_figer_fiche'")).prosrc.includes("gestion.banque_reprise") && (await un("select prosrc from pg_proc where proname = 'banque_reprendre'")).prosrc.includes("update paie_fiches"), "360-2 : la fiche de salaire suit sa ligne");
// 3. Ligne ignorée après une dépense annotée : aucune proposition cachée.
const F_A = await imp360("2027-07", "garde", "a");
const DEPI = await mv360(F_A, 1, -70, -70, "ACHAT", "2027-07-02");
exige(await essaie(comptable, "select banque_classer($1, $2)", [DEPI, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Achat annoté" }]]), "360-3 : dépense");
await db.query("update banque_depenses set note = 'reçu' where libelle = 'Achat annoté'");
exige(await essaie(comptable, "select banque_rouvrir($1)", [DEPI]), "360-3 : rouvrir");
exige(await essaie(comptable, "select banque_ignorer($1, '')", [DEPI]), "360-3 : ignorer");
const F_B = await imp360("2027-07", "annule", "b");
const DEPI2 = await mv360(F_B, 1, -70, -70, "ACHAT", "2027-07-02");
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [F_A, F_B]);
ok(r.ok && (await un("select count(*)::int n from banque_rapprochements where mouvement_id = $1 and statut = 'propose'", [DEPI2])).n === 0, `360-3 : pas de proposition sur une ligne ignorée ${r.err || ""}`);
// 4. Un versement pour deux clients : le compte n'est à aucun des deux.
const cliD = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Autre', 'Essai') returning id", [SECRET])).id;
const dosD = (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, 'ESSAI-360B') returning id", [SECRET, cliD])).id;
const pay2 = async (dos) => (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2027-08-01', 300, 'virement') returning id", [SECRET, dos])).id;
const G = await imp360("2027-08", "garde", "c");
const DEUX = await mv360(G, 1, 600, 600, "DEPOT", "2027-08-01", '{"banque": "014", "compte": "5550002222"}');
exige(await essaie(comptable, "select banque_classer($1, $2)", [DEUX, [{ cible: "paiement", cible_id: await pay2(dosC), montant: 300, apprendre: { genre: "client" } }, { cible: "paiement", cible_id: await pay2(dosD), montant: 300, apprendre: { genre: "client" } }]]), "360-4 : deux clients");
ok((await un("select client_id from banque_contreparties where organisation_id = $1 and compte = '5550002222'", [Z])).client_id === null, "360-4 : deux clients sur un versement, aucun n'est retenu");

// 360 : sans heure et soldes décalés, la décision d'Alice ne va jamais sur la ligne de Bob.
const H_A = await imp360("2027-09", "garde", "d");
const AL = await mv360(H_A, 1, -100, 900, "ALICE", "2027-09-03");
const BO = await mv360(H_A, 2, -100, 800, "BOB", "2027-09-03");
await db.query("update banque_mouvements set heure = '' where id in ($1, $2)", [AL, BO]);
exige(await essaie(comptable, "select banque_classer($1, $2)", [AL, [{ cible: "autre", libelle: "Loyer Alice" }]]), "360 : Alice sans heure");
const H_B = await imp360("2027-09", "annule", "e");
await mv360(H_B, 1, 100, 1100, "AJOUT", "2027-09-02");
const AL2 = await mv360(H_B, 2, -100, 1000, "ALICE", "2027-09-03");
const BO2 = await mv360(H_B, 3, -100, 900, "BOB", "2027-09-03");
await db.query("update banque_mouvements set heure = '' where import_id = $1", [H_B]);
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [H_A, H_B]);
ok(r.ok && (await etat360(BO2)).statut === "a_expliquer" && (await etat360(AL2)).statut === "a_expliquer", `360 : sans certitude, rien n'est reporté (et surtout pas sur Bob) ${r.err || ""}`);
// 360 : la dépense annotée n'est pas reproposée au-delà de ce qui reste à expliquer.
const I_A = await imp360("2027-10", "garde", "0");
const PART = await mv360(I_A, 1, -70, -70, "ACHAT", "2027-10-02");
exige(await essaie(comptable, "select banque_classer($1, $2)", [PART, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Achat en partie" }]]), "360 : dépense entière");
await db.query("update banque_depenses set note = 'reçu' where libelle = 'Achat en partie'");
exige(await essaie(comptable, "select banque_rouvrir($1)", [PART]), "360 : rouvrir");
exige(await essaie(comptable, "select banque_classer($1, $2)", [PART, [{ cible: "autre", montant: 20 }]]), "360 : une part de 20");
const I_B = await db.query(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, importe_par, statut)
  values ($1, $2, $3, '2027-10', 'xls', 'essai.xls', repeat('ab', 32), 0, 0, $4, 'annule') returning id`, [Z, SECRET, CPT, admin]).then((x) => x.rows[0].id);
const PART2 = await mv360(I_B, 1, -70, -70, "ACHAT", "2027-10-02");
r = await essaie(comptable, "select banque_import_remplacer($1, $2)", [I_A, I_B]);
ok(r.ok && (await un("select count(*)::int n from banque_rapprochements where mouvement_id = $1 and statut = 'propose'", [PART2])).n === 0, `360 : pas de proposition plus grande que le reste ${r.err || ""}`);

// Option retirée : plus rien ne se lit.
await db.query("update organisations set options = array_remove(options, 'banque') where id = $1", [Z]);
ok((await voir(comptable)) === 0, "option retirée : plus rien ne se lit");
await db.query("update organisations set options = options || array['banque'] where id = $1", [Z]);

// Journal de l'assistant : les usages existants restent permis, les nouveaux s'ajoutent.
console.log("  contrainte du journal :", (await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'assistant_journal_usage_check'")).d);
let journal = null;
try { await db.query("insert into assistant_journal (user_id, usage, statut) values ($1, 'banque', 'ok'), ($1, 'agent', 'ok')", [admin]); } catch (e) { journal = e.message; }
ok(!journal, `usages « banque » et « agent » permis dans le journal ${journal || ""}`);

// ---- Retour arrière ---------------------------------------------------------------------------------------------------------------
// Règle des retours : tous ceux des migrations suivantes d'abord, dans l'ordre inverse, puis les sept. Ceux de la Banque une seconde fois.
horsEtatFinal("retours de toutes les migrations suivantes puis des sept migrations Banque", 3);
for (const f of [...retoursApres(migrations, NOTRES[0]), NOTRES[0].replace("migration-", "retour-")]) await db.exec(lire(f));
for (const f of RETOURS) await db.exec(lire(f));
ok((await un("select to_regclass('public.banque_mouvements') t")).t === null, "les retours suppriment les tables et se rejouent");
ok(!(await un("select 'banque.voir' = any (toutes_permissions()) b")).b, "toutes_permissions() revient à la liste d'avant");
ok(!/banque/.test((await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'assistant_journal_usage_check'")).d), "le journal revient à ses usages");
for (const f of [NOTRES[0], ...autour(migrations, NOTRES[0]).apres]) await db.exec(lire(f));
ok((await un("select to_regclass('public.banque_mouvements') t")).t !== null, "les migrations repassent après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
