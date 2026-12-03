// Vérifie la migration 255 (la Banque note le paiement du partenaire) sur un Postgres en mémoire : schema.sql, données de départ, toutes
// les migrations. Données inventées. La migration 236 (payer les partenaires) a son contrôle : verif-paiements-partenaires.mjs.
//   * une sortie validée sur un net où rien n'est noté à la main écrit le versement, la réouverture le retire, rien ne double ;
//   * quatrième relecture de la PR 404 (R404-21 à R404-28) : dès qu'un versement noté à la main n'est relié à aucune sortie, la base
//     n'ajoute RIEN, ni au quotidien ni à la reprise ; la personne répond « même paiement » ou « autre paiement » (nets_trancher_sorties) ;
//   * tant qu'une sortie attend : nets_payer refuse, et le Fiduciaire n'autorise aucune facture (motif « sortie_banque_attend ») ;
//   * la date du paiement est celle du versement le plus récent ; sans net prévu rien n'est noté ; une autre organisation ne note rien ;
//   * fiduciaire_cible : les règles sont insérées en place, le retour ne retire qu'elles, une réécriture sans elles est vue ;
//   * ordre : la 255 s'arrête sans la 217, la 222 ou la 236 et ne laisse rien ; son retour rend la base d'avant elle à l'identique.
// PGlite n'a qu'une connexion : la concurrence (deux validations, réponse et réouverture en même temps) se prouve sur un vrai Postgres,
// voir la PR.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-nets-suivi-banque-255.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { exige, migrations as migrationsDuDepot, autour, empreinte, horsEtatFinal } from "./verif-migrations.mjs";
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
const NUM = (n) => parseInt(n.split("-")[1]);
const migrations = migrationsDuDepot();
const NOTRE = "migration-255-nets-suivi-banque.sql";
const RETOUR = "retour-255-nets-suivi-banque.sql";
const M217 = "migration-217-banque-plafonds.sql";
const M236 = "migration-236-paiements-partenaires.sql";
ok(migrations.includes(NOTRE) && migrations.indexOf(M217) < migrations.indexOf(M236) && migrations.indexOf(M236) < migrations.indexOf(NOTRE), "la migration 255 est dans la liste, après la 217 et la 236");

const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const { avant: AVANT, apres: APRES } = autour(migrations, NOTRE);
for (const f of AVANT) await db.exec(lire(f));
// La 255 à sa place : jouée, rejouée, retirée (la base redevient celle d'avant elle, à l'identique), puis rejouée. Ensuite les suivantes.
const fiduciaireAvant = (await db.query("select pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure) d")).rows[0].d;
ok(/'prestataire_partiel'/.test(fiduciaireAvant), "la 222 est déjà jouée : « payé en partie » est sa règle");
const photo = async () => JSON.stringify(Object.entries(await empreinte(db)).sort());
const avant255 = await photo();
await db.exec(lire(NOTRE)); await db.exec(lire(NOTRE));
const avec255 = await photo();
horsEtatFinal("retour de la 255 essayé à sa place, avant les migrations suivantes : la base d'avant elle revient à l'identique", 3);
await db.exec(lire(RETOUR)); await db.exec(lire(RETOUR));
ok((await photo()) === avant255, "retour-255 joué deux fois : fonctions, déclencheurs, colonnes et droits redeviennent ceux d'avant la 255 (nets_payer et la garde de la 236 mot pour mot)");
ok((await db.query("select pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure) d")).rows[0].d === fiduciaireAvant, "fiduciaire_cible redevient celle d'avant, au caractère près");
ok(/Net à saisir avant de payer ce service/.test((await db.query("select prosrc from pg_proc where proname = 'nets_payer'")).rows[0].prosrc) && !/Une sortie en banque attend/.test((await db.query("select prosrc from pg_proc where proname = 'nets_payer'")).rows[0].prosrc), "nets_payer est de nouveau celle de la 236, sans le refus « une sortie attend »");
await db.exec(lire(NOTRE));
ok((await photo()) === avec255, "255 rejouée après son retour : la même base qu'après le premier passage");
for (const f of APRES) await db.exec(lire(f));
ok(true, "toutes les migrations passent, la 255 se rejoue, se retire et se rejoue à sa place");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const refuse = (r, motif) => !r.ok && r.err.includes(motif);

// ---- Organisations, entreprises, comptes -------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
await db.query("update organisations set fuseau = 'Asia/Bangkok' where id = $1", [Z]);
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const A = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{}') returning id")).id;
const ENT_A = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise A', 'essai-a', $1) returning id", [A])).id;
const compte = async (email, org, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
  return id;
};
const role = async (ent, nom, permissions) => (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [ent, nom, permissions])).id;
const membre = async (u, ent, r) => db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, ent, r]);
const editeur = await compte("editeur@essai.local", Z);
await membre(editeur, SECRET, await role(SECRET, "Éditeur nets", ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "partenaires.nets"]));
const collegue = await compte("collegue@essai.local", Z);
await membre(collegue, SECRET, (await un("select id from roles where entite_id = $1 and nom = 'Éditeur nets'", [SECRET])).id);
const comptable = await compte("comptable@essai.local", Z);
await membre(comptable, SECRET, await role(SECRET, "Comptable", ["dossiers.lire", "partenaires.lire", "partenaires.nets"]));
const assistante = await compte("assistante@essai.local", Z);
await membre(assistante, SECRET, await role(SECRET, "Assistante", ["dossiers.lire", "dossiers.ecrire"]));
const ailleurs = await compte("admin@ailleurs.local", A, true);

// ---- Données : un partenaire, un dossier, des services réglés chez nous ----------------------------------------------------------------
const P = (await un("insert into partenaires (entite_id, nom) values ($1, 'Bateau Essai') returning id", [SECRET])).id;
const C = (await un("insert into clients (entite_id, nom) values ($1, 'Client Essai') returning id", [SECRET])).id;
const D = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'ESSAI-255', $2) returning id", [SECRET, C])).id;
const D2 = (await un("insert into dossiers (entite_id, ref, client_id, annule) values ($1, 'ESSAI-255-B', $2, true) returning id", [SECRET, C])).id;
const service = async (libelle, net, extra = {}) => {
  const r = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, $3, $4, current_date - 5, $5, 1000, $6) returning id",
    [SECRET, extra.dossier || D, P, libelle, extra.statut || "confirme", !!extra.surPlace])).id;
  await db.query("insert into reservations_nets (entite_id, reservation_id, net_prevu) values ($1, $2, $3) on conflict (reservation_id) do update set net_prevu = excluded.net_prevu", [SECRET, r, net]);
  if (extra.paye) await db.query("update reservations_nets set net_paye = $2, paye_le = current_date - 9 where reservation_id = $1", [r, extra.paye]);
  return r;
};
const net = async (r) => un("select net_prevu::float8 net_prevu, net_paye::float8 net_paye, paye_le::text, paye_moyen, paye_note, paye_lot, paye_versements, paye_liens from reservations_nets where reservation_id = $1", [r]);
const montants = (n) => (n.paye_versements || []).map((v) => Number(v.montant));
const lot = async () => (await un("select gen_random_uuid() id")).id;
// « Ce que j'ai vu » (R404-14 à R404-16) : chaque appel porte le net payé que l'écran affiche. Ici, sauf mention, une lecture fraîche.
const vuDe = async (id) => Number(((await un("select coalesce(net_paye, 0)::float8 v from reservations_nets where reservation_id = $1", [id])) || { v: 0 }).v);
const lotsDe = async (id) => { const x = await net(id); return x && x.paye_versements && x.paye_versements.length ? x.paye_versements.map((v) => v.lot) : [null]; };
const payer = async (qui, lignes, l, { date = "current_date - 1", moyen = null, note = null } = {}) =>
  essaie(qui, `select * from nets_payer($1::jsonb, $2, ${date}, $3, $4)`, [JSON.stringify(await Promise.all(lignes.map(async (x) => ("vu" in x ? x : { ...x, vu: await vuDe(x.reservation_id) })))), l, moyen, note]);
// Sans lot : les versements affichés du service (tous ceux qu'une lecture fraîche montre), comme le bouton du dossier.
const annuler = async (qui, ids, l = null) =>
  essaie(qui, "select * from nets_annuler_paiement($1::jsonb)", [JSON.stringify(await Promise.all(ids.map(async (id) => ({ reservation_id: id, vu: await vuDe(id), lots: l ? [l] : await lotsDe(id) }))))]);
const annulerVu = (qui, vus) => essaie(qui, "select * from nets_annuler_paiement($1::jsonb)", [JSON.stringify(vus)]);

// ---- Un compte bancaire et un relevé d'essai ------------------------------------------------------------------------------------------------
const CPT = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '1234567890', 'THB') returning id", [Z, SECRET])).id;
const IMP = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'pdf', repeat('a', 64), 1000, 200) returning id", [Z, SECRET, CPT])).id;
let r, n;

// ---- La Banque note le paiement : une sortie validée sur un net écrit ou relie le versement, la réouverture le retire ---------------------
// Le cas trouvé en production le 02.12.2026 : virement rapproché et validé dans Banque, net payé resté vide, le module Fiduciaire répondait
// « Le prestataire n'est pas encore payé ». Montants inventés.
const mouvement = async (montant, rang, jour = "current_date - 2") => (await un(`insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, ${jour}, $6, 0, $7) returning id`, [IMP, CPT, Z, SECRET, rang, -montant, "suivi-" + rang])).id;
const proposer = async (netId, montant, rang, jour) => (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, $5, 'personne', 'propose') returning id", [Z, SECRET, await mouvement(montant, rang, jour), netId, montant])).id;
const valider = (id) => db.query("update banque_rapprochements set statut = 'valide', decide_le = now() where id = $1", [id]);
const rouvrir = (id) => db.query("update banque_rapprochements set statut = 'refuse' where id = $1", [id]);
const netId = async (resa) => (await un("select id from reservations_nets where reservation_id = $1", [resa])).id;
// Un versement « banque » est celui que la banque a écrit (lien « ajoute ») ; « main » est noté par une personne. `liens` : montant et mode.
const fiche = async (resa) => {
  const x = await net(resa);
  const liens = x.paye_liens || [];
  // Le code réservé « @banque » des versements de la Banque est écrit « banque » dans les attendus de ce contrôle, pour la lecture.
  return { paye: x.net_paye, le: x.paye_le, moyen: x.paye_moyen === "@banque" ? "banque" : x.paye_moyen, lot: x.paye_lot, liens: liens.map((l) => `${Number(l.montant)}:${l.mode}`),
    vers: (x.paye_versements || []).map((v) => [Number(v.montant), v.moyen === "@banque" ? "banque" : v.moyen || null, liens.some((l) => l.rapprochement === v.lot) ? "banque" : "main"].join(":")) };
};
const trancher = async (qui, resa, meme, vu) => essaie(qui, "select * from nets_trancher_sorties($1, $2, $3)", [resa, vu === undefined ? await vuDe(resa) : vu, meme]);
const attend = async (resa) => (await essaie(editeur, "select montant::float8 m from nets_sorties_a_trancher($1) order by date_sortie, montant", [resa])).rows.map((x) => x.m);
const jourMoins = async (n) => (await un(`select (current_date - ${n})::text j`)).j;

