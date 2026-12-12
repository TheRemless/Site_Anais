// Vérifie la migration 213 (module Banque : les lignes de salaire sans « salaires.voir ») sur un Postgres en mémoire : schema.sql, données
// de départ, toutes les migrations. Données inventées. Trois comptes dans la même entreprise : « sans » (tous les droits de la banque,
// pas « salaires.voir »), « avec » (les mêmes et « salaires.voir »), « lecteur » (« banque.voir » seul). Lectures directes (comme l'API),
// lectures de l'écran, pièces jointes, gestes refusés, relevé annulé puis importé de nouveau, correction d'une fausse proposition,
// rejeu des migrations 200 à 206 puis 213, retour arrière.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-banque-salaires.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, lot, avecRejeu, retoursApres, horsEtatFinal, autour, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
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
const MASQUE = "migration-213-banque-masque-salaires.sql";
const RETOUR = "retour-213-banque-masque-salaires.sql";

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
// La 213 rejouée à sa place : après la 216, elle remettrait banque_rapprochements_import() d'avant elle.
for (const f of avecRejeu(migrations, MASQUE)) await db.exec(lire(f));
ok(true, "toutes les migrations passent, et la 213 se rejoue sans erreur, à sa place");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, rows: [] }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Organisation, comptes --------------------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const compte = async (email, permissions, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, Z, admin]);
  if (permissions) {
    const r = (await un("insert into roles (entite_id, nom, permissions) values ($1, $2, $3) returning id", [SECRET, email, permissions])).id;
    await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [id, SECRET, r]);
  }
  return id;
};
const BANQUE = ["banque.voir", "banque.rapprocher", "banque.regler", "finances.voir"];
const admin = await compte("admin@essai.local", null, true);
const sans = await compte("sans@essai.local", BANQUE);
const avec = await compte("avec@essai.local", [...BANQUE, "salaires.voir"]);
const lecteur = await compte("lecteur@essai.local", ["banque.voir"]);

const CPT = (await essaie(admin, "select banque_compte_enregistrer($1) id", [{ entite_id: SECRET, numero: "111-1-11111-1", devise: "THB", banque: "Banque Essai", libelle: "Courant" }])).rows[0].id;

// ---- Relevé (clé de service, comme la fonction « banque ») ------------------------------------------------------------------------
const importer = async (periode, statut = "garde") => (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin, statut)
  values ($1, $2, $3, $4, 'xls', repeat('a', 64), 10000, 5000, $5) returning id`, [Z, SECRET, CPT, periode, statut])).id;
let rang = 0;
const mv = async (imp, montant, description, contrepartie, empreinte = null) => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
  values ($1, $2, $3, $4, $5, '2026-11-25', '10:00', 'IORSWT', $6, $7, 5000, $8, $9) returning id`, [imp, CPT, Z, SECRET, ++rang, description, montant, contrepartie, empreinte || `e${rang}|${description}`])).id;
const proposer = async (mouvement, cible, montant, extra = {}) => {
  const lot = (await un("select gen_random_uuid() id")).id;
  await db.query(`insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, montant, categorie, libelle, raison, apprendre, origine, confiance)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ia', 90)`, [Z, SECRET, mouvement, lot, cible, montant, extra.categorie || "", extra.libelle || "", extra.raison || "", extra.apprendre || {}]);
  await db.query("update banque_mouvements set statut = 'propose' where id = $1", [mouvement]);
  return lot;
};

const IMP = await importer("2026-11");
const PROPOSE = await mv(IMP, -1000, "TR to 7000000001 PERSONNE UNE", { compte: "7000000001", nom: "PERSONNE UNE" });
const VALIDE = await mv(IMP, -2000, "TR to 7000000002 PERSONNE DEUX", { compte: "7000000002", nom: "PERSONNE DEUX" });
const DEPSAL = await mv(IMP, -3000, "TR to 7000000003 PERSONNE TROIS", { compte: "7000000003", nom: "PERSONNE TROIS" });
const AUTRE = await mv(IMP, -400, "TR to 7000000009 FOURNISSEUR ESSAI", { compte: "7000000009", nom: "FOURNISSEUR ESSAI" });
const ENTREE = await mv(IMP, 500, "Transfer From Client Essai", { nom: "CLIENT ESSAI" });

