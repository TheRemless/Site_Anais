// Vérifie la migration 217 (module Banque : plafonds, devise, verrou) sur un Postgres en mémoire, toutes les migrations dans l'ordre.
// Données inventées. Cas :
//   * RB-01 : net prévu 600, 250 notés payés, rien de rapproché : la sortie de 350 puis celle de 250 se rapprochent, 1 de plus est refusé ;
//     net payé plus que prévu ; commission reçue en partie ; commission soldée au-dessous du prévu ; paiement de client inchangé ;
//   * RB-05 : net, commission, paiement et dépense en CHF refusés sur un compte en THB par un appel direct ; un dossier facturé en THB par une
//     entreprise en CHF passe ; remboursement reçu d'un partenaire non comparé ; devise jamais réglée : acceptée ;
//   * RB-02 : banque_nets_sortis, exactement les nets que la personne lit déjà (droits, portée « mes dossiers », entreprise, organisation) ;
//   * retour puis rejeu ; puis les deux ordres avec la migration 236 (paiements des partenaires) si elle est là ou si GESTION_SQL_236 donne son dossier.
// SANS_217=1 : la 217 n'est pas jouée, les cas qu'elle corrige doivent échouer (preuve du défaut).
//   GESTION_SQL=<repo>/docs/gestion/ node verif-banque-217.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, horsEtatFinal, AVEC_LISTES } from "./verif-migrations.mjs";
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
const lire = (f, dossier = W) => fs.readFileSync(dossier + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M217 = "migration-217-banque-plafonds.sql";
const R217 = "retour-217-banque-plafonds.sql";
const M236 = "migration-236-paiements-partenaires.sql";
// La 255 (la Banque note le paiement du partenaire) demande la 217 et la 236 : elle se joue après les deux, quel que soit leur ordre.
const M255 = "migration-255-nets-suivi-banque.sql";
// La 261 (réponses de la comptabilité) demande la 255 : elle la suit partout, ou reste dehors avec elle.
const M261 = "migration-261-comptabilite-reponses.sql";
// La 263 (cartes d'argent de l'Assistant) demande la 255 et la 261 : elle les suit aussi.
const M263 = "migration-263-cartes-argent.sql";
// La 270 et la 271 (carte d'annulation de l'Assistant, défaire) demandent la 263 : elles la suivent aussi.
const M270 = "migration-270-annulation-groupee.sql";
const M271 = "migration-271-defaire-cartes.sql";
// Les 300 à 302 (cartes de correction de l'Assistant) demandent la 263 : elles la suivent aussi.
const M300 = "migration-300-cartes-corrections.sql";
const M301 = "migration-301-correction.sql";
const M302 = "migration-302-fusion-carte.sql";
const CORRECTIONS = [M300, M301, M302];
const migrations = migrationsDuDepot();
const W236 = [W, process.env.GESTION_SQL_236].find((d) => d && fs.existsSync(d + M236));

async function scenario(nom, ordre) {
  console.log(`\n== ${nom}`);
  const db = new PGlite();
  await db.exec(harnais);
  await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  // Dans l'ordre des numéros, la 217 deux fois à sa place. « 236 puis 217 » : la 217 jouée en dernier, sur une base qui a déjà la 236.
  const derniere = ordre.join() === "236,217";
  const avec255 = ordre.includes(217) && ordre.includes(236) && migrations.includes(M255);
  const sans = [...(ordre.includes(217) && !derniere ? [] : [M217]), ...(ordre.includes(236) ? [] : [M236]), ...(avec255 && !derniere ? [] : [M255, M261, M263, M270, M271, ...CORRECTIONS])];
  // Chaîne incomplète ou dans un autre ordre : les 320 et 321, qui demandent toutes les précédentes, n'y entrent qu'en dernier.
  if (sans.length) sans.push(...AVEC_LISTES);
  for (const f of avecRejeu(migrations, M217).filter((x) => !sans.includes(x))) await db.exec(lire(f, f === M236 ? W236 : W));
  if (derniere) for (let i = 0; i < 2; i++) await db.exec(lire(M217));
  if (derniere && avec255) for (const f of [M255, M261, M263, M270, M271, ...CORRECTIONS, ...AVEC_LISTES].filter((x) => migrations.includes(x))) await db.exec(lire(f));
  const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  async function essaie(userId, sql, params = []) {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
    try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
    catch (e) { return { ok: false, err: e.message }; }
    finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
  }
  const Z = (await un("select organisation_editrice() id")).id;
  await db.query("update organisations set options = array(select distinct unnest(options || array['banque'])) where id = $1", [Z]);
  const ents = (await db.query("select id, slug from entites where organisation_id = $1 order by ordre", [Z])).rows;
  const THB = ents.find((e) => e.slug === "secret").id;
  const CHF = ents.find((e) => e.slug !== "secret").id;
  const SANS = (await un("insert into entites (nom, slug, organisation_id) values ('Sans devise', 'sans-devise', $1) returning id", [Z])).id;
  const devise = async (e, d) => db.query("insert into reglages (entite_id, valeur) values ($1, jsonb_build_object('devise', $2::text)) on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [e, d]);
  await devise(THB, "THB"); await devise(CHF, "CHF"); await devise(SANS, "");
  const compte = async (email, org, admin = false) => {
    const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
    await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
    return id;
  };
  const admin = await compte("admin@essai.local", Z, true);
  const role = async (ent, n, permissions, portee = "toute") => (await un("insert into roles (entite_id, nom, permissions, portee) values ($1, $2, $3, $4) returning id", [ent, n, permissions, portee])).id;
  const personne = async (n, permissions, portee) => { const u = await compte(`${n}@essai.local`, Z); await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, THB, await role(THB, n, permissions, portee)]); return u; };
  const A = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{banque}') returning id")).id;
  const adminA = await compte("admin-a@essai.local", A, true);
  const nets = await personne("nets", ["partenaires.nets", "dossiers.lire"]);
  const sansDossiers = await personne("sans-dossiers", ["partenaires.nets"]);
  const banque = await personne("banque", ["banque.voir", "dossiers.lire"]);
  const mesDossiers = await personne("mes-dossiers", ["partenaires.nets", "dossiers.lire"], "mes_dossiers");
  const CPT = (await essaie(admin, "select banque_compte_enregistrer($1) id", [{ entite_id: THB, format: "krungthai", banque: "Banque Essai", libelle: "Courant", numero: "111-1-11111-1", devise: "THB", titulaire: "Société Essai" }])).rows[0].id;
  const IMP = (await un(`insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, fichier, empreinte, solde_debut, solde_fin, entrees, montant_entrees, sorties, montant_sorties, importe_par)
    values ($1, $2, $3, '2026-11', 'xls', 'essai.xls', repeat('a', 64), 1000, 1000, 0, 0, 0, 0, $4) returning id`, [Z, THB, CPT, admin])).id;
  let rang = 0;
  const mv = async (montant, date = "2026-11-16") => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte)
    values ($1, $2, $3, $4, $5, $6, '20:41', 'NBSDT', 'essai', $7, 0, '{}', $8) returning id`, [IMP, CPT, Z, THB, ++rang, date, montant, `e${rang}`])).id;
  const dossier = async (ent) => (await un("insert into dossiers (entite_id, client_id, ref) values ($1, $2, $3) returning id", [ent, (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Client', 'Essai') returning id", [ent])).id, `E-${++rang}-${ent.slice(0, 4)}`])).id;
  const D = { [THB]: await dossier(THB), [CHF]: await dossier(CHF), [SANS]: await dossier(SANS) };
  const net = async (ent, valeurs) => {
    const r = (await un("insert into reservations (entite_id, dossier_id, libelle, date_service, montant_vente) values ($1, $2, 'Service essai', '2026-11-10', 5000) returning id", [ent, D[ent]])).id;
    const cles = Object.keys(valeurs);
    await db.query(`insert into reservations_nets (entite_id, reservation_id) values ($1, $2) on conflict (reservation_id) do nothing`, [ent, r]);
    await db.query(`update reservations_nets set ${cles.map((k, i) => `${k} = $${i + 2}`).join(", ")} where reservation_id = $1`, [r, ...cles.map((k) => valeurs[k])]);
    return (await un("select id from reservations_nets where reservation_id = $1", [r])).id;
  };
  const classer = async (montant, cible, id, part = Math.abs(montant), date) => { const m = await mv(montant, date); return { m, ...(await essaie(admin, "select banque_classer($1, $2)", [m, [{ cible, cible_id: id, montant: part }]])) }; };
  let r;

  // ---- RB-01 ------------------------------------------------------------------------------------------------------------------------
  const N = await net(THB, { net_prevu: 600, net_paye: 250, paye_le: "2026-11-12" });
  r = await classer(-350, "net", N, 350, "2026-11-20"); ok(r.ok, `net prévu 600, 250 notés payés : la sortie du solde de 350 se rapproche (${r.err || "acceptée"})`);
  r = await classer(-250, "net", N, 250, "2026-11-12"); ok(r.ok, `puis celle de 250 (${r.err || "acceptée"})`);
  r = await classer(-1, "net", N); ok(!r.ok && /tout son montant/.test(r.err), "rien au-delà de 600");
  const N2 = await net(THB, { net_prevu: 600, net_paye: 250, paye_le: "2026-11-12" });
  r = await classer(-601, "net", N2); ok(!r.ok && /dépasse celui de la fiche/.test(r.err), `601 d'un coup : refusé, avec un message exact (${r.err})`);
  r = await classer(-600, "net", N2); ok(r.ok, `600 d'un coup (${r.err || "accepté"})`);
  const N3 = await net(THB, { net_prevu: 600, net_paye: 700, paye_le: "2026-11-12" });
  r = await classer(-700, "net", N3); ok(r.ok, "net payé plus que prévu : jusqu'au payé");
  const N4 = await net(THB, { net_prevu: null, net_paye: 300, paye_le: "2026-11-12" });
  r = await classer(-301, "net", N4); ok(!r.ok, "sans net prévu, le payé plafonne");
  const N5 = await net(THB, { net_prevu: 400, net_paye: null });
  r = await classer(-401, "net", N5); const r5 = await classer(-400, "net", N5); ok(!r.ok && r5.ok, "jamais payé : jusqu'au prévu");

  const C1 = await net(THB, { commission_prevue: 225, commission_recue: 100, commission_partielle_le: "2026-11-12" });
  r = await classer(125, "commission", C1); const c1b = await classer(100, "commission", C1); const c1c = await classer(1, "commission", C1);
  ok(r.ok && c1b.ok && !c1c.ok, `commission 225, acompte de 100 noté : 125 puis 100, rien de plus (${r.err || c1b.err || "acceptés"})`);
  const C2 = await net(THB, { commission_prevue: 225, commission_recue: 200, commission_recue_le: "2026-11-12" });
  r = await classer(225, "commission", C2); const c2b = await classer(200, "commission", C2); ok(!r.ok && c2b.ok, "commission soldée à 200 sur 225 prévus : le reçu seul compte");
  const pai = async (ent, montant) => (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, '2026-11-12', $3, 'virement') returning id", [ent, D[ent], montant])).id;
  const P1 = await pai(THB, 300);
  r = await classer(301, "paiement", P1); const p1b = await classer(300, "paiement", P1); ok(!r.ok && p1b.ok, "paiement de client : une ligne par versement, plafond inchangé");

  // ---- RB-05 ------------------------------------------------------------------------------------------------------------------------
  const autre = /autre devise/;
  const X = await net(CHF, { net_prevu: 600, commission_prevue: 600 });
  r = await classer(-600, "net", X); ok(!r.ok && autre.test(r.err), `net de 600 CHF sur une sortie de 600 THB refusé (${r.err || "ACCEPTÉ"})`);
  r = await classer(600, "commission", X); ok(!r.ok && autre.test(r.err), "commission en CHF refusée");
  const PX = await pai(CHF, 600);
  r = await classer(600, "paiement", PX); ok(!r.ok && autre.test(r.err), "paiement d'un dossier en CHF refusé");
  const PR = await pai(CHF, -600);
  r = await classer(-600, "rembourse_client", PR); ok(!r.ok && autre.test(r.err), "remboursement client en CHF refusé");
  r = await classer(600, "rembourse_recu", X); ok(r.ok, `remboursement reçu d'un partenaire : le service dit seulement de quoi il s'agit (${r.err || "accepté"})`);
  const DX = (await un("insert into banque_depenses (organisation_id, entite_id, date, montant, devise, categorie, libelle, moyen) values ($1, $2, '2026-11-12', 50, 'CHF', 'divers', 'Essai', 'carte') returning id", [Z, THB])).id;
  r = await classer(-50, "depense", DX); ok(!r.ok && autre.test(r.err), "dépense en CHF refusée");
  // Un dossier facturé en THB par l'entreprise en CHF : c'est la devise du dossier qui compte (et l'inverse).
  await db.query("insert into dossiers_resume (dossier_id, entite_id, total, devise, recu) values ($1, $2, 900, 'THB', 0) on conflict (dossier_id) do update set devise = 'THB'", [D[CHF], CHF]);
  const PT = await pai(CHF, 900);
  await db.query("update dossiers_resume set devise = 'THB' where dossier_id = $1", [D[CHF]]);
  r = await classer(900, "paiement", PT); ok(r.ok, `paiement d'un dossier facturé en THB par une entreprise en CHF (${r.err || "accepté"})`);
  const NS = await net(SANS, { net_prevu: 80 });
  r = await classer(-80, "net", NS); ok(r.ok, `entreprise sans devise réglée : la base ne juge pas (${r.err || "accepté"})`);
  // Une proposition (IA, règle) validée en lot passe par la même fonction.
  const X2 = await net(CHF, { net_prevu: 70 }); const mX = await mv(-70); const lot = (await un("select gen_random_uuid() id")).id;
  await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine) values ($1, $2, $3, $4, 'net', $5, 70, 'ia')", [Z, THB, mX, lot, X2]);
  r = await essaie(admin, "select banque_valider($1)", [[lot]]); ok(!r.ok && autre.test(r.err), "proposition de l'IA en CHF validée en lot : refusée");

  if (!process.env.SANS_217) {
    ok(!(await essaie(admin, "select banque_devise_fiche('net', $1)", [X])).ok, "banque_devise_fiche est fermée aux connectés");
    const lu = async (u, e = THB) => { const x = await essaie(u, "select net_id, montant::float, dernier::text from banque_nets_sortis($1)", [e]); return x.ok ? x.rows : [x.err]; };
    const ligne = (await lu(nets)).find((x) => x.net_id === N);
    ok(ligne && ligne.montant === 600 && ligne.dernier === "2026-11-20", `qui lit les nets, sans droit Banque, sait ce qui est sorti et quand (${JSON.stringify(ligne)})`);
    ok(!(await lu(nets)).some((x) => x.net_id === C1), "une commission rapprochée n'est pas une sortie");
    for (const [n, u] of [["« partenaires.nets » sans « dossiers.lire »", sansDossiers], ["« banque.voir » sans « partenaires.nets »", banque], ["une autre organisation", adminA]]) ok((await lu(u)).length === 0, `rien pour ${n}`);
    ok((await lu(nets, CHF)).length === 0, "rien d'une entreprise où la personne n'est pas");
    // Portée « mes dossiers » : rien des dossiers des collègues, le sien dès qu'il lui est confié, comme la politique des dossiers.
    ok((await lu(mesDossiers)).length === 0, "portée « mes dossiers » : rien des dossiers des collègues");
    await db.query("update dossiers set responsable_id = $1 where id = $2", [mesDossiers, D[THB]]);
    const siens = await lu(mesDossiers), parRls = await essaie(mesDossiers, "select id from reservations_nets");
    ok(siens.length > 0 && siens.every((x) => parRls.rows.some((y) => y.id === x.net_id)), `le sien, oui ; jamais plus que ce que la lecture directe rend (${siens.length} sur ${parRls.rows.length})`);
    await db.query("update dossiers set responsable_id = null where id = $1", [D[THB]]);
    const anon = await (async () => { await db.exec("set role anon"); try { await db.query("select * from banque_nets_sortis($1)", [THB]); return true; } catch { return false; } finally { await db.exec("reset role"); } })();
    ok(!anon, "fermée sans connexion");
    await essaie(admin, "select banque_rouvrir((select mouvement_id from banque_rapprochements where cible = 'net' and cible_id = $1 and statut = 'valide' and montant = 350))", [N]);
    ok((await lu(nets)).find((x) => x.net_id === N).montant === 250, "un mouvement rouvert ne compte plus comme sorti");
    ok(!(await essaie(admin, "select banque_valider_ligne(r) from banque_rapprochements r limit 1")).ok, "banque_valider_ligne reste fermée aux connectés");
  }

  // ---- Avec les paiements des partenaires (236) : versement partiel par nets_payer, puis la banque, puis l'annulation ---------------------
  if (ordre.includes(236) && !process.env.SANS_217) {
    const V = await net(THB, { net_prevu: 600 });
    const resa = (await un("select reservation_id id from reservations_nets where id = $1", [V])).id;
    // Depuis la relecture R404-14 de la PR 404 : payer et annuler portent le net payé affiché (« vu »), et l'annulation désigne ses
    // versements par leur lot. Ici une lecture fraîche, comme un écran à jour.
    const vu = async () => Number((await un("select coalesce(net_paye, 0)::float p from reservations_nets where id = $1", [V])).p);
    const lots = async () => ((await un("select paye_versements v from reservations_nets where id = $1", [V])).v || []).map((x) => x.lot);
    const payer = async (montant) => essaie(admin, "select nets_payer($1, gen_random_uuid(), '2026-11-12', 'virement', null)", [[{ reservation_id: resa, montant, vu: await vu() }]]);
    const annulerTout = async () => essaie(admin, "select nets_annuler_paiement($1)", [[{ reservation_id: resa, vu: await vu(), lots: await lots() }]]);
    r = await payer(250); ok(r.ok, `236 : 250 notés payés sur 600 (${r.err || "ok"})`);
    const b1 = await classer(-350, "net", V); ok(b1.ok, `236 : la sortie du solde de 350 se rapproche avant d'être notée (${b1.err || "ok"})`);
    // Avec la 255 : 250 sont notés à la main, la base ne sait pas si la sortie de 350 est un autre paiement. Elle n'ajoute rien, refuse
    // de payer encore tant que la personne n'a pas répondu, puis écrit sa réponse.
    ok((await vu()) === 250, "255 : la sortie de 350 validée attend la réponse, net payé toujours 250");
    r = await payer(350); ok(!r.ok && /Une sortie en banque attend/.test(r.err), "255 : payer encore à la main est refusé tant que la sortie attend, rien ne double");
    r = await essaie(admin, "select nets_trancher_sorties($1, $2, false)", [resa, await vu()]); ok(r.ok && (await vu()) === 600, `255 : « autre paiement », la sortie de 350 est notée, net payé 600 (${r.err || "ok"})`);
    const b2 = await classer(-250, "net", V); ok(b2.ok, "236 : puis la sortie de 250");
    const v = await un("select net_paye::float p from reservations_nets where id = $1", [V]); ok(v.p === 600, "236 : payé 600, rien de double");
    r = await annulerTout(); ok(!r.ok && /rapproché d'une ligne de banque/.test(r.err), "236 : la garde tient, un paiement rapproché ne s'annule pas");
    await essaie(admin, "select banque_rouvrir($1)", [b1.m]); await essaie(admin, "select banque_rouvrir($1)", [b2.m]);
    r = await annulerTout(); ok(r.ok, `236 : mouvements rouverts, l'annulation passe (${r.err || "ok"})`);
  }

  // ---- Retour et rejeu ---------------------------------------------------------------------------------------------------------------
  if (ordre.includes(217)) {
    const def = async () => (await un("select md5(pg_get_functiondef('public.banque_valider_ligne(banque_rapprochements)'::regprocedure)) d")).d;
    const apres217 = await def();
    horsEtatFinal("retour de la 217 : la fonction de la 216 revient mot pour mot, et le défaut qu'elle corrige avec", 3);
    await db.exec(lire(R217)); await db.exec(lire(R217));
    const retour = await def();
    await db.exec(lire("migration-216-banque-natures.sql"));
    ok((await def()) === retour && retour !== apres217, "le retour remet mot pour mot la fonction de la 216");
    ok(!(await un("select to_regprocedure('banque_devise_fiche(text, uuid)') f")).f && !(await un("select to_regprocedure('banque_nets_sortis(uuid)') f")).f, "les deux fonctions ajoutées sont parties");
    const R = await net(THB, { net_prevu: 600, net_paye: 250, paye_le: "2026-11-12" });
    r = await classer(-350, "net", R); ok(!r.ok && /tout son montant/.test(r.err), "après le retour, le défaut revient (preuve que la 217 le corrige)");
    await db.exec(lire(M217)); r = await classer(-350, "net", R); ok(r.ok && (await def()) === apres217, "217 rejouée : le solde se rapproche de nouveau");
  }
  await db.close();
}

if (process.env.SANS_217) await scenario("sans la 217 (les défauts doivent paraître)", []);
else {
  await scenario("217 seule (avant la 236)", [217]);
  if (W236) { await scenario("236 puis 217", [236, 217]); await scenario("217 puis 236", [217, 236]); }
  else console.log("\n(migration 236 absente : les deux ordres se jouent quand elle est dans le dossier, ou avec GESTION_SQL_236)");
}
console.log(echecs ? `\n${echecs} ÉCHEC(S)` : "\nTOUT EST BON");
process.exit(echecs ? 1 : 0);
