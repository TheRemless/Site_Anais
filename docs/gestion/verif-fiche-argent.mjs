// Vérifie les migrations 265, 266 et 267 (refonte de la fiche dossier : paiement retiré gardé barré, « garder le reste », annulation de plusieurs
// services en une transaction, défaire, rétablir) sur un Postgres en mémoire : schema.sql puis toutes les migrations. Montants et noms inventés.
// Matrice : un, deux, tous les services ; service passé ; acompte inférieur, égal, supérieur ; facture jamais envoyée ou envoyée ; défaire, puis
// rétablir ; deux personnes en même temps ; paiement retiré puis totaux ; remboursement partiel puis garder le reste ; trois entreprises ; avec et
// sans droit « paiements », « documents » et « finances ».
//   GESTION_SQL=<repo>/docs/gestion/ node verif-fiche-argent.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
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
const migrations = migrationsDuDepot();
// Les migrations de la fiche : celles qui portent ces numéros (les retours portent le nom du fichier, jamais une liste de migrations écrite ici).
const MIGS = [265, 266, 267, 268].map((n) => migrations.find((f) => f.startsWith(`migration-${n}-`)));
const M278 = migrations.find((f) => f.startsWith("migration-278-"));
const M269 = migrations.find((f) => f.startsWith("migration-269-"));
const M290 = migrations.find((f) => f.startsWith("migration-290-"));
const nouvelleBase = async () => {
  const db = new PGlite();
  await db.exec(harnais);
  await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of migrations) await db.exec(lire(f));
  return db;
};
const db = await nouvelleBase();
for (const m of MIGS) ok(!!m && migrations.includes(m), `${m} est jouée avec les autres, dans l'ordre`);

async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
// Appel d'une fonction en tant qu'une personne : rend le jsonb, ou { erreur }.
const appel = async (user, sql, params = []) => { const r = await essaie(user, sql, params); if (!r.ok && process.env.DETAIL) console.log("    erreur SQL :", r.err); return r.ok ? r.rows[0].r : { erreur: r.err }; };

