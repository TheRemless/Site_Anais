// Contrôle de la migration 241 sur un Postgres en mémoire : les nets, les commissions et les analyses de trois entreprises fictives sont
// identiques, ligne pour ligne, avant et après elle, puis après son retour et un rejeu. L'étanchéité est dans verif-etancheite.mjs.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-nets-par-entreprise.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations, autour, HARNAIS_SUPABASE, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const MIG = "migration-241-nets-par-entreprise.sql";
const RETOUR = "retour-241-nets-par-entreprise.sql";
let echecs = 0;
const ok = (c, m) => { if (!c) echecs++; console.log(`  ${c ? "ok" : "ECHEC"}: ${m}`); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const { avant, apres } = autour(migrations(W), MIG);
for (const f of avant) await db.exec(lire(f));
const q = async (s, p = []) => (await db.query(s, p)).rows;

// ---- Jeu fictif : trois entreprises d'un même groupe, les mêmes formes de ventes dans chacune, des montants différents ----
const entites = (await q("select id, slug from entites where slug in ('ztp', 'secret', 'taxi') order by slug"));
ok(entites.length === 3, "trois entreprises");
let n = 0;
const uid = () => `10000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const J = (o) => JSON.stringify(o);
const admin = (await q("insert into auth.users (email) values ('admin@test') returning id"))[0].id;
await db.exec("set session_replication_role = replica");
await db.query("update profils set actif = true, super_admin = true, organisation_id = (select organisation_id from entites where id = $1) where user_id = $2", [entites[0].id, admin]);
await db.exec("set session_replication_role = origin");
for (const e of entites) await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"devise\":\"THB\",\"fonctionnement\":\"excursions\"}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [e.id]);

const REGLES = [{ type: "pourcent_vente", valeur: 15 }, { type: "pourcent_net", valeur: 10 }, { type: "fixe_personne", valeur: 50 }, { type: "fixe_reservation", valeur: 200 }, { type: "vente_moins_net" }, null];
const UNITES = ["pp", "ad", "ch", "sup", "day", "boat", "veh", "grp", ""];
const GROUPES = [{ adultes: 2 }, { adultes: 3, enfants: 2 }, { enfants: 1 }, {}];
for (const [k, e] of entites.entries()) {
  const base = 100 * (k + 1);
  const partenaires = [];
  for (const [i, regle] of REGLES.entries()) {
    const p = uid();
    partenaires.push(p);
    await db.query("insert into partenaires (id, entite_id, nom) values ($1, $2, $3)", [p, e.id, `Partenaire ${e.slug} ${i}`]);
    await db.query("insert into partenaires_prives (entite_id, partenaire_id, commission_regle) values ($1, $2, $3)", [e.id, p, regle && J(regle)]);
  }
  const tarifs = [];
  for (const [i, unite] of UNITES.entries()) {
    const p = uid();
    tarifs.push(p);
    await db.query("insert into prestations (id, entite_id, partenaire_id, famille, libelle, prix_vente, unite, sur_place) values ($1, $2, $3, 'excursion', $4, $5, $6, $7)", [p, e.id, partenaires[0], `Tarif ${e.slug} ${i}`, base * 10 + i, unite, unite === ""]);
    // Un tarif sans net : le net reste inconnu.
    if (unite !== "veh") await db.query("insert into prestations_nets (entite_id, prestation_id, net, net_enfant) values ($1, $2, $3, $4)", [e.id, p, base * 7 + i + 0.5, i % 2 ? base * 4 : null]);
  }
  const option = uid();
  await db.query("insert into prestations (id, entite_id, partenaire_id, famille, libelle, prix_vente, unite, option_de) values ($1, $2, $3, 'autre', 'Option', 90, 'grp', $4)", [option, e.id, partenaires[0], [tarifs[0]]]);
  await db.query("insert into prestations_nets (entite_id, prestation_id, net) values ($1, $2, $3)", [e.id, option, base / 4]);
  const trajets = [];
  for (const enfant of [base * 2, null]) {
    const t = uid();
    trajets.push(t);
    await db.query("insert into trajets (id, entite_id, partenaire_id, de, vers, prix_adulte, prix_enfant) values ($1, $2, $3, 'Port A', 'Port B', $4, $5)", [t, e.id, partenaires[0], base * 3, enfant]);
    await db.query("insert into trajets_nets (entite_id, trajet_id, net_adulte, net_enfant) values ($1, $2, $3, $4)", [e.id, t, base * 2, enfant && base]);
  }
  const client = uid();
  await db.query("insert into clients (id, entite_id, nom) values ($1, $2, 'Client fictif')", [client, e.id]);
  const dossier = async (annule = false) => { const d = uid(); await db.query("insert into dossiers (id, entite_id, ref, client_id, annule) values ($1, $2, $3, $4, $5)", [d, e.id, `T-${n}`, client, annule]); return d; };
  const resa = (d, v) => {
    const l = { id: uid(), entite_id: e.id, dossier_id: d, libelle: `Service ${n}`, date_service: "2026-11-20", personnes: { adultes: 2 }, details: {}, montant_vente: base * 12, paye_sur_place: false, ...v };
    return db.query(`insert into reservations (${Object.keys(l).join(",")}) select ${Object.keys(l).join(",")} from json_populate_record(null::reservations, $1::json)`, [J(l)]);
  };
  const d1 = await dossier();
  // À la main : chaque tarif et chaque trajet, quatre groupes, chaque règle de commission.
  let i = 0;
  for (const personnes of GROUPES) {
    for (const t of tarifs) { i++; await resa(d1, { prestation_id: t, personnes, partenaire_id: partenaires[i % 6], paye_sur_place: i % 2 === 0, details: i % 3 ? {} : { jours: 3 } }); }
    for (const t of trajets) { i++; await resa(d1, { trajet_id: t, personnes, partenaire_id: partenaires[i % 6], paye_sur_place: i % 2 === 0 }); }
    for (const p of partenaires) await resa(d1, { prestation_id: tarifs[0], personnes, partenaire_id: p, paye_sur_place: true });
  }
  await resa(d1, { prestation_id: tarifs[0], details: { options: [{ prestation_id: option, qte: 2 }] } });
  await resa(d1, { libelle: "Hors catalogue", partenaire_id: partenaires[3], paye_sur_place: true });
  // Par les lignes d'un devis puis d'une facture : net du catalogue, ligne enfant, net propre à la ligne, trajet, option, remise.
  for (const type of ["devis", "facture"]) {
    const d = await dossier();
    const doc = uid();
    const lignes = [
      { id: "a", prestation_id: tarifs[0], qte: 3, unite: 900, montant: 2700, libelle: "Adultes" },
      { id: "b", prestation_id: tarifs[1], qte: 1, unite: 500, montant: 500, libelle: "Tour, child", intro: "(per child)" },
      { id: "c", prestation_id: tarifs[2], qte: 2, unite: 800, montant: 1600, libelle: "Net de la ligne" },
      { id: "d", trajet_id: trajets[0], qte: 2, unite: 300, montant: 600, libelle: "Bateau" },
      { id: "e", trajet_id: trajets[0], qte: 1, unite: 200, montant: 200, libelle: "Bateau, enfant" },
      { id: "f", prestation_id: option, option_de: "a", qte: 2, unite: 90, montant: 180, libelle: "Option" },
      { id: "g", kind: "remise", montant: -100 },
      { id: "h", prestation_id: tarifs[6], qte: 1, unite: 900, montant: 900, libelle: "Sans net" },
    ];
    await db.query("insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, $3, $4, '2026-11-20', $5)", [doc, e.id, d, type, J({ lignes })]);
    await db.query("insert into documents_nets (entite_id, document_id, nets) values ($1, $2, $3)", [e.id, doc, J({ c: base * 5 })]);
    for (const [ligne_id, autres] of [["a", ["f", "g"]], ["b", []], ["c", []], ["d", ["e"]], ["h", []]]) for (const p of partenaires) await resa(d, { ligne_id, details: { lignes_ids: autres }, partenaire_id: p, paye_sur_place: p !== partenaires[0], prestation_id: tarifs[0] });
  }
  await resa(await dossier(true), { prestation_id: tarifs[0] });
  await resa(d1, { prestation_id: tarifs[0], statut: "annule" });
}

// Saisies à la main, payées et reçues : elles restent.
await db.exec(`update reservations_nets set net_prevu = net_prevu + 1 where id in (select id from reservations_nets where net_prevu is not null order by reservation_id limit 10);
  update reservations_nets set net_paye = net_prevu, paye_le = '2026-11-21' where id in (select id from reservations_nets where net_prevu is not null order by reservation_id limit 10 offset 20);
  update reservations_nets set commission_recue = commission_prevue, commission_recue_le = '2026-11-21' where id in (select id from reservations_nets where commission_prevue is not null order by reservation_id limit 10 offset 5)`);

const lignes = async () => (await q("select entite_id, reservation_id, net_prevu::text, net_prevu_auto::text, net_paye::text, paye_le::text, commission_prevue::text, commission_prevue_auto::text, commission_recue::text, commission_recue_le::text from reservations_nets order by reservation_id")).map(J);
// Ce que la base rend : les lignes telles quelles, les mêmes recalculées sur place, puis refaites depuis rien, et les analyses.
async function releve() {
  const r = { enPlace: await lignes() };
  await db.exec("begin; select calculer_nets_reservation(id, false, true) from reservations order by id");
  r.recalculees = await lignes();
  await db.exec("delete from reservations_nets; select calculer_nets_reservation(id, false, true) from reservations order by id");
  r.refaites = await lignes();
  await db.exec("rollback");
  r.calcul = (await q("select r.id, (net_reservation_calcule(r)).* from reservations r order by r.id")).map(J);
  await db.exec(`select set_config('request.jwt.claim.sub', '${admin}', false)`);
  r.analyses = [];
  for (const e of entites) r.analyses.push(J((await q("select analyse_faits($1, '2026-11-01', '2026-11-30', '2026-11-20') a", [e.id]))[0].a));
  await db.exec("select set_config('request.jwt.claim.sub', '', false)");
  return r;
}
const ecarts = (a, b) => Object.keys(a).flatMap((k) => (a[k].length !== b[k].length ? [`${k} : ${a[k].length} puis ${b[k].length}`] : a[k].filter((x, i) => x !== b[k][i]).map((x) => `${k} : ${x.slice(0, 200)}`)));
const compare = (a, b, quoi) => { const x = ecarts(a, b); ok(x.length === 0, `${quoi} : identique ligne pour ligne${x.length ? ` (${x.length} écarts, ${x[0]})` : ""}`); };

console.log("== Avant ==");
const a = await releve();
for (const e of entites) {
  const l = a.refaites.map((x) => JSON.parse(x)).filter((x) => x.entite_id === e.id);
  ok(l.filter((x) => x.net_prevu !== null).length > 40 && l.filter((x) => x.commission_prevue !== null).length > 30, `${e.slug} : ${l.length} lignes, ${l.filter((x) => x.net_prevu !== null).length} nets, ${l.filter((x) => x.commission_prevue !== null).length} commissions`);
}
console.log("== Après ==");
await db.exec(lire(MIG));
compare(a, await releve(), "migration 241");
ok((await q("select count(*)::int n from pg_proc where proname = 'net_catalogue_ligne'"))[0].n === 1, "une seule signature de net_catalogue_ligne");
ok((await q("select bool_or(has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute')) v from pg_proc where proname in ('net_catalogue_ligne', 'net_reservation_calcule', 'calculer_nets_reservation', 'partenaire_courses_de', 'partenaire_notif_courses')"))[0].v === false, "fonctions internes fermées à l'API");
ok((await q("select has_function_privilege('authenticated', 'analyse_faits(uuid, date, date, date, text[])', 'execute') v, has_function_privilege('anon', 'analyse_faits(uuid, date, date, date, text[])', 'execute') w"))[0].v, "analyse_faits reste ouverte aux comptes connectés");
console.log("== Rejeu et retour ==");
await db.exec(lire(MIG));
compare(a, await releve(), "rejouée");
horsEtatFinal("retour arrière et rejeu de la migration 241", 1);
await db.exec(lire(RETOUR));
compare(a, await releve(), "retour");
await db.exec(lire(MIG));
compare(a, await releve(), "reprise après le retour");
for (const f of apres) await db.exec(lire(f));
ok(true, `${apres.length} migration(s) suivante(s) appliquée(s)`);

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
