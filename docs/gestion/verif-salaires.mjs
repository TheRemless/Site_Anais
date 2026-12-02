// Vérifie les migrations 211 et 212 (module « Salaires », 01.12.2026) sur un Postgres en mémoire : schema.sql, les données de départ,
// toutes les migrations. Droits salaires.voir et salaires.gerer (Administrateur seul au départ) ; données personnelles illisibles sans le
// droit ; cloison entre entreprises et entre organisations ; émission (numéro, copies figées, double clic, bornes) ; une seule fiche
// active par mouvement bancaire ; une fiche émise ne change plus, elle s'annule avec trace et se réémet ; les deux migrations se
// rejouent ; les retours effacent tout. Données entièrement inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-salaires.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, retoursApres, horsEtatFinal } from "./verif-migrations.mjs";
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
grant all on all tables in schema storage to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const MIGS = ["migration-211-salaires.sql", "migration-212-salaires-emettre.sql"];
// La 213 (module Banque) lit les fiches de salaire : elle ne passe qu'après les 211 et 212 (contrôle verif-banque-salaires.mjs). La 216
// remplace des fonctions de la 213 et refuse de passer sans elle (contrôle verif-banque-216.mjs). Les deux sont jouées ici, à leur place.
const APRES = ["migration-213-banque-masque-salaires.sql", "migration-216-banque-natures.sql"];
const num = (n) => parseInt(n.split("-")[1], 10);
// Toutes les migrations du dépôt dans l'ordre des numéros : celles d'avant la 211, la 211 et la 212 (deux fois), puis les suivantes (la 213
// comprise, jamais jouée ici avant le 02.12.2026).
const migrations = migrationsDuDepot();
for (const f of autour(migrations, MIGS[0]).avant) await db.exec(lire(f));
const catalogueAvant = (await db.query("select toutes_permissions() t")).rows[0].t;
for (const f of MIGS) await db.exec(lire(f));
ok(true, "les migrations 211 et 212 passent à leur place, sur une base vide");
for (const f of MIGS) await db.exec(lire(f));
ok(true, "elles se rejouent sans erreur");
const SUIVANTES = autour(migrations, MIGS.at(-1)).apres;
for (const f of SUIVANTES) await db.exec(lire(f));
ok(APRES.every((m) => SUIVANTES.includes(m)) && SUIVANTES.at(-1) === migrations.at(-1), `puis les suivantes, la 213 et la 216 comprises, jusqu'à ${migrations.at(-1)}`);
await db.exec("alter role service_role bypassrls; grant all on all tables in schema public to service_role;");

async function essaie(role, userId, sql, params = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, detail: e.detail }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

console.log("== Catalogue des droits ==");
const catalogue = (await un("select toutes_permissions() t")).t;
ok(catalogue.filter((p) => p === "salaires.voir").length === 1 && catalogue.filter((p) => p === "salaires.gerer").length === 1, "les deux droits, une fois chacun");
ok(catalogueAvant.every((p) => catalogue.includes(p)) && catalogue.length === new Set([...catalogueAvant, "salaires.voir", "salaires.gerer"]).size, "aucun droit d'une autre migration n'est perdu");