// 1. Rien de noté, la banque valide la sortie du net entier.
const B1 = await service("Bateau express essai", 1400);
const rB1 = await proposer(await netId(B1), 1400, 20);
ok((await net(B1)).net_paye === null, "rapprochement seulement proposé : rien n'est noté");
await valider(rB1);
let f = await fiche(B1);
ok(f.paye === 1400 && f.le === (await jourMoins(2)) && f.moyen === "banque" && f.lot === rB1 && f.vers.join() === "1400:banque:banque" && f.liens.join() === "1400:ajoute", "sortie de 1 400 validée dans Banque : net payé 1 400, payé le jour du mouvement, moyen « banque », versement écrit par la banque");
ok(Object.keys((await net(B1)).paye_versements[0]).sort().join() === "date,lot,montant,moyen,note", "le versement ne porte aucune clé de la banque : le contenu d'un relevé envoyé ne change pas (R404-28)");
ok(refuse(await annuler(editeur, [B1]), "rapproché d'une ligne de banque") && (await net(B1)).net_paye === 1400, "ce versement ne s'annule pas à la main tant que la sortie est rapprochée");
await valider(rB1);
ok((await fiche(B1)).vers.length === 1, "validation rejouée : pas de second versement");
await rouvrir(rB1);
f = await fiche(B1);
ok(f.paye === null && f.le === null && f.moyen === null && f.vers.length === 0 && f.liens.length === 0, "rapprochement rouvert : le versement de la banque est retiré, le net repasse à payer");
await rouvrir(rB1);
ok((await net(B1)).net_paye === null, "rouvert deux fois : sans effet");
await valider(rB1);
ok((await net(B1)).net_paye === 1400, "validé de nouveau : noté de nouveau");
await db.query("delete from banque_rapprochements where id = $1", [rB1]);
ok((await net(B1)).net_paye === null, "rapprochement supprimé (relevé annulé) : le versement est retiré");

// 2. Deux virements partiels : le second n'est pas refusé et ne double rien.
const B2 = await service("Deux virements essai", 1400);
const rB2a = await proposer(await netId(B2), 700, 21, "current_date - 6");
const rB2b = await proposer(await netId(B2), 700, 22, "current_date - 2");
await valider(rB2a);
f = await fiche(B2);
ok(f.paye === 700 && f.vers.join() === "700:banque:banque", "premier virement de 700 sur 1 400 : net payé 700");
await valider(rB2b);
f = await fiche(B2);
ok(f.paye === 1400 && f.le === (await jourMoins(2)) && f.vers.join() === "700:banque:banque,700:banque:banque", "second virement de 700 : net payé 1 400, deux versements, payé le jour du dernier");
await rouvrir(rB2a);
f = await fiche(B2);
ok(f.paye === 700 && f.lot === rB2b && f.vers.length === 1, "premier virement rouvert : 700 restent, ceux du second");
await rouvrir(rB2b);

// 3. Un service soldé à la main dont le paiement est simplement vu en banque : rien n'attend, rien ne s'écrit, aucune question (même
// règle que l'écran). Aucune réponse ne changerait ce qui est payé ni ce qui reste. La garde de la 236 tient le versement par son montant.
const B3 = await service("Déjà noté essai", 600);
const LB3 = await lot();
await payer(editeur, [{ reservation_id: B3, montant: 600 }], LB3, { date: "current_date - 3", moyen: "virement", note: "REF-0003" });
const rB3 = await proposer(await netId(B3), 600, 23, "current_date - 2");
await valider(rB3);
f = await fiche(B3);
const n3 = await net(B3);
ok(f.paye === 600 && f.vers.join() === "600:virement:main" && f.liens.length === 0 && (await attend(B3)).length === 0 && n3.paye_note === "REF-0003" && n3.paye_lot === LB3 && n3.paye_le === (await jourMoins(3)), "600 notés et soldés, la banque valide 600 : rien ne s'ajoute, rien n'attend, date, moyen et référence de la personne gardés");
ok(!(await un("select manque from fiduciaire_cible($1)", [B3])).manque.includes("sortie_banque_attend"), "et le Fiduciaire n'attend rien pour ce service");
ok(refuse(await annuler(editeur, [B3], LB3), "rapproché d'une ligne de banque"), "le versement que la sortie prouve ne s'annule pas à la main (garde de la 236)");
ok((await essaie(editeur, "update reservations_nets set net_prevu = 900 where reservation_id = $1", [B3])).ok && (await attend(B3)).join() === "600", "net prévu relevé à 900 : il reste à payer, la question se pose alors (la sortie attend)");
ok((await trancher(editeur, B3, true)).ok && (await fiche(B3)).liens.join() === "600:relie" && (await net(B3)).net_paye === 600, "« oui, c'est le même argent » : reliée, toujours 600");
await rouvrir(rB3);
f = await fiche(B3);
ok(f.paye === 600 && f.vers.join() === "600:virement:main" && f.liens.length === 0, "rapprochement rouvert : le versement noté à la main reste, seulement délié");
ok((await annuler(editeur, [B3], LB3)).ok && (await net(B3)).net_paye === null, "délié, il s'annule de nouveau à la main");

