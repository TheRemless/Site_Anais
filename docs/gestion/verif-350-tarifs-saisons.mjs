// Contrôle de la migration 350 (prix par saison et paliers de groupe) sur un Postgres en mémoire : la base calcule les mêmes nets que
// l'écran (src/gestion/js/prix-calc.mjs, nets-base-local.mjs), un tarif sans période se calcule comme avant, les prix des périodes sont
// protégés par le droit « Modifier les prix de vente », le retour et le rejeu passent. Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-350-tarifs-saisons.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations, autour, retoursApres, HARNAIS_SUPABASE, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC || "../src/gestion/js/";
const MIG = "migration-350-tarifs-saisons.sql";
const RETOUR = "retour-350-tarifs-saisons.sql";
let echecs = 0;
const ok = (c, m) => { if (!c) echecs++; console.log(`  ${c ? "ok" : "ECHEC"}: ${m}`); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const { netAu, saisonContient } = await import(new URL(SRC + "prix-calc.mjs", import.meta.url));
const { calculerNets, suiviDeclencheur } = await import(new URL(SRC + "nets-base-local.mjs", import.meta.url));

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const liste = migrations(W);
const { avant, apres } = autour(liste, MIG);
for (const f of avant) await db.exec(lire(f));
const q = async (s, p = []) => (await db.query(s, p)).rows;
const J = (o) => JSON.stringify(o);

const [ent] = await q("select id from entites where slug = 'secret'");
const admin = (await q("insert into auth.users (email) values ('admin@test') returning id"))[0].id;
await db.exec("set session_replication_role = replica");
await db.query("update profils set actif = true, super_admin = true, organisation_id = (select organisation_id from entites where id = $1) where user_id = $2", [ent.id, admin]);
await db.exec("set session_replication_role = origin");
await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"devise\":\"THB\",\"fonctionnement\":\"excursions\"}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [ent.id]);
let n = 0;
const uid = () => `20000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const partenaire = uid();
await db.query("insert into partenaires (id, entite_id, nom) values ($1, $2, 'Partenaire fictif')", [partenaire, ent.id]);

// ---- Des tarifs de toutes les formes ----------------------------------------------------------------------------------------------
const HAUTE = { id: "h", nom: "Haute", du: "11-01", au: "04-30", annuel: true, prix: 1800 };
const FETES = { id: "f", du: "12-20", au: "01-05", annuel: true, prix: 2500, enfant: 1300 };
const PRECISE = { id: "p", du: "2026-12-31", au: "2026-12-31", annuel: false, prix: 3000 };
const FEVRIER = { id: "v", du: "02-10", au: "02-28", annuel: true, prix: 2000 };
const DETAILS = {
  sans: {},
  saisons: { saisons: [HAUTE, FETES, PRECISE, FEVRIER] },
  paliers: { paliers: [{ de: 4, prix: 900 }, { de: 8, prix: 700 }] },
  melange: { saisons: [{ ...HAUTE, paliers: [{ de: 3, prix: 1600 }, { de: "6", prix: "1500" }] }, { id: "e", du: "05-01", au: "10-31", annuel: true, enfant: 400 }], paliers: [{ de: 5, prix: 850 }] },
  abime: { saisons: [{ id: "x", du: "13-40", au: "99-99", annuel: false, prix: 1 }, { id: "y" }] },
};
const NETS = {
  sans: {},
  saisons: { saisons: [{ id: "h", net: 1200, net_enfant: 700 }, { id: "f", net: 1700 }, { id: "v", net_enfant: 555 }] },
  paliers: { paliers: [{ de: 4, net: 600, net_enfant: 300 }, { de: 8, net: 500 }] },
  melange: { saisons: [{ id: "h", net: 1150, paliers: [{ de: 3, net: 1050 }, { de: 6, net_enfant: 650 }] }, { id: "e", net: 800 }], paliers: [{ de: 5, net: 610 }] },
  abime: { saisons: [{ id: "x", net: 1 }] },
};
const DATES = [null, "2026-11-20", "2026-12-20", "2026-12-31", "2027-01-05", "2027-01-06", "2027-02-10", "2027-02-28", "2028-02-29", "2027-04-30", "2027-05-01", "2027-06-15", "2027-10-31", "2027-11-01"];
const PERSONNES = [null, 1, 2, 3, 4, 5, 6, 8, 12];

console.log("== Avant la migration ==");
// Une réservation d'un tarif sans période, calculée par la base d'aujourd'hui : elle ne doit pas bouger.
const temoin = uid();
await db.query("insert into prestations (id, entite_id, partenaire_id, famille, libelle, prix_vente, unite) values ($1, $2, $3, 'excursion', 'Sans période', 1000, 'pp')", [temoin, ent.id, partenaire]);
await db.query("insert into prestations_nets (entite_id, prestation_id, net, net_enfant) values ($1, $2, 650.5, 300)", [ent.id, temoin]);
const client = uid();
await db.query("insert into clients (id, entite_id, nom) values ($1, $2, 'Client fictif')", [client, ent.id]);
const dossier = uid();
await db.query("insert into dossiers (id, entite_id, ref, client_id) values ($1, $2, 'T-1', $3)", [dossier, ent.id, client]);
const reserver = async (v) => {
  const l = { id: uid(), entite_id: ent.id, dossier_id: dossier, libelle: "Service", date_service: "2027-06-15", personnes: { adultes: 2 }, details: {}, montant_vente: 9000, paye_sur_place: false, partenaire_id: partenaire, ...v };
  await db.query(`insert into reservations (${Object.keys(l).join(",")}) select ${Object.keys(l).join(",")} from json_populate_record(null::reservations, $1::json)`, [J(l)]);
  return l.id;
};
const net = async (id) => { const [x] = await q("select net_prevu, net_prevu_auto from reservations_nets where reservation_id = $1", [id]); return x && x.net_prevu !== null ? Number(x.net_prevu) : null; };
const rTemoin = await reserver({ prestation_id: temoin, personnes: { adultes: 2, enfants: 1 } });
ok((await net(rTemoin)) === 1951.5, "avant : net du tarif sans période 650,50 × 3");

console.log("== Migration (jouée deux fois) ==");
await db.exec(lire(MIG));
await db.exec(lire(MIG));
ok((await q("select count(*)::int n from pg_proc where proname = 'net_catalogue_ligne'"))[0].n === 1, "une seule signature de net_catalogue_ligne");
ok((await q("select bool_or(has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute')) v from pg_proc where proname in ('net_suivi', 'suivre_nets_reservation', 'suivre_nets_lignes_document', 'groupe_ligne', 'ligne_enfant', 'net_catalogue_ligne', 'net_reservation_calcule', 'net_du_jour', 'saison_applicable', 'saison_contient', 'saison_jours', 'palier_applicable', 'date_tarif', 'periode_du_service_change', 'remplir_nets_reservation')"))[0].v === false, "fonctions internes fermées à l'API");
await db.query("select calculer_nets_reservation($1, false, true)", [rTemoin]);
ok((await net(rTemoin)) === 1951.5, "après : le net du tarif sans période ne change pas");

console.log("== La base et l'écran calculent le même net ==");
let cas = 0;
const differences = [];
for (const [nom, details] of Object.entries(DETAILS)) {
  for (const [nomNets, nd] of Object.entries(NETS)) {
    const tarif = { prix_vente: 1000, details };
    const ligneNet = { net: 500, net_enfant: 250, details: nd };
    for (const date of DATES) {
      for (const p of PERSONNES) {
        const [sql] = await q("select (net_du_jour($1::jsonb, $2::jsonb, 500, 250, $3::date, $4::numeric)).*", [J(details), J(nd), date, p]);
        const js = netAu(tarif, ligneNet, { date: date || "", personnes: p });
        cas++;
        if (Number(sql.net) !== js.net || Number(sql.net_enfant) !== js.net_enfant) differences.push(`${nom}/${nomNets} ${date} ${p} : base ${sql.net}/${sql.net_enfant}, écran ${js.net}/${js.net_enfant}`);
      }
    }
  }
}
ok(!differences.length, `${cas} cas comparés${differences.length ? ` : ${differences.length} écarts, ${differences.slice(0, 3).join(" | ")}` : ""}`);
let bords = 0;
for (const s of [HAUTE, FETES, PRECISE, FEVRIER]) {
  for (const date of DATES.filter(Boolean)) if ((await q("select saison_contient($1::jsonb, $2::date) v", [J(s), date]))[0].v !== saisonContient(s, date)) bords++;
}
ok(bords === 0, "les bords des périodes tombent pareil (nouvel an, 29 février)");

console.log("== Déclencheurs ==");
const tarif = uid();
const option = uid();
const DT = { saisons: [HAUTE, FETES], paliers: [{ de: 6, prix: 850 }] };
const DN = { saisons: [{ id: "h", net: 1200 }, { id: "f", net: 1700 }], paliers: [{ de: 6, net: 450 }] };
await db.query("insert into prestations (id, entite_id, partenaire_id, famille, libelle, prix_vente, unite, details) values ($1, $2, $3, 'excursion', 'À périodes', 1000, 'pp', $4)", [tarif, ent.id, partenaire, J(DT)]);
await db.query("insert into prestations_nets (entite_id, prestation_id, net, details) values ($1, $2, 500, $3)", [ent.id, tarif, J(DN)]);
await db.query("insert into prestations (id, entite_id, partenaire_id, famille, libelle, prix_vente, unite, option_de, details) values ($1, $2, $3, 'autre', 'Option', 100, 'grp', $4, $5)", [option, ent.id, partenaire, [tarif], J({ saisons: [HAUTE] })]);
await db.query("insert into prestations_nets (entite_id, prestation_id, net, details) values ($1, $2, 40, $3)", [ent.id, option, J({ saisons: [{ id: "h", net: 70 }] })]);
const basse = await reserver({ prestation_id: tarif });
ok((await net(basse)) === 1000, "basse saison : 500 × 2");
const haute = await reserver({ prestation_id: tarif, date_service: "2026-11-20", details: { options: [{ prestation_id: option, qte: 1 }] } });
ok((await net(haute)) === 2470, "haute saison : 1200 × 2 et l'option à 70");
const groupe = await reserver({ prestation_id: tarif, personnes: { adultes: 5, enfants: 2 } });
ok((await net(groupe)) === 3150, "groupe de 7 hors période : 450 × 7");
const sansDate = await reserver({ prestation_id: tarif, date_service: null });
ok((await net(sansDate)) === 1000, "sans date : le net habituel");
await db.query("update reservations set date_service = '2026-12-25' where id = $1", [basse]);
ok((await net(basse)) === 3400, "la date passe aux fêtes : le net suit");
await db.query("update prestations_nets set net = 999 where prestation_id = $1", [temoin]);
await db.query("update reservations set date_service = '2026-12-25' where id = $1", [rTemoin]);
ok((await net(rTemoin)) === 1951.5, "tarif sans période : changer la date ne recalcule pas un net vendu");
await db.query("update prestations_nets set net = 505 where prestation_id = $1", [tarif]);
await db.query("update reservations set date_service = '2027-06-16' where id = $1", [groupe]);
ok((await net(groupe)) === 3150, "une autre date de la même période ne recalcule pas");
await db.query("update reservations_nets set net_prevu = 1111 where reservation_id = $1", [haute]);
await db.query("update reservations set date_service = '2027-06-15' where id = $1", [haute]);
ok((await net(haute)) === 1111, "un net tapé à la main reste");
await db.query("update prestations_nets set net = 500 where prestation_id = $1", [tarif]);

// Une ligne de document sans net propre : la date de la ligne choisit la période.
const doc = uid();
const d2 = uid();
await db.query("insert into dossiers (id, entite_id, ref, client_id) values ($1, $2, 'T-2', $3)", [d2, ent.id, client]);
await db.query("insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, $3, 'facture', '2026-11-20', $4)", [doc, ent.id, d2, J({ lignes: [{ id: "a", prestation_id: tarif, qte: 2, unite: 1800, date_service: "2026-11-20" }] })]);
const parLigne = await reserver({ dossier_id: d2, prestation_id: tarif, ligne_id: "a", date_service: "2027-06-15" });
ok((await net(parLigne)) === 1000, "ligne sans net : la date du service passe avant celle de la ligne");
const sansDateLigne = await reserver({ dossier_id: d2, prestation_id: tarif, ligne_id: "a", date_service: null });
ok((await net(sansDateLigne)) === 2400, "ligne sans net et service sans date : la date de la ligne");

console.log("== Le net écrit sur la ligne suit la date et le groupe ==");
// Une facture avec une ligne au net écrit (documents_nets), et la réservation qui la porte.
let no = 0;
const facturer = async ({ netLigne, date = "2027-06-15", adultes = 2, reservation = true, type = "facture", qte = adultes }) => {
  const dossierF = uid();
  await db.query("insert into dossiers (id, entite_id, ref, client_id) values ($1, $2, $3, $4)", [dossierF, ent.id, `N-${++no}`, client]);
  const document = uid();
  const contenu = { lignes: [{ id: "a", prestation_id: tarif, qte, unite: 1000, date_service: date }] };
  await db.query("insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, $3, $4, '2026-11-01', $5)", [document, ent.id, dossierF, type, J(contenu)]);
  await db.query("insert into documents_nets (document_id, entite_id, nets) values ($1, $2, $3)", [document, ent.id, J({ a: netLigne })]);
  const id = reservation ? await reserver({ dossier_id: dossierF, prestation_id: tarif, ligne_id: "a", date_service: date, personnes: { adultes } }) : null;
  const ecrit = async () => Number((await q("select nets->>'a' v from documents_nets where document_id = $1", [document]))[0].v);
  return { id, document, contenu, ecrit };
};
const dater = (id, date) => db.query("update reservations set date_service = $2 where id = $1", [id, date]);
const grouper = (id, adultes) => db.query("update reservations set personnes = $2 where id = $1", [id, J({ adultes })]);

const l1 = await facturer({ netLigne: 500 });
ok((await net(l1.id)) === 1000, "départ : net de la ligne 500 × 2");
await dater(l1.id, "2027-12-25");
ok((await l1.ecrit()) === 1700 && (await net(l1.id)) === 3400, "la date passe aux fêtes : net de la ligne 1700 et non 500, soit 3400 et non 1000");
const l2 = await facturer({ netLigne: 500 });
await db.query("update documents set contenu = $2 where id = $1", [l2.document, J({ lignes: [{ ...l2.contenu.lignes[0], qte: 6 }] })]);
await grouper(l2.id, 6);
ok((await l2.ecrit()) === 450 && (await net(l2.id)) === 2700, "de 2 à 6 personnes : palier à 450, soit 2700 et non 3000");
const l3 = await facturer({ netLigne: 555 });
await dater(l3.id, "2027-12-25");
ok((await l3.ecrit()) === 555 && (await net(l3.id)) === 1110, "un net tapé à la main sur la ligne reste");
const l4 = await facturer({ netLigne: 500 });
await db.query("update reservations_nets set net_paye = 1000, paye_le = '2026-11-01' where reservation_id = $1", [l4.id]);
await dater(l4.id, "2027-12-25");
ok((await l4.ecrit()) === 500 && (await net(l4.id)) === 1000, "un net déjà payé au partenaire ne bouge pas");

// Un devis sans réservation : la ligne change de date, son net suit.
const l5 = await facturer({ netLigne: 500, reservation: false, type: "devis" });
await db.query("update documents set contenu = $2 where id = $1", [l5.document, J({ lignes: [{ ...l5.contenu.lignes[0], date_service: "2027-11-20" }] })]);
ok((await l5.ecrit()) === 1200, "devis sans réservation : la date de la ligne change, le net passe de 500 à 1200");
await db.query("update documents set contenu = $2 where id = $1", [l5.document, J({ lignes: [{ ...l5.contenu.lignes[0], date_service: "2027-11-20", qte: 6 }] })]);
ok((await l5.ecrit()) === 1200, "la période garde son net quand elle en a un, quel que soit le groupe");
const l6 = await facturer({ netLigne: 500, reservation: false, type: "devis" });
await db.query("update documents set contenu = $2 where id = $1", [l6.document, J({ lignes: [{ ...l6.contenu.lignes[0], qte: 6 }] })]);
ok((await l6.ecrit()) === 450, "devis sans réservation : 6 personnes, palier à 450");
const l7 = await facturer({ netLigne: 500 });
await db.query("update documents set contenu = $2 where id = $1", [l7.document, J({ lignes: [{ ...l7.contenu.lignes[0], date_service: "2027-11-20" }] })]);
ok((await l7.ecrit()) === 500, "ligne d'une réservation : la date du service passe avant, le net ne bouge pas sans elle");

console.log("== La démo fait pareil ==");
const donnees = { prestations: await q("select *, prix_vente::float8 prix_vente from prestations where entite_id = $1", [ent.id]), prestations_nets: await q("select prestation_id, net::float8 net, net_enfant::float8 net_enfant, details from prestations_nets"), trajets: [], trajets_nets: [], documents: [], dossiers: [], partenaires_prives: [], reglages: {}, excursions: () => true };
let ecartsDemo = 0;
for (const date of DATES) {
  for (const adultes of [1, 2, 6, 9]) {
    for (const prestation of [tarif, temoin]) {
      const id = await reserver({ prestation_id: prestation, date_service: date, personnes: { adultes, enfants: 1 }, details: { options: [{ prestation_id: option, qte: 2 }] } });
      const [r] = await q("select id, entite_id, dossier_id, prestation_id, trajet_id, partenaire_id, to_char(date_service, 'YYYY-MM-DD') date_service, personnes, details, ligne_id, statut, paye_sur_place, montant_vente::float8 montant_vente from reservations where id = $1", [id]);
      const js = calculerNets(r, null, donnees);
      if ((js ? js.net_prevu : null) !== (await net(id))) ecartsDemo++;
    }
  }
}
ok(ecartsDemo === 0, `démo et base : mêmes nets prévus (${ecartsDemo} écarts)`);
const avantR = { prestation_id: tarif, date_service: "2027-06-15", details: {} };
ok(suiviDeclencheur(avantR, { ...avantR, date_service: "2027-06-20" }, donnees) === null && !!suiviDeclencheur(avantR, { ...avantR, date_service: "2026-11-20" }, donnees), "démo : la date ne recalcule que si la période change");

console.log("== Droit « Modifier les prix de vente » ==");
const role = uid();
await db.query("insert into roles (id, entite_id, nom, permissions) values ($1, $2, 'Sans les prix', $3)", [role, ent.id, ["partenaires.lire", "partenaires.ecrire", "dossiers.lire", "dossiers.ecrire", "documents.lire", "documents.ecrire", "finances.voir"]]);
const autre = (await q("insert into auth.users (email) values ('autre@test') returning id"))[0].id;
await db.exec("set session_replication_role = replica");
await db.query("update profils set actif = true, organisation_id = (select organisation_id from entites where id = $1) where user_id = $2", [ent.id, autre]);
await db.query("insert into membres (entite_id, user_id, role_id) values ($1, $2, $3)", [ent.id, autre, role]);
await db.exec("set session_replication_role = origin");
const commeAutre = async (sql, p = []) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${autre}', false); set role authenticated`);
  try {
    await db.query(sql, p);
    return "";
  } catch (e) {
    return e.message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)");
  }
};
const modifier = (details) => commeAutre("update prestations set details = $1 where id = $2", [J(details), tarif]);
ok((await modifier({ ...DT, horaires: "8h" })) === "", "sans le droit : un autre détail se change");
ok(/prix de vente/.test(await modifier({ ...DT, saisons: [{ ...HAUTE, prix: 1 }, FETES] })), "sans le droit : le prix d'une période est refusé");
ok(/prix de vente/.test(await modifier({ saisons: DT.saisons })), "sans le droit : retirer les paliers est refusé");
ok(/prix de vente/.test(await modifier({})), "sans le droit : retirer les périodes est refusé");
ok(/prix de vente/.test(await commeAutre("insert into prestations (entite_id, partenaire_id, famille, libelle, details) values ($1, $2, 'autre', 'Nouveau', $3)", [ent.id, partenaire, J({ saisons: [HAUTE] })])), "sans le droit : un tarif créé avec des périodes est refusé");
ok((await commeAutre("insert into prestations (entite_id, partenaire_id, famille, libelle, details) values ($1, $2, 'autre', 'Sans prix', '{}')", [ent.id, partenaire])) === "", "sans le droit : un tarif sans prix se crée");

