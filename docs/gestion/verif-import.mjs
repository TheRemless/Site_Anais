// Vérifie les migrations 188 et 189 (import de clients, partenaires et tarifs) sur un Postgres en mémoire : schema.sql puis toutes les
// migrations. Deux organisations fictives (A avec deux entreprises, B avec une), des rôles inventés, des données inventées.
// Contrôles : matrice rôle x objet x entreprise, cloison entre organisations, validation par la base, idempotence, reprise d'un lot,
// annulation, 10 000 lignes mesurées, puis retour en arrière rejoué deux fois et migrations reposées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-import.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, horsEtatFinal, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
const i187 = migrations.indexOf("migration-187-champs-propres.sql");
ok(i187 >= 0 && migrations.indexOf("migration-188-imports.sql") === i187 + 1 && migrations.indexOf("migration-189-importer.sql") === i187 + 2, "187, 188 et 189 passent dans l'ordre, après les précédentes");
for (const f of migrations) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const zwaldAvant = await un(`select (select count(*) from clients c join entites e on e.id = c.entite_id where e.organisation_id = '${ZWALD}')::int clients,
  (select count(*) from partenaires p join entites e on e.id = p.entite_id where e.organisation_id = '${ZWALD}')::int partenaires,
  (select count(*) from prestations p join entites e on e.id = p.entite_id where e.organisation_id = '${ZWALD}')::int prestations`);

// ---- Deux organisations fictives ----------------------------------------------------------------------------------------------
const OA = (await un("insert into organisations (nom, fuseau, langue) values ('Agence Alpha (fictive)', 'Europe/Zurich', 'fr') returning id")).id;
const OB = (await un("insert into organisations (nom, fuseau, langue) values ('Agence Beta (fictive)', 'Europe/Paris', 'en') returning id")).id;
const ent = async (org, slug) => (await un("insert into entites (organisation_id, slug, nom) values ($1, $2, $3) returning id", [org, slug, slug.toUpperCase()])).id;
const A1 = await ent(OA, "alpha-voyages");
const A2 = await ent(OA, "alpha-excursions");
const B1 = await ent(OB, "beta-tours");
const compte = async (email) => (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
const role = async (e, nom, perms) => (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [e, nom, perms])).id;
const membre = (u, e, r) => db.query("insert into membres values ($1, $2, $3)", [u, e, r]);