const SECRETS = /PERSONNE|700000000[123]|Salaire de|Fin de mois/;
const LOT = await proposer(PROPOSE, "salaire", 1000, { libelle: "Salaire de Personne Une", raison: "Fin de mois, Personne Une.", apprendre: { genre: "personne", categorie: "salaires", nom: "PERSONNE UNE" } });
await proposer(AUTRE, "depense", 400, { categorie: "fournitures", libelle: "Papier" });
let r = await essaie(avec, "select banque_classer($1, $2)", [VALIDE, [{ cible: "salaire", libelle: "Salaire de Personne Deux", apprendre: { genre: "personne", categorie: "salaires" } }]]);
ok(r.ok, `« salaires.voir » classe un virement en salaire ${r.err || ""}`);
r = await essaie(avec, "select banque_classer($1, $2)", [DEPSAL, [{ cible: "depense", categorie: "salaires", libelle: "Salaire de Personne Trois" }]]);
ok(r.ok, `« salaires.voir » classe un virement en dépense de salaire ${r.err || ""}`);
const DEP = (await un("select id from banque_depenses where categorie = 'salaires' and montant = 3000")).id;
// Une dépense de salaire en espèces, sans mouvement, avec sa pièce.
r = await essaie(avec, "select banque_depense_enregistrer($1) id", [{ entite_id: SECRET, date: "2026-11-28", montant: 700, categorie: "salaires", libelle: "Salaire de Personne Quatre", fournisseur: "PERSONNE QUATRE", moyen: "especes" }]);
const DEPESP = r.rows[0].id;
const PIECE = `${SECRET}/${DEPESP}/recu.pdf`;
r = await essaie(avec, "select banque_depense_enregistrer($1) id", [{ id: DEPESP, date: "2026-11-28", montant: 700, categorie: "salaires", libelle: "Salaire de Personne Quatre", fournisseur: "PERSONNE QUATRE", note: "PERSONNE QUATRE", piece: { chemin: PIECE, nom: "recu.pdf" } }]);
ok(r.ok, `pièce rattachée ${r.err || ""}`);
r = await essaie(avec, "insert into storage.objects (bucket_id, name) values ('banque-pieces', $1)", [PIECE]);
ok(r.ok, `« salaires.voir » dépose la pièce ${r.err || ""}`);
await db.query("insert into storage.objects (bucket_id, name) values ('autre-seau', $1)", [PIECE]);
const Q = (await un("insert into banque_questions (organisation_id, entite_id, import_id, mouvements, question) values ($1, $2, $3, $4, 'Personne Une est-elle salariée ?') returning id", [Z, SECRET, IMP, [PROPOSE]])).id;
const Q2 = (await un("insert into banque_questions (organisation_id, entite_id, import_id, mouvements, question) values ($1, $2, $3, $4, 'Quel est ce virement ?') returning id", [Z, SECRET, IMP, [ENTREE]])).id;

// ---- Lectures directes (API) ------------------------------------------------------------------------------------------------------
const direct = async (u, table) => (await essaie(u, `select * from ${table}`)).rows;
const colonnes = "id, mouvement_id, cible, categorie, apprendre, montant";
for (const [nom, u] of [["sans", sans], ["lecteur", lecteur]]) {
  const m = await direct(u, "banque_mouvements");
  ok(m.length === 2 && m.every((x) => [AUTRE, ENTREE].includes(x.id)), `${nom} : la lecture directe ne rend que les mouvements hors salaire (${m.length})`);
  const rp = (await essaie(u, `select ${colonnes} from banque_rapprochements`)).rows;
  ok(rp.length === 1 && rp[0].mouvement_id === AUTRE, `${nom} : aucun rapprochement de salaire en direct`);
  ok((await direct(u, "banque_depenses")).length === 0, `${nom} : aucune dépense de salaire en direct`);
  const cp = await direct(u, "banque_contreparties");
  ok(!SECRETS.test(JSON.stringify(cp)), `${nom} : aucune contrepartie salariée (${cp.length})`);
  ok((await essaie(u, "select name from storage.objects where bucket_id = 'banque-pieces'")).rows.length === 0, `${nom} : la pièce d'un salaire ne se lit pas`);
  const tout = JSON.stringify([m, rp, cp, await direct(u, "banque_questions"), await direct(u, "banque_imports")]);
  ok(!SECRETS.test(tout), `${nom} : aucun nom ni compte de salarié dans ce qui se lit en direct`);
}
const qs = await direct(sans, "banque_questions");
ok(qs.length === 1 && qs[0].id === Q2, "sans : la question sur la ligne de salaire ne se lit pas, l'autre oui");
ok((await direct(avec, "banque_mouvements")).length === 5, "avec : les cinq mouvements en direct");
ok((await direct(avec, "banque_depenses")).length === 2, "avec : les deux dépenses de salaire");
ok((await direct(avec, "banque_contreparties")).some((c) => c.nom === "PERSONNE DEUX"), "avec : la contrepartie salariée");
ok((await direct(avec, "banque_questions")).length === 2, "avec : les deux questions");
ok((await essaie(avec, "select name from storage.objects where bucket_id = 'banque-pieces'")).rows.length === 1, "avec : la pièce se lit");

// ---- Lectures de l'écran ----------------------------------------------------------------------------------------------------------
const ecran = async (u, imp = IMP) => ({
  mouvements: (await essaie(u, "select banque_mouvements_import($1) j", [imp])).rows[0]?.j,
  rapprochements: (await essaie(u, "select * from banque_rapprochements_import($1)", [imp])).rows,
  depenses: (await essaie(u, "select banque_depenses_mois($1, '2026-11-01', '2026-11-30') j", [SECRET])).rows[0]?.j,
});
let e = await ecran(sans);
const somme = (l) => l.reduce((t, m) => t + Number(m.montant), 0);
ok(e.mouvements.length === 5 && somme(e.mouvements) === -5900, "sans : les cinq montants sont là, l'équation reste juste");
const caches = e.mouvements.filter((m) => m.masque);
ok(caches.length === 3 && caches.every((m) => m.description === "" && m.empreinte === "" && m.note === "" && JSON.stringify(m.contrepartie) === "{}"), "sans : trois lignes masquées, sans description, compte ni nom");
ok(e.rapprochements.filter((x) => x.mouvement_id !== AUTRE).every((x) => x.libelle === "" && x.raison === "" && JSON.stringify(x.apprendre) === "{}" && x.libelle_masque), "sans : ni libellé, ni raison, ni « apprendre » sur les salaires");
ok(e.rapprochements.find((x) => x.mouvement_id === AUTRE).libelle === "Papier", "sans : la dépense ordinaire garde son libellé");
ok(e.depenses.length === 2 && somme(e.depenses) === 3700 && e.depenses.every((d) => d.masque && d.libelle === "" && d.fournisseur === "" && d.note === "" && d.piece === null), "sans : les dépenses de salaire avec leur montant seul");
ok(!SECRETS.test(JSON.stringify(e)), "sans : aucun nom dans ce que reçoit l'écran");
e = await ecran(avec);
ok(e.mouvements.every((m) => !m.masque) && e.mouvements.find((m) => m.id === PROPOSE).description.includes("PERSONNE UNE"), "avec : descriptions entières");
ok(e.rapprochements.find((x) => x.mouvement_id === PROPOSE).raison.includes("Personne Une") && e.depenses.some((d) => d.fournisseur === "PERSONNE QUATRE"), "avec : libellés, raisons et fournisseur");
e = await ecran(admin);
ok(e.mouvements.every((m) => !m.masque), "l'administratrice voit tout");

