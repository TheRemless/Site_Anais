// Vérifie la migration 207 (relevé mensuel par partenaire) sur un Postgres en mémoire : schema.sql, les données de départ puis toutes les
// migrations. Lignes d'un mois, droits, cloisonnement entre organisations, versions, envoi figé, retour. Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-releves-fiduciaire.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal, avecRejeu, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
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
const M207 = "migration-207-releves-partenaires.sql";
const ZWALD = "00000000-0000-0000-0000-00000000a000";
const B = "00000000-0000-0000-0000-00000000b000";

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
// La 207 et la 222 se rejouent à leur place : rejouée après les suivantes, la 207 remettrait l'ancienne ligne de relevé et déferait la 222.
for (const f of avecRejeu(migrations, M207, "migration-222-fiduciaire-commission-partielle.sql")) await db.exec(lire(f));
ok(true, "les migrations 207 et 222 passent à leur place, dans l'ordre des numéros, et se rejouent");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const comme = async (userId, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { return { ok: true, rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
await db.exec(`insert into organisations (id, nom, fuseau, langue) values ('${B}', 'Agence Test', 'Europe/Paris', 'fr')`);
const entS = (await un("select id from entites where slug = 'secret' and organisation_id = $1", [ZWALD])).id;
const entB = "00000000-0000-4000-8000-00000000b002";
await db.exec(`insert into entites (id, slug, nom, organisation_id) values ('${entB}', 'agence-test', 'Agence Test', '${B}')`);
for (const e of [entS, entB]) await db.query(`insert into reglages (entite_id, valeur) values ($1, $2) on conflict (entite_id) do update set valeur = excluded.valeur`, [e, JSON.stringify({ fonctionnement: "excursions", devise: "EUR", emetteur: { nom: "Example Agency" }, fiduciaire: { disponible: true, actif: true } })]);
const tous = ["clients.lire", "dossiers.lire", "dossiers.ecrire", "finances.voir", "partenaires.lire", "partenaires.nets", "fiduciaire.preparer", "fiduciaire.gerer"];
const compte = async (email, org, e, droits = tous, portee = "toute") => {
  const u = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("insert into profils (user_id, email, organisation_id, super_admin, actif) values ($1, $2, $3, false, true) on conflict (user_id) do update set organisation_id = excluded.organisation_id, actif = true, super_admin = false", [u, email, org]);
  const role = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, $3, $4) returning id", [e, email, portee, droits])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, e, role]);
  return u;
};
const resp = await compte("resp@test", ZWALD, entS);
const preparer = await compte("prep@test", ZWALD, entS, tous.filter((d) => d !== "fiduciaire.gerer"));
const sansNets = await compte("nonets@test", ZWALD, entS, tous.filter((d) => d !== "partenaires.nets"));
const sesDossiers = await compte("siens@test", ZWALD, entS, tous, "mes_dossiers");
const respB = await compte("respb@test", B, entB);

const c = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Jane', 'Example') returning id", [entS])).id;
const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'EX-1', $2) returning id", [entS, c])).id;
const partenaire = async (nom) => (await un("insert into partenaires (entite_id, nom, contact) values ($1, $2, '{\"adresse\": \"1 Example Road\"}') returning id", [entS, nom])).id;
const p1 = await partenaire("Example Boats");
const p2 = await partenaire("Other Co");
const service = async (libelle, date, extra = {}) => (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place, statut) values ($1, $2, $3, $4, $5, 3000, $6, $7) returning id", [entS, d, "p" in extra ? extra.p : p1, libelle, date, extra.surPlace ?? true, extra.statut || "confirme"])).id;
const r1 = await service("Boat tour", "2026-11-10");
const r2 = await service("Transfer", "2026-11-20", { surPlace: false });
await service("December", "2026-12-01");
await service("Cancelled, no money", "2026-11-11", { statut: "annule" });
const r5 = await service("No provider", "2026-11-12", { p: null });
await db.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_recue_le) values ($1, $2, 300, 300, '2026-11-12')", [entS, r1]);
await db.query("insert into reservations_nets (entite_id, reservation_id, net_prevu, net_paye, paye_le) values ($1, $2, 2400, 2400, '2026-11-21')", [entS, r2]);
const emise = await comme(resp, "select emettre_facture_fiduciaire($1)", [r1]);
ok(emise.ok, "une facture de commission émise " + (emise.err || ""));

