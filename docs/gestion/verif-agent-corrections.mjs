// Vérifie les migrations 300 à 302 (cartes « correction », « rattachement » et « fusion_clients » de l'Assistant) sur un Postgres en mémoire :
// schema.sql, données de départ, toutes les migrations. Données inventées.
// UNE SEULE PROPRIÉTÉ : une carte ne change que ce qu'elle nomme, sur la version vue, avec les droits de la personne qui la tient, et se défait sans rien perdre.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-agent-corrections.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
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
const M300 = "migration-300-cartes-corrections.sql";
const M301 = "migration-301-correction.sql";
const M302 = "migration-302-fusion-carte.sql";
const R300 = "retour-300-cartes-corrections.sql";
const R301 = "retour-301-correction.sql";
const R302 = "retour-302-fusion-carte.sql";
const NOTRES = [M300, M301, M302];
const RETOURS = [R302, R301, R300];
const migrations = migrationsDuDepot();
ok(NOTRES.every((n) => migrations.includes(n)), "les migrations 300 à 302 sont dans la liste");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
for (const f of NOTRES) await db.exec(lire(f));
ok(true, "toutes les migrations passent, et les 300 à 302 se rejouent sans erreur");
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const Z = (await un("select organisation_editrice() id")).id;
const ent = async (slug) => (await un("select id from entites where organisation_id = $1 and slug = $2", [Z, slug])).id;
const SECRET = await ent("secret");
const TAXI = await ent("taxi");
const compte = async (email) => { const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id; await db.query("update profils set organisation_id = $2, actif = true where user_id = $1", [id, Z]); return id; };
const donner = async (u, e, droits) => {
  const r = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [e, `r ${u} ${e}`, droits])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, e, r]);
};
const TOUT = ["dossiers.lire", "dossiers.ecrire", "clients.lire", "clients.ecrire", "clients.supprimer", "clients.fusionner", "partenaires.lire", "partenaires.nets", "finances.voir", "documents.ecrire", "reglages.ecrire"];
const lea = await compte("lea@essai.local");
const rose = await compte("rose@essai.local");
const sansFinances = await compte("tom@essai.local");
const taxiSeule = await compte("max@essai.local");
await donner(lea, SECRET, TOUT);
await donner(rose, SECRET, TOUT);
await donner(sansFinances, SECRET, ["dossiers.lire", "dossiers.ecrire", "clients.lire", "clients.ecrire", "partenaires.lire"]);
await donner(taxiSeule, TAXI, TOUT);
const conv = async (u, e = SECRET) => (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Essai') returning id", [e, u])).id;
const client = async (nom, e = SECRET, tel = "") => (await un("insert into clients (entite_id, nom, telephone) values ($1, $2, $3) returning id", [e, nom, tel])).id;
const dossier = async (c, ref, e = SECRET) => (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [e, ref, c])).id;
const partenaire = async (nom, e = SECRET) => (await un("insert into partenaires (entite_id, nom) values ($1, $2) returning id", [e, nom])).id;
const reservation = async (d, p, e = SECRET) => (await un("insert into reservations (entite_id, dossier_id, libelle, partenaire_id, ligne_id, montant_vente, personnes, details) values ($1, $2, 'Tour', $3, 'l1', 3000, '{\"adultes\":2}', '{\"drop_off\":\"Resort\"}') returning id", [e, d, p])).id;
const vu = async (table, id) => (await un(`select to_jsonb(t.updated_at) #>> '{}' v from ${table} t where id = $1`, [id])).v;
const carte = async (u, genre, donnees, c) => (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, $2, 'Essai', $3) returning id", [c || (await conv(u)), genre, JSON.stringify(donnees)])).id;
const prendre = (u, id) => essaie(u, "select prendre_agent_carte_equipe($1) r", [id]);
const corriger = async (u, id, geste) => essaie(u, "select agent_correction($1, $2) r", [id, geste === null ? null : JSON.stringify(geste)]);
const fusion = async (u, id, geste) => essaie(u, "select agent_fusion($1, $2) r", [id, geste === null ? null : JSON.stringify(geste)]);
const r1 = (x) => (x.ok ? x.rows[0].r : { erreur: x.err });

