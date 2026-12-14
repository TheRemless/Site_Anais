// Vérifie la migration 261 (réponses aux questions de la comptabilité) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations.
// Données inventées.
//   * une réponse s'écrit, se remplace et se retire avec « dossiers.ecrire » et le droit de voir la fiche ; sa signature vient de la base ;
//   * jamais sous une autre entreprise que celle de la fiche, même quand la personne a tous les droits dans les deux ;
//   * sans voir la fiche (pas de nets, pas de finances, dossiers d'une autre personne, autre organisation, sans compte) : ni lecture ni écriture ;
//   * banque_redecouper et compta_repondre : tout ou rien, sur ce que la personne a vu. Les cas de la relecture A (RC-A01 à RC-A08), puis des suites au hasard
//     avec une seconde personne qui change des choses entre l'affichage et la réponse : après chaque réponse, réussie ou refusée, les parts d'un mouvement ne
//     dépassent pas son montant, les vraies parts sont intactes, et rien de ce que l'autre a écrit n'est perdu ;
//   * clé, réponse et échéance hors du format : refusées ; le retour enlève tout et se rejoue.
//   cp <repo>/docs/gestion/ci/package*.json . && npm ci && cp <repo>/docs/gestion/verif-*.mjs .
//   GESTION_SQL=<repo>/docs/gestion/ node verif-comptabilite-reponses.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal, avecRejeu, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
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
const NOTRE = "migration-261-comptabilite-reponses.sql";
const RETOUR = "retour-261-comptabilite-reponses.sql";
const migrations = migrationsDuDepot();
ok(migrations.includes(NOTRE), "la migration 261 est dans la liste");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avecRejeu(migrations, NOTRE)) await db.exec(lire(f));
ok(true, "toutes les migrations passent, et la 261 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const Z = (await un("select organisation_editrice() id")).id;
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const ZTP = (await un("select id from entites where organisation_id = $1 and slug <> 'secret' order by ordre limit 1", [Z])).id;
const A = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{}') returning id")).id;
await un("insert into entites (nom, slug, organisation_id) values ('Entreprise A', 'essai-a', $1) returning id", [A]);
const compte = async (email, org, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
  return id;
};
const membre = async (u, ent, nom, permissions, portee = "toute") => {
  const r = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, $3, $4) returning id", [ent, nom, portee, permissions])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, ent, r]);
};
const TOUT = ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "partenaires.nets", "finances.voir", "paiements.ecrire"];
const deux = await compte("deux@essai.local", Z);
await membre(deux, SECRET, "Tout Secret", TOUT);
await membre(deux, ZTP, "Tout Ztp", TOUT);
const lecture = await compte("lecture@essai.local", Z);
await membre(lecture, SECRET, "Lecture", ["dossiers.lire", "partenaires.lire", "partenaires.nets", "finances.voir"]);
const sansNets = await compte("sansnets@essai.local", Z);
await membre(sansNets, SECRET, "Sans nets", ["dossiers.lire", "dossiers.ecrire"]);
const siens = await compte("siens@essai.local", Z);
await membre(siens, SECRET, "Ses dossiers", TOUT, "mes_dossiers");
const ailleurs = await compte("admin@ailleurs.local", A, true);

const P = (await un("insert into partenaires (entite_id, nom) values ($1, 'Grottes Essai') returning id", [SECRET])).id;
const C = (await un("insert into clients (entite_id, nom) values ($1, 'Client Essai') returning id", [SECRET])).id;
const D = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'ESSAI-261', $2) returning id", [SECRET, C])).id;
const R = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, $3, 'Tour essai', current_date - 5, 'confirme', 1000, true) returning id", [SECRET, D, P])).id;
await db.query("insert into reservations_nets (entite_id, reservation_id, commission_prevue) values ($1, $2, 600) on conflict (reservation_id) do update set commission_prevue = 600", [SECRET, R]);
const N = (await un("select id from reservations_nets where reservation_id = $1", [R])).id;
const PAI = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, current_date - 3, 500, 'virement') returning id", [SECRET, D])).id;

const repondre = (qui, { entite = SECRET, cle = `commission:${N}`, empreinte = "e1", reponse = "normal", jusqua = null, motif = "" } = {}) =>
  essaie(qui, "insert into comptabilite_reponses (entite_id, cle, empreinte, reponse, jusqua, motif, cree_par) values ($1, $2, $3, $4, $5, $6, $7) on conflict (entite_id, cle) do update set empreinte = excluded.empreinte, reponse = excluded.reponse, jusqua = excluded.jusqua, motif = excluded.motif returning *", [entite, cle, empreinte, reponse, jusqua, motif, ailleurs]);