const lignes = async (u, e = entS, mois = "2026-11-01") => comme(u, "select fiduciaire_releve_lignes($1, $2) l", [e, mois]);
const l = await lignes(resp);
ok(l.ok, "le responsable lit les lignes du mois " + (l.err || ""));
const L = l.ok ? l.rows[0].l : [];
ok(L.length === 3 && !L.some((x) => x.libelle === "December" || x.libelle.startsWith("Cancelled")), "trois services de novembre : ni décembre ni l'annulé sans argent");
const x1 = L.find((x) => x.reservation_id === r1);
ok(x1 && x1.client === "J.E." && x1.dossier === "EX-1" && x1.commission_recue === 300 && x1.factures.length === 1 && x1.factures[0].montant === 300 && x1.versements === null, "dossier, initiales, commission et facture sur la ligne");
ok(L.find((x) => x.reservation_id === r5).cle === "", "le service sans prestataire est à part");
for (const [u, qui] of [[preparer, "préparer seul"], [sansNets, "sans les nets"], [sesDossiers, "ses dossiers seulement"], [respB, "une autre organisation"]]) {
  ok(!(await lignes(u)).ok, `refusé : ${qui}`);
}
const prep = (u, cle = p1, e = entS) => comme(u, "select preparer_releve_fiduciaire($1, $2, '2026-11-01') id", [e, cle]);
ok(!(await prep(resp)).ok, "case éteinte : préparer est refusé");
await db.query("update reglages set valeur = jsonb_set(valeur, '{fiduciaire,releves}', 'true') where entite_id = $1", [entS]);
ok(!(await prep(preparer)).ok && !(await prep(respB)).ok, "préparer : refusé sans les droits et à une autre organisation");
ok(!(await prep(resp, "")).ok && !(await prep(resp, p2)).ok, "préparer : refusé sans partenaire, et quand il n'y a rien");
const v1 = await prep(resp);
ok(v1.ok, "préparé " + (v1.err || ""));
const id1 = v1.ok ? v1.rows[0].id : null;
ok((await prep(resp)).rows?.[0].id === id1, "préparer à nouveau remplace la même version");
const voit = async (u) => (await comme(u, "select id from fiduciaire_releves")).rows?.length;
ok((await voit(resp)) === 1 && (await voit(preparer)) === 0 && (await voit(respB)) === 0 && (await voit(sesDossiers)) === 0, "la table ne se lit qu'avec les droits");
ok(!(await comme(resp, "update fiduciaire_releves set contenu = '{}'")).ok && !(await comme(resp, "delete from fiduciaire_releves")).ok, "aucune écriture directe");
const envoyer = (u, ids, date = "2026-11-30") => comme(u, "select envoyer_releves_fiduciaire($1::uuid[], $2::date) n", [ids, date]);
ok(!(await envoyer(preparer, [id1])).ok && !(await envoyer(respB, [id1])).ok, "envoyer : refusé sans les droits");
ok(!(await envoyer(resp, [id1], "2099-01-01")).ok, "envoyer : pas de date future");
await db.query("update reservations_nets set commission_recue = 310 where reservation_id = $1", [r1]);
ok(!(await envoyer(resp, [id1])).ok, "envoyer : refusé quand les chiffres ont changé depuis la préparation");
await prep(resp);
const e1 = await envoyer(resp, [id1]);
ok(e1.ok && e1.rows[0].n === 1, "envoyé " + (e1.err || ""));
ok((await prep(resp)).rows?.[0].id === id1, "sans changement, la version envoyée reste la dernière");
await db.query("update reservations_nets set commission_recue = 350 where reservation_id = $1", [r1]);
const v2 = await prep(resp);
ok(v2.ok && v2.rows[0].id !== id1, "après un changement, une version 2");
const contenu = async (id) => (await un("select version, contenu from fiduciaire_releves where id = $1", [id]));
ok((await contenu(id1)).contenu.lignes[0] && (await contenu(id1)).contenu.lignes.find((x) => x.reservation_id === r1).commission_recue === 310, "la version envoyée garde ses chiffres");
let fige = false;
try { await db.query("update fiduciaire_releves set contenu = '{}' where id = $1", [id1]); } catch { fige = true; }
ok(fige, "une version envoyée est figée, même pour le propriétaire de la table");
ok(!(await comme(resp, "select retirer_envoi_releve_fiduciaire($1)", [id1])).ok, "retirer l'envoi : refusé quand une version plus récente existe");
const id2 = v2.rows[0].id;
await envoyer(resp, [id2]);
ok((await comme(resp, "select retirer_envoi_releve_fiduciaire($1)", [id2])).ok, "retirer l'envoi de la dernière version");
// R405-02 : une version téléchargée (puis peut-être envoyée par e-mail) n'est plus réécrite par « préparer ».
const noter = (u, id) => comme(u, "select noter_telechargement_releve_fiduciaire($1)", [id]);
ok(!(await noter(preparer, id2)).ok && !(await noter(respB, id2)).ok, "R405-02 : noter un téléchargement demande les droits du relevé");
const n2 = await noter(resp, id2);
ok(n2.ok && (await un("select telecharge_le is not null t from fiduciaire_releves where id = $1", [id2])).t, `R405-02 : le téléchargement est noté ${n2.err || ""}`);
ok((await prep(resp)).rows?.[0].id === id2, "R405-02 : sans changement, la version téléchargée est rendue telle quelle");
await db.query("update reservations_nets set commission_recue = 370 where reservation_id = $1", [r1]);
const v3 = await prep(resp);
ok(v3.ok && v3.rows[0].id !== id2 && (await contenu(id2)).contenu.lignes.find((x) => x.reservation_id === r1).commission_recue === 350,
  `R405-02 : après un changement, une version 3 ; la version 2 téléchargée garde ses chiffres ${v3.err || ""}`);
