// Vérifie la migration 285 sur un Postgres en mémoire : la devise d'un dossier encaissé ne change plus (tous les chemins), la marge d'un
// dossier en devise étrangère ne se calcule qu'avec le prix converti, la base et l'outil (cibleAgence) d'accord, retour et rejeu.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-devises.mjs <repo>/docs/gestion/verif-migrations.mjs . && GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-devises.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC || "../src/gestion/js/";
const { cibleAgence } = await import(SRC + "fiduciaire-calc.mjs");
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
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const M285 = "migration-285-devises-justes.sql";
const sql = (f) => fs.readFileSync(W + f, "utf8");
const db = new PGlite();
await db.exec(harnais);
await db.exec((sql("schema.sql") + sql("donnees-ztp-depart.sql")).replace("create extension if not exists pgcrypto;", ""));
for (const f of migrationsDuDepot()) await db.exec(sql(f));

const un = async (q, p = []) => (await db.query(q, p)).rows[0];
const tous = async (q, p = []) => (await db.query(q, p)).rows;
const essaie = async (userId, q, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { const r = await db.query(q, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};

const ent = (await un("select id from entites where slug = 'secret'")).id;
await db.exec(`update reglages set valeur = valeur || '{"fiduciaire":{"disponible":true,"actif":true},"devise":"THB","fonctionnement":"excursions","emetteur":{"nom":"Agence test","adresse":"1 rue du Test"},"paiement":{"texte":"compte fictif"}}'::jsonb where entite_id = '${ent}'`);
const U = {};
for (const k of ["anais", "mook"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
const base = ["clients.lire", "dossiers.lire", "dossiers.ecrire", "finances.voir", "partenaires.lire"];
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values
  ('${ent}', 'Resp', 'toute', array['${[...base, "documents.ecrire", "documents.supprimer", "paiements.ecrire", "dossiers.supprimer", "partenaires.nets", "fiduciaire.preparer", "fiduciaire.gerer"].join("','")}']),
  ('${ent}', 'Prep', 'toute', array['${[...base, "fiduciaire.preparer"].join("','")}'])`);
await db.exec(`insert into membres values ('${U.anais}', '${ent}', (select id from roles where entite_id = '${ent}' and nom = 'Resp'))`);
await db.exec(`insert into membres values ('${U.mook}', '${ent}', (select id from roles where entite_id = '${ent}' and nom = 'Prep'))`);

const cli = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Jane', 'Example') returning id", [ent])).id;
const part = (await un("insert into partenaires (entite_id, nom, contact) values ($1, 'Boats Test', '{\"adresse\":\"1 Moo 2\"}') returning id", [ent])).id;
let nd = 0;
const dossier = async () => (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [ent, `EX-2026-${String(++nd).padStart(3, "0")}`, cli])).id;
const doc = async (d, type, devise, total) => (await un("insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, $3, '2026-11-01', $4) returning id",
  [ent, d, type, JSON.stringify({ devise, lignes: [{ id: "l1", kind: "ligne", libelle: "x", unite: total, qte: 1 }] })])).id;
const paye = (d, montant) => db.exec(`insert into paiements (entite_id, dossier_id, date, montant) values ('${ent}', '${d}', '2026-11-08', ${montant})`);
const devise = async (d) => (await un("select devise from dossiers_resume where dossier_id = $1", [d])).devise;
const changer = (id, dev) => essaie(U.anais, "update documents set contenu = contenu || jsonb_build_object('devise', $2::text) where id = $1 returning id", [id, dev]);

console.log("1. La devise d'un dossier encaissé");
{
  const d = await dossier();
  const f = await doc(d, "facture", "EUR", 165);
  let r = await changer(f, "THB");
  ok(r.ok && (await devise(d)) === "THB", "sans paiement, la devise change");
  await changer(f, "EUR");
  await paye(d, 165);
  r = await changer(f, "THB");
  ok(!r.ok && /devise_paiements:EUR/.test(r.err), `avec un paiement, refusé (${r.ok ? "passé" : r.err})`);
  ok((await devise(d)) === "EUR", "rien n'a bougé après le refus");
  r = await essaie(U.anais, "insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'facture', '2026-12-01', '{\"devise\":\"THB\"}') returning id", [ent, d]);
  ok(!r.ok && /devise_paiements/.test(r.err), "une nouvelle facture dans une autre devise est refusée");
  r = await essaie(U.anais, "insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'devis', '2026-12-01', '{\"devise\":\"THB\"}') returning id", [ent, d]);
  ok(r.ok, "un devis dans une autre devise passe : la facture fait foi");
  r = await essaie(U.anais, "delete from documents where id = $1 returning id", [f]);
  ok(!r.ok && /devise_paiements/.test(r.err), `supprimer la facture quand le devis est dans une autre devise est refusé (${r.ok ? r.rows.length + " ligne(s)" : r.err})`);
  r = await essaie(U.anais, "update documents set contenu = contenu || '{\"colonnes\":\"total\"}' where id = $1 returning id", [f]);
  ok(r.ok, "modifier la facture sans toucher à la devise passe");
  await db.exec(`update documents set contenu = contenu || '{"devise":"CHF"}' where id = '${f}'`);
  ok((await devise(d)) === "CHF", "sans utilisateur connecté (reprise, restauration), rien n'est contrôlé");
  await db.exec(`update documents set contenu = contenu || '{"devise":"EUR"}' where id = '${f}'`);
  r = await essaie(U.anais, "delete from dossiers where id = $1 returning id", [d]);
  ok(r.ok && r.rows.length === 1, `un dossier encaissé aux documents de deux devises se supprime encore (${r.ok ? r.rows.length : r.err})`);
}

console.log("2. La marge d'un dossier en devise étrangère");
const service = async (dev, vente, net) => {
  const d = await dossier();
  await doc(d, "facture", dev, vente);
  await paye(d, vente);
  const r = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente) values ($1, $2, $3, '4 Islands', '2026-11-23', $4) returning id", [ent, d, part, vente])).id;
  await db.query("insert into reservations_nets (entite_id, reservation_id, net_prevu, net_paye, paye_le) values ($1, $2, $3, $3, '2026-11-25') on conflict (reservation_id) do update set net_prevu = $3, net_paye = $3, paye_le = '2026-11-25'", [ent, r, net]);
  return { d, r };
};
const calcul = async (r) => (await essaie(U.anais, "select fiduciaire_calcul($1) as c", [r])).rows[0].c;
const aPreparer = async (r) => (await essaie(U.anais, "select * from fiduciaire_a_preparer()", [])).rows.find((x) => x.reservation_id === r) || null;
const lignesReleve = async () => (await essaie(U.anais, "select fiduciaire_releve_lignes($1, '2026-11-01') as l", [ent])).rows[0].l;
const eur = await service("EUR", 165, 1600);
const thb = await service("THB", 2400, 1600);
{
  let c = await calcul(eur.r);
  ok(!c.pret && c.manque.includes("prix_vente_devise") && !c.manque.includes("prix_vente"), `dossier en euros : rien à facturer sans prix converti (${JSON.stringify(c.manque)})`);
  ok(c.devise_vente === "EUR" && c.vente_convertie === null, "le calcul dit la devise du dossier");
  const def = (await un("select pg_get_functiondef('public.fiduciaire_calcul(uuid)'::regprocedure) as d")).d;
  ok(/greatest\(n\.commission_recue_le, n\.commission_partielle_le\)/.test(def), "la règle de la 222 sur la date de la commission est gardée");
  const t = await calcul(thb.r);
  ok(t.pret && Number(t.cible) === 800 && !("devise_vente" in t), "dossier en bahts : inchangé (marge 800)");
  let a = await aPreparer(eur.r);
  ok(a && a.type === null && a.manque.join() === "prix_vente_devise", "« À préparer » le montre, sans montant");
  let r = await essaie(U.anais, "select emettre_facture_fiduciaire($1, null, null)", [eur.r]);
  ok(!r.ok, "émettre est refusé");
  r = await essaie(U.mook, "select fiduciaire_vente_convertie($1, 6600, null)", [eur.r]);
  ok(!r.ok && /Droit insuffisant/.test(r.err), "sans le droit « prix nets », la saisie est refusée");
  r = await essaie(U.anais, "select fiduciaire_vente_convertie($1, -5, null)", [eur.r]);
  ok(!r.ok, "un montant négatif est refusé");
  r = await essaie(U.anais, "select fiduciaire_vente_convertie($1, 100, null)", [thb.r]);
  ok(!r.ok && /devise de l'entreprise/.test(r.err), "rien à convertir sur un dossier en bahts");
  r = await essaie(U.anais, "select fiduciaire_vente_convertie($1, 6600, null) as v", [eur.r]);
  ok(r.ok && Number(r.rows[0].v) === 6600, `prix converti noté (${r.ok ? r.rows[0].v : r.err})`);
  r = await essaie(U.anais, "select fiduciaire_vente_convertie($1, 7000, null)", [eur.r]);
  ok(!r.ok && /a changé/.test(r.err), "une saisie faite sur une ancienne valeur est refusée");
  c = await calcul(eur.r);
  const n = await un("select * from reservations_nets where reservation_id = $1", [eur.r]);
  const js = cibleAgence({ statut: "confirme", paye_sur_place: false, montant_vente: 165, devise_etrangere: "EUR" }, { net_prevu: 1600, net_paye: 1600, paye_le: "2026-11-25", vente_convertie: Number(n.vente_convertie) }, { regle: true, date: "2026-11-08" }, 0);
  ok(c.pret && Number(c.cible) === 5000 && js.cible === 5000 && js.pret, `marge = 6 600 moins 1 600 = 5 000, base et outil d'accord (${c.cible} / ${js.cible})`);
  a = await aPreparer(eur.r);
  ok(a && a.type === "facture" && Number(a.montant) === 5000 && a.devise === "THB", "« À préparer » propose THB 5 000");
  const l = await lignesReleve();
  const le = l.find((x) => x.reservation_id === eur.r), lt = l.find((x) => x.reservation_id === thb.r);
  ok(Number(le.vente) === 6600 && Number(le.vente_origine) === 165 && le.devise_vente === "EUR" && Number(le.remise) === 0, "relevé : vente convertie, prix d'origine à part");
  ok(Number(lt.vente) === 2400 && !("devise_vente" in lt) && !("vente_origine" in lt), "relevé : une ligne en bahts n'a aucune clé de plus");
  r = await essaie(U.anais, "select emettre_facture_fiduciaire($1, null, null) as id", [eur.r]);
  ok(r.ok, `la facture s'émet (${r.ok ? "ok" : r.err})`);
  r = await essaie(U.anais, "select fiduciaire_vente_convertie($1, 6000, 6600)", [eur.r]);
  a = await aPreparer(eur.r);
  ok(r.ok && a && a.type === "avoir" && Number(a.montant) === 600, "prix corrigé après coup : un avoir de 600 se propose");
  r = await essaie(U.anais, "select fiduciaire_vente_convertie($1, null, 6000)", [eur.r]);
  a = await aPreparer(eur.r);
  ok(r.ok && a && a.a_revoir && a.manque.includes("prix_vente_devise"), "prix retiré : la facture émise sort « à revoir »");
}

console.log("2 bis. Un prix converti périmé, et la commission calculée d'après la vente");
{
  const s = await service("EUR", 165, 1600);
  await essaie(U.anais, "select fiduciaire_vente_convertie($1, 6600, null)", [s.r]);
  await essaie(U.anais, "select emettre_facture_fiduciaire($1, null, null)", [s.r]);
  await db.exec(`update reservations set montant_vente = 80 where id = '${s.r}'`);
  const c = await calcul(s.r);
  const a = await aPreparer(s.r);
  ok(!c.pret && c.manque.includes("prix_vente_devise") && c.vente_convertie_perimee === true, "le prix de vente change : le prix converti ne vaut plus");
  ok(a && a.a_revoir, "la facture déjà émise sort « à revoir »");
  const r = await essaie(U.anais, "select fiduciaire_vente_convertie($1, 3200, 6600)", [s.r]);
  const c2 = await calcul(s.r);
  ok(r.ok && c2.pret && Number(c2.cible) === 1600 && c2.vente_convertie_perimee === false, "noté de nouveau : le calcul repart");

  await db.query("update partenaires_prives set commission_regle = '{\"type\":\"pourcent_vente\",\"valeur\":10}' where partenaire_id = $1", [part]);
  await db.query("insert into partenaires_prives (partenaire_id, entite_id, commission_regle) values ($1, $2, '{\"type\":\"pourcent_vente\",\"valeur\":10}') on conflict (partenaire_id) do nothing", [part, ent]);
  const surPlace = async (dev) => {
    const d = await dossier();
    await doc(d, "facture", dev, 100);
    return (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place) values ($1, $2, $3, 'Dive', '2026-11-23', 100, true) returning id", [ent, d, part])).id;
  };
  const prevue = async (id) => ((await un("select commission_prevue as c from reservations_nets where reservation_id = $1", [id])) || {}).c ?? null;
  ok(Number(await prevue(await surPlace("THB"))) === 10, "en bahts : 10 % de la vente");
  ok((await prevue(await surPlace("EUR"))) === null, "en euros : pas de commission calculée sur le prix en euros");
  // La devise se fixe après le service : la commission calculée suit.
  const d = await dossier();
  const rr = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place) values ($1, $2, $3, 'Dive', '2026-11-23', 100, true) returning id", [ent, d, part])).id;
  ok(Number(await prevue(rr)) === 10, "sans document : calculée dans la monnaie de l'entreprise");
  await doc(d, "facture", "EUR", 100);
  ok((await prevue(rr)) === null, "la facture en euros arrive : la commission calculée se retire");
  await db.query("update reservations_nets set commission_prevue = 350 where reservation_id = $1", [rr]);
  await db.exec(sql(M285));
  ok(Number(await prevue(rr)) === 350, "une commission saisie à la main reste, même en rejouant la migration");

  // Le rattrapage ne touche jamais une commission à montant fixe, même calculée avec une règle changée depuis.
  const regle = (r) => db.query("update partenaires_prives set commission_regle = $2 where partenaire_id = $1", [part, JSON.stringify(r)]);
  await regle({ type: "fixe_reservation", valeur: 50 });
  const fixe = await surPlace("EUR");
  await regle({ type: "fixe_reservation", valeur: 80 });
  await db.exec(sql(M285));
  ok(Number(await prevue(fixe)) === 50, "montant fixe calculé : gardé tel quel par la migration");
  await regle({ type: "pourcent_vente", valeur: 10 });
  // La devise revient dans celle de l'entreprise avant tout paiement : la commission se recalcule, le net ne bouge pas.
  const d2 = await dossier();
  const f2 = await doc(d2, "facture", "THB", 100);
  const r2 = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, montant_vente, paye_sur_place) values ($1, $2, $3, 'Dive', '2026-11-23', 100, true) returning id", [ent, d2, part])).id;
  await changer(f2, "EUR");
  const retiree = await prevue(r2);
  await changer(f2, "THB");
  ok(retiree === null && Number(await prevue(r2)) === 10, "devise changée puis rendue : la commission part puis revient");
}

console.log("2 ter. L'effacement d'une personne n'est jamais bloqué");
{
  const d = await dossier();
  const dv = await doc(d, "devis", "EUR", 100);
  await doc(d, "facture_locale", "THB", 4000);
  await paye(d, 50);
  const bloque = await essaie(U.anais, "delete from documents where id = $1 returning id", [dv]);
  ok(!bloque.ok && /devise_paiements/.test(bloque.err), "hors effacement, supprimer le devis encaissé reste refusé");
  await db.exec(`select set_config('request.jwt.claim.sub', '${U.anais}', false), set_config('gestion.effacement', 'oui', false); delete from documents where id = '${dv}'; select set_config('gestion.effacement', '', false), set_config('request.jwt.claim.sub', '', false)`);
  ok((await tous("select 1 from documents where id = $1", [dv])).length === 0, "pendant l'effacement, le devis part");
}

console.log("3. Rejeu et retour");
{
  const avant = (await un("select md5(pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure)) a, md5(pg_get_functiondef('public.fiduciaire_releve_lignes(uuid,date)'::regprocedure)) b, md5(pg_get_functiondef('public.fiduciaire_a_preparer()'::regprocedure)) c"));
  await db.exec(sql(M285));
  const apres = (await un("select md5(pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure)) a, md5(pg_get_functiondef('public.fiduciaire_releve_lignes(uuid,date)'::regprocedure)) b, md5(pg_get_functiondef('public.fiduciaire_a_preparer()'::regprocedure)) c"));
  ok(JSON.stringify(avant) === JSON.stringify(apres), "rejouer la 285 ne change rien");
  horsEtatFinal("retour de la 285 : refusé avec un prix noté, sinon l'outil d'avant marche tel quel", 3);
  await essaie(U.anais, "select fiduciaire_vente_convertie($1, 6600, null)", [eur.r]);
  let refus = "";
  try { await db.exec(sql("retour-285-devises-justes.sql")); } catch (e) { refus = e.message; await db.exec("rollback"); }
  ok(/prix convertis sont notés/.test(refus), "retour refusé tant qu'un prix converti est noté");
  await db.exec("update reservations_nets set vente_convertie = null");
  await db.exec(sql("retour-285-devises-justes.sql"));
  const reste = await tous("select proname from pg_proc where proname in ('devise_entreprise', 'devise_vente_etrangere', 'releve_vente_convertie', 'fiduciaire_vente_convertie', 'garder_devise_dossier', 'vente_convertie_valable', 'suivre_devise_dossier', 'commissions_sur_vente')");
  ok(reste.length === 0, "retour : les fonctions ajoutées sont parties");
  const def = (await un("select pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure) || pg_get_functiondef('public.fiduciaire_releve_lignes(uuid,date)'::regprocedure) || pg_get_functiondef('public.fiduciaire_a_preparer()'::regprocedure) as d")).d;
  ok(!/devise_vente_etrangere|releve_vente_convertie|prix_vente_devise/.test(def), "retour : les fonctions de la fiduciaire sont revenues");
  const c = await calcul(thb.r);
  const defCalcul = (await un("select pg_get_functiondef('public.fiduciaire_calcul(uuid)'::regprocedure) as d")).d;
  ok(c && Number(c.cible) === 800 && /commission_partielle_le/.test(defCalcul) && !/devise_vente/.test(defCalcul), "retour : le calcul marche toujours, avec la règle de la 222");
  await db.exec(sql(M285));
  ok((await calcul(eur.r)).manque.includes("prix_vente_devise"), "la 285 se rejoue après son retour");
}
console.log(echecs ? `${echecs} ECHEC(S)` : "tout est ok");
process.exit(echecs ? 1 : 0);