console.log("== Le même suivi pour qui n'a pas le droit sur les nets ==");
const s1 = await facturer({ netLigne: 500 });
ok((await commeAutre("update reservations set date_service = '2027-12-25' where id = $1", [s1.id])) === "", "sans le droit des nets : la date de la réservation se change");
ok((await s1.ecrit()) === 1700, "sans le droit des nets : le net de la ligne passe de 500 à 1700");
const s2 = await facturer({ netLigne: 500, reservation: false, type: "devis" });
ok((await commeAutre("update documents set contenu = $2 where id = $1", [s2.document, J({ lignes: [{ ...s2.contenu.lignes[0], date_service: "2027-12-25" }] })])) === "", "sans le droit des nets : la date d'une ligne du devis se change");
ok((await s2.ecrit()) === 1700, "sans le droit des nets : le net de la ligne du devis suit");

console.log("== Retour et rejeu ==");
for (const f of apres) await db.exec(lire(f));
horsEtatFinal("retour arrière et rejeu de la migration 350", 4);
for (const f of retoursApres(liste, MIG, W)) await db.exec(lire(f));
await db.exec(lire(RETOUR));
ok((await q("select count(*)::int n from pg_proc where proname in ('net_du_jour', 'saison_applicable', 'periode_du_service_change', 'net_suivi', 'suivre_nets_reservation', 'suivre_nets_lignes_document', 'groupe_ligne', 'ligne_enfant')"))[0].n === 0, "retour : les fonctions de la 350 sont parties");
const apresRetour = await reserver({ prestation_id: tarif, date_service: "2026-11-20" });
ok((await net(apresRetour)) === 1000, "retour : la base ne lit plus les périodes");
ok(((await q("select details from prestations where id = $1", [tarif]))[0].details.saisons || []).length === 2, "retour : les périodes restent dans le tarif");
await db.exec(lire(MIG));
const repris = await reserver({ prestation_id: tarif, date_service: "2026-11-20" });
ok((await net(repris)) === 2400, "reprise : les périodes comptent de nouveau");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
