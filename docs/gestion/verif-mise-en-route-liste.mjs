// Vérifie la migration 176 (liste « reste à faire » et état « prêt à travailler ») sur un Postgres en mémoire : schema.sql, données de départ,
// toutes les migrations jusqu'à la 175, une organisation existante avec un dossier, puis la 176.
// Ce qui est contrôlé : la reprise marque prête l'organisation qui travaillait déjà ; une agence neuve créée par l'éditeur voit ses étapes et
// passe prête d'elle-même quand l'obligatoire est fait, sans geste de l'éditeur ; seuls l'éditeur et l'administrateur de l'organisation
// lisent l'état ; un membre d'une organisation ne lit rien d'une autre ; la règle SQL donne les mêmes étapes que mise-en-route-calc.mjs ;
// rejeu et retour. Données fictives uniquement.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=<repo>/src/gestion/js/ node verif-mise-en-route-liste.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, autour, horsEtatFinal, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC ? (process.env.GESTION_SRC.startsWith("file:") ? new URL(process.env.GESTION_SRC.replace(/\/?$/, "/")) : pathToFileURL(process.env.GESTION_SRC.replace(/\/?$/, "/"))) : new URL("../../src/gestion/js/", import.meta.url);
const { departModele, codeCourt } = await import(new URL("modeles-metier.mjs", SRC));
const { calculerEtapes, estPrete, listeAccueil, listeVisible, messagePret } = await import(new URL("mise-en-route-calc.mjs", SRC));
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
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
create publication supabase_realtime;
`;
const MIG = "migration-176-mise-en-route.sql";
const RETOUR = "retour-176-mise-en-route.sql";
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const num = (n) => parseInt(n.split("-")[1]);
const migrations = migrationsDuDepot();
ok(migrations.includes(MIG), "la migration 176 est dans la liste");

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of autour(migrations, MIG).avant) await db.exec(lire(f));

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const compte = async (email, meta = null) => (await un("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, meta])).id;
const etat = (u, org) => essaie(u, "select etape, entite_id, obligatoire, fait from etat_mise_en_route($1)", [org]);
const ligne = (rows, etape, entite = null) => rows.find((r) => r.etape === etape && r.entite_id === entite);

// ---- L'organisation existante (données de départ) : ses entreprises, un administrateur, un dossier ---------------------------------------
const A = (await un("select organisation_id from entites order by created_at limit 1")).organisation_id;
const entA = (await db.query("select id from entites where organisation_id = $1 order by created_at", [A])).rows.map((r) => r.id);
const adminA = await compte("admin-a@test");
const membreA = await compte("membre-a@test");
await db.exec(`update profils set organisation_id = '${A}', actif = true, super_admin = (user_id = '${adminA}') where user_id in ('${adminA}', '${membreA}')`);
await db.exec(`insert into clients (id, entite_id, nom) values ('11111111-1111-4111-8111-111111111111', '${entA[0]}', 'Client A')`);
await db.exec(`insert into dossiers (entite_id, ref, client_id) values ('${entA[0]}', 'A-0001', '11111111-1111-4111-8111-111111111111')`);
const editeur = await compte("editeur@test");
await db.exec(`update profils set plateforme = true where user_id = '${editeur}'`);
const reglagesAvant = (await un("select string_agg(valeur::text, '|' order by entite_id) v from reglages")).v;
// La reprise de la 176 ne vise que les organisations créées avant le 30.11.2026 à 00:00 UTC : l'organisation existante l'est en production.
// Ici elle naît au lancement du contrôle ; datée comme en production, le contrôle ne dépend plus du jour où il tourne.
await db.exec(`update organisations set created_at = timestamptz '2026-11-01 00:00:00+00' where id = '${A}'`);

console.log("== Migration 176 et reprise ==");
await db.exec(lire(MIG));
ok(true, "la migration 176 passe après la 175");
ok((await un("select pret_le from organisations where id = $1", [A])).pret_le !== null, "l'organisation qui travaillait déjà est marquée prête par la reprise");
const lu = await etat(adminA, A);
ok(lu.ok && ligne(lu.rows, "pret").fait, "son administrateur lit « prête »");
const accA = listeAccueil(lu.rows || [], { entiteId: entA[0] });
ok(!listeVisible(accA), "la liste n'apparaît pas sur son accueil");
ok(ligne(lu.rows, "pret_vu").fait && !messagePret(accA), "ni le message « prête » (R381-06 : la reprise le marque vu)");
ok((await un("select string_agg(valeur::text, '|' order by entite_id) v from reglages")).v === reglagesAvant, "aucun réglage touché");
const pretA = (await un("select pret_le::text p from organisations where id = $1", [A])).p;
await db.exec(lire(MIG));
ok((await un("select pret_le::text p from organisations where id = $1", [A])).p === pretA, "la migration se rejoue sans changer la date « prête »");
// Puis toutes les migrations suivantes du dépôt (chargeur partagé) : la suite vérifie la base telle qu'elle est aujourd'hui.
for (const f of autour(migrations, MIG).apres) await db.exec(lire(f));
ok(true, `puis les migrations suivantes, jusqu'à ${migrations.at(-1)}`);