const voit = async (qui) => ((await essaie(qui, "select cle from comptabilite_reponses")).rows || []).map((x) => x.cle.split(":")[0]).sort().join();

let r = await repondre(deux, { motif: "Compensé avec un autre service" });
ok(r.ok && r.rows[0].cree_par === deux, "une réponse s'écrit, signée par la base et non par ce que le navigateur envoie");
r = await repondre(deux, { empreinte: "e2", reponse: "attendre", jusqua: "2026-12-10" });
ok(r.ok && (await un("select count(*)::int n from comptabilite_reponses")).n === 1 && r.rows[0].empreinte === "e2", "répondre à nouveau remplace : une ligne par fiche");
ok((await repondre(deux, { cle: `paiement:${PAI}` })).ok, "un paiement de client aussi");
ok(!(await repondre(deux, { entite: ZTP })).ok && !(await repondre(deux, { entite: ZTP, cle: `paiement:${PAI}` })).ok, "jamais sous une autre entreprise que celle de la fiche, même avec tous les droits dans les deux");
r = await essaie(deux, "update comptabilite_reponses set entite_id = $1", [ZTP]);
ok(!r.ok, "ni en la déplaçant ensuite");

ok((await voit(deux)) === "commission,paiement" && (await voit(lecture)) === "commission,paiement", "qui voit la fiche lit la réponse");
ok(!(await repondre(lecture)).ok, "sans « dossiers.ecrire », on ne répond pas");
r = await essaie(lecture, "delete from comptabilite_reponses");
ok((await un("select count(*)::int n from comptabilite_reponses")).n === 2, "ni n'efface une réponse");
for (const [qui, nom] of [[sansNets, "sans les nets ni les finances"], [siens, "sur le dossier de quelqu'un d'autre"], [ailleurs, "d'une autre organisation"], [null, "sans compte"]]) {
  ok((await voit(qui)) === "" && !(await repondre(qui)).ok && !(await repondre(qui, { cle: `paiement:${PAI}` })).ok, `${nom} : rien ne se lit, rien ne s'écrit`);
}

for (const [x, nom] of [[{ cle: "autre:1" }, "clé inconnue"], [{ cle: `depense:${N}` }, "sorte de fiche inconnue"], [{ reponse: "peut-etre" }, "réponse inconnue"], [{ reponse: "attendre" }, "« attendre » sans échéance"], [{ jusqua: "2026-12-10" }, "« normal » avec une échéance"], [{ empreinte: "" }, "empreinte vide"], [{ motif: "x".repeat(301) }, "motif trop long"], [{ cle: "commission:00000000-0000-0000-0000-000000000000" }, "fiche qui n'existe pas"]])
  ok(!(await repondre(deux, x)).ok, `${nom} : refusé`);
r = await essaie(deux, "delete from comptabilite_reponses where cle = $1 returning id", [`commission:${N}`]);
ok(r.ok && r.rows.length === 1, "une réponse se retire : la question revient");