// ---- Gestes refusés sans « salaires.voir » ------------------------------------------------------------------------------------------
const refuse = async (sql, p, msg) => { const x = await essaie(sans, sql, p); ok(!x.ok && /salaires\.voir/.test(x.err), `sans : ${msg} (${x.ok ? "passé" : x.err})`); };
await refuse("select banque_valider($1)", [[LOT]], "valider la proposition de salaire est refusé");
await refuse("select banque_refuser($1)", [[LOT]], "la refuser aussi");
await refuse("select banque_classer($1, $2)", [PROPOSE, [{ cible: "autre" }]], "classer autrement aussi");
await refuse("select banque_ignorer($1, 'x')", [PROPOSE], "ignorer aussi");
await refuse("select banque_rouvrir($1)", [VALIDE], "rouvrir un salaire validé aussi");
await refuse("select banque_rouvrir($1)", [DEPSAL], "rouvrir une dépense de salaire aussi");
await refuse("select banque_repondre($1, 'oui')", [Q], "répondre à la question aussi");
await refuse("select banque_depense_annuler($1)", [DEPESP], "annuler une dépense de salaire aussi");
await refuse("select banque_depense_enregistrer($1)", [{ id: DEPESP, date: "2026-11-28", montant: 700, categorie: "divers", libelle: "x" }], "la changer de catégorie aussi");
await refuse("select banque_depense_enregistrer($1)", [{ entite_id: SECRET, date: "2026-11-28", montant: 5, categorie: "salaires" }], "créer une dépense de salaire aussi");
await refuse("select banque_classer($1, $2)", [ENTREE, [{ cible: "autre", categorie: "salaires" }]], "classer en catégorie salaires aussi");
const AUTRE2 = await mv(IMP, -50, "Divers", {});
await refuse("select banque_classer($1, $2)", [AUTRE2, [{ cible: "salaire" }]], "classer une autre ligne en salaire aussi");
await refuse("select banque_classer($1, $2)", [AUTRE2, [{ cible: "depense", cible_id: DEPESP, montant: 50 }]], "rattacher une dépense de salaire à une ligne visible aussi");
const K = (await un("select id from banque_contreparties where compte = '7000000002'")).id;
await refuse("select banque_contrepartie_oublier($1)", [K], "oublier la contrepartie salariée aussi");
r = await essaie(sans, "delete from storage.objects where bucket_id = 'banque-pieces'");
ok((await un("select count(*)::int n from storage.objects where bucket_id = 'banque-pieces'")).n === 1, "sans : la pièce ne se supprime pas");
r = await essaie(sans, "insert into storage.objects (bucket_id, name) values ('banque-pieces', $1)", [`${SECRET}/${DEPESP}/autre.pdf`]);
ok(!r.ok, "sans : aucun dépôt sur la dépense de salaire");
// L'apprentissage d'une autre ligne n'écrase pas la contrepartie salariée.
const RETOUR_SAL = await mv(IMP, 20, "Remboursement 7000000002", { compte: "7000000002" });
r = await essaie(sans, "select banque_classer($1, $2)", [RETOUR_SAL, [{ cible: "autre", apprendre: { genre: "client" } }]]);
ok(r.ok && (await un("select categorie from banque_contreparties where id = $1", [K])).categorie === "salaires", `sans : une entrée du même compte se classe, la contrepartie reste « salaires » ${r.err || ""}`);
// Les gestes ordinaires restent permis.
r = await essaie(sans, "select banque_classer($1, $2)", [ENTREE, [{ cible: "autre" }]]);
ok(r.ok, `sans : classer une ligne ordinaire ${r.err || ""}`);
r = await essaie(sans, "select banque_repondre($1, 'oui')", [Q2]);
ok(r.ok, `sans : répondre à une question ordinaire ${r.err || ""}`);
r = await essaie(sans, "select banque_valider($1)", [(await db.query("select array_agg(lot) a from banque_rapprochements where mouvement_id = $1", [AUTRE])).rows[0].a]);
ok(r.ok, `sans : valider une dépense ordinaire ${r.err || ""}`);