// 3 bis. R462-01, règle de l'orchestration du 03.12.2026 : ce qui est rapproché du net dans Banque EST ce qui a été payé pour ce net.
// « Oui, c'est le même argent » relie la sortie et note ce qui manque au noté pour l'égaler, plafonné au net prévu.
const R1 = await service("Sortie plus grande que le noté essai", 1000);
await payer(editeur, [{ reservation_id: R1, montant: 400 }], await lot(), { date: "current_date - 4", moyen: "virement" });
const rR1 = await proposer(await netId(R1), 420, 90, "current_date - 2");
await valider(rR1);
ok((await net(R1)).net_paye === 400 && (await attend(R1)).join() === "420", "400 notés, 420 sortis : rien n'est écrit avant la réponse");
ok((await trancher(editeur, R1, true)).ok, "« oui, c'est le même argent »");
f = await fiche(R1);
ok(f.paye === 420 && f.vers.join() === "400:virement:main,20:banque:banque" && f.liens.join() === "420:relie" && f.le === (await jourMoins(2)), "net payé 420 : les 400 notés restent, 20 s'écrivent en versement « banque » à la date de la sortie (avant : 400, puis 600 payables, soit 1 020 sortis pour 1 000)");
r = await payer(editeur, [{ reservation_id: R1 }], await lot());
ok(r.ok && (await net(R1)).net_paye === 1000, "le solde payé ensuite est de 580 : 1 000 sortis pour 1 000 prévus");
ok(refuse(await annuler(editeur, [R1], (await net(R1)).paye_versements[0].lot), "rapproché d'une ligne de banque"), "ce que la sortie prouve ne s'annule pas à la main");
await rouvrir(rR1);
f = await fiche(R1);
ok(f.paye === 980 && f.vers.join() === "400:virement:main,580::main" && f.liens.length === 0, "sortie rouverte : la différence de 20 part avec le lien, ce qui est noté à la main reste (980)");
// R462-06 : un versement noté à la main avec un moyen que l'agence a nommé « banque » reste noté à la main, la question se pose.
const R6 = await service("Moyen nommé banque essai", 1000);
await payer(editeur, [{ reservation_id: R6, montant: 300 }], await lot(), { date: "current_date - 4", moyen: "banque" });
await valider(await proposer(await netId(R6), 300, 98));
ok((await net(R6)).net_paye === 300 && (await attend(R6)).join() === "300", "300 notés à la main avec un moyen nommé « banque », 300 sortis : la sortie attend la réponse (avant : pris pour un versement de la Banque)");
// R462-09 : la réponse se donne sortie par sortie. 250 en espèces et 350 par virement notés, la banque montre ces 350 puis 400 nouveaux,
// net de 1 200. Avec le seul total, « oui » menait à 750 et « non » était refusé : aucune réponse ne donnait les 1 000 réellement sortis.
const R7 = await service("Sortie par sortie essai", 1200);
await payer(editeur, [{ reservation_id: R7, montant: 250 }], await lot(), { date: "current_date - 9", moyen: "especes" });
await payer(editeur, [{ reservation_id: R7, montant: 350 }], await lot(), { date: "current_date - 6", moyen: "virement" });
const netR7 = await netId(R7);
const rR7a = await proposer(netR7, 350, 99, "current_date - 6");
const rR7b = await proposer(netR7, 400, 100, "current_date - 2");
await valider(rR7a); await valider(rR7b);
const enAttente = async (qui) => ((await essaie(qui, "select net_id, rapprochement, montant::float8 m from nets_sorties_en_attente($1) order by date_sortie, montant", [SECRET])).rows || []).filter((x) => x.net_id === netR7);
ok((await enAttente(editeur)).map((x) => `${x.rapprochement === rR7a ? "a" : "b"}:${x.m}`).join() === "a:350,b:400", "nets_sorties_en_attente rend les deux sorties, une par une, la plus ancienne d'abord");
ok((await enAttente(assistante)).length === 0 && (await enAttente(ailleurs)).length === 0 && ((await essaie(null, "select * from nets_sorties_en_attente($1)", [SECRET])).rows || []).length === 0, "rien sans « partenaires.nets », rien depuis une autre organisation, rien sans compte");
ok((await essaie(editeur, "select * from nets_trancher_sorties($1, $2, true, $3)", [R7, 600, rR7a])).ok && (await net(R7)).net_paye === 600 && (await fiche(R7)).liens.join() === "350:relie" && (await attend(R7)).join() === "400", "« oui » pour les 350 seulement : reliés, rien ne s'ajoute, les 400 attendent toujours");
ok((await essaie(editeur, "select * from nets_trancher_sorties($1, $2, false, $3)", [R7, 600, rR7b])).ok && (await net(R7)).net_paye === 1000 && (await fiche(R7)).liens.join() === "350:relie,400:ajoute" && (await attend(R7)).length === 0, "« non, en plus » pour les 400 : net payé 1 000, ce qui est réellement sorti (avant : 750 ou refus)");
ok((await essaie(editeur, "select * from nets_trancher_sorties($1, $2, true, $3)", [R7, 1000, rR7a])).ok && (await net(R7)).net_paye === 1000, "répondre de nouveau pour une sortie déjà rattachée : sans effet");
{
  const codes = await un("select count(*) filter (where paye_versements @> '[{\"moyen\": \"@banque\"}]'::jsonb)::int a, count(*) filter (where paye_versements @> '[{\"moyen\": \"banque\"}]'::jsonb)::int b from reservations_nets where reservation_id <> $1", [R6]);
  ok(codes.a > 0 && codes.b === 0, `les versements de la Banque portent le code réservé « @banque », jamais « banque » (${codes.a} nets, ${codes.b}) : une agence peut nommer un de ses moyens « Banque » (R462-06)`);
}
// Poser des rapprochements validés sans le déclencheur : l'état d'avant la migration, pour essayer la reprise.
const sansSuivi = async (fn) => { await db.exec("alter table banque_rapprochements disable trigger suivre_net"); try { return await fn(); } finally { await db.exec("alter table banque_rapprochements enable trigger suivre_net"); } };
// Relecture indépendante du diff final. (1) La différence d'un « oui » n'est pas retirée deux fois de ce qui reste à prouver.
const I1 = await service("Différence comptée une fois essai", 1000);
await payer(editeur, [{ reservation_id: I1, montant: 400 }], await lot(), { date: "current_date - 9" });
await valider(await proposer(await netId(I1), 420, 110, "current_date - 8"));
await trancher(editeur, I1, true);
await payer(editeur, [{ reservation_id: I1, montant: 300 }], await lot(), { date: "current_date - 3" });
await valider(await proposer(await netId(I1), 300, 111, "current_date - 3"));
ok((await net(I1)).net_paye === 720 && (await attend(I1)).join() === "300", "400 notés puis 420 sortis (« oui » : 420), puis 300 payés à la main et vus en banque : 720, la sortie de 300 attend");
ok((await trancher(editeur, I1, true)).ok && (await net(I1)).net_paye === 720, "« oui » pour les 300 : reliés, toujours 720 (avant : 740, les 20 de la première différence étaient retirés deux fois)");
// (2) Deux sorties reliées, la différence écrite par la seconde : rouvrir la première ne laisse rien de faux, la revalider n'ajoute rien.
const I2 = await service("Deux sorties reliées essai", 1000);
await payer(editeur, [{ reservation_id: I2, montant: 400 }], await lot(), { date: "current_date - 9" });
const rI2a = await proposer(await netId(I2), 200, 112, "current_date - 8");
const rI2b = await proposer(await netId(I2), 250, 113, "current_date - 7");
await valider(rI2a); await essaie(editeur, "select * from nets_trancher_sorties($1, $2, true, $3)", [I2, 400, rI2a]);
await valider(rI2b); await essaie(editeur, "select * from nets_trancher_sorties($1, $2, true, $3)", [I2, 400, rI2b]);
ok((await net(I2)).net_paye === 450 && (await fiche(I2)).liens.join() === "200:relie,250:relie" && (await fiche(I2)).vers.join() === "400::main,50:banque:banque", "400 notés, sorties de 200 puis 250, « oui » aux deux : net payé 450, dont 50 écrits par la banque");
await rouvrir(rI2a);
ok((await net(I2)).net_paye === 400 && (await fiche(I2)).vers.join() === "400::main", "première sortie rouverte : 400, comme si la seconde avait été seule (R465-03, avant : 450 pour 250 sortis)");
await valider(rI2a);
ok((await attend(I2)).join() === "200" && (await essaie(editeur, "select * from nets_trancher_sorties($1, $2, true, $3)", [I2, 400, rI2a])).ok && (await net(I2)).net_paye === 450, "revalidée puis « oui » : de nouveau 450 pour 450 sortis");
// R465-04 : la part d'une sortie que le plafond avait tue reparaît quand le net prévu remonte.
const I5 = await service("Plafond puis prévu relevé essai", 700);
await payer(editeur, [{ reservation_id: I5, montant: 500 }], await lot(), { date: "current_date - 9" });
await valider(await proposer(await netId(I5), 700, 117));
await essaie(editeur, "update reservations_nets set net_prevu = 600 where reservation_id = $1", [I5]);
ok((await trancher(editeur, I5, true)).ok && (await net(I5)).net_paye === 600, "prévu abaissé à 600, 500 notés, 700 sortis, « oui » : 600 payés");
ok((await essaie(editeur, "update reservations_nets set net_prevu = 700 where reservation_id = $1", [I5])).ok && (await net(I5)).net_paye === 700, "prévu rétabli à 700 : 700 payés pour 700 sortis (avant : 600, et 100 de plus à payer)");
ok(refuse(await payer(editeur, [{ reservation_id: I5, montant: 100 }], await lot()), "Rien à payer") || refuse(await payer(editeur, [{ reservation_id: I5, montant: 100 }], await lot()), "dépasse"), "et plus rien ne se paie");
await essaie(editeur, "update reservations_nets set net_prevu = 400 where reservation_id = $1", [I5]);
ok((await net(I5)).net_paye === 700, "prévu abaissé ensuite : ce qui est payé ne se cache pas");
// R465-01 : les trois départs du rapport, écrits par l'écran d'avant la 255, puis la 255 (rejouée ici sur ces lignes).
const gesteAvant = async (resa, montant, jour) => db.query("update reservations_nets set net_paye = coalesce(net_paye, 0) + $2, paye_le = current_date - $3::int, paye_moyen = '@banque', paye_versements = coalesce(paye_versements, '[]'::jsonb) || jsonb_build_object('date', current_date - $3::int, 'montant', $2::numeric, 'moyen', '@banque', 'note', null, 'lot', gen_random_uuid()) where reservation_id = $1", [resa, montant, jour]);
const J1 = await service("Lot A oui essai", 1000);
await payer(editeur, [{ reservation_id: J1, montant: 400 }], await lot(), { date: "current_date - 9" });
const J2 = await service("Lot A noté puis reporté essai", 700);
const J2b = await service("Lot A report essai", 700);
const J3 = await service("Lot A remplacé essai", 700);
const J4 = await service("Lot A deux sorties d'un geste essai", 1000);
const [rJ1, rJ2, rJ3] = await sansSuivi(async () => {
  const x = [await proposer(await netId(J1), 420, 120), await proposer(await netId(J2), 700, 121), await proposer(await netId(J3), 700, 122), await proposer(await netId(J4), 300, 123), await proposer(await netId(J4), 200, 124)];
  for (const y of x) await valider(y);
  return x;
});
await gesteAvant(J1, 20, 2); await gesteAvant(J2, 700, 2); await gesteAvant(J3, 700, 2); await gesteAvant(J4, 500, 2);
await db.exec(lire(NOTRE));
ok((await net(J1)).net_paye === 420 && (await attend(J1)).length === 0 && (await fiche(J1)).liens.join() === "420:relie", "400 notés, 420 sortis, « Oui, noter les 20 » avant la 255 : reliée à la reprise, 420, la question ne revient pas (avant : 440 au second « oui »)");
await rouvrir(rJ1);
ok((await net(J1)).net_paye === 400, "rouverte : les 20 partent");
await rouvrir(rJ2);
ok((await net(J2)).net_paye === null, "700 notés d'un geste avant la 255, sortie rouverte : plus rien de payé ici (avant : 700)");
await valider((await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) select organisation_id, entite_id, mouvement_id, gen_random_uuid(), 'net', $2, 700, 'personne', 'propose' from banque_rapprochements where id = $1 returning id", [rJ2, await netId(J2b)])).id);
ok((await net(J2b)).net_paye === 700 && (await net(J2)).net_paye === null, "reportée sur un autre service : 700 là, rien ici");
await rouvrir(rJ3); await valider(await proposer(await netId(J3), 500, 125));
ok((await net(J3)).net_paye === 500, "rouverte puis remplacée par la vraie sortie de 500 : 500 payés (avant : 700)");
ok((await net(J4)).net_paye === 500 && (await fiche(J4)).liens.sort().join() === "200:ajoute,300:ajoute" && (await attend(J4)).length === 0, "deux sorties notées d'un seul geste de 500 : reliées toutes les deux, toujours 500");

// (3) Une sortie déjà notée d'un geste depuis l'écran (versement « @banque » sans lien, lot A) n'est ni notée deux fois ni mise en attente.
const I3 = await service("Sortie notée d'un geste essai", 1000);
const rI3 = await sansSuivi(async () => { const x = await proposer(await netId(I3), 350, 114); await valider(x); return x; });
await gesteAvant(I3, 350, 2);
await db.exec(lire(NOTRE));
ok((await net(I3)).net_paye === 350 && (await attend(I3)).length === 0 && (await fiche(I3)).liens.join() === "350:ajoute" && !(await un("select manque from fiduciaire_cible($1)", [I3])).manque.includes("sortie_banque_attend"), "350 notés d'un geste avant la 255 : reliés à leur sortie à la reprise, toujours 350, rien n'attend");
ok(rI3 && (await trancher(editeur, I3, false)).ok && (await net(I3)).net_paye === 350, "répondre « en plus » sur ce service : sans effet, 350");
ok(refuse(await payer(editeur, [{ reservation_id: I3, montant: 10 }], await lot(), { moyen: "@banque" }), "Moyen de paiement inconnu"), "le code réservé « @banque » ne s'écrit plus par nets_payer : une sortie se note par la réponse, qui la rattache");
const rI3b = await proposer(await netId(I3), 200, 115);
await valider(rI3b);
ok((await net(I3)).net_paye === 550 && (await fiche(I3)).liens.join() === "350:ajoute,200:ajoute", "la sortie suivante de 200 est un autre paiement : notée d'elle-même, 550");
// (4) Payé sans net prévu (ancienne saisie), le paiement vu en banque : rien n'attend, le Fiduciaire ne change pas.
const I4 = await service("Payé sans net prévu vu en banque essai", 600);
await db.query("update reservations_nets set net_prevu = null, net_paye = 600, paye_le = current_date - 9 where reservation_id = $1", [I4]);
await valider(await proposer(await netId(I4), 600, 116));
ok((await attend(I4)).length === 0 && !(await un("select manque from fiduciaire_cible($1)", [I4])).manque.includes("sortie_banque_attend"), "600 payés sans net prévu, 600 vus en banque : rien n'attend, aucun motif de plus au Fiduciaire (avant : « une sortie attend », sans rien à répondre à l'écran)");

// Sortie plus petite que le noté : rien ne s'ajoute.
const R2 = await service("Sortie plus petite que le noté essai", 1000);
await payer(editeur, [{ reservation_id: R2, montant: 600 }], await lot(), { date: "current_date - 4" });
await valider(await proposer(await netId(R2), 250, 91));
ok((await trancher(editeur, R2, true)).ok && (await net(R2)).net_paye === 600 && (await fiche(R2)).liens.join() === "250:relie", "600 notés, 250 sortis, « le même argent » : relié, net payé toujours 600");
// 350 des 600 notés ne sont prouvés par rien : la sortie suivante pose encore la question, elle ne s'ajoute pas d'office.
await valider(await proposer(await netId(R2), 350, 92));
ok((await net(R2)).net_paye === 600 && (await attend(R2)).join() === "350", "sortie suivante de 350 : la question revient pour les 350 notés que rien ne prouve");
ok((await trancher(editeur, R2, true)).ok && (await net(R2)).net_paye === 600 && (await fiche(R2)).liens.join() === "250:relie,350:relie", "« le même argent » : reliée, 600");
// Tout ce qui est noté à la main est prouvé : la sortie suivante est un autre paiement, elle s'ajoute d'elle-même.
await valider(await proposer(await netId(R2), 400, 93));
ok((await net(R2)).net_paye === 1000 && (await fiche(R2)).liens.join() === "250:relie,350:relie,400:ajoute", "600 notés et prouvés par 250 et 350, puis un virement de 400 : ajouté, net payé 1 000");
// Plafond : la différence ne dépasse jamais le net prévu.
const R3 = await service("Sortie au-delà du net prévu essai", 600);
await payer(editeur, [{ reservation_id: R3, montant: 500 }], await lot(), { date: "current_date - 4" });
await valider(await proposer(await netId(R3), 700, 94));
ok((await trancher(editeur, R3, true)).ok && (await net(R3)).net_paye === 600, "500 notés, 700 sortis, net prévu 600, « le même argent » : 100 notés, pas 200, le net prévu n'est pas dépassé");
ok(refuse(await payer(editeur, [{ reservation_id: R3, montant: 1 }], await lot()), "Rien à payer") || refuse(await payer(editeur, [{ reservation_id: R3, montant: 1 }], await lot()), "dépasse"), "et plus rien ne se paie sur ce service");
// Même montant, deux paiements : la base ne décide pas, « non, en plus » ajoute la sortie.
const R4 = await service("Espèces puis virement du même montant essai", 600);
await payer(editeur, [{ reservation_id: R4, montant: 250 }], await lot(), { date: "current_date - 2", moyen: "especes" });
await valider(await proposer(await netId(R4), 250, 95, "current_date - 2"));
ok((await net(R4)).net_paye === 250 && (await attend(R4)).join() === "250", "250 en espèces et une sortie de 250 le même jour : la base ne relie pas, elle attend (avant : reliée, puis 350 payables, 850 sortis pour 600)");
ok((await trancher(editeur, R4, false)).ok && (await net(R4)).net_paye === 500, "« non, en plus » : 500, il reste 100");
// « Le même argent » sans rien de noté à la main que rien ne prouve : refusé.
const R5 = await service("Tout prouvé essai", 2000);
await payer(editeur, [{ reservation_id: R5, montant: 300 }], await lot(), { date: "current_date - 4" });
await valider(await proposer(await netId(R5), 300, 96));
await trancher(editeur, R5, true);
await db.query("update reservations_nets set net_prevu = 500 where reservation_id = $1", [R5]);
await valider(await proposer(await netId(R5), 900, 97));
ok((await attend(R5)).join() === "900" && refuse(await trancher(editeur, R5, true), "Aucun paiement n'est noté à la main"), "sortie qui dépasserait le net prévu, tout ce qui est noté étant déjà prouvé : « le même argent » est refusé, rien à relier");

// 4. Même montant mais dates éloignées : la base ne tranche pas (R404-22). La personne répond « autre paiement », la sortie s'ajoute.
const B4 = await service("Deux fois 300 essai", 600);
await payer(editeur, [{ reservation_id: B4, montant: 300 }], await lot(), { date: "current_date - 20", note: "ESPECES" });
const rB4 = await proposer(await netId(B4), 300, 24, "current_date - 2");
await valider(rB4);
f = await fiche(B4);
ok(f.paye === 300 && f.vers.join() === "300::main" && f.liens.length === 0 && (await attend(B4)).join() === "300", "300 notés il y a vingt jours, sortie de 300 avant-hier : rien n'est ajouté, la sortie attend la réponse (avant : 600 d'office)");
ok(refuse(await payer(editeur, [{ reservation_id: B4, montant: 300 }], await lot()), "Une sortie en banque attend"), "tant qu'elle attend, payer le solde est refusé en base : pas de second paiement par mégarde (R404-19)");
ok(refuse(await trancher(comptable, B4, false), "") && (await net(B4)).net_paye === 300, "répondre demande le droit d'écrire les dossiers : la comptable en lecture est refusée");
ok(refuse(await trancher(editeur, B4, false, 0), "Ce service a changé depuis son affichage"), "réponse depuis un écran périmé (vu 0 pour 300 notés) : refusée");
ok((await trancher(editeur, B4, false)).ok, "« c'est un autre paiement » : accepté");
f = await fiche(B4);
ok(f.paye === 600 && f.vers.join() === "300::main,300:banque:banque" && f.liens.join() === "300:ajoute" && (await attend(B4)).length === 0, "la sortie devient un versement « banque » à la date du mouvement : net payé 600, plus rien n'attend");
ok((await trancher(editeur, B4, false)).ok && (await net(B4)).net_paye === 600, "réponse rejouée : sans effet");
await rouvrir(rB4);
ok((await net(B4)).net_paye === 300, "rouvert : le versement de la banque part, celui de la personne reste");

// 5. La sortie recouvre des paiements déjà notés d'un autre montant : rien ne s'ajoute, rien ne dépasse le net.
const B5 = await service("Noté d'un coup essai", 900);
await payer(editeur, [{ reservation_id: B5, montant: 600 }], await lot(), { date: "current_date - 2", note: "UN-SEUL" });
const rB5a = await proposer(await netId(B5), 250, 25);
const rB5b = await proposer(await netId(B5), 350, 26);
await valider(rB5a); await valider(rB5b);
f = await fiche(B5);
ok(f.paye === 600 && f.vers.join() === "600::main" && (await attend(B5)).join() === "250,350", "600 notés d'un coup sur 900, la banque montre 250 puis 350 : net payé toujours 600, jamais 1 200, les deux sorties attendent");
ok((await trancher(editeur, B5, true)).ok && (await fiche(B5)).liens.join() === "250:relie,350:relie" && (await net(B5)).net_paye === 600 && (await attend(B5)).length === 0, "« c'est le même argent » : les deux sorties sont reliées, le montant ne bouge pas");
ok(refuse(await annuler(editeur, [B5]), "rapproché d'une ligne de banque"), "le paiement que ces sorties prouvent ne s'annule plus à la main");
await rouvrir(rB5a); await rouvrir(rB5b);
ok((await net(B5)).net_paye === 600, "rouverts : le montant noté à la main n'a jamais bougé");

// 6. Partiel noté, la banque apporte le solde : la base ne l'ajoute plus d'office (ce pourrait être le même paiement, R404-22).
const B6 = await service("Partiel puis banque essai", 600);
await payer(editeur, [{ reservation_id: B6, montant: 250 }], await lot(), { date: "current_date - 9" });
const rB6 = await proposer(await netId(B6), 350, 27);
await valider(rB6);
ok((await net(B6)).net_paye === 250 && (await attend(B6)).join() === "350", "250 notés, la banque valide 350 : toujours 250, la sortie attend");
ok((await trancher(editeur, B6, false)).ok && (await net(B6)).net_paye === 600, "« autre paiement » : net payé 600");
ok(refuse(await payer(editeur, [{ reservation_id: B6, vu: 250 }], await lot()), "Ce service a changé depuis son affichage"), "un écran resté sur « payé 250 » ne paie pas le solde une seconde fois : refusé (ce que j'ai vu)");
const B7 = await service("Banque puis partiel essai", 600);
await valider(await proposer(await netId(B7), 350, 28));
ok((await payer(editeur, [{ reservation_id: B7, montant: 250 }], await lot())).ok && (await net(B7)).net_paye === 600, "la banque note 350 d'abord, la personne note ensuite les 250 : net payé 600");

// 7. Net sans net prévu, service d'une autre nature, et commission : la banque ne note que les nets.
const B8 = await service("Sans net prévu essai", 500);
await db.query("update reservations_nets set net_prevu = null where reservation_id = $1", [B8]);
await valider(await proposer(await netId(B8), 480, 29));
ok((await net(B8)).net_paye === null && (await attend(B8)).join() === "480", "net prévu inconnu : rien n'est noté, la sortie attend (R404-25)");
ok(refuse(await trancher(editeur, B8, false), "Net à saisir avant de payer ce service"), "la noter sans net prévu : refusé, le net prévu d'abord");
ok(refuse(await trancher(editeur, B8, true), "Aucun paiement n'est noté à la main"), "« même paiement » sans rien de noté : refusé");
await db.query("update reservations_nets set net_prevu = 400 where reservation_id = $1", [B8]);
ok(refuse(await trancher(editeur, B8, false), "Le montant dépasse ce qui reste à payer") && (await net(B8)).net_paye === null, "net prévu saisi à 400 pour 480 sortis : refusé, rien ne dépasse le net prévu");
await db.query("update reservations_nets set net_prevu = 480 where reservation_id = $1", [B8]);
ok((await trancher(editeur, B8, false)).ok && (await net(B8)).net_paye === 480, "net prévu à 480 : la sortie se note");
const B9 = await service("Commission essai", 600);
const rB9 = (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'commission', $4, 90, 'personne', 'valide') returning id", [Z, SECRET, await mouvement(-90, 30), await netId(B9)])).id;
ok((await net(B9)).net_paye === null && rB9, "un rapprochement de commission sur la même ligne n'écrit pas le net payé");

// 8. Droits et journal : la personne qui valide dans Banque n'a pas besoin du droit sur les nets, et le journal garde la trace.
const jB = await un("select count(*)::int n from journal where table_name = 'reservations_nets' and cible = $1", [B1]);
ok(jB.n >= 3, "le journal des nets garde chaque écriture venue de la Banque");
ok((await un("select has_function_privilege('authenticated', 'nets_noter_rapprochement(uuid, uuid, uuid, numeric)', 'execute') a, has_function_privilege('anon', 'nets_retirer_rapprochement(uuid, uuid)', 'execute') b")).a === false, "les fonctions du suivi sont fermées aux connectés : seul le déclencheur les appelle");

// ---- Quatrième relecture (R404-21 à R404-27) : la banque ne double jamais un paiement noté à la main --------------------------------------
// Chaque cas était faux avant : la somme notée à la main et la sortie s'additionnaient dès qu'elles tenaient dans le net prévu.
// R404-22, au quotidien, net de 1 000.
const Q1 = await service("Découpé par la banque essai", 1000);
await payer(editeur, [{ reservation_id: Q1, montant: 500 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q1), 200, 50)); await valider(await proposer(await netId(Q1), 300, 51));
ok((await net(Q1)).net_paye === 500 && (await attend(Q1)).join() === "200,300", "500 notés, vus en banque en 200 et 300 : toujours 500 (avant : 1 000, reste 0, prêt à facturer)");
ok((await un("select manque from fiduciaire_cible($1)", [Q1])).manque.includes("prestataire_partiel"), "et le Fiduciaire dit toujours « payé en partie »");
const Q2 = await service("Regroupé par la banque essai", 1000);
await payer(editeur, [{ reservation_id: Q2, montant: 200 }], await lot(), { date: "current_date - 2" });
await payer(editeur, [{ reservation_id: Q2, montant: 300 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q2), 500, 52));
ok((await net(Q2)).net_paye === 500, "200 et 300 notés, une sortie de 500 : toujours 500 (avant : 1 000)");
const Q3 = await service("Vu quatre jours après essai", 1000);
await payer(editeur, [{ reservation_id: Q3, montant: 400 }], await lot(), { date: "current_date - 6" });
await valider(await proposer(await netId(Q3), 400, 53, "current_date - 2"));
ok((await net(Q3)).net_paye === 400 && (await attend(Q3)).join() === "400", "400 notés le vendredi, sortis le mardi : toujours 400 (avant : 800)");
ok((await trancher(editeur, Q3, true)).ok && (await net(Q3)).net_paye === 400 && (await attend(Q3)).length === 0, "« même paiement » : relié, 400");
const Q4 = await service("Avec frais essai", 1000);
await payer(editeur, [{ reservation_id: Q4, montant: 400 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q4), 420, 54));
ok((await net(Q4)).net_paye === 400, "400 notés, 420 sortis avec les frais : toujours 400 (avant : 820)");
const Q5 = await service("Part d'un virement essai", 1000);
await payer(editeur, [{ reservation_id: Q5, montant: 400 }], await lot(), { date: "current_date - 2" });
await valider(await proposer(await netId(Q5), 250, 55));
ok((await net(Q5)).net_paye === 400, "400 notés, 250 de ce virement attribués au service : toujours 400 (avant : 650)");
// Une fois les versements à la main tous prouvés, la sortie suivante s'ajoute de nouveau d'elle-même.
await trancher(editeur, Q1, true);
await valider(await proposer(await netId(Q1), 500, 56));
ok((await net(Q1)).net_paye === 1000 && (await fiche(Q1)).liens.join() === "200:relie,300:relie,500:ajoute", "500 prouvés par 200 et 300, puis un second virement de 500 : ajouté, net payé 1 000");

// R404-21, la reprise : avant la 236 la fiche ne gardait qu'un cumul et une date, et avant la 255 une sortie validée ne notait rien.
const Q6 = await service("Cumul d'avant essai", 2000, { paye: 1000 });
const Q7 = await service("Noté tôt sorti tard essai", 1000);
const Q8 = await service("Rien de noté essai", 900);
await db.query("update reservations_nets set net_paye = 500, paye_le = current_date - 30 where reservation_id = $1", [Q7]);
await sansSuivi(async () => {
  await valider(await proposer(await netId(Q6), 500, 57, "current_date - 8")); await valider(await proposer(await netId(Q6), 500, 58, "current_date - 4"));
  await valider(await proposer(await netId(Q7), 500, 59, "current_date - 12"));
  await valider(await proposer(await netId(Q8), 900, 60));
});
ok((await net(Q8)).net_paye === null, "sans le déclencheur (avant la migration) : sortie validée, net payé vide, comme en production");
const totalAvant = (await un("select coalesce(sum(net_paye), 0)::float8 s from reservations_nets where reservation_id <> $1", [Q8])).s;
await db.exec(lire(NOTRE));
ok((await net(Q6)).net_paye === 1000 && (await attend(Q6)).join() === "500,500", "reprise, net de 2 000, 1 000 notés en cumul, deux sorties de 500 : toujours 1 000 (avant : 2 000)");
ok((await net(Q7)).net_paye === 500, "reprise, 500 notés il y a un mois, sortie de 500 douze jours avant : toujours 500 (avant : 1 000)");
ok((await net(Q8)).net_paye === 900 && (await net(Q8)).paye_moyen === "@banque", "reprise, rien de noté : la sortie de 900 est notée (le cas trouvé en production)");
ok((await un("select coalesce(sum(net_paye), 0)::float8 s from reservations_nets where reservation_id <> $1", [Q8])).s === totalAvant, "et aucun autre net ne bouge");
await db.exec(lire(NOTRE));
ok((await fiche(Q8)).vers.length === 1 && (await net(Q6)).net_paye === 1000, "migration rejouée : rien ne change");

// R404-24 : la date du paiement est celle du versement le plus récent, quel que soit l'ordre des validations.
const Q9 = await service("Validé dans le désordre essai", 1400);
const rQ9a = await proposer(await netId(Q9), 700, 61, "current_date - 3");
const rQ9b = await proposer(await netId(Q9), 700, 62, "current_date - 33");
await valider(rQ9a); await valider(rQ9b);
ok((await net(Q9)).paye_le === (await jourMoins(3)) && (await net(Q9)).paye_lot === rQ9a, "deux sorties de 700 validées dans le désordre : payé le jour de la plus récente (avant : la plus ancienne)");
await rouvrir(rQ9a);
ok((await net(Q9)).paye_le === (await jourMoins(33)), "la plus récente rouverte : la date redevient celle du versement qui reste");
const Q10 = await service("Ancienne sortie après coup essai", 1000);
await valider(await proposer(await netId(Q10), 700, 63, "current_date - 4"));
await valider(await proposer(await netId(Q10), 300, 64, "current_date - 50"));
ok((await net(Q10)).net_paye === 1000 && (await net(Q10)).paye_le === (await jourMoins(4)), "700 d'il y a quatre jours, puis une sortie de 300 d'il y a cinquante jours : payé le jour des 700");

// R404-25 : un net sans net prévu ne reçoit rien de la banque, donc aucun plafond ne naît et la seconde sortie se valide.
const Q11 = await service("Sans prévu deux sorties essai", 500);
await db.query("update reservations_nets set net_prevu = null where reservation_id = $1", [Q11]);
await valider(await proposer(await netId(Q11), 250, 65)); await valider(await proposer(await netId(Q11), 350, 66));
ok((await net(Q11)).net_paye === null && (await attend(Q11)).join() === "250,350", "net sans net prévu, deux sorties : rien d'écrit, les deux attendent le net prévu");

// R404-27 : un mouvement d'une autre organisation ne note rien, même écrit par la clé de service.
const Q12 = await service("Autre organisation essai", 600);
const CPT_A = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '9990001112', 'THB') returning id", [A, ENT_A])).id;
const IMP_A = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'pdf', repeat('b', 64), 1000, 400) returning id", [A, ENT_A, CPT_A])).id;
const MVT_A = (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, 1, current_date - 2, -600, 0, 'suivi-autre') returning id", [IMP_A, CPT_A, A, ENT_A])).id;
await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, 600, 'personne', 'valide')", [A, ENT_A, MVT_A, await netId(Q12)]);
ok((await net(Q12)).net_paye === null, "sortie d'une autre organisation écrite par la clé de service : rien n'est noté");
await db.query("delete from banque_rapprochements where mouvement_id = $1", [MVT_A]);