// ---- Les réponses qui touchent la banque -----------------------------------------------------------------------------------------------------------
await db.query("update organisations set options = array(select distinct unnest(coalesce(options, '{}') || array['banque'])) where id = $1", [Z]);
await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"devise\":\"THB\"}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [SECRET]);
await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"devise\":\"THB\"}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [ZTP]);
const BANQUE = ["banque.voir", "banque.rapprocher", "salaires.voir"];
const admin = await compte("compta@essai.local", Z);
for (const e of [SECRET, ZTP]) await membre(admin, e, "Compta", [...TOUT, ...BANQUE]);
// Rapproche dans l'entreprise du compte (ZTP) sans y voir les finances, et voit les nets de Secret : le cas de RC-A03.
const masquee = await compte("masquee@essai.local", Z);
await membre(masquee, ZTP, "Banque seule", BANQUE);
await membre(masquee, SECRET, "Nets Secret", TOUT);
const CPT = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '1234567890', 'THB') returning id", [Z, ZTP])).id;
const IMP = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'pdf', repeat('a', 64), 0, 0) returning id", [Z, ZTP, CPT])).id;
let rang = 0;
const mouvement = async (montant) => (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, current_date - 2, $6, 0, $7) returning id", [IMP, CPT, Z, ZTP, ++rang, montant, `c-${rang}`])).id;
const service = async (net, surPlace = true) => {
  const id = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, $3, 'Tour', current_date - 5, 'confirme', 3000, $4) returning id", [SECRET, D, P, surPlace])).id;
  const cles = Object.keys(net);
  await db.query(`insert into reservations_nets (entite_id, reservation_id, ${cles.join(", ")}) values ($1, $2, ${cles.map((_, i) => `$${i + 3}`).join(", ")}) on conflict (reservation_id) do update set ${cles.map((k) => `${k} = excluded.${k}`).join(", ")}`, [SECRET, id, ...Object.values(net)]);
  return (await un("select id from reservations_nets where reservation_id = $1", [id])).id;
};
const N_LU = (id) => un("select * from reservations_nets where id = $1", [id]);
const parts = async (m) => (await db.query("select id, cible, cible_id, montant::float8 montant, libelle from banque_rapprochements where mouvement_id = $1 and statut = 'valide' order by id", [m])).rows;
const dire = async (m) => (await parts(m)).map((p) => `${p.cible} ${p.montant}${p.libelle ? ` ${p.libelle}` : ""}`).sort().join(" | ");
const jourDe = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : d);
const classer = (qui, m, p) => essaie(qui, "select banque_classer($1, $2)", [m, JSON.stringify(p)]);
// Ce que l'écran envoie, construit comme lui : d'après ce qu'il a lu.
const rattache = async (cible, id) => Number((await un("select coalesce(sum(montant), 0)::float8 v from banque_rapprochements where cible = $1 and cible_id = $2 and statut = 'valide'", [cible, id])).v);
const fiche = async (cible, id, valeurs = null) => {
  const x = cible === "paiement" ? await un("select * from paiements where id = $1", [id]) : await N_LU(id);
  const colonnes = { paiement: ["montant", "date", "moyen", "dossier_id"], net: ["net_prevu", "net_paye", "paye_le", "paye_moyen"], commission: ["commission_prevue", "commission_recue", "commission_recue_le", "commission_partielle_le", "commission_recue_moyen"] }[cible];
  return { cle: `${cible}:${id}`, vu: Object.fromEntries(colonnes.map((k) => [k, jourDe(x[k]) ?? null])), rattache: await rattache(cible, id), ...(valeurs ? { valeurs } : {}) };
};
const dans = async (m, ajouts) => {
  const p = await parts(m);
  const total = Math.abs(Number((await un("select montant from banque_mouvements where id = $1", [m])).montant));
  let aPrendre = Math.max(0, ajouts.reduce((s, x) => s + x.montant, 0) - (total - p.reduce((s, x) => s + x.montant, 0)));
  return { id: m, parts: ajouts, vu: p.map((x) => { const pris = x.cible === "autre" && !x.cible_id ? Math.min(aPrendre, x.montant) : 0; aPrendre -= pris; return { id: x.id, montant: x.montant, prendre: pris }; }) };
};
const repondreCompta = (qui, r2) => essaie(qui, "select compta_repondre($1) r", [JSON.stringify(r2)]);
const change = (x) => !x.ok && /compta_change/.test(x.err);
const RECUE = (m, le = "2026-11-22") => ({ commission_prevue: m, commission_recue: m, commission_recue_le: le, commission_recue_moyen: "virement" });