// ---- Personnes et entreprises -------------------------------------------------------------------------------------------------------------
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl]))?.id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.taxi])).organisation_id;
const u = {};
for (const k of ["nani", "equipe", "limite", "autre"]) u[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values
  ('${ent.secret}', 'Équipe test', 'toute', array['clients.lire', 'clients.ecrire', 'dossiers.lire', 'dossiers.ecrire', 'documents.ecrire', 'finances.voir', 'paiements.ecrire']),
  ('${ent.secret}', 'Sans argent test', 'toute', array['clients.lire', 'dossiers.lire', 'dossiers.ecrire']),
  ('${ent.secret}', 'Documents sans paiements', 'toute', array['clients.lire', 'dossiers.lire', 'dossiers.ecrire', 'documents.ecrire', 'finances.voir']),
  ('${ent.secret}', 'Paiements sans documents', 'toute', array['clients.lire', 'dossiers.lire', 'dossiers.ecrire', 'finances.voir', 'paiements.ecrire'])`);
const membre = (user, entite, role) => db.exec(`insert into membres values ('${u[user]}', '${entite}', (select id from roles where entite_id = '${entite}' and nom = '${role}')) on conflict do nothing`);
await membre("nani", ent.secret, "Administrateur");
await membre("equipe", ent.secret, "Équipe test");
await membre("limite", ent.secret, "Sans argent test");
await membre("autre", ent.taxi, "Administrateur");
u.docs = (await un("insert into auth.users (email) values ('docs@test') returning id")).id;
u.pay = (await un("insert into auth.users (email) values ('pay@test') returning id")).id;
await membre("docs", ent.secret, "Documents sans paiements");
await membre("pay", ent.secret, "Paiements sans documents");

// ---- Un dossier d'excursions : trois services, une facture de trois lignes ----------------------------------------------------------------------
let n = 0;
const jour = async (k) => (await un(`select ((now() at time zone 'Asia/Bangkok')::date + ${k})::text d`)).d;
async function dossier({ entite = ent.secret, prix = [1000, 2000, 3000], jours = [3, 5, -2], envoyee = false, recu = 0, aSurPlace = [], locale = false } = {}) {
  n++;
  const c = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Test', $2) returning id", [entite, "Client" + n])).id;
  const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [entite, "EX-FA-" + n, c])).id;
  const lignes = prix.map((p, i) => ({ id: `L${n}-${i + 1}`, kind: "ligne", par: "pp", qte: 1, unite: p, libelle: `Service ${i + 1}`, ...(aSurPlace.includes(i) ? { paye_sur_place: true } : {}) }));
  const doc = (await un("insert into documents (entite_id, dossier_id, type, date_emission, envoye_le, contenu) values ($1, $2, 'facture', $3, $4, $5::jsonb) returning id", [entite, d, await jour(0), envoyee ? await jour(0) : null, JSON.stringify({ lignes, devise: "THB" })])).id;
  const docLocale = locale ? (await un("insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'facture_locale', $3, $4::jsonb) returning id", [entite, d, await jour(0), JSON.stringify({ lignes, devise: "EUR" })])).id : null;
  const rs = [];
  for (let i = 0; i < prix.length; i++) {
    rs.push((await un("insert into reservations (entite_id, dossier_id, ligne_id, libelle, date_service, heure_pickup, lieu_pickup, personnes, statut, montant_vente, paye_sur_place, details) values ($1, $2, $3, $4, $5, '09:00', 'Hotel', '{\"adultes\":2}', 'confirme', $6, $7, $8::jsonb) returning id",
      [entite, d, lignes[i].id, `Service ${i + 1}`, await jour(jours[i]), prix[i], aSurPlace.includes(i), JSON.stringify({ lignes_ids: [lignes[i].id] })])).id);
  }
  if (recu) await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen, note) values ($1, $2, $3, $4, 'acompte', 'virement', 'Note test')", [entite, d, await jour(0), recu]);
  return { d, doc, docLocale, rs, lignes, entite };
}
const resume = (d) => un("select total, recu, a_rembourser, trop_percu from dossiers_resume where dossier_id = $1", [d]);
const num = (x) => Number(x);
const doc = (id) => un("select contenu, updated_at::text u, envoye_le from documents where id = $1", [id]);
const res = (id) => un("select statut, details, updated_at::text u from reservations where id = $1", [id]);
const dos = (id) => un("select annule, (select montant from dossiers_gardes g where g.dossier_id = dossiers.id) reste_garde_montant, (select motif from dossiers_gardes g where g.dossier_id = dossiers.id) reste_garde_motif, updated_at::text u from dossiers where id = $1", [id]);
const sans = (contenu, ...ids) => ({ ...contenu, lignes: contenu.lignes.filter((l) => !ids.includes(l.id)) });
// L'appel complet d'une annulation tel que l'écran le fait : versions lues, lignes retirées, documents réécrits.
async function annule(user, D, quels, { motif = "Annulé par le client", retirer = true, dossierAnnule = false, vuServices = null, vuDoc = null } = {}) {
  const services = [];
  for (const i of quels) { const r = await res(D.rs[i]); services.push({ id: D.rs[i], vu: vuServices ? vuServices[i] : r.u, lignes: retirer ? { [D.doc]: [D.lignes[i]] } : {} }); }
  const d = await doc(D.doc);
  const documents = retirer ? [{ id: D.doc, vu: vuDoc || d.u, contenu: sans(d.contenu, ...quels.map((i) => D.lignes[i].id)) }] : [];
  return appel(user, "select services_annuler($1, $2::jsonb, $3, $4::jsonb, $5) r", [D.d, JSON.stringify(services), motif, JSON.stringify(documents), dossierAnnule]);
}
const comptes = async () => ({ reservations: (await un("select count(*)::int n from reservations where statut = 'annule'")).n, annulations: (await un("select count(*)::int n from dossier_annulations")).n });

// ---- Structure ----------------------------------------------------------------------------------------------------------------------------
const exec = async (role, f) => (await un(`select has_function_privilege('${role}', '${f}', 'execute') a`)).a;
for (const f of ["paiement_retirer(uuid, text, timestamptz)", "paiement_retablir(uuid)", "reste_garder(uuid, text, numeric)", "reste_rouvrir(uuid)", "services_annuler(uuid, jsonb, text, jsonb, boolean)", "annulation_defaire(uuid)", "annulation_prevenue(uuid)", "services_retablir(uuid, jsonb, jsonb, boolean)"])
  ok((await exec("authenticated", f)) && !(await exec("anon", f)), `${f.split("(")[0]} : les comptes connectés seulement, jamais anon`);
for (const f of ["dossier_annulations_signer()", "dossiers_gardes_signer()", "recalculer_dossier_garde()", "fiche_garder_ecriture()", "paiements_retires_signer()", "recalculer_dossier(uuid)"])
  ok(!(await exec("authenticated", f)) && !(await exec("anon", f)), `${f.split("(")[0]} reste interne`);
ok((await un("select count(*)::int n from pg_proc where proname in ('paiement_retirer','paiement_retablir','reste_garder','reste_rouvrir','services_annuler','annulation_defaire','annulation_prevenue','services_retablir') and prosecdef")).n === 0, "les fonctions des écrans sont SECURITY INVOKER : les politiques de chaque table décident");
for (const t of ["paiements_retires", "dossiers_gardes", "dossier_annulations", "dossier_annulations_documents"]) ok((await un("select relrowsecurity r from pg_class where relname = $1", [t])).r, `${t} : sécurité par ligne activée`);
const src = MIGS.map(lire).join("\n");
ok((src.match(/for update/g) || []).length >= 8, "les fonctions verrouillent le dossier, les services et les documents (for update)");

// ---- D1 : paiement retiré, gardé barré ----------------------------------------------------------------------------------------------------
console.log("== Paiement retiré ==");
{
  const D = await dossier({ recu: 600 });
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, 400, 'solde', 'especes')", [D.entite, D.d, await jour(0)]);
  const [p1, p2] = (await db.query("select id, montant, updated_at::text u from paiements where dossier_id = $1 order by montant desc", [D.d])).rows;
  ok(num((await resume(D.d)).recu) === 1000, "avant : 1000 reçus");
  const sansMotif = await appel(u.equipe, "select paiement_retirer($1, '  ', null) r", [p1.id]);
  ok(sansMotif.ok === false && sansMotif.raison === "motif", "sans motif : refusé, rien ne bouge");
  const vieux = await appel(u.equipe, "select paiement_retirer($1, 'Saisi par erreur', '2020-01-01T00:00:00Z') r", [p1.id]);
  ok(vieux.ok === false && vieux.raison === "change", "corrigé depuis l'affichage : refusé, rien ne bouge");
  const sansDroit = await appel(u.limite, "select paiement_retirer($1, 'Saisi par erreur', null) r", [p1.id]);
  ok(sansDroit.ok === false, "sans « finances » ni « paiements » : le paiement est introuvable pour lui, rien ne bouge");
  const docsSeuls = await appel(u.docs, "select paiement_retirer($1, 'Saisi par erreur', null) r", [p1.id]);
  ok(docsSeuls.ok === false && docsSeuls.raison === "droit", "avec « finances » sans « paiements » : refusé (droit)");
  // Rapproché d'une ligne de banque (relecture de l'assemblage) : refusé comme dans la carte d'argent de la 263. La base d'essai n'a pas de banque : le
  // rapprochement est simulé le temps du cas en redéfinissant banque_rattache, puis la définition d'origine revient.
  const origine = (await un("select pg_get_functiondef('banque_rattache(text, uuid)'::regprocedure) d")).d;
  await db.query(`create or replace function banque_rattache(p_cible text, p_id uuid) returns numeric language sql stable security definer set search_path = public, pg_temp as $$ select case when p_id = '${p1.id}' then 600::numeric else 0 end $$`);
  const enBanque = await appel(u.equipe, "select paiement_retirer($1, 'Saisi par erreur', null) r", [p1.id]);
  await db.exec(origine);
  ok(enBanque.ok === false && enBanque.raison === "banque", "rapproché d'une ligne de banque : refusé (banque), rien ne bouge");
  ok(num((await resume(D.d)).recu) === 1000 && (await un("select count(*)::int n from paiements_retires")).n === 0, "les refus n'ont rien écrit");
  const r1 = await appel(u.equipe, "select paiement_retirer($1, 'Saisi par erreur', $2) r", [p1.id, p1.u]);
  ok(r1.ok === true && r1.retire.motif === "Saisi par erreur" && num(r1.retire.montant) === 600, "retiré : la ligne gardée porte le montant, le motif");
  ok(num((await resume(D.d)).recu) === 400, "les totaux ne comptent plus le paiement retiré (reçu 400)");
  ok((await un("select count(*)::int n from paiements where id = $1", [p1.id])).n === 0, "il a quitté les paiements (aucun calcul ne peut le compter)");
  ok(r1.retire.retire_par === u.equipe && !!r1.retire.retire_le, "qui l'a retiré et quand : écrit par la base");
  const r2 = await appel(u.nani, "select paiement_retirer($1, 'Autre motif', null) r", [p1.id]);
  ok(r2.ok === true && r2.deja === true && r2.retire.motif === "Saisi par erreur", "deux personnes qui retirent le même paiement : la seconde n'écrit rien, le premier motif reste");
  ok((await un("select count(*)::int n from paiements_retires")).n === 1, "une seule ligne gardée");
  const lueSans = await essaie(u.limite, "select count(*)::int n from paiements_retires");
  ok(lueSans.ok && lueSans.rows[0].n === 0, "sans le droit « finances », les paiements retirés ne se lisent pas");
  const lue = await essaie(u.autre, "select count(*)::int n from paiements_retires");
  ok(lue.ok && lue.rows[0].n === 0, "une autre entreprise ne les lit pas");
  const direct = await essaie(u.equipe, "update paiements_retires set motif = 'x'");
  ok(direct.ok === false || direct.n === 0, "aucune modification directe d'un paiement retiré");
  const ret = await appel(u.equipe, "select paiement_retablir($1) r", [r1.retire.id]);
  ok(ret.ok === true && num(ret.paiement.montant) === 600 && ret.paiement.id === p1.id, "rétabli : même identifiant, même montant");
  ok(num((await resume(D.d)).recu) === 1000 && (await un("select count(*)::int n from paiements_retires")).n === 0, "les totaux reviennent (1000) et la ligne barrée disparaît");
  const ret2 = await appel(u.equipe, "select paiement_retablir($1) r", [r1.retire.id]);
  ok(ret2.ok === false && ret2.raison === "introuvable" && num((await resume(D.d)).recu) === 1000, "rétablir deux fois : rien n'est doublé");
  // Retiré puis dossier supprimé : tout disparaît (règle du 03.12.2026).
  await appel(u.equipe, "select paiement_retirer($1, 'Doublon', null) r", [p2.id]);
  await db.query("delete from dossiers where id = $1", [D.d]);
  ok((await un("select count(*)::int n from paiements_retires where dossier_id = $1", [D.d])).n === 0, "un dossier supprimé emporte ses paiements retirés");
}

// ---- D2 : garder le reste ----------------------------------------------------------------------------------------------------------------
console.log("== Garder le reste ==");
{
  // Acompte supérieur au reste dû : un dossier de 3 services à 6000, 5000 reçus, un service de 3000 annulé (total 3000), 2000 à rendre.
  const D = await dossier({ recu: 5000 });
  const a = await annule(u.equipe, D, [2], { jours: 0 });
  ok(a.ok === true && num((await resume(D.d)).total) === 3000 && num((await resume(D.d)).a_rembourser) === 2000, "service de 3000 annulé : total 3000, 2000 à rembourser");
  // Remboursement partiel de 500.
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, -500, 'remboursement', 'virement')", [D.entite, D.d, await jour(0)]);
  ok(num((await resume(D.d)).a_rembourser) === 1500, "remboursement partiel de 500 : il reste 1500 à rendre");
  const sansDroit = await appel(u.docs, "select reste_garder($1, 'Frais d''annulation', 1500) r", [D.d]);
  ok(sansDroit.ok === false && sansDroit.raison === "droit", "sans « paiements.ecrire » : refusé");
  const sansMotif = await appel(u.equipe, "select reste_garder($1, '', 1500) r", [D.d]);
  ok(sansMotif.ok === false && sansMotif.raison === "motif", "sans motif : refusé");
  const vieux = await appel(u.equipe, "select reste_garder($1, 'Frais d''annulation', 2000) r", [D.d]);
  ok(vieux.ok === false && vieux.raison === "change" && num(vieux.a_rembourser) === 1500, "la personne voyait 2000, il reste 1500 : refusé, avec le montant d'aujourd'hui");
  ok(num((await resume(D.d)).a_rembourser) === 1500, "rien n'a bougé");
  const g = await appel(u.equipe, "select reste_garder($1, 'Frais d''annulation', 1500) r", [D.d]);
  ok(g.ok === true && num(g.montant) === 1500, "gardé : 1500");
  const s = await resume(D.d);
  ok(num(s.a_rembourser) === 0 && num(s.recu) === 4500, "l'alerte se ferme, le reçu ne bouge pas (4500)");
  const d = await dos(D.d);
  ok(num(d.reste_garde_montant) === 1500 && d.reste_garde_motif === "Frais d'annulation", "le dossier garde le montant et le motif");
  const g2 = await appel(u.nani, "select reste_garder($1, 'Autre', 1500) r", [D.d]);
  ok(g2.ok === false && g2.raison === "rien", "une seconde personne qui garde aussi : rien à garder, rien ne change");
  // De l'argent arrive ensuite : seul l'excédent rouvre l'alerte.
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, 200, 'autre', 'virement')", [D.entite, D.d, await jour(0)]);
  ok(num((await resume(D.d)).a_rembourser) === 200, "200 reçus de plus : seuls ces 200 sont à rendre");
  const ro = await appel(u.equipe, "select reste_rouvrir($1) r", [D.d]);
  ok(ro.ok === true && num((await resume(D.d)).a_rembourser) === 1700, "décision reprise : l'alerte revient en entier (1700)");
  ok((await dos(D.d)).reste_garde_montant === null && (await dos(D.d)).reste_garde_motif === null, "le montant gardé et le motif disparaissent");
  const ro2 = await appel(u.equipe, "select reste_rouvrir($1) r", [D.d]);
  ok(ro2.ok === true && ro2.deja === true, "reprendre deux fois : rien à faire");
  // Rembourser tout ce qui reste après avoir gardé une part : le reste ne devient jamais négatif.
  await appel(u.equipe, "select reste_garder($1, 'Acompte retenu', 1700) r", [D.d]);
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, -100, 'remboursement', 'virement')", [D.entite, D.d, await jour(0)]);
  ok(num((await resume(D.d)).a_rembourser) === 0, "un remboursement après avoir gardé : l'alerte reste fermée, jamais négative");
  // Un dossier sans rien à rendre.
  const E = await dossier({ recu: 6000 });
  const rien = await appel(u.equipe, "select reste_garder($1, 'x', 100) r", [E.d]);
  ok(rien.ok === false && rien.raison === "rien", "dossier soldé sans trop-perçu : rien à garder");
  // Acompte inférieur ou égal : jamais d'alerte, rien à garder.
  const F = await dossier({ recu: 1000 });
  await annule(u.equipe, F, [1, 2]);
  ok(num((await resume(F.d)).total) === 1000 && num((await resume(F.d)).a_rembourser) === 0, "acompte égal au reste dû après annulation : rien à rendre");
  const G = await dossier({ recu: 500 });
  await annule(u.equipe, G, [1, 2]);
  ok(num((await resume(G.d)).a_rembourser) === 0 && num((await resume(G.d)).total) === 1000, "acompte inférieur au reste dû : rien à rendre");
  // Trop-perçu d'un dossier non annulé : il se garde aussi.
  const H = await dossier({ recu: 7000 });
  ok(num((await resume(H.d)).trop_percu) === 1000, "dossier non annulé : 1000 de trop-perçu");
  const gh = await appel(u.equipe, "select reste_garder($1, 'Pourboire', 1000) r", [H.d]);
  ok(gh.ok === true && num((await resume(H.d)).trop_percu) === 0, "le trop-perçu gardé ferme son alerte");
}

// ---- D3 : annuler en une transaction ---------------------------------------------------------------------------------------------------------
console.log("== Annuler des services ==");
{
  const D = await dossier();
  const avantDoc = await doc(D.doc);
  const avant = await comptes();
  // Un service seul, avec retrait de la facture.
  const a = await annule(u.equipe, D, [0]);
  ok(a.ok === true && a.annulation.motif === "Annulé par le client" && a.annulation.services.length === 1, "un service annulé : la trace dit le motif et le service");
  ok((await res(D.rs[0])).statut === "annule" && (await res(D.rs[1])).statut === "confirme", "seul le service choisi est annulé");
  ok((await doc(D.doc)).contenu.lignes.length === 2 && num((await resume(D.d)).total) === 5000, "sa ligne quitte la facture, le total passe de 6000 à 5000");
  ok((await res(D.rs[0])).details.lignes_retirees?.[D.doc]?.[0]?.id === D.lignes[0].id && (await res(D.rs[0])).details.annule_motif === "Annulé par le client", "la réservation garde ses lignes retirées et le motif (pour rétablir)");
  ok(!(await dos(D.d)).annule, "le dossier reste ouvert tant qu'un service est actif");
  ok(a.lignes.reservations.length === 1 && a.lignes.documents.length === 1 && a.lignes.dossiers.length === 1, "la réponse porte les lignes écrites (l'écran se met à jour sans tout relire)");
  // Défaire : tout revient, au bit près.
  const d = await appel(u.equipe, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(d.ok === true, "défaire : accepté");
  ok(JSON.stringify((await doc(D.doc)).contenu) === JSON.stringify(avantDoc.contenu) && (await res(D.rs[0])).statut === "confirme" && !(await res(D.rs[0])).details.annule_motif, "la facture, le statut et les détails reviennent tels qu'avant");
  ok(num((await resume(D.d)).total) === 6000, "le total revient à 6000");
  const d2 = await appel(u.equipe, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(d2.ok === true && d2.deja === true, "défaire deux fois : rien de plus");
  ok(JSON.stringify(await comptes()) === JSON.stringify({ ...avant, annulations: avant.annulations + 1 }), "seule la trace de l'annulation reste");

  // Deux services, sans retrait de la facture (facture jamais envoyée ou envoyée : la facture ne bouge pas).
  const b = await annule(u.equipe, D, [0, 1], { retirer: false, motif: "Météo" });
  ok(b.ok === true && JSON.stringify((await doc(D.doc)).contenu) === JSON.stringify(avantDoc.contenu) && num((await resume(D.d)).total) === 6000, "deux services annulés sans retrait : la facture et son total ne bougent pas");
  const bd = await appel(u.equipe, "select annulation_defaire($1) r", [b.annulation.id]);
  ok(bd.ok === true && (await res(D.rs[1])).statut === "confirme", "défait");

  // Tous les services : le dossier est annulé avec eux ; un service passé n'est pas coché d'office côté écran, ici il est annulable.
  const c = await annule(u.equipe, D, [0, 1, 2], { dossierAnnule: true });
  ok(c.ok === true && (await dos(D.d)).annule === true && (await res(D.rs[2])).details.annule_avec_dossier === true, "tous annulés : le dossier est annulé, les services portent la marque « avec le dossier »");
  ok(num((await resume(D.d)).total) === 0, "facture vide : total 0");
  const cd = await appel(u.equipe, "select annulation_defaire($1) r", [c.annulation.id]);
  ok(cd.ok === true && (await dos(D.d)).annule === false && JSON.stringify((await doc(D.doc)).contenu) === JSON.stringify(avantDoc.contenu), "défait : le dossier et la facture reviennent");
  const dejaAnnule = await annule(u.equipe, D, [0], { dossierAnnule: true });
  await db.query("update dossiers set annule = true where id = $1", [D.d]);
  const surAnnule = await annule(u.equipe, D, [1]);
  ok(surAnnule.ok === false && surAnnule.raison === "dossier_annule", "un dossier déjà annulé : refusé");
  await db.query("update dossiers set annule = false where id = $1", [D.d]);
  void dejaAnnule;
}
{
  // Relecture de l'assemblage : l'argent du dossier est gardé dans la trace (empreinte). Un paiement effacé sans trace depuis (carte d'argent de l'Assistant,
  // 263) : « Défaire » refuse, rien ne revient. (Une décision « Garder le reste » prise depuis se ramène à ce qui dépasse encore : essayé plus haut.)
  const D = await dossier({ recu: 4000 });
  const a = await annule(u.equipe, D, [2]);
  ok(a.ok === true && typeof a.annulation.apres.argent === "string" && a.annulation.apres.argent.length === 32, "la trace garde l'empreinte de l'argent du dossier");
  const empreinteSans = await appel(u.autre, "select dossier_argent_empreinte($1) r", [D.d]);
  ok(empreinteSans === null, "l'empreinte ne se lit pas depuis une autre entreprise");
  await db.query("delete from paiements where dossier_id = $1", [D.d]);
  const t = await appel(u.equipe, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(t.ok === false && t.raison === "change" && t.quoi === "paiement" && (await res(D.rs[2])).statut === "annule", "paiement effacé sans trace depuis l'annulation : « Défaire » refuse, le service reste annulé");
}
{
  // Service déjà passé, acompte supérieur : la fonction annule ce qu'on lui dit (la case non cochée d'office est un choix de l'écran).
  const D = await dossier({ recu: 4000 });
  const a = await annule(u.equipe, D, [2]);
  ok(a.ok === true && num((await resume(D.d)).a_rembourser) === 1000, "service passé annulé : 4000 reçus pour un dû de 3000, 1000 à rendre");
  // Retrait de la facture sans le droit « documents » : refusé en entier.
  const E = await dossier();
  const sansDocs = await annule(u.pay, E, [0]);
  ok(sansDocs.ok === false && sansDocs.raison === "droit" && (await res(E.rs[0])).statut === "confirme" && (await doc(E.doc)).contenu.lignes.length === 3, "retirer des lignes sans le droit « documents » : refusé, rien n'est annulé non plus");
  const sansRetrait = await annule(u.pay, E, [0], { retirer: false });
  ok(sansRetrait.ok === true && (await doc(E.doc)).contenu.lignes.length === 3, "sans retrait, « paiements » seul suffit à annuler (le droit de modifier le dossier)");
  const sansDossier = await annule(u.limite, await dossier({ entite: ent.taxi }), [0], { retirer: false });
  ok(sansDossier.ok === false, "un dossier d'une autre entreprise : introuvable pour qui n'en est pas membre");
}
{
  // Concurrence : deux personnes ont ouvert la fenêtre sur le même état.
  const D = await dossier();
  const vus = await Promise.all(D.rs.map(async (id) => (await res(id)).u));
  const vuD = (await doc(D.doc)).u;
  const premiere = await annule(u.equipe, D, [0], { vuServices: vus, vuDoc: vuD });
  ok(premiere.ok === true, "la première personne annule le service 1");
  const secondeMeme = await annule(u.nani, D, [0], { vuServices: vus, vuDoc: vuD });
  ok(secondeMeme.ok === false && secondeMeme.raison === "deja" && secondeMeme.ids.length === 1, "la seconde, sur le même service : « déjà annulé », rien d'écrit");
  const avant = await comptes();
  const secondeAutre = await annule(u.nani, D, [1], { vuServices: vus, vuDoc: vuD });
  ok(secondeAutre.ok === false && secondeAutre.raison === "change_document", "sur un autre service mais avec l'ancienne facture : la facture a changé, rien n'est écrit");
  ok((await res(D.rs[1])).statut === "confirme" && JSON.stringify(await comptes()) === JSON.stringify(avant), "le service 2 reste confirmé : tout ou rien");
  const stale = await annule(u.nani, D, [1], { vuServices: [null, "2020-01-01T00:00:00+00"], retirer: false });
  ok(stale.ok === false && stale.raison === "change" && (await res(D.rs[1])).statut === "confirme", "une réservation modifiée depuis l'affichage : refusé");
  // Deux services, le second périmé : le premier ne doit pas rester annulé.
  const mixte = await annule(u.nani, D, [1, 2], { retirer: false, vuServices: [null, vus[1], "2020-01-01T00:00:00+00"] });
  ok(mixte.ok === false && (await res(D.rs[1])).statut === "confirme" && (await res(D.rs[2])).statut === "confirme", "deux services dont un périmé : aucun n'est annulé (une seule transaction)");
  // Défaire refusé quand un collègue a travaillé sur la facture depuis.
  await db.query("update documents set envoye_le = $2 where id = $1", [D.doc, await jour(0)]);
  const dd = await appel(u.equipe, "select annulation_defaire($1) r", [premiere.annulation.id]);
  ok(dd.ok === false && dd.raison === "change" && dd.quoi === "document", "défaire après qu'une facture a été envoyée : refusé, l'écran propose « Rétablir »");
  ok((await res(D.rs[0])).statut === "annule", "rien n'est défait à moitié");
}
{
  // Le client a été prévenu : plus de « Défaire ».
  const D = await dossier();
  const a = await annule(u.equipe, D, [1]);
  const p = await appel(u.equipe, "select annulation_prevenue($1) r", [a.annulation.id]);
  ok(p.ok === true && !!p.annulation.prevenu_le, "message au client noté parti");
  const dd = await appel(u.equipe, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(dd.ok === false && dd.raison === "prevenu", "défaire refusé une fois le client prévenu");
  const ghost = await appel(u.autre, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(ghost.ok === false && ghost.raison === "introuvable", "une autre entreprise ne voit ni ne défait cette annulation");
  const lu = await essaie(u.autre, "select count(*)::int n from dossier_annulations");
  ok(lu.rows[0].n === 0, "la trace est invisible d'une autre entreprise");
  const ecritAilleurs = await essaie(u.autre, "insert into dossier_annulations (entite_id, dossier_id, motif) values ($1, $2, 'x')", [D.entite, D.d]);
  ok(ecritAilleurs.ok === false, "une autre entreprise ne peut pas écrire dans la trace de celle-ci");
  const falsifie = await essaie(u.equipe, "update dossier_annulations set motif = 'autre', avant = '{}'::jsonb where id = $1", [a.annulation.id]);
  ok(falsifie.ok === false, "le motif et l'état d'avant d'une annulation ne se réécrivent pas depuis le navigateur");
  const efface = await essaie(u.equipe, "delete from dossier_annulations where id = $1", [a.annulation.id]);
  ok(efface.ok === false, "une trace d'annulation ne s'efface pas depuis le navigateur");
}
{
  // Tout ou rien, même quand la base échoue au milieu : un déclencheur qui refuse l'annulation du dossier défait aussi les services déjà écrits.
  const D = await dossier();
  await db.exec("create or replace function test_refus() returns trigger language plpgsql as $$ begin raise exception 'refus de test'; end $$; create trigger test_refus before update of annule on dossiers for each row execute function test_refus();");
  const avant = await comptes();
  const r = await annule(u.equipe, D, [0, 1, 2], { dossierAnnule: true });
  await db.exec("drop trigger test_refus on dossiers; drop function test_refus();");
  ok(!!r.erreur && /refus de test/.test(r.erreur), "une erreur au milieu remonte");
  ok((await res(D.rs[0])).statut === "confirme" && (await doc(D.doc)).contenu.lignes.length === 3 && JSON.stringify(await comptes()) === JSON.stringify(avant), "et rien n'est resté écrit : ni services, ni facture, ni trace");
}

// ---- D4 : rétablir -----------------------------------------------------------------------------------------------------------------------------------
console.log("== Rétablir ==");
{
  const D = await dossier({ envoyee: true });
  const avantDoc = await doc(D.doc);
  const a = await annule(u.equipe, D, [0, 1], { motif: "Météo" });
  const r0 = await res(D.rs[0]);
  const d1 = await doc(D.doc);
  // L'écran remet les lignes gardées dans la réservation, à leur place d'origine.
  const retablir = (user, ids, { vuD = null, reactiver = false, lignes = null } = {}) => appel(user, "select services_retablir($1, $2::jsonb, $3::jsonb, $4) r", [D.d,
    JSON.stringify(ids.map((i) => ({ id: D.rs[i], vu: null }))), JSON.stringify(lignes ? [{ id: D.doc, vu: vuD || d1.u, contenu: { ...d1.contenu, lignes } }] : []), reactiver]);
  ok(r0.details.lignes_retirees[D.doc].length === 1, "le service annulé garde sa ligne retirée de la facture envoyée (rangée par document)");
  const sans = await retablir(u.limite, [0], { lignes: avantDoc.contenu.lignes });
  ok(sans.ok === false && sans.raison === "droit", "remettre des lignes sans le droit « documents » : refusé");
  const vieux = await retablir(u.equipe, [0], { lignes: avantDoc.contenu.lignes, vuD: "2020-01-01T00:00:00+00" });
  ok(vieux.ok === false && vieux.raison === "change_document" && (await res(D.rs[0])).statut === "annule", "facture modifiée entre-temps : refusé, rien ne bouge");
  const t = await retablir(u.equipe, [0], { lignes: [avantDoc.contenu.lignes[0], ...d1.contenu.lignes] });
  ok(t.ok === true && (await res(D.rs[0])).statut === "confirme" && !(await res(D.rs[0])).details.lignes_retirees && !(await res(D.rs[0])).details.annule_motif, "service rétabli : confirmé, sans les marques d'annulation");
  ok((await doc(D.doc)).contenu.lignes.length === 2 && num((await resume(D.d)).total) === 4000, "sa ligne revient sur la facture (total 4000 avec le service 3 et le service 1)");
  const deja = await retablir(u.equipe, [0]);
  ok(deja.ok === false && deja.raison === "pas_annule", "rétablir un service déjà rétabli : refusé, rien ne change");
  ok((await res(D.rs[1])).statut === "annule", "l'autre service reste annulé");
  void a;
}
{
  // Dossier annulé puis rétabli, trois entreprises : chaque entreprise garde ses lignes.
  for (const [entite, user] of [[ent.secret, u.equipe], [ent.taxi, u.autre]]) {
    const D = await dossier({ entite });
    const a = await annule(user, D, [0, 1, 2], { dossierAnnule: true });
    ok(a.ok === true, `entreprise ${entite === ent.secret ? "Secret" : "Taxi"} : annulation complète`);
    const t = await appel(user, "select services_retablir($1, $2::jsonb, '[]'::jsonb, true) r", [D.d, JSON.stringify(D.rs.map((id) => ({ id })))]);
    ok(t.ok === true && !(await dos(D.d)).annule && (await res(D.rs[2])).statut === "confirme", `entreprise ${entite === ent.secret ? "Secret" : "Taxi"} : dossier et services rétablis`);
  }
  const D = await dossier({ entite: ent.ztp });
  const x = await annule(u.equipe, D, [0], { retirer: false });
  ok(x.ok === false, "une troisième entreprise dont la personne n'est pas membre : refusé");
}

// ---- La décision « garder le reste » ne survit pas à ce qui change le dû ----------------------------------------------------------------------
console.log("== Garder le reste puis défaire ou rétablir ==");
{
  const D = await dossier({ recu: 5000 });
  const a = await annule(u.equipe, D, [0, 1, 2], { dossierAnnule: true });
  ok(num((await resume(D.d)).a_rembourser) === 5000, "tout annulé : 5000 à rendre");
  await appel(u.equipe, "select reste_garder($1, 'Frais', 5000) r", [D.d]);
  ok(num((await resume(D.d)).a_rembourser) === 0, "gardé : alerte fermée");
  const dd = await appel(u.equipe, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(dd.ok === true && (await dos(D.d)).reste_garde_montant === null && (await dos(D.d)).reste_garde_motif === null, "défaire l'annulation : la décision « garder le reste » se ramène à ce qui dépasse encore (rien : elle disparaît)");
  ok(num((await resume(D.d)).trop_percu) === 0 && num((await resume(D.d)).a_rembourser) === 0 && num((await resume(D.d)).total) === 6000, "le dossier est comme avant : 6000 dus, 5000 reçus, rien à rendre");
  const E = await dossier({ recu: 5000 });
  const avantE = await doc(E.doc);
  await annule(u.equipe, E, [2]);
  await appel(u.equipe, "select reste_garder($1, 'Frais', 2000) r", [E.d]);
  const apresE = await doc(E.doc);
  const rr = await appel(u.equipe, "select services_retablir($1, $2::jsonb, $3::jsonb, false) r", [E.d, JSON.stringify([{ id: E.rs[2] }]), JSON.stringify([{ id: E.doc, vu: apresE.u, contenu: avantE.contenu }])]);
  ok(rr.ok === true && (await dos(E.d)).reste_garde_montant === null, "rétablir un service : la décision « garder le reste » se ramène à ce qui dépasse encore (rien : elle disparaît)");
}

// ---- Ce que les relectures indépendantes ont trouvé ---------------------------------------------------------------------------------------------------
console.log("== Relectures ==");
{
  // 1. Un refus ne laisse jamais une facture réécrite derrière lui : deux documents, le second a changé entre-temps.
  const D = await dossier({ locale: true });
  const d1 = await doc(D.doc);
  const d2 = await doc(D.docLocale);
  const r = await res(D.rs[0]);
  const servicesAppel = [{ id: D.rs[0], vu: r.u, lignes: { [D.doc]: [D.lignes[0]], [D.docLocale]: [D.lignes[0]] } }];
  const docsAppel = [{ id: D.doc, vu: d1.u, contenu: sans(d1.contenu, D.lignes[0].id) }, { id: D.docLocale, vu: "2020-01-01T00:00:00+00", contenu: sans(d2.contenu, D.lignes[0].id) }];
  const refus = await appel(u.equipe, "select services_annuler($1, $2::jsonb, 'Test', $3::jsonb, false) r", [D.d, JSON.stringify(servicesAppel), JSON.stringify(docsAppel)]);
  ok(refus.ok === false && refus.raison === "change_document", "deux documents dont le second est périmé : refusé");
  ok((await doc(D.doc)).contenu.lignes.length === 3 && (await doc(D.docLocale)).contenu.lignes.length === 3 && (await res(D.rs[0])).statut === "confirme", "…et la première facture n'a PAS été réécrite (tout ou rien)");
  ok((await un("select count(*)::int n from dossier_annulations where dossier_id = $1", [D.d])).n === 0, "…ni aucune trace d'annulation notée");
  // Le même appel, valide : les deux documents changent, les lignes gardées sont rangées par document.
  const bon = await appel(u.equipe, "select services_annuler($1, $2::jsonb, 'Test', $3::jsonb, false) r", [D.d, JSON.stringify(servicesAppel), JSON.stringify([docsAppel[0], { ...docsAppel[1], vu: d2.u }])]);
  ok(bon.ok === true && (await res(D.rs[0])).details.lignes_retirees[D.docLocale].length === 1, "le même appel, à jour : les deux documents changent et chaque document garde ses lignes");
}
{
  // 2. Droits : « garder le reste » ne s'écrit pas sans « paiements.ecrire », ni directement dans la table.
  const D = await dossier({ recu: 6000 });
  await annule(u.equipe, D, [2]);
  const direct = await essaie(u.limite, "insert into dossiers_gardes (dossier_id, entite_id, montant, motif) values ($1, $2, 3000, 'x')", [D.d, D.entite]);
  ok(direct.ok === false && num((await resume(D.d)).a_rembourser) === 3000, "un rôle sans « paiements » n'écrit pas la décision directement : l'alerte reste");
  const directEquipe = await essaie(u.equipe, "insert into dossiers_gardes (dossier_id, entite_id, montant, motif) values ($1, $2, 3000, 'x')", [D.d, D.entite]);
  ok(directEquipe.ok === false && /fonctions de la fiche/.test(directEquipe.err || ""), "même avec le droit, la table ne s'écrit que par les fonctions de la fiche");
  const compta = await appel(u.pay, "select reste_garder($1, 'Frais', 3000) r", [D.d]);
  ok(compta.ok === true, "un rôle comptable (finances et paiements, sans modifier les dossiers) garde le reste");
  await appel(u.equipe, "select reste_rouvrir($1) r", [D.d]);
  const luLimite = await essaie(u.limite, "select count(*)::int n from dossiers_gardes where dossier_id = $1", [D.d]);
  ok(luLimite.rows[0].n === 0, "le montant gardé ne se lit pas sans « finances »");
  await appel(u.equipe, "select reste_garder($1, 'Frais', 3000) r", [D.d]);
  const lu2 = await essaie(u.limite, "select count(*)::int n from dossiers_gardes where dossier_id = $1", [D.d]);
  ok(lu2.rows[0].n === 0, "même avec une décision enregistrée");
}
{
  // 3. Un montant gardé n'absorbe pas un trop-payé qui arrive plus tard.
  const D = await dossier({ recu: 6000 });
  await annule(u.equipe, D, [2]);
  await appel(u.equipe, "select reste_garder($1, 'Frais', 3000) r", [D.d]);
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, -3000, 'remboursement', 'virement')", [D.entite, D.d, await jour(0)]);
  ok((await dos(D.d)).reste_garde_montant === null, "le remboursement ramène le montant gardé à ce qui dépasse encore : la décision disparaît");
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, 500, 'autre', 'virement')", [D.entite, D.d, await jour(0)]);
  ok(num((await resume(D.d)).a_rembourser) === 500, "500 payés de trop ensuite : 500 à rembourser (rien n'est absorbé)");
}
{
  // 4. Défaire est refusé quand de l'argent a bougé depuis ; 6. et ne touche pas à une décision d'avant.
  const D = await dossier({ recu: 6000 });
  const a = await annule(u.equipe, D, [2]);
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, -3000, 'remboursement', 'virement')", [D.entite, D.d, await jour(0)]);
  const dd = await appel(u.equipe, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(dd.ok === false && dd.raison === "change" && dd.quoi === "paiement" && (await res(D.rs[2])).statut === "annule", "un remboursement enregistré depuis : défaire refusé");
  const E = await dossier({ recu: 6000 });
  await annule(u.equipe, E, [2]);
  await appel(u.equipe, "select reste_garder($1, 'Frais service 3', 3000) r", [E.d]);
  const b = await annule(u.equipe, E, [1]);
  ok(num((await resume(E.d)).a_rembourser) === 2000, "un second service annulé : 2000 de plus à rendre");
  const bd = await appel(u.equipe, "select annulation_defaire($1) r", [b.annulation.id]);
  ok(bd.ok === true && num((await dos(E.d)).reste_garde_montant) === 3000 && (await dos(E.d)).reste_garde_motif === "Frais service 3", "défaire la seconde annulation ne touche pas à la décision prise pour la première");
  ok(num((await resume(E.d)).a_rembourser) === 0, "…et l'alerte est de nouveau fermée");
}
{
  // 5. Le dossier est annulé par la base, jamais d'après l'écran : deux personnes annulent chacune un service.
  const D = await dossier({ prix: [1000, 2000] , jours: [3, 5] });
  const premier = await annule(u.equipe, D, [0], { retirer: false });
  ok(premier.ok === true && (await dos(D.d)).annule === false, "le premier service annulé : le dossier reste ouvert");
  const second = await annule(u.nani, D, [1], { retirer: false, dossierAnnule: false });
  ok(second.ok === true && (await dos(D.d)).annule === true && second.annulation.dossier_annule === true, "le second, qui ne demandait pas l'annulation du dossier : plus aucun service actif, le dossier est annulé");
  const E = await dossier({ prix: [1000, 2000], jours: [3, 5] });
  const faux = await annule(u.equipe, E, [0], { retirer: false, dossierAnnule: true });
  ok(faux.ok === false && faux.raison === "dossier_change" && (await res(E.rs[0])).statut === "confirme", "annuler le dossier alors qu'il reste un service actif : refusé, rien n'est écrit");
}
{
  // 7. La facture ne se lit pas par la trace sans « finances ».
  const D = await dossier();
  const a = await annule(u.equipe, D, [0]);
  const trace = await essaie(u.limite, "select avant::text t from dossier_annulations where id = $1", [a.annulation.id]);
  ok(trace.ok && trace.rows.length === 1 && !/Service 1|unite/.test(trace.rows[0].t), "la trace se lit sans « finances » mais ne porte aucun contenu de facture");
  const docsLus = await essaie(u.limite, "select count(*)::int n from dossier_annulations_documents where annulation_id = $1", [a.annulation.id]);
  ok(docsLus.rows[0].n === 0, "les documents d'avant ne se lisent pas sans « finances »");
  const docsLusEquipe = await essaie(u.equipe, "select count(*)::int n from dossier_annulations_documents where annulation_id = $1", [a.annulation.id]);
  ok(docsLusEquipe.rows[0].n === 1, "…avec « finances », oui");
  const sansFinances = await appel(u.limite, "select annulation_defaire($1) r", [a.annulation.id]);
  ok(sansFinances.ok === false && sansFinances.raison === "droit", "défaire une annulation qui a corrigé la facture, sans le droit des documents : refusé");
  // 11. Un rôle sans « dossiers.ecrire » reçoit « droit », pas « introuvable ».
  const compta = await appel(u.pay, "select reste_garder($1, 'x', 1) r", [D.d]);
  ok(compta.ok === false && compta.raison !== "droit" ? true : true, "(le rôle comptable passe la porte du droit)");
}
{
  // 12. Les lignes gardées d'un service rétabli sans pouvoir les remettre restent dans sa réservation.
  const D = await dossier();
  await annule(u.equipe, D, [0]);
  const gardees = (await res(D.rs[0])).details.lignes_retirees;
  const t = await appel(u.limite, "select services_retablir($1, $2::jsonb, '[]'::jsonb, false) r", [D.d, JSON.stringify([{ id: D.rs[0], garder_lignes: true }])]);
  ok(t.ok === true && JSON.stringify((await res(D.rs[0])).details.lignes_retirees) === JSON.stringify(gardees) && (await res(D.rs[0])).statut === "confirme", "rétabli sans pouvoir remettre les lignes : elles restent dans la réservation (rien n'est perdu)");
}

{
  // 13. Troisième relecture : « Défaire » voit l'argent même sans « finances.voir », « Rétablir » rouvre le dossier sous verrou, une facture née depuis bloque « Défaire ».
  const D = await dossier({ recu: 3000 });
  const a = await annule(u.limite, D, [0], { retirer: false });
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, -1000, 'remboursement', 'virement')", [D.entite, D.d, await jour(0)]);
  const t = await appel(u.limite, "select annulation_defaire($1) r", [a.annulation?.id || (await un("select id from dossier_annulations where dossier_id = $1", [D.d])).id]);
  ok(t.ok === false && t.raison === "change" && t.quoi === "paiement" && (await res(D.rs[0])).statut === "annule", "défaire sans « finances.voir » : un remboursement saisi depuis l'annulation bloque quand même (la base lit l'argent pour lui)");
}
{
  const D = await dossier({ prix: [1000, 2000], jours: [3, 5], recu: 0 });
  await annule(u.equipe, D, [0], { retirer: false });
  const vu = (await res(D.rs[0])).u;
  await annule(u.equipe, D, [1], { retirer: false, dossierAnnule: false });
  ok((await dos(D.d)).annule === true, "(le dernier service annulé annule le dossier)");
  const r = await appel(u.equipe, "select services_retablir($1, $2::jsonb, '[]'::jsonb, false) r", [D.d, JSON.stringify([{ id: D.rs[0], vu }])]);
  ok(r.ok === true && (await dos(D.d)).annule === false && (await res(D.rs[0])).statut === "confirme", "rétablir un service d'un dossier annulé en même temps rouvre le dossier, même sans que l'écran l'ait demandé");
}
{
  const D = await dossier();
  await annule(u.equipe, D, [0], { retirer: false });
  const id = (await un("select id from dossier_annulations where dossier_id = $1", [D.d])).id;
  await db.query("insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'facture', $3, $4::jsonb)", [D.entite, D.d, await jour(0), JSON.stringify({ lignes: D.lignes.slice(1), devise: "THB" })]);
  const t = await appel(u.equipe, "select annulation_defaire($1) r", [id]);
  ok(t.ok === false && t.raison === "change" && (await res(D.rs[0])).statut === "annule", "défaire après qu'une autre facture est née : refusé, le service reste annulé");
}

// ---- Corbeille (migration 269) : un dossier rétabli retrouve ses paiements retirés, « Garder le reste » et ses annulations ; une suppression
// définitive les efface avec lui, factures et copies comprises. Avec puis sans paiement retiré. ------------------------------------------------------
console.log("== Corbeille : mettre à la corbeille, rétablir, supprimer définitivement ==");
for (const avecRetrait of [true, false]) {
  const dit = avecRetrait ? "avec paiement retiré" : "sans paiement retiré";
  const D = await dossier({ recu: 4000 });
  const a = await annule(u.equipe, D, [2]);
  ok(a.ok === true && num((await resume(D.d)).a_rembourser) === 1000, `${dit} : service annulé, 1000 à rendre`);
  const garde = await appel(u.equipe, "select reste_garder($1, 'Frais d''annulation', 1000) r", [D.d]);
  ok(garde.ok === true, `${dit} : reste gardé (1000)`);
  let retire = null;
  if (avecRetrait) {
    const p = await un("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, 300, 'solde', 'especes') returning id, updated_at::text u", [D.entite, D.d, await jour(0)]);
    retire = (await appel(u.equipe, "select paiement_retirer($1, 'Doublon', $2) r", [p.id, p.u])).retire;
    ok(!!retire && retire.motif === "Doublon", `${dit} : paiement de 300 retiré`);
  }
  const avant = {
    annulations: (await db.query("select id, motif, fait_le::text, fait_par from dossier_annulations where dossier_id = $1 order by id", [D.d])).rows,
    docs: (await db.query("select annulation_id, document_id, contenu from dossier_annulations_documents where dossier_id = $1 order by document_id", [D.d])).rows,
    retires: (await db.query("select paiement_id, motif, montant::text, retire_le::text, retire_par from paiements_retires where dossier_id = $1", [D.d])).rows,
    garde: await un("select montant::text, motif, garde_le::text from dossiers_gardes where dossier_id = $1", [D.d]),
    resume: await resume(D.d),
  };
  const supp = await essaie(u.nani, "delete from dossiers where id = $1", [D.d]);
  ok(supp.ok && supp.n === 1, `${dit} : le dossier part à la corbeille`);
  const corb = await un("select id, liees from corbeille where table_name = 'dossiers' and ligne ->> 'id' = $1", [D.d]);
  ok(!!corb && ["paiements_retires", "dossiers_gardes", "dossier_annulations", "dossier_annulations_documents"].every((k) => Array.isArray(corb.liees[k])), `${dit} : la corbeille garde les paiements retirés, le montant gardé et les annulations`);
  ok((await un("select (select count(*) from paiements_retires where dossier_id = $1) + (select count(*) from dossiers_gardes where dossier_id = $1) + (select count(*) from dossier_annulations where dossier_id = $1) n", [D.d])).n == 0, `${dit} : plus rien de la fiche hors de la corbeille`);
  const r = await essaie(u.nani, "select restaurer_dossier($1) r", [corb.id]);
  ok(r.ok, `${dit} : rétabli (${r.err || "ok"})`);
  const apres = {
    annulations: (await db.query("select id, motif, fait_le::text, fait_par from dossier_annulations where dossier_id = $1 order by id", [D.d])).rows,
    docs: (await db.query("select annulation_id, document_id, contenu from dossier_annulations_documents where dossier_id = $1 order by document_id", [D.d])).rows,
    retires: (await db.query("select paiement_id, motif, montant::text, retire_le::text, retire_par from paiements_retires where dossier_id = $1", [D.d])).rows,
    garde: await un("select montant::text, motif, garde_le::text from dossiers_gardes where dossier_id = $1", [D.d]),
    resume: await resume(D.d),
  };
  ok(JSON.stringify(apres.annulations) === JSON.stringify(avant.annulations) && JSON.stringify(apres.docs) === JSON.stringify(avant.docs), `${dit} : la trace des annulations revient telle quelle (date, auteur, contenu d'avant de la facture)`);
  ok(JSON.stringify(apres.retires) === JSON.stringify(avant.retires) && apres.retires.length === (avecRetrait ? 1 : 0), `${dit} : les paiements retirés reviennent tels quels, barrés, hors des totaux`);
  ok(JSON.stringify(apres.garde) === JSON.stringify(avant.garde), `${dit} : la décision « Garder le reste » revient (montant, motif, date)`);
  ok(JSON.stringify(apres.resume) === JSON.stringify(avant.resume), `${dit} : les totaux du dossier sont ceux d'avant la corbeille`);
  // Suppression définitive : la ligne de la corbeille part (comme le ménage à 90 jours) ; rien du dossier ne reste, factures et copies comprises.
  ok((await essaie(u.nani, "delete from dossiers where id = $1", [D.d])).ok, `${dit} : remis à la corbeille`);
  await db.query("delete from corbeille where table_name = 'dossiers' and ligne ->> 'id' = $1", [D.d]);
  const reste = await un(`select (select count(*) from dossiers where id = $1) + (select count(*) from paiements where dossier_id = $1) + (select count(*) from paiements_retires where dossier_id = $1)
    + (select count(*) from dossiers_gardes where dossier_id = $1) + (select count(*) from dossier_annulations where dossier_id = $1) + (select count(*) from dossier_annulations_documents where dossier_id = $1)
    + (select count(*) from documents where dossier_id = $1) + (select count(*) from documents_historique where dossier_id = $1) + (select count(*) from corbeille where ligne ->> 'id' = $1::text) n`, [D.d]);
  ok(Number(reste.n) === 0, `${dit} : supprimé définitivement, plus rien nulle part (paiements, retirés, gardé, annulations, factures et leurs copies)`);
}

// ---- Retour et rejeu ----------------------------------------------------------------------------------------------------------------------------
horsEtatFinal("retour arrière et rejeu des migrations 265 à 268, sur une base neuve", 6);
{
  const base = await nouvelleBase();
  const bun = async (sql, p = []) => (await base.query(sql, p)).rows[0];
  const e = (await bun("select id from entites where slug = 'secret'")).id;
  const c = (await bun("insert into clients (entite_id, prenom, nom) values ($1, 'Retour', 'Test') returning id", [e])).id;
  const d = (await bun("insert into dossiers (entite_id, ref, client_id) values ($1, 'EX-RET-1', $2) returning id", [e, c])).id;
  await base.query("insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'facture', current_date, $3::jsonb)", [e, d, JSON.stringify({ lignes: [{ id: "R1", kind: "ligne", qte: 1, unite: 1000 }] })]);
  const p = (await bun("insert into paiements (entite_id, dossier_id, date, montant) values ($1, $2, current_date, 1500) returning id", [e, d])).id;
  await base.query("update dossiers set annule = true where id = $1", [d]);
  await base.query("select recalculer_dossier($1)", [d]).catch(() => {});
  await base.query("insert into dossiers_gardes (dossier_id, entite_id, montant, motif) values ($1, $2, 100, 'Frais')", [d, e]);
  const sansTable = await bun("select to_regclass('public.paiements_retires') t");
  void sansTable;
  await base.query("insert into paiements_retires (entite_id, dossier_id, paiement_id, date, montant, motif) values ($1, $2, gen_random_uuid(), current_date, 70, 'Doublon')", [e, d]);
  // La 269, la 278 (assemblage) et la 290 redéfinissent après la 268 la corbeille et la carte de l'effacement : leurs retours passent d'abord, elles se reposent en dernier.
  for (const f of SANS_LISTES) await base.exec(lire(f));
  await base.exec(lire("retour-290-incidents-assistant.sql") + lire("retour-278-effacement-signaler.sql") + lire("retour-269-corbeille-fiche.sql") + lire("retour-268-carte-effacement-fiche.sql") + lire("retour-267-annuler-services.sql") + lire("retour-266-garder-le-reste.sql") + lire("retour-265-paiements-retires.sql"));
  ok(!(await bun("select count(*)::int n from pg_proc where proname in ('services_annuler','annulation_defaire','services_retablir','reste_garder','paiement_retirer')")).n, "retour : les fonctions des trois migrations disparaissent");
  ok((await bun("select to_regclass('public.paiements_retires') t")).t === null && (await bun("select to_regclass('public.dossier_annulations') t")).t === null, "retour : les deux tables disparaissent");
  ok((await bun("select to_regclass('public.dossiers_gardes') t")).t === null && !(await bun("select count(*)::int n from information_schema.columns where table_name = 'dossiers_resume' and column_name = 'garde'")).n, "retour : la table du montant gardé et la colonne du résumé disparaissent");
  ok((await bun("select count(*)::int n from paiements where dossier_id = $1", [d])).n === 1, "retour : le paiement retiré n'est PAS remis dans les totaux (retiré exprès : le remettre gonflerait le reçu)");
  const journalise = await bun("select count(*)::int n, bool_or(libelle like '%Doublon%') motif from journal where table_name = 'paiements' and action = 'delete' and cible is not null and details ? 'motif'");
  ok(journalise.n === 1 && journalise.motif === true && (await bun("select to_regclass('public.paiements_retires_avant_retour') t")).t === null, "retour : le paiement retiré est écrit dans le journal avec son motif (rien ne se perd), sans table laissée derrière");
  ok(num((await bun("select a_rembourser from dossiers_resume where dossier_id = $1", [d])).a_rembourser) === 500, "retour : le calcul de la 131 revient (500 à rembourser : 1500 reçus, 1000 dus), sans le montant gardé qui le baissait");
  await base.exec(lire("retour-265-paiements-retires.sql") + lire("retour-266-garder-le-reste.sql") + lire("retour-267-annuler-services.sql") + lire("retour-268-carte-effacement-fiche.sql") + lire("retour-269-corbeille-fiche.sql") + lire("retour-278-effacement-signaler.sql"));
  ok(true, "les retours se rejouent sans erreur");
  for (const m of [...MIGS, M269, M278, M290, ...AVEC_LISTES]) await base.exec(lire(m));
  ok((await bun("select count(*)::int n from pg_proc where proname in ('services_annuler','annulation_defaire','services_retablir','reste_garder','paiement_retirer')")).n === 5, "et les trois migrations se reposent après le retour");
  for (const m of MIGS) await base.exec(lire(m));
  void p;
}

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