// Droits : la lecture des sorties en attente suit les droits sur le net, la réponse ceux de nets_payer.
ok((await essaie(ailleurs, "select * from nets_sorties_a_trancher($1)", [Q4])).rows.length === 0 && (await essaie(assistante, "select * from nets_sorties_a_trancher($1)", [Q4])).rows.length === 0, "sorties en attente : rien pour une autre organisation ni sans « partenaires.nets »");
ok(refuse(await trancher(ailleurs, Q4, true, 400), "Service introuvable"), "répondre depuis une autre organisation : service introuvable");

// ---- De bout en bout jusqu'au module Fiduciaire : le cas trouvé en production, puis le double virement partiel -------------------------------
// fiduciaire_cible dit ce qui empêche de facturer. Seuls les motifs du prestataire sont regardés ici (le client de l'essai n'a pas de facture).
const motifs = async (resa) => ((await un("select manque from fiduciaire_cible($1)", [resa])) || { manque: [] }).manque.filter((x) => x.startsWith("prestataire"));
const F1 = await service("Bateau express fiduciaire essai", 1400);
ok((await motifs(F1)).join() === "prestataire_non_paye", "avant : le Fiduciaire dit « le prestataire n'est pas encore payé »");
const rF1 = await proposer(await netId(F1), 1400, 40);
await valider(rF1);
ok((await motifs(F1)).length === 0, "virement validé dans Banque : plus aucun motif côté prestataire, sans rien saisir d'autre");
await rouvrir(rF1);
ok((await motifs(F1)).join() === "prestataire_non_paye", "rapprochement rouvert : de nouveau « pas encore payé »");
const F2 = await service("Double virement fiduciaire essai", 1400);
const rF2a = await proposer(await netId(F2), 700, 41, "current_date - 5");
const rF2b = await proposer(await netId(F2), 700, 42);
await valider(rF2a);
ok((await motifs(F2)).join() === "prestataire_partiel", "premier virement de 700 sur 1 400 : « payé en partie », rien ne se facture avec 700 de marge en trop");
await valider(rF2b);
ok((await motifs(F2)).length === 0, "second virement de 700 : soldé, plus aucun motif côté prestataire");
// Le prestataire a coûté moins que prévu : le net prévu se corrige, le motif part.
const F3 = await service("Moins cher que prévu essai", 1000);
await payer(editeur, [{ reservation_id: F3, montant: 900 }], await lot());
ok((await motifs(F3)).join() === "prestataire_partiel", "900 payés sur 1 000 prévus : « payé en partie »");
ok((await essaie(editeur, "update reservations_nets set net_prevu = 900 where reservation_id = $1", [F3])).ok && (await motifs(F3)).length === 0, "net prévu corrigé à 900 : soldé");
// Payé à la main en entier, comme avant : inchangé.
const F4 = await service("Payé d'un coup fiduciaire essai", 800);
await payer(editeur, [{ reservation_id: F4 }], await lot());
ok((await motifs(F4)).length === 0, "payé en entier par la fenêtre : aucun motif côté prestataire, comme avant");
ok((await un("select has_function_privilege('authenticated', 'fiduciaire_cible(uuid)', 'execute') a")).a === false, "fiduciaire_cible reste fermée aux connectés, comme avant");