{
  // RC-A03 : le texte que la personne ne voit pas reste. Une vraie part à côté ne bouge pas, même identifiant.
  const m = await mouvement(2500);
  const n1 = await service(RECUE(900));
  const n2 = await service(RECUE(600));
  ok((await classer(admin, m, [{ cible: "commission", cible_id: n1, montant: 900 }, { cible: "autre", montant: 1600, libelle: "remboursement à reverser au client" }])).ok, "mouvement de 2 500 expliqué à la main");
  const vraie = (await parts(m)).find((p) => p.cible === "commission");
  // RC-A02 : la commission déjà rattachée a été ramenée à 800 depuis. La redécoupe ne la revérifie pas, elle n'y touche pas.
  await db.query("update reservations_nets set commission_recue = 800, commission_prevue = 800 where id = $1", [n1]);
  const r1 = { mouvements: [await dans(m, [{ cible: "commission", cible_id: n2, montant: 600 }])], fiches: [await fiche("commission", n2)] };
  let x = await repondreCompta(masquee, r1);
  ok(x.ok && (await dire(m)) === "autre 1000 remboursement à reverser au client | commission 600 | commission 900", `600 dans la part « autre », son texte masqué intact (${x.err || await dire(m)})`);
  ok(JSON.stringify((await parts(m)).find((p) => p.id === vraie.id)) === JSON.stringify(vraie), "la vraie part est la même ligne, pas une copie");
  ok(change(await repondreCompta(masquee, r1)), "la même réponse une seconde fois : refusée, rien ne double");
  x = await repondreCompta(admin, { mouvements: [{ ...(await dans(m, [{ cible: "commission", cible_id: await service(RECUE(300)), montant: 300 }])), vu: (await parts(m)).map((p) => ({ id: p.id, montant: p.montant, prendre: p.id === vraie.id ? 300 : 0 })) }], fiches: [] });
  ok(!x.ok, "une part sur une fiche qui n'est pas décrite : refusée");
  const n3 = await service(RECUE(300));
  x = await repondreCompta(admin, { mouvements: [{ id: m, parts: [{ cible: "commission", cible_id: n3, montant: 300 }], vu: (await parts(m)).map((p) => ({ id: p.id, montant: p.montant, prendre: p.id === vraie.id ? 300 : 0 })) }], fiches: [await fiche("commission", n3)] });
  ok(!x.ok && /explique déjà une fiche/.test(x.err), "prendre sur une vraie part : refusé");
  // Un collègue a changé le mouvement entre l'affichage et la réponse.
  const vue = { mouvements: [await dans(m, [{ cible: "commission", cible_id: n3, montant: 300 }])], fiches: [await fiche("commission", n3)] };
  await essaie(admin, "select banque_rouvrir($1)", [m]);
  await classer(admin, m, [{ cible: "autre", montant: 2500, libelle: "travail du collègue" }]);
  ok(change(await repondreCompta(masquee, vue)) && (await dire(m)) === "autre 2500 travail du collègue", "mouvement changé entre-temps : refusé, le travail du collègue reste");
  // La fiche a changé entre-temps.
  const vue2 = { mouvements: [await dans(m, [{ cible: "commission", cible_id: n3, montant: 300 }])], fiches: [await fiche("commission", n3)] };
  await db.query("update reservations_nets set commission_recue = 310 where id = $1", [n3]);
  ok(change(await repondreCompta(admin, vue2)) && (await dire(m)) === "autre 2500 travail du collègue", "fiche changée entre-temps : le mouvement ne bouge pas non plus");
  for (const [qui, nom] of [[deux, "sans droit de rapprocher"], [lecture, "en lecture"], [ailleurs, "d'une autre organisation"], [null, "sans compte"]])
    ok(!(await repondreCompta(qui, { mouvements: [await dans(m, [{ cible: "commission", cible_id: n3, montant: 310 }])], fiches: [await fiche("commission", n3)] })).ok && (await dire(m)) === "autre 2500 travail du collègue", `${nom} : refusé, rien ne bouge`);
}
{
  // RC-A08 : la banque vient de prouver la commission. RC-A07 : un reçu partiel. Et une réponse refusée en entier si une seule fiche a changé.
  const m = await mouvement(600);
  const n = await service(RECUE(600));
  const vue = { fiches: [await fiche("commission", n, { commission_recue: null, commission_recue_le: null, commission_partielle_le: null, commission_recue_moyen: null })], reponses: [{ entite_id: SECRET, cle: `commission:${n}`, empreinte: "x", reponse: "attendre", jusqua: "2026-12-10" }] };
  await classer(admin, m, [{ cible: "commission", cible_id: n, montant: 600 }]);
  ok(change(await repondreCompta(admin, vue)) && Number((await N_LU(n)).commission_recue) === 600 && !(await un("select 1 x from comptabilite_reponses where cle = $1", [`commission:${n}`])), "« pas encore reçu » pendant que la banque la rattache : refusé, réponse comprise");
  ok(change(await repondreCompta(admin, { fiches: [await fiche("commission", n, vue.fiches[0].valeurs)] })), "même avec ce qui est rattaché sous les yeux : une réception prouvée ne s'annule pas d'ici");
  const a = await service({ commission_prevue: 405 });
  const b = await service({ commission_prevue: 405 });
  const deuxFiches = { fiches: [await fiche("commission", a, { commission_recue: 100, commission_partielle_le: "2026-11-25", commission_recue_moyen: "especes" }), await fiche("commission", b, { commission_recue: 405, commission_recue_le: "2026-11-25", commission_recue_moyen: "especes" })] };
  await db.query("update reservations_nets set commission_prevue = 500 where id = $1", [b]);
  ok(change(await repondreCompta(admin, deuxFiches)) && (await N_LU(a)).commission_recue === null, "une fiche changée sur deux : ni l'une ni l'autre");
  let x = await repondreCompta(admin, { fiches: [deuxFiches.fiches[0]] });
  ok(x.ok && Number((await N_LU(a)).commission_recue) === 100 && (await N_LU(a)).commission_recue_le === null, "100 reçus sur 405 : un versement partiel, le reste est encore attendu");
  ok(!(await repondreCompta(admin, { fiches: [await fiche("commission", a, { net_paye: 5 })] })).ok && !(await repondreCompta(admin, { fiches: [await fiche("net", a, { paye_liens: [] })] })).ok, "une colonne hors de la liste : refusée");
}
{
  // RC-A04 et RC-A05 : avec la 255. Un net noté à la main et rattaché d'ici ne laisse aucune question ; redécouper le mouvement garde « le même argent ».
  const enAttente = async (id) => (await essaie(admin, "select * from nets_sorties_a_trancher($1)", [(await N_LU(id)).reservation_id])).rows.length;
  const m = await mouvement(-1500);
  await classer(admin, m, [{ cible: "autre", montant: 1500, libelle: "à voir" }]);
  const n = await service({ net_prevu: 600, net_paye: 250, paye_le: "2026-11-20", paye_moyen: "virement" }, false);
  let x = await repondreCompta(admin, { mouvements: [await dans(m, [{ cible: "net", cible_id: n, montant: 250 }])], fiches: [await fiche("net", n)] });
  ok(x.ok && Number((await N_LU(n)).net_paye) === 250 && (await enAttente(n)) === 0, `250 notés sur 600 et rattachés : le montant ne bouge pas, rien n'attend (${x.err || ""})`);
  x = await essaie(admin, "select * from nets_payer($1, gen_random_uuid(), current_date, 'virement', '')", [JSON.stringify([{ reservation_id: (await N_LU(n)).reservation_id, montant: 350, vu: 250 }])]);
  ok(x.ok && Number((await N_LU(n)).net_paye) === 600, `le solde se paie ensuite (${x.err || ""})`);
  const liens = JSON.stringify((await N_LU(n)).paye_liens);
  const n2 = await service({ net_prevu: 400, net_paye: 400, paye_le: "2026-11-21", paye_moyen: "virement" }, false);
  x = await repondreCompta(admin, { mouvements: [await dans(m, [{ cible: "net", cible_id: n2, montant: 400 }])], fiches: [await fiche("net", n2)] });
  ok(x.ok && JSON.stringify((await N_LU(n)).paye_liens) === liens && Number((await N_LU(n)).net_paye) === 600 && (await enAttente(n)) === 0 && (await enAttente(n2)) === 0 && (await dire(m)) === "autre 850 à voir | net 250 | net 400", "une seconde fiche dans le même mouvement : la première garde son lien et son montant");
  const n3 = await service({ net_prevu: 700, net_paye: 700, paye_le: "2026-11-21", paye_moyen: "virement" }, false);
  x = await repondreCompta(admin, { fiches: [await fiche("net", n3, { paye_moyen: "especes" })] });
  ok(x.ok && (await N_LU(n3)).paye_moyen === "especes" && Number((await N_LU(n3)).net_paye) === 700, `payé en espèces et noté virement : le moyen se corrige, le montant reste (${x.err || ""})`);
  ok(change(await repondreCompta(admin, { fiches: [await fiche("net", n2, { paye_moyen: "especes" })] })), "un paiement que la banque prouve ne devient pas des espèces");
}
{
  // RC-A01 : « Retirer le second » quand l'autre est déjà parti, ou quand la banque vient de prouver celui-ci.
  const pai = async (montant = 500) => (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, current_date - 3, $3, 'virement') returning id", [SECRET, D, montant])).id;
  const un1 = await pai(777);
  const un2 = await pai(777);
  const retirer = async () => ({ fiches: [{ ...(await fiche("paiement", un2)), supprimer: true }, await fiche("paiement", un1)] });
  const existe = async (id) => !!(await un("select 1 x from paiements where id = $1", [id]));
  let vue = await retirer();
  await db.query("delete from paiements where id = $1", [un1]);
  ok(change(await repondreCompta(admin, vue)) && (await existe(un2)), "le collègue a déjà retiré l'autre : le dernier paiement reste");
  ok(!(await repondreCompta(admin, { fiches: [{ ...(await fiche("paiement", un2)), supprimer: true }] })).ok && (await existe(un2)), "sans dire lequel reste : refusé");
  const un3 = await pai(777);
  vue = { fiches: [{ ...(await fiche("paiement", un2)), supprimer: true }, await fiche("paiement", un3)] };
  const m = await mouvement(777);
  await classer(admin, m, [{ cible: "paiement", cible_id: un2, montant: 777 }]);
  ok(change(await repondreCompta(admin, vue)) && (await existe(un2)), "la banque vient de prouver celui-ci : il reste");
  ok(!(await repondreCompta(lecture, { fiches: [{ ...(await fiche("paiement", un3)), supprimer: true }, await fiche("paiement", un2)] })).ok && (await existe(un3)), "sans « paiements.ecrire » : refusé");
  await repondre(admin, { cle: `paiement:${un3}`, motif: "Deux paiements" });
  const x = await repondreCompta(admin, { fiches: [{ ...(await fiche("paiement", un3)), supprimer: true }, await fiche("paiement", un2)] });
  ok(x.ok && !(await existe(un3)) && (await existe(un2)) && !(await un("select 1 x from comptabilite_reponses where cle = $1", [`paiement:${un3}`])), `sinon il se retire, et sa réponse gardée avec lui (${x.err || ""})`);
  ok(change(await repondreCompta(admin, { fiches: [{ ...(await fiche("paiement", un2)), vu: { ...(await fiche("paiement", un2)).vu, montant: 776 }, valeurs: { moyen: "especes" } }] })) && (await un("select moyen from paiements where id = $1", [un2])).moyen === "virement", "paiement corrigé entre-temps : son moyen n'est pas écrasé");

  // La part d'une fiche supprimée se retrouve, et se redécoupe comme une part libre.
  await db.query("delete from paiements where id = $1", [un2]);
  let p = await essaie(admin, "select * from banque_parts_disparues($1) id", [Z]);
  ok(p.ok && p.rows.length === 1 && p.rows[0].id === (await parts(m))[0].id, "un paiement supprimé laisse une part sans fiche : la base la nomme");
  ok((await essaie(deux, "select * from banque_parts_disparues($1) id", [Z])).rows.length === 0 && (await essaie(ailleurs, "select * from banque_parts_disparues($1) id", [Z])).rows.length === 0, "à qui voit la Banque seulement");
  ok((await repondre(admin, { entite: SECRET, cle: `part:${p.rows[0].id}`, motif: "Laisser ainsi" })).ok && !(await repondre(admin, { entite: ZTP, cle: `part:${p.rows[0].id}` })).ok, "« laisser ainsi » se garde sous l'entreprise de la fiche perdue");
  const n = await service(RECUE(777));
  const vu = (await parts(m)).map((y) => ({ id: y.id, montant: y.montant, prendre: 777 }));
  const z = await repondreCompta(admin, { mouvements: [{ id: m, vu, parts: [{ cible: "commission", cible_id: n, montant: 777 }] }], fiches: [await fiche("commission", n)] });
  ok(z.ok && (await dire(m)) === "commission 777", `elle passe à une autre fiche en un geste (${z.err || ""})`);
}