// ---- Mois suivant : une personne déjà payée en salaire, avant toute proposition ------------------------------------------------------
const IMP12 = await importer("2026-12");
const SUIVANT = await mv(IMP12, -2000, "TR to 7000000002 PERSONNE DEUX", { compte: "7000000002", nom: "PERSONNE DEUX" });
const SUIVANT1 = await mv(IMP12, -1000, "TR to 7000000001 PERSONNE UNE", { compte: "7000000001", nom: "PERSONNE UNE" });
const NOMSEUL = await mv(IMP12, -90, "Transfer To Personne Deux", { nom: "Personne Deux" });
const ORDINAIRE = await mv(IMP12, -10, "TR to 7000000009 FOURNISSEUR ESSAI", { compte: "7000000009", nom: "FOURNISSEUR ESSAI" });
let vu = (await direct(sans, "banque_mouvements")).map((m) => m.id);
ok(![SUIVANT, SUIVANT1, NOMSEUL].some((x) => vu.includes(x)) && vu.includes(ORDINAIRE), "mois suivant : compte appris, compte seulement proposé et nom seul sont masqués, le fournisseur non");

// ---- Fiche de salaire liée --------------------------------------------------------------------------------------------------------
const LIE = await mv(IMP12, -11, "TR to 7000000044 TIERS LIE", { compte: "7000000044" });
const EMP = (await un("insert into paie_employes (entite_id, nom) values ($1, 'Personne Liée') returning id", [SECRET])).id;
await db.query(`insert into paie_fiches (entite_id, organisation_id, employe_id, numero, annee, seq, periode, date_paiement, net, devise, moyen, employeur, salarie, modele, mouvement_bancaire_id, emise_le)
  values ($1, $2, $3, 'PAY-1', 2026, 1, '2026-12-01', '2026-12-01', 11, 'THB', 'virement', '{}', '{}', '{}', $4, '2026-12-01')`, [SECRET, Z, EMP, LIE]);
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === LIE), "une ligne citée par une fiche de salaire est masquée");
await db.query("update paie_fiches set statut = 'annulee', annulee_le = now(), motif_annulation = 'essai' where mouvement_bancaire_id = $1", [LIE]);
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === LIE), "la fiche annulée, la ligne reste masquée : l'annulation seule ne rend pas le nom");
r = await essaie(avec, "select banque_classer($1, $2)", [LIE, [{ cible: "autre" }]]);
ok(r.ok && (await direct(sans, "banque_mouvements")).some((m) => m.id === LIE), `puis expliquée autrement : elle se relit ${r.err || ""}`);
// La catégorie « salaires » sur une part qui n'est pas une dépense marque aussi la ligne.
const CATSEULE = await mv(IMP12, -13, "TR to 7000000045 TIERS CATEGORIE", { compte: "7000000045" });
r = await essaie(avec, "select banque_classer($1, $2)", [CATSEULE, [{ cible: "autre", categorie: "salaires" }]]);
ok(r.ok && !(await direct(sans, "banque_mouvements")).some((m) => m.id === CATSEULE), `catégorie « salaires » sur une part « autre » : masquée ${r.err || ""}`);

// ---- Annulation du relevé : rien ne se dévoile ----------------------------------------------------------------------------------------
r = await essaie(sans, "select banque_import_annuler($1)", [IMP]);
ok(r.ok, `sans : annuler un relevé entier reste permis ${r.err || ""}`);
vu = (await direct(sans, "banque_mouvements")).map((m) => m.id);
ok(![PROPOSE, VALIDE, DEPSAL].some((x) => vu.includes(x)), "relevé annulé : les lignes de salaire restent masquées");
e = await ecran(sans);
// Les sorties et leurs parts : une entrée venue du même compte n'est pas une ligne de salaire.
const sorties = (x) => JSON.stringify({ ...x, mouvements: x.mouvements.filter((m) => Number(m.montant) < 0) });
ok(!SECRETS.test(sorties(e)), "relevé annulé : rien dans les lectures de l'écran");
// Le même mois importé de nouveau : une ligne sans compte ni nom lu se reconnaît à son empreinte.
const VIEUX = await importer("2026-10");
const SANSNOM = await mv(VIEUX, -60, "Virement Personne Six", {}, "meme-ligne");
await proposer(SANSNOM, "salaire", 60);
await db.query("update banque_imports set statut = 'remplace' where id = $1", [VIEUX]);
await db.query("update banque_rapprochements set statut = 'refuse' where mouvement_id = $1", [SANSNOM]);
const BIS = await importer("2026-10");
const REPRIS = await mv(BIS, -60, "Virement Personne Six", {}, "meme-ligne");
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === REPRIS), "relevé importé de nouveau : la même ligne reste masquée");

// ---- Fausse proposition corrigée par qui voit les salaires ----------------------------------------------------------------------------
const FAUX = await mv(IMP12, -77, "TR to 7000000055 PARTENAIRE ESSAI", { compte: "7000000055", nom: "PARTENAIRE ESSAI" });
const LOTF = await proposer(FAUX, "salaire", 77);
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === FAUX), "proposée « salaire » : masquée");
r = await essaie(avec, "select banque_refuser($1)", [[LOTF]]);
ok(r.ok && !(await direct(sans, "banque_mouvements")).some((m) => m.id === FAUX), "refusée sans autre explication : toujours masquée");
r = await essaie(avec, "select banque_classer($1, $2)", [FAUX, [{ cible: "autre", apprendre: { genre: "partenaire" } }]]);
ok(r.ok && (await direct(sans, "banque_mouvements")).some((m) => m.id === FAUX), `expliquée autrement : elle se lit ${r.err || ""}`);