console.log("== Une agence neuve, créée par l'éditeur ==");
const adminB = await compte("admin-b@test", { nouvelle_organisation: "true" });
const orgB = await essaie(editeur, "select creer_organisation('Agence B', 'admin-b@test', 'Europe/Lisbon', 'en') as id");
ok(orgB.ok, "l'éditeur crée l'organisation " + (orgB.err || ""));
const B = orgB.rows[0].id;
const d = departModele("travel_planner", { nom: "Agence B", devise: "EUR" });
const inst = await essaie(editeur, "select installer_entreprise($1, $2, $3, $4, $5, $6) as id", [B, "Agence B", codeCourt("Agence B"), JSON.stringify(d.reglages), JSON.stringify(d.roles), JSON.stringify(d.catalogue)]);
ok(inst.ok, "l'éditeur installe sa première entreprise " + (inst.err || ""));
const eB = inst.rows[0].id;
ok((await un("select pret_le from organisations where id = $1", [B])).pret_le === null, "l'agence neuve n'est pas prête");
let vu = await etat(adminB, B);
ok(vu.ok, "son administrateur lit son état " + (vu.err || ""));
const etapes = vu.rows.filter((r) => !["pret", "liste_masquee", "pret_vu"].includes(r.etape)).map((r) => r.etape);
ok(etapes.join() === "identite,logo,paiement,taxes,numerotation,catalogue,equipe,essai", "les étapes, dans l'ordre : " + etapes.join());
ok(ligne(vu.rows, "identite", eB).fait === false && ligne(vu.rows, "catalogue", eB).fait === false, "identité incomplète (adresse vide) et catalogue d'exemple sans prix : à faire");
ok(!ligne(vu.rows, "whatsapp"), "sans l'option WhatsApp, pas d'étape WhatsApp");
ok(!ligne(vu.rows, "site"), "voyages sur mesure, aucune entreprise sur un site : pas d'étape Site (R381-04)");
ok(vu.rows.every((r) => Object.keys(r).sort().join() === "entite_id,etape,fait,obligatoire"), "chaque ligne ne porte que étape, entreprise, obligatoire, fait");
ok(listeVisible(listeAccueil(vu.rows, { entiteId: eB })), "la liste s'affiche sur son accueil");
// R381-11 : une adresse faite de retours à la ligne est vide pour la base comme pour l'outil.
await db.exec(`update reglages set valeur = jsonb_set(jsonb_set(jsonb_set(valeur, '{emetteur,adresse}', '"\\n\\n"'), '{emetteur,contact}', '"x@y.test"'), '{textes,variantes}', '[{"id":"standard","nom":"Standard","corps":"\\n \\t","cloture":""}]') where entite_id = '${eB}'`);
await db.exec(`update reglages set valeur = jsonb_set(valeur, '{paiement,texte}', '"IBAN"') where entite_id = '${eB}'`);
{
  const r = (await etat(adminB, B)).rows;
  const v = (await un("select valeur from reglages where entite_id = $1", [eB])).valeur;
  const js = calculerEtapes({ entreprises: [{ id: eB, reglages: v, catalogue: [], prestations: [] }] });
  ok(v.emetteur.adresse === "\n\n" && !ligne(r, "identite", eB).fait && !js.find((x) => x.etape === "identite").fait, "adresse « \\n\\n » : identité à faire en SQL et en JS");
  ok(!ligne(r, "paiement", eB).fait && !js.find((x) => x.etape === "paiement").fait, "conditions faites de blancs : paiement à faire en SQL et en JS");
}

