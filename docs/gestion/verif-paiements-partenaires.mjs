// Vérifie la migration 236 (payer les partenaires) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations.
// Données inventées. Relecture R404-01 et R404-02 : le paiement se fait en base, d'un bloc.
//   * deux paiements calculés sur la même lecture de l'écran gardent tous deux leur versement, ou le second est refusé : rien n'est écrasé ;
//   * un lot de plusieurs services est tout ou rien ;
//   * montant nul après arrondi, trop-perçu, date future dans le fuseau de l'organisation, 51e versement, service annulé ou sur place : refus ;
//   * le même lot rejoué est sans effet, annuler deux fois aussi ; rejoué avec un autre montant ou une autre date, il est refusé ;
//   * « ce que j'ai vu » : payer et annuler portent le net payé affiché, la base refuse s'il a changé ; on annule des versements précis ;
//   * droits : sans « partenaires.nets » et « dossiers.ecrire », ou depuis une autre organisation, rien ne s'écrit ;
//   * la Banque note le paiement : une sortie validée sur un net écrit ou relie le versement, la réouverture le retire, rien ne double ;
//   * Banque : un net rapproché ne s'annule pas et son service ne se supprime pas ; le versement que la banque prouve est gardé, même
//     quand un autre versement couvrirait le total (RB-03).
// PGlite n'a qu'une connexion : la concurrence est montrée en rejouant deux appels préparés sur la même lecture. Le verrou lui-même
// (`for update`, attente de la seconde connexion) se prouve sur un vrai Postgres, voir la PR 404.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-paiements-partenaires.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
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
const NOTRE = "migration-236-paiements-partenaires.sql";
const RETOUR = "retour-236-paiements-partenaires.sql";
ok(migrations.includes(NOTRE), "la migration 236 est dans la liste");

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire(NOTRE));
ok(true, "toutes les migrations passent, et la 236 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const refuse = (r, motif) => !r.ok && r.err.includes(motif);

// ---- Organisations, entreprises, comptes -------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
await db.query("update organisations set fuseau = 'Asia/Bangkok' where id = $1", [Z]);
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const A = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{}') returning id")).id;
const ENT_A = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise A', 'essai-a', $1) returning id", [A])).id;
const compte = async (email, org, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
  return id;
};
const role = async (ent, nom, permissions) => (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [ent, nom, permissions])).id;
const membre = async (u, ent, r) => db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, ent, r]);
const editeur = await compte("editeur@essai.local", Z);
await membre(editeur, SECRET, await role(SECRET, "Éditeur nets", ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "partenaires.nets"]));
const collegue = await compte("collegue@essai.local", Z);
await membre(collegue, SECRET, (await un("select id from roles where entite_id = $1 and nom = 'Éditeur nets'", [SECRET])).id);
const comptable = await compte("comptable@essai.local", Z);
await membre(comptable, SECRET, await role(SECRET, "Comptable", ["dossiers.lire", "partenaires.lire", "partenaires.nets"]));
const assistante = await compte("assistante@essai.local", Z);
await membre(assistante, SECRET, await role(SECRET, "Assistante", ["dossiers.lire", "dossiers.ecrire"]));
const ailleurs = await compte("admin@ailleurs.local", A, true);

// ---- Données : un partenaire, un dossier, des services réglés chez nous ----------------------------------------------------------------
const P = (await un("insert into partenaires (entite_id, nom) values ($1, 'Bateau Essai') returning id", [SECRET])).id;
const C = (await un("insert into clients (entite_id, nom) values ($1, 'Client Essai') returning id", [SECRET])).id;
const D = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'ESSAI-236', $2) returning id", [SECRET, C])).id;
const D2 = (await un("insert into dossiers (entite_id, ref, client_id, annule) values ($1, 'ESSAI-236-B', $2, true) returning id", [SECRET, C])).id;
const service = async (libelle, net, extra = {}) => {
  const r = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, $3, $4, current_date - 5, $5, 1000, $6) returning id",
    [SECRET, extra.dossier || D, P, libelle, extra.statut || "confirme", !!extra.surPlace])).id;
  await db.query("insert into reservations_nets (entite_id, reservation_id, net_prevu) values ($1, $2, $3) on conflict (reservation_id) do update set net_prevu = excluded.net_prevu", [SECRET, r, net]);
  if (extra.paye) await db.query("update reservations_nets set net_paye = $2, paye_le = current_date - 9 where reservation_id = $1", [r, extra.paye]);
  return r;
};
const net = async (r) => un("select net_prevu::float8 net_prevu, net_paye::float8 net_paye, paye_le::text, paye_moyen, paye_note, paye_lot, paye_versements, paye_liens from reservations_nets where reservation_id = $1", [r]);
const montants = (n) => (n.paye_versements || []).map((v) => Number(v.montant));
const lot = async () => (await un("select gen_random_uuid() id")).id;
// « Ce que j'ai vu » (R404-14 à R404-16) : chaque appel porte le net payé que l'écran affiche. Ici, sauf mention, une lecture fraîche.
const vuDe = async (id) => Number(((await un("select coalesce(net_paye, 0)::float8 v from reservations_nets where reservation_id = $1", [id])) || { v: 0 }).v);
const lotsDe = async (id) => { const x = await net(id); return x && x.paye_versements && x.paye_versements.length ? x.paye_versements.map((v) => v.lot) : [null]; };
const payer = async (qui, lignes, l, { date = "current_date - 1", moyen = null, note = null } = {}) =>
  essaie(qui, `select * from nets_payer($1::jsonb, $2, ${date}, $3, $4)`, [JSON.stringify(await Promise.all(lignes.map(async (x) => ("vu" in x ? x : { ...x, vu: await vuDe(x.reservation_id) })))), l, moyen, note]);
// Sans lot : les versements affichés du service (tous ceux qu'une lecture fraîche montre), comme le bouton du dossier.
const annuler = async (qui, ids, l = null) =>
  essaie(qui, "select * from nets_annuler_paiement($1::jsonb)", [JSON.stringify(await Promise.all(ids.map(async (id) => ({ reservation_id: id, vu: await vuDe(id), lots: l ? [l] : await lotsDe(id) }))))]);
const annulerVu = (qui, vus) => essaie(qui, "select * from nets_annuler_paiement($1::jsonb)", [JSON.stringify(vus)]);

// ---- Un paiement simple, un versement partiel ----------------------------------------------------------------------------------------------
const S1 = await service("Tour essai", 600);
const L1 = await lot();
let r = await payer(editeur, [{ reservation_id: S1, montant: 250 }], L1, { moyen: "virement", note: "  REF-0001 " });
let n = await net(S1);
ok(r.ok && r.rows.length === 1 && n.net_paye === 250 && n.paye_moyen === "virement" && n.paye_note === "REF-0001" && n.paye_lot === L1 && montants(n).join() === "250", "versement partiel de 250 sur 600 : net payé, moyen, référence, lot et versement écrits");
r = await payer(editeur, [{ reservation_id: S1, montant: 250 }], L1, { moyen: "virement", note: "REF-0001" });
ok(r.ok && (await net(S1)).net_paye === 250, "le même lot rejoué (double envoi) est sans effet");

// ---- R404-01 : deux personnes sur la même lecture ---------------------------------------------------------------------------------------------
// L'écran des deux affichait « déjà payé 250, reste 350 ». A paie 100, B paie 350 : avant, B écrasait A (700 sortis, 600 en base).
const LA = await lot();
const LB = await lot();
r = await payer(editeur, [{ reservation_id: S1, montant: 100 }], LA);
ok(r.ok, "A paie 100");
r = await payer(collegue, [{ reservation_id: S1, montant: 350 }], LB);
ok(refuse(r, "Le montant dépasse ce qui reste à payer"), "B paie 350 sur sa lecture périmée : refusé, le reste est recalculé en base (250)");
n = await net(S1);
ok(n.net_paye === 350 && montants(n).join() === "250,100", "les 100 de A sont gardés : net payé 350, versements 250 et 100");
r = await payer(collegue, [{ reservation_id: S1, montant: 250 }], LB);
n = await net(S1);
ok(r.ok && n.net_paye === 600 && montants(n).join() === "250,100,250", "B paie le vrai reste : trois versements, 600 en base pour 600 sortis");
r = await payer(editeur, [{ reservation_id: S1 }], await lot());
ok(refuse(r, "Rien à payer"), "un second solde simultané ne paie pas une seconde fois");
ok(/for update/.test((await un("select prosrc from pg_proc where proname = 'nets_payer'")).prosrc) && /for update/.test((await un("select prosrc from pg_proc where proname = 'nets_annuler_paiement'")).prosrc), "les deux fonctions verrouillent la ligne de nets (for update)");
ok(/order by rn\.id for update/.test((await un("select prosrc from pg_proc where proname = 'nets_payer'")).prosrc) && /order by rn\.id for update/.test((await un("select prosrc from pg_proc where proname = 'nets_annuler_paiement'")).prosrc), "les deux prennent d'abord tous leurs verrous dans l'ordre de reservations_nets.id (pas d'interblocage entre deux lots)");