// R405-01 : un service sans date est rangé au mois de sa première facture, sinon de son net payé, sinon de sa commission reçue.
const r7 = await service("Undated, net paid", null, { p: p2, surPlace: false });
await db.query("insert into reservations_nets (entite_id, reservation_id, net_prevu, net_paye, paye_le) values ($1, $2, 500, 500, '2026-11-05')", [entS, r7]);
const r8 = await service("Undated, commission", null, { p: p2 });
await db.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_recue_le) values ($1, $2, 40, 40, '2026-12-04')", [entS, r8]);
const nov = (await lignes(resp)).rows?.[0].l || [];
const dec = (await lignes(resp, entS, "2026-12-01")).rows?.[0].l || [];
ok(nov.some((x) => x.reservation_id === r7 && x.cle === p2) && !nov.some((x) => x.reservation_id === r8), "R405-01 : sans date ni facture, le service au net payé en novembre est sur le relevé de novembre de son partenaire");
ok(dec.some((x) => x.reservation_id === r8 && x.cle === p2), "R405-01 : sans date ni net payé, le mois de la commission reçue");
// La facture de r1 porte le jour de son émission ; sans date de service, r1 suit ce mois-là, même avec une commission reçue en novembre.
const moisFacture = (await un("select to_char(min(date_facture), 'YYYY-MM') m from fiduciaire_factures where reservation_id = $1", [r1])).m;
await db.query("update reservations_nets set commission_recue_le = '2026-10-15' where reservation_id = $1", [r1]);
await db.query("update reservations set date_service = null where id = $1", [r1]);
const parFacture = (await lignes(resp, entS, `${moisFacture}-01`)).rows[0].l.filter((x) => x.reservation_id === r1);
ok(parFacture.length === 1 && parFacture[0].factures.length === 1, `R405-01 : sans date, rangé au mois de sa première facture (${moisFacture})`);
await db.query("update reservations_nets set commission_recue_le = '2026-11-12' where reservation_id = $1", [r1]);
await db.query("update reservations set date_service = '2026-11-10' where id = $1", [r1]);
// Migration 222 : un versement partiel ne note que commission_partielle_le ; la ligne du relevé la porte, commission_recue_le reste la date du solde.
const r9 = await service("Partial commission", "2027-01-10", { p: p2 });
await db.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_partielle_le) values ($1, $2, 400, 200, '2027-01-12')", [entS, r9]);
const jan = ((await lignes(resp, entS, "2027-01-01")).rows?.[0].l || []).find((x) => x.reservation_id === r9);
ok(jan && jan.commission_recue_le === null && jan.commission_partielle_le === "2027-01-12" && Number(jan.commission_recue) === 200, "222 : la ligne du relevé porte la date du versement partiel et laisse la date du solde vide");
// Prestataire changé : l'ancien garde la facture sur son relevé.
await db.query("update reservations set partenaire_id = $2 where id = $1", [r1, p2]);
const apres = (await lignes(resp)).rows[0].l.filter((x) => x.reservation_id === r1);
ok(apres.length === 2 && apres.find((x) => x.cle === p1)?.origine === "autre" && apres.find((x) => x.cle === p2)?.factures.length === 0, "prestataire changé : une ligne chez chacun");
// Service supprimé mais facturé : rangé au mois de la facture.
await db.query("delete from reservations_nets where reservation_id = $1", [r1]);
await db.query("delete from reservations where id = $1", [r1]);
const supp = (await lignes(resp)).rows[0].l.filter((x) => x.reservation_id === r1);
ok(supp.length === 1 && supp[0].origine === "supprime" && supp[0].factures.length === 1, "service supprimé : ses factures restent");
ok((await un("select count(*)::int n from fiduciaire_factures")).n === 1, "les factures n'ont pas bougé");