{
  // RD-06 : un compte échappe à la personne. La base dit la devise, jamais le compte ; rien à qui n'a pas la Banque dans l'organisation.
  const secretSeul = await compte("secret-seul@essai.local", Z);
  await membre(secretSeul, SECRET, "Tout, Secret seul", [...TOUT, ...BANQUE]);
  const cachees = async (qui) => { const r = await essaie(qui, "select banque_devises_cachees($1) d", [Z]); return r.ok ? r.rows[0].d.join() : /banque\.voir/.test(r.err) ? "refus" : r.err; };
  ok((await cachees(secretSeul)) === "THB", "membre de Secret seul, compte sous ZTP : la devise se dit cachée");
  ok((await cachees(admin)) === "", "qui lit tous les comptes : rien de caché");
  ok((await cachees(ailleurs)) === "refus" && (await cachees(deux)) === "refus", `une autre organisation, ou sans la Banque : refusée (${await cachees(ailleurs)}, ${await cachees(deux)})`);
  ok((await essaie(secretSeul, "select * from banque_comptes")).rows.length === 0, "et le compte lui-même reste invisible");
}

{
  // La portée du rôle : « mes dossiers » ne touche que les siens, dans la réponse entière comme en appelant la redécoupe directement.
  const mien = await compte("portee@essai.local", Z);
  await membre(mien, SECRET, "Ses dossiers et la banque", TOUT, "mes_dossiers");
  await membre(mien, ZTP, "Banque", BANQUE);
  const m = await mouvement(600);
  const n = await service(RECUE(600));
  const p = (await un("insert into paiements (entite_id, dossier_id, date, montant, moyen) values ($1, $2, current_date - 3, 321, 'virement') returning id", [SECRET, D])).id;
  const directe = (c, id, montant) => essaie(mien, "select banque_redecouper($1, '[]', $2)", [m, JSON.stringify([{ cible: c, cible_id: id, montant }])]);
  const entiere = async () => repondreCompta(mien, { mouvements: [await dans(m, [{ cible: "commission", cible_id: n, montant: 600 }])], fiches: [await fiche("commission", n)] });
  ok(!(await entiere()).ok && !(await directe("commission", n, 600)).ok && !(await directe("paiement", p, 321)).ok && (await dire(m)) === "", "rôle « mes dossiers » sur le dossier d'une autre personne : refusé, même en appelant la redécoupe directement");
  ok((await essaie(mien, "select banque_rattache('commission', $1) v", [n])).rows[0].v === null, "et ce que la banque y rattache ne se lit pas");
  ok(!(await repondreCompta(mien, { fiches: [await fiche("paiement", p, { moyen: "especes" })] })).ok && (await un("select moyen from paiements where id = $1", [p])).moyen === "virement" && !(await repondreCompta(mien, { fiches: [await fiche("commission", n, { commission_recue: 1 })] })).ok, "ni un paiement ni une commission ne s'y écrit");
  await db.query("update dossiers set responsable_id = $2 where id = $1", [D, mien]);
  const x = await entiere();
  ok(x.ok && (await dire(m)) === "commission 600", `le dossier devient le sien : la même réponse passe (${x.err || ""})`);
  await db.query("update dossiers set responsable_id = null where id = $1", [D]);
}