// ---- Refus : montant, date, limite ------------------------------------------------------------------------------------------------------------------
const S2 = await service("Coucher de soleil essai", 999.99);
ok(refuse(await payer(editeur, [{ reservation_id: S2, montant: 0.004 }], await lot()), "Rien à payer"), "0,004 arrondi à zéro : refusé (R404-04)");
ok(refuse(await payer(editeur, [{ reservation_id: S2, montant: 0 }], await lot()), "Rien à payer"), "montant nul : refusé");
ok(refuse(await payer(editeur, [{ reservation_id: S2, montant: -5 }], await lot()), "Rien à payer"), "montant négatif : refusé");
ok(refuse(await payer(editeur, [{ reservation_id: S2, montant: 1000 }], await lot()), "Le montant dépasse"), "trop-perçu de 0,01 : refusé");
ok(refuse(await payer(editeur, [{ reservation_id: S2, montant: 10 }], await lot(), { date: `jour_organisation('${Z}') + 1` }), "futur"), "date du lendemain dans le fuseau de l'organisation : refusée");
r = await payer(editeur, [{ reservation_id: S2, montant: 12.345 }], await lot(), { date: `jour_organisation('${Z}')` });
ok(r.ok && (await net(S2)).net_paye === 12.35, "date du jour de l'organisation acceptée, 12,345 arrondi à 12,35");
ok(refuse(await payer(editeur, [{ reservation_id: S2, montant: 1 }], await lot(), { note: "x".repeat(201) }), "Référence trop longue"), "référence de 201 caractères : refusée");
ok(refuse(await payer(editeur, [], await lot()), "Choix vide"), "aucun service : refusé");
for (let i = 0; i < 49; i++) await payer(editeur, [{ reservation_id: S2, montant: 0.01 }], await lot());
n = await net(S2);
ok(montants(n).length === 50, "50 versements sur un service");
ok(refuse(await payer(editeur, [{ reservation_id: S2, montant: 0.01 }], await lot()), "50 versements au plus"), "51e versement : refusé avec un message lisible (R404-05)");
ok(Math.round((await net(S2)).net_paye * 100) === 1284, "aucune dérive d'arrondi : 12,35 + 49 x 0,01 = 12,84");

// ---- R404-02 : un lot est tout ou rien ----------------------------------------------------------------------------------------------------------------
const S3 = await service("Plongée essai", 800);
const S4 = await service("Kayak essai", 400);
const LL = await lot();
r = await payer(editeur, [{ reservation_id: S3 }, { reservation_id: S2, montant: 0.01 }], LL);
ok(refuse(r, "50 versements au plus") && (await net(S3)).net_paye === null, "lot dont un service est refusé : rien n'est écrit, S3 reste à payer");
r = await payer(editeur, [{ reservation_id: S3 }, { reservation_id: S4 }], LL, { moyen: "virement", note: "LOT" });
ok(r.ok && r.rows.length === 2 && (await net(S3)).net_paye === 800 && (await net(S4)).net_paye === 400 && (await net(S4)).paye_lot === LL, "lot de deux services : 800 + 400 écrits d'un bloc, même lot");
const Sx = await service("Annulé essai", 300, { statut: "annule" });
const Sp = await service("Sur place essai", 300, { surPlace: true });
const Sd = await service("Dossier annulé essai", 300, { dossier: D2 });
for (const [s, quoi] of [[Sx, "service annulé"], [Sp, "service payé sur place"], [Sd, "service d'un dossier annulé"]]) ok(refuse(await payer(editeur, [{ reservation_id: s }], await lot()), "ne compte plus dans le dû"), `${quoi} : refusé`);
const S5 = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente) values ($1, $2, $3, 'Sans net', current_date, 'confirme', 100) returning id", [SECRET, D, P])).id;
await db.query("update reservations_nets set net_prevu = null where reservation_id = $1", [S5]);
ok(!(await payer(editeur, [{ reservation_id: S5, montant: 10 }], await lot())).ok, "service sans net prévu : refusé");

// ---- Ancien net payé (avant la migration) ------------------------------------------------------------------------------------------------------------
const S6 = await service("Ancien essai", 500, { paye: 200 });
const L6 = await lot();
r = await payer(editeur, [{ reservation_id: S6, montant: 100 }], L6);
n = await net(S6);
ok(r.ok && n.net_paye === 300 && montants(n).join() === "200,100" && n.paye_versements[0].lot && n.paye_versements[0].lot !== L6, "ancien net payé de 200 : devient le premier versement, à sa date, avec un lot à lui");

// ---- Annuler -----------------------------------------------------------------------------------------------------------------------------------------------
r = await annuler(editeur, [S6], L6);
n = await net(S6);
ok(r.ok && n.net_paye === 200 && montants(n).join() === "200", "annuler le lot de 100 : seul ce versement part, l'ancien de 200 reste");
r = await annuler(editeur, [S6], L6);
ok(r.ok && (await net(S6)).net_paye === 200, "annuler deux fois le même lot : sans effet");
r = await annuler(editeur, [S3, S4], LL);
ok(r.ok && (await net(S3)).net_paye === null && (await net(S4)).net_paye === null && (await net(S4)).paye_versements === null, "annuler un lot de deux services : les deux repassent à payer, d'un bloc");
r = await annuler(editeur, [S1], LA);
n = await net(S1);
ok(r.ok && n.net_paye === 500 && montants(n).join() === "250,250" && n.paye_lot === LB, "annuler le versement du milieu : les deux autres restent, le dernier versement redevient celui de B");
r = await annuler(editeur, [S1]);
n = await net(S1);
ok(r.ok && n.net_paye === null && n.paye_le === null && n.paye_lot === null && n.paye_versements === null && n.net_prevu === 600, "annuler sans lot : tout ce qui dit payé s'efface, le net prévu reste");
ok((await annuler(editeur, [S1])).ok && (await net(S1)).net_paye === null, "annuler un service déjà à payer : sans effet");

// ---- Droits ----------------------------------------------------------------------------------------------------------------------------------------------------
const LD = await lot();
for (const [qui, nom] of [[comptable, "comptable (nets, sans écrire)"], [assistante, "assistante (écrire, sans nets)"], [ailleurs, "administratrice d'une autre organisation"]]) {
  r = await payer(qui, [{ reservation_id: S3 }], LD);
  ok(!r.ok && (await net(S3)).net_paye === null, `${nom} : payer est refusé, rien n'est écrit`);
}
await payer(editeur, [{ reservation_id: S3 }], LD);
for (const [qui, nom] of [[comptable, "comptable"], [assistante, "assistante"], [ailleurs, "autre organisation"]]) {
  r = await annuler(qui, [S3]);
  ok(!r.ok && (await net(S3)).net_paye === 800, `${nom} : annuler est refusé, le paiement reste`);
}
ok(!(await payer(null, [{ reservation_id: S4 }], await lot())).ok && !(await annuler(null, [S3])).ok, "sans compte (anon) : les deux fonctions sont fermées");
const journal = await un("select count(*)::int n from journal where table_name = 'reservations_nets' and user_id = $1 and cible = $2", [editeur, S3]);
ok(journal.n >= 1, "le journal note le paiement au nom de la personne");