console.log("== Qui lit, qui coche ==");
ok(!(await etat(adminB, A)).ok, "l'administrateur de B ne lit pas l'état de A");
ok(!(await etat(adminA, B)).ok, "l'administrateur de A ne lit pas l'état de B");
ok(!(await etat(membreA, A)).ok, "un membre qui n'administre pas l'organisation ne lit pas l'état");
ok(!(await etat(null, A)).ok, "sans connexion, rien");
const anon = await (async () => { await db.exec("set role anon;"); try { await db.query("select * from etat_mise_en_route($1)", [A]); return true; } catch { return false; } finally { await db.exec("reset role;"); } })();
ok(!anon, "le rôle anonyme n'appelle pas la fonction");
const parEditeur = await etat(editeur, B);
ok(parEditeur.ok && parEditeur.rows.length === vu.rows.length, "l'éditeur lit les étapes de l'agence");
ok(!(await essaie(editeur, "select * from reglages where entite_id = $1", [eB])).rows.length, "l'éditeur ne lit toujours pas ses réglages");
ok(!(await essaie(adminB, "select mise_en_route_calcul($1)", [A])).ok, "le calcul interne n'est pas appelable");
ok(!(await essaie(adminB, "select cocher_mise_en_route('taxes', $1)", [entA[0]])).ok, "l'administrateur de B ne coche rien chez A");
ok(!(await essaie(editeur, "select cocher_mise_en_route('taxes', $1)", [eB])).ok, "l'éditeur ne coche rien");
ok(!(await essaie(adminB, "select cocher_mise_en_route('identite', $1)", [eB])).ok, "une étape calculée ne se coche pas à la main");
ok(!(await essaie(adminB, "insert into mise_en_route_etapes (organisation_id, entite_id, etape) values ($1, $2, 'taxes')", [B, eB])).ok, "la table ne s'écrit pas directement");
ok(!(await essaie(adminB, "update organisations set pret_le = now() where id = $1", [B])).ok, "« prête » ne s'écrit pas à la main");
exige(await essaie(adminA, "select cocher_mise_en_route('taxes', $1)", [entA[0]]), "ligne 133 : adminA, \"select cocher_mise_en_route('taxes', $1)\", [entA[0]]");
const coA = await essaie(adminB, "select * from mise_en_route_etapes");
ok(coA.ok && coA.rows.length === 0, "un membre de B ne lit aucune étape de A dans la table");
const membreB = await compte("membre-b@test");
await db.exec(`update profils set organisation_id = '${B}', actif = true where user_id = '${membreB}'`);
await db.exec(`insert into membres values ('${membreB}', '${eB}', (select id from roles where entite_id = '${eB}' order by nom limit 1)) on conflict do nothing`);
ok(!(await etat(membreB, A)).ok && !(await etat(membreB, B)).ok, "un membre de B (non administrateur) ne lit l'état ni de A ni de B");
// R381-12 : membreB a un rôle, il compte ; un compte rattaché sans rôle ne compterait pas.
ok(ligne((await etat(adminB, B)).rows, "equipe").fait, "deux personnes avec un rôle : équipe faite");
await db.exec(`delete from membres where user_id = '${membreB}'`);
ok(!ligne((await etat(adminB, B)).rows, "equipe").fait, "un second compte sans rôle ne fait pas une équipe (R381-12)");
await db.exec(`insert into membres values ('${membreB}', '${eB}', (select id from roles where entite_id = '${eB}' order by nom limit 1)) on conflict do nothing`);
ok(!(await essaie(membreB, "select cocher_mise_en_route('taxes', $1)", [eB])).ok, "un membre non administrateur ne coche rien");

