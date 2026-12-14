// Vérifie la migration 330 (Prix du site) sur un Postgres en mémoire : droits par rôle et par entreprise, étanchéité entre organisations,
// brouillon partagé et refus quand un collègue a changé un choix, publication en une fois (tarif relu par la base, montants refusés, double
// clic), build hook (secret absent, mal formé, panne, refus de Netlify, relance), retour à une publication précédente, ce que lit le public,
// rejeu et retour en arrière. Données inventées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-prix-du-site.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, avecRejeu, autour, retoursApres, horsEtatFinal, exige, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const migrations = migrationsDuDepot();
const M = migrations.find((f) => f.startsWith("migration-330-"));
ok(!!M, "la migration 330 est jouée avec les autres, dans l'ordre");

// pg_net imité : chaque appel est noté, une adresse « panne » lève, les réponses se posent à la main.
const NET = `
create schema net;
create table net.appels (id bigserial primary key, url text, params jsonb);
create table net._http_response (id bigint, status_code integer);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$ declare i bigint; begin if url like '%Panne%' then raise exception 'réseau coupé'; end if; insert into net.appels (url, params) values (url, params) returning id into i; return i; end $$;
`;
const db = new PGlite();
await db.exec(HARNAIS_SUPABASE + NET);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avecRejeu(migrations, M)) await db.exec(lire(f));
ok(true, "la migration se rejoue sans erreur");

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const un = async (sql, p = []) => (await q(sql, p))[0];
const essaie = async (role, userId, sql, params = []) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, v: r.rows[0] && Object.values(r.rows[0])[0] }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};

const ent = {};
for (const s of ["ztp", "secret", "taxi"]) ent[s] = (await un("select id from entites where slug = $1", [s])).id;
const site = (await un("select site_id, liste_url from prix_sites")) || {};
ok(site.liste_url === "https://secrettravelandtour.com/prix-site.json" && (await q("select 1 from prix_sites")).length === 1, "un seul site configuré, avec l'adresse de sa liste");
ok((await q("select slug from entites where prix_du_site order by slug")).map((x) => x.slug).join(",") === "secret,taxi", "Secret et Taxi voient l'écran, jamais Zwald");
const S = site.site_id;