// ---- Droit dans une autre entreprise seulement ----------------------------------------------------------------------------------------
const ZWALD = (await un("select id from entites where organisation_id = $1 and slug <> 'secret' order by ordre limit 1", [Z])).id;
const ailleurs = await compte("ailleurs@essai.local", ["banque.voir"]);
const rz = (await un("insert into roles (entite_id, nom, permissions) values ($1, 'Paie', $2) returning id", [ZWALD, ["salaires.voir"]])).id;
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [ailleurs, ZWALD, rz]);
ok(!(await direct(ailleurs, "banque_mouvements")).some((m) => m.id === SUIVANT), "« salaires.voir » dans une autre entreprise ne dévoile rien");
ok(!SECRETS.test(JSON.stringify(await direct(ailleurs, "banque_contreparties"))), "ni les contreparties");

// ---- Autre compte au même nom, nom choisi en classant, droit sur une autre entreprise (revue de sécurité) ------------------------------
const AILLEURS_COMPTE = await mv(IMP12, -33, "TR to 7111111111 PERSONNE DEUX", { compte: "7111111111", nom: "PERSONNE DEUX" });
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === AILLEURS_COMPTE), "une personne payée en salaire, sur un autre compte : masquée");
// Les sondes dans leur propre relevé : le nom tapé par la personne n'est pas une donnée de la banque.
const IMPSONDE = await importer("2027-01");
const SONDE = await mv(IMPSONDE, 5, "Entrée", { compte: "7333333333" });
r = await essaie(sans, "select banque_classer($1, $2)", [SONDE, [{ cible: "autre", apprendre: { genre: "autre", nom: "PERSONNE DEUX" } }]]);
ok(r.ok && (await direct(sans, "banque_contreparties")).some((c) => c.compte === "7333333333"), `un nom choisi en classant ne révèle pas qui est salarié ${r.err || ""}`);
const SONDE2 = await mv(IMPSONDE, 6, "Entrée", { compte: "7444444444" });
r = await essaie(sans, "select banque_classer($1, $2)", [SONDE2, [{ cible: "autre", apprendre: { genre: "personne", categorie: "salaires" } }]]);
ok(r.ok && !(await un("select 1 x from banque_contreparties where compte = '7444444444'")), `sans le droit, aucune personne n'est apprise « salaires » ${r.err || ""}`);
const dehors = await compte("dehors@essai.local", null);
const rd = (await un("insert into roles (entite_id, nom, permissions) values ($1, 'Banque et paie ailleurs', $2) returning id", [ZWALD, ["banque.voir", "salaires.voir"]])).id;
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [dehors, ZWALD, rd]);
ok(!SECRETS.test(JSON.stringify((await direct(dehors, "banque_contreparties")).filter((c) => c.compte !== "7333333333"))), "banque et salaires d'une autre entreprise : aucune contrepartie salariée de celle-ci");

// ---- Relevé annulé : une ligne expliquée autrement ne redevient pas un salaire ---------------------------------------------------------
const IMPAN = await importer("2027-02");
const CORRIGE = await mv(IMPAN, -88, "TR to 7000000066 PARTENAIRE DEUX", { compte: "7000000066", nom: "PARTENAIRE DEUX" });
const LOTC = await proposer(CORRIGE, "salaire", 88);
exige(await essaie(avec, "select banque_refuser($1)", [[LOTC]]), "ligne 270 : avec, \"select banque_refuser($1)\", [[LOTC]]");
exige(await essaie(avec, "select banque_classer($1, $2)", [CORRIGE, [{ cible: "autre", apprendre: { genre: "partenaire" } }]]), "ligne 271 : avec, \"select banque_classer($1, $2)\", [CORRIGE, [{ cible: \"autre\", apprendre: { genre: \"p");
r = await essaie(sans, "select banque_import_annuler($1)", [IMPAN]);
ok(r.ok && (await direct(sans, "banque_mouvements")).some((m) => m.id === CORRIGE), `relevé annulé : la ligne corrigée reste lisible ${r.err || ""}`);

// ---- Droit dans l'entreprise du compte seulement, une autre entreprise ayant aussi un compte -------------------------------------------
exige(await essaie(admin, "select banque_compte_enregistrer($1)", [{ entite_id: ZWALD, numero: "222-2-22222-2", devise: "THB", banque: "Banque Essai" }]), "ligne 276 : admin, \"select banque_compte_enregistrer($1)\", [{ entite_id: ZWALD, numero: \"222-2-22222-2");
const PAYE = await mv(IMP12, -12, "TR to 7000000077 PERSONNE SEPT", { compte: "7000000077", nom: "PERSONNE SEPT" });
r = await essaie(avec, "select banque_classer($1, $2)", [PAYE, [{ cible: "salaire", apprendre: { genre: "personne", categorie: "salaires" } }]]);
const K7 = (await direct(avec, "banque_contreparties")).find((c) => c.compte === "7000000077");
ok(r.ok && !!K7, `« salaires.voir » dans la seule entreprise du compte : la personne est apprise et se lit ${r.err || ""}`);
ok(!(await direct(sans, "banque_contreparties")).some((c) => c.compte === "7000000077"), "sans le droit : elle ne se lit pas");
r = await essaie(avec, "select banque_contrepartie_oublier($1)", [K7?.id]);
ok(r.ok, `et elle s'oublie ${r.err || ""}`);
r = await essaie(sans, "select banque_masques_liste() j");
ok(r.ok && r.rows[0].j.includes(PAYE), "la fonction « banque » reçoit les lignes masquées en un tableau");