console.log("== L'agence fait ses étapes, la base la passe prête ==");
await db.exec(`update reglages set valeur = jsonb_set(jsonb_set(jsonb_set(valeur, '{emetteur,adresse}', '"Rua 1, Lisboa"'), '{paiement,texte}', '"IBAN PT50 0000"'), '{emetteur,contact}', '"hello@agence-b.test"') where entite_id = '${eB}'`);
await db.exec(`update reglages set valeur = jsonb_set(valeur, '{textes,variantes}', '[{"id":"standard","nom":"Standard","corps":"30 % deposit.","cloture":""}]') where entite_id = '${eB}'`);
// R381-12 : un supplément avec prix, une formule à 0 et une prestation inactive ne font pas un catalogue.
await db.exec(`update catalogue set prix = 50 where entite_id = '${eB}' and kind = 'supplement'`);
await db.exec(`update catalogue set prix = 0 where entite_id = '${eB}' and kind = 'formule'`);
await db.exec(`insert into prestations (entite_id, famille, libelle, actif) values ('${eB}', 'autre', 'Inactive', false)`);
ok(!ligne((await etat(adminB, B)).rows, "catalogue", eB).fait, "supplément seul, formule à 0, prestation inactive : catalogue à faire (R381-12)");
await db.exec(`update catalogue set prix = 900 where entite_id = '${eB}' and kind = 'formule'`);
ok((await essaie(adminB, "select cocher_mise_en_route('taxes', $1)", [eB])).ok, "l'administrateur confirme les taxes");
ok((await essaie(adminB, "select cocher_mise_en_route('numerotation', $1)", [eB])).ok, "et la numérotation");
ok((await essaie(adminB, "select cocher_mise_en_route('numerotation', $1)", [eB])).ok, "cocher deux fois ne double rien");
ok((await un("select count(*)::int n from mise_en_route_etapes where organisation_id = $1", [B])).n === 2, "deux étapes confirmées");
vu = await etat(adminB, B);
ok(!ligne(vu.rows, "pret").fait && ligne(vu.rows, "essai").fait === false, "il manque le premier document : pas encore prête");
await db.exec(`insert into clients (id, entite_id, nom) values ('22222222-2222-4222-8222-222222222222', '${eB}', 'Client essai')`);
const dos = await un(`insert into dossiers (entite_id, ref, client_id) values ('${eB}', 'B-0001', '22222222-2222-4222-8222-222222222222') returning id`);
const docB = await un(`insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ('${eB}', '${dos.id}', 'devis', current_date, '{}') returning id`);
ok(!ligne((await etat(adminB, B)).rows, "essai").fait && (await un("select pret_le from organisations where id = $1", [B])).pret_le === null, "un devis en brouillon ne compte pas : pas encore prête (R381-05)");
await db.exec(`update documents set envoye_le = current_date where id = '${docB.id}'`);
ok((await un("select pret_le from organisations where id = $1", [B])).pret_le === null, "rien ne change tant que personne ne lit l'état (aucun déclencheur caché)");
vu = await etat(adminB, B);
ok(ligne(vu.rows, "pret").fait, "à la lecture suivante, l'agence est prête, sans geste de l'éditeur");
ok((await un("select pret_le from organisations where id = $1", [B])).pret_le !== null, "organisations.pret_le est posée");
ok(!listeVisible(listeAccueil(vu.rows, { entiteId: eB })), "la liste disparaît de l'accueil");
ok(messagePret(listeAccueil(vu.rows, { entiteId: eB })), "à la place, le message « votre agence est prête » (R381-06)");
ok((await essaie(adminB, "select cocher_mise_en_route('pret_vu')")).ok && !messagePret(listeAccueil((await etat(adminB, B)).rows, { entiteId: eB })), "fermé, il ne revient plus");
ok(!(await essaie(adminB, "select cocher_mise_en_route('pret_vu', $1)", [eB])).ok, "le message fermé ne porte pas d'entreprise");
ok(!ligne(vu.rows, "logo", eB).fait, "l'étape facultative du logo reste à faire sans bloquer");
ok(ligne((await etat(editeur, B)).rows, "pret").fait, "l'éditeur voit l'agence prête");
exige(await essaie(adminB, "select cocher_mise_en_route('numerotation', $1, false)", [eB]), "ligne 177 : adminB, \"select cocher_mise_en_route('numerotation', $1, false)\", [eB]");
ok(ligne((await etat(adminB, B)).rows, "pret").fait, "décocher une étape ensuite ne retire pas « prête »");
exige(await essaie(adminB, "select cocher_mise_en_route('numerotation', $1)", [eB]), "ligne 179 : adminB, \"select cocher_mise_en_route('numerotation', $1)\", [eB]");