// ---- Banque : un net rapproché ne s'annule pas, son service ne se supprime pas ------------------------------------------------------------------
const NET3 = (await un("select id from reservations_nets where reservation_id = $1", [S3])).id;
const CPT = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '1234567890', 'THB') returning id", [Z, SECRET])).id;
const IMP = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'pdf', repeat('a', 64), 1000, 200) returning id", [Z, SECRET, CPT])).id;
const MVT = (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, 1, current_date - 1, -800, 200, 'm1') returning id", [IMP, CPT, Z, SECRET])).id;
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, 800, 'personne', 'valide')", [Z, SECRET, MVT, NET3]);
ok(refuse(await annuler(editeur, [S3]), "rapproché d'une ligne de banque") && (await net(S3)).net_paye === 800, "annuler un paiement rapproché : refusé, le paiement reste");
ok(refuse(await annuler(editeur, [S3], LD), "rapproché d'une ligne de banque"), "annuler son lot : refusé aussi");
ok(refuse(await essaie(editeur, "update reservations_nets set net_paye = 700 where reservation_id = $1", [S3]), "rapproché d'une ligne de banque"), "baisser le net payé dans la fiche du service : refusé");
r = await essaie(editeur, "delete from reservations where id = $1", [S3]);
ok(refuse(r, "rapproché d'une ligne de banque") && (await un("select count(*)::int n from reservations where id = $1", [S3])).n === 1, "supprimer le service rapproché : refusé (R404-10)");
await db.query("update banque_rapprochements set statut = 'refuse' where cible_id = $1", [NET3]);
ok((await annuler(editeur, [S3])).ok && (await net(S3)).net_paye === null, "rapprochement retiré : l'annulation passe");
ok((await essaie(editeur, "delete from reservations where id = $1", [S4])).ok, "un service sans rapprochement se supprime comme avant");

// ---- Banque, RB-03 : la garde protège LE versement rapproché, pas seulement le total ---------------------------------------------------------
// Net de 600 payé en deux fois, 250 puis 350. La banque rapproche la sortie de 250.
const S7 = await service("Deux versements essai", 600);
const NET7 = (await un("select id from reservations_nets where reservation_id = $1", [S7])).id;
const L250 = await lot();
const L350 = await lot();
await payer(editeur, [{ reservation_id: S7, montant: 250 }], L250, { note: "V-250" });
await payer(editeur, [{ reservation_id: S7, montant: 350 }], L350, { note: "V-350" });
const rapprocher = async (montant, rang) => {
  const m = (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, current_date - 1, $6, 0, $7) returning id", [IMP, CPT, Z, SECRET, rang, -montant, "rb03-" + rang])).id;
  return (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, $5, 'personne', 'valide') returning id", [Z, SECRET, m, NET7, montant])).id;
};
const R250 = await rapprocher(250, 2);
r = await annuler(editeur, [S7], L250);
n = await net(S7);
ok(refuse(r, "rapproché d'une ligne de banque") && n.net_paye === 600 && montants(n).join() === "250,350", "250 rapproché, 350 non : annuler le 250 est refusé, alors que 350 resteraient (RB-03)");
r = await annuler(editeur, [S7]);
ok(refuse(r, "rapproché d'une ligne de banque") && (await net(S7)).net_paye === 600, "annuler tout le service : refusé");
r = await essaie(editeur, "update reservations_nets set net_paye = 500, paye_versements = null, paye_lot = null where reservation_id = $1", [S7]);
ok(refuse(r, "rapproché d'une ligne de banque") && (await net(S7)).net_paye === 600, "réduire à la main le net payé à 500 : refusé, le versement de 250 ne se retrouverait plus");
r = await annuler(editeur, [S7], L350);
n = await net(S7);
ok(r.ok && n.net_paye === 250 && montants(n).join() === "250" && n.paye_note === "V-250", "annuler le 350, non rapproché : accepté, le 250 reste avec sa référence");
const L350b = await lot();
r = await payer(editeur, [{ reservation_id: S7 }], L350b, { note: "V-350-B" });
ok(r.ok && (await net(S7)).net_paye === 600, "payer de nouveau le solde de 350 sur un net rapproché en partie : accepté, rien n'est retiré");
const R350 = await rapprocher(350, 3);
for (const [l, quoi] of [[L250, "le 250"], [L350b, "le 350"], [null, "tout"]]) ok(refuse(await annuler(editeur, [S7], l), "rapproché d'une ligne de banque") && (await net(S7)).net_paye === 600, `tout est rapproché : annuler ${quoi} est refusé`);
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R350]);
r = await annuler(editeur, [S7], L350b);
ok(r.ok && (await net(S7)).net_paye === 250, "rapprochement du 350 rouvert : son annulation passe, le 250 toujours gardé");
ok(refuse(await annuler(editeur, [S7], L250), "rapproché d'une ligne de banque"), "le 250 reste rapproché : toujours refusé");
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R250]);
r = await annuler(editeur, [S7], L250);
ok(r.ok && (await net(S7)).net_paye === null, "rapprochement du 250 rouvert : l'annulation passe");
// Deux versements du même montant, un seul rapproché : il doit en rester un, n'importe lequel (le rapprochement ne dit pas lequel).
const La = await lot();
const Lb = await lot();
await payer(editeur, [{ reservation_id: S7, montant: 300 }], La);
await payer(editeur, [{ reservation_id: S7, montant: 300 }], Lb);
const R300 = await rapprocher(300, 4);
ok((await annuler(editeur, [S7], La)).ok && (await net(S7)).net_paye === 300, "deux versements de 300, un rapproché : le premier s'annule, il en reste un");
ok(refuse(await annuler(editeur, [S7], Lb), "rapproché d'une ligne de banque"), "le dernier versement de 300 ne s'annule plus");
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R300]);
await annuler(editeur, [S7]);
// Un ancien net payé sans versement noté, rapproché pour une partie seulement (montant différent) : la règle du total s'applique.
await db.query("update reservations_nets set net_paye = 600, paye_le = current_date - 9 where id = $1", [NET7]);
const R200 = await rapprocher(200, 5);
ok(refuse(await essaie(editeur, "update reservations_nets set net_paye = 400 where reservation_id = $1", [S7]), "rapproché d'une ligne de banque") && (await net(S7)).net_paye === 600, "ancien net de 600 rapproché pour 200 : baisser à 400 est refusé, on ne sait pas ce que la banque prouve (R404-18)");
ok(refuse(await essaie(editeur, "update reservations_nets set net_paye = 100 where reservation_id = $1", [S7]), "rapproché d'une ligne de banque"), "baisser à 100 : refusé");
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R200]);

// ---- R404-18 : un rapprochement dont le montant ne correspond à aucun versement fige les versements du service -----------------------------
await db.query("update reservations_nets set net_paye = null, paye_le = null where id = $1", [NET7]);
const Lx = await lot();
const Ly = await lot();
await payer(editeur, [{ reservation_id: S7, montant: 250 }], Lx);
await payer(editeur, [{ reservation_id: S7, montant: 350 }], Ly);
const R200b = await rapprocher(200, 6);
ok(refuse(await annuler(editeur, [S7], Lx), "rapproché d'une ligne de banque") && refuse(await annuler(editeur, [S7], Ly), "rapproché d'une ligne de banque") && (await net(S7)).net_paye === 600, "250 + 350, 200 rapprochés : ni le 250 ni le 350 ne s'annulent (R404-18)");
// R404-17 : une écriture directe qui remplace les versements, même à la hausse, est refusée quand le versement rapproché ne s'y retrouve plus.
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R200b]);
const R250c = await rapprocher(250, 7);
ok(refuse(await essaie(editeur, "update reservations_nets set net_paye = 650, paye_versements = null, paye_lot = null where reservation_id = $1", [S7]), "rapproché d'une ligne de banque"), "écriture directe de 650 qui efface les versements : refusée, le 250 rapproché ne s'y retrouve plus (R404-17)");
// RB-02 : ce que l'écran du dû lit pour montrer « sorti en banque » (banque_nets_sortis, migration 217). Rendu à qui lit déjà les nets.
const sortisDe = async (qui, ent = SECRET) => { const x = await essaie(qui, "select net_id, montant::float8 montant from banque_nets_sortis($1)", [ent]); return x.ok ? x.rows : null; };
const vus7 = (await sortisDe(editeur)) || [];
ok(vus7.some((x) => x.net_id === NET7 && x.montant === 250), "banque_nets_sortis rend à l'éditrice les 250 sortis en banque pour ce net (noté payé 600 : l'écran garde 600, le plus grand)");
ok(((await sortisDe(assistante)) || []).length === 0, "sans « partenaires.nets » : aucune sortie rendue, donc aucun montant à l'écran");
ok(((await sortisDe(ailleurs)) || []).length === 0 && ((await sortisDe(editeur, ENT_A)) || []).length === 0, "autre organisation, ou entreprise d'une autre organisation : aucune sortie rendue");
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R250c]);
ok((await annuler(editeur, [S7])).ok && (await net(S7)).net_paye === null, "rapprochements rouverts : les versements s'annulent");

