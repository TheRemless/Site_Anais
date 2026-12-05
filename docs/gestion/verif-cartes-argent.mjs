// Vérifie la migration 263 (cartes d'argent de l'Assistant) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations. Données inventées.
// UNE SEULE PROPRIÉTÉ : ce que la carte écrit est exactement ce que l'écran aurait écrit, une fois et une seule.
//   * chaque cas se joue sur deux fiches jumelles : l'une par la carte (planArgent, puis agent_argent), l'autre par le chemin de l'écran (les mêmes colonnes
//     écrites ligne à ligne pour une commission, nets_payer et nets_annuler_paiement, insertion du paiement). Les deux lignes doivent être égales ;
//   * la carte rejouée (double clic, autre onglet, autre personne, réponse perdue) n'écrit rien de plus ;
//   * la fiche a changé entre l'affichage et le clic : rien n'est écrit, la carte reste à décider ;
//   * « Annuler » remet la fiche comme avant, une seule fois, et refuse si quelqu'un a écrit depuis ;
//   * droits manquants, autre organisation, dossier supprimé, date à venir : refusé, rien n'est écrit.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-cartes-argent.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC || new URL("../../src/gestion/js/", import.meta.url).href;
const { planArgent, empreinteArgent, poserIdentifiants } = await import(`${SRC}agent-argent-calc.mjs`);
const { ecrituresEncaissement, aRecevoirParPartenaire, VALEURS_ANNULATION } = await import(`${SRC}encaisser-calc.mjs`);
const { typePaiement } = await import(`${SRC}dossier-gestes-calc.mjs`);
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
const NOTRE = "migration-263-cartes-argent.sql";
const RETOUR = "retour-263-cartes-argent.sql";
const migrations = migrationsDuDepot();
ok(migrations.includes(NOTRE), "la migration 263 est dans la liste");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire(NOTRE));
ok(true, "toutes les migrations passent, et la 263 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
// Les lignes telles que l'écran les reçoit : dates en texte, montants en nombres.
const propre = (x) => x && Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v instanceof Date ? (/_le$|^date/.test(k) && !/(_at|cree_le|maj_le|corrigee_le|updated)/.test(k) ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}` : v.toISOString()) : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) && !/ref|note|motif/.test(k) ? Number(v) : v]));

// ---- Les personnes -----------------------------------------------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
await db.query("update organisations set options = array(select distinct unnest(coalesce(options, '{}') || array['banque', 'assistant'])) where id = $1", [Z]);
await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"devise\":\"THB\"}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [SECRET]);
const AILLEURS = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{assistant}') returning id")).id;
const compte = async (email, org, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
  return id;
};
const membre = async (u, permissions, nom) => {
  const r = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [SECRET, nom, permissions])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, SECRET, r]);
};
const TOUT = ["dossiers.lire", "dossiers.ecrire", "clients.lire", "partenaires.lire", "partenaires.nets", "finances.voir", "paiements.ecrire", "banque.voir", "banque.rapprocher", "reglages.ecrire", "equipe.gerer"];
const lea = await compte("lea@essai.local", Z);
await membre(lea, TOUT, "Tout");
const rose = await compte("rose@essai.local", Z);
await membre(rose, TOUT, "Tout aussi");
const sans = {};
for (const d of ["partenaires.nets", "finances.voir", "paiements.ecrire", "dossiers.ecrire", "banque.rapprocher"]) {
  sans[d] = await compte(`sans-${d}@essai.local`, Z);
  await membre(sans[d], TOUT.filter((x) => x !== d), `Sans ${d}`);
}
const etranger = await compte("admin@ailleurs.local", AILLEURS, true);

// ---- Les fiches --------------------------------------------------------------------------------------------------------------------------------------
const AJD = propre(await un("select jour_organisation($1) date", [Z])).date;
const plus = (n) => new Date(Date.parse(`${AJD}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const P = (await un("insert into partenaires (entite_id, nom) values ($1, 'Grottes Essai') returning id", [SECRET])).id;
const C = (await un("insert into clients (entite_id, nom) values ($1, 'Client Essai') returning id", [SECRET])).id;
let rang = 0;
const dossier = async () => (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [SECRET, `ESSAI-263-${++rang}`, C])).id;
const service = async (net, { surPlace = true, d = null } = {}) => {
  const id = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, $3, 'Tour', current_date - 5, 'confirme', 5000, $4) returning id", [SECRET, d || (await dossier()), P, surPlace])).id;
  const cles = Object.keys(net);
  await db.query(`insert into reservations_nets (entite_id, reservation_id, ${cles.join(", ")}) values ($1, $2, ${cles.map((_, i) => `$${i + 3}`).join(", ")}) on conflict (reservation_id) do update set ${cles.map((k) => `${k} = excluded.${k}`).join(", ")}`, [SECRET, id, ...cles.map((k) => (net[k] && typeof net[k] === "object" ? JSON.stringify(net[k]) : net[k]))]);
  return id;
};
const net = async (res) => propre(await un("select * from reservations_nets where reservation_id = $1", [res]));
const CONV = {};
for (const u of [lea, rose]) CONV[u] = (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Essai') returning id", [SECRET, u])).id;
// La carte, proposée puis prise, comme au clic.
const prendre = async (qui, id) => { const r = await essaie(qui, "select prendre_agent_carte_equipe($1) r", [id]); return r.ok && r.rows[0].r; };
async function carte(qui, choix, { pris = true } = {}) {
  const id = (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, 'argent', 'Essai', $2) returning id", [CONV[lea], JSON.stringify({ choix })])).id;
  if (pris) await prendre(qui, id);
  return id;
}
const lu = async (choix) => {
  if (choix.sorte === "paiement") {
    const d = propre(await un("select d.*, coalesce(r.total, 0) total, coalesce(r.recu, 0) recu, r.devise from dossiers d left join dossiers_resume r on r.dossier_id = d.id where d.id = $1", [choix.dossier_id]));
    const paiements = (await tous("select * from paiements where dossier_id = $1 order by created_at, id", [choix.dossier_id])).map(propre);
    return { reservations: [], netDe: () => null, ecartees: new Set(), ajd: AJD, dossier: d, resume: d && { total: d.total, devise: d.devise }, paiements };
  }
  const reservations = (await tous("select * from reservations where id = any($1)", [choix.reservations])).map(propre);
  const nets = new Map((await tous("select * from reservations_nets where reservation_id = any($1)", [choix.reservations])).map(propre).map((n) => [n.reservation_id, n]));
  return { reservations, netDe: (r) => nets.get(r.id) || null, ecartees: new Set((await tous("select id from dossiers where annule")).map((d) => d.id)), ajd: AJD };
};
const jouer = (qui, id, plan) => {
  const x = poserIdentifiants(plan, id, randomUUID);
  return essaie(qui, "select agent_argent($1, $2, $3) r", [id, JSON.stringify(x.geste), x.defaire ? JSON.stringify(x.defaire) : null]);
};
const defaire = (qui, id) => essaie(qui, "select agent_argent($1) r", [id]);
const fait = (r) => r.ok && r.rows[0].r.ok === true && !r.rows[0].r.deja;
const deja = (r) => r.ok && r.rows[0].r.ok === true && r.rows[0].r.deja === true;
const change = (r) => !r.ok && /compta_change|a changé depuis/.test(r.err);
const statut = async (id) => (await un("select statut from agent_cartes where id = $1", [id])).statut;

// Deux lignes égales, sauf ce qui ne peut pas l'être : les identifiants, les lots et les horloges.
const VARIABLES = new Set(["id", "reservation_id", "dossier_id", "created_at", "updated_at", "modifie_par", "paye_lot", "cree_par"]);
const sansLot = (v) => (Array.isArray(v) ? v.map((x) => ({ ...x, lot: !!x.lot })) : v);
const memes = (a, b) => JSON.stringify(Object.entries(a).filter(([k]) => !VARIABLES.has(k)).map(([k, v]) => [k, k === "paye_versements" ? sansLot(v) : v]).sort()) === JSON.stringify(Object.entries(b).filter(([k]) => !VARIABLES.has(k)).map(([k, v]) => [k, k === "paye_versements" ? sansLot(v) : v]).sort());
const ecart = (a, b) => Object.keys(a).filter((k) => !VARIABLES.has(k) && JSON.stringify(sansLot(a[k])) !== JSON.stringify(sansLot(b[k]))).map((k) => `${k}: ${JSON.stringify(a[k])} / ${JSON.stringify(b[k])}`).join(", ");
const ecrire = async (qui, res, valeurs) => {
  const cles = Object.keys(valeurs);
  const r = await essaie(qui, `update reservations_nets set ${cles.map((k, i) => `${k} = $${i + 2}`).join(", ")} where reservation_id = $1 returning id`, [res, ...cles.map((k) => valeurs[k])]);
  if (!r.ok || !r.rows.length) throw new Error(`écran : ${r.err || "refusé"}`);
};

// ---- Commission --------------------------------------------------------------------------------------------------------------------------------------
const PREVUE = { commission_prevue: 600 };
const PARTIELLE = { commission_prevue: 600, commission_recue: 250, commission_partielle_le: plus(-3), commission_recue_moyen: "virement" };
const COMMISSIONS = [
  ["totale", PREVUE, { montant: null, date: plus(-1), moyen: "virement" }],
  ["partielle, le reste plus tard", PREVUE, { montant: 250, date: plus(-1), moyen: "especes", suite: "plus_tard" }],
  ["partielle et soldée avec un motif", PREVUE, { montant: 250, date: plus(-1), moyen: "especes", suite: "solder", motif: "rabais" }],
  ["second versement qui solde", PARTIELLE, { montant: null, date: AJD, moyen: "especes" }],
  ["second versement encore partiel", PARTIELLE, { montant: 100, date: plus(-6), moyen: "" , suite: "plus_tard" }],
  ["plus que prévu", PREVUE, { montant: 700, date: AJD, moyen: "virement", motif: "plus_cher" }],
  ["sans rien de prévu", { commission_prevue: null }, { montant: 450, date: AJD, moyen: "virement" }],
  ["d'un mois passé", PREVUE, { montant: null, date: plus(-40), moyen: "virement" }],
];
for (const [nom, depart, c] of COMMISSIONS) {
  const [a, b] = [await service(depart), await service(depart)];
  const choix = { sorte: "commission", action: "noter", reservations: [a], suite: "", motif: "", ...c };
  const l = await lu(choix);
  const plan = planArgent(choix, l);
  const id = await carte(lea, choix);
  const avant = await net(a);
  const r = await jouer(lea, id, plan);
  // L'écran « À encaisser » : ecrituresEncaissement, puis chaque ligne modifiée.
  const lb = await lu({ ...choix, reservations: [b] });
  const d = aRecevoirParPartenaire(lb.reservations, lb.netDe, { ajd: AJD }).flatMap((p) => p.dossiers)[0];
  const e = ecrituresEncaissement(d, lb.netDe, { montant: c.montant ?? d.reste, date: c.date, moyen: c.moyen || null, suite: c.suite || "solder", motif: c.motif || null, note: "" });
  for (const x of e.ecritures) await ecrire(lea, x.reservation_id, x.valeurs);
  const [na, nb] = [await net(a), await net(b)];
  ok(fait(r) && memes(na, nb) && (await statut(id)) === "validee", `commission ${nom} : la carte écrit ce que l'écran écrit${fait(r) ? ` ${ecart(na, nb)}` : ` (${r.err || JSON.stringify(r.rows)})`}`);
  ok(deja(await jouer(lea, id, plan)) && deja(await jouer(rose, id, plan)) && memes(await net(a), na), `commission ${nom} : rejouée par elle ou une autre, rien de plus`);
  const x = await defaire(lea, id);
  const apres = await net(a);
  ok(fait(x) && memes(apres, avant), `commission ${nom} : annulée, la fiche dit ce qu'elle disait (${x.err || ecart(apres, avant)})`);
  ok(deja(await defaire(rose, id)) && memes(await net(a), avant), `commission ${nom} : annulée une seule fois`);
}
{
  // Un service sans ligne de nets (une course) : créée avec l'écriture, comme l'écran qui l'insère.
  const [a, b] = [await service({ net_prevu: null }), await service({ net_prevu: null })];
  await db.query("delete from reservations_nets where reservation_id = any($1)", [[a, b]]);
  const choix = { sorte: "commission", action: "noter", reservations: [a], montant: 150, date: AJD, moyen: "especes", suite: "", motif: "" };
  const plan = planArgent(choix, await lu(choix));
  const id = await carte(lea, choix);
  const r = await jouer(lea, id, plan);
  const i = await essaie(lea, "insert into reservations_nets (entite_id, reservation_id, commission_prevue, commission_recue, commission_recue_le, commission_recue_moyen) values ($1, $2, 150, 150, $3, 'especes')", [SECRET, b, AJD]);
  ok(fait(r) && i.ok && memes(await net(a), await net(b)), `commission sans ligne de nets : créée comme l'écran (${r.err || i.err || ecart(await net(a), await net(b))})`);
  ok(deja(await jouer(lea, id, plan)) && fait(await defaire(lea, id)) && !(await net(a)).commission_recue, "rejouée sans effet, puis annulée");
  // Quelqu'un l'a créée entre-temps : rien n'est écrit.
  const c = await service({ net_prevu: null });
  await db.query("delete from reservations_nets where reservation_id = $1", [c]);
  const cc = { ...choix, reservations: [c] };
  const pc = planArgent(cc, await lu(cc));
  await essaie(rose, "insert into reservations_nets (entite_id, reservation_id, commission_prevue) values ($1, $2, 90)", [SECRET, c]);
  ok(change(await jouer(lea, await carte(lea, cc), pc)) && !(await net(c)).commission_recue, "ligne créée entre-temps par une autre : rien n'est écrit");
}
{
  // Deux services du même dossier : réparti comme l'écran.
  const faire = async () => { const d = await dossier(); return [await service({ commission_prevue: 600 }, { d }), await service({ commission_prevue: 300 }, { d })]; };
  const [a, b] = [await faire(), await faire()];
  const choix = { sorte: "commission", action: "noter", reservations: a, montant: 500, date: AJD, moyen: "virement", suite: "plus_tard", motif: "" };
  const plan = planArgent(choix, await lu(choix));
  const id = await carte(lea, choix);
  const r = await jouer(lea, id, plan);
  const lb = await lu({ ...choix, reservations: b });
  const d = aRecevoirParPartenaire(lb.reservations, lb.netDe, { ajd: AJD }).flatMap((p) => p.dossiers)[0];
  for (const x of ecrituresEncaissement(d, lb.netDe, { montant: 500, date: AJD, moyen: "virement", suite: "plus_tard" }).ecritures) await ecrire(lea, x.reservation_id, x.valeurs);
  const recus = async (l) => (await Promise.all(l.map(net))).map((n) => n.commission_recue).sort().join();
  ok(fait(r) && (await recus(a)) === (await recus(b)), `deux services d'un dossier : répartis comme l'écran (${await recus(a)})`);
}
{
  // Corriger puis annuler : « non, c'était 500 », puis « je me suis trompée ».
  const a = await service(PARTIELLE);
  const c1 = { sorte: "commission", action: "noter", reservations: [a], montant: 300, date: AJD, moyen: "especes", suite: "plus_tard", motif: "" };
  const p1 = planArgent(c1, await lu(c1));
  const id1 = await carte(lea, c1);
  await jouer(lea, id1, p1);
  const res = (await un("select resultat from agent_cartes where id = $1", [id1])).resultat;
  const c2 = { ...c1, action: "corriger", montant: 200, base: { [a]: res.defaire.compta.fiches[0].valeurs } };
  const p2 = planArgent(c2, await lu(c2));
  const id2 = await carte(lea, c2);
  const r2 = await jouer(lea, id2, p2);
  let n = await net(a);
  ok(fait(r2) && n.commission_recue === 450 && !n.commission_recue_le, `corrigée : 250 déjà reçus plus 200, pas 200 tout court (${r2.err || n.commission_recue})`);
  ok(change(await defaire(lea, id1)), "la première carte ne s'annule plus : la fiche ne dit plus ce qu'elle a écrit");
  const r3 = await defaire(lea, id2);
  n = await net(a);
  ok(fait(r3) && n.commission_recue === 550, `la correction annulée rend le montant d'avant elle (${r3.err || n.commission_recue})`);
  const c3 = { sorte: "commission", action: "annuler", reservations: [a], montant: null, base: c2.base };
  const b = await service(PARTIELLE);
  const r4 = await jouer(lea, await carte(lea, c3), planArgent(c3, await lu(c3)));
  ok(fait(r4) && memes(await net(a), await net(b)), `annuler après la correction : l'état d'avant la première carte, les 250 déjà reçus restent (${r4.err || ecart(await net(a), await net(b))})`);
  const c4 = { ...c3, base: undefined };
  ok(planArgent(c4, await lu(c4)).erreur === "plusieurs_versements", "sans carte, une réception partielle renvoie à l'écran");
  const [x, y] = [await service({ ...PREVUE, commission_recue: 600, commission_recue_le: plus(-2), commission_recue_moyen: "virement" }), await service({ ...PREVUE, commission_recue: 600, commission_recue_le: plus(-2), commission_recue_moyen: "virement" })];
  await ecrire(lea, y, VALEURS_ANNULATION);
  const c5 = { ...c4, reservations: [x] };
  const r5 = await jouer(lea, await carte(lea, c5), planArgent(c5, await lu(c5)));
  ok(fait(r5) && memes(await net(x), await net(y)), `annuler la seule réception, sans carte : comme l'écran (${r5.err || ecart(await net(x), await net(y))})`);
}
// Une, deux, trois corrections, puis l'annulation par la phrase : l'état d'avant plus le dernier montant, puis l'état d'avant, en base.
for (const [nom, depart, suite] of [["partielle", PREVUE, [200, 150, 120, 180]], ["soldée", PREVUE, [600, 500, 450, 600]], ["après un versement", PARTIELLE, [90, 80, 60, 70]], ["libre", { commission_prevue: null }, [150, 120, 130, 90]]]) {
  const a = await service(depart);
  const avant = await net(a);
  let base = null;
  let bon = true;
  for (const [i, montant] of suite.entries()) {
    const c = { sorte: "commission", action: i ? "corriger" : "noter", reservations: [a], montant, date: AJD, moyen: "virement", suite: "plus_tard", motif: "", ...(i ? { base } : {}) };
    const id = await carte(lea, c);
    bon = bon && fait(await jouer(lea, id, planArgent(c, await lu(c)))) && (await net(a)).commission_recue === (depart.commission_recue || 0) + montant && (await net(a)).commission_prevue === (depart.commission_prevue ?? montant);
    if (!i) base = { [a]: (await un("select resultat from agent_cartes where id = $1", [id])).resultat.defaire.compta.fiches[0].valeurs };
    const x = { sorte: "commission", action: "annuler", reservations: [a], montant: null, base };
    const ix = await carte(lea, x);
    bon = bon && fait(await jouer(lea, ix, planArgent(x, await lu(x)))) && memes(await net(a), avant) && fait(await defaire(lea, ix));
  }
  ok(bon, `commission ${nom} : zéro à trois corrections, chacune puis l'annulation exactes`);
}

// ---- Net d'un partenaire -----------------------------------------------------------------------------------------------------------------------------
const VERSE = (m, le, moyen = "virement") => ({ net_prevu: 3000, net_paye: m, paye_le: le, paye_moyen: moyen, paye_lot: randomUUID(), paye_versements: null });
for (const [nom, depart, c] of [
  ["en entier", { net_prevu: 3000 }, { montant: null, date: plus(-1), moyen: "especes" }],
  ["en partie", { net_prevu: 3000 }, { montant: 1000, date: plus(-1), moyen: "virement" }],
  ["le solde après un ancien versement", VERSE(1000, plus(-9)), { montant: null, date: AJD, moyen: "" }],
]) {
  const [a, b] = [await service(depart, { surPlace: false }), await service(depart, { surPlace: false })];
  const choix = { sorte: "net", action: "noter", reservations: [a], ...c };
  const plan = planArgent(choix, await lu(choix));
  const id = await carte(lea, choix);
  const avant = await net(a);
  const r = await jouer(lea, id, plan);
  const nb0 = await net(b);
  await essaie(lea, "select nets_payer($1, gen_random_uuid(), $2, $3)", [JSON.stringify([{ reservation_id: b, vu: nb0.net_paye || 0, montant: c.montant ?? 3000 - (nb0.net_paye || 0) }]), c.date, c.moyen || null]);
  const [na, nb] = [await net(a), await net(b)];
  ok(fait(r) && memes(na, nb), `net ${nom} : la carte écrit ce que l'écran écrit (${r.err || ecart(na, nb)})`);
  ok(na.paye_versements.at(-1).lot === id, `net ${nom} : le versement porte l'identifiant de la carte`);
  ok(deja(await jouer(rose, id, plan)) && (await net(a)).net_paye === na.net_paye, `net ${nom} : rejoué, pas payé deux fois`);
  const x = await defaire(lea, id);
  const apres = await net(a);
  ok(fait(x) && (apres.net_paye || 0) === (avant.net_paye || 0) && apres.paye_le === avant.paye_le, `net ${nom} : annulé, seul ce versement part (${x.err || apres.net_paye})`);
  ok(deja(await defaire(lea, id)), `net ${nom} : annulé une seule fois`);
}
{
  const a = await service({ net_prevu: 3000 }, { surPlace: false });
  const c1 = { sorte: "net", action: "noter", reservations: [a], montant: 1000, date: plus(-1), moyen: "virement" };
  const id1 = await carte(lea, c1);
  await jouer(lea, id1, planArgent(c1, await lu(c1)));
  const c2 = { ...c1, action: "corriger", montant: 500, versement: id1 };
  const p2 = planArgent(c2, await lu(c2));
  const id2 = await carte(lea, c2);
  const r = await jouer(lea, id2, p2);
  ok(fait(r) && (await net(a)).net_paye === 500 && (await net(a)).paye_versements.length === 1, `net corrigé de 1 000 à 500 en un geste (${r.err || ""})`);
  // Un collègue paie 700 entre-temps : annuler la carte effacerait son travail.
  await essaie(rose, "select nets_payer($1, gen_random_uuid(), $2)", [JSON.stringify([{ reservation_id: a, vu: 500, montant: 700 }]), AJD]);
  ok(change(await defaire(lea, id2)) && (await net(a)).net_paye === 1200, "un autre paiement est passé : l'annulation est refusée, rien ne bouge");
  ok(planArgent({ ...c1, montant: 5000 }, await lu(c1)).erreur === "trop", "payé en trop : pas de carte");
  // Deux services d'un coup : tout ou rien.
  const [x, y] = [await service({ net_prevu: 400 }, { surPlace: false }), await service({ net_prevu: 600 }, { surPlace: false })];
  const c3 = { sorte: "net", action: "noter", reservations: [x, y], montant: 1000, date: AJD, moyen: "virement" };
  const p3 = planArgent(c3, await lu(c3));
  await ecrire(rose, y, { net_prevu: 500 });
  const id3 = await carte(lea, c3);
  const r3 = await jouer(lea, id3, p3);
  ok(!r3.ok && !(await net(x)).net_paye && (await statut(id3)) === "proposee", "deux services, l'un a changé : rien n'est payé, la carte reste à décider");
}

// ---- Paiement d'un client ----------------------------------------------------------------------------------------------------------------------------
const PAI = async (d) => (await tous("select * from paiements where dossier_id = $1 order by montant", [d])).map(propre);
const devisDe = async (total) => {
  const d = await dossier();
  await db.query("insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'facture', current_date - 9, $3)", [SECRET, d, JSON.stringify({ devise: "THB", lignes: [{ id: "l1", kind: "service", texte: "Tour", qte: 1, unite: total }] })]);
  return d;
};
for (const [nom, deja0, c] of [
  ["acompte", 0, { montant: 258, date: plus(-1), moyen: "virement" }],
  ["solde", 400, { montant: 600, date: AJD, moyen: "especes" }],
  ["en trop", 0, { montant: 1200, date: AJD, moyen: "especes" }],
  ["dans une autre devise", 0, { montant: 900, date: AJD, moyen: "virement", origine: { montant: 25, devise: "CHF" } }],
]) {
  const [a, b] = [await devisDe(1000), await devisDe(1000)];
  if (deja0) for (const d of [a, b]) await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, $3, $4, 'acompte', 'virement')", [SECRET, d, plus(-20), deja0]);
  const choix = { sorte: "paiement", action: "noter", reservations: [], dossier_id: a, origine: null, ...c };
  const l = await lu(choix);
  const plan = planArgent(choix, l);
  const id = await carte(lea, choix);
  const r = await jouer(lea, id, plan);
  // Le dossier : insertion, puis acceptation du devis.
  const o = c.origine || {};
  const e = await essaie(lea, "insert into paiements (entite_id, dossier_id, date, montant, type, moyen, origine_montant, origine_devise, note) values ($1, $2, $3, $4, $5, $6, $7, $8, '')", [SECRET, b, c.date, c.montant, typePaiement({ montant: c.montant, recu: deja0, total: l.resume.total }), c.moyen, o.montant ?? null, o.devise || ""]);
  if (!e.ok) ok(false, `écran : ${e.err}`);
  await essaie(lea, "update dossiers set accepte_le = $2 where id = $1 and accepte_le is null", [b, c.date]);
  const [pa, pb] = [await PAI(a), await PAI(b)];
  const acc = async (d) => propre(await un("select accepte_le from dossiers where id = $1", [d])).accepte_le;
  ok(fait(r) && pa.length === pb.length && pa.every((p, i) => memes(p, pb[i])) && (await acc(a)) === (await acc(b)), `paiement ${nom} : la carte écrit ce que le dossier écrit (${r.err || pa.map((p, i) => ecart(p, pb[i] || {})).join()})`);
  ok(deja(await jouer(lea, id, plan)) && deja(await jouer(rose, id, plan)) && (await PAI(a)).length === pa.length, `paiement ${nom} : rejoué, pas de second paiement`);
  const x = await defaire(lea, id);
  ok(fait(x) && (await PAI(a)).length === (deja0 ? 1 : 0), `paiement ${nom} : annulé (${x.err || ""})`);
}
{
  const d = await devisDe(1000);
  const c1 = { sorte: "paiement", action: "noter", reservations: [], dossier_id: d, montant: 258, date: AJD, moyen: "virement", origine: null };
  const p1 = planArgent(c1, await lu(c1));
  // Deux personnes, deux cartes, le même paiement : la seconde est refusée par la base.
  const [i1, i2] = [await carte(lea, c1), await carte(rose, c1)];
  const r1 = await jouer(lea, i1, p1);
  const r2 = await jouer(rose, i2, p1);
  ok(fait(r1) && change(r2) && (await PAI(d)).length === 1 && (await statut(i2)) === "proposee", "deux cartes pour le même paiement : une seule ligne");
  ok(planArgent(c1, await lu(c1)).double !== null, "et la carte refaite prévient qu'il est déjà noté");
  const c2 = { ...c1, action: "corriger", montant: 285, paiement_id: i1 };
  const id = await carte(lea, c2);
  const r3 = await jouer(lea, id, planArgent(c2, await lu(c2)));
  ok(fait(r3) && (await PAI(d))[0].montant === 285, `paiement corrigé (${r3.err || ""})`);
  ok(fait(await defaire(lea, id)) && (await PAI(d))[0].montant === 258, "la correction s'annule");
  const c4 = { ...c1, action: "annuler", paiement_id: i1, montant: null };
  const i4 = await carte(lea, c4);
  ok(fait(await jouer(lea, i4, planArgent(c4, await lu(c4)))) && !(await PAI(d)).length, "« il n'a pas payé » : la ligne part");
  ok(fait(await defaire(lea, i4)) && (await PAI(d))[0].montant === 258 && (await PAI(d))[0].id === i1, "et se remet, la même");
  // Le dossier supprimé entre la proposition et le clic.
  const c5 = { ...c1, dossier_id: await devisDe(500) };
  const p5 = planArgent(c5, await lu(c5));
  await db.query("delete from dossiers where id = $1", [c5.dossier_id]);
  const i5 = await carte(lea, c5);
  ok(change(await jouer(lea, i5, p5)) && (await statut(i5)) === "proposee", "dossier supprimé entre-temps : rien n'est écrit");
  // Le total du dossier a changé : « acompte » serait peut-être « solde ».
  const c6 = { ...c1, dossier_id: await devisDe(500) };
  const p6 = planArgent(c6, await lu(c6));
  await db.query("update documents set contenu = jsonb_set(contenu, '{lignes,0,unite}', '258') where dossier_id = $1", [c6.dossier_id]);
  ok(change(await jouer(lea, await carte(lea, c6), p6)) && !(await PAI(c6.dossier_id)).length, "facture changée entre-temps : rien n'est écrit");
}