console.log("== Masquer la liste, option WhatsApp, seconde entreprise ==");
const adminC = await compte("admin-c@test", { nouvelle_organisation: "true" });
const C = (await essaie(editeur, "select creer_organisation('Agence C', 'admin-c@test', 'Europe/Paris', 'fr') as id")).rows[0].id;
const dC = departModele("transfers", { nom: "Agence C", devise: "EUR" });
const eC = (await essaie(editeur, "select installer_entreprise($1, $2, $3, $4, $5, $6) as id", [C, "Agence C", codeCourt("Agence C"), JSON.stringify(dC.reglages), JSON.stringify(dC.roles), JSON.stringify(dC.catalogue)])).rows[0].id;
await db.exec(`update organisations set options = array['whatsapp'] where id = '${C}'`);
let vc = await etat(adminC, C);
ok(!ligne(vc.rows, "paiement", eC) && !ligne(vc.rows, "taxes", eC), "transferts : ni paiement ni taxes (le client paie le chauffeur)");
ok(ligne(vc.rows, "whatsapp") && !ligne(vc.rows, "whatsapp").obligatoire && !ligne(vc.rows, "whatsapp").fait, "option WhatsApp prise : étape facultative, à faire (R381-02 : le numéro se relie avec l'éditeur)");
await db.exec(`insert into whatsapp_reglages (organisation_id, numero) values ('${C}', '+33600000000') on conflict (organisation_id) do update set numero = excluded.numero`);
ok(ligne((await etat(adminC, C)).rows, "whatsapp").fait, "numéro connu : WhatsApp relié");
await db.exec(`update whatsapp_reglages set etat_compte = 'ACCOUNT_OFFBOARDED' where organisation_id = '${C}'`);
ok(!ligne((await etat(adminC, C)).rows, "whatsapp").fait, "compte retiré : WhatsApp à refaire");
// R381-01 : masquer la liste quand la numérotation n'est pas confirmée laisserait l'agence sans issue (elle ne se coche que dans la liste).
const refus = await essaie(adminC, "select cocher_mise_en_route('liste_masquee')");
ok(!refus.ok && /taxes et la numérotation/.test(refus.err), "la base refuse de masquer tant qu'une étape de la liste seule reste à faire");
ok(!ligne((await etat(adminC, C)).rows, "liste_masquee").fait, "la liste reste visible");
ok((await essaie(adminC, "select cocher_mise_en_route('numerotation', $1)", [eC])).ok, "l'administrateur confirme la numérotation");
ok((await essaie(adminC, "select cocher_mise_en_route('liste_masquee')")).ok, "puis peut masquer la liste");
vc = await etat(adminC, C);
ok(ligne(vc.rows, "liste_masquee").fait && !listeVisible(listeAccueil(vc.rows, { entiteId: eC })) && !ligne(vc.rows, "pret").fait, "liste masquée, organisation toujours pas prête");
ok(!(await essaie(adminC, "select cocher_mise_en_route('liste_masquee', $1)", [eC])).ok, "masquer la liste ne porte pas d'entreprise");
ok((await essaie(adminC, "select cocher_mise_en_route('liste_masquee', null, false)")).ok && !ligne((await etat(adminC, C)).rows, "liste_masquee").fait, "et la remontre");
// Seconde entreprise de B : ses étapes obligatoires comptent, B déjà prête le reste.
const e2 = (await un(`insert into entites (organisation_id, nom, slug) values ('${B}', 'Agence B Tours', 'b-tours') returning id`)).id;
await db.exec(`insert into reglages (entite_id, valeur) values ('${e2}', '{}')`);
const vb = await etat(adminB, B);
ok(ligne(vb.rows, "identite", e2) && !ligne(vb.rows, "identite", e2).fait && ligne(vb.rows, "pret").fait, "une seconde entreprise a ses étapes ; l'agence reste prête");
// Transferts qui publient sur un site : l'étape Site apparaît, faite à la première demande reçue.
ok(!ligne((await etat(adminC, C)).rows, "site"), "transferts sans site : pas d'étape Site");
await db.exec(`update entites set publie_site = true where id = '${eC}'`);
ok(ligne((await etat(adminC, C)).rows, "site") && !ligne((await etat(adminC, C)).rows, "site").fait, "transferts qui publient : étape Site, à faire");
ok(listeAccueil(vb.rows, { entiteId: eB }).autresEntreprises > 0, "l'accueil de la première compte ce qui reste dans l'autre");
// Une entreprise désactivée sort du calcul : une agence neuve dont la seule entreprise en retard est désactivée devient prête.
const adminD = await compte("admin-d@test", { nouvelle_organisation: "true" });
const D = (await essaie(editeur, "select creer_organisation('Agence D', 'admin-d@test', 'Europe/Paris', 'fr') as id")).rows[0].id;
const eD = (await essaie(editeur, "select installer_entreprise($1, $2, $3, $4, $5, $6) as id", [D, "Agence D", codeCourt("Agence D"), JSON.stringify(d.reglages), JSON.stringify(d.roles), JSON.stringify(d.catalogue)])).rows[0].id;
await db.exec(`update reglages set valeur = (select valeur from reglages where entite_id = '${eB}') where entite_id = '${eD}'`);
await db.exec(`update catalogue set prix = 500 where entite_id = '${eD}' and kind = 'formule'`);
exige(await essaie(adminD, "select cocher_mise_en_route('taxes', $1)", [eD]), "ligne 220 : adminD, \"select cocher_mise_en_route('taxes', $1)\", [eD]");
exige(await essaie(adminD, "select cocher_mise_en_route('numerotation', $1)", [eD]), "ligne 221 : adminD, \"select cocher_mise_en_route('numerotation', $1)\", [eD]");
await db.exec(`insert into clients (id, entite_id, nom) values ('55555555-5555-4555-8555-555555555555', '${eD}', 'Client D')`);
const dosD = await un(`insert into dossiers (entite_id, ref, client_id) values ('${eD}', 'D-0001', '55555555-5555-4555-8555-555555555555') returning id`);
await db.exec(`insert into documents (entite_id, dossier_id, type, date_emission, envoye_le, contenu) values ('${eD}', '${dosD.id}', 'devis', current_date, current_date, '{}')`);
const eD2 = (await un(`insert into entites (organisation_id, nom, slug) values ('${D}', 'Agence D bis', 'd-bis') returning id`)).id;
await db.exec(`insert into reglages (entite_id, valeur) values ('${eD2}', '{}')`);
ok(!ligne((await etat(adminD, D)).rows, "pret").fait, "une seconde entreprise active pas réglée bloque « prête »");
await db.exec(`update entites set actif = false where id = '${eD2}'`);
// R381-02 : l'option WhatsApp prise, sans numéro relié, ne bloque pas « prête » (le numéro se relie avec l'éditeur).
await db.exec(`update organisations set options = array['whatsapp'] where id = '${D}'`);
const vD = await etat(adminD, D);
ok(!ligne(vD.rows, "identite", eD2) && ligne(vD.rows, "pret").fait, "désactivée, elle sort de la liste et l'agence passe prête, option WhatsApp prise sans numéro relié");