// ---- R404-14 : annuler ce que la personne a vu, jamais tout ce qui est en base -----------------------------------------------------------------
const S8 = await service("Écran périmé essai", 600);
const LA1 = await lot();
const LB1 = await lot();
await payer(editeur, [{ reservation_id: S8, montant: 250 }], LA1, { note: "A-250" });
// L'écran de A reste ouvert sur « payé 250 ». Un collègue paie le solde.
await payer(collegue, [{ reservation_id: S8 }], LB1, { note: "B-350" });
r = await annulerVu(editeur, [{ reservation_id: S8, vu: 250, lots: [LA1] }]);
n = await net(S8);
ok(refuse(r, "Ce service a changé depuis son affichage") && n.net_paye === 600 && montants(n).join() === "250,350", "écran resté sur 250, un collègue paie 350, « Annuler le paiement » : refusé, les 600 restent (avant : net payé 0)");
ok(refuse(await annulerVu(editeur, [{ reservation_id: S8, vu: 600, lots: [] }]), "versements à retirer manquants") && refuse(await annulerVu(editeur, [{ reservation_id: S8, vu: 600 }]), "versements à retirer manquants"), "annuler sans désigner de versement : refusé, « tout » n'existe plus");
ok(refuse(await annulerVu(editeur, [{ reservation_id: S8, lots: [LA1] }]), "net payé affiché manquant") && (await net(S8)).net_paye === 600, "annuler sans dire ce qu'on a vu : refusé");
r = await annulerVu(editeur, [{ reservation_id: S8, vu: 600, lots: [LA1] }]);
n = await net(S8);
ok(r.ok && n.net_paye === 350 && n.paye_note === "B-350" && montants(n).join() === "350", "écran relu (600) : annuler le versement de 250 passe, celui du collègue reste");
r = await annulerVu(editeur, [{ reservation_id: S8, vu: 600, lots: [LA1] }]);
ok(r.ok && (await net(S8)).net_paye === 350, "la même annulation rejouée (versement déjà retiré) : sans effet, même avec un « vu » périmé");
// Un lot de deux services dont un a changé : rien ne s'annule (tout ou rien).
const S9 = await service("Écran périmé essai 2", 100);
const LC1 = await lot();
await payer(editeur, [{ reservation_id: S9 }], LC1);
r = await annulerVu(editeur, [{ reservation_id: S9, vu: 100, lots: [LC1] }, { reservation_id: S8, vu: 250, lots: [LB1] }]);
ok(refuse(r, "Ce service a changé depuis son affichage") && (await net(S9)).net_paye === 100 && (await net(S8)).net_paye === 350, "annulation de deux services dont un a changé : rien n'est annulé");

// ---- R404-15 et R404-16 : réponse perdue, fenêtre corrigée ou rouverte -----------------------------------------------------------------------------
const S10 = await service("Réponse perdue essai", 600);
const LK = await lot();
ok((await payer(editeur, [{ reservation_id: S10, montant: 250, vu: 0 }], LK)).ok, "premier envoi de 250 passé en base (la réponse se perd, l'écran croit toujours « payé 0 »)");
ok(refuse(await payer(editeur, [{ reservation_id: S10, montant: 350, vu: 0 }], LK), "déjà enregistré avec un autre montant") && (await net(S10)).net_paye === 250, "même fenêtre, montant corrigé à 350 : refusé et dit, plus « enregistré » à tort (R404-15)");
ok(refuse(await payer(editeur, [{ reservation_id: S10, montant: 250, vu: 0 }], LK, { date: "current_date - 2" }), "déjà enregistré avec un autre montant ou une autre date"), "même fenêtre, date corrigée : refusé");
ok((await payer(editeur, [{ reservation_id: S10, montant: 250, vu: 0 }], LK)).ok && montants(await net(S10)).join() === "250", "même fenêtre, même envoi : sans effet");
r = await payer(editeur, [{ reservation_id: S10, montant: 250, vu: 0 }], await lot());
ok(refuse(r, "Ce service a changé depuis son affichage") && (await net(S10)).net_paye === 250, "fenêtre rouverte, clé neuve, 250 ressaisis sur un écran qui affiche 0 : refusé, 250 en base pour 250 sortis (avant : 500) (R404-16)");
r = await essaie(editeur, "select * from nets_payer($1::jsonb, $2, current_date - 1)", [JSON.stringify([{ reservation_id: S10, montant: 100 }]), await lot()]);
ok(refuse(r, "net payé affiché manquant"), "payer sans dire ce qu'on a vu : refusé");
ok((await payer(editeur, [{ reservation_id: S10, vu: 250 }], await lot())).ok && (await net(S10)).net_paye === 600, "écran relu (250) : le solde passe");

// ---- Écran Banque (PR 434, modifierNetSi) : un update direct des seules colonnes de commission, sous condition de ce qui a été lu ---------
// Les gardes de la 236 n'écoutent que net_paye, paye_versements, paye_le et paye_lot : elles ne doivent ni refuser cet update ni toucher
// au net payé. Et « ce que j'ai vu » (R404-14) ne compare que le net payé : une commission qui change ne périme pas l'écran de paiement.
const S11 = await service("Commission et net essai", 600);
const NET11 = (await un("select id from reservations_nets where reservation_id = $1", [S11])).id;
const L11 = await lot();
await payer(editeur, [{ reservation_id: S11, montant: 250 }], L11, { note: "N-250" });
const R11 = (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, (select id from banque_mouvements where import_id = $3 limit 1), gen_random_uuid(), 'net', $4, 250, 'personne', 'valide') returning id", [Z, SECRET, IMP, NET11])).id;
const colonnesNet = "net_prevu, net_paye, paye_le, paye_moyen, paye_note, paye_lot, paye_versements";
const avant11 = await un(`select ${colonnesNet} from reservations_nets where id = $1`, [NET11]);
// Comme modifierNetSi : par l'identifiant, seulement si les trois colonnes de commission sont encore celles lues.
const modifierNetSi = (qui, id, lu, valeurs) => essaie(qui, `update reservations_nets set ${Object.keys(valeurs).map((k, i) => `${k} = $${i + 5}`).join(", ")}
  where id = $1 and commission_prevue is not distinct from $2 and commission_recue is not distinct from $3 and commission_recue_le is not distinct from $4 returning id`, [id, lu.commission_prevue, lu.commission_recue, lu.commission_recue_le, ...Object.values(valeurs)]);
const luCom = () => un("select commission_prevue, commission_recue, commission_recue_le from reservations_nets where id = $1", [NET11]);
let lu11 = await luCom();
r = await modifierNetSi(editeur, NET11, lu11, { commission_prevue: 120, commission_prevue_auto: 120 });
ok(r.ok && r.rows.length === 1, `commission prévue posée sur un net payé ET rapproché en banque : les gardes de la 236 ne refusent pas (${r.err || "ok"})`);
lu11 = await luCom();
r = await modifierNetSi(editeur, NET11, lu11, { commission_recue: 120, commission_recue_le: "2026-11-30", commission_partielle_le: null, commission_ecart_motif: null, commission_ecart_note: null });
ok(r.ok && r.rows.length === 1, `commission reçue et sa date : acceptées (${r.err || "ok"})`);
const apres11 = await un(`select ${colonnesNet} from reservations_nets where id = $1`, [NET11]);
ok(JSON.stringify(apres11) === JSON.stringify(avant11), "net prévu, net payé, date, moyen, référence, lot et versements : identiques avant et après, rien n'est recalculé");
r = await modifierNetSi(editeur, NET11, lu11, { commission_recue: 999 });
ok(r.ok && r.rows.length === 0, "sa règle « ce que j'ai lu » tient : une lecture périmée de la commission ne change aucune ligne");
// Les deux règles sur la même ligne, dans les deux ordres : aucune ne bloque l'autre.
r = await payer(editeur, [{ reservation_id: S11, vu: 250 }], await lot(), { note: "N-350" });
ok(r.ok && (await net(S11)).net_paye === 600, "payer avec « vu 250 » après un changement de commission : accepté, le net payé n'avait pas bougé");
r = await modifierNetSi(editeur, NET11, await luCom(), { commission_recue: 100, commission_recue_le: "2026-12-01" });
ok(r.ok && r.rows.length === 1 && (await net(S11)).net_paye === 600, "changer la commission après un paiement : accepté, le net payé reste 600");
const com11 = await un("select commission_prevue::float8 p, commission_recue::float8 r, commission_recue_le::text le from reservations_nets where id = $1", [NET11]);
ok(com11.p === 120 && com11.r === 100 && com11.le === "2026-12-01", "nets_payer n'a touché aucune colonne de commission");
ok(refuse(await annuler(editeur, [S11], L11), "rapproché d'une ligne de banque"), "la garde tient toujours sur le versement rapproché");
// Un update qui toucherait aussi le net payé reste gardé : la garde ne dépend pas de la présence d'une colonne de commission.
r = await essaie(editeur, "update reservations_nets set commission_recue = 90, net_paye = 100 where id = $1", [NET11]);
ok(refuse(r, "rapproché d'une ligne de banque") && (await net(S11)).net_paye === 600, "un update qui baisserait aussi le net payé d'un net rapproché : refusé en entier");
// Suppression : sans rapprochement validé, la ligne part avec son service, commission comprise.
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R11]);
ok((await essaie(editeur, "delete from reservations where id = $1", [S11])).ok, "service sans rapprochement validé : supprimé, la garde de suppression ne regarde pas les commissions");