const C1 = await client("Client Fictif", SECRET, "+66800000001");
const D1 = await dossier(C1, "EX-1");
const P1 = await partenaire("Partenaire Un");
const P2 = await partenaire("Partenaire Deux");
const DOC = (await un("insert into documents (entite_id, dossier_id, type, date_emission, envoye_le, contenu) values ($1, $2, 'facture', current_date, current_date, '{\"lignes\":[{\"id\":\"l1\",\"unite\":1500,\"qte\":2}]}') returning id", [SECRET, D1])).id;

// ---- Réservation : colonnes de la carte, version, argent ---------------------------------------------------------------------------------------
{
  const R = await reservation(D1, P1);
  const donnees = { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "heure_pickup", valeur: "09:30" }, { champ: "partenaire", valeur: P2 }] };
  const id = await carte(lea, "correction", donnees);
  ok(r1(await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { heure_pickup: "09:30" } })).raison === "libre", "sans prise de la carte, rien ne s'écrit");
  await prendre(lea, id);
  ok(r1(await corriger(rose, id, { vu: await vu("reservations", R), valeurs: { heure_pickup: "09:30" } })).ok === false, "une collègue ne valide pas la carte d'une autre (invisible ou prise)");
  ok((await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { montant_vente: 1 } })).err, "une colonne hors de la carte est refusée");
  ok((await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { details: { drop_off: "Ailleurs" } } })).err, "une clé de details hors de la carte est refusée");
  ok(r1(await corriger(lea, id, { vu: "2000-01-01T00:00:00Z", valeurs: { heure_pickup: "09:30" } })).raison === "change", "une version périmée est refusée");
  const avant = await vu("reservations", R);
  const fait = r1(await corriger(lea, id, { vu: avant, valeurs: { heure_pickup: "09:30", partenaire_id: P2 } }));
  ok(fait.ok === true, `la correction s'écrit (${JSON.stringify(fait)})`);
  const x = await un("select heure_pickup, partenaire_id, montant_vente from reservations where id = $1", [R]);
  ok(x.heure_pickup === "09:30" && x.partenaire_id === P2 && Number(x.montant_vente) === 3000, "heure et partenaire changés, le reste intact");
  ok(r1(await corriger(lea, id, { vu: avant, valeurs: { heure_pickup: "10:00" } })).deja === true, "double validation : la seconde n'écrit rien");
  const d = r1(await corriger(lea, id, null));
  ok(d.ok === true && d.defait === true, `défaire (${JSON.stringify(d)})`);
  const y = await un("select heure_pickup, partenaire_id from reservations where id = $1", [R]);
  ok(y.heure_pickup === "" && y.partenaire_id === P1, "défaire remet l'heure et le partenaire d'avant");
  ok(r1(await corriger(lea, id, null)).deja === true, "une seule fois");
}
{
  const R = await reservation(D1, P1);
  const donnees = { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "prix", valeur: 3500 }] };
  const c1 = await carte(sansFinances, "correction", donnees);
  await prendre(sansFinances, c1);
  ok(r1(await corriger(sansFinances, c1, { vu: await vu("reservations", R), valeurs: { montant_vente: 3500 } })).raison === "droit", "un rôle sans finances ne corrige pas un montant");
  const id = await carte(lea, "correction", donnees);
  await prendre(lea, id);
  const contenu = { lignes: [{ id: "l1", unite: 1750, qte: 2 }] };
  ok(r1(await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { montant_vente: 3500 }, documents: [{ id: DOC, vu: "2000-01-01T00:00:00Z", contenu }] })).raison === "change_document", "facture changée entre-temps : refus, rien n'est écrit");
  const fait = r1(await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { montant_vente: 3500 }, documents: [{ id: DOC, vu: await vu("documents", DOC), contenu }] }));
  ok(fait.ok === true, `prix et facture ensemble (${JSON.stringify(fait)})`);
  ok(Number((await un("select montant_vente m from reservations where id = $1", [R])).m) === 3500 && (await un("select contenu -> 'lignes' -> 0 ->> 'unite' u from documents where id = $1", [DOC])).u === "1750", "les deux sont écrits");
  await db.query("update reservations set libelle = 'Autre' where id = $1", [R]);
  ok(r1(await corriger(lea, id, null)).raison === "change", "service touché depuis : défaire refusé");
  ok(Number((await un("select montant_vente m from reservations where id = $1", [R])).m) === 3500, "et rien n'est remis à moitié");
}
{
  const R = await reservation(D1, P1);
  await db.query("insert into reservations_nets (reservation_id, entite_id, net_paye) values ($1, $2, 100) on conflict (reservation_id) do update set net_paye = 100", [R, SECRET]);
  const id = await carte(lea, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "partenaire", valeur: P2 }] });
  await prendre(lea, id);
  ok(r1(await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { partenaire_id: P2 } })).raison === "paiement", "un net déjà payé : le partenaire ne change pas par la carte");
}
// ---- Une autre entreprise ------------------------------------------------------------------------------------------------------------------------
{
  const CT = await client("Client Taxi", TAXI);
  const DT = await dossier(CT, "TX-1", TAXI);
  const RT = await reservation(DT, null, TAXI);
  const id = await carte(lea, "correction", { cible: "reservation", cible_id: RT, entite_id: TAXI, changements: [{ champ: "heure_pickup", valeur: "07:00" }] });
  await prendre(lea, id);
  ok(r1(await corriger(lea, id, { vu: await vu("reservations", RT), valeurs: { heure_pickup: "07:00" } })).ok === false, "la carte d'une entreprise ne touche pas le service d'une autre");
  ok((await un("select heure_pickup h from reservations where id = $1", [RT])).h === "", "rien d'écrit");
}
// ---- Client, dossier, rattachement ------------------------------------------------------------------------------------------------------------------
{
  const C2 = await client("Client Fictif", SECRET);
  const D2 = await dossier(C2, "EX-2");
  const id = await carte(lea, "correction", { cible: "client", cible_id: C2, entite_id: SECRET, changements: [{ champ: "nom", valeur: "Client Corrigé" }, { champ: "hotel", valeur: "Resort" }] });
  await prendre(lea, id);
  ok(r1(await corriger(lea, id, { vu: await vu("clients", C2), valeurs: { nom: "Client Corrigé", adresse: "Resort" } })).ok === true, "fiche corrigée");
  ok(r1(await corriger(lea, id, null)).defait === true && (await un("select nom, adresse from clients where id = $1", [C2])).nom === "Client Fictif", "et remise");
  const rat = await carte(lea, "rattachement", { cible: "dossier", cible_id: D2, entite_id: SECRET, changements: [{ champ: "client_id", valeur: C1 }] });
  await prendre(lea, rat);
  const autre = await client("Autre", SECRET);
  ok((await corriger(lea, rat, { vu: await vu("dossiers", D2), valeurs: { client_id: autre } })).err, "le dossier ne se rattache qu'au client nommé par la carte");
  ok(r1(await corriger(lea, rat, { vu: await vu("dossiers", D2), valeurs: { client_id: C1 } })).ok === true, "dossier rattaché");
  ok((await un("select client_id c from dossiers where id = $1", [D2])).c === C1, "au bon client");
  ok(r1(await corriger(lea, rat, null)).defait === true && (await un("select client_id c from dossiers where id = $1", [D2])).c === C2, "et détaché au défaire");
}
// ---- Fusion de deux fiches ----------------------------------------------------------------------------------------------------------------------------
{
  const G = await client("Client Double", SECRET, "+66800000002");
  const A = await client("Client Double", SECRET, "");
  await db.query("update clients set email = 'double@essai.local' where id = $1", [A]);
  const DG = await dossier(G, "EX-3");
  const DA = await dossier(A, "EX-4");
  await db.query("insert into agent_memoire (entite_id, client_id, texte) values ($1, $2, 'aime le matin')", [SECRET, A]);
  const donnees = { garder_id: G, absorbe_id: A, entite_id: SECRET };
  const c0 = await carte(sansFinances, "fusion_clients", donnees);
  await prendre(sansFinances, c0);
  ok(r1(await fusion(sansFinances, c0, { vu_garder: await vu("clients", G), vu_absorbe: await vu("clients", A) })).raison === "droit", "sans le droit de fusionner : refus");
  const id = await carte(lea, "fusion_clients", donnees);
  await prendre(lea, id);
  ok(r1(await fusion(rose, id, { vu_garder: await vu("clients", G), vu_absorbe: await vu("clients", A) })).ok === false, "une collègue ne la valide pas à la place");
  ok(r1(await fusion(lea, id, { vu_garder: "2000-01-01T00:00:00Z", vu_absorbe: await vu("clients", A) })).raison === "change", "fiche changée entre-temps : refus");
  const fait = r1(await fusion(lea, id, { vu_garder: await vu("clients", G), vu_absorbe: await vu("clients", A) }));
  ok(fait.ok === true, `fusion (${JSON.stringify(fait)})`);
  ok(!(await un("select 1 x from clients where id = $1", [A])), "la fiche en trop est supprimée");
  ok(Number((await un("select count(*) n from dossiers where client_id = $1 and id in ($2, $3)", [G, DG, DA])).n) === 2, "la fiche gardée a les deux dossiers");
  ok((await un("select count(*)::int n, min(client_id::text) c from agent_memoire where texte = 'aime le matin'")).c === G, "la mémoire de la fiche suit au lieu de disparaître");
  const d = r1(await fusion(lea, id, null));
  ok(d.defait === true, `défaire la fusion (${JSON.stringify(d)})`);
  const a = await un("select nom, email from clients where id = $1", [A]);
  ok(a && a.email === "double@essai.local", "la fiche revient avec ses champs");
  ok((await un("select client_id c from dossiers where id = $1", [DA])).c === A && (await un("select client_id c from dossiers where id = $1", [DG])).c === G, "chaque dossier retrouve sa fiche");
  ok(!(await un("select email from clients where id = $1", [G])).email, "la fiche gardée retrouve ses valeurs d'avant");
  const mem = await un("select count(*)::int n, min(client_id::text) c from agent_memoire where texte = 'aime le matin'");
  ok(mem.n === 1 && mem.c === A, "la mémoire repart avec sa fiche, sans doublon");
  // Échange : garder l'autre fiche.
  const id2 = await carte(lea, "fusion_clients", donnees);
  await prendre(lea, id2);
  const e = r1(await fusion(lea, id2, { echange: true, vu_garder: await vu("clients", A), vu_absorbe: await vu("clients", G) }));
  ok(e.ok === true && e.resultat.garder_id === A, "la fiche gardée peut être l'autre des deux, jamais une troisième");
}
// ---- Fusion de deux fiches partagées entre entreprises (migration 46 : ZTP partage ses clients avec Secret) ---------------------------------------------
{
  const ZTP = await ent("ztp");
  await db.query("insert into partages_clients (source_id, cible_id, organisation_id) values ($1, $2, $3) on conflict do nothing", [ZTP, SECRET, Z]);
  const admin = await compte("ada@essai.local");
  await donner(admin, SECRET, TOUT);
  await donner(admin, ZTP, TOUT);
  const G = await client("Client Partagé", ZTP, "+66800000009");
  const A = await client("Client Partagé", SECRET, "");
  const DA = await dossier(A, "EX-9");
  const donnees = { garder_id: G, absorbe_id: A, entite_id: SECRET };
  const sans = await carte(lea, "fusion_clients", donnees);
  await prendre(lea, sans);
  ok(r1(await fusion(lea, sans, { vu_garder: await vu("clients", G), vu_absorbe: await vu("clients", A) })).ok === false, "qui n'a pas l'entreprise de la fiche gardée ne rattache pas la fiche");
  ok(!!(await un("select 1 x from clients where id = $1", [A])), "et la fiche reste");
  const id = await carte(admin, "fusion_clients", donnees);
  await prendre(admin, id);
  const fait = r1(await fusion(admin, id, { vu_garder: await vu("clients", G), vu_absorbe: await vu("clients", A) }));
  ok(fait.ok === true, `fusion entre deux entreprises (${JSON.stringify(fait)})`);
  ok((await un("select client_id c from dossiers where id = $1", [DA])).c === G && !(await un("select 1 x from clients where id = $1", [A])), "le dossier de Secret suit la fiche partagée, la fiche en trop part");
  const d = r1(await fusion(admin, id, null));
  ok(d.defait === true && (await un("select client_id c from dossiers where id = $1", [DA])).c === A && (await un("select entite_id e from clients where id = $1", [A])).e === SECRET, `défaire rend la fiche à son entreprise (${JSON.stringify(d)})`);
}
// ---- Journal : ni lu ni écrit à la main -------------------------------------------------------------------------------------------------------------------
ok(!(await essaie(lea, "select * from agent_corrections")).ok, "le journal n'est pas lisible directement");
ok(!(await essaie(lea, "update agent_corrections set avant = '{}'")).ok, "ni modifiable");
ok(!(await essaie(null, "select agent_correction($1, null)", [C1])).ok, "rien sans compte");
// ---- Nets d'un partenaire changé, annulation après paiement, droits du journal (relecture de l'assemblage, 10.12.2026) -----------------------
{
  await db.exec("delete from paiements");
  const nets = (R) => un("select net_prevu, commission_prevue, net_paye from reservations_nets where reservation_id = $1", [R]);
  const poser = (R) => db.query("insert into reservations_nets (reservation_id, entite_id, net_prevu, commission_prevue) values ($1, $2, 2400, 300) on conflict (reservation_id) do update set net_prevu = 2400, net_prevu_auto = null, commission_prevue = 300, commission_prevue_auto = null, net_paye = null, paye_le = null", [R, SECRET]);
  const changerPartenaire = async (qui) => {
    const R = await reservation(D1, P1);
    await poser(R);
    const id = await carte(qui, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "partenaire", valeur: P2 }] });
    await prendre(qui, id);
    const fait = r1(await corriger(qui, id, { vu: await vu("reservations", R), valeurs: { partenaire_id: P2 } }));
    return { R, id, fait };
  };
  const a = await changerPartenaire(lea);
  ok(a.fait.ok === true && (await nets(a.R)).net_prevu === null && (await nets(a.R)).commission_prevue === null, `un autre partenaire ne garde ni le net ni la commission de l'ancien (${JSON.stringify(a.fait)})`);
  ok(r1(await corriger(lea, a.id, null)).defait === true && Number((await nets(a.R)).net_prevu) === 2400 && Number((await nets(a.R)).commission_prevue) === 300, "défaire les remet");
  ok(!(await essaie(lea, "select agent_nets_partenaire($1, 'rendre')", [a.id])).ok, "la fonction des nets ne s'appelle pas hors d'agent_correction");
  // Des nets automatiques : le déclencheur les recalcule à l'écriture, ce sont bien ceux d'avant qu'on garde et qu'on rend.
  {
    const R = await reservation(D1, P1);
    await poser(R);
    await db.query("update reservations_nets set net_prevu_auto = net_prevu, commission_prevue_auto = commission_prevue where reservation_id = $1", [R]);
    const avantNets = await un("select net_prevu, commission_prevue from reservations_nets where reservation_id = $1", [R]);
    const id = await carte(lea, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "partenaire", valeur: P2 }] });
    await prendre(lea, id);
    await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { partenaire_id: P2 } });
    await corriger(lea, id, null);
    const apresNets = await un("select net_prevu, commission_prevue from reservations_nets where reservation_id = $1", [R]);
    ok(Number(apresNets.net_prevu) === Number(avantNets.net_prevu) && Number(apresNets.commission_prevue) === Number(avantNets.commission_prevue) && Number(apresNets.net_prevu) === 2400, `défaire rend aussi des nets automatiques (${JSON.stringify(apresNets)})`);
  }
  // Détournement : un faux journal puis un appel direct ne vident rien.
  {
    const R = await reservation(D1, P1);
    await poser(R);
    const id = await carte(sansFinances, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "partenaire", valeur: P2 }] });
    await prendre(sansFinances, id);
    await essaie(sansFinances, "select agent_journal_ecrire($1, $2, null, null, '{\"ligne\":{\"partenaire_id\":null}}'::jsonb, '{}'::jsonb)", [id, SECRET]);
    ok(!(await essaie(sansFinances, "select agent_nets_partenaire($1, 'vider')", [id])).ok && Number((await nets(R)).net_prevu) === 2400, "un faux journal puis un appel direct ne vident aucun net");
    const fait = r1(await corriger(sansFinances, id, { vu: await vu("reservations", R), valeurs: { partenaire_id: P2 } }));
    ok(fait.ok === true, `et la vraie correction passe ensuite (${JSON.stringify(fait)})`);
  }
  const b = await changerPartenaire(sansFinances);
  ok(b.fait.ok === true && (await nets(b.R)).net_prevu === null, "même sans le droit de voir les nets, ceux de l'ancien partenaire sont vidés");
  const c = await changerPartenaire(lea);
  await db.query("update reservations_nets set net_paye = 2000, paye_le = current_date where reservation_id = $1", [c.R]);
  ok(r1(await corriger(lea, c.id, null)).raison === "paiement", "un net payé depuis la correction : elle ne se défait plus");
  ok((await un("select partenaire_id p from reservations where id = $1", [c.R])).p === P2, "et le partenaire reste celui qui a été payé");

  const R = await reservation(D1, P1);
  const id = await carte(lea, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "partenaire", valeur: P2 }] });
  await prendre(lea, id);
  ok((await corriger(lea, id, { vu: await vu("reservations", R), valeurs: { partenaire_id: P2, montant_vente: 1 } })).err, "avec un partenaire changé, un montant sans lignes d'option retirées est refusé");

  const prix = await carte(lea, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "prix", valeur: 3200 }] });
  await prendre(lea, prix);
  await corriger(lea, prix, { vu: await vu("reservations", R), valeurs: { montant_vente: 3200 } });
  const lu = async (qui) => (await essaie(qui, "select agent_journal_lire($1) r", [prix])).rows?.[0]?.r ?? null;
  ok((await lu(lea)) !== null, "qui peut corriger lit le journal");
  // La même correction vue par qui n'a pas « finances.voir » : sa propre discussion, un journal qui porte un montant.
  const sienne = await carte(sansFinances, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "prix", valeur: 3300 }] });
  await db.query("insert into agent_corrections (carte_id, entite_id, avant, apres) values ($1, $2, '{\"ligne\":{\"montant_vente\":3000},\"documents\":[]}', '{}')", [sienne, SECRET]);
  await db.query("select set_config('gestion.agent_argent', '1', false)");
  await db.query("update agent_cartes set statut = 'validee', resultat = jsonb_build_object('fait_le', now(), 'defaire', '{\"journal\":true}'::jsonb) where id = $1", [sienne]);
  await db.query("select set_config('gestion.agent_argent', '', false)");
  const vue = (await essaie(sansFinances, "select agent_journal_lire($1) r", [sienne])).rows?.[0]?.r;
  ok(JSON.stringify(vue) === '{"refus":"droit"}', `sans le droit de voir les montants, le journal d'un prix ne se lit pas (${JSON.stringify(vue)})`);
  const refus = r1(await corriger(sansFinances, sienne, null));
  ok(refus.raison === "droit", `et « défaire » répond que le rôle ne le permet pas (${JSON.stringify(refus)})`);
  await db.query("update agent_corrections set cree_le = now() - interval '2 hours' where carte_id = $1", [prix]);
  ok((await lu(lea)) === null, "après l'heure pour défaire, il ne se lit plus");
  await db.query("update agent_corrections set cree_le = now() - interval '25 hours' where carte_id = $1", [prix]);
  await db.query("insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[]')", [await conv(lea)]);
  ok((await un("select avant = '{}'::jsonb v from agent_corrections where carte_id = $1", [prix])).v, "après 24 heures, un message de l'Assistant vide les valeurs d'avant");

  const ailleurs = (await un("insert into organisations (nom, fuseau, langue) values ('Agence Voisine', 'Europe/Lisbon', 'en') returning id")).id;
  const voisine = (await un("insert into entites (nom, slug, organisation_id) values ('Voisine', 'voisine', $1) returning id", [ailleurs])).id;
  const mienne = await carte(lea, "correction", { cible: "reservation", cible_id: R, entite_id: SECRET, changements: [{ champ: "heure_pickup", valeur: "07:00" }] });
  await prendre(lea, mienne);
  ok(!(await essaie(lea, "select agent_journal_ecrire($1, $2, null, null, '{}'::jsonb, '{}'::jsonb)", [mienne, voisine])).ok, "le journal ne s'écrit jamais chez une autre organisation");
}
// ---- Retours, puis rejouées dans l'autre ordre qu'un genre ajouté ailleurs ----------------------------------------------------------------------------------
horsEtatFinal("retour arrière des migrations 300 à 302, puis remise", 3);
for (const f of RETOURS) await db.exec(lire(f));
ok(!(await un("select 1 x from pg_proc where proname in ('agent_correction', 'agent_fusion', 'agent_journal_lire')")), "les retours enlèvent les fonctions");
ok(!/correction|fusion_clients/.test((await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'agent_cartes_genre_check'")).d), "et les genres");
await db.exec(`do $$ declare g text; begin select pg_get_constraintdef(oid) into g from pg_constraint where conname = 'agent_cartes_genre_check';
  alter table agent_cartes drop constraint agent_cartes_genre_check;
  execute 'alter table agent_cartes add constraint agent_cartes_genre_check ' || replace(g, 'ARRAY[', 'ARRAY[''genre_d_un_autre_lot''::text, '); end $$;`);
for (const f of NOTRES) await db.exec(lire(f));
const def = (await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'agent_cartes_genre_check'")).d;
ok(/genre_d_un_autre_lot/.test(def) && /procedure/.test(def) && /correction/.test(def) && /rattachement/.test(def) && /annulation/.test(def), "un genre ajouté par une autre migration est gardé, dans les deux ordres");
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout passe.");
process.exit(echecs ? 1 : 0);