// ---- En banque ---------------------------------------------------------------------------------------------------------------------------------------
const CPT = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '1234567890', 'THB') returning id", [Z, SECRET])).id;
const IMP = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, $4, 'pdf', repeat('a', 64), 0, 0) returning id", [Z, SECRET, CPT, AJD.slice(0, 7)])).id;
let rangM = 0;
const mouvement = async (montant) => (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, $6, $7, 0, $8) returning id", [IMP, CPT, Z, SECRET, ++rangM, plus(-2), montant, String(rangM).padStart(64, "0")])).id;
const parts = async (m) => (await tous("select cible, montant::float8 montant from banque_rapprochements where mouvement_id = $1 and statut = 'valide'", [m])).map((x) => `${x.cible} ${x.montant}`).join();
const enBanque = (m) => ({ mouvement_id: m, date: plus(-2) });
{
  const a = await service(PREVUE);
  const m = await mouvement(600);
  const c = { sorte: "commission", action: "noter", reservations: [a], montant: 600, date: plus(-2), moyen: "virement", suite: "", motif: "", banque: enBanque(m) };
  const plan = planArgent(c, await lu(c));
  const refuse = await jouer(sans["banque.rapprocher"], await carte(sans["banque.rapprocher"], c), plan);
  ok(!fait(refuse) && !(await net(a)).commission_recue && !(await parts(m)), "sans « banque.rapprocher » : ni rattachée ni notée");
  const id = await carte(lea, c);
  const r = await jouer(lea, id, plan);
  ok(fait(r) && (await net(a)).commission_recue === 600 && (await parts(m)) === "commission 600", `commission notée et rattachée en un geste (${r.err || await parts(m)})`);
  const c2 = { sorte: "commission", action: "annuler", reservations: [a], montant: null };
  const r2 = await jouer(lea, await carte(lea, c2), planArgent(c2, await lu(c2)));
  ok(!r2.ok && (await net(a)).commission_recue === 600, "une commission que la banque prouve ne s'annule pas par une autre carte");
  const x = await defaire(lea, id);
  ok(fait(x) && !(await net(a)).commission_recue && !(await parts(m)), `annulée : la fiche et le mouvement reviennent (${x.err || ""})`);
}
{
  const a = await service({ net_prevu: 3000 }, { surPlace: false });
  const m = await mouvement(-3000);
  const c = { sorte: "net", action: "noter", reservations: [a], montant: 3000, date: plus(-2), moyen: "virement", banque: enBanque(m) };
  const id = await carte(lea, c);
  const r = await jouer(lea, id, planArgent(c, await lu(c)));
  const n = await net(a);
  ok(fait(r) && n.net_paye === 3000 && n.paye_versements.length === 1 && (await parts(m)) === "net 3000", `net rattaché à la sortie : un seul versement (${r.err || JSON.stringify(n.paye_versements)})`);
  const x = await defaire(lea, id);
  ok(fait(x) && !(await net(a)).net_paye && !(await parts(m)), `annulé : la sortie est de nouveau à expliquer (${x.err || ""})`);
  // Une sortie rattachée dans la Banque à un net déjà noté à la main attend sa réponse : la carte la donne, jamais un second paiement.
  const b = await service(VERSE(1000, plus(-3)), { surPlace: false });
  const m2 = await mouvement(-1000);
  const cl = await essaie(lea, "select banque_classer($1, $2)", [m2, JSON.stringify([{ cible: "net", cible_id: (await net(b)).id, montant: 1000 }])]);
  const attente = (await essaie(lea, "select * from nets_sorties_a_trancher($1)", [b])).rows || [];
  ok(attente.length === 1, `une sortie attend sa réponse (${cl.err || JSON.stringify(await net(b))})`);
  const avecBanque = async (ch) => { const l = await lu(ch); const nb = await net(b); return { ...l, netDe: () => ({ ...nb, sorti_banque: 1000, sorti_banque_le: plus(-2), sorties_attente: attente.map((y) => ({ rapprochement: y.rapprochement, montant: Number(y.montant), date_sortie: plus(-2) })) }) }; };
  const c3 = { sorte: "net", action: "noter", reservations: [b], montant: null, date: AJD, moyen: "" };
  ok(planArgent(c3, await avecBanque(c3)).erreur === "sortie_a_departager", "sans réponse : pas de carte de paiement");
  const c4 = { ...c3, sortie: "meme" };
  const r4 = await jouer(lea, await carte(lea, c4), planArgent(c4, await avecBanque(c4)));
  ok(fait(r4) && (await net(b)).net_paye === 1000, `« c'est le même » : relié, rien de plus n'est payé (${r4.err || (await net(b)).net_paye})`);
}
{
  const d = await devisDe(1000);
  const m = await mouvement(258);
  const c = { sorte: "paiement", action: "noter", reservations: [], dossier_id: d, montant: 258, date: plus(-2), moyen: "virement", origine: null, banque: enBanque(m) };
  const id = await carte(lea, c);
  const r = await jouer(lea, id, planArgent(c, await lu(c)));
  ok(fait(r) && (await PAI(d)).length === 1 && (await parts(m)) === "paiement 258", `paiement noté et rattaché (${r.err || await parts(m)})`);
  const c2 = { ...c, action: "annuler", paiement_id: id, banque: null, montant: null };
  ok(!(await jouer(lea, await carte(lea, c2), planArgent(c2, await lu(c2)))).ok && (await PAI(d)).length === 1, "prouvé par la banque : il ne se retire pas par une autre carte");
  ok(fait(await defaire(lea, id)) && !(await PAI(d)).length && !(await parts(m)), "la carte elle-même s'annule, mouvement compris");
  // Répondre à une question : la réponse gardée, puis redemandée.
  const a = await service({ commission_prevue: 600, commission_recue: 600, commission_recue_le: plus(-2), commission_recue_moyen: "virement" });
  const cle = `commission:${(await net(a)).id}`;
  const plan = { geste: { compta: { mouvements: [], fiches: [], reponses: [{ entite_id: SECRET, cle, empreinte: "e1", reponse: "normal", jusqua: null, motif: "Compensé" }] } }, defaire: { redemander: [{ entite_id: SECRET, cle, reponse: "normal", empreinte: "e1", jusqua: null }] } };
  const id3 = await carte(lea, { sorte: "question" });
  ok(fait(await jouer(lea, id3, plan)) && (await un("select count(*)::int n from comptabilite_reponses where cle = $1", [cle])).n === 1, "« ne plus demander » : gardé");
  ok(fait(await defaire(lea, id3)) && (await un("select count(*)::int n from comptabilite_reponses where cle = $1", [cle])).n === 0, "annulé : la question revient");
  // Une collègue a répondu depuis dans l'écran, même avec les mêmes mots : sa réponse reste.
  for (const rep of ["normal", "attendre"]) {
    const i4 = await carte(lea, { sorte: "question" });
    await jouer(lea, i4, plan);
    const ecran = await essaie(rose, "select compta_repondre($1)", [JSON.stringify({ mouvements: [], fiches: [], reponses: [{ entite_id: SECRET, cle, empreinte: "e1", reponse: rep, jusqua: rep === "attendre" ? plus(7) : null, motif: "" }] })]);
    const x4 = await defaire(lea, i4);
    ok(ecran.ok && change(x4) && (await un("select reponse from comptabilite_reponses where cle = $1", [cle])).reponse === rep, `une collègue a répondu « ${rep} » depuis : annuler la carte ne l'efface pas (${ecran.err || x4.err || ""})`);
    await db.query("delete from comptabilite_reponses where cle = $1", [cle]);
  }
  // Le mouvement a été rouvert, puis ignoré avec une note, ou laissé à expliquer, ou expliqué autrement : annuler la carte ne le remet pas à zéro.
  for (const [quoi, geste] of [["ignoré avec une note", (m3) => essaie(rose, "select banque_ignorer($1, 'Virement interne')", [m3])], ["rouvert", async () => ({ ok: true })], ["rattaché à une autre fiche", async (m3) => essaie(rose, "select banque_classer($1, $2)", [m3, JSON.stringify([{ cible: "commission", cible_id: (await net(await service(PREVUE))).id, montant: 600 }])])]]) {
    const f = await service(PREVUE);
    const m3 = await mouvement(600);
    const c3 = { sorte: "commission", action: "noter", reservations: [f], montant: 600, date: plus(-2), moyen: "virement", suite: "", motif: "", banque: enBanque(m3) };
    const i3 = await carte(lea, c3);
    await jouer(lea, i3, planArgent(c3, await lu(c3)));
    const o = await essaie(rose, "select banque_rouvrir($1)", [m3]);
    const g3 = await geste(m3);
    const etatM = async () => JSON.stringify([await un("select statut, note from banque_mouvements where id = $1", [m3]), await parts(m3)]);
    const avantM = await etatM();
    const x3 = await defaire(lea, i3);
    ok(o.ok && g3.ok && change(x3) && (await etatM()) === avantM && (await net(f)).commission_recue === 600, `mouvement ${quoi} par une collègue : annuler la carte est refusé, rien ne bouge (${g3.err || x3.err || JSON.stringify(x3.rows)})`);
  }
}