console.log("== La règle SQL et mise-en-route-calc.mjs donnent les mêmes étapes ==");
for (const [org, admin] of [[A, adminA], [B, adminB], [C, adminC]]) {
  const base = (await etat(admin, org)).rows.filter((r) => !["pret", "liste_masquee", "pret_vu"].includes(r.etape));
  const ents = (await db.query("select id, actif, publie_site from entites where organisation_id = $1 order by created_at, id", [org])).rows;
  const entreprises = [];
  for (const { id, actif, publie_site } of ents) {
    entreprises.push({
      id,
      actif,
      publie_site,
      reglages: ((await un("select valeur from reglages where entite_id = $1", [id])) || {}).valeur || {},
      catalogue: (await db.query("select actif, kind, prix from catalogue where entite_id = $1", [id])).rows,
      prestations: (await db.query("select actif from prestations where entite_id = $1", [id])).rows,
    });
  }
  const js = calculerEtapes({
    entreprises,
    humaines: (await db.query("select etape, entite_id from mise_en_route_etapes where organisation_id = $1", [org])).rows,
    profils: (await db.query("select p.actif, p.super_admin, exists (select 1 from membres m join entites e on e.id = m.entite_id where m.user_id = p.user_id and e.organisation_id = $1) membre from profils p where p.organisation_id = $1", [org])).rows,
    demandesSite: (await un("select count(*)::int n from demandes_site d join entites e on e.id = d.entite_id where e.organisation_id = $1", [org])).n,
    documents: (await db.query("select d.envoye_le from documents d join entites e on e.id = d.entite_id where e.organisation_id = $1", [org])).rows,
    reservations: (await db.query("select r.details from reservations r join entites e on e.id = r.entite_id where e.organisation_id = $1", [org])).rows,
    options: (await un("select options from organisations where id = $1", [org])).options,
    whatsapp: (await un("select numero, etat_compte from whatsapp_reglages where organisation_id = $1", [org])) || null,
  });
  const cle = (l) => `${l.etape}:${l.entite_id || "-"}:${l.obligatoire}:${l.fait}`;
  const trie = (xs) => xs.map(cle).sort().join("\n");
  ok(trie(base) === trie(js), `mêmes étapes en SQL et en JS (${base.length} lignes)` + (trie(base) === trie(js) ? "" : `\nSQL:\n${trie(base)}\nJS:\n${trie(js)}`));
  // A est prête par la reprise et B le reste après sa seconde entreprise : le verdict se compare chez C, encore en cours.
  if (org === C) ok(estPrete(js) === ligne((await etat(admin, org)).rows, "pret").fait, "même verdict « prête »");
}

console.log("== Retour ==");
horsEtatFinal("retour arrière et rejeu de la migration 176", 2);
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire(RETOUR));
ok(!(await un("select count(*)::int n from information_schema.columns where table_name = 'organisations' and column_name = 'pret_le'")).n, "pret_le retirée");
ok(!(await un("select to_regclass('mise_en_route_etapes') t")).t, "table retirée");
// Même raison qu'en tête : B, créée pendant le contrôle, est datée d'avant la borne de la reprise.
await db.exec(`update organisations set created_at = timestamptz '2026-11-01 00:00:00+00' where id = '${B}'`);
await db.exec(lire(MIG));
for (const f of AVEC_LISTES) await db.exec(lire(f));
ok((await un("select pret_le from organisations where id = $1", [A])).pret_le !== null && (await un("select pret_le from organisations where id = $1", [B])).pret_le !== null, "rejouée après le retour : les organisations qui ont des dossiers sont prêtes");
ok((await un("select pret_le from organisations where id = $1", [C])).pret_le === null, "celle qui n'en a pas ne l'est pas");

await db.close();
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