// ---------- Les personnes ----------
const U = {};
const ORG = "00000000-0000-0000-0000-00000000a000";
const AUTRE = "00000000-0000-0000-0000-00000000b000";
await db.exec(`insert into organisations (id, nom) values ('${AUTRE}', 'Autre agence')`);
for (const k of ["admin1", "admin2", "root", "secretSeul", "editrice", "fiduciaire", "ztp", "ailleurs"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
await db.exec(`update profils set organisation_id = '${ORG}', nom = split_part(email, '@', 1) where user_id <> '${U.ailleurs}'`);
await db.exec(`update profils set super_admin = true where user_id = '${U.root}'`);
await db.exec(`insert into roles (entite_id, nom, portee, permissions) values ('${ent.secret}', 'Fiduciaire', 'toute', array['clients.lire','dossiers.lire','dossiers.ecrire','partenaires.lire','fiduciaire.preparer'])`);
const membre = (u, s, role) => db.exec(`insert into membres values ('${U[u]}', '${ent[s]}', (select id from roles where entite_id = '${ent[s]}' and nom = '${role}'))`);
for (const u of ["admin1", "admin2"]) { await membre(u, "secret", "Administrateur"); await membre(u, "taxi", "Administrateur"); }
await membre("secretSeul", "secret", "Administrateur");
await membre("editrice", "secret", "Éditeur"); await membre("editrice", "taxi", "Éditeur");
await membre("fiduciaire", "secret", "Fiduciaire"); await membre("fiduciaire", "taxi", "Éditeur");
await membre("ztp", "ztp", "Administrateur");
// Une autre agence avec le même nom d'entreprise, un site à elle et un administrateur.
await db.exec(`update profils set organisation_id = '${AUTRE}', super_admin = true where user_id = '${U.ailleurs}'`);
const eAutre = (await un(`insert into entites (slug, nom, organisation_id, publie_site) values ('secret', 'Secret ailleurs', '${AUTRE}', true) returning id`)).id;
await db.exec(`insert into sites (organisation_id, nom, origines, marques) values ('${AUTRE}', 'Ailleurs', array['https://exemple.com'], array['secret'])`);

// ---------- Les tarifs ----------
const tarif = async (e, libelle, prix, actif = true) =>
  (await un("insert into prestations (entite_id, famille, libelle, prix_vente, unite, actif) values ($1, 'excursion', $2, $3, 'pp', $4) returning id", [e, libelle, prix, actif])).id;
const T = {
  adulte: await tarif(ent.secret, "Sortie test adulte", 1000),
  enfant: await tarif(ent.secret, "Sortie test enfant", 700),
  inactif: await tarif(ent.secret, "Ancienne sortie", 500, false),
  sansPrix: await tarif(ent.secret, "Sortie sans prix", null),
  centimes: await tarif(ent.secret, "Sortie à centimes", 99.5),
  taxi: await tarif(ent.taxi, "Course test", 2300),
  ztp: await tarif(ent.ztp, "Formule Zwald", 1500),
  ailleurs: await tarif(eAutre, "Sortie ailleurs", 1000),
};
await db.exec(`insert into prestations_nets (entite_id, prestation_id, net) values ('${ent.secret}', '${T.adulte}', 777.77)`);
const K = { adulte: "ile-test|Join-in|Adult", enfant: "ile-test|Join-in|Child, 4 to 11", taxi: "taxi|aeroport-test|from", autre: "ile-test|Private|Boat" };

// ---------- Droits ----------
const ouvrir = async (u) => {
  const r = await essaie("authenticated", U[u], "select prix_site_ouvrir()");
  return r.ok ? r.v : { erreur: r.err };
};
const poser = (u, gestes, s = S) => essaie("authenticated", U[u], "select prix_site_ecrire($1, $2::jsonb)", [s, JSON.stringify(gestes)]);
const reecrire = (u, phrases) => essaie("authenticated", U[u], "select prix_site_reecrire($1, $2::jsonb)", [S, JSON.stringify(phrases)]);
let demandes = 0;
const demande = () => `11111111-0000-4000-8000-${String(++demandes).padStart(12, "0")}`;
const publier = (u, etat, { phrases = [], d = demande(), s = S } = {}) =>
  essaie("authenticated", U[u], "select prix_site_publier($1, $2, $3, $4, $5)", [s, etat.rev, etat.publication ? etat.publication.id : null, d, phrases]);
const publies = async () => (await essaie("anon", null, "select prix_site_publies()")).v;
const appels = async () => Number((await un("select count(*) n from net.appels")).n);
const version = (etat, cle) => (etat.choix.find((c) => c.cle === cle) || {}).version || 0;

ok(JSON.stringify(await publies()) === JSON.stringify({ version: 1, lignes: {}, phrases: {}, publication: null }) || ((await publies()).publication === null && Object.keys((await publies()).lignes).length === 0), "jamais publié : le public reçoit une publication vide");
for (const t of ["prix_sites", "prix_site_choix", "prix_site_phrases", "prix_site_publications"]) {
  ok((await essaie("anon", null, `select 1 from ${t}`)).ok === false && (await essaie("authenticated", U.admin1, `select 1 from ${t}`)).ok === false, `${t} : ni le public ni une administratrice ne lisent la table`);
}
ok((await essaie("anon", null, "select prix_site_ouvrir()")).ok === false, "anon n'ouvre pas l'écran");
for (const [u, quoi] of [["secretSeul", "administratrice de Secret seulement"], ["editrice", "éditrice (sans « Modifier les réglages »)"], ["fiduciaire", "rôle qui prépare la fiduciaire"], ["ztp", "administratrice de Zwald"], ["ailleurs", "autre agence"]]) {
  ok((await ouvrir(u)) === null, `${quoi} : aucun site à régler`);
  const r = await poser(u, [{ cle: K.adulte, lu: 0, mode: "masque" }]);
  ok(!r.ok && r.code === "42501", `${quoi} : écriture refusée (${r.err})`);
}
ok((await essaie("authenticated", U.admin1, "select prix_site_gere($1)", [S])).ok === false && (await essaie("authenticated", U.admin1, "select prix_site_lancer(gen_random_uuid())")).ok === false, "les fonctions internes ne s'appellent pas par l'API");
let e = await ouvrir("admin1");
ok(e && e.site === S && e.rev === 0 && e.publication === null && e.entites.length === 2 && e.choix.length === 0 && e.branche === false, "l'administratrice des deux entreprises ouvre le site, brouillon vide, build non branché");
ok((await ouvrir("root")).site === S, "l'administratrice générale aussi");

// ---------- Choisir : la base relit le tarif ----------
let r = await poser("admin1", [{ cle: K.adulte, lu: 0, mode: "gestion", prestation: T.adulte, attendu: 1000, montant: 1 }]);
ok(r.ok && r.v.rev === 1 && r.v.rev_avant === 0, `choisir « Gestion » (${r.err || ""})`);
e = r.v;
ok(e.choix[0].montant === 1000 && e.choix[0].vu_gestion === 1000 && e.choix[0].par === "admin1" && e.choix[0].a_moi === true, "le montant vient du tarif, pas de l'écran, « modifié par » est noté");
const refus = async (geste, motif, msg) => {
  const x = await poser("admin1", [{ cle: "ile-test|Refus|Adult", lu: 0, ...geste }]);
  ok(!x.ok && x.err.includes(motif), `${msg} (${x.err || "accepté"})`);
};
await refus({ mode: "gestion", prestation: T.adulte, attendu: 900 }, "tarif_bouge", "tarif différent de ce que l'écran montrait");
await refus({ mode: "gestion", prestation: T.adulte }, "tarif_bouge", "sans le prix vu : refusé");
await refus({ mode: "gestion", prestation: T.inactif, attendu: 500 }, "tarif_inactif", "tarif désactivé");
await refus({ mode: "gestion", prestation: T.sansPrix, attendu: null }, "tarif_sans_prix", "tarif sans prix");
await refus({ mode: "gestion", prestation: T.centimes, attendu: 99.5 }, "tarif_centimes", "tarif à centimes : le site ne montre que des entiers");
await refus({ mode: "gestion", prestation: T.ztp, attendu: 1500 }, "tarif_absent", "tarif de Zwald : pas une entreprise du site");
await refus({ mode: "gestion", prestation: T.ailleurs, attendu: 1000 }, "tarif_absent", "tarif d'une autre organisation");
await refus({ mode: "gestion", attendu: 1000 }, "tarif_absent", "ligne sans tarif");
for (const m of [0, -5, 12.5, "1000", null, 10000001]) await refus({ mode: "autre", montant: m }, "montant", `montant ${JSON.stringify(m)} refusé`);
await refus({ mode: "gratuit" }, "demande", "mode inconnu");
r = await poser("admin1", [{ cle: "sans-barre", lu: 0, mode: "masque" }]);
ok(!r.ok && r.err.includes("demande"), "clé mal formée refusée");
r = await poser("admin1", [{ cle: K.autre, lu: 0, mode: "autre", montant: 6500 }, { cle: "ile-test|Refus|Adult", lu: 0, mode: "autre", montant: -1 }]);
ok(!r.ok && !(await ouvrir("admin1")).choix.some((c) => c.cle === K.autre), "un seul refus dans un envoi : rien n'est écrit");

// ---------- Brouillon partagé et collègue ----------
e = (await poser("admin1", [{ cle: K.enfant, lu: 0, mode: "autre", montant: 650, prestation: T.enfant }, { cle: K.taxi, lu: 0, mode: "autre", montant: 2500, about: true, prestation: T.taxi }])).v;
const vuParAdmin2 = await ouvrir("admin2");
ok(vuParAdmin2.choix.length === 3 && vuParAdmin2.choix.every((c) => c.par === "admin1" && c.a_moi === false), "l'autre administratrice voit le même brouillon, « modifié par » admin1");
r = await poser("admin2", [{ cle: K.enfant, lu: version(vuParAdmin2, K.enfant), mode: "demande" }]);
ok(r.ok, "l'autre administratrice change une ligne");
r = await poser("admin1", [{ cle: K.enfant, lu: version(e, K.enfant), mode: "autre", montant: 700 }]);
ok(!r.ok && r.err.includes("prix_site:collegue"), "la première, qui n'a pas vu ce changement, est refusée avec la raison");
r = await poser("admin1", [{ cle: K.adulte, lu: version(e, K.adulte), mode: "gestion", prestation: T.adulte, attendu: 1000 }]);
ok(r.ok && r.v.rev_avant !== e.rev, "une autre ligne passe, et la réponse dit qu'un collègue est passé entre-temps");
e = r.v;
ok(e.choix.find((c) => c.cle === K.enfant).par === "admin2" && e.choix.find((c) => c.cle === K.enfant).montant === null, "sur demande : aucun montant gardé");
r = await publier("admin1", vuParAdmin2);
ok(!r.ok && r.err.includes("collegue"), "publier un état dépassé est refusé");

// ---------- Phrases ----------
const P1 = { id: "ile-test#seo.metaDescription", source: "Island trip. From 700 THB." };
r = await reecrire("admin1", [{ ...P1, texte: "Island trip, price on request.", lu: 0 }]);
ok(r.ok && r.v.phrases.length === 1 && r.v.phrases[0].par === "admin1", `phrase réécrite (${r.err || ""})`);
e = r.v;
ok(!(await reecrire("admin2", [{ ...P1, texte: "Autre", lu: 0 }])).ok, "phrase déjà réécrite par un collègue : refusée sans la bonne version");
r = await reecrire("admin1", [{ id: "x#lead", source: "Même texte.", texte: "Même texte.", lu: 0 }]);
ok(r.ok && r.v.phrases.length === 1, "un texte identique à l'original n'est pas une réécriture");
const trop = await reecrire("admin1", [{ id: "y#lead", source: "From 700 THB.", texte: "x".repeat(1001), lu: 0 }]);
ok(!trop.ok && trop.err.includes("phrase_longue"), "au-delà de 1 000 caractères : refusée (le site l'écarterait)");
e = r.v;

// ---------- Publier ----------
r = await publier("admin1", e, { phrases: [P1.id, "absente#lead"] });
ok(!r.ok && r.err.includes("prix_site:phrase:absente#lead"), "une phrase à réécrire non réécrite bloque la publication");
ok((await publies()).publication === null && (await appels()) === 0, "rien n'est parti");
const D1 = demande();
r = await publier("admin1", e, { phrases: [P1.id], d: D1 });
ok(r.ok && r.v.publication && r.v.publication.build === "non_branche" && (await appels()) === 0, `publication enregistrée, build non branché sans secret (${r.err || ""})`);
const pub1 = r.v;
ok(pub1.publication.par === "admin1" && pub1.historique.length === 1 && pub1.historique[0].changements.length === 4, "historique : qui, quand, quoi (3 lignes et une phrase)");
r = await publier("admin1", e, { phrases: [P1.id], d: D1 });
ok(r.ok && r.v.publication.id === pub1.publication.id && r.v.historique.length === 1, "double clic : la même publication, pas une seconde");
r = await publier("admin2", e, { phrases: [P1.id] });
ok(!r.ok && r.err.includes("collegue"), "un second « Publier » sur le même état est refusé");
let pu = await publies();
ok(pu.version === 1 && pu.publication === pub1.publication.id && JSON.stringify(Object.keys(pu).sort()) === JSON.stringify(["lignes", "phrases", "publication", "publie_le", "version"]), "le public reçoit la version, la publication, les lignes et les phrases");
ok(Object.values(pu.lignes).every((l) => Object.keys(l).sort().join() === "about,mode,montant"), "chaque ligne publique : mode, montant, about, rien d'autre");
ok(pu.lignes[K.adulte].montant === 1000 && pu.lignes[K.adulte].mode === "gestion" && pu.lignes[K.enfant].mode === "demande" && pu.lignes[K.enfant].montant === null && pu.lignes[K.taxi].about === true, "montants figés à la publication");
ok(pu.phrases[P1.id].texte === "Island trip, price on request." && pu.phrases[P1.id].source === P1.source, "la phrase part avec son texte d'origine");
const brut = JSON.stringify(pu);
ok(![...Object.values(T), "777", "admin1", "prestation", "vu_gestion", "Sortie test"].some((x) => brut.includes(x)), "aucun tarif, net, nom ni identifiant dans ce que lit le public");
r = await publier("admin1", await ouvrir("admin1"), { phrases: [P1.id] });
ok(!r.ok && r.err.includes("rien"), "rien de changé : pas de publication");

// ---------- Un prix changé dans Gestion ne part jamais seul ----------
await db.exec(`update prestations set prix_vente = 1100 where id = '${T.adulte}'`);
ok((await publies()).lignes[K.adulte].montant === 1000, "le tarif change : le public ne bouge pas");
e = (await poser("admin1", [{ cle: K.autre, lu: 0, mode: "autre", montant: 6500 }])).v;
r = await publier("admin1", e, { phrases: [P1.id] });
ok(r.ok && (await publies()).lignes[K.adulte].montant === 1000, "publier autre chose : la ligne « Gestion » déjà publiée garde son montant");
e = r.v;
e = (await poser("admin1", [{ cle: K.adulte, lu: version(e, K.adulte), mode: "gestion", prestation: T.adulte, attendu: 1100 }])).v;
await db.exec(`update prestations set prix_vente = 1200 where id = '${T.adulte}'`);
r = await publier("admin1", e, { phrases: [P1.id] });
ok(!r.ok && r.err.includes("tarif_bouge:" + K.adulte), "le tarif a bougé entre le choix et « Publier » : refusé avec la ligne");
await db.exec(`update prestations set actif = false, prix_vente = 1100 where id = '${T.adulte}'`);
r = await publier("admin1", e, { phrases: [P1.id] });
ok(!r.ok && r.err.includes("tarif_inactif"), "le tarif désactivé entre-temps : refusé");
await db.exec(`update prestations set actif = true where id = '${T.adulte}'`);

// ---------- Le build hook ----------
await db.exec("select vault.create_secret('https://exemple.com/pas-un-hook', 'netlify_build_hook_stt')");
ok((await ouvrir("admin1")).branche === false, "secret mal formé : construction non branchée");
await db.exec("update vault.secrets set secret = 'https://api.netlify.com/build_hooks/abc123' where name = 'netlify_build_hook_stt'");
ok((await ouvrir("admin1")).branche === true, "secret bien formé : branché, sa valeur n'est pas rendue");
r = await publier("admin1", e, { phrases: [P1.id] });
ok(r.ok && r.v.publication.build === "demande" && (await appels()) === 1, `une publication, un appel au build hook (${r.err || ""})`);
ok((await un("select url, params from net.appels")).url === "https://api.netlify.com/build_hooks/abc123", "l'adresse vient du coffre");
ok(!JSON.stringify(r.v).includes("build_hooks"), "l'adresse du hook ne sort jamais");
ok((await publies()).lignes[K.adulte].montant === 1100, "le nouveau montant est public");
e = r.v;
r = await essaie("authenticated", U.admin1, "select prix_site_reconstruire($1)", [S]);
ok(!r.ok && r.err.includes("trop_tot"), "relancer tout de suite : refusé");
await db.exec(`insert into net._http_response values ((select max(id) from net.appels), 500)`);
ok((await ouvrir("admin1")).publication.build === "refuse", "Netlify répond 500 : l'écran le sait");
await db.exec("update prix_site_publications set demande_le = now() - interval '11 minutes'");
r = await essaie("authenticated", U.admin1, "select prix_site_reconstruire($1)", [S]);
ok(r.ok && (await appels()) === 2 && r.v.publication.id === e.publication.id, "relancer plus tard : un appel, la même publication");
ok(!(await essaie("authenticated", U.editrice, "select prix_site_reconstruire($1)", [S])).ok, "relancer demande les mêmes droits");
await db.exec("update vault.secrets set secret = 'https://api.netlify.com/build_hooks/Panne' where name = 'netlify_build_hook_stt'");
e = (await poser("admin1", [{ cle: K.autre, lu: version(await ouvrir("admin1"), K.autre), mode: "autre", montant: 7000 }])).v;
r = await publier("admin1", e, { phrases: [P1.id] });
ok(r.ok && r.v.publication.build === "echec" && (await publies()).lignes[K.autre].montant === 7000, "pg_net en panne : la publication est gardée, l'écran dit l'échec");

// ---------- Revenir ----------
e = r.v;
const premiere = pub1.publication.id;
r = await essaie("authenticated", U.admin1, "select prix_site_revenir($1, $2, $3)", [S, premiere, e.rev - 1]);
ok(!r.ok && r.err.includes("collegue"), "revenir sur un état dépassé : refusé");
r = await essaie("authenticated", U.admin1, "select prix_site_revenir($1, $2, $3)", [S, premiere, e.rev]);
ok(r.ok, `revenir à la première publication (${r.err || ""})`);
e = r.v;
const adulte = e.choix.find((c) => c.cle === K.adulte);
ok(adulte.mode === "autre" && adulte.montant === 1000 && e.choix.length === 3 && e.phrases.length === 1, "elle redevient le brouillon ; le tarif a bougé, le montant d'alors est repris tel quel");
ok((await publies()).lignes[K.adulte].montant === 1100, "rien n'est public tant qu'on n'a pas publié");
ok(Number(adulte.vu_gestion) === 1000, "« vu » reste celui de la publication : le tarif monté depuis se signale encore (E-09)");
r = await publier("admin1", e, { phrases: [P1.id] });
ok(r.ok && (await publies()).lignes[K.adulte].montant === 1000 && !(K.autre in (await publies()).lignes), "publiée : les montants d'avant reviennent, la ligne ajoutée depuis reprend les fichiers");
e = r.v;
r = await essaie("authenticated", U.admin1, "select prix_site_revenir($1, null, $2)", [S, e.rev]);
r = r.ok ? await publier("admin1", r.v) : r;
ok(r.ok && Object.keys((await publies()).lignes).length === 0 && (await publies()).publication !== null, "revenir aux prix des fichiers : publication sans ligne");
e = r.v;
r = await essaie("authenticated", U.admin1, "select prix_site_revenir($1, gen_random_uuid(), $2)", [S, e.rev]);
ok(!r.ok && r.err.includes("publication"), "publication inconnue : refusée");

// ---------- Annuler et oublier ----------
e = (await poser("admin1", [{ cle: K.adulte, lu: 0, mode: "masque", prestation: T.adulte }])).v;
r = await poser("admin1", [{ cle: K.adulte, lu: version(e, K.adulte), geste: "annuler" }]);
ok(r.ok && !r.v.choix.some((c) => c.cle === K.adulte), "annuler une ligne jamais publiée : plus de choix");
e = (await publier("admin1", (await poser("admin1", [{ cle: K.taxi, lu: 0, mode: "autre", montant: 2600, about: true }])).v)).v;
e = (await poser("admin1", [{ cle: K.taxi, lu: version(e, K.taxi), mode: "masque" }])).v;
r = await poser("admin1", [{ cle: K.taxi, lu: version(e, K.taxi), geste: "annuler" }]);
const t = r.v.choix.find((c) => c.cle === K.taxi);
ok(r.ok && t.montant === 2600 && t.about === true, "annuler : le choix publié revient, avec son « About »");
r = await poser("admin1", [{ cle: K.taxi, lu: t.version, geste: "oublier" }]);
ok(r.ok && !r.v.choix.length, "oublier une ligne disparue");

// ---------- Étanchéité ----------
ok((await essaie("authenticated", U.ailleurs, "select prix_site_publies()")).v === null && (await essaie("authenticated", U.ailleurs, "select prix_site_publies($1)", [S])).v === null, "connectée à une autre agence, prix_site_publies() ne rend rien du site d'ici");
const autreSite = (await un(`select id from sites where organisation_id = '${AUTRE}'`)).id;
ok(!(await poser("admin1", [{ cle: K.adulte, lu: 0, mode: "masque" }], autreSite)).ok, "une administratrice d'ici n'écrit pas sur le site d'une autre agence");
await db.exec(`insert into prix_sites (site_id, organisation_id, liste_url) values ('${autreSite}', '${AUTRE}', 'https://exemple.com/prix-site.json'); update entites set prix_du_site = true where id = '${eAutre}'`);
const chez = await ouvrir("ailleurs");
ok(chez && chez.site === autreSite && chez.choix.length === 0 && chez.historique.length === 0, "l'autre agence, une fois configurée, ne voit que son site");
const chezR = await essaie("authenticated", U.ailleurs, "select prix_site_revenir($1, $2, $3)", [autreSite, premiere, chez.rev]);
ok(!chezR.ok && chezR.err.includes("publication"), "elle ne reprend pas une publication d'ici");
ok(!(await essaie("authenticated", U.ailleurs, "select prix_site_publier($1, $2, null, gen_random_uuid(), '{}')", [S, 0])).ok, "ni ne publie ici");
ok((await essaie("authenticated", U.ailleurs, "select prix_site_publies()")).v.lignes && (await ouvrir("admin1")).site === S, "chacune garde le sien");

// ---------- Retour puis rejeu ----------
const retour = lire(M.replace("migration-", "retour-"));
const suivants = retoursApres(migrations, M, W).map(lire);
horsEtatFinal("retour de la 330 puis rejeu", 3);
for (const s of suivants) await db.exec(s);
await db.exec(retour);
await db.exec(retour);
ok((await un("select count(*) n from pg_proc where proname like 'prix\\_site%'")).n === 0 && !(await q("select 1 from information_schema.columns where table_name = 'entites' and column_name = 'prix_du_site'")).length, "retour (joué deux fois) : plus de fonction ni de colonne");
ok((await un("select count(*) n from prestations where id = $1", [T.adulte])).n === 1 && (await un("select count(*) n from bandeaux_site")).n >= 0, "les données de l'outil restent");
ok((await essaie("anon", null, "select prix_site_publies()")).ok === false, "après le retour, le site ne trouve plus la fonction (il reprend ses fichiers)");
for (const f of [M, ...autour(migrations, M).apres]) await db.exec(lire(f));
ok((await q("select 1 from prix_sites")).length === 1 && (await q("select slug from entites where prix_du_site order by slug")).map((x) => x.slug).join(",") === "secret,taxi", "après le retour, la migration se rejoue et repose le site");

// ---------- En production : la 330 est posée APRÈS la première vague (340 à 355), numérotée plus haut et appliquée avant ----------
{
  const { avant, apres } = autour(migrations, M);
  const db2 = new PGlite();
  await db2.exec(HARNAIS_SUPABASE + NET);
  await db2.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of [...avant, ...apres, M, M]) await db2.exec(lire(f));
  const u = (await db2.query("insert into auth.users (email) values ('tard@test') returning id")).rows[0].id;
  await db2.exec(`update profils set organisation_id = '${ORG}', super_admin = true where user_id = '${u}'`);
  for (const s of ["secret", "taxi"]) await db2.exec(`insert into membres select '${u}', e.id, r.id from entites e join roles r on r.entite_id = e.id and r.nom = 'Administrateur' where e.slug = '${s}'`);
  await db2.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false);`);
  const ouvert = (await db2.query("select prix_site_ouvrir() v")).rows[0].v;
  const ecrit = (await db2.query("select prix_site_ecrire($1, $2::jsonb) v", [ouvert.site, JSON.stringify([{ cle: "a|b|c", lu: 0, mode: "autre", montant: 900 }])])).rows[0].v;
  const publie = (await db2.query("select prix_site_publier($1, $2, null, gen_random_uuid(), '{}') v", [ouvert.site, ecrit.rev])).rows[0].v;
  ok(publie.publication.lignes["a|b|c"].montant === 900, "posée après la première vague : ouvrir, choisir et publier passent");
}

console.log(echecs ? `${echecs} ECHEC(S)` : "verif-prix-du-site : tout passe");
process.exit(echecs ? 1 : 0);