// ---- Migration 221 à venir de la Banque : un déclencheur de banque_rapprochements écrit des colonnes de commission sur le net ----------
// Simulée ici par un déclencheur d'essai : il écrit commission_recue, commission_recue_le et commission_partielle_le, jamais net_paye,
// depuis un autre déclencheur (profondeur supérieure à 1 dans ceux de reservations_nets) et sans session (auth.uid() vide). Les gardes
// de la 236 doivent le laisser passer et ne rien recalculer du net payé.
const S12 = await service("Commission par déclencheur essai", 600);
const NET12 = (await un("select id from reservations_nets where reservation_id = $1", [S12])).id;
const L12 = await lot();
await payer(editeur, [{ reservation_id: S12, montant: 250 }], L12, { note: "D-250" });
const R12 = (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, (select id from banque_mouvements where import_id = $3 limit 1), gen_random_uuid(), 'net', $4, 250, 'personne', 'propose') returning id", [Z, SECRET, IMP, NET12])).id;
await db.exec(`
  create table essai_profondeurs (ou text, profondeur int, session uuid);
  create function essai_commission_par_declencheur() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$
  begin
    insert into essai_profondeurs values ('rapprochement', pg_trigger_depth(), auth.uid());
    update reservations_nets set commission_recue = 75, commission_recue_le = current_date - 1, commission_partielle_le = null where id = new.cible_id;
    return new;
  end $f$;
  create trigger essai_commission after update of statut on banque_rapprochements for each row when (new.statut = 'valide') execute function essai_commission_par_declencheur();
  create function essai_note_profondeur() returns trigger language plpgsql as $f$
  begin insert into essai_profondeurs values ('net', pg_trigger_depth(), auth.uid()); return new; end $f$;
  create trigger essai_profondeur before update on reservations_nets for each row execute function essai_note_profondeur();
`);
// Depuis le suivi de la Banque, valider relie le versement de 250 au rapprochement (deux clés en plus dans le versement) : on compare le fond.
const fondNet = `net_prevu, net_paye, paye_le, paye_moyen, paye_note, paye_lot, (select jsonb_agg(jsonb_build_object('d', v -> 'date', 'm', v -> 'montant', 'l', v -> 'lot')) from jsonb_array_elements(paye_versements) v) versements`;
const avant12 = await un(`select ${fondNet} from reservations_nets where id = $1`, [NET12]);
// Sans session : comme un déclencheur lancé par une fonction de service, ou par une tâche.
let erreur12 = null;
try { await db.query("update banque_rapprochements set statut = 'valide' where id = $1", [R12]); } catch (e) { erreur12 = e.message; }
ok(erreur12 === null, `le déclencheur écrit la commission sur un net payé et rapproché : aucune garde de la 236 ne refuse (${erreur12 || "ok"})`);
const prof = (await db.query("select ou, profondeur, session from essai_profondeurs order by profondeur")).rows;
ok(prof.some((x) => x.ou === "net" && x.profondeur > 1 && x.session === null), `l'écriture arrive bien d'un déclencheur, profondeur ${(prof.find((x) => x.ou === "net") || {}).profondeur}, sans session`);
const apres12 = await un(`select ${fondNet} from reservations_nets where id = $1`, [NET12]);
ok(JSON.stringify(apres12) === JSON.stringify(avant12), "net prévu, net payé, date, moyen, référence, lot et versements : identiques, rien n'est recalculé");
const com12 = await un("select commission_recue::float8 r, commission_recue_le is not null le from reservations_nets where id = $1", [NET12]);
ok(com12.r === 75 && com12.le === true, "la commission reçue et sa date sont écrites");
ok(refuse(await annuler(editeur, [S12], L12), "rapproché d'une ligne de banque") && (await net(S12)).net_paye === 250, "après cette écriture, la garde tient toujours : le versement rapproché ne s'annule pas");
ok((await payer(editeur, [{ reservation_id: S12, vu: 250 }], await lot())).ok && (await net(S12)).net_paye === 600, "et « ce que j'ai vu » n'est pas périmé par elle : le solde se paie avec vu 250");
// Le même déclencheur qui écrirait AUSSI le net payé à la baisse serait refusé, session ou non : la garde ne regarde pas qui écrit.
await db.exec(`create or replace function essai_commission_par_declencheur() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$
  begin update reservations_nets set commission_recue = 80, net_paye = 100 where id = new.cible_id; return new; end $f$;`);
await db.query("update banque_rapprochements set statut = 'propose' where id = $1", [R12]);
let refus12 = null;
try { await db.query("update banque_rapprochements set statut = 'valide' where id = $1", [R12]); } catch (e) { refus12 = e.message; }
ok(/rapproché d'une ligne de banque/.test(refus12 || "") && (await net(S12)).net_paye === 600, "un déclencheur qui baisserait le net payé sous le rapproché : refusé comme pour une personne, rien n'est écrit");
await db.exec("drop trigger essai_commission on banque_rapprochements; drop trigger essai_profondeur on reservations_nets; drop function essai_commission_par_declencheur(); drop function essai_note_profondeur(); drop table essai_profondeurs;");
await db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [R12]);