// ---- Rouvrir pendant qu'une autre sortie attend ------------------------------------------------------------------------------------------------
// Net de 1 000 : la banque note 300, la personne note 500 à la main, puis une sortie de 200 validée attend. Rouvrir celle de 300 baisse le net
// payé alors que 200 ne correspond à aucun versement, ce que la garde de la 236 refuse à une personne. Le suivi ne touche que les liens.
const K1 = await service("Rouvrir pendant qu'une autre attend essai", 1000);
const rK1a = await proposer(await netId(K1), 300, 80);
await valider(rK1a);
await payer(editeur, [{ reservation_id: K1, montant: 500 }], await lot(), { date: "current_date - 12" });
await valider(await proposer(await netId(K1), 200, 81));
ok((await net(K1)).net_paye === 800 && (await attend(K1)).join() === "200", "300 notés par la banque, 500 à la main, une sortie de 200 attend : net payé 800");
let rouvert = null;
try { await rouvrir(rK1a); } catch (e) { rouvert = e.message; }
ok(rouvert === null && (await net(K1)).net_paye === 500 && (await fiche(K1)).vers.join() === "500::main", `rouvrir la sortie de 300 : son versement est retiré, les 500 notés à la main restent (${rouvert || "ok"})`);
ok(refuse(await essaie(editeur, "update reservations_nets set net_paye = 100 where reservation_id = $1", [K1]), "rapproché d'une ligne de banque") && (await net(K1)).net_paye === 500, "la garde tient pour tout le reste : baisser ce net à la main est toujours refusé");

// ---- paye_liens ne s'écrit pas à la main : un lien effacé ferait compter une sortie deux fois ------------------------------------------------
const L1 = await service("Lien effacé à la main essai", 1400);
const rL1 = await proposer(await netId(L1), 700, 82);
await valider(rL1);
ok((await fiche(L1)).liens.join() === "700:ajoute" && (await net(L1)).net_paye === 700, "sortie de 700 notée par la banque sur un net de 1 400 : un lien « ajoute »");
r = await essaie(editeur, "update reservations_nets set paye_liens = null where reservation_id = $1", [L1]);
ok(refuse(r, "ne se modifient pas à la main") && (await fiche(L1)).liens.join() === "700:ajoute", "effacer le lien par une écriture directe : refusé (avant : accepté, la sortie « attendait » de nouveau)");
r = await essaie(editeur, "update reservations_nets set paye_liens = $2::jsonb where reservation_id = $1", [L1, JSON.stringify([{ rapprochement: rL1, montant: 700, mode: "relie" }])]);
ok(refuse(r, "ne se modifient pas à la main"), "réécrire le lien par une écriture directe : refusé aussi");
ok((await attend(L1)).length === 0 && (await trancher(editeur, L1, false)).ok && (await net(L1)).net_paye === 700, "la sortie ne peut donc pas être ajoutée une seconde fois : « autre paiement » reste sans effet, net payé 700 (avant : 1 400 pour une sortie de 700)");
ok((await essaie(editeur, "update reservations_nets set net_prevu = 1500 where reservation_id = $1", [L1])).ok, "une écriture qui ne touche pas aux liens passe comme avant");
await db.query("update reservations_nets set paye_liens = paye_liens where reservation_id = $1", [L1]);
ok((await db.query("update reservations_nets set paye_liens = paye_liens || '[]'::jsonb where reservation_id = $1 returning id", [L1])).rows.length === 1, "sans session (restauration d'une sauvegarde, migration) : l'écriture des liens passe");
ok((await un("select coalesce(current_setting('gestion.nets_liens', true), '') v")).v === "" && (await un("select has_function_privilege('authenticated', 'nets_garde_liens()', 'execute') a")).a === false, "le passage des liens ne reste pas ouvert, et la garde est fermée aux connectés");
await rouvrir(rL1);
ok((await net(L1)).net_paye === null && (await fiche(L1)).liens.length === 0, "rouvrir dans Banque défait toujours le lien et son versement");

