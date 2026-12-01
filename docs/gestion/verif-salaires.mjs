// Vérifie les migrations 211 et 212 (module « Salaires », 01.12.2026) sur un Postgres en mémoire : schema.sql, les données de départ,
// toutes les migrations. Droits salaires.voir et salaires.gerer (Administrateur seul au départ) ; données personnelles illisibles sans le
// droit ; cloison entre entreprises et entre organisations ; émission (numéro, copies figées, double clic, bornes) ; une seule fiche
// active par mouvement bancaire ; une fiche émise ne change plus, elle s'annule avec trace et se réémet ; les deux migrations se
// rejouent ; les retours effacent tout. Données entièrement inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-salaires.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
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
// La 213 (module Banque) lit les fiches de salaire : elle ne passe qu'après les 211 et 212 (contrôle verif-banque-salaires.mjs).
const APRES = ["migration-213-banque-masque-salaires.sql"];
const num = (n) => parseInt(n.split("-")[1], 10);
const migrations = fs.readdirSync(W).filter((n) => /^migration-(1[789]|[2-9]\d|\d{3,})-.*\.sql$/.test(n) && !MIGS.includes(n) && !APRES.includes(n)).sort((a, b) => num(a) - num(b));
for (const f of migrations) await db.exec(lire(f));
const catalogueAvant = (await db.query("select toutes_permissions() t")).rows[0].t;
for (const f of MIGS) await db.exec(lire(f));
ok(true, "les migrations 211 et 212 passent après les autres, sur une base vide");
for (const f of MIGS) await db.exec(lire(f));
ok(true, "elles se rejouent sans erreur");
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
const p1 = await fiche({ mouvement_bancaire_id: await uuid() });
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
await db.exec(lire("retour-212-salaires-emettre.sql"));
let refus = false;
try { await db.exec(lire("retour-211-salaires.sql")); } catch { refus = true; await db.exec("rollback"); }
ok(refus, "le retour 211 refuse d'effacer des fiches émises");
await db.exec("delete from paie_fiches");
await db.exec(lire("retour-211-salaires.sql"));
ok((await un("select to_regclass('public.paie_employes') t")).t === null && !(await un("select toutes_permissions() t")).t.some((p) => p.startsWith("salaires.")), "les retours effacent tables et droits");
for (const f of MIGS) await db.exec(lire(f));
ok(true, "et les migrations se repassent ensuite");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout passe.");
process.exit(echecs ? 1 : 0);
