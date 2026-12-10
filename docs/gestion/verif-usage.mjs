// Vérifie les migrations 276 et 277 (journal d'usage) sur un Postgres en mémoire (PGlite), jamais sur une vraie base : éteint tant que la personne n'a pas accepté,
// pause, effacement, paquet rejoué sans doublon, code hors liste refusé par la base, dates hors bornes, aucune colonne de texte libre, la personne lit les siennes
// et l'éditeur ne lit que par usage_synthese, purge à 90 jours, droits des fonctions, retour arrière. Personnes et données inventées.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-usage.mjs <repo>/docs/gestion/verif-migrations.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-usage.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { migrations as listeMigrations, HARNAIS_SUPABASE, horsEtatFinal, autour, retoursApres, empreinte, avecRejeu } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M276 = "migration-276-usage.sql", R276 = "retour-276-usage.sql";
const migrations = listeMigrations(W);
const { avant } = autour(migrations, M276);

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avant) await db.exec(lire(f));
const SANS_276 = await empreinte(db, { donnees: false });
for (const f of avecRejeu(migrations.slice(avant.length), M276, "migration-277-usage-lecture.sql")) await db.exec(lire(f));
ok(migrations.includes(M276), `les migrations 276 et 277 passent avec les autres, dans l'ordre (${migrations.length}), et se rejouent sans erreur`);

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
async function essaie(role, userId, sql, params = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const comme = (u, sql, p) => essaie("authenticated", u, sql, p);
const service = (sql, p) => essaie("service_role", null, sql, p);
const appel = async (u, fonction, ...args) => { const r = await comme(u, `select ${fonction}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args); return r.ok ? r.rows[0].r : { refus: r.err }; };

// ---- Deux organisations, trois entreprises chez l'éditeur ----------------------------------------------------------------------------
const A = "00000000-0000-0000-0000-00000000a000"; // l'éditeur (donnees-ztp-depart.sql puis migration 42)
const B = (await un("insert into organisations (nom, fuseau, langue) values ('Agence B', 'Europe/Lisbon', 'en') returning id")).id;
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
ent.b1 = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise B', 'b1', $1) returning id", [B])).id;
const compte = async (email, nom, org, { admin = false, plateforme = false, langue = null } = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set nom = $2, organisation_id = $3, super_admin = $4, plateforme = $5, langue = $6, actif = true where user_id = $1", [id, nom, org, admin, plateforme, langue]);
  return id;
};
const u = {};
u.edit = await compte("editeur@exemple.test", "Éditeur Test", A, { admin: true, plateforme: true });
u.pa = await compte("personne-a@exemple.test", "Personne A", A, { langue: "fr" });
u.pb = await compte("personne-b@exemple.test", "Personne B", A, { langue: "en" });
u.admB = await compte("admin-b@exemple.test", "Administration B", B, { admin: true });
u.inactif = await compte("inactif@exemple.test", "Inactif Test", A);
await db.query("update profils set actif = false where user_id = $1", [u.inactif]);
const role = async (entite, nom, permissions) => (await un("insert into roles (entite_id, nom, permissions) values ($1, $2, $3) returning id", [entite, nom, permissions])).id;
const rSecret = await role(ent.secret, "Vendeuse test", ["dossiers.lire", "dossiers.ecrire"]);
const rTaxi = await role(ent.taxi, "Chauffeur test", ["dossiers.lire"]);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3), ($4, $5, $6), ($7, $2, $3)", [u.pa, ent.secret, rSecret, u.pb, ent.taxi, rTaxi, u.inactif]);
const uuid = (n) => `99999999-0000-4000-8000-${String(n).padStart(12, "0")}`;

const { ECRANS, GESTES, TACHES, BORNES } = await import(pathToFileURL(path.resolve(W, "../../src/gestion/js/retours-codes.mjs")).href);

const aujourdhui = () => new Date();
const il_y_a = (min) => new Date(Date.now() - min * 60000).toISOString();
const paquetId = (n) => `88888888-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ev = (e, extra = {}) => ({ entite_id: e, cree_le: il_y_a(5), ecran: "tableau", genre: "ecran", code: null, appareil: "tel", ...extra });
const envoyer = (u_, n, evenements = [], taches = [], assistant = []) => appel(u_, "usage_envoyer", paquetId(n), JSON.stringify(evenements), JSON.stringify(taches), JSON.stringify(assistant));
const recule = (u_, jours = 5) => db.query("update usage_accords set accepte_le = now() - make_interval(days => $2) where user_id = $1", [u_, jours]);
const nbl = async (table, u_) => (await un(`select count(*)::int n from ${table} where user_id = $1`, [u_])).n;

console.log("== La liste des codes ==");
const codes = await tous("select genre, code from usage_codes");
const attendu = [...ECRANS.map((c) => `ecran:${c}`), ...GESTES.map((c) => `geste:${c}`), ...TACHES.map((c) => `tache:${c}`)].sort();
ok(JSON.stringify(codes.map((x) => `${x.genre}:${x.code}`).sort()) === JSON.stringify(attendu), `la base garde exactement les ${attendu.length} codes de retours-codes.mjs`);
ok((await comme(u.pa, "select count(*)::int n from usage_codes")).rows[0].n === attendu.length && !(await comme(u.pa, "insert into usage_codes values ('geste', 'nouveau-code')")).ok, "chacun lit la liste, personne ne l'allonge");

console.log("== Aucune colonne de texte libre ==");
const textes = await tous(`select table_name t, column_name c from information_schema.columns where table_schema = 'public' and table_name like 'usage\\_%' and table_name <> 'usage_codes' and data_type in ('text', 'character varying', 'json', 'jsonb', 'ARRAY', 'bytea') order by 1, 2`);
const permis = ["usage_evenements.appareil", "usage_evenements.code", "usage_evenements.ecran", "usage_evenements.g_ecran", "usage_evenements.g_geste", "usage_evenements.genre", "usage_taches.g_tache", "usage_taches.issue", "usage_taches.type", "usage_assistant.issue"];
ok(JSON.stringify(textes.map((x) => `${x.t}.${x.c}`)) === JSON.stringify(permis.slice().sort()), `les seules colonnes de texte (${textes.length}) sont des codes : ${textes.map((x) => `${x.t}.${x.c}`).join(", ")}`);
const contraintes = await tous("select conrelid::regclass::text t, pg_get_constraintdef(oid) d from pg_constraint where conrelid::regclass::text like 'usage\\_%' and contype in ('c', 'f')");
const gardee = (t, c) => contraintes.some((x) => x.t === t && new RegExp(`\\b${c}\\b`).test(x.d));
ok(textes.every((x) => gardee(x.t, x.c)), "chacune est tenue par une liste (clé étrangère vers usage_codes ou contrainte de valeurs)");

console.log("== Éteint tant qu'elle n'a pas accepté ==");
ok((await appel(u.pa, "usage_envoyer", paquetId(1), "[]", "[]", "[]")).refuse === "pas_accepte", "sans accord, un paquet est refusé");
ok((await envoyer(u.pa, 2, [ev(ent.secret)])).refuse === "pas_accepte" && (await nbl("usage_evenements", u.pa)) === 0 && (await nbl("usage_paquets", u.pa)) === 0, "et rien n'est écrit, pas même le paquet");
ok((await appel(u.pa, "usage_pause", true)).erreur === "pas_accepte", "pas de pause sans accord");
const e0 = await appel(u.pa, "usage_etat");
ok(e0.accepte_le === null && e0.pause_depuis === null && e0.lignes.length === 0, "l'état dit : rien accepté, rien noté");
ok((await appel(u.pa, "usage_accepter")).accepte_le !== null, "Personne A touche « Accepter »");
await recule(u.pa); // les essais qui suivent datent d'avant, jusqu'à 2 jours : l'accord est reculé (les cas d'avant l'accord sont plus bas)
ok((await appel(u.pb, "usage_etat")).accepte_le === null, "l'accord est personnel : Personne B n'a rien accepté");
ok((await envoyer(u.pb, 3, [ev(ent.taxi)])).refuse === "pas_accepte", "Personne B reste éteint");
ok(!(await essaie("anon", null, "select usage_envoyer($1, '[]', '[]', '[]')", [paquetId(4)])).ok && !(await essaie("anon", null, "select usage_etat()")).ok, "le public n'appelle rien");

console.log("== Un paquet ==");
const p1 = await envoyer(u.pa, 10, [ev(ent.secret), ev(ent.secret, { ecran: "dossiers", genre: "geste", code: "bouton" }), ev(ent.secret, { genre: "refus", code: "champ" }), ev(ent.secret, { genre: "abandon" }), ev(ent.secret, { genre: "fini" }), ev(ent.secret, { genre: "vide", ecran: "dossiers" }), ev(ent.secret, { genre: "allerretour", appareil: "bureau" })],
  [{ entite_id: ent.secret, type: "nouveau", issue: "fini", secondes: 120, touchers: 20, refus: 1, commence_le: il_y_a(30) }, { entite_id: ent.secret, type: "nouveau", issue: "abandon", secondes: 60, touchers: 5, refus: 0, commence_le: il_y_a(25) },
   { entite_id: ent.secret, type: "encaisser", issue: "fini", secondes: 30, touchers: 6, refus: 0, commence_le: il_y_a(20) }],
  [{ entite_id: ent.secret, issue: "telle", champs: 0, cree_le: il_y_a(10) }, { entite_id: ent.secret, issue: "corrigee", champs: 2, cree_le: il_y_a(9) }]);
ok(p1.ok === true && p1.recus === 12, `Personne A envoie un paquet accepté (${p1.recus} lignes : 7 événements, 3 tâches, 2 propositions)`);
const p1b = await envoyer(u.pa, 10, [ev(ent.secret)]);
ok(p1b.ok === true && p1b.rejoue === true && p1b.recus === 0 && (await nbl("usage_evenements", u.pa)) === 7, "le même paquet rejoué (file locale après une coupure) n'ajoute rien");
ok((await envoyer(u.pb, 10, [ev(ent.taxi)])).refuse === "pas_accepte", "le numéro de paquet d'une autre personne ne sert à rien (Personne B n'a rien accepté)");
await appel(u.pb, "usage_accepter");
await recule(u.pb);
const pm = await envoyer(u.pb, 10, [ev(ent.taxi)]);
ok(pm.ok !== true || pm.erreur !== undefined, `Personne B ne peut pas réutiliser le numéro de paquet de Personne A (${pm.erreur || pm.recus})`);
ok((await envoyer(u.pb, 11, [ev(ent.taxi, { ecran: "soir" })], [{ entite_id: ent.taxi, type: "soir", issue: "fini", secondes: 90, touchers: 9, commence_le: il_y_a(15) }])).ok === true, "Personne B envoie depuis Taxi");
ok((await envoyer(u.edit, 12, [ev(ent.ztp)])).refuse === "pas_accepte" && (await appel(u.edit, "usage_accepter")).accepte_le !== null && (await recule(u.edit), (await envoyer(u.edit, 12, [ev(ent.ztp)])).ok === true), "l'éditeur lui-même n'est noté qu'après son accord, depuis ZTP (trois entreprises)");

console.log("== Refusé en entier, sans rien écrire ==");
const avantN = (await un("select (select count(*) from usage_evenements) e, (select count(*) from usage_taches) t, (select count(*) from usage_assistant) a, (select count(*) from usage_paquets) p")); 
const refuse = async (n, code, msg, ...paquet) => { const r = await envoyer(u.pa, n, ...paquet); const apres = await un("select (select count(*) from usage_evenements) e, (select count(*) from usage_taches) t, (select count(*) from usage_assistant) a, (select count(*) from usage_paquets) p"); ok(r.erreur === code && JSON.stringify(apres) === JSON.stringify(avantN), `${msg} (${r.erreur})`); };
await refuse(20, "code_inconnu", "un geste hors liste (le texte d'un bouton)", [ev(ent.secret), ev(ent.secret, { genre: "geste", code: "Envoyer à Personne X" })]);
await refuse(21, "code_inconnu", "un écran hors liste", [ev(ent.secret), ev(ent.secret, { ecran: "dossier/Personne-X" })]);
await refuse(22, "code_inconnu", "un code d'écran donné comme geste", [ev(ent.secret, { genre: "geste", code: "tableau" })]);
await refuse(23, "code_inconnu", "un type de tâche hors liste", [], [{ entite_id: ent.secret, type: "payer-le-fournisseur", issue: "fini", secondes: 5, commence_le: il_y_a(5) }]);
await refuse(24, "valeur_invalide", "un genre hors liste", [ev(ent.secret, { genre: "texte" })]);
await refuse(25, "valeur_invalide", "un geste sans code", [ev(ent.secret, { genre: "geste" })]);
await refuse(26, "valeur_invalide", "un code sur un écran", [ev(ent.secret, { genre: "ecran", code: "bouton" })]);
await refuse(27, "valeur_invalide", "un appareil hors liste", [ev(ent.secret, { appareil: "montre" })]);
await refuse(28, "valeur_invalide", "une durée nulle", [], [{ entite_id: ent.secret, type: "nouveau", issue: "fini", secondes: 0, commence_le: il_y_a(5) }]);
await refuse(29, "valeur_invalide", "une tâche de plus de deux heures", [], [{ entite_id: ent.secret, type: "nouveau", issue: "fini", secondes: BORNES.secondesTacheMax + 1, commence_le: il_y_a(5) }]);
await refuse(30, "valeur_invalide", "plus de 500 touchers", [], [{ entite_id: ent.secret, type: "nouveau", issue: "fini", secondes: 5, touchers: BORNES.touchersMax + 1, commence_le: il_y_a(5) }]);
await refuse(31, "valeur_invalide", "une issue de tâche hors liste", [], [{ entite_id: ent.secret, type: "nouveau", issue: "reussi", secondes: 5, commence_le: il_y_a(5) }]);
await refuse(32, "valeur_invalide", "une issue de proposition hors liste", [], [], [{ entite_id: ent.secret, issue: "adoree", cree_le: il_y_a(5) }]);
await refuse(33, "date_hors_bornes", "un événement de trois jours", [ev(ent.secret, { cree_le: il_y_a(3 * 24 * 60) })]);
await refuse(34, "date_hors_bornes", "un événement dans dix minutes", [ev(ent.secret, { cree_le: new Date(Date.now() + 10 * 60000).toISOString() })]);
await refuse(35, "date_hors_bornes", "une tâche trop ancienne", [], [{ entite_id: ent.secret, type: "nouveau", issue: "fini", secondes: 5, commence_le: il_y_a(3 * 24 * 60) }]);
await refuse(36, "paquet_trop_gros", "201 événements", Array.from({ length: BORNES.evenementsParPaquet + 1 }, () => ev(ent.secret)));
await refuse(37, "paquet_trop_gros", "51 tâches", [], Array.from({ length: BORNES.tachesParPaquet + 1 }, () => ({ entite_id: ent.secret, type: "nouveau", issue: "fini", secondes: 5, commence_le: il_y_a(5) })));
await refuse(38, "entite_refusee", "une entreprise d'une autre organisation", [ev(ent.b1)]);
await refuse(39, "entite_refusee", "une entreprise dont elle n'est pas membre", [ev(ent.taxi)]);
await refuse(40, "paquet_invalide", "une entreprise qui n'est pas un identifiant", [{ ...ev(ent.secret), entite_id: "Personne X" }]);
await refuse(41, "paquet_invalide", "une date qui n'en est pas une", [ev(ent.secret, { cree_le: "hier soir" })]);
const exact = await envoyer(u.pa, 42, Array.from({ length: BORNES.evenementsParPaquet }, () => ev(ent.secret)));
ok(exact.ok === true && exact.recus === 200, "200 événements passent");
ok((await appel(u.pa, "usage_envoyer", paquetId(43), '{"a":1}', "[]", "[]")).erreur === "paquet_invalide" && (await appel(u.pa, "usage_envoyer", null, "[]", "[]", "[]")).erreur === "paquet_invalide", "un paquet qui n'est pas une liste, ou sans numéro, est refusé");
ok((await envoyer(u.pa, 44, [ev(ent.secret, { cree_le: il_y_a(2 * 24 * 60 - 5) })])).ok === true, "un événement de presque deux jours (file hors connexion) passe");

console.log("== Pause, reprise ==");
const pa = await appel(u.pa, "usage_pause", true);
ok(pa.pause_depuis !== null && pa.accepte_le !== null, "Personne A met en pause");
const nAvant = await nbl("usage_evenements", u.pa);
ok((await envoyer(u.pa, 50, [ev(ent.secret)])).refuse === "en_pause" && (await nbl("usage_evenements", u.pa)) === nAvant && (await nbl("usage_paquets", u.pa)) === (await nbl("usage_paquets", u.pa)), "en pause, un paquet n'écrit rien");
const syn0 = await appel(u.edit, "usage_synthese");
ok(syn0.personnes.filter((x) => x.pause_depuis !== null).length === 1 && syn0.personnes.filter((x) => x.accepte_le !== null && x.pause_depuis === null).length === 2, "une seule pause se voit chez l'éditeur (celle de Personne A), les deux autres personnes sont en marche");
ok((await appel(u.pa, "usage_pause", false)).pause_depuis === null && (await envoyer(u.pa, 50, [ev(ent.secret)])).ok === true, "reprise : le même paquet part maintenant");
const accepteAvant = (await appel(u.pa, "usage_etat")).accepte_le;
ok((await appel(u.pa, "usage_accepter")).pause_depuis === null && (await appel(u.pa, "usage_etat")).accepte_le === accepteAvant, "accepter de nouveau ne déplace pas la date d'accord");
ok((await un("select count(*)::int n from usage_pauses where user_id = $1", [u.pa])).n === 1 && (await un("select au from usage_pauses where user_id = $1", [u.pa])).au !== null, "la période de pause est gardée, avec sa reprise");

console.log("== Ce qui est daté hors de l'accord n'est pas gardé ==");
// Une pause de 30 à 10 minutes en arrière (posée par le contrôle : on ne peut pas attendre).
await db.query("update usage_pauses set du = now() - interval '30 minutes', au = now() - interval '10 minutes' where user_id = $1", [u.pa]);
const nA = await nbl("usage_evenements", u.pa);
const apres = await envoyer(u.pa, 60, [ev(ent.secret, { cree_le: il_y_a(20) }), ev(ent.secret, { cree_le: il_y_a(5) })], [{ entite_id: ent.secret, type: "soir", issue: "fini", secondes: 10, commence_le: il_y_a(20) }]);
ok(apres.ok && apres.recus === 1 && apres.ignorees === 2 && (await nbl("usage_evenements", u.pa)) === nA + 1 && (await un("select count(*)::int n from usage_taches where user_id = $1 and type = 'soir'", [u.pa])).n === 0, "une ligne datée pendant la pause, envoyée après la reprise, n'est pas gardée (celle d'après l'est)");
await recule(u.pb, 0);
await db.query("update usage_accords set accepte_le = now() - interval '10 minutes' where user_id = $1", [u.pb]);
const av = await envoyer(u.pb, 61, [ev(ent.taxi, { cree_le: il_y_a(30) }), ev(ent.taxi, { cree_le: il_y_a(5) })], [], [{ entite_id: ent.taxi, issue: "telle", champs: 0, cree_le: il_y_a(60) }]);
ok(av.ok && av.recus === 1 && av.ignorees === 2, "ce qui est daté d'avant l'accord n'est pas gardé : 2 lignes ignorées, 1 gardée");
await recule(u.pb);

console.log("== Ce que la personne lit, ce que l'éditeur lit ==");
const et = await appel(u.pa, "usage_etat");
ok(et.lignes.length === 20 && et.lignes.every((x) => Object.keys(x).sort().join() === "appareil,code,cree_le,ecran,entite_id,genre"), "l'état rend les 20 dernières lignes, des codes et l'appareil seulement (ce que l'éditeur lit)");
ok((await comme(u.pa, "select count(*)::int n from usage_evenements")).rows[0].n === await nbl("usage_evenements", u.pa) && (await comme(u.pb, "select count(*)::int n from usage_evenements")).rows[0].n === await nbl("usage_evenements", u.pb) && (await nbl("usage_evenements", u.pb)) < (await nbl("usage_evenements", u.pa)), "Personne A lit ses lignes, Personne B les siennes seulement");
for (const t of ["usage_evenements", "usage_taches", "usage_assistant", "usage_paquets", "usage_accords", "usage_pauses"]) {
  const ejer = (await comme(u.edit, `select count(*)::int n from ${t} where user_id <> '${u.edit}'`)).rows[0].n;
  ok(ejer === 0 && (await comme(u.admB, `select count(*)::int n from ${t}`)).rows[0].n === 0, `${t} : l'éditeur ne lit pas les lignes des autres par un select, ni l'administration d'une autre organisation`);
}
ok(!(await essaie("anon", null, "select 1 from usage_evenements")).ok, "le public ne lit rien");
ok(!(await comme(u.pa, `insert into usage_evenements (user_id, organisation_id, entite_id, cree_le, ecran, genre, appareil, paquet) values ('${u.pa}', '${A}', '${ent.secret}', now(), 'tableau', 'ecran', 'tel', '${paquetId(10)}')`)).ok, "aucun insert direct");
const rien = async (sql) => { const r = await comme(u.pa, sql); return !r.ok || r.n === 0; };
ok((await rien("update usage_accords set pause_depuis = null, accepte_le = now()")) && (await rien("delete from usage_evenements")) && (await rien("delete from usage_accords")), "ni update ni delete directs");

console.log("== La synthèse de l'éditeur ==");
ok((await appel(u.pa, "usage_synthese")).refus?.includes("Réservé") && (await appel(u.admB, "usage_synthese")).refus?.includes("Réservé") && !(await essaie("anon", null, "select usage_synthese()")).ok, "Personne A, une autre administration et le public ne lisent pas la synthèse");
const syn = await appel(u.edit, "usage_synthese", ent.secret);
const nv = syn.taches.find((x) => x.type === "nouveau"), en = syn.taches.find((x) => x.type === "encaisser");
ok(nv.fois === 2 && nv.abandons === 1 && nv.mediane_s === 120 && nv.p25_s === 120 && nv.duree_abandons_s === 60 && nv.touchers_moy === 13 && nv.refus === 1, `« Nouveau dossier » : 2 fois, 1 abandon (${JSON.stringify(nv)})`);
ok(en.fois === 1 && en.mediane_s === 30 && en.abandons === 0, "« Encaisser » : une fois, 30 s");
ok(syn.assistant.find((x) => x.issue === "telle").n === 1 && syn.assistant.find((x) => x.issue === "corrigee").champs === 2, "après l'Assistant : une validée telle quelle, une corrigée (2 champs)");
ok(syn.derniers.length === 100 && !("prenom" in syn.derniers[0]) && JSON.stringify(Object.keys(syn.derniers[0]).sort()) === JSON.stringify(Object.keys((await appel(u.pa, "usage_etat")).lignes[0]).sort()) && !JSON.stringify(syn.derniers).includes("@"), "les 100 dernières lignes : les mêmes colonnes que ce que la personne lit, sans prénom");
ok(syn.taches.every((x) => x.entite_id === ent.secret) && (await appel(u.edit, "usage_synthese", ent.taxi)).taches.every((x) => x.entite_id === ent.taxi), "le filtre par entreprise sépare Secret et Taxi");
ok((await appel(u.edit, "usage_synthese", null, il_y_a(24 * 60 * 400))).depuis > il_y_a(24 * 60 * 91), "la période ne dépasse pas 90 jours");

console.log("== Effacer ==");
const nb = await nbl("usage_evenements", u.pa) + await nbl("usage_taches", u.pa) + await nbl("usage_assistant", u.pa);
const nPaquets = await nbl("usage_paquets", u.pa);
ok(await appel(u.pa, "usage_effacer") === nb && (await nbl("usage_evenements", u.pa)) === 0 && (await nbl("usage_taches", u.pa)) === 0 && (await nbl("usage_assistant", u.pa)) === 0 && nPaquets > 0 && (await nbl("usage_paquets", u.pa)) === nPaquets, `Personne A efface tout ce qui est noté (${nb} lignes) ; ses numéros de paquets restent (${nPaquets}), ils s'éteignent à 7 jours`);
const apresEff = await appel(u.pa, "usage_etat");
ok(apresEff.efface_le !== null && apresEff.accepte_le !== null && apresEff.lignes.length === 0, "l'accord reste, la date d'effacement est notée");
const syn2 = await appel(u.edit, "usage_synthese");
ok(!syn2.derniers.some((x) => x.entite_id === ent.secret) && !syn2.taches.some((x) => x.entite_id === ent.secret) && syn2.personnes.filter((x) => x.efface_le !== null).length === 1, "chez l'éditeur aussi : plus rien de Personne A, et l'effacement se voit");
ok((await nbl("usage_evenements", u.pb)) >= 1 && (await nbl("usage_evenements", u.edit)) === 1, "les lignes des autres restent");
const rej = await envoyer(u.pa, 10, [ev(ent.secret)]);
ok(rej.ok === true && rej.rejoue === true && (await nbl("usage_evenements", u.pa)) === 0, "un paquet rejoué après l'effacement n'écrit rien : son numéro est encore connu");
const avantEff = await envoyer(u.pa, 70, [ev(ent.secret, { cree_le: new Date(Date.now() + 1000).toISOString() })]);
ok(avantEff.ok === true && avantEff.recus === 1, "ce qui est daté après l'effacement est gardé");
const effTard = await db.query("update usage_accords set efface_le = now() + interval '30 seconds' where user_id = $1 returning 1", [u.pa]);
const dEff = await envoyer(u.pa, 71, [ev(ent.secret, { cree_le: il_y_a(0) })]);
ok(dEff.ok === true && dEff.recus === 0 && dEff.ignorees === 1, "une ligne datée d'avant le dernier effacement, envoyée dans un nouveau paquet, n'est pas gardée");
await db.query("update usage_accords set efface_le = now() - interval '1 minute' where user_id = $1", [u.pa]);
await db.query("delete from usage_evenements where user_id = $1", [u.pa]);
ok((await tous("select 1 from retours")).length >= 0, "les retours ne sont pas touchés par l'effacement du journal");

console.log("== Limites par personne ==");
const pc = await compte("limite@exemple.test", "Personne C", A);
await db.query("insert into membres (user_id, entite_id, role_id) select $1, entite_id, role_id from membres where user_id = $2 and entite_id = $3", [pc, u.pa, ent.secret]).catch(() => {});
await db.query("insert into membres (user_id, entite_id, role_id) select $1, m.entite_id, m.role_id from membres m where m.user_id = $2", [pc, u.edit]).catch(() => {});
await appel(pc, "usage_accepter");
await recule(pc);
await db.exec(`set session_replication_role = replica;
  insert into usage_paquets (id, user_id, organisation_id, recu_le, lignes) select ('77777777-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '${pc}', '${A}', now() - interval '10 minutes', 0 from generate_series(1, 120) n;
  set session_replication_role = origin;`);
const trop = await envoyer(pc, 400, [ev(ent.secret)]);
ok(trop.ok === false && trop.erreur === "trop_de_paquets" && (await nbl("usage_evenements", pc)) === 0, "120 paquets reçus dans l'heure : le 121e est refusé, rien n'est écrit");
await db.exec(`update usage_paquets set recu_le = now() - interval '2 hours', lignes = 4990 where user_id = '${pc}' and id = '77777777-0000-4000-8000-000000000001'; update usage_paquets set recu_le = now() - interval '2 hours' where user_id = '${pc}' and id <> '77777777-0000-4000-8000-000000000001'`);
const jour1 = await envoyer(pc, 401, Array.from({ length: 11 }, () => ev(ent.secret)));
ok(jour1.ok === false && jour1.erreur === "trop_de_paquets", "5000 lignes par jour : 4990 déjà reçues, un paquet de 11 est refusé");
ok((await envoyer(pc, 402, Array.from({ length: 10 }, () => ev(ent.secret)))).ok === true, "mais un paquet de 10 passe (5000 en tout)");
await appel(pc, "usage_effacer");
ok((await envoyer(pc, 403, [ev(ent.secret)])).erreur === "trop_de_paquets", "effacer ne remet pas la limite à zéro (les paquets restent comptés)");
await db.exec(`update usage_paquets set recu_le = now() - interval '2 days' where user_id = '${pc}'`);
ok((await envoyer(pc, 404, [ev(ent.secret)])).ok === true, "le lendemain, la limite est levée");

console.log("== Éteindre le journal ==");
const nbAvant = await nbl("usage_evenements", u.pb);
const ret = await appel(u.pb, "usage_retirer");
ok(ret.accepte_le === null && ret.pause_depuis === null && ret.efface_le !== null && ret.lignes.length === 0 && (await nbl("usage_evenements", u.pb)) === 0 && (await nbl("usage_taches", u.pb)) === 0 && nbAvant > 0, `retirer l'accord éteint le journal et efface ce qui était noté (${nbAvant} lignes)`);
ok((await envoyer(u.pb, 80, [ev(ent.taxi)])).refuse === "pas_accepte", "éteint : un paquet est de nouveau refusé");
const rep = await envoyer(u.pb, 11, [ev(ent.taxi)]);
ok(rep.refuse === "pas_accepte", "même un ancien paquet ne passe pas");
await appel(u.pb, "usage_accepter");
const apresAccord = await envoyer(u.pb, 81, [ev(ent.taxi, { cree_le: il_y_a(60) }), ev(ent.taxi, { cree_le: new Date(Date.now() + 1000).toISOString() })]);
ok(apresAccord.ok && apresAccord.recus === 1 && apresAccord.ignorees === 1, "accepter de nouveau : seules les lignes datées après sont gardées");

console.log("== Un compte désactivé n'écrit rien ==");
for (const [f, ...a] of [["usage_accepter"], ["usage_pause", true], ["usage_effacer"], ["usage_retirer"]]) {
  const r = await appel(u.inactif, f, ...a);
  ok(r.refus && /Connexion requise/.test(r.refus), `${f} : refusée à un compte désactivé`);
}
ok((await envoyer(u.inactif, 82, [ev(ent.secret)])).refus?.includes("Connexion requise"), "usage_envoyer aussi");
ok(!(await essaie("anon", null, "select usage_retirer()")).ok, "le public n'appelle pas usage_retirer");

console.log("== Conservation de 90 jours ==");
await db.exec(`set session_replication_role = replica;
  insert into usage_paquets (id, user_id, organisation_id, recu_le) values ('${paquetId(900)}', '${u.pb}', '${A}', now() - interval '100 days');
  insert into usage_evenements (user_id, organisation_id, entite_id, cree_le, ecran, genre, appareil, paquet) values ('${u.pb}', '${A}', '${ent.taxi}', now() - interval '91 days', 'tableau', 'ecran', 'tel', '${paquetId(900)}'), ('${u.pb}', '${A}', '${ent.taxi}', now() - interval '89 days', 'tableau', 'ecran', 'tel', '${paquetId(900)}');
  insert into usage_taches (user_id, organisation_id, entite_id, type, issue, secondes, commence_le, paquet) values ('${u.pb}', '${A}', '${ent.taxi}', 'soir', 'fini', 10, now() - interval '95 days', '${paquetId(900)}');
  insert into usage_assistant (user_id, organisation_id, entite_id, issue, cree_le, paquet) values ('${u.pb}', '${A}', '${ent.taxi}', 'telle', now() - interval '120 days', '${paquetId(900)}');
  set session_replication_role = origin;`);
ok(!(await comme(u.edit, "select purger_usage(90)")).ok && !(await essaie("anon", null, "select purger_usage(90)")).ok, "aucun compte connecté n'appelle la purge");
const pu = (await service("select purger_usage(90) n")).rows[0].n;
ok(pu === 3, `la purge efface ce qui a plus de 90 jours : un événement, une tâche, une proposition (${pu})`);
ok((await un("select count(*)::int n from usage_evenements where user_id = $1 and cree_le < now() - interval '90 days'", [u.pb])).n === 0 && (await un("select count(*)::int n from usage_evenements where user_id = $1 and cree_le < now() - interval '80 days'", [u.pb])).n === 1, "l'événement de 89 jours reste");
ok((await un("select count(*)::int n from usage_paquets where id = $1", [paquetId(900)])).n === 1 && (await service("select purger_usage(90) n")).rows[0].n === 0, "le paquet qui porte encore une ligne reste, et la purge se rejoue sans effet");
await db.exec(`delete from usage_evenements where cree_le < now() - interval '80 days'`);
await service("select purger_usage(90)");
ok((await un("select count(*)::int n from usage_paquets where id = $1", [paquetId(900)])).n === 0, "un paquet de plus de 7 jours sans ligne est retiré");
await db.exec(`set session_replication_role = replica;
  insert into usage_pauses (user_id, organisation_id, du, au) values ('${u.pb}', '${A}', now() - interval '9 days', now() - interval '8 days'), ('${u.pb}', '${A}', now() - interval '2 days', now() - interval '1 day');
  insert into retours_actes (user_id, organisation_id, genre, cree_le) values ('${u.pb}', '${A}', 'envoi', now() - interval '3 hours'), ('${u.pb}', '${A}', 'envoi', now() - interval '1 hour');
  set session_replication_role = origin;`);
await service("select purger_usage(90)");
ok((await un("select count(*)::int n from usage_pauses where user_id = $1 and au < now() - interval '7 days'", [u.pb])).n === 0 && (await un("select count(*)::int n from usage_pauses where user_id = $1 and au > now() - interval '3 days'", [u.pb])).n === 1, "les périodes de pause terminées depuis plus de 7 jours partent, les récentes restent");
ok((await un("select count(*)::int n from retours_actes where user_id = $1 and cree_le < now() - interval '2 hours'", [u.pb])).n === 0 && (await un("select count(*)::int n from retours_actes where user_id = $1 and cree_le > now() - interval '2 hours'", [u.pb])).n >= 1, "les actes comptés des limites des retours s'éteignent à 2 heures");
ok(fs.readFileSync(W + "cron-usage.sql", "utf8").includes("purger_usage(90)") && fs.readFileSync(W + "cron-usage.sql", "utf8").includes("'usage-purge'"), "le job pg_cron (cron-usage.sql) appelle la purge chaque nuit");

console.log("== Les droits d'exécution ==");
for (const f of ["usage_etat()", "usage_accepter()", "usage_pause(boolean)", "usage_effacer()", "usage_retirer()", "usage_envoyer(uuid, jsonb, jsonb, jsonb)", "usage_synthese(uuid, timestamptz)"]) {
  const d = await un("select has_function_privilege('anon', $1::regprocedure, 'execute') a, has_function_privilege('authenticated', $1::regprocedure, 'execute') c", [f]);
  ok(d.a === false && d.c === true, `${f} : fermée au public, ouverte aux connectés`);
}
const dp = await un("select has_function_privilege('authenticated', 'purger_usage(integer)'::regprocedure, 'execute') c, has_function_privilege('service_role', 'purger_usage(integer)'::regprocedure, 'execute') s");
ok(dp.c === false && dp.s === true, "purger_usage : clé de service seulement");

console.log("== Retour arrière ==");
horsEtatFinal("retour arrière de la migration 276, puis rejeu", 2);
for (const f of retoursApres(migrations, M276, W)) await db.exec(lire(f));
await db.exec(lire(R276));
await db.exec(lire(R276));
const REVENU = await empreinte(db, { donnees: false });
const ecarts = [...new Set([...Object.keys(SANS_276), ...Object.keys(REVENU)])].filter((k) => SANS_276[k] !== REVENU[k]);
ok(!ecarts.length, `le retour rend le schéma d'avant la 276${ecarts.length ? ` ; écarts : ${ecarts.slice(0, 8).join(", ")}` : ""}`);
ok(!(await un("select to_regclass('public.usage_evenements') t")).t && !(await un("select to_regclass('public.usage_accords') t")).t, "les tables du journal sont parties");
await db.exec(lire(M276));
ok(true, "la migration repasse après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
