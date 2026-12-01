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
const migrations = fs.readdirSync(W).filter((n) => /^migration-\d+-.*\.sql$/.test(n) && NUM(n) >= 17).sort((a, b) => NUM(a) - NUM(b));
const NOTRES = migrations.filter((n) => NUM(n) >= 200 && NUM(n) <= 206);
// La 213 (masquage des salaires, contrôle verif-banque-salaires.mjs) se défait avant les sept et se rejoue après.
const MASQUE = "migration-213-banque-masque-salaires.sql";
const RETOURS = [MASQUE, ...[...NOTRES].reverse()].map((m) => m.replace("migration-", "retour-"));
ok(NOTRES.length === 7, `sept migrations Banque (${NOTRES.join(", ")})`);

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
for (const f of [...NOTRES, MASQUE]) await db.exec(lire(f));
ok(true, "toutes les migrations passent, et les 200 à 206 se rejouent sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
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

// Annulation de l'import.
r = await essaie(comptable, "select banque_import_annuler($1)", [IMP]);
ok(r.ok && (await un("select count(*)::int n from banque_rapprochements r join banque_mouvements m on m.id = r.mouvement_id where m.import_id = $1 and r.statut = 'valide'", [IMP])).n === 0, "annuler l'import retire ses rapprochements");
r = await essaie(comptable, "select banque_classer($1, $2)", [DEP, [{ cible: "autre" }]]);
ok(!r.ok && /annulé/.test(r.err), "plus rien ne se classe dans un relevé annulé");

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
for (let i = 0; i < 2; i++) for (const f of RETOURS) await db.exec(lire(f));
ok((await un("select to_regclass('public.banque_mouvements') t")).t === null, "les retours suppriment les tables et se rejouent");
ok(!(await un("select 'banque.voir' = any (toutes_permissions()) b")).b, "toutes_permissions() revient à la liste d'avant");
ok(!/banque/.test((await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'assistant_journal_usage_check'")).d), "le journal revient à ses usages");
for (const f of [...NOTRES, MASQUE]) await db.exec(lire(f));
ok((await un("select to_regclass('public.banque_mouvements') t")).t !== null, "les migrations repassent après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