// ---- La carte, les droits, les dates -----------------------------------------------------------------------------------------------------------------
{
  const a = await service(PREVUE);
  const c = { sorte: "commission", action: "noter", reservations: [a], montant: null, date: AJD, moyen: "virement", suite: "", motif: "" };
  const plan = planArgent(c, await lu(c));
  const raison = (r) => (r.ok ? r.rows[0].r.raison : r.err);
  const pasPrise = await carte(lea, c, { pris: false });
  ok(raison(await jouer(lea, pasPrise, plan)) === "libre", "une carte que personne n'a prise ne s'écrit pas");
  const autre = await carte(rose, c);
  ok(raison(await jouer(lea, autre, plan)) === "reprise", "une carte tenue par une autre personne non plus");
  const ecartee = await carte(lea, c, { pris: false });
  await essaie(lea, "select ecarter_agent_carte($1)", [ecartee]);
  ok(raison(await jouer(lea, ecartee, plan)) === "decidee", "une carte écartée non plus");
  ok(raison(await jouer(etranger, autre, plan)) === "introuvable" && raison(await defaire(etranger, autre)) === "introuvable", "une autre organisation ne trouve pas la carte");
  ok(!(await jouer(null, autre, plan)).ok, "sans compte : refusé");
  // La fiche change entre l'affichage et le clic.
  const id = await carte(lea, c);
  await ecrire(rose, a, { commission_prevue: 700 });
  ok(empreinteArgent(c, await lu(c)) !== empreinteArgent(c, { ...(await lu(c)), netDe: () => ({ commission_prevue: 600 }) }), "l'écran le voit avant d'écrire");
  ok(change(await jouer(lea, id, plan)) && !(await net(a)).commission_recue && (await statut(id)) === "proposee", "et la base aussi : rien n'est écrit");
  ok((await prendre(lea, id)).raison === "prise" && fait(await jouer(lea, id, planArgent(c, await lu(c)))), "la même carte, refaite sur la fiche du moment, s'écrit");
  // Une date à venir, même envoyée à la main.
  const b = await service(PREVUE);
  const futur = planArgent({ ...c, reservations: [b] }, { ...(await lu({ ...c, reservations: [b] })) });
  futur.geste.compta.fiches[0].valeurs.commission_recue_le = plus(3);
  ok(!(await jouer(lea, await carte(lea, c), futur)).ok && !(await net(b)).commission_recue, "une date à venir est refusée par la base");
  ok(planArgent({ ...c, reservations: [b], date: plus(1) }, await lu({ ...c, reservations: [b] })).erreur === "date_future", "et par la carte");
  // Les droits, un par un.
  const n = await service({ net_prevu: 100 }, { surPlace: false });
  const d = await devisDe(100);
  const cn = { sorte: "net", action: "noter", reservations: [n], montant: null, date: AJD, moyen: "" };
  const cp = { sorte: "paiement", action: "noter", reservations: [], dossier_id: d, montant: 50, date: AJD, moyen: "", origine: null };
  const cb = { ...c, reservations: [b] };
  for (const [droit, liste] of [["partenaires.nets", [cb, cn]], ["dossiers.ecrire", [cb, cn, cp]], ["paiements.ecrire", [cp]], ["finances.voir", [cp]]]) for (const x of liste) {
    const r = await jouer(sans[droit], await carte(sans[droit], x), planArgent(x, await lu(x)));
    ok(!fait(r), `sans « ${droit} », la carte ${x.sorte} ne s'écrit pas`);
  }
  ok(!(await net(b)).commission_recue && !(await net(n)).net_paye && !(await PAI(d)).length, "et rien n'a été écrit");
  // Service annulé, ou payé sur place, entre la proposition et le clic : le net est refusé par la base.
  const pn = planArgent(cn, await lu(cn));
  await db.query("update reservations set statut = 'annule' where id = $1", [n]);
  ok(!(await jouer(lea, await carte(lea, cn), pn)).ok && planArgent(cn, await lu(cn)).erreur === "plus_concerne", "service annulé : refusé");
  const pb = planArgent(cb, await lu(cb));
  await db.query("update reservations set statut = 'annule' where id = $1", [b]);
  ok(change(await jouer(lea, await carte(lea, cb), pb)) && !(await net(b)).commission_recue, "commission d'un service annulé entre-temps : rien n'est écrit");
  await db.query("update reservations set statut = 'confirme' where id = $1", [b]);
  // Le résultat ne s'écrit que par la fonction, et ne garde ni nom ni note.
  const v = await un("select id, resultat from agent_cartes where statut = 'validee' and resultat is not null limit 1");
  await essaie(lea, "update agent_cartes set resultat = '{\"defaire\": {}}' where id = $1", [v.id]);
  ok(JSON.stringify((await un("select resultat from agent_cartes where id = $1", [v.id])).resultat) === JSON.stringify(v.resultat), "ce qui sert à annuler ne se réécrit pas depuis l'écran");
  ok(!(await jouer(lea, await carte(lea, cb), { geste: { autre: 1 }, defaire: null })).ok, "un geste inconnu est refusé");
  // Une annulation envoyée par l'écran qui viserait une autre fiche que la carte : refusée dès l'écriture, rien n'est écrit.
  {
    const [cible, autre] = [await service(PREVUE), await service({ ...PREVUE, commission_recue: 600, commission_recue_le: plus(-2) })];
    const cc = { ...c, reservations: [cible] };
    const pc = planArgent(cc, await lu(cc));
    const ide = await carte(lea, cc);
    const cleAutre = `commission:${(await net(autre)).id}`;
    const pieges = [
      { compta: { mouvements: [], reponses: [], fiches: [{ cle: cleAutre, vu: {}, valeurs: { commission_recue: null } }] } },
      { nets_annuler: [{ reservation_id: autre, vu: 0, lots: [null] }] },
      { redemander: [{ entite_id: SECRET, cle: cleAutre, reponse: "normal", empreinte: "e", jusqua: null }] },
      { paiement: { action: "retirer", id: randomUUID(), dossier_id: randomUUID(), vu: {} } },
    ];
    let refuses = 0;
    for (const p of pieges) { const r = await essaie(lea, "select agent_argent($1, $2, $3) r", [ide, JSON.stringify(pc.geste), JSON.stringify(p)]); if (!r.ok && /Réponse invalide/.test(r.err)) refuses++; }
    ok(refuses === pieges.length && (await statut(ide)) === "proposee" && !(await net(cible)).commission_recue && (await net(autre)).commission_recue === 600, `une annulation qui vise une autre fiche est refusée à l'écriture (${refuses}/${pieges.length})`);
    ok(fait(await jouer(lea, ide, pc)), "la même carte, avec sa vraie annulation, s'écrit");
  }
  const textes = (await tous("select resultat::text t from agent_cartes where resultat is not null")).map((x) => x.t).join(" ");
  ok(!/Client Essai|Grottes/.test(textes), "aucun nom dans ce qui est gardé pour annuler");
}