const ADMIN_A = await compte("admin@alpha.test");
await db.query("update profils set organisation_id = $1, super_admin = true where user_id = $2", [OA, ADMIN_A]);
const ADMIN_B = await compte("admin@beta.test");
await db.query("update profils set organisation_id = $1, super_admin = true where user_id = $2", [OB, ADMIN_B]);
const VENTES = await compte("ventes@alpha.test");
await membre(VENTES, A1, await role(A1, "Ventes", ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire"]));
const LECTURE = await compte("lecture@alpha.test");
await membre(LECTURE, A1, await role(A1, "Lecture", ["clients.lire", "partenaires.lire"]));
const CATALOGUE = await compte("catalogue@alpha.test");
await membre(CATALOGUE, A1, await role(A1, "Catalogue sans prix", ["partenaires.lire", "partenaires.ecrire"]));
const TARIFS = await compte("tarifs@alpha.test");
await membre(TARIFS, A1, await role(A1, "Tarifs complets", ["partenaires.lire", "partenaires.ecrire", "partenaires.prix", "partenaires.nets", "partenaires.supprimer"]));
const LIMITE = await compte("limite@alpha.test");
await membre(LIMITE, A1, (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Ventes, ses dossiers', 'mes_dossiers', $2) returning id", [A1, ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire"]])).id);
const SUPPR = await compte("suppr@alpha.test");
await membre(SUPPR, A1, await role(A1, "Ventes et suppression", ["clients.lire", "clients.ecrire", "clients.supprimer", "dossiers.lire", "dossiers.ecrire"]));

const comme = async (u, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
const appel = async (u, fn, ...args) => {
  const r = await comme(u, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args);
  return r.ok ? { ok: true, r: r.rows[0].r } : r;
};
const empreinte = (s) => s.padEnd(64, "0").slice(0, 64);
const lot = (lignes) => JSON.stringify(lignes.map((l, i) => ({ n: i + 1, ...l })));

// ---- Matrice rôle x objet x entreprise ----------------------------------------------------------------------------------------
console.log("Matrice des droits (essai, rien n'est écrit) :");
const objets = { clients: { fn: "importer_clients", ligne: { nom: "Essai", telephone: "+41791234567" } }, partenaires: { fn: "importer_partenaires", ligne: { nom: "Bateau Essai" } }, tarifs: { fn: "importer_tarifs", ligne: { partenaire: "Inconnu", libelle: "Tour" } } };
const roles = { ADMIN_A, VENTES, LECTURE, CATALOGUE, TARIFS, ADMIN_B };
const attendu = {
  ADMIN_A: { A1: ["clients", "partenaires", "tarifs"], A2: ["clients", "partenaires", "tarifs"], B1: [] },
  VENTES: { A1: ["clients"], A2: [], B1: [] },
  LECTURE: { A1: [], A2: [], B1: [] },
  CATALOGUE: { A1: ["partenaires", "tarifs"], A2: [], B1: [] },
  TARIFS: { A1: ["partenaires", "tarifs"], A2: [], B1: [] },
  ADMIN_B: { A1: [], A2: [], B1: ["clients", "partenaires", "tarifs"] },
};
const entreprises = { A1, A2, B1 };
const matrice = [];
for (const [nr, u] of Object.entries(roles)) {
  for (const [ne, e] of Object.entries(entreprises)) {
    for (const [no, o] of Object.entries(objets)) {
      const r = await appel(u, o.fn, e, null, lot([o.ligne]));
      const permis = attendu[nr][ne].includes(no);
      const c = await appel(u, "commencer_import", e, no, "essai.csv", empreinte("ab"), 1);
      matrice.push(`${nr} ${ne} ${no} : ${r.ok ? "permis" : "refusé"}`);
      ok(r.ok === permis && (permis || r.code === "42501") && c.ok === permis, `${nr} x ${no} x ${ne} : ${permis ? "permis" : "refusé par la base (42501)"}`);
    }
  }
}
ok(!(await comme(VENTES, "insert into imports (entite_id, objet, empreinte, lignes) values ($1, 'clients', $2, 1)", [A1, empreinte("cd")])).ok, "aucune écriture directe dans imports depuis l'application");
ok(!(await comme(ADMIN_A, "insert into imports_lignes (import_id, numero, entite_id, objet, statut, cle) values (gen_random_uuid(), 1, $1, 'clients', 'cree', md5('x'))", [A1])).ok, "ni dans imports_lignes");
ok(!(await comme(VENTES, "select ouvrir_lot_import($1, 'clients', null, '[{\"n\":1}]')", [A1])).ok, "les fonctions internes ne s'appellent pas depuis l'application");

// ---- Validation par la base ---------------------------------------------------------------------------------------------------
console.log("Validation de chaque ligne par la base :");
const essai = await appel(VENTES, "importer_clients", A1, null, lot([
  { nom: "Martin", prenom: "Lea", telephone: "+41791234567", email: "lea@example.test" },
  { nom: "", prenom: "Sans nom" },
  { nom: "Bad", telephone: "0791234567" },
  { nom: "Court", telephone: "+4179123456" },
  { nom: "Mail", email: "pas-un-mail" },
  { nom: "Formule", notes: "=HYPERLINK(\"http://example.test\")" },
  { nom: "Martin", prenom: "Léa", telephone: "+41 79 123 45 67" },
  { nom: "X".repeat(151) },
]));
const st = essai.r.map((x) => `${x.n}:${x.statut}`).join(" ");
ok(essai.ok && st === "1:nouvelle 2:erreur 3:erreur 4:erreur 5:erreur 6:nouvelle 7:doublon 8:erreur", `classement de l'essai : ${st}`);
ok(/nom manquant/.test(essai.r[1].raison) && /indicatif/.test(essai.r[2].raison) && /nombre de chiffres/.test(essai.r[3].raison) && /e-mail/.test(essai.r[4].raison) && /même téléphone/.test(essai.r[6].raison), "chaque refus porte sa raison écrite");
ok((await un("select count(*)::int n from clients where entite_id = $1", [A1])).n === 0, "l'essai n'écrit rien");
const types = await appel(VENTES, "importer_clients", A1, null, lot([{ nom: { objet: 1 } }, { nom: ["a", "b"] }, { nom: 42 }, { nom: "Bon", notes: true }]));
const typesP = await appel(TARIFS, "importer_partenaires", A1, null, lot([{ nom: "P", telephones: [41791234567] }, { nom: "Q", emails: "a@b.test" }]));
ok(types.ok && types.r.every((x) => x.statut === "erreur" && /texte attendu/.test(x.raison)) && typesP.ok && typesP.r.every((x) => x.statut === "erreur"), "une cellule qui n'est pas du texte (objet, tableau, nombre, booléen) refuse la ligne (R388-11)");
const refusNav = await appel(VENTES, "importer_clients", A1, null, lot([{ nom: "Lisible", refus: "montant" }]));
ok(refusNav.ok && refusNav.r[0].statut === "erreur" && refusNav.r[0].raison === "illisible dans le fichier : montant", "une ligne que le navigateur n'a pas su lire est notée en erreur par la base");
ok(!(await appel(VENTES, "importer_clients", A1, null, JSON.stringify(Array.from({ length: 501 }, (_, i) => ({ n: i + 1, nom: "x" }))))).ok, "un envoi de 501 lignes est refusé");
ok(!(await appel(VENTES, "importer_clients", A1, null, JSON.stringify([{ n: 0, nom: "x" }]))).ok, "un numéro de ligne hors limites est refusé");
ok(!(await appel(VENTES, "importer_clients", A1, null, JSON.stringify([{ n: 1, nom: "x" }, { n: 1, nom: "y" }]))).ok, "deux lignes au même numéro dans un envoi sont refusées (R388-16)");
ok(!(await appel(VENTES, "commencer_import", A1, "clients", "gros.csv", empreinte("ef"), 10001)).ok, "un import de 10 001 lignes est refusé");

// ---- Import réel, reprise d'un lot, idempotence ---------------------------------------------------------------------------------
console.log("Import, reprise après coupure, second import du même fichier :");
const fichier = [
  { nom: "Martin", prenom: "Lea", telephone: "+41791234567", email: "lea@example.test" },
  { nom: "Dupont", prenom: "Marc", telephone: "+33612345678" },
  { nom: "Ng", prenom: "Ana", email: "ana@example.test", notes: "Ligne 1\nLigne 2, avec \"guillemets\"" },
  { nom: "Erreur", telephone: "12" },
  { nom: "Martin", prenom: "Lea", telephone: "+41791234567", email: "lea@example.test" },
];
const imp1 = (await appel(VENTES, "commencer_import", A1, "clients", "clients.csv", empreinte("11"), fichier.length)).r;
const r1 = await appel(VENTES, "importer_clients", A1, imp1, lot(fichier));
ok(r1.ok && r1.r.map((x) => x.statut).join(",") === "cree,cree,cree,erreur,doublon", `premier envoi : ${r1.ok ? r1.r.map((x) => x.statut).join(",") : r1.err}`);
ok(/même ligne que la ligne 1/.test(r1.r[4].raison), "la ligne recopiée plus bas dans le fichier est dite « même ligne que la ligne 1 »");
const r1bis = await appel(VENTES, "importer_clients", A1, imp1, lot(fichier));
ok(r1bis.ok && JSON.stringify(r1bis.r) === JSON.stringify(r1.r), "le même lot renvoyé après une coupure rend le même résultat");
ok((await un("select count(*)::int n from clients where entite_id = $1", [A1])).n === 3, "et ne crée rien de plus (3 fiches)");
ok(!(await appel(SUPPR, "importer_clients", A1, imp1, lot(fichier))).ok, "une autre personne ne peut pas écrire dans cet import");
const limite = await appel(LIMITE, "importer_clients", A1, null, lot([{ nom: "Autre", telephone: "+41791234567" }]));
ok(limite.ok && limite.r[0].statut === "doublon" && !/Martin|Lea/.test(limite.r[0].raison) && /fiche existante/.test(limite.r[0].raison), `un rôle limité à ses dossiers apprend le doublon sans le nom de la fiche : « ${limite.ok && limite.r[0].raison} »`);
ok(/Lea Martin/.test((await appel(VENTES, "importer_clients", A1, null, lot([{ nom: "Autre", telephone: "+41791234567" }]))).r[0].raison), "un rôle qui voit tout lit le nom");
const imp5 = (await appel(VENTES, "commencer_import", A1, "clients", "nom.csv", empreinte("5a"), 1)).r;
const r5 = await appel(VENTES, "importer_clients", A1, imp5, lot([{ nom: "Autre", telephone: "+41791234567" }]));
const garde5 = (await comme(LIMITE, "select raison from imports_lignes where import_id = $1", [imp5])).rows;
ok(r5.ok && /Lea Martin/.test(r5.r[0].raison) && garde5.length === 1 && !/Martin|Lea/.test(garde5[0].raison) && /fiche existante/.test(garde5[0].raison), `la raison gardée en base ne nomme personne, même relue par un rôle limité (R388-04) : « ${garde5[0] && garde5[0].raison} »`);
await appel(VENTES, "terminer_import", imp5);
ok(!(await appel(ADMIN_B, "importer_clients", B1, imp1, lot(fichier))).ok, "ni depuis une autre organisation");
const fin1 = (await appel(VENTES, "terminer_import", imp1)).r;
ok(fin1.crees === 3 && fin1.doublons === 1 && fin1.erreurs === 1 && fin1.statut === "termine", `décomptes tenus par la base : ${JSON.stringify(fin1)}`);
ok(!(await appel(VENTES, "importer_clients", A1, imp1, lot(fichier))).ok, "un import terminé ne reçoit plus de lignes");
const ana = await un("select notes, cree_par, champs from clients where nom = 'Ng'");
ok(ana.notes === "Ligne 1\nLigne 2, avec \"guillemets\"" && ana.cree_par === VENTES && JSON.stringify(ana.champs) === "{}", "retour à la ligne et guillemets gardés, auteur et champs vides posés");
const imp2 = (await appel(VENTES, "commencer_import", A1, "clients", "clients.csv", empreinte("11"), fichier.length)).r;
ok(imp2 !== imp1, "un second import du même fichier est un nouvel import");
const r2 = await appel(VENTES, "importer_clients", A1, imp2, lot(fichier));
ok(r2.ok && r2.r.filter((x) => x.statut === "cree").length === 0 && /déjà importée le/.test(r2.r[0].raison), "importé deux fois, le fichier ne crée aucun doublon");
await appel(VENTES, "terminer_import", imp2);
const reprise = (await appel(VENTES, "commencer_import", A1, "clients", "x.csv", empreinte("22"), 2)).r;
ok((await appel(VENTES, "commencer_import", A1, "clients", "x.csv", empreinte("22"), 2)).r === reprise, "le même fichier remis pendant un import en cours reprend cet import");

// ---- Cloison entre organisations ----------------------------------------------------------------------------------------------
const defs189 = (await un("select string_agg(pg_get_functiondef(oid), ' ') d from pg_proc where proname in ('ouvrir_lot_import', 'importer_clients', 'importer_partenaires', 'importer_tarifs')")).d;
ok(/pg_advisory_xact_lock\(hashtext\('import:'/.test(defs189) && !/on conflict do nothing/.test(defs189) && (defs189.match(/on conflict \(import_id, numero\) do nothing/g) || []).length === 3, "un lot à la fois par entreprise et par objet ; une clé d'import déjà prise annule le lot au lieu d'être avalée (R388-05)");
// La même clé déjà créée par un autre import pendant ce lot (course simulée en écrivant la ligne entre l'aperçu et l'écriture) : erreur, rien de créé.
const avantCourse = (await un("select count(*)::int n from clients where entite_id = $1", [A1])).n;
const impC = (await appel(VENTES, "commencer_import", A1, "clients", "course.csv", empreinte("c0"), 1)).r;
await db.query("create or replace function course_import() returns trigger language plpgsql as $$ begin if new.nom = 'Course' then insert into imports_lignes (import_id, numero, entite_id, objet, statut, cle) select $1, 9999, entite_id, 'clients', 'cree', md5('clients|' || jsonb_build_object('civilite', '', 'prenom', '', 'nom', 'Course', 'telephone', '', 'email', '', 'adresse', '', 'notes', '', 'champs', '{}'::jsonb)::text) from imports where id = $1; end if; return new; end $$".replaceAll("$1", `'${imp2}'`));
await db.query("create trigger course_import after insert on clients for each row execute function course_import()");
const course = await appel(VENTES, "importer_clients", A1, impC, lot([{ nom: "Course" }]));
await db.exec("drop trigger course_import on clients; drop function course_import();");
ok(!course.ok && /imports_lignes_cle/.test(course.err) && (await un("select count(*)::int n from clients where entite_id = $1", [A1])).n === avantCourse && !(await un("select 1 x from imports_lignes where numero = 9999")), "une course perdue sur la clé d'import lève une erreur et ne laisse aucune fiche hors suivi (R388-05)");
console.log("Cloison entre organisations :");
const impB = (await appel(ADMIN_B, "commencer_import", B1, "clients", "b.csv", empreinte("33"), 1)).r;
const rB = await appel(ADMIN_B, "importer_clients", B1, impB, lot([{ nom: "Martin", prenom: "Lea", telephone: "+41791234567", email: "lea@example.test" }]));
ok(rB.ok && rB.r[0].statut === "cree", "B importe un client au même téléphone qu'un client de A : nouveau chez B (rien de A n'est lu)");
ok((await comme(ADMIN_B, "select * from imports where entite_id = $1", [A1])).rows.length === 0 && (await comme(ADMIN_B, "select * from imports_lignes where entite_id = $1", [A1])).rows.length === 0, "B ne lit ni les imports ni les lignes de A");
ok((await comme(ADMIN_A, "select * from imports where entite_id = $1", [B1])).rows.length === 0, "A ne lit pas les imports de B");
ok(!(await appel(ADMIN_B, "terminer_import", imp1)).ok && !(await appel(ADMIN_B, "annuler_import", imp1)).ok, "B ne termine ni n'annule un import de A");
ok((await comme(VENTES, "select * from imports where entite_id = $1", [A1])).rows.length >= 2 && (await comme(VENTES, "select * from imports where entite_id = $1", [A2])).rows.length === 0, "une vendeuse lit les imports de son entreprise, pas ceux de l'autre entreprise de son organisation");
ok((await comme(CATALOGUE, "select * from imports where objet = 'clients'")).rows.length === 0, "un rôle sans droit sur les clients ne lit pas les imports de clients");
ok((await appel(ADMIN_A, "memoriser_correspondance", A1, "clients", JSON.stringify({ "Téléphone portable": "telephone", Remarque: "notes" }))).ok, "A retient sa correspondance de colonnes");
ok((await appel(ADMIN_A, "memoriser_correspondance", A2, "clients", JSON.stringify({ Mail: "email" }))).ok, "fusionnée d'une entreprise à l'autre de l'organisation");
ok(Object.keys((await comme(ADMIN_A, "select correspondance c from imports_correspondances where objet = 'clients'")).rows[0].c).length === 3, "la correspondance est tenue par organisation (3 colonnes)");
ok((await comme(ADMIN_B, "select * from imports_correspondances")).rows.length === 0, "B ne lit pas la correspondance de A");
ok(!(await appel(LECTURE, "memoriser_correspondance", A1, "clients", JSON.stringify({ x: "nom" }))).ok, "un rôle en lecture ne retient rien");
ok(!(await appel(ADMIN_A, "memoriser_correspondance", A1, "clients", JSON.stringify({ x: "<script>" }))).ok, "un champ de correspondance illisible est refusé");
ok((await un(`select count(*)::int n from imports where entite_id in (select id from entites where organisation_id = '${ZWALD}')`)).n === 0, "rien n'est écrit pour Zwald");

// ---- Partenaires et tarifs ----------------------------------------------------------------------------------------------------
console.log("Partenaires et tarifs :");
const impP = (await appel(TARIFS, "commencer_import", A1, "partenaires", "p.csv", empreinte("44"), 3)).r;
const rP = await appel(TARIFS, "importer_partenaires", A1, impP, lot([{ nom: "Bateaux du Lac", personne: "Ana", telephones: ["+41791112233"], emails: ["contact@bateaux.test"] }, { nom: "Bateaux du lac" }, { nom: "Guide Sud", telephones: ["079"] }]));
ok(rP.ok && rP.r.map((x) => x.statut).join(",") === "cree,doublon,erreur", `partenaires : ${rP.ok ? rP.r.map((x) => `${x.statut} ${x.raison}`).join(" | ") : rP.err}`);
const bateau = await un("select contact from partenaires where nom = 'Bateaux du Lac'");
ok(bateau.contact.telephones[0].numero === "+41791112233" && bateau.contact.emails[0] === "contact@bateaux.test", "contact rangé comme le formulaire le range");
await appel(TARIFS, "terminer_import", impP);
const lignesT = [
  { partenaire: "bateaux du lac", famille: "excursion", libelle: "Tour du lac", prix_vente: 120, prix_enfant: 60, unite: "pp", net: 90, net_enfant: 45 },
  { partenaire: "Bateaux du Lac", famille: "activite", libelle: "Pêche", prix_vente: 80.5, unite: "pp" },
  { partenaire: "Inconnu", libelle: "Rien" },
  { partenaire: "Bateaux du Lac", libelle: "Prix faux", prix_vente: "12" },
  { partenaire: "Bateaux du Lac", libelle: "Trois décimales", prix_vente: 1.005 },
  { partenaire: "Bateaux du Lac", libelle: "Unité", unite: "mois" },
];
const sansPrix = await appel(CATALOGUE, "importer_tarifs", A1, null, lot(lignesT));
ok(sansPrix.ok && /prix de vente/.test(sansPrix.r[0].raison) && /prix de vente/.test(sansPrix.r[1].raison), "sans le droit « prix de vente », une ligne avec prix est refusée par la base");
const sansNets = await appel(ADMIN_A, "importer_tarifs", A1, null, lot(lignesT));
ok(sansNets.ok && sansNets.r[0].statut === "nouvelle", "l'administratrice a tous les droits");
const impT = (await appel(TARIFS, "commencer_import", A1, "tarifs", "t.csv", empreinte("55"), lignesT.length)).r;
const rT = await appel(TARIFS, "importer_tarifs", A1, impT, lot(lignesT));
ok(rT.ok && rT.r.map((x) => x.statut).join(",") === "cree,cree,erreur,erreur,erreur,erreur", `tarifs : ${rT.ok ? rT.r.map((x) => `${x.statut} ${x.raison}`).join(" | ") : rT.err}`);
const tour = await un("select p.prix_vente, p.details, n.net, n.net_enfant from prestations p join prestations_nets n on n.prestation_id = p.id where p.libelle = 'Tour du lac'");
ok(Number(tour.prix_vente) === 120 && tour.details.enfant === 60 && Number(tour.net) === 90 && Number(tour.net_enfant) === 45, "prix de vente, prix enfant et nets enregistrés");
await appel(TARIFS, "terminer_import", impT);
ok((await comme(CATALOGUE, "select valeurs from imports_lignes where objet = 'tarifs'")).rows.length === 0 && (await comme(CATALOGUE, "select net from prestations_nets")).rows.length === 0, "sans le droit des nets, ni les nets ni les lignes d'import de tarifs ne se lisent (R388-02)");
ok((await comme(TARIFS, "select valeurs from imports_lignes where objet = 'tarifs' and valeurs ? 'net'")).rows.length >= 1, "avec le droit des nets, les lignes de tarifs se lisent");

// ---- Annulation ---------------------------------------------------------------------------------------------------------------
console.log("Annuler un import :");
ok(!(await appel(VENTES, "annuler_import", imp1)).ok, "sans le droit de supprimer les clients, l'annulation est refusée");
const [martin, dupont] = [await un("select id from clients where nom = 'Martin' and entite_id = $1", [A1]), await un("select id from clients where nom = 'Dupont' and entite_id = $1", [A1])];
exige(await comme(VENTES, "update clients set notes = 'appelé' where id = $1", [martin.id]), "ligne 240 : VENTES, \"update clients set notes = 'appelé' where id = $1\", [martin.id]", true);
await db.query("insert into dossiers (entite_id, ref, client_id) values ($1, 'A-0001', $2)", [A1, dupont.id]);
// Migration 186 : un client importé à qui l'assistant a attaché un souvenir. Le supprimer effacerait le souvenir (on delete cascade).
const ana2 = await un("select id from clients where nom = 'Ng' and entite_id = $1", [A1]);
const avecMemoire = !!(await un("select to_regclass('public.agent_memoire') t")).t;
if (avecMemoire) await db.query("insert into agent_memoire (entite_id, client_id, texte) values ($1, $2, 'revient chaque année en décembre')", [A1, ana2.id]);
const essaiAnn = await appel(SUPPR, "annuler_import", imp1, true);
const ann = await appel(SUPPR, "annuler_import", imp1);
ok(essaiAnn.ok && essaiAnn.r.essai === true && JSON.stringify(essaiAnn.r.gardes) === JSON.stringify(ann.r.gardes) && essaiAnn.r.retires === ann.r.retires, "l'essai d'annulation annonce exactement ce que l'annulation fait, sans rien supprimer (R388-09)");
ok(avecMemoire, "la migration 186 (mémoire de l'assistant) est dans la base de contrôle");
ok(ann.ok && ann.r.gardes.some((g) => g.id === ana2.id && /souvenirs/.test(g.raison)) && (await un("select count(*)::int n from agent_memoire where client_id = $1", [ana2.id])).n === 1, "une fiche importée qui a un souvenir de l'assistant reste, son souvenir aussi");
await db.query("delete from agent_memoire where client_id = $1", [ana2.id]);
ok(ann.ok && ann.r.retires === 0 && ann.r.gardes.length === 3, `retire ce qui n'a pas bougé, garde le reste : ${ann.ok ? JSON.stringify(ann.r) : ann.err}`);
ok(ann.ok && ann.r.gardes.some((g) => /modifiée depuis/.test(g.raison)) && ann.r.gardes.some((g) => /dossier/.test(g.raison)), "et dit pourquoi chaque fiche reste");
ok((await un("select statut, retires, gardes from imports where id = $1", [imp1])).statut === "annule", "l'import est marqué annulé, avec qui et quand");
ok(!(await appel(SUPPR, "annuler_import", imp1)).ok, "un import annulé ne s'annule pas deux fois");
const imp3 = (await appel(VENTES, "commencer_import", A1, "clients", "clients.csv", empreinte("66"), fichier.length)).r;
const r3 = await appel(VENTES, "importer_clients", A1, imp3, lot(fichier));
ok(r3.ok && r3.r[2].statut === "doublon" && r3.r[0].statut === "doublon", "après l'annulation, les fiches gardées restent des doublons à l'import suivant");
await appel(VENTES, "terminer_import", imp3);
const imp4 = (await appel(VENTES, "commencer_import", A1, "clients", "neuf.csv", empreinte("99"), 1)).r;
const r4 = await appel(VENTES, "importer_clients", A1, imp4, lot([{ nom: "Sans souvenir", email: "neuf@example.test" }]));
await appel(VENTES, "terminer_import", imp4);
const ann4 = await appel(SUPPR, "annuler_import", imp4);
ok(r4.ok && r4.r[0].statut === "cree" && ann4.ok && ann4.r.retires === 1 && !(await un("select id from clients where id = $1", [r4.r[0].id])), "une fiche importée sans dossier, sans souvenir et pas modifiée est bien retirée");
await db.query("update prestations_nets set net = 95 where prestation_id = (select id from prestations where libelle = 'Tour du lac')");
const annT = await appel(TARIFS, "annuler_import", impT);
ok(annT.ok && annT.r.retires === 1 && /nets modifiés/.test(annT.r.gardes[0].raison), "un tarif dont le net a changé depuis reste");
const annP = await appel(TARIFS, "annuler_import", impP);
ok(annP.ok && annP.r.retires === 0 && /tarifs/.test(annP.r.gardes[0].raison), "un partenaire qui a encore un tarif reste (jamais d'effacement en cascade)");

// ---- 10 000 lignes ------------------------------------------------------------------------------------------------------------
console.log("Annulation : tout ce qui retient une fiche (R388-06, R388-15) :");
{
  const impL = (await appel(SUPPR, "commencer_import", A1, "clients", "liens.csv", empreinte("d1"), 4)).r;
  const rL = await appel(SUPPR, "importer_clients", A1, impL, lot([{ nom: "Corbeille", email: "corbeille@example.test" }, { nom: "Conversation", email: "conv@example.test" }, { nom: "Nouvelle table", email: "nt@example.test" }, { nom: "Libre", email: "libre@example.test" }]));
  await appel(SUPPR, "terminer_import", impL);
  const id = (k) => rL.r[k].id;
  await db.query("insert into corbeille (table_name, ligne, entite_id) values ('dossiers', jsonb_build_object('client_id', $1::text), $2)", [id(0), A1]).catch(async () => db.query("insert into corbeille (table_name, ligne) values ('dossiers', jsonb_build_object('client_id', $1::text))", [id(0)]));
  await db.query("insert into whatsapp_conversations (organisation_id, telephone, client_id, entite_id) values ($1, '+41790000099', $2, $3)", [OA, id(1), A1]);
  await db.exec(`create table zz_nouvelle (id serial primary key, client_id uuid references clients (id) on delete cascade); insert into zz_nouvelle (client_id) values ('${id(2)}');`);
  const annL = await appel(SUPPR, "annuler_import", impL);
  const raisons = annL.ok ? Object.fromEntries(annL.r.gardes.map((g) => [g.numero, g.raison])) : {};
  ok(annL.ok && annL.r.retires === 1 && /corbeille : restaurez-le/.test(raisons[1]) && /conversation WhatsApp/.test(raisons[2]) && /reliée ailleurs \(zz_nouvelle\)/.test(raisons[3]), `client : corbeille, conversation WhatsApp et une table nouvelle qui pointe vers lui gardent la fiche : ${JSON.stringify(raisons)}`);
  ok((await un("select client_id from whatsapp_conversations where telephone = '+41790000099'")).client_id === id(1), "le lien de la conversation n'est pas défait");
  await db.exec("drop table zz_nouvelle");
  const impPL = (await appel(TARIFS, "commencer_import", A1, "partenaires", "pl.csv", empreinte("d2"), 3)).r;
  const rP2 = await appel(TARIFS, "importer_partenaires", A1, impPL, lot([{ nom: "Avec banque" }, { nom: "Avec tâche" }, { nom: "Avec conversation" }]));
  await appel(TARIFS, "terminer_import", impPL);
  await db.query("insert into partenaires_prives (entite_id, partenaire_id, paiement) values ($1, $2, 'IBAN fictif')", [A1, rP2.r[0].id]);
  await db.query("insert into taches (entite_id, titre, partenaire_id) values ($1, 'Rappeler', $2)", [A1, rP2.r[1].id]);
  await db.query("insert into whatsapp_conversations (organisation_id, telephone, partenaire_id, entite_id) values ($1, '+41790000098', $2, $3)", [OA, rP2.r[2].id, A1]);
  const annPL = await appel(TARIFS, "annuler_import", impPL);
  const rp = annPL.ok ? annPL.r.gardes.map((g) => g.raison).sort().join(" | ") : annPL.err;
  ok(annPL.ok && annPL.r.retires === 0 && /coordonnées de paiement/.test(rp) && /tâche/.test(rp) && /conversation WhatsApp/.test(rp), `partenaire : banque, tâche et conversation WhatsApp gardent la fiche : ${rp}`);
  ok((await un("select count(*)::int n from partenaires_prives where partenaire_id = $1", [rP2.r[0].id])).n === 1, "et la banque du partenaire n'est pas effacée en cascade");
}
console.log("10 000 lignes :");
const DIX = 10000;
const gros = Array.from({ length: DIX }, (_, i) => ({ n: i + 1, nom: `Client${i}`, prenom: "Test", telephone: `+4179${String(1000000 + i).padStart(7, "0")}`, email: `c${i}@example.test` }));
const t0 = performance.now();
const impG = (await appel(VENTES, "commencer_import", A2 === A2 ? A1 : A1, "clients", "gros.csv", empreinte("77"), DIX)).r;
let crees = 0;
for (let i = 0; i < DIX; i += 500) {
  const r = await appel(VENTES, "importer_clients", A1, impG, JSON.stringify(gros.slice(i, i + 500)));
  if (!r.ok) { ok(false, `lot ${i / 500 + 1} : ${r.err}`); break; }
  crees += r.r.filter((x) => x.statut === "cree").length;
}
const finG = (await appel(VENTES, "terminer_import", impG)).r;
const duree = (performance.now() - t0) / 1000;
ok(crees === DIX && finG.crees === DIX, `10 000 clients créés en 20 lots de 500 : ${duree.toFixed(1)} s sur PGlite (Postgres en WebAssembly, plus lent que Supabase)`);
const t1 = performance.now();
const essaiG = await appel(VENTES, "importer_clients", A1, null, JSON.stringify(gros.slice(0, 500)));
ok(essaiG.ok && essaiG.r.every((x) => x.statut === "doublon"), `aperçu d'un lot de 500 contre 10 003 fiches : ${((performance.now() - t1) / 1000).toFixed(2)} s, tout en doublon`);

const zwaldApres = await un(`select (select count(*) from clients c join entites e on e.id = c.entite_id where e.organisation_id = '${ZWALD}')::int clients,
  (select count(*) from partenaires p join entites e on e.id = p.entite_id where e.organisation_id = '${ZWALD}')::int partenaires,
  (select count(*) from prestations p join entites e on e.id = p.entite_id where e.organisation_id = '${ZWALD}')::int prestations`);
ok(JSON.stringify(zwaldAvant) === JSON.stringify(zwaldApres), `Zwald inchangé : ${JSON.stringify(zwaldApres)}`);

// ---- Rejeu et retour ----------------------------------------------------------------------------------------------------------
console.log("Rejeu, retour deux fois, reprise :");
for (const f of [...SANS_LISTES, "migration-188-imports.sql", "migration-189-importer.sql", ...AVEC_LISTES]) await db.exec(lire(f));
ok((await un("select count(*)::int n from imports")).n >= 8, "188 et 189 se rejouent sans rien perdre");
horsEtatFinal("retours 189 puis 188", 2);
for (const f of SANS_LISTES) await db.exec(lire(f));
for (let i = 0; i < 2; i++) {
  await db.exec(lire("retour-189-importer.sql"));
  await db.exec(lire("retour-188-imports.sql"));
}
ok(!(await un("select count(*)::int n from pg_proc where proname in ('importer_clients', 'annuler_import', 'commencer_import')")).n && !(await un("select to_regclass('public.imports') t")).t, "retours 189 puis 188 passés deux fois : fonctions et tables retirées");
ok((await un("select count(*)::int n from clients where entite_id = $1", [A1])).n > DIX, "les fiches importées restent après le retour");
for (const f of ["migration-188-imports.sql", "migration-189-importer.sql", ...AVEC_LISTES]) await db.exec(lire(f));
const impR = (await appel(VENTES, "commencer_import", A1, "clients", "r.csv", empreinte("88"), 1)).r;
ok((await appel(VENTES, "importer_clients", A1, impR, lot([{ nom: "Après retour" }]))).r[0].statut === "cree", "188 et 189 se reposent après le retour");

console.log("\nMatrice (rôle, entreprise, objet) :\n  " + matrice.join("\n  "));
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