const ent = {};
for (const sl of ["ztp", "secret"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
const ORG = (await un("select organisation_id from entites where id = $1", [ent.ztp])).organisation_id;
const ORG2 = (await un("insert into organisations (nom) values ('Agence Exemple') returning id")).id;
const U = {};
for (const k of ["patronne", "employee", "comptable", "lecteur", "ailleurs"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}' where organisation_id is null and user_id <> '${U.ailleurs}'`);
await db.query("update profils set organisation_id = $1 where user_id = $2", [ORG2, U.ailleurs]);
const ent2 = (await un("insert into entites (nom, slug, organisation_id) values ('Autre entreprise', 'autre-ent', $1) returning id", [ORG2])).id;
const roleAdmin2 = (await un("select id from roles where entite_id = $1 and nom = 'Administrateur'", [ent2]))?.id || (await un("insert into roles (entite_id, nom, portee, tous_droits) values ($1, 'Administrateur', 'toute', true) returning id", [ent2])).id;
// Tout ce qu'un rôle peut avoir, sauf les salaires.
await db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Presque tout', 'toute', $2)", [ent.ztp, catalogue.filter((p) => !p.startsWith("salaires."))]);
await db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Paie en lecture', 'toute', array['salaires.voir'])", [ent.ztp]);
await db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Gérer sans voir', 'toute', array['salaires.gerer'])", [ent.ztp]);
const membre = (u, eid, role) => db.query("insert into membres values ($1, $2, (select id from roles where entite_id = $2 and nom = $3)) on conflict do nothing", [U[u], eid, role]);
await membre("patronne", ent.ztp, "Administrateur");
await membre("patronne", ent.secret, "Administrateur");
await membre("employee", ent.ztp, "Presque tout");
await membre("comptable", ent.ztp, "Paie en lecture");
await membre("lecteur", ent.ztp, "Gérer sans voir");
await db.query("insert into membres values ($1, $2, $3)", [U.ailleurs, ent2, roleAdmin2]);
await db.query("update profils set super_admin = false where user_id = any($1)", [Object.values(U)]);
const comme = (u, sql, p) => essaie("authenticated", U[u], sql, p);

const reglages = { fonctionnement: "sur_mesure", emetteur: { nom: "Marque Exemple", adresse: "1 Example Road", numero_fiscal: "0000000000000", licence: "00/00000", licence_libelle: "Licence", licence_libelle_en: "Tour licence" }, salaires: { employeur_nom: "Example Travel Co., Ltd.", prefixe: "SAL" } };
await db.query("insert into reglages (entite_id, valeur) values ($1, $2) on conflict (entite_id) do update set valeur = excluded.valeur", [ent.ztp, reglages]);
await db.query("insert into reglages (entite_id, valeur) values ($1, $2) on conflict (entite_id) do update set valeur = excluded.valeur", [ent2, { emetteur: { nom: "Autre Ltd" } }]);

console.log("== Salariés ==");
const creer = (u, eid, nom) => comme(u, "insert into paie_employes (entite_id, nom, adresse, numero_fiscal, compte, poste) values ($1, $2, '2 Sample Lane', '1111111111111', '123-4-56789-0', 'Guide') returning id", [eid, nom]);
let r = await creer("patronne", ent.ztp, "Alex Sample");
ok(r.ok, "l'administratrice crée un salarié");
const alex = r.rows[0].id;
const camille = (await creer("patronne", ent.secret, "Camille Sample")).rows[0].id;
const ailleurs = (await creer("ailleurs", ent2, "Robin Elsewhere")).rows[0].id;
for (const u of ["employee", "comptable", "lecteur", "ailleurs"]) {
  r = await creer(u, ent.ztp, "Intrus Sample");
  ok(!r.ok, `${u} ne crée pas de salarié ici`);
}
const lus = async (u) => (await comme(u, "select id from paie_employes")).rows.map((x) => x.id);
ok((await lus("patronne")).length === 2, "l'administratrice voit les salariés de ses entreprises, pas ceux d'ailleurs");
ok((await lus("comptable")).join() === alex, "« salaires.voir » ouvre sa seule entreprise");
for (const u of ["employee", "lecteur"]) ok((await lus(u)).length === 0, `${u} (sans « salaires.voir ») ne lit aucun salarié`);
ok((await lus("ailleurs")).join() === ailleurs, "une autre organisation ne voit que les siens");
r = await essaie("anon", null, "select * from paie_employes");
ok(!r.ok, "sans session : refusé");
r = await comme("comptable", "update paie_employes set compte = 'x' where id = $1", [alex]);
ok(r.ok && r.n === 0, "voir sans gérer ne modifie rien");
r = await comme("patronne", "update paie_employes set entite_id = $2 where id = $1", [alex, ent.secret]);
ok(!r.ok, "un salarié ne change pas d'entreprise");

console.log("== Émission ==");
const uuid = async () => (await un("select gen_random_uuid() g")).g;
const jour = (await un("select jour_organisation($1)::text j", [ORG])).j;
const mois = jour.slice(0, 8) + "01";
const fiche = async (plus = {}) => ({ id: await uuid(), entite_id: ent.ztp, employe_id: alex, periode: mois, date_paiement: jour, net: "12345.50", devise: "thb", moyen: "virement", reference: "REF-1", frais: "5",
  modele: { titre: "Salary payment voucher", attestation: "Paid.", mention: "Net only.", signature_salarie: true, afficher_compte: "masque", intrus: "non" }, employeur: { nom: "Faux" }, numero: "FAUX-1", ...plus });
const emettre = (u, p) => comme(u, "select paie_emettre($1) id", [p]);
// Lignes de relevé du module Banque (migrations 200 à 206), écrites comme la fonction « banque » : une sortie, une entrée.
const compteBanque = async (org, eid, numero) => (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, $3, 'THB') returning id", [org, eid, numero])).id;
const importBanque = async (org, eid, cpt) => (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, $4, 'xls', repeat('a', 64), 0, 0) returning id", [org, eid, cpt, jour.slice(0, 7)])).id;
let rangBanque = 0;
const ligneBanque = async (org, eid, cpt, imp, montant) => (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, $6, $7, 0, $8) returning id", [imp, cpt, org, eid, ++rangBanque, jour, montant, `e${rangBanque}`])).id;
const CPT = await compteBanque(ORG, ent.ztp, "111-1-11111-1");
const IMP = await importBanque(ORG, ent.ztp, CPT);
const sortie = () => ligneBanque(ORG, ent.ztp, CPT, IMP, -12345.5);
const CPT2 = await compteBanque(ORG2, ent2, "222-2-22222-2");
const IMP2 = await importBanque(ORG2, ent2, CPT2);
const p1 = await fiche({ mouvement_bancaire_id: await sortie() });
r = await emettre("patronne", p1);
ok(r.ok && r.rows[0].id === p1.id, "l'administratrice émet une fiche");
const f1 = await un("select * from paie_fiches where id = $1", [p1.id]);
const an = jour.slice(0, 4);
ok(f1.numero === `SAL-${an}-0001` && f1.devise === "THB" && Number(f1.net) === 12345.5 && Number(f1.frais) === 5, "numéro de la base, devise et montants");
ok(f1.employeur.nom === "Example Travel Co., Ltd." && f1.employeur.adresse === "1 Example Road" && f1.employeur.numero_fiscal === "0000000000000" && f1.employeur.licence_libelle === "Tour licence", "employeur copié depuis les réglages, jamais depuis l'écran");
ok(f1.salarie.nom === "Alex Sample" && f1.salarie.numero_fiscal === "1111111111111" && f1.salarie.compte === "123-4-56789-0", "salarié copié depuis sa fiche");
ok(!("intrus" in f1.modele) && f1.modele.mention === "Net only.", "seules les clés connues du modèle sont gardées");
r = await emettre("patronne", p1);
ok(r.ok && r.rows[0].id === p1.id && (await un("select count(*)::int n from paie_fiches")).n === 1, "le même envoi deux fois ne crée qu'une fiche");
r = await emettre("patronne", { ...p1, net: "999" });
ok(!r.ok && /paie_refus:deja_emise/.test(r.err) && r.detail === f1.numero, "le même envoi corrigé est refusé avec le numéro, jamais avalé");
ok((await un("select emise_le::text e from paie_fiches where id = $1", [p1.id])).e === jour, "le jour d'émission est celui de l'organisation");
r = await emettre("patronne", await fiche({ mouvement_bancaire_id: p1.mouvement_bancaire_id }));
ok(!r.ok && /paie_refus:mouvement_pris/.test(r.err) && r.detail === f1.numero, "deux fiches actives pour le même mouvement : refusé, avec le numéro de la première");
r = await emettre("patronne", await fiche({ entite_id: ent.secret, employe_id: camille, mouvement_bancaire_id: p1.mouvement_bancaire_id }));
ok(!r.ok && /paie_refus:mouvement_pris/.test(r.err), "ni dans une autre entreprise de l'organisation");
await db.query("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Paie ailleurs', 'toute', array['salaires.voir','salaires.gerer'])", [ent.secret]);
U.voisine = (await un("insert into auth.users (email) values ('voisine@test') returning id")).id;
await db.query("update profils set organisation_id = $1, super_admin = false where user_id = $2", [ORG, U.voisine]);
await membre("voisine", ent.secret, "Paie ailleurs");
r = await emettre("voisine", await fiche({ entite_id: ent.secret, employe_id: camille, mouvement_bancaire_id: p1.mouvement_bancaire_id }));
ok(!r.ok && /paie_refus:mouvement_ailleurs/.test(r.err) && !r.detail, "sans « voir » sur l'autre entreprise, son numéro de fiche n'est pas dit");
// R406-04 : le mouvement cité est une sortie d'un compte de la même organisation.
for (const [id, raison] of [[await uuid(), "identifiant inventé"], [await ligneBanque(ORG, ent.ztp, CPT, IMP, 500), "une entrée"], [await ligneBanque(ORG2, ent2, CPT2, IMP2, -500), "une autre organisation"]]) {
  r = await emettre("patronne", await fiche({ mouvement_bancaire_id: id }));
  ok(!r.ok && /paie_refus:mouvement\b/.test(r.err), `R406-04 : mouvement refusé (${raison}) ${r.err || ""}`);
}
// R409-07 : une sortie d'un relevé annulé ou remplacé ne sert pas de pièce à une fiche.
const IMP_ANNULE = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin, statut) values ($1, $2, $3, $4, 'xls', repeat('b', 64), 0, 0, 'annule') returning id", [ORG, ent.ztp, CPT, jour.slice(0, 7)])).id;
r = await emettre("patronne", await fiche({ mouvement_bancaire_id: await ligneBanque(ORG, ent.ztp, CPT, IMP_ANNULE, -700) }));
ok(!r.ok && /paie_refus:mouvement\b/.test(r.err), `R409-07 : la ligne d'un relevé annulé est refusée ${r.err || ""}`);
for (const [plus, raison] of [[{ net: "0" }, "montant"], [{ net: "-5" }, "montant"], [{ net: "10.555" }, "montant"], [{ net: "abc" }, "saisie"], [{ frais: "-1" }, "frais"], [{ devise: "bahts" }, "devise"], [{ moyen: "troc" }, "moyen"], [{ date_paiement: "2999-01-01" }, "date"], [{ periode: mois.slice(0, 8) + "02" }, "periode"], [{ employe_id: camille }, "salarie"], [{ employe_id: ailleurs }, "salarie"], [{ note: "x".repeat(401) }, "trop_long"], [{ modele: { afficher_compte: "tout" } }, "saisie"]]) {
  r = await emettre("patronne", await fiche(plus));
  ok(!r.ok && r.err.includes(`paie_refus:${raison}`), `refusé (${raison}) : ${JSON.stringify(plus).slice(0, 50)}`);
}
for (const u of ["employee", "comptable", "lecteur", "ailleurs"]) {
  r = await emettre(u, await fiche());
  ok(!r.ok && /paie_refus:droit/.test(r.err), `${u} n'émet pas`);
}
r = await essaie("anon", null, "select paie_emettre($1)", [await fiche()]);
ok(!r.ok, "sans session : refusé");
r = await emettre("ailleurs", await fiche({ id: p1.id, entite_id: ent2, employe_id: ailleurs }));
ok(!r.ok && /paie_refus:droit/.test(r.err), "l'identifiant d'une fiche d'ailleurs n'est ni repris ni dit");

console.log("== Aucune écriture directe, fiche figée ==");
for (const sql of ["update paie_fiches set net = 1", "delete from paie_fiches", "update paie_compteurs set dernier = 0"]) {
  r = await comme("patronne", sql);
  ok(!r.ok, `refusé à l'administratrice : ${sql}`);
}
r = await essaie("service_role", null, "update paie_fiches set net = 1 where id = $1", [p1.id]);
ok(!r.ok && /paie_refus:figee/.test(r.err), "même la clé de service ne change pas une fiche émise");
// R406-03 : une fiche ne s'efface pas, clé de service comprise ; seulement sous le réglage de session du retour 211.
// Dans une transaction défaite ensuite : sans la correction, la fiche ne disparaît pas pour la suite du contrôle.
let parService = null;
await db.exec("begin");
try { await db.exec("set local role service_role"); parService = `effacée (${(await db.query("delete from paie_fiches where id = $1", [p1.id])).affectedRows})`; } catch (e) { parService = e.message; }
await db.exec("rollback");
ok(/paie_refus:figee/.test(parService || ""), `R406-03 : même la clé de service n'efface pas une fiche ${parService || ""}`);
await db.exec("begin; set local gestion.paie_effacer = 'oui'");
let efface = null;
try { efface = (await db.query("delete from paie_fiches where id = $1", [p1.id])).affectedRows; } catch (e) { efface = e.message; }
await db.exec("rollback");
ok(efface === 1 && (await un("select count(*)::int n from paie_fiches where id = $1", [p1.id])).n === 1, `R406-03 : sous gestion.paie_effacer, l'effacement passe (ici annulé) ${typeof efface === "string" ? efface : ""}`);
await db.query("update paie_employes set nom = 'Alex Renamed' where id = $1", [alex]);
ok((await un("select salarie->>'nom' n from paie_fiches where id = $1", [p1.id])).n === "Alex Sample", "la fiche garde le nom du jour de l'émission");
r = await comme("patronne", "delete from paie_employes where id = $1", [alex]);
ok(!r.ok, "un salarié qui a une fiche ne se supprime pas");
const lire1 = async (u) => (await comme(u, "select id from paie_fiches")).rows.length;
ok((await lire1("comptable")) === 1 && (await lire1("employee")) === 0 && (await lire1("ailleurs")) === 0, "les fiches se lisent avec « salaires.voir » seulement");

console.log("== Annulation et nouvelle émission ==");
const annuler = (u, id, motif) => comme(u, "select paie_annuler($1, $2)", [id, motif]);
for (const u of ["employee", "comptable", "lecteur", "ailleurs"]) ok(!(await annuler(u, p1.id, "Essai refusé")).ok, `${u} n'annule pas`);
ok(!(await annuler("patronne", p1.id, "  ")).ok, "annulation sans motif refusée");
r = await emettre("patronne", await fiche({ remplace_id: p1.id }));
ok(!r.ok && /paie_refus:remplace/.test(r.err), "on ne remplace pas une fiche encore active");
ok((await annuler("patronne", p1.id, "Montant erroné")).ok, "annulation avec motif");
// R406-05 : la remplaçante vise le même salarié.
const sam = (await creer("patronne", ent.ztp, "Sam Sample")).rows[0].id;
r = await emettre("patronne", await fiche({ employe_id: sam, remplace_id: p1.id }));
ok(!r.ok && /paie_refus:remplace/.test(r.err), `R406-05 : une fiche d'un autre salarié ne remplace pas celle d'Alex ${r.err || ""}`);
const a1 = await un("select statut, motif_annulation, annulee_par, annulee_le, annulee_jour::text j, net from paie_fiches where id = $1", [p1.id]);
ok(a1.j === jour, "le jour d'annulation est celui de l'organisation");
ok(a1.statut === "annulee" && a1.motif_annulation === "Montant erroné" && a1.annulee_par === U.patronne && a1.annulee_le && Number(a1.net) === 12345.5, "la fiche reste, avec qui, quand et pourquoi");
ok(!(await annuler("patronne", p1.id, "Encore")).ok, "une fiche annulée ne s'annule pas deux fois");
r = await essaie("service_role", null, "update paie_fiches set motif_annulation = 'Réécrit' where id = $1", [p1.id]);
ok(!r.ok, "le motif ne se réécrit pas");
const p2 = await fiche({ remplace_id: p1.id, mouvement_bancaire_id: p1.mouvement_bancaire_id, net: "12000" });
r = await emettre("patronne", p2);
const f2 = r.ok && (await un("select numero, remplace_id from paie_fiches where id = $1", [p2.id]));
ok(r.ok && f2.numero === `SAL-${an}-0002` && f2.remplace_id === p1.id, "réémission : numéro suivant, mouvement libéré puis repris, ancienne citée");
r = await emettre("patronne", await fiche({ remplace_id: p1.id }));
ok(!r.ok && /paie_refus:deja_remplacee/.test(r.err), "une annulée n'a qu'une remplaçante active");

console.log("== Numérotation par entreprise, retours ==");
r = await emettre("ailleurs", await fiche({ entite_id: ent2, employe_id: ailleurs, devise: "EUR" }));
ok(r.ok && (await un("select numero from paie_fiches where id = $1", [r.rows[0].id])).numero === `PAY-${an}-0001`, "chaque entreprise a sa numérotation, préfixe « PAY » par défaut");
ok((await un("select count(*)::int n from pg_trigger where tgrelid in ('paie_employes'::regclass, 'paie_fiches'::regclass) and not tgisinternal and tgname ~* 'journal'")).n === 0, "aucune donnée de paie ne part au journal");
// R406-03 : une entreprise qui s'efface emporte ses fiches (cascade), malgré le déclencheur. Entreprise neuve, sans rien d'autre (le
// journal d'une entreprise garnie retient sa suppression pour d'autres raisons).
await db.exec("begin");
let cascade = null;
try {
  const ent3 = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise éphémère', 'ephemere', $1) returning id", [ORG2])).id;
  const sal3 = (await un("insert into paie_employes (entite_id, nom) values ($1, 'Lou Sample') returning id", [ent3])).id;
  await db.query(`insert into paie_fiches (entite_id, organisation_id, employe_id, numero, annee, seq, periode, date_paiement, net, devise, moyen, employeur, salarie, modele, emise_le)
    values ($1, $2, $3, 'PAY-1', 2026, 1, $4, $5, 10, 'EUR', 'especes', '{}', '{}', '{}', $5)`, [ent3, ORG2, sal3, mois, jour]);
  await db.query("delete from entites where id = $1", [ent3]);
  cascade = (await un("select count(*)::int n from paie_fiches where entite_id = $1", [ent3])).n;
} catch (e) { cascade = e.message; }
await db.exec("rollback");
ok(cascade === 0, `R406-03 : supprimer une entreprise entière reste possible, ses fiches partent avec elle ${typeof cascade === "string" ? cascade : ""}`);

console.log("== Réglages des salaires (R406-06, R409-02, R409-03) ==");
const regler = (u, valeur) => comme(u, "update reglages set valeur = $2 where entite_id = $1", [ent.ztp, valeur]);
const blocSalaires = async () => (await un("select valeur -> 'salaires' s from reglages where entite_id = $1", [ent.ztp])).s;
const trie = (o) => JSON.stringify(Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => a.localeCompare(b))));
const memeBloc = async () => trie(await blocSalaires()) === trie(reglages.salaires);
r = await regler("employee", { ...reglages, salaires: { ...reglages.salaires, afficher_compte: "complet", employeur_nom: "Autre Co." } });
ok(r.ok && r.n === 1 && (await memeBloc()), `R406-06 et R409-02 : sans « salaires.gerer », le bloc des salaires garde sa valeur, sans refus brut ${r.err || ""}`);
// Restauration d'une version d'avant le module : le bloc n'y est pas, il reste en place.
r = await regler("employee", { fonctionnement: "sur_mesure", emetteur: reglages.emetteur });
ok(r.ok && r.n === 1 && (await memeBloc()), `R409-02 : une restauration sans le bloc passe et le garde ${r.err || ""}`);
const upsert = (u, valeur) => comme(u, "insert into reglages (entite_id, valeur) values ($1, $2) on conflict (entite_id) do update set valeur = excluded.valeur", [ent.ztp, valeur]);
r = await upsert("employee", { ...reglages, devise: "USD" });
ok(r.ok && (await un("select valeur ->> 'devise' d from reglages where entite_id = $1", [ent.ztp])).d === "USD" && (await memeBloc()), `R409-03 : un upsert qui garde le même bloc passe ${r.err || ""}`);
r = await upsert("employee", { ...reglages, salaires: { prefixe: "X" } });
ok(r.ok && (await memeBloc()), `R409-03 : un upsert qui change le bloc le laisse tel quel ${r.err || ""}`);
// Supprimer la ligne : dans une transaction défaite ensuite, pour la suite du contrôle.
let suppression = null;
await db.exec("begin");
try {
  await db.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${U.employee}', true);`);
  suppression = `supprimée (${(await db.query("delete from reglages where entite_id = $1", [ent.ztp])).affectedRows})`;
} catch (e) { suppression = e.message; }
await db.exec("rollback");
ok(/paie_refus:droit/.test(suppression || ""), `R409-03 : sans « salaires.gerer », la ligne qui porte le bloc ne se supprime pas ${suppression || ""}`);
r = await regler("employee", { ...reglages, devise: "THB" });
ok(r.ok && r.n === 1, `les autres réglages restent à « reglages.ecrire » ${r.err || ""}`);
r = await regler("patronne", { ...reglages, devise: "THB", salaires: { ...reglages.salaires, prefixe: "PAIE" } });
ok(r.ok && r.n === 1, `« salaires.gerer » change les réglages des salaires ${r.err || ""}`);
await db.query("update reglages set valeur = $2 where entite_id = $1", [ent.ztp, reglages]);