// ---- Temps de calcul sur quelques milliers de mouvements ----------------------------------------------------------------------------
const GROS = await importer("2027-03");
await db.query(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, contrepartie, empreinte)
  select $1, $2, $3, $4, g, '2027-03-01', -1, 0, jsonb_build_object('compte', (8000000000 + g)::text, 'nom', 'TIERS ' || g), 'gros' || g from generate_series(1, 3000) g`, [GROS, CPT, Z, SECRET]);
await db.query(`insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, montant, origine)
  select organisation_id, entite_id, id, gen_random_uuid(), case when rang % 12 = 0 then 'salaire' else 'autre' end, 1, 'ia' from banque_mouvements where import_id = $1`, [GROS]);
await db.query("update banque_mouvements set statut = 'propose' where import_id = $1", [GROS]);
await db.query(`insert into banque_contreparties (organisation_id, compte, genre) select $1, m.contrepartie ->> 'compte', 'fournisseur' from banque_mouvements m where m.import_id = $2 on conflict do nothing`, [Z, GROS]);
await db.query(`update banque_rapprochements set apprendre = '{"genre":"fournisseur"}' where cible = 'autre' and mouvement_id in (select id from banque_mouvements where import_id = $1)`, [GROS]);
// Statistiques des tables, comme le fait la base en service.
await db.exec("analyze");
const chrono = async (u, sql, p, msg, max) => { const t = Date.now(); const x = await essaie(u, sql, p); const ms = Date.now() - t; ok(x.ok && ms < max, `${msg} : ${ms} ms ${x.err || ""}`); };
await chrono(sans, "select banque_mouvements_import($1)", [GROS], "3000 mouvements lus sans le droit", 8000);
await chrono(sans, "select count(*) from banque_rapprochements_import($1)", [GROS], "leurs rapprochements", 15000);
const lots = async (cible, n = 50) => (await db.query(`select array_agg(lot) a from (select r.lot from banque_rapprochements r join banque_mouvements m on m.id = r.mouvement_id where m.import_id = $1 and r.cible = $2 and r.statut = 'propose' limit ${Number(n)}) t`, [GROS, cible])).rows[0].a;
await chrono(avec, "select banque_valider($1)", [await lots("salaire")], "50 salaires validés avec le droit", 8000);
await chrono(sans, "select banque_valider($1)", [await lots("autre", 500)], "R408-03 : 500 lignes ordinaires validées sans le droit (limite de l'API : 8 s en service)", 8000);
await chrono(sans, "select banque_refuser($1)", [await lots("autre", 300)], "R408-03 : 300 propositions refusées sans le droit", 8000);

// ---- Une ligne masquée par la personne, classée autrement : la fiche visée ne sort pas --------------------------------------------------
const NETPERS = await mv(IMP12, -9, "TR to 7000000002 PERSONNE DEUX", { compte: "7000000002", nom: "PERSONNE DEUX" });
await db.query(`insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, cible_entite_id, montant, origine, statut)
  values ($1, $2, $3, gen_random_uuid(), 'net', gen_random_uuid(), $2, 9, 'personne', 'valide')`, [Z, SECRET, NETPERS]);
const part = async (u) => (await essaie(u, "select cible_id, cible_entite_id from banque_rapprochements_import($1) where mouvement_id = $2", [IMP12, NETPERS])).rows[0];
ok((await part(sans))?.cible_id === null && (await part(sans)).cible_entite_id === null, "sans le droit : ni la fiche visée ni son entreprise");
ok(!!(await part(avec))?.cible_id, "avec : la fiche visée");

// ---- « salaires.voir » dans une autre entreprise : ni la catégorie d'une dépense liée ni la contrepartie ne se réécrivent -------------
const autreDroit = await compte("autre-droit@essai.local", BANQUE);
const rx = (await un("insert into roles (entite_id, nom, permissions) values ($1, 'Banque et paie', $2) returning id", [ZWALD, ["banque.voir", "banque.rapprocher", "salaires.voir"]])).id;
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [autreDroit, ZWALD, rx]);
const DEPZ = (await un("insert into banque_depenses (organisation_id, entite_id, date, montant, devise, categorie) values ($1, $2, '2026-11-28', 14, 'THB', 'salaires') returning id", [Z, ZWALD])).id;
const LIEZ = await mv(IMP12, -14, "TR to 7000000046 TIERS LIEN", { compte: "7000000046" });
r = await essaie(avec, "select banque_classer($1, $2)", [LIEZ, [{ cible: "depense", cible_id: DEPZ }]]);
ok(!r.ok, "sans le droit dans l'entreprise de la dépense, « avec » ne la lie pas");
r = await essaie(admin, "select banque_classer($1, $2)", [LIEZ, [{ cible: "depense", cible_id: DEPZ }]]);
r = await essaie(autreDroit, "select banque_depense_enregistrer($1)", [{ id: DEPZ, date: "2026-11-28", montant: 14, categorie: "divers" }]);
ok(!r.ok && /salaires\.voir/.test(r.err) && !(await direct(sans, "banque_mouvements")).some((m) => m.id === LIEZ), `la catégorie « salaires » d'une dépense liée ne se retire pas ${r.err || ""}`);
const PERS = await mv(IMP12, -15, "TR to 7000000047 TIERS DOUBLE", { compte: "7000000047" });
await db.query("insert into banque_contreparties (organisation_id, compte, nom, genre, categorie) values ($1, '7000000047', 'TIERS DOUBLE', 'personne', 'salaires')", [Z]);
const ENZ = await mv(IMP12, 16, "Entrée du même compte", { compte: "7000000047" });
await db.query("update banque_mouvements set entite_id = $2 where id = $1", [ENZ, ZWALD]);
r = await essaie(autreDroit, "select banque_classer($1, $2)", [ENZ, [{ cible: "transfert", apprendre: { genre: "interne" } }]]);
ok(r.ok && (await un("select categorie from banque_contreparties where compte = '7000000047'")).categorie === "salaires" && !(await direct(sans, "banque_mouvements")).some((m) => m.id === PERS), `la contrepartie d'une ligne masquée ailleurs ne se réécrit pas ${r.err || ""}`);