// 200 liens au plus sur un net : la sortie suivante ne casse pas la validation dans Banque, elle attend.
const L2 = await service("Deux cents liens essai", 5000);
await db.query("update reservations_nets set paye_liens = (select jsonb_agg(jsonb_build_object('rapprochement', gen_random_uuid(), 'montant', 0, 'mode', 'relie', 'sur', '[]'::jsonb)) from generate_series(1, 200)) where reservation_id = $1", [L2]);
const rL2 = await proposer(await netId(L2), 300, 83);
let plein = null;
try { await valider(rL2); } catch (e) { plein = e.message; }
ok(plein === null && (await net(L2)).paye_liens.length === 200 && (await net(L2)).net_paye === null, `net portant déjà 200 liens, une sortie de plus : la validation passe, rien ne s'écrit (${plein || "ok"}) (avant : contrainte violée, validation refusée)`);
await rouvrir(rL2);
await db.query("update reservations_nets set paye_liens = null where reservation_id = $1", [L2]);

// ---- R465-05 : rouvrir une sortie demande de voir les prix nets de l'entreprise du service ------------------------------------------------------
const banquier = await compte("banquier@essai.local", Z);
await membre(banquier, SECRET, await role(SECRET, "Banque seule", ["banque.voir", "banque.rapprocher", "dossiers.lire"]));
const banquierNets = await compte("banquiernets@essai.local", Z);
await membre(banquierNets, SECRET, await role(SECRET, "Banque et nets en lecture", ["banque.voir", "banque.rapprocher", "dossiers.lire", "partenaires.nets"]));
await db.query("update organisations set options = array(select distinct unnest(options || array['banque'])) where id = $1", [Z]);
const D1 = await service("Rouvrir sans voir les nets essai", 700);
const rD1 = await proposer(await netId(D1), 700, 126);
await valider(rD1);
const mvD1 = (await un("select mouvement_id m from banque_rapprochements where id = $1", [rD1])).m;
r = await essaie(banquier, "select banque_rouvrir($1)", [mvD1]);
ok(refuse(r, "dont vous ne voyez pas les prix nets") && (await net(D1)).net_paye === 700, `rouvrir sans « prix nets » : refusé, 700 toujours payés (${r.err || "passé"})`);
r = await essaie(banquierNets, "select banque_rouvrir($1)", [mvD1]);
ok(r.ok && (await net(D1)).net_paye === null, `avec la lecture des prix nets : la sortie se rouvre, le versement part (${r.err || "ok"})`);

// ---- Comme en production (relecture B, R465-B03 et B10) : le compte bancaire est chez une entreprise, les services chez une autre, par les vraies
// fonctions de la Banque -----------------------------------------------------------------------------------------------------------------------------
const AUTRE = (await un("select id from entites where organisation_id = $1 and slug <> 'secret' and id <> $2 order by ordre limit 1", [Z, SECRET])).id;
await db.query("update reglages set valeur = valeur || jsonb_build_object('devise', 'THB') where entite_id in ($1, $2)", [AUTRE, SECRET]);
const CPT2 = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '7770001112', 'THB') returning id", [Z, AUTRE])).id;
const IMP2 = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'pdf', repeat('d', 64), 9000, 0) returning id", [Z, AUTRE, CPT2])).id;
const lesDeux = await compte("lesdeux@essai.local", Z);
await membre(lesDeux, AUTRE, await role(AUTRE, "Banque", ["banque.voir", "banque.rapprocher", "dossiers.lire"]));
await membre(lesDeux, SECRET, await role(SECRET, "Nets", ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "partenaires.nets"]));
const compteSeul = await compte("compteseul@essai.local", Z);
await membre(compteSeul, AUTRE, (await un("select id from roles where entite_id = $1 and nom = 'Banque'", [AUTRE])).id);
const mvt2 = async (montant, rang, jour = 2) => (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, current_date - $6::int, $7, 0, $8) returning id", [IMP2, CPT2, Z, AUTRE, rang, jour, -montant, `reel-${rang}`])).id;
const classer = (qui, m, parts) => essaie(qui, "select banque_classer($1, $2)", [m, parts]);
const E1 = await service("Compte ailleurs essai", 1400);
const E2 = await service("Compte ailleurs second essai", 700);
const mE1 = await mvt2(1400, 1);
r = await classer(compteSeul, mE1, [{ cible: "net", cible_id: await netId(E1), montant: 1400 }]);
ok(!r.ok && (await net(E1)).net_paye === null, `droit Banque sur l'entreprise du compte seule : valider vers un service de l'autre est refusé (${r.err || "passé"})`);
r = await classer(lesDeux, mE1, [{ cible: "net", cible_id: await netId(E1), montant: 1400 }]);
ok(r.ok && (await net(E1)).net_paye === 1400, `droits des deux côtés : la sortie note 1 400 sur le service de l'autre entreprise (${r.err || "ok"})`);
// Un virement pour deux services, l'un noté en partie à la main.
await payer(editeur, [{ reservation_id: E2, montant: 100 }], await lot(), { date: "current_date - 9" });
const E3 = await service("Virement groupé essai", 300);
const mE2 = await mvt2(900, 2);
r = await classer(lesDeux, mE2, [{ cible: "net", cible_id: await netId(E2), montant: 600 }, { cible: "net", cible_id: await netId(E3), montant: 300 }]);
ok(r.ok && (await net(E3)).net_paye === 300 && (await net(E2)).net_paye === 100 && (await attend(E2)).join() === "600", `un virement pour deux services : 300 notés sur l'un, la question se pose sur l'autre (${r.err || "ok"})`);
r = await essaie(compteSeul, "select banque_rouvrir($1)", [mE1]);
ok(refuse(r, "dont vous ne voyez pas les prix nets") && (await net(E1)).net_paye === 1400 && (await un("select statut s from banque_mouvements where id = $1", [mE1])).s !== "a_expliquer", "rouvrir sans voir les nets du service : refusé en entier, rien ne change (avant : 1 400 effacés)");
r = await essaie(compteSeul, "select banque_import_annuler($1)", [IMP2]);
ok(!r.ok && (await net(E1)).net_paye === 1400 && (await net(E3)).net_paye === 300, `annuler le relevé entier : refusé en entier (${(r.err || "passé").slice(0, 80)})`);
// Remplacer le relevé (la fonction « banque » a écrit le nouveau à l'écart) : même règle, refusé en entier.
const IMP3 = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin, statut) values ($1, $2, $3, '2026-11', 'pdf', repeat('e', 64), 9000, 0, 'annule') returning id", [Z, AUTRE, CPT2])).id;
const statuts = async () => (await un("select string_agg(statut, ',' order by empreinte) s from banque_imports where id in ($1, $2)", [IMP2, IMP3])).s;
r = await essaie(compteSeul, "select banque_import_remplacer($1, $2)", [IMP2, IMP3]);
ok(refuse(r, "dont vous ne voyez pas les prix nets") && (await net(E1)).net_paye === 1400 && (await net(E3)).net_paye === 300 && (await statuts()) === "garde,annule", `remplacer le relevé sans voir les nets : refusé en entier, l'ancien relevé reste (${(r.err || "passé").slice(0, 80)})`);
r = await essaie(lesDeux, "select banque_rouvrir($1)", [mE2]);
ok(r.ok && (await net(E3)).net_paye === null && (await net(E2)).net_paye === 100 && (await attend(E2)).length === 0, `avec la lecture des nets : le virement groupé se rouvre, chaque service revient à ce qui est noté à la main (${r.err || "ok"})`);