// ---- Suites au hasard, avec quelqu'un d'autre qui travaille ------------------------------------------------------------------------------------------
{
  let g = 20261203;
  const h = (n) => (g = (g * 1103515245 + 12345) % 2147483648) % n;
  const mvts = [];
  for (let i = 0; i < 6; i++) mvts.push(await mouvement(600 + 100 * h(20)));
  for (let i = 0; i < 4; i++) mvts.push(await mouvement(-(600 + 100 * h(20))));
  const coms = [];
  const nets = [];
  for (let i = 0; i < 12; i++) coms.push(await service(h(3) ? RECUE(100 * (1 + h(8))) : { commission_prevue: 100 * (1 + h(8)) }));
  for (let i = 0; i < 8; i++) { const v = 100 * (2 + h(8)); nets.push(await service({ net_prevu: v, net_paye: v, paye_le: "2026-11-20", paye_moyen: "virement" }, false)); }
  for (const m of mvts) if (h(2)) await classer(admin, m, [{ cible: "autre", montant: 300, libelle: `texte ${m}` }]);
  const etat = async () => ({ parts: (await db.query("select * from banque_rapprochements where mouvement_id = any($1) and statut = 'valide' order by id", [mvts])).rows, nets: (await db.query("select * from reservations_nets where id = any($1) order by id", [[...coms, ...nets]])).rows });
  const vraies = (e) => e.parts.filter((p) => p.cible_id);
  let faites = 0, refusees = 0, defaut = "";
  for (let t = 0; t < 400 && !defaut; t++) {
    // La vie continue : un mouvement se rouvre et se réexplique autrement.
    if (!h(4)) { const y = mvts[h(10)]; await essaie(admin, "select banque_rouvrir($1)", [y]); if (h(2)) await classer(admin, y, [{ cible: "autre", montant: 300, libelle: `texte ${y}` }]); }
    const entree = h(3) > 0;
    const m = mvts[entree ? h(6) : 6 + h(4)];
    const id = entree ? coms[h(12)] : nets[h(8)];
    const cible = entree ? "commission" : "net";
    const l = await N_LU(id);
    const du = Number(entree ? l.commission_recue || l.commission_prevue : l.net_paye) - (await rattache(cible, id));
    if (du <= 0) continue;
    const montant = h(4) ? du : Math.min(du, 100);
    const rep = { mouvements: [await dans(m, [{ cible, cible_id: id, montant }])], fiches: [await fiche(cible, id, entree && !l.commission_recue ? (montant < Number(l.commission_prevue) ? { commission_recue: montant, commission_partielle_le: "2026-11-24", commission_recue_moyen: "virement" } : { commission_recue: montant, commission_recue_le: "2026-11-24", commission_recue_moyen: "virement" }) : null)] };
    // Entre l'affichage et la réponse : rien, une autre fiche changée, cette fiche changée, ou ce mouvement changé.
    const ailleursQui = h(5);
    const autre = [...coms, ...nets][h(20)];
    let touche = null;
    if (ailleursQui === 1) { await db.query("update reservations_nets set commission_ecart_note = $2 where id = $1", [autre, `note ${t}`]); touche = [autre, `note ${t}`]; }
    if (ailleursQui === 2 && entree) await db.query("update reservations_nets set commission_prevue = coalesce(commission_prevue, 0) + 10 where id = $1", [id]);
    if (ailleursQui === 3) { const y = coms[h(12)]; if (entree && y !== id && !(await rattache("commission", y))) await classer(admin, m, [{ cible: "commission", cible_id: y, montant: 50 }]); }
    const avant = await etat();
    const x = await repondreCompta(h(2) ? admin : masquee, rep);
    const apres = await etat();
    if (x.ok) faites++; else refusees++;
    if (!x.ok && JSON.stringify(avant) !== JSON.stringify(apres)) defaut = `tour ${t} : refusée (${x.err}) mais quelque chose a changé`;
    for (const p of vraies(avant)) if (JSON.stringify(p) !== JSON.stringify(apres.parts.find((y) => y.id === p.id))) defaut = `tour ${t} : une vraie part a bougé`;
    for (const p of apres.parts.filter((y) => y.cible === "autre")) if (p.libelle !== `texte ${p.mouvement_id}`) defaut = `tour ${t} : un texte a changé`;
    for (const n of avant.nets) if (n.id !== id && JSON.stringify(n) !== JSON.stringify(apres.nets.find((y) => y.id === n.id))) defaut = `tour ${t} : une autre fiche a changé`;
    if (touche && (await N_LU(touche[0])).commission_ecart_note !== touche[1]) defaut = `tour ${t} : la note de l'autre personne est perdue`;
    for (const y of mvts) {
      const v = await un("select abs(m.montant) - coalesce((select sum(montant) from banque_rapprochements where mouvement_id = m.id and statut = 'valide'), 0) libre, m.statut from banque_mouvements m where m.id = $1", [y]);
      if (Number(v.libre) < 0 || (Number(v.libre) === 0) !== (v.statut === "rapproche")) defaut = `tour ${t} : un mouvement est mal expliqué (${v.libre}, ${v.statut})`;
    }
    for (const y of nets) if ((await essaie(admin, "select * from nets_sorties_a_trancher($1)", [(await N_LU(y)).reservation_id])).rows.length) defaut = `tour ${t} : une sortie attend une réponse déjà donnée`;
  }
  ok(!defaut && faites > 10 && refusees > 10, defaut || `suites au hasard : ${faites} réponses faites, ${refusees} refusées, rien de perdu ni d'en trop`);
}
await db.exec("delete from comptabilite_reponses");

horsEtatFinal("retour arrière et rejeu de la migration 261", 1);
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire(RETOUR));
await db.exec(lire(RETOUR));
ok((await un("select to_regclass('comptabilite_reponses') t")).t === null && (await un("select count(*)::int n from pg_proc where proname = 'comptabilite_reponse_signer'")).n === 0 && (await un("select commission_prevue::float8 v from reservations_nets where id = $1", [N])).v === 600, "le retour enlève la table et sa fonction, se rejoue, et ne touche aucune fiche");
await db.exec(lire(NOTRE));
for (const f of AVEC_LISTES) await db.exec(lire(f));
ok((await repondre(deux)).ok, "la 261 se remet après son retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon");
process.exit(echecs ? 1 : 0);