// ---- Relecture de la session de mise en ligne (R408-02 à 09) -------------------------------------------------------------------------
// 02 : premier virement vers le compte écrit sur la fiche d'un salarié, avant tout classement.
await db.query("insert into paie_employes (entite_id, nom, compte) values ($1, 'Personne Neuve', '700-0-00008-8')", [SECRET]);
const PREMIER = await mv(IMP12, -21, "TR to 7000000088 TIERS NEUF", { compte: "7000000088" });
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === PREMIER), "R408-02 : le premier virement au compte d'un salarié est masqué");
r = await essaie(sans, "select banque_classer($1, $2)", [PREMIER, [{ cible: "autre" }]]);
ok(!r.ok && /salaires\.voir/.test(r.err), `R408-02 : et ne se classe pas sans le droit ${r.ok ? "(passé)" : ""}`);
// 06 : une part « dépense » sans catégorie, visant une dépense de salaire d'une autre entreprise, sur une ligne que « avec » peut lire.
const LISIBLE = await mv(IMPSONDE, 22, "Entrée liée", {});
const DEPY = (await un("insert into banque_depenses (organisation_id, entite_id, date, montant, devise, categorie) values ($1, $2, '2026-11-28', 22, 'THB', 'salaires') returning id", [Z, ZWALD])).id;
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine) values ($1, $2, $3, gen_random_uuid(), 'depense', $4, 22, 'personne')", [Z, SECRET, LISIBLE, DEPY]);
ok(!(await essaie(avec, "select cible_id from banque_rapprochements")).rows.some((x) => x.cible_id === DEPY), "R408-06 : aucune part ne rend une dépense de salaire masquée");
// 08 : un membre sans aucun droit banque n'obtient aucun identifiant.
const dossiersSeuls = await compte("dossiers@essai.local", ["dossiers.voir"]);
for (const f of ["banque_mouvements_masques", "banque_depenses_masquees", "banque_contreparties_masquees"]) {
  r = await essaie(dossiersSeuls, `select count(*)::int n from ${f}()`);
  ok(r.ok && r.rows[0].n === 0, `R408-08 : ${f}() ne rend rien sans droit banque (${r.rows[0]?.n} ${r.err || ""})`);
}
r = await essaie(dossiersSeuls, "select banque_masques_liste() j");
ok(r.ok && r.rows[0].j.length === 0, "R408-08 : banque_masques_liste() non plus");
// « rapprocher » sans « voir » (rôle inhabituel) : les gardes tiennent quand même.
const sansVoir = await compte("sans-voir@essai.local", ["banque.rapprocher", "finances.voir"]);
r = await essaie(sansVoir, "select banque_ignorer($1, 'x')", [PREMIER]);
ok(!r.ok && /salaires\.voir/.test(r.err), `« banque.rapprocher » sans « banque.voir » : aucun geste sur un salaire ${r.err || "(passé)"}`);
ok(!(await direct(sansVoir, "banque_questions")).some((q) => q.id === Q), "et la question d'une ligne de salaire reste fermée");
// 04 : la 205 seule rejouée ne retire pas le masquage.
const TEMOIN = await mv(IMP12, -23, "TR to 7000000089 TIERS TEMOIN", { compte: "7000000089" });
await proposer(TEMOIN, "salaire", 23, { libelle: "Salaire de Personne Témoin", raison: "Fin de mois" });
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire(migrations.find((n) => NUM(n) === 205)));
for (const f of AVEC_LISTES) await db.exec(lire(f));
e = await ecran(sans, IMP12);
ok(e.rapprochements.some((x) => x.mouvement_id === TEMOIN && x.libelle === "" && x.raison === "" && x.libelle_masque), "R408-04 : 205 seule rejouée, rien ne fuit");
// 05 : le retour 211 refuse tant que la 213 est là.
let refus211 = "";
try { await db.exec(lire("retour-211-salaires.sql")); } catch (err) { refus211 = err.message; await db.exec("rollback"); }
ok(/213/.test(refus211) && (await un("select to_regclass('public.paie_fiches') t")).t !== null, `R408-05 : le retour 211 refuse avec la 213 en place (${refus211 || "passé"})`);
if (!refus211) { await db.exec(lire(migrations.find((n) => NUM(n) === 211))); await db.exec(lire(migrations.find((n) => NUM(n) === 212))); }