// R465-C01 : les droits ET la portée du rôle chez l'entreprise du service, sur les trois gestes, jouée et défaite pour chaque personne.
const D_AUTRE = (await un("insert into dossiers (entite_id, ref, client_id, responsable_id) values ($1, 'ESSAI-255-P', $2, $3) returning id", [SECRET, C, editeur])).id;
const PP = await service("Portée du rôle essai", 900, { dossier: D_AUTRE });
// Un relevé à lui, sans le service d'un autre dossier : un seul service illisible fait refuser le relevé entier (cas plus haut).
const releve = async (statut, x) => (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin, statut) values ($1, $2, $3, '2026-10', 'pdf', repeat($5, 64), 9000, 0, $4) returning id", [Z, AUTRE, CPT2, statut, x])).id;
const IMP4 = await releve("garde", "1");
const IMP5 = await releve("annule", "2");
const mPP = (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, 1, current_date - 2, -900, 0, 'portee-1') returning id", [IMP4, CPT2, Z, AUTRE])).id;
exige(await classer(lesDeux, mPP, [{ cible: "net", cible_id: await netId(PP), montant: 900 }]), "sortie de 900 pour la matrice des portées");
const deBanque = async (nom, permissions, portee) => {
  const u = await compte(`${nom}@essai.local`, Z);
  await membre(u, AUTRE, (await un("select id from roles where entite_id = $1 and nom = 'Banque'", [AUTRE])).id);
  if (permissions) await membre(u, SECRET, (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, $3, $4) returning id", [SECRET, nom, portee, permissions])).id);
  return u;
};
const LES_DEUX_DROITS = ["dossiers.lire", "partenaires.nets"];
const responsable = async (u, colonne) => { await db.query("update dossiers set responsable_id = $2, cree_par = $3 where id = $1", [D_AUTRE, colonne === "responsable" ? u : editeur, colonne === "createur" ? u : editeur]); };
// Valider : deux propositions, une sur ce service et une sur un service que tout le monde peut noter (dossier de la personne).
const mPP2 = (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte, statut) values ($1, $2, $3, $4, 2, current_date - 2, -900, 0, 'portee-2', 'propose') returning id", [IMP4, CPT2, Z, AUTRE])).id;
const PV = await service("Portée, à valider essai", 900, { dossier: D_AUTRE });
const propose = async (m, resa) => (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, cible_entite_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, $5, 900, 'regle', 'propose') returning lot", [Z, AUTRE, m, await netId(resa), SECRET])).lot;
const lotPV = await propose(mPP2, PV);
const MATRICE = [
  ["aucun rôle", await deBanque("p-aucun", null), null, false],
  ["toute l'entreprise, sans les nets", await deBanque("p-sansnets", ["dossiers.lire"], "toute"), null, false],
  ["toute l'entreprise, sans lire les dossiers", await deBanque("p-sansdossiers", ["partenaires.nets"], "toute"), null, false],
  ["« mes dossiers », dossier d'un autre", await deBanque("p-mes", LES_DEUX_DROITS, "mes_dossiers"), null, false],
  ["« mes dossiers », responsable du dossier", await deBanque("p-resp", LES_DEUX_DROITS, "mes_dossiers"), "responsable", true],
  ["« mes dossiers », créateur du dossier", await deBanque("p-cree", LES_DEUX_DROITS, "mes_dossiers"), "createur", true],
  ["toute l'entreprise, les deux droits", await deBanque("p-tout", LES_DEUX_DROITS, "toute"), null, true],
];
const GESTES = [["rouvrir", "select banque_rouvrir($1)", () => [mPP]], ["annuler le relevé", "select banque_import_annuler($1)", () => [IMP4]], ["remplacer le relevé", "select banque_import_remplacer($1, $2)", () => [IMP4, IMP5]]];
for (const [qui, u, lien, passe] of MATRICE) {
  await responsable(u, lien);
  // Ce que la personne lit elle-même de ce net, par les politiques de la table : la règle des gestes est la même.
  const lit = (await essaie(u, "select id from reservations_nets where reservation_id = $1", [PP])).rows?.length === 1;
  const vus = [];
  for (const [geste, sql, args] of GESTES) {
    await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${u}', true);`);
    let err = null;
    try { await db.query(sql, args()); } catch (e) { err = e.message; }
    if (err) await db.exec("rollback; begin;"); else await db.exec("reset role;");
    const paye = (await net(PP)).net_paye;
    await db.exec("rollback;");
    vus.push(passe ? !err && paye === null : /dont vous ne voyez pas les prix nets/.test(err || "") && paye === 900);
    if (!vus.at(-1)) console.log(`    ${qui}, ${geste} : ${err || "passé"}, ${paye} payés`);
  }
  // Valider la proposition, ou classer la ligne à la main : même règle, la 217 refusant d'abord qui n'a pas « prix nets ».
  for (const [geste, sql, args] of [["valider", "select banque_valider($1)", [[lotPV]]], ["classer", "select banque_classer($1, $2)", [mPP2, [{ cible: "net", cible_id: await netId(PV), montant: 900 }]]]]) {
    await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${u}', true);`);
    let err = null;
    try { await db.query(sql, args); } catch (e) { err = e.message; }
    if (err) await db.exec("rollback; begin;"); else await db.exec("reset role;");
    const paye = (await net(PV)).net_paye;
    await db.exec("rollback;");
    vus.push(passe ? !err && paye === 900 : /n'est pas dans vos dossiers|Service introuvable/.test(err || "") && paye === null);
    if (!vus.at(-1)) console.log(`    ${qui}, ${geste} : ${err || "passé"}, ${paye} payés`);
  }
  ok(vus.every(Boolean) && (passe ? lit : !lit || qui.includes("sans lire les dossiers")), `${qui} : rouvrir, annuler, remplacer, valider et classer ${passe ? "acceptés" : "refusés, aucun paiement ne change"}`);
}
await responsable(editeur, null);
// Validation en lot : la base fait tout ou rien (règle de la 206, inchangée), l'écran reprend alors chaque proposition seule (validerLots).
const limite = MATRICE.find((x) => x[0].includes("dossier d'un autre"))[1];
const D_SIEN = (await un("insert into dossiers (entite_id, ref, client_id, responsable_id) values ($1, 'ESSAI-255-S', $2, $3) returning id", [SECRET, C, limite])).id;
const PS = await service("Portée, le sien essai", 900, { dossier: D_SIEN });
const mPS = (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte, statut) values ($1, $2, $3, $4, 3, current_date - 2, -900, 0, 'portee-3', 'propose') returning id", [IMP4, CPT2, Z, AUTRE])).id;
const lotPS = await propose(mPS, PS);
r = await essaie(limite, "select banque_valider($1)", [[lotPV, lotPS]]);
ok(refuse(r, "n'est pas dans vos dossiers") && (await net(PS)).net_paye === null && (await net(PV)).net_paye === null, "deux propositions validées ensemble, une hors de ses dossiers : la base refuse le lot entier, rien n'est noté");
r = await essaie(limite, "select banque_valider($1)", [[lotPS]]);
ok(r.ok && (await net(PS)).net_paye === 900, `reprise seule, comme le fait l'écran : celle de ses dossiers passe (${r.err || "ok"})`);
r = await essaie(lesDeux, "select banque_import_remplacer($1, $2)", [IMP2, IMP3]);
ok(r.ok && (await net(E1)).net_paye === null && (await statuts()) === "remplace,garde", `avec la lecture des nets : le relevé se remplace, le versement de l'ancien part (${r.err || "ok"})`);

// R465-C06 : une ligne classée sur un relevé qui vient d'être remplacé ne note pas de paiement. L'attente elle-même se prouve à deux connexions.
exige(await essaie(lesDeux, "select banque_import_remplacer($1, $2)", [IMP4, IMP5]), "remplacer le relevé de la matrice");
r = await classer(lesDeux, mPP, [{ cible: "net", cible_id: await netId(PP), montant: 900 }]);
const directe = await db.query("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, 900, 'personne', 'valide')", [Z, AUTRE, mPP, await netId(PP)]).then(() => null, (e) => e.message);
ok(!r.ok && /vient d'être remplacé ou annulé/.test(directe || "") && (await net(PP)).net_paye === null, `relevé remplacé : ni classement ni paiement noté (${directe || "passé"})`);

// ---- Relecture B, cas d'avant la 255 et appels directs -------------------------------------------------------------------------------------------
const B01 = await service("B01 oui sur une grosse sortie essai", 1400);
await payer(editeur, [{ reservation_id: B01, montant: 400 }], await lot(), { date: "current_date - 9" });
const B02 = await service("B02 non avant la 255 essai", 1000);
await payer(editeur, [{ reservation_id: B02, montant: 250 }], await lot(), { date: "current_date - 9" });
const B04 = await service("B04 total de deux sorties essai", 1000);
const rB02 = await sansSuivi(async () => {
  await valider(await proposer(await netId(B01), 1000, 130));
  const x = await proposer(await netId(B02), 350, 131); await valider(x);
  await valider(await proposer(await netId(B04), 200, 132)); await valider(await proposer(await netId(B04), 300, 133));
  return x;
});
await gesteAvant(B01, 600, 2); await gesteAvant(B02, 350, 2); await gesteAvant(B04, 500, 2);
await db.exec(lire(NOTRE));
ok((await net(B01)).net_paye === 1000 && (await attend(B01)).length === 0, "B01 : 400 notés, 1 000 sortis, « Oui, noter les 600 » avant la 255 : 1 000, rien n'est redemandé (avant : 1 400 au second « oui »)");
await rouvrir(rB02);
ok((await net(B02)).net_paye === 250, "B02 : « Non, en plus » avant la 255, sortie rouverte ensuite : 250 (avant : 600)");
await valider(await proposer(await netId(B04), 100, 134, "current_date - 20"));
ok((await net(B04)).net_paye === 600 && (await attend(B04)).length === 0, "B04 : 500 notés d'un geste pour 200 et 300, puis une sortie de 100 plus ancienne : 600 pour 600 sortis (avant : 800)");
const B05 = await service("B05 insertion directe essai", 900);
const copie = (await un("select to_jsonb(n) - 'id' j from reservations_nets n where reservation_id = $1", [B05])).j;
await db.query("delete from reservations_nets where reservation_id = $1", [B05]);
r = await essaie(editeur, "insert into reservations_nets (entite_id, reservation_id, net_prevu, net_paye, paye_le, paye_liens) values ($1, $2, 900, 300, current_date - 3, $3::jsonb)", [copie.entite_id, B05, JSON.stringify([{ rapprochement: "faux", montant: 300, mode: "relie" }])]);
ok(refuse(r, "ne se modifient pas à la main"), "B05 : insérer une ligne avec un faux lien est refusé");
const B06 = await service("B06 annuler le versement de la banque essai", 1000);
const rB06 = await proposer(await netId(B06), 350, 135);
await valider(rB06);
await payer(editeur, [{ reservation_id: B06, montant: 350 }], await lot(), { date: "current_date - 1" });
await annulerVu(editeur, [{ reservation_id: B06, vu: 700, lots: [rB06] }]);
ok((await net(B06)).net_paye === 700 && (await fiche(B06)).liens.join() === "350:ajoute", "B06 : annuler par appel direct le versement que la banque a écrit ne le retire pas, la sortie est toujours là");
r = await essaie(editeur, "update reservations_nets set paye_versements = null where reservation_id = $1", [B06]);
ok(!r.ok && (await net(B06)).paye_versements.length === 2, "B07 : vider les versements sans toucher au net payé est refusé");

// ---- Fiduciaire : aucune facture tant qu'une sortie attend sa réponse (motif « sortie_banque_attend ») ---------------------------------------
const cible = async (resa) => un("select pret, manque from fiduciaire_cible($1)", [resa]);
// Le motif compte seul quand rien d'autre ne retient la facture : le net est soldé (la banque a noté 1 000 sur 1 000) et une autre sortie,
// qui dépasserait le net prévu, attend que le net prévu soit corrigé. Sans la règle, la facture partait avec une marge fausse.
const G1 = await service("Sortie en attente fiduciaire essai", 1000);
await valider(await proposer(await netId(G1), 1000, 69, "current_date - 9"));
ok((await net(G1)).net_paye === 1000 && !(await cible(G1)).manque.some((x) => x.startsWith("prestataire") || x === "sortie_banque_attend"), "net soldé par une sortie de 1 000, rien d'autre : aucun motif côté prestataire");
const rG1 = await proposer(await netId(G1), 400, 70);
await valider(rG1);
let c = await cible(G1);
ok((await net(G1)).net_paye === 1000 && (await attend(G1)).join() === "400" && c.pret === false && c.manque.includes("sortie_banque_attend") && !c.manque.includes("prestataire_partiel"), "une seconde sortie de 400 validée, au-delà du net prévu : elle attend, et le Fiduciaire refuse de facturer (avant : prêt, avec une marge calculée sur 1 000 alors que 1 400 sont sortis)");
ok((await essaie(editeur, "update reservations_nets set net_prevu = 1400 where reservation_id = $1", [G1])).ok && (await trancher(editeur, G1, false)).ok && (await net(G1)).net_paye === 1400 && !(await cible(G1)).manque.includes("sortie_banque_attend"), "net prévu corrigé à 1 400, la sortie notée : le motif part");
await rouvrir(rG1); await db.query("update reservations_nets set net_prevu = 1000 where reservation_id = $1", [G1]); await valider(rG1);
ok((await cible(G1)).manque.includes("sortie_banque_attend"), "sortie rouverte puis validée de nouveau sur un net prévu de 1 000 : le motif revient");
await rouvrir(rG1);
ok(!(await cible(G1)).manque.includes("sortie_banque_attend"), "sortie rouverte : plus rien n'attend, le motif part");
c = await cible(Q11);
ok(c.manque.includes("prestataire_non_paye") && c.manque.includes("sortie_banque_attend"), "net sans net prévu, deux sorties en attente : « pas encore payé » et « une sortie attend », les deux se disent");
ok(!(await cible(B1)).manque.includes("sortie_banque_attend") && !(await cible(F2)).manque.includes("sortie_banque_attend"), "service sans sortie, et service dont les sorties sont toutes notées : pas de motif");
const sp = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente, paye_sur_place) values ($1, $2, $3, 'Sur place fiduciaire essai', current_date - 5, 'confirme', 1000, true) returning id", [SECRET, D, P])).id;
ok(!(await cible(sp)).manque.includes("sortie_banque_attend"), "service payé sur place (commission) : la règle ne s'applique pas");
ok((await un("select has_function_privilege('authenticated', 'nets_sortie_attend(uuid)', 'execute') a, has_function_privilege('anon', 'nets_sortie_attend(uuid)', 'execute') b")).a === false, "nets_sortie_attend est fermée aux connectés : seule fiduciaire_cible l'appelle");
// Jusqu'à la facture, client soldé (constat R446-06) : mêmes résultats avec la 222 (PR 446) jouée avant la 255, ou sans elle.
const factureDe = async (titre, gestes) => {
  const d = (await un("insert into dossiers (entite_id, ref, client_id) select entite_id, $2, client_id from dossiers where id = $1 returning id", [D, `ESSAI-255-F${gestes.rang}`])).id;
  await db.query("insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ($1, $2, 'facture', current_date - 30, $3::jsonb)", [SECRET, d, JSON.stringify({ devise: "THB", lignes: [{ id: "l1", kind: "ligne", libelle: "x", unite: 3000, qte: 1 }] })]);
  await db.query("insert into paiements (entite_id, dossier_id, date, montant) values ($1, $2, current_date - 20, 3000)", [SECRET, d]);
  const s = await service(titre, 2500, { dossier: d });
  await db.query("update reservations set montant_vente = 3000 where id = $1", [s]);
  await payer(editeur, [{ reservation_id: s, montant: 1000 }], await lot(), { date: "current_date - 9" });
  const rap = await proposer(await netId(s), 1500, gestes.rang, "current_date - 4");
  await valider(rap);
  return { s, rap, lire: async () => { const x = await un("select pret, manque, cible::float8 cible, date_cible::text le from fiduciaire_cible($1)", [s]); return `${x.pret}|${x.cible}|${x.le || ""}|${[...x.manque].sort().join()}`; } };
};
const H1 = await factureDe("Facture en plus essai", { rang: 140 });
ok((await H1.lire()) === "false|0||prestataire_partiel,sortie_banque_attend", `1 000 notés sur 2 500, 1 500 sortis, sans réponse : aucune facture (${await H1.lire()})`);
await trancher(editeur, H1.s, false);
ok((await H1.lire()) === `true|500|${await jourMoins(4)}|`, `« en plus » : 500 à facturer, datés du jour de la sortie (${await H1.lire()})`);
await rouvrir(H1.rap);
ok((await H1.lire()) === "false|0||prestataire_partiel", `sortie rouverte : plus de facture (${await H1.lire()})`);
const H2 = await factureDe("Facture même argent essai", { rang: 141 });
await trancher(editeur, H2.s, true);
ok((await net(H2.s)).net_paye === 1500 && (await H2.lire()) === "false|0||prestataire_partiel", `« le même argent » : 1 500 payés sur 2 500, le service reste payé en partie, aucune facture (${await H2.lire()})`);

// Le contrôle demandé par l'orchestration : sur la base d'aujourd'hui, toutes migrations jouées, fiduciaire_cible porte les deux règles.
// Une migration suivante qui la réécrit en entier sans elles fait échouer ici.
const corpsCible = async () => (await un("select prosrc from pg_proc where proname = 'fiduciaire_cible'")).prosrc;
ok(/'prestataire_partiel'/.test(await corpsCible()) && /nets_sortie_attend\(n\.id\)/.test(await corpsCible()) && /'sortie_banque_attend'/.test(await corpsCible()), "base d'aujourd'hui : fiduciaire_cible porte « payé en partie » et « sortie en attente » (aucune migration suivante ne les a effacées)");

// ---- Module Banque retiré, ou migration 236 retirée sans le retour de la 255 : rien ne casse ------------------------------------------------
await db.exec("begin; alter table banque_rapprochements rename to banque_rapprochements_absente;");
const sansBanque = await essaie(editeur, "select (select count(*)::int from nets_sorties_a_trancher($1)) n", [Q4]);
const cibleSansBanque = await db.query("select manque from fiduciaire_cible($1)", [Q4]).then((x) => x.rows[0], (e) => ({ err: e.message }));
await db.exec("rollback;");
ok(sansBanque.ok && sansBanque.rows[0].n === 0 && cibleSansBanque.manque && !cibleSansBanque.manque.includes("sortie_banque_attend"), `table des rapprochements absente : aucune sortie en attente, fiduciaire_cible répond toujours (${sansBanque.err || cibleSansBanque.err || "ok"})`);
const rH = await proposer(await netId(G1), 100, 71);
await db.exec("begin; drop function nets_versements(reservations_nets);");
let sans236 = null;
try { await valider(rH); await rouvrir(rH); await db.query("delete from banque_rapprochements where id = $1", [rH]); } catch (e) { sans236 = e.message; }
await db.exec("rollback;");
ok(sans236 === null, `la 236 retirée sans le retour de la 255 (ordre des retours non tenu) : valider, rouvrir et supprimer dans Banque passent, le suivi se tait (${sans236 || "ok"})`);
await db.query("delete from banque_rapprochements where id = $1", [rH]);

// ---- Ordre : la 255 s'arrête sans la 217, la 222 ou la 236, et ne laisse rien -----------------------------------------------------------------
for (const [manque, motif, quoi] of [[M236, /jouer d'abord la migration 236/, "236"], [M217, /jouer d'abord les migrations de la Banque, jusqu'à la 217/, "217"], ["migration-222-fiduciaire-commission-partielle.sql", /jouer d'abord la migration 222/, "222"]]) {
  const vierge = new PGlite();
  await vierge.exec(harnais);
  await vierge.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of AVANT.filter((x) => x !== manque)) await vierge.exec(lire(f));
  let refus = null;
  try { await vierge.exec(lire(NOTRE)); } catch (e) { refus = e.message; await vierge.exec("rollback"); }
  ok(motif.test(refus || ""), `la 255 refuse de passer sans la ${quoi} (${refus || "passée"})`);
  ok(!(await vierge.query("select 1 from information_schema.columns where table_name = 'reservations_nets' and column_name = 'paye_liens'")).rows.length && !(await vierge.query("select 1 from pg_proc where proname in ('nets_trancher_sorties', 'nets_suivre_rapprochement')")).rows.length, `et ne laisse rien derrière elle (sans la ${quoi})`);
  await vierge.close();
}

// ---- Retour sur la base d'aujourd'hui, avec des versements notés par la Banque ; fiduciaire_cible changée par une autre migration --------------
const avant = await un("select count(*)::int n, coalesce(sum(net_paye), 0)::float8 s from reservations_nets");
const enAttenteAvant = (await attend(Q4)).join();
horsEtatFinal("retour arrière et rejeu de la migration 255 sur la base d'aujourd'hui, fiduciaire_cible changée par une autre migration", 4);
await db.exec(lire(RETOUR)); await db.exec(lire(RETOUR));
const apresRetour = await un("select count(*)::int n, coalesce(sum(net_paye), 0)::float8 s, (select count(*)::int from pg_proc where proname in ('nets_libre', 'nets_sorties_libres', 'nets_sorties_a_trancher', 'nets_trancher_sorties', 'nets_noter_rapprochement', 'nets_retirer_rapprochement', 'nets_suivre_rapprochement', 'nets_sortie_attend', 'nets_garde_liens', 'nets_calcul', 'nets_liens', 'nets_recalculer', 'nets_libre_service')) f, (select count(*)::int from pg_proc where proname in ('nets_payer', 'nets_annuler_paiement', 'nets_versements', 'nets_garde_rapprochement', 'nets_garde_suppression')) f236, (select count(*)::int from information_schema.columns where table_name = 'reservations_nets' and column_name = 'paye_liens') c, (select count(*)::int from pg_trigger where tgname in ('suivre_net', 'garde_liens', 'zz_recalculer_liens')) t from reservations_nets");
ok(apresRetour.n === avant.n && apresRetour.s === avant.s && apresRetour.f === 0 && apresRetour.c === 0 && apresRetour.t === 0 && apresRetour.f236 === 5, "retour rejoué deux fois : fonctions, déclencheur et colonne de la 255 retirés, celles de la 236 en place, aucun net payé ne bouge (les versements notés par la Banque restent)");
ok(/'prestataire_partiel'/.test(await corpsCible()) && !/sortie_banque_attend|nets_sortie_attend/.test(await corpsCible()), "après le retour : fiduciaire_cible n'a plus la règle de la 255 et garde celle de la 222");
ok((await payer(editeur, [{ reservation_id: Q4, montant: 1 }], await lot())).ok, "après le retour : nets_payer de la 236 paie de nouveau sans le refus « une sortie attend » (400 notés, une sortie de 420 validée)");
const sommeRetour = (await un("select coalesce(sum(net_paye), 0)::float8 s from reservations_nets")).s;
// R404-23 : une autre migration a changé fiduciaire_cible entre-temps (la 222 y date la commission partielle). Simulée ici par une ligne
// de plus dans la fonction : la 255 insère sa règle sans effacer cette ligne, et son retour ne retire qu'elle.
const marquer = (sens) => db.exec(`do $m$ declare d text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure); begin execute replace(d, ${sens ? "'  remise := 0;', '  remise := 0; -- règle d''une autre migration (essai)'" : "'  remise := 0; -- règle d''une autre migration (essai)', '  remise := 0;'"}); end $m$;`);
await marquer(true);
await db.exec(lire(NOTRE));
ok(/autre migration \(essai\)/.test(await corpsCible()) && /prestataire_partiel/.test(await corpsCible()) && /sortie_banque_attend/.test(await corpsCible()), "fonction déjà changée par une autre migration : la 255 y insère sa règle et garde l'autre (avant : effacée)");
await db.exec(lire(RETOUR));
ok(/autre migration \(essai\)/.test(await corpsCible()) && /'prestataire_partiel'/.test(await corpsCible()) && !/sortie_banque_attend/.test(await corpsCible()), "retour de la 255 : sa règle part, celle de l'autre migration reste (avant : la version de la 36 revenait)");
await marquer(false);
await db.exec(lire(NOTRE)); await db.exec(lire(NOTRE));
// Rejouée après son retour, la reprise retrouve les versements que la Banque avait notés : même montant, même date, ils sont reliés.
const apresRejeu = await un("select coalesce(sum(net_paye), 0)::float8 s from reservations_nets");
ok(apresRejeu.s === sommeRetour && (await attend(Q4)).join() === enAttenteAvant, "255 rejouée après son retour : aucun net payé ne bouge, les versements notés par la Banque sont reliés à leur sortie, ce qui attendait attend toujours");
ok(/prestataire_partiel/.test(await corpsCible()) && /sortie_banque_attend/.test(await corpsCible()) && (await un("select count(*)::int n from pg_trigger where tgname = 'suivre_net'")).n === 1, "et la migration rejouée remet les deux règles et le déclencheur");

console.log(echecs ? `\n${echecs} échec(s).` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