// ---- Effacer une personne (248) : une carte qui la nomme part, en entier ---------------------------------------------------------------------------------
{
  const zelie = (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, 'argent', 'Paiement du client, Zélie Quartefeuille', $2) returning id", [CONV[rose], JSON.stringify({ client: "Zélie Quartefeuille" })])).id;
  const regle = (await tous("select * from carte_effacement() where nom_table = 'agent_cartes'"))[0];
  ok(regle && regle.sort === "ligne" && ["titre", "donnees"].every((k) => regle.colonnes.includes(k)), "l'effacement d'une personne retire la ligne entière d'une carte qui la nomme, resultat compris");
  await db.query("delete from agent_cartes where id = $1", [zelie]);
}

// ---- Retour --------------------------------------------------------------------------------------------------------------------------------------------
horsEtatFinal("retour arrière et rejeu de la migration 263", 1);
for (const f of [RETOUR, RETOUR]) await db.exec(lire(f));
ok((await un("select count(*)::int n from agent_cartes where genre = 'argent'")).n === 0 && !(await un("select to_regprocedure('agent_argent(uuid, jsonb, jsonb)') f")).f, "le retour enlève tout et se rejoue");
await db.exec(lire(NOTRE));
ok(!!(await un("select to_regprocedure('agent_argent(uuid, jsonb, jsonb)') f")).f, "et la migration se remet");
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