// Retour : refusé tant qu'un relevé est marqué envoyé, puis tout disparaît.
let refuse = false;
try { await db.exec(lire("retour-207-releves-partenaires.sql")); } catch (e) { refuse = /marqués envoyés/.test(e.message); await db.exec("rollback"); }
ok(refuse, "retour refusé avec un relevé envoyé");
await db.exec("alter table fiduciaire_releves disable trigger figer; update fiduciaire_releves set envoye_le = null; alter table fiduciaire_releves enable trigger figer;");
horsEtatFinal("retour arrière et rejeu de la migration 207", 1);
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire("retour-207-releves-partenaires.sql"));
await db.exec(lire("retour-207-releves-partenaires.sql"));
ok((await un("select to_regclass('public.fiduciaire_releves') t")).t === null, "retour : table retirée, rejouable");

console.log("Un relevé préparé et téléchargé avant la 222 reste identique et son envoi se note (R446-01)");
{
  const M222 = "migration-222-fiduciaire-commission-partielle.sql";
  const a = new PGlite();
  await a.exec(harnais);
  await a.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  // Ordre de la production : 236, 222, 255, puis la 261 qui demande la 255.
  const M261 = "migration-261-comptabilite-reponses.sql";
  const M263 = "migration-263-cartes-argent.sql"; // demande la 255 et la 261
  const M270 = "migration-270-annulation-groupee.sql"; // demande la 263 (et la 271 la 270)
  const M271 = "migration-271-defaire-cartes.sql";
  const M285 = "migration-285-devises-justes.sql"; // complète les fonctions de la 222 en place
  const M300 = "migration-300-cartes-corrections.sql"; // 300 à 302 : les cartes de correction, elles demandent la 263
  const M301 = "migration-301-correction.sql";
  const M302 = "migration-302-fusion-carte.sql";
  const M255 = "migration-255-nets-suivi-banque.sql";
  // Les 320 et 321 demandent toutes les précédentes : elles n'entrent pas dans cette base à l'ordre d'avant elles.
  for (const f of migrations.filter((n) => ![M222, M255, M261, M263, M270, M271, M285, M300, M301, M302, ...AVEC_LISTES].includes(n))) await a.exec(lire(f));
  const q = async (sql, p = []) => (await a.query(sql, p)).rows[0];
  const e = (await q("select id from entites where slug = 'secret' and organisation_id = $1", [ZWALD])).id;
  await a.query("insert into reglages (entite_id, valeur) values ($1, $2) on conflict (entite_id) do update set valeur = excluded.valeur", [e, JSON.stringify({ fonctionnement: "excursions", devise: "EUR", emetteur: { nom: "Example Agency" }, fiduciaire: { disponible: true, actif: true, releves: true } })]);
  const root = (await q("insert into auth.users (email) values ('root@test') returning id")).id;
  await a.exec(`insert into profils (user_id, email, nom, super_admin, actif) values ('${root}', 'root@test', 'Root', true, true) on conflict (user_id) do update set super_admin = true, actif = true`);
  const commeRoot = async (sql, p = []) => { await a.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${root}', false);`); try { return { ok: true, rows: (await a.query(sql, p)).rows }; } catch (err) { return { ok: false, err: err.message }; } finally { await a.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); } };
  const cl = (await q("insert into clients (entite_id, prenom, nom) values ($1, 'Jane', 'Example') returning id", [e])).id;
  const dos = (await q("insert into dossiers (entite_id, ref, client_id) values ($1, 'EX-9', $2) returning id", [e, cl])).id;
  const pa = (await q("insert into partenaires (entite_id, nom, contact) values ($1, 'Example Boats', '{}') returning id", [e])).id;
  const res = (await q("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place) values ($1, $2, $3, 'Boat tour', '2026-11-10', 3000, true) returning id", [e, dos, pa])).id;
  await a.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_recue_le) values ($1, $2, 300, 300, '2026-11-12')", [e, res]);
  // Un service reçu en partie puis soldé AVANT la 222 : les deux dates sont notées, le relevé ne doit pas bouger non plus (R446-B01).
  const res2 = (await q("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place) values ($1, $2, $3, 'Sunset', '2026-11-14', 3000, true) returning id", [e, dos, pa])).id;
  await a.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_recue_le, commission_partielle_le) values ($1, $2, 300, 300, '2026-11-15', '2026-11-05')", [e, res2]);
  // Sans date de service et reçu en partie : hors de tout relevé avant la 222, sur celui de son versement après (R446-B04).
  const res3 = (await q("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place) values ($1, $2, $3, 'Undated', null, 3000, true) returning id", [e, dos, pa])).id;
  const prep = () => commeRoot("select preparer_releve_fiduciaire($1, $2, '2026-11-01') id", [e, pa]);
  const v = await prep();
  const id = v.ok ? v.rows[0].id : null;
  await commeRoot("select noter_telechargement_releve_fiduciaire($1)", [id]);
  await a.exec(lire(M222));
  await a.exec(lire(M255));
  await a.exec(lire(M261));
  await a.exec(lire(M263));
  for (const f of [M270, M271, M285, M300, M301, M302].filter((x) => migrations.includes(x))) await a.exec(lire(f));
  // La comparaison d'envoyer_releves_fiduciaire, lue directement (fonction interne : jouée par le propriétaire, au nom de la personne).
  await a.exec(`select set_config('request.jwt.claim.sub', '${root}', false)`);
  const memes = (await q("select (contenu -> 'lignes') = fiduciaire_releve_partenaire(entite_id, partenaire_cle, mois) m from fiduciaire_releves where id = $1", [id])).m;
  await a.exec("select set_config('request.jwt.claim.sub', '', false)");
  ok(v.ok && memes === true, "après la 222 et la 255, les lignes du jour sont exactement celles de la version téléchargée");
  ok((await prep()).rows?.[0].id === id, "préparer à nouveau ne fait pas de version 2");
  const envoi = await commeRoot("select envoyer_releves_fiduciaire($1::uuid[], '2026-11-30') n", [[id]]);
  ok(envoi.ok && envoi.rows[0].n === 1, `et son envoi se note ${envoi.err || ""}`);
  await a.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_partielle_le) values ($1, $2, 400, 200, '2026-11-18')", [e, res3]);
  // Solde daté avant le versement partiel : la ligne porte les deux dates, la facture et le relevé prennent la plus tardive (R446-B02).
  await a.query("update reservations_nets set commission_partielle_le = '2026-11-20' where reservation_id = $1", [res2]);
  await a.exec(`select set_config('request.jwt.claim.sub', '${root}', false)`);
  const lignesApres = (await q("select fiduciaire_releve_lignes($1, '2026-11-01') l", [e])).l;
  await a.exec("select set_config('request.jwt.claim.sub', '', false)");
  ok(lignesApres.some((x) => x.reservation_id === res3), "R446-B04 : sans date de service, le versement partiel range le service dans son mois");
  const l2 = lignesApres.find((x) => x.reservation_id === res2);
  ok(l2?.commission_partielle_le === "2026-11-20" && l2?.commission_recue_le === "2026-11-15", "R446-B02 : solde daté avant le partiel, la ligne porte les deux dates");
  const c2 = (await q("select date_cible::text d from fiduciaire_cible($1)", [res2])).d;
  ok(c2 === "2026-11-20", `R446-B02 : la facture prend la plus tardive (${c2})`);
}

console.log(echecs ? `${echecs} échec(s)` : "verif-releves-fiduciaire : tout est bon");
process.exit(echecs ? 1 : 0);