// ---- La Banque note le paiement : une sortie validée sur un net écrit ou relie le versement, la réouverture le retire ---------------------
// Le cas trouvé en production le 02.12.2026 : virement rapproché et validé dans Banque, net payé resté vide, le module Fiduciaire répondait
// « Le prestataire n'est pas encore payé ». Montants inventés.
const mouvement = async (montant, rang, jour = "current_date - 2") => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, ${jour}, $6, 0, $7) returning id`, [IMP, CPT, Z, SECRET, rang, -montant, "suivi-" + rang])).id;
const proposer = async (netId, montant, rang, jour) => (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, $5, 'personne', 'propose') returning id", [Z, SECRET, await mouvement(montant, rang, jour), netId, montant])).id;
const valider = (id) => db.query("update banque_rapprochements set statut = 'valide', decide_le = now() where id = $1", [id]);
const rouvrir = (id) => db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [id]);
const netId = async (resa) => (await un("select id from reservations_nets where reservation_id = $1", [resa])).id;
// Un versement « banque » est celui que la banque a écrit (lien « ajoute ») ; « main » est noté par une personne. `liens` : montant et mode.
const fiche = async (resa) => {
  const x = await net(resa);
  const liens = x.paye_liens || [];
  return { paye: x.net_paye, le: x.paye_le, moyen: x.paye_moyen, lot: x.paye_lot, liens: liens.map((l) => `${Number(l.montant)}:${l.mode}`),
    vers: (x.paye_versements || []).map((v) => [Number(v.montant), v.moyen || null, liens.some((l) => l.mode === "ajoute" && l.rapprochement === v.lot) ? "banque" : "main"].join(":")) };
};
const trancher = async (qui, resa, meme, vu) => essaie(qui, "select * from nets_trancher_sorties($1, $2, $3)", [resa, vu === undefined ? await vuDe(resa) : vu, meme]);
const attend = async (resa) => (await essaie(editeur, "select montant::float8 m from nets_sorties_a_trancher($1) order by date_sortie, montant", [resa])).rows.map((x) => x.m);
const jourMoins = async (n) => (await un(`select (current_date - ${n})::text j`)).j;

// 1. Rien de noté, la banque valide la sortie du net entier.
const B1 = await service("Bateau express essai", 1400);
const rB1 = await proposer(await netId(B1), 1400, 20);
ok((await net(B1)).net_paye === null, "rapprochement seulement proposé : rien n'est noté");
await valider(rB1);
let f = await fiche(B1);
ok(f.paye === 1400 && f.le === (await jourMoins(2)) && f.moyen === "banque" && f.lot === rB1 && f.vers.join() === "1400:banque:banque" && f.liens.join() === "1400:ajoute", "sortie de 1 400 validée dans Banque : net payé 1 400, payé le jour du mouvement, moyen « banque », versement écrit par la banque");
ok(Object.keys((await net(B1)).paye_versements[0]).sort().join() === "date,lot,montant,moyen,note", "le versement ne porte aucune clé de la banque : le contenu d'un relevé envoyé ne change pas (R404-28)");
ok(refuse(await annuler(editeur, [B1]), "rapproché d'une ligne de banque") && (await net(B1)).net_paye === 1400, "ce versement ne s'annule pas à la main tant que la sortie est rapprochée");
await valider(rB1);
ok((await fiche(B1)).vers.length === 1, "validation rejouée : pas de second versement");
await rouvrir(rB1);
f = await fiche(B1);
ok(f.paye === null && f.le === null && f.moyen === null && f.vers.length === 0 && f.liens.length === 0, "rapprochement rouvert : le versement de la banque est retiré, le net repasse à payer");
await rouvrir(rB1);
ok((await net(B1)).net_paye === null, "rouvert deux fois : sans effet");
await valider(rB1);
ok((await net(B1)).net_paye === 1400, "validé de nouveau : noté de nouveau");
await db.query("delete from banque_rapprochements where id = $1", [rB1]);
ok((await net(B1)).net_paye === null, "rapprochement supprimé (relevé annulé) : le versement est retiré");

// 2. Deux virements partiels : le second n'est pas refusé et ne double rien.
const B2 = await service("Deux virements essai", 1400);
const rB2a = await proposer(await netId(B2), 700, 21, "current_date - 6");
const rB2b = await proposer(await netId(B2), 700, 22, "current_date - 2");
await valider(rB2a);
f = await fiche(B2);
ok(f.paye === 700 && f.vers.join() === "700:banque:banque", "premier virement de 700 sur 1 400 : net payé 700");
await valider(rB2b);
f = await fiche(B2);
ok(f.paye === 1400 && f.le === (await jourMoins(2)) && f.vers.join() === "700:banque:banque,700:banque:banque", "second virement de 700 : net payé 1 400, deux versements, payé le jour du dernier");
await rouvrir(rB2a);
f = await fiche(B2);
ok(f.paye === 700 && f.lot === rB2b && f.vers.length === 1, "premier virement rouvert : 700 restent, ceux du second");
await rouvrir(rB2b);

// 3. Le même virement déjà noté à la main : relié, jamais ajouté.
const B3 = await service("Déjà noté essai", 600);
const LB3 = await lot();
await payer(editeur, [{ reservation_id: B3, montant: 600 }], LB3, { date: "current_date - 3", moyen: "virement", note: "REF-0003" });
const rB3 = await proposer(await netId(B3), 600, 23, "current_date - 2");
await valider(rB3);
f = await fiche(B3);
const n3 = await net(B3);
ok(f.paye === 600 && f.vers.join() === "600:virement:main" && f.liens.join() === "600:relie" && n3.paye_note === "REF-0003" && n3.paye_lot === LB3 && n3.paye_le === (await jourMoins(3)), "600 notés à la main la veille, la banque valide 600 : relié au même versement, toujours 600, date, moyen et référence de la personne gardés");
await rouvrir(rB3);
f = await fiche(B3);
ok(f.paye === 600 && f.vers.join() === "600:virement:main" && f.liens.length === 0, "rapprochement rouvert : le versement noté à la main reste, seulement délié");
ok((await annuler(editeur, [B3], LB3)).ok && (await net(B3)).net_paye === null, "délié, il s'annule de nouveau à la main");

// 4. Même montant mais dates éloignées : la base ne tranche pas (R404-22). La personne répond « autre paiement », la sortie s'ajoute.
const B4 = await service("Deux fois 300 essai", 600);
await payer(editeur, [{ reservation_id: B4, montant: 300 }], await lot(), { date: "current_date - 20", note: "ESPECES" });
const rB4 = await proposer(await netId(B4), 300, 24, "current_date - 2");
await valider(rB4);
f = await fiche(B4);
ok(f.paye === 300 && f.vers.join() === "300::main" && f.liens.length === 0 && (await attend(B4)).join() === "300", "300 notés il y a vingt jours, sortie de 300 avant-hier : rien n'est ajouté, la sortie attend la réponse (avant : 600 d'office)");
ok(refuse(await payer(editeur, [{ reservation_id: B4, montant: 300 }], await lot()), "Une sortie en banque attend"), "tant qu'elle attend, payer le solde est refusé en base : pas de second paiement par mégarde (R404-19)");
ok(refuse(await trancher(comptable, B4, false), "") && (await net(B4)).net_paye === 300, "répondre demande le droit d'écrire les dossiers : la comptable en lecture est refusée");
ok(refuse(await trancher(editeur, B4, false, 0), "Ce service a changé depuis son affichage"), "réponse depuis un écran périmé (vu 0 pour 300 notés) : refusée");
ok((await trancher(editeur, B4, false)).ok, "« c'est un autre paiement » : accepté");
f = await fiche(B4);
ok(f.paye === 600 && f.vers.join() === "300::main,300:banque:banque" && f.liens.join() === "300:ajoute" && (await attend(B4)).length === 0, "la sortie devient un versement « banque » à la date du mouvement : net payé 600, plus rien n'attend");
ok((await trancher(editeur, B4, false)).ok && (await net(B4)).net_paye === 600, "réponse rejouée : sans effet");
await rouvrir(rB4);
ok((await net(B4)).net_paye === 300, "rouvert : le versement de la banque part, celui de la personne reste");

// 5. La sortie recouvre des paiements déjà notés d'un autre montant : rien ne s'ajoute, rien ne dépasse le net.
const B5 = await service("Noté d'un coup essai", 600);
await payer(editeur, [{ reservation_id: B5 }], await lot(), { date: "current_date - 2", note: "UN-SEUL" });
const rB5a = await proposer(await netId(B5), 250, 25);
const rB5b = await proposer(await netId(B5), 350, 26);
await valider(rB5a); await valider(rB5b);
f = await fiche(B5);
ok(f.paye === 600 && f.vers.join() === "600::main" && (await attend(B5)).join() === "250,350", "600 notés d'un coup, la banque montre 250 puis 350 : net payé toujours 600, jamais 1 200, les deux sorties attendent");
ok((await trancher(editeur, B5, true)).ok && (await fiche(B5)).liens.join() === "250:relie,350:relie" && (await net(B5)).net_paye === 600 && (await attend(B5)).length === 0, "« c'est le même paiement » : les deux sorties sont reliées, le montant ne bouge pas");
ok(refuse(await annuler(editeur, [B5]), "rapproché d'une ligne de banque"), "le paiement que ces sorties prouvent ne s'annule plus à la main");
await rouvrir(rB5a); await rouvrir(rB5b);
ok((await net(B5)).net_paye === 600, "rouverts : le montant noté à la main n'a jamais bougé");

// 6. Partiel noté, la banque apporte le solde : la base ne l'ajoute plus d'office (ce pourrait être le même paiement, R404-22).
const B6 = await service("Partiel puis banque essai", 600);
await payer(editeur, [{ reservation_id: B6, montant: 250 }], await lot(), { date: "current_date - 9" });
const rB6 = await proposer(await netId(B6), 350, 27);
await valider(rB6);
ok((await net(B6)).net_paye === 250 && (await attend(B6)).join() === "350", "250 notés, la banque valide 350 : toujours 250, la sortie attend");
ok((await trancher(editeur, B6, false)).ok && (await net(B6)).net_paye === 600, "« autre paiement » : net payé 600");
ok(refuse(await payer(editeur, [{ reservation_id: B6, vu: 250 }], await lot()), "Ce service a changé depuis son affichage"), "un écran resté sur « payé 250 » ne paie pas le solde une seconde fois : refusé (ce que j'ai vu)");
const B7 = await service("Banque puis partiel essai", 600);
await valider(await proposer(await netId(B7), 350, 28));
ok((await payer(editeur, [{ reservation_id: B7, montant: 250 }], await lot())).ok && (await net(B7)).net_paye === 600, "la banque note 350 d'abord, la personne note ensuite les 250 : net payé 600");

// 7. Net sans net prévu, service d'une autre nature, et commission : la banque ne note que les nets.
const B8 = await service("Sans net prévu essai", 500);
await db.query("update reservations_nets set net_prevu = null where reservation_id = $1", [B8]);
await valider(await proposer(await netId(B8), 480, 29));
ok((await net(B8)).net_paye === null && (await attend(B8)).join() === "480", "net prévu inconnu : rien n'est noté, la sortie attend (R404-25)");
ok(refuse(await trancher(editeur, B8, false), "Net à saisir avant de payer ce service"), "la noter sans net prévu : refusé, le net prévu d'abord");
ok(refuse(await trancher(editeur, B8, true), "Aucun paiement n'est noté à la main"), "« même paiement » sans rien de noté : refusé");
await db.query("update reservations_nets set net_prevu = 400 where reservation_id = $1", [B8]);
ok(refuse(await trancher(editeur, B8, false), "Le montant dépasse ce qui reste à payer") && (await net(B8)).net_paye === null, "net prévu saisi à 400 pour 480 sortis : refusé, rien ne dépasse le net prévu");
await db.query("update reservations_nets set net_prevu = 480 where reservation_id = $1", [B8]);
ok((await trancher(editeur, B8, false)).ok && (await net(B8)).net_paye === 480, "net prévu à 480 : la sortie se note");
const B9 = await service("Commission essai", 600);
const rB9 = (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'commission', $4, 90, 'personne', 'valide') returning id", [Z, SECRET, await mouvement(-90, 30), await netId(B9)])).id;
ok((await net(B9)).net_paye === null && rB9, "un rapprochement de commission sur la même ligne n'écrit pas le net payé");

// 8. Droits et journal : la personne qui valide dans Banque n'a pas besoin du droit sur les nets, et le journal garde la trace.
const jB = await un("select count(*)::int n from journal where table_name = 'reservations_nets' and cible = $1", [B1]);
ok(jB.n >= 3, "le journal des nets garde chaque écriture venue de la Banque");
ok((await un("select has_function_privilege('authenticated', 'nets_noter_rapprochement(uuid, uuid, uuid, numeric)', 'execute') a, has_function_privilege('anon', 'nets_retirer_rapprochement(uuid, uuid)', 'execute') b")).a === false, "les fonctions du suivi sont fermées aux connectés : seul le déclencheur les appelle");

// ---- Quatrième relecture (R404-21 à R404-27) : la banque ne double jamais un paiement noté à la main --------------------------------------
// Chaque cas était faux avant : la somme notée à la main et la sortie s'additionnaient dès qu'elles tenaient dans le net prévu.
const sansSuivi = async (fn) => { await db.exec("alter table banque_rapprochements disable trigger suivre_net"); try { return await fn(); } finally { await db.exec("alter table banque_rapprochements enable trigger suivre_net"); } };
// R404-22, au quotidien, net de 1 000.
const Q1 = await service("Découpé par la banque essai", 1000);
await payer(editeur, [{ reservation_id: Q1, montant: 500 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q1), 200, 50)); await valider(await proposer(await netId(Q1), 300, 51));
ok((await net(Q1)).net_paye === 500 && (await attend(Q1)).join() === "200,300", "500 notés, vus en banque en 200 et 300 : toujours 500 (avant : 1 000, reste 0, prêt à facturer)");
ok((await un("select manque from fiduciaire_cible($1)", [Q1])).manque.includes("prestataire_partiel"), "et le Fiduciaire dit toujours « payé en partie »");
const Q2 = await service("Regroupé par la banque essai", 1000);
await payer(editeur, [{ reservation_id: Q2, montant: 200 }], await lot(), { date: "current_date - 2" });
await payer(editeur, [{ reservation_id: Q2, montant: 300 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q2), 500, 52));
ok((await net(Q2)).net_paye === 500, "200 et 300 notés, une sortie de 500 : toujours 500 (avant : 1 000)");
const Q3 = await service("Vu quatre jours après essai", 1000);
await payer(editeur, [{ reservation_id: Q3, montant: 400 }], await lot(), { date: "current_date - 6" });
await valider(await proposer(await netId(Q3), 400, 53, "current_date - 2"));
ok((await net(Q3)).net_paye === 400 && (await attend(Q3)).join() === "400", "400 notés le vendredi, sortis le mardi : toujours 400 (avant : 800)");
ok((await trancher(editeur, Q3, true)).ok && (await net(Q3)).net_paye === 400 && (await attend(Q3)).length === 0, "« même paiement » : relié, 400");
const Q4 = await service("Avec frais essai", 1000);
await payer(editeur, [{ reservation_id: Q4, montant: 400 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q4), 420, 54));
ok((await net(Q4)).net_paye === 400, "400 notés, 420 sortis avec les frais : toujours 400 (avant : 820)");
const Q5 = await service("Part d'un virement essai", 1000);
await payer(editeur, [{ reservation_id: Q5, montant: 400 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q5), 250, 55));
ok((await net(Q5)).net_paye === 400, "400 notés, 250 de ce virement attribués au service : toujours 400 (avant : 650)");
// Une fois les versements à la main tous prouvés, la sortie suivante s'ajoute de nouveau d'elle-même.
await trancher(editeur, Q1, true);
await valider(await proposer(await netId(Q1), 500, 56));
ok((await net(Q1)).net_paye === 1000 && (await fiche(Q1)).liens.join() === "200:relie,300:relie,500:ajoute", "500 prouvés par 200 et 300, puis un second virement de 500 : ajouté, net payé 1 000");

// R404-21, la reprise : avant la 236 la fiche ne gardait qu'un cumul et une date.
const Q6 = await service("Cumul d'avant essai", 2000, { paye: 1000 });
const Q7 = await service("Noté tôt sorti tard essai", 1000);
const Q8 = await service("Rien de noté essai", 900);
await db.query("update reservations_nets set net_paye = 500, paye_le = current_date - 30 where reservation_id = $1", [Q7]);
await sansSuivi(async () => {
  await valider(await proposer(await netId(Q6), 500, 57, "current_date - 8")); await valider(await proposer(await netId(Q6), 500, 58, "current_date - 4"));
  await valider(await proposer(await netId(Q7), 500, 59, "current_date - 12"));
  await valider(await proposer(await netId(Q8), 900, 60));
});
ok((await net(Q8)).net_paye === null, "sans le déclencheur (avant la migration) : sortie validée, net payé vide, comme en production");
const totalAvant = (await un("select coalesce(sum(net_paye), 0)::float8 s from reservations_nets where reservation_id <> $1", [Q8])).s;
await db.exec(lire(NOTRE));
ok((await net(Q6)).net_paye === 1000 && (await attend(Q6)).join() === "500,500", "reprise, net de 2 000, 1 000 notés en cumul, deux sorties de 500 : toujours 1 000 (avant : 2 000)");
ok((await net(Q7)).net_paye === 500, "reprise, 500 notés il y a un mois, sortie de 500 douze jours avant : toujours 500 (avant : 1 000)");
ok((await net(Q8)).net_paye === 900 && (await net(Q8)).paye_moyen === "banque", "reprise, rien de noté : la sortie de 900 est notée (le cas trouvé en production)");
ok((await un("select coalesce(sum(net_paye), 0)::float8 s from reservations_nets where reservation_id <> $1", [Q8])).s === totalAvant, "et aucun autre net ne bouge");
await db.exec(lire(NOTRE));
ok((await fiche(Q8)).vers.length === 1 && (await net(Q6)).net_paye === 1000, "migration rejouée : rien ne change");

// R404-24 : la date du paiement est celle du versement le plus récent, quel que soit l'ordre des validations.
const Q9 = await service("Validé dans le désordre essai", 1400);
const rQ9a = await proposer(await netId(Q9), 700, 61, "current_date - 3");
const rQ9b = await proposer(await netId(Q9), 700, 62, "current_date - 33");
await valider(rQ9a); await valider(rQ9b);
ok((await net(Q9)).paye_le === (await jourMoins(3)) && (await net(Q9)).paye_lot === rQ9a, "deux sorties de 700 validées dans le désordre : payé le jour de la plus récente (avant : la plus ancienne)");
await rouvrir(rQ9a);
ok((await net(Q9)).paye_le === (await jourMoins(33)), "la plus récente rouverte : la date redevient celle du versement qui reste");
const Q10 = await service("Ancienne sortie après coup essai", 1000);
await valider(await proposer(await netId(Q10), 700, 63, "current_date - 4"));
await valider(await proposer(await netId(Q10), 300, 64, "current_date - 50"));
ok((await net(Q10)).net_paye === 1000 && (await net(Q10)).paye_le === (await jourMoins(4)), "700 d'il y a quatre jours, puis une sortie de 300 d'il y a cinquante jours : payé le jour des 700");

// R404-25 : un net sans net prévu ne reçoit rien de la banque, donc aucun plafond ne naît et la seconde sortie se valide.
const Q11 = await service("Sans prévu deux sorties essai", 500);
await db.query("update reservations_nets set net_prevu = null where reservation_id = $1", [Q11]);
await valider(await proposer(await netId(Q11), 250, 65)); await valider(await proposer(await netId(Q11), 350, 66));
ok((await net(Q11)).net_paye === null && (await attend(Q11)).join() === "250,350", "net sans net prévu, deux sorties : rien d'écrit, les deux attendent le net prévu");

// R404-27 : un mouvement d'une autre organisation ne note rien, même écrit par la clé de service.
const Q12 = await service("Autre organisation essai", 600);
const CPT_A = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '9990001112', 'THB') returning id", [A, ENT_A])).id;
const IMP_A = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'pdf', repeat('b', 64), 1000, 400) returning id", [A, ENT_A, CPT_A])).id;
const MVT_A = (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, 1, current_date - 2, -600, 0, 'suivi-autre') returning id", [IMP_A, CPT_A, A, ENT_A])).id;
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, 600, 'personne', 'valide')", [A, ENT_A, MVT_A, await netId(Q12)]);
ok((await net(Q12)).net_paye === null, "sortie d'une autre organisation écrite par la clé de service : rien n'est noté");
await db.query("delete from banque_rapprochements where mouvement_id = $1", [MVT_A]);

// Droits : la lecture des sorties en attente suit les droits sur le net, la réponse ceux de nets_payer.
ok((await essaie(ailleurs, "select * from nets_sorties_a_trancher($1)", [Q4])).rows.length === 0 && (await essaie(assistante, "select * from nets_sorties_a_trancher($1)", [Q4])).rows.length === 0, "sorties en attente : rien pour une autre organisation ni sans « partenaires.nets »");
ok(refuse(await trancher(ailleurs, Q4, true, 400), "Service introuvable"), "répondre depuis une autre organisation : service introuvable");

// ---- De bout en bout jusqu'au module Fiduciaire : le cas trouvé en production, puis le double virement partiel -------------------------------
// fiduciaire_cible dit ce qui empêche de facturer. Seuls les motifs du prestataire sont regardés ici (le client de l'essai n'a pas de facture).
const motifs = async (resa) => ((await un("select manque from fiduciaire_cible($1)", [resa])) || { manque: [] }).manque.filter((x) => x.startsWith("prestataire"));
const F1 = await service("Bateau express fiduciaire essai", 1400);
ok((await motifs(F1)).join() === "prestataire_non_paye", "avant : le Fiduciaire dit « le prestataire n'est pas encore payé »");
const rF1 = await proposer(await netId(F1), 1400, 40);
await valider(rF1);
ok((await motifs(F1)).length === 0, "virement validé dans Banque : plus aucun motif côté prestataire, sans rien saisir d'autre");
await rouvrir(rF1);
ok((await motifs(F1)).join() === "prestataire_non_paye", "rapprochement rouvert : de nouveau « pas encore payé »");
const F2 = await service("Double virement fiduciaire essai", 1400);
const rF2a = await proposer(await netId(F2), 700, 41, "current_date - 5");
const rF2b = await proposer(await netId(F2), 700, 42);
await valider(rF2a);
ok((await motifs(F2)).join() === "prestataire_partiel", "premier virement de 700 sur 1 400 : « payé en partie », rien ne se facture avec 700 de marge en trop");
await valider(rF2b);
ok((await motifs(F2)).length === 0, "second virement de 700 : soldé, plus aucun motif côté prestataire");
// Le prestataire a coûté moins que prévu : le net prévu se corrige, le motif part.
const F3 = await service("Moins cher que prévu essai", 1000);
await payer(editeur, [{ reservation_id: F3, montant: 900 }], await lot());
ok((await motifs(F3)).join() === "prestataire_partiel", "900 payés sur 1 000 prévus : « payé en partie »");
ok((await essaie(editeur, "update reservations_nets set net_prevu = 900 where reservation_id = $1", [F3])).ok && (await motifs(F3)).length === 0, "net prévu corrigé à 900 : soldé");
// Payé à la main en entier, comme avant : inchangé.
const F4 = await service("Payé d'un coup fiduciaire essai", 800);
await payer(editeur, [{ reservation_id: F4 }], await lot());
ok((await motifs(F4)).length === 0, "payé en entier par la fenêtre : aucun motif côté prestataire, comme avant");
ok((await un("select has_function_privilege('authenticated', 'fiduciaire_cible(uuid)', 'execute') a")).a === false, "fiduciaire_cible reste fermée aux connectés, comme avant");

// ---- Module Banque retiré sans le retour de la 236 : les gardes se taisent, les nets s'écrivent toujours ------------------------------------
await db.exec("begin; alter table banque_rapprochements rename to banque_rapprochements_absente;");
const sansBanque = await essaie(editeur, "update reservations_nets set net_paye = 50 where reservation_id = $1", [S7]);
await db.exec("rollback;");
ok(sansBanque.ok, "table des rapprochements absente : baisser un net payé ne lève pas d'erreur de la garde");

// ---- Retour puis migration rejouée ------------------------------------------------------------------------------------------------------------------------------
const avant = await un("select count(*)::int n, coalesce(sum(net_paye), 0)::float8 s from reservations_nets");
horsEtatFinal("retour arrière et rejeu de la migration 236, fiduciaire_cible changée par une autre migration", 3);
await db.exec(lire(RETOUR)); await db.exec(lire(RETOUR));
const apresRetour = await un("select count(*)::int n, coalesce(sum(net_paye), 0)::float8 s, (select count(*)::int from pg_proc where proname in ('nets_payer', 'nets_annuler_paiement', 'nets_versements', 'nets_versements_main', 'nets_sorties_a_trancher', 'nets_trancher_sorties', 'nets_noter_rapprochement', 'nets_retirer_rapprochement', 'nets_garde_rapprochement', 'nets_garde_suppression')) f, (select count(*)::int from information_schema.columns where table_name = 'reservations_nets' and column_name in ('paye_moyen', 'paye_note', 'paye_lot', 'paye_versements', 'paye_liens')) c from reservations_nets");
ok(apresRetour.n === avant.n && apresRetour.s === avant.s && apresRetour.f === 0 && apresRetour.c === 0, "retour rejoué deux fois : fonctions et colonnes retirées, montants payés et lignes intacts");
ok(!/prestataire_partiel/.test((await un("select prosrc from pg_proc where proname = 'fiduciaire_cible'")).prosrc), "après le retour : fiduciaire_cible est redevenue celle de la migration 36");
// R404-23 : une autre migration a changé fiduciaire_cible entre-temps (la 222 y date la commission partielle). Simulée ici par une ligne
// de plus dans la fonction : la 236 insère sa règle sans effacer cette ligne, et son retour ne retire que sa règle.
const corpsCible = async () => (await un("select prosrc from pg_proc where proname = 'fiduciaire_cible'")).prosrc;
const marquer = (sens) => db.exec(`do $m$ declare d text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure); begin execute replace(d, ${sens ? "'  remise := 0;', '  remise := 0; -- règle d''une autre migration (essai)'" : "'  remise := 0; -- règle d''une autre migration (essai)', '  remise := 0;'"}); end $m$;`);
await marquer(true);
await db.exec(lire(NOTRE));
ok(/autre migration \(essai\)/.test(await corpsCible()) && /prestataire_partiel/.test(await corpsCible()), "fonction déjà changée par une autre migration : la 236 y insère « payé en partie » et garde l'autre règle (avant : effacée)");
await db.exec(lire(RETOUR));
ok(/autre migration \(essai\)/.test(await corpsCible()) && !/prestataire_partiel/.test(await corpsCible()), "retour de la 236 : sa règle part, celle de l'autre migration reste (avant : la version de la 36 revenait)");
await marquer(false);
await db.exec(lire(NOTRE)); await db.exec(lire(NOTRE));
ok((await payer(editeur, [{ reservation_id: S3, montant: 1 }], await lot())).ok, "migration rejouée après le retour : payer fonctionne");
ok(/prestataire_partiel/.test((await un("select prosrc from pg_proc where proname = 'fiduciaire_cible'")).prosrc), "et la migration rejouée remet la règle « payé en partie »");

console.log(echecs ? `\n${echecs} échec(s).` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