// Les retours des migrations suivantes passent d'abord, du plus grand numéro au plus petit (règle des retours, exploitation.md ; en-tête de
// retour-213 : « À jouer AVANT les retours 212, 211 et 206 à 200 » ; retour-216 remet une fonction de la 213, donc avant elle).
const RETOURS = retoursApres(migrations, MIGS.at(-1));
ok(APRES.every((m) => RETOURS.includes(m.replace("migration-", "retour-"))), "les retours de la 216 et de la 213 sont dans la liste");
horsEtatFinal("retours des migrations suivantes, puis de la 212 et de la 211, avec leurs refus", 5);
for (const f of RETOURS) await db.exec(lire(f));
// R406-01 : le retour 211 refuse tant que la 212 est en place (ses fonctions resteraient, exécutables).
let avant212 = null;
try { await db.exec("delete from paie_fiches where false"); await db.exec(lire("retour-211-salaires.sql")); } catch (e) { avant212 = e.message; await db.exec("rollback"); }
ok(/retour-212/.test(avant212 || "") && (await un("select to_regclass('public.paie_fiches') t")).t !== null, `R406-01 : retour-211 avant retour-212 refusé, rien n'est effacé ${avant212 || ""}`);
await db.exec(lire("retour-212-salaires-emettre.sql"));
let refus = false;
try { await db.exec(lire("retour-211-salaires.sql")); } catch { refus = true; await db.exec("rollback"); }
ok(refus, "le retour 211 refuse d'effacer des fiches émises");
await db.exec("begin; set local gestion.paie_effacer = 'oui'; delete from paie_fiches; commit;");
await db.exec(lire("retour-211-salaires.sql"));
ok((await un("select count(*)::int n from pg_proc where proname in ('paie_emettre', 'paie_annuler', 'paie_texte', 'paie_figer_fiche', 'paie_garder_fiche', 'paie_reglages_garder')")).n === 0, "R406-01 : plus aucune fonction de paie après les deux retours");
ok((await un("select to_regclass('public.paie_employes') t")).t === null && !(await un("select toutes_permissions() t")).t.some((p) => p.startsWith("salaires.")), "les retours effacent tables et droits");
for (const f of [...MIGS, ...SUIVANTES]) await db.exec(lire(f));
ok((await un("select to_regprocedure('public.banque_mouvements_masques()') f")).f !== null, `et les migrations se repassent ensuite dans l'ordre, jusqu'à ${migrations.at(-1)}`);

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout passe.");
process.exit(echecs ? 1 : 0);