// ---- Annulation d'un relevé par la PR 409 : le drapeau local laisse passer ses écritures, et elles seules ------------------------------
// La 409 fait annuler par banque_import_annuler() les dépenses créées avec le relevé et recalculer les mouvements d'autres relevés qui les
// citaient. Les mêmes écritures sont faites ici par une fonction d'essai, avec et sans le drapeau.
const IMPA = await importer("2027-05");
const SAL9 = await mv(IMPA, -31, "TR to 7000000091 TIERS NEUVIEME", { compte: "7000000091" });
exige(await essaie(avec, "select banque_classer($1, $2)", [SAL9, [{ cible: "depense", categorie: "salaires", libelle: "Salaire neuvième" }]]), "ligne 374 : avec, \"select banque_classer($1, $2)\", [SAL9, [{ cible: \"depense\", categorie: \"salaires\", ");
const DEP9 = (await un("select id from banque_depenses where montant = 31")).id;
await db.exec(`create function essai_ecriture(p_drapeau boolean, p_sql text) returns void language plpgsql security definer set search_path = public as $f$
begin
  if p_drapeau then perform set_config('gestion.banque_annulation', 'on', true); end if;
  execute p_sql;
end $f$; grant execute on function essai_ecriture(boolean, text) to authenticated;`);
const ecrire = (drapeau, sql) => essaie(sans, "select essai_ecriture($1, $2)", [drapeau, sql]);
const A_DEP = `update banque_depenses set annule_le = now() where id = '${DEP9}'`;
const A_PART = `update banque_rapprochements set statut = 'refuse', raison = raison || ' (dépense annulée)' where mouvement_id = '${SAL9}'`;
const A_MVT = `update banque_mouvements set statut = 'a_expliquer' where id = '${SAL9}'`;
for (const [nom, sql] of [["la dépense", A_DEP], ["le rapprochement", A_PART], ["le mouvement", A_MVT]]) {
  r = await ecrire(false, sql);
  ok(!r.ok && /salaires\.voir/.test(r.err), `sans le drapeau, écrire ${nom} d'un salaire reste refusé ${r.ok ? "(passé)" : ""}`);
}
for (const [nom, sql] of [["changer la catégorie", `update banque_depenses set categorie = 'divers' where id = '${DEP9}'`], ["revalider une part", `update banque_rapprochements set statut = 'valide' where mouvement_id = '${SAL9}'`], ["écrire une note", `update banque_mouvements set note = 'x' where id = '${SAL9}'`]]) {
  r = await ecrire(true, sql);
  ok(!r.ok && /salaires\.voir/.test(r.err), `avec le drapeau, ${nom} reste refusé ${r.ok ? "(passé)" : ""}`);
}
for (const [nom, sql] of [["la dépense", A_DEP], ["le rapprochement", A_PART], ["le mouvement", A_MVT]]) {
  r = await ecrire(true, sql);
  ok(r.ok, `avec le drapeau, l'annulation écrit ${nom} ${r.err || ""}`);
}
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === SAL9) && !(await direct(sans, "banque_depenses")).some((d) => d.id === DEP9), "et la ligne comme la dépense restent masquées");
r = await essaie(sans, "select banque_ignorer($1, 'x')", [SAL9]);
ok(!r.ok && /salaires\.voir/.test(r.err), "le drapeau ne dure que sa transaction");
await db.exec("drop function essai_ecriture(boolean, text)");

// ---- Rejeu des migrations de la banque, puis retour arrière -------------------------------------------------------------------------
// Ce que la règle interdit (rejouer une migration appliquée), essayé exprès en fin de contrôle : même alors, aucun salaire ne fuit. La 216
// et les suivantes repassent ensuite, comme le dit son en-tête (« rejouer la 206 ou la 213 après celle-ci remettrait leurs versions ; rejouer alors la 216 »).
horsEtatFinal("rejeu de la 200 à la 206 et de la 213, interdit en production, essayé exprès : aucun salaire ne fuit ; puis retour de la 213", 7);
for (const f of [...SANS_LISTES, ...lot(migrations, "migration-200-banque-option-droits.sql", "migration-206-banque-fonctions.sql")]) await db.exec(lire(f));
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === SUIVANT), "200 à 206 rejouées : les politiques restrictives tiennent");
await db.exec(lire(MASQUE));
e = await ecran(sans, IMP12);
ok(!SECRETS.test(sorties(e)), "puis la 213 : la fonction masque de nouveau");
const M216 = "migration-216-banque-natures.sql";
// Sauf la 222 : elle refuse de passer après la 255, et ce rejeu de la Banque ne touche pas ses fonctions (fiduciaire).
for (const f of [M216, ...autour(migrations, M216).apres].filter((n) => n !== "migration-222-fiduciaire-commission-partielle.sql")) await db.exec(lire(f));
e = await ecran(sans, IMP12);
ok(!SECRETS.test(sorties(e)), "puis la 216 et les suivantes : la base d'aujourd'hui masque toujours");
for (const f of retoursApres(migrations, MASQUE)) await db.exec(lire(f));
for (let i = 0; i < 2; i++) await db.exec(lire(RETOUR));
ok((await direct(sans, "banque_mouvements")).some((m) => m.id === SUIVANT), "retour : la lecture d'avant revient (rejoué deux fois)");
ok((await un("select to_regprocedure('public.banque_mouvements_masques()') f")).f === null, "retour : les fonctions sont retirées");
r = await essaie(sans, "select * from banque_rapprochements_import($1)", [IMP12]);
ok(r.ok, `retour : la fonction des rapprochements répond ${r.err || ""}`);
await db.exec(lire(MASQUE));
ok(!(await direct(sans, "banque_mouvements")).some((m) => m.id === SUIVANT), "la 213 repasse après le retour");
for (const f of [RETOUR, ...lot(migrations, "migration-200-banque-option-droits.sql", "migration-206-banque-fonctions.sql").reverse().map((n) => n.replace("migration-", "retour-"))]) await db.exec(lire(f));
ok((await essaie(sans, "select count(*)::int n from storage.objects")).ok, "tous les retours : les fichiers se lisent toujours");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
