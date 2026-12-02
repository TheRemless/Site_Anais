// Vérifie la migration 187 (champs propres à l'agence) sur un Postgres en mémoire : schema.sql puis toutes les migrations.
// Deux organisations fictives, des champs et des valeurs inventés. Contrôles : réglage réservé à l'administratrice, cloison, plafonds,
// valeurs contrôlées par la base, champ masqué gardé puis restauré, purge, Zwald sans définition inchangé, import avec champs (189),
// retour en arrière rejoué deux fois et migration reposée sans perte.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-champs.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, exige, autour, horsEtatFinal, SANS_LISTES, AVEC_LISTES } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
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
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
grant all on all tables in schema storage to authenticated;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const migrations = migrationsDuDepot();
const MIG = "migration-187-champs-propres.sql";
ok(migrations.includes(MIG), "la migration 187 est dans la liste");
// Une fiche Zwald écrite avant la 187 : elle doit rester telle quelle.
for (const f of autour(migrations, MIG).avant) await db.exec(lire(f));
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const ZE = (await un("select id from entites where slug = 'secret'")).id;
const zAvant = (await un("insert into clients (entite_id, nom, telephone, notes) values ($1, 'Zwald Avant', '+41791234567', 'x') returning *", [ZE]));
for (const f of [MIG, ...autour(migrations, MIG).apres]) await db.exec(lire(f));
const zApres = await un("select * from clients where id = $1", [zAvant.id]);
ok(JSON.stringify(zApres.champs) === "{}" && zApres.updated_at.getTime() === zAvant.updated_at.getTime() && zApres.notes === "x", "une fiche Zwald d'avant la 187 : champs vides, rien d'autre ne bouge (même version)");

const OA = (await un("insert into organisations (nom) values ('Agence Alpha (fictive)') returning id")).id;
const OB = (await un("insert into organisations (nom) values ('Agence Beta (fictive)') returning id")).id;
const A1 = (await un("insert into entites (organisation_id, slug, nom) values ($1, 'alpha', 'Alpha') returning id", [OA])).id;
const B1 = (await un("insert into entites (organisation_id, slug, nom) values ($1, 'beta', 'Beta') returning id", [OB])).id;
const compte = async (email) => (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
const ADMIN_A = await compte("admin@alpha.test");
await db.query("update profils set organisation_id = $1, super_admin = true where user_id = $2", [OA, ADMIN_A]);
const ADMIN_B = await compte("admin@beta.test");
await db.query("update profils set organisation_id = $1, super_admin = true where user_id = $2", [OB, ADMIN_B]);
const VENTES = await compte("ventes@alpha.test");
const rv = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Ventes', 'toute', array['clients.lire','clients.ecrire','dossiers.lire','dossiers.ecrire','reglages.ecrire']) returning id", [A1])).id;
await db.query("insert into membres values ($1, $2, $3)", [VENTES, A1, rv]);
const ZADMIN = await compte("zadmin@zwald.test");
await db.query("update profils set organisation_id = '00000000-0000-0000-0000-00000000a000', super_admin = true where user_id = $1", [ZADMIN]);

const comme = async (u, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${u}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
};
const champ = (u, objet, cle, type, extra = {}) => comme(u, "insert into champs_definitions (objet, cle, libelle, type, choix, obligatoire, sur_documents, ordre) values ($1, $2, $3, $4, $5, $6, $7, $8) returning *",
  [objet, cle, extra.libelle || cle, type, extra.choix || [], !!extra.obligatoire, !!extra.sur_documents, extra.ordre || 0]);

console.log("Réglage des champs :");
ok((await champ(ADMIN_A, "client", "passeport", "texte", { libelle: "Passeport" })).ok, "l'administratrice crée un champ texte");
ok((await champ(ADMIN_A, "client", "regime", "liste", { libelle: "Régime", choix: ["Végétarien", "Sans gluten"] })).ok, "une liste de choix");
ok((await champ(ADMIN_A, "client", "arrivee", "date", { libelle: "Arrivée" })).ok && (await champ(ADMIN_A, "client", "valises", "nombre", { libelle: "Valises" })).ok && (await champ(ADMIN_A, "client", "vip", "oui_non", { libelle: "VIP" })).ok, "date, nombre, oui ou non");
ok((await champ(ADMIN_A, "dossier", "point_vente", "liste", { libelle: "Point de vente", choix: ["Agence", "Site"], obligatoire: true })).ok, "un champ obligatoire sur le dossier");
ok((await champ(ADMIN_A, "reservation", "siege", "texte", { libelle: "Siège" })).ok, "un champ sur la réservation");
const def = await un("select organisation_id, sur_documents, cree_par from champs_definitions where cle = 'passeport'");
ok(def.organisation_id === OA && def.sur_documents === false && def.cree_par === ADMIN_A, "rangé dans l'organisation de l'administratrice, pas imprimé par défaut");
const r1 = await champ(VENTES, "client", "autre", "texte");
ok(!r1.ok, "un rôle sans être administratrice ne crée pas de champ, même avec « reglages.ecrire »");
ok(!(await comme(VENTES, "update champs_definitions set libelle = 'X' returning id")).ok || (await comme(VENTES, "update champs_definitions set libelle = 'X' returning id")).rows.length === 0, "ni n'en modifie");
ok((await comme(VENTES, "select * from champs_definitions")).rows.length === 7, "mais les lit tous (formulaires, fiche, import)");
ok((await comme(ADMIN_B, "select * from champs_definitions")).rows.length === 0, "B ne lit pas les champs de A");
ok((await comme(ADMIN_B, "update champs_definitions set libelle = 'X' returning id")).rows.length === 0, "ni ne les modifie");
ok(!(await comme(ADMIN_B, "insert into champs_definitions (organisation_id, objet, cle, libelle, type) values ($1, 'client', 'x', 'x', 'texte')", [OA])).ok, "ni n'en crée dans A");
ok(!(await comme(ADMIN_A, "delete from champs_definitions")).ok, "aucune suppression directe : masquer ou purger");
ok(!(await champ(ADMIN_A, "client", "passeport", "texte")).ok, "une clé par fiche et par organisation");
ok((await champ(ADMIN_B, "client", "passeport", "texte", { libelle: "Passport" })).ok, "B a sa propre clé « passeport »");
ok(!(await comme(ADMIN_A, "update champs_definitions set type = 'nombre' where cle = 'passeport'")).ok, "le type ne change plus");
ok(!(await comme(ADMIN_A, "update champs_definitions set cle = 'pass' where cle = 'passeport'")).ok, "la clé non plus");
ok((await comme(ADMIN_A, "update champs_definitions set libelle = 'N° de passeport', ordre = 2 where cle = 'passeport' returning id")).rows.length === 1, "le libellé et l'ordre changent");
ok(!(await champ(ADMIN_A, "client", "vide", "liste", { choix: [] })).ok && !(await champ(ADMIN_A, "client", "double", "liste", { choix: ["A", "a"] })).ok && !(await champ(ADMIN_A, "client", "txt", "texte", { choix: ["A"] })).ok, "liste sans choix, choix en double, texte avec choix : refusés");
ok(!(await champ(ADMIN_A, "client", "Mauvaise-Cle", "texte")).ok && !(await champ(ADMIN_A, "client", "trop", "texte", { libelle: "x".repeat(61) })).ok, "clé et libellé contrôlés");

console.log("Plafonds :");
for (let i = 0; i < 15; i++) await champ(ADMIN_A, "client", `extra_${i}`, "texte");
ok((await un("select count(*)::int n from champs_definitions where organisation_id = $1 and objet = 'client' and masque_le is null", [OA])).n === 20, "20 champs actifs sur la fiche client");
ok(!(await champ(ADMIN_A, "client", "vingt_et_un", "texte")).ok, "le 21e est refusé");
exige(await comme(ADMIN_A, "update champs_definitions set masque_le = now() where cle = 'extra_0'"), "ligne 96 : ADMIN_A, \"update champs_definitions set masque_le = now() where cle = 'extra_0'\"", true);
ok((await champ(ADMIN_A, "client", "vingt_et_un", "texte")).ok, "un champ masqué libère une place");
ok(!(await comme(ADMIN_A, "update champs_definitions set masque_le = null where cle = 'extra_0'")).ok, "restaurer au-delà de 20 actifs est refusé");
exige(await comme(ADMIN_A, "update champs_definitions set masque_le = now() where cle like 'extra_%' or cle = 'vingt_et_un'"), "ligne 99 : ADMIN_A, \"update champs_definitions set masque_le = now() where cle like 'extra_%' or cle ", true);

console.log("Valeurs contrôlées par la base :");
const ins = (u, champs) => comme(u, "insert into clients (entite_id, nom, champs) values ($1, 'Test', $2) returning id", [A1, JSON.stringify(champs)]);
const bon = await ins(VENTES, { passeport: "X123", regime: "Végétarien", arrivee: "2026-12-03", valises: 2, vip: true });
ok(bon.ok, "une fiche avec ses cinq champs bien remplis passe");
const C = bon.rows[0].id;
const refus = [
  [{ inconnu: "x" }, /inconnu/],
  [{ regime: "Vegan" }, /absente de la liste/],
  [{ arrivee: "2026-02-30" }, /date impossible/],
  [{ arrivee: "03.12.2026" }, /AAAA-MM-JJ/],
  [{ valises: "2" }, /nombre attendu/],
  [{ vip: "oui" }, /oui ou non/],
  [{ passeport: "x".repeat(501) }, /500/],
  [{ passeport: 12 }, /texte attendu/],
];
for (const [champs, motif] of refus) {
  const r = await ins(VENTES, champs);
  ok(!r.ok && motif.test(r.err), `refusé : ${JSON.stringify(champs).slice(0, 50)} (${r.err && r.err.slice(0, 60)})`);
}
ok(!(await comme(VENTES, "insert into clients (entite_id, nom, champs) values ($1, 'T', '[]')", [A1])).ok, "un tableau à la place de l'objet est refusé");
// Le déclencheur porte sa propre copie de la règle (les outils sont fermés aux comptes) : même verdict que erreur_champ sur chaque cas.
const CAS = [["regime", "Végétarien"], ["regime", "Vegan"], ["regime", 3], ["arrivee", "2026-12-03"], ["arrivee", "2026-02-30"], ["arrivee", "1899-12-31"], ["arrivee", "03.12.2026"], ["arrivee", true],
  ["valises", 2], ["valises", 1e12], ["valises", "2"], ["vip", false], ["vip", "oui"], ["passeport", "x".repeat(500)], ["passeport", "x".repeat(501)], ["passeport", 12], ["passeport", null]];
let pareils = 0;
for (const [cle, v] of CAS) {
  const d = await un("select type, choix from champs_definitions where organisation_id = $1 and objet = 'client' and cle = $2", [OA, cle]);
  const attendu = (await un("select erreur_champ($1, $2, $3::jsonb) e", [d.type, d.choix, JSON.stringify(v)])).e;
  const r = await ins(VENTES, { [cle]: v });
  if (r.ok) await db.query("delete from clients where id = $1", [r.rows[0].id]);
  if (r.ok === (attendu === null) && (r.ok || r.err.includes(attendu))) pareils++;
  else console.log("    écart :", cle, JSON.stringify(v), attendu, r.err);
}
ok(pareils === CAS.length, `copie du contrôle dans le déclencheur : même verdict que erreur_champ sur ${pareils} cas sur ${CAS.length}`);
ok(!(await comme(VENTES, "select erreur_champ('texte', '{}', '1')")).ok && !(await comme(VENTES, "select champ_rempli('1')")).ok && !(await comme(VENTES, "select droit_import('clients', 'lire')")).ok, "les outils de contrôle sont fermés aux comptes");
ok((await comme(VENTES, "update clients set notes = 'vu' where id = $1 returning id", [C])).rows.length === 1, "une écriture qui ne touche pas aux champs passe sans contrôle");
ok((await comme(VENTES, "insert into clients (entite_id, nom) values ($1, 'Sans champs') returning id", [A1])).ok, "une fiche créée sans champs (WhatsApp, Assistant) passe");
const doss = await comme(VENTES, "insert into dossiers (entite_id, ref, client_id) values ($1, 'A-1', $2) returning id", [A1, C]);
ok(doss.ok, "un dossier créé sans champs passe malgré le champ obligatoire (signalé « à compléter » à l'écran)");
const D = doss.rows[0].id;
const sansObl = await comme(VENTES, "update dossiers set champs = '{}'::jsonb || '{\"x\":1}'::jsonb - 'x' where id = $1", [D]);
ok(sansObl.ok, "réécrire les mêmes champs vides n'est pas un changement");
ok(!(await comme(VENTES, "insert into dossiers (entite_id, ref, client_id, champs) values ($1, 'A-2', $2, '{\"autre\": null}')", [A1, C])).ok, "un dossier qui écrit ses champs sans le champ obligatoire est refusé");
ok((await comme(VENTES, "update dossiers set champs = '{\"point_vente\": \"Site\"}' where id = $1 returning id", [D])).rows.length === 1, "avec le champ obligatoire rempli, il passe");
ok(!(await comme(VENTES, "update dossiers set champs = '{\"point_vente\": \"\"}' where id = $1", [D])).ok, "le vider ensuite est refusé");
ok((await comme(VENTES, "insert into reservations (entite_id, dossier_id, libelle, champs) values ($1, $2, 'Tour', '{\"siege\": \"12A\"}') returning id", [A1, D])).ok, "une réservation avec son champ propre");
ok(!(await comme(ADMIN_B, "insert into clients (entite_id, nom, champs) values ($1, 'B', '{\"regime\": \"Végétarien\"}')", [B1])).ok, "chez B, la clé « regime » de A est inconnue");
ok((await comme(ADMIN_B, "insert into clients (entite_id, nom, champs) values ($1, 'B', '{\"passeport\": \"B-1\"}') returning id", [B1])).ok, "B écrit sa propre clé « passeport »");

const restaure = await comme(VENTES, "insert into clients (entite_id, nom, created_at, champs) values ($1, 'Sauvegarde', now() - interval '30 days', '{\"extra_0\": \"x\", \"passeport\": \"P-9\"}') returning id", [A1]);
ok(restaure.ok, "une fiche restaurée d'une sauvegarde (date d'origine) garde ses valeurs, même celle d'un champ masqué depuis");
const vieux = (champs) => comme(VENTES, "insert into clients (entite_id, nom, created_at, champs) values ($1, 'Sauvegarde', now() - interval '30 days', $2)", [A1, JSON.stringify(champs)]);
ok(!(await vieux({ cle_inventee: "x" })).ok && !(await vieux({ passeport: { profond: [1, 2, 3] } })).ok && !(await vieux({ extra_0: 12 })).ok, "mais une vieille date n'ouvre ni clé inventée, ni objet imbriqué, ni mauvais type, même pour un champ masqué (R388-08)");
ok(!(await comme(VENTES, "insert into clients (entite_id, nom, created_at, champs) values ($1, 'Sauvegarde', now() - interval '30 days', '{\"valises\": \"deux\"}')", [A1])).ok, "mais le type d'un champ actif reste contrôlé");
console.log("Champ supprimé (masqué), restauré, purgé :");
exige(await comme(ADMIN_A, "update champs_definitions set masque_le = now() where cle = 'passeport'"), "ligne 155 : ADMIN_A, \"update champs_definitions set masque_le = now() where cle = 'passeport'\"", true);
ok((await un("select champs->>'passeport' p from clients where id = $1", [C])).p === "X123", "la valeur reste en base");
ok(!(await comme(VENTES, "update clients set champs = champs || '{\"passeport\": \"Y\"}' where id = $1", [C])).ok, "elle ne se modifie plus");
ok(!(await comme(VENTES, "update clients set champs = champs - 'passeport' where id = $1", [C])).ok, "ni ne s'efface par l'application");
ok((await comme(VENTES, "update clients set champs = champs || '{\"valises\": 3}' where id = $1 returning id", [C])).rows.length === 1, "les autres champs se modifient, la valeur masquée repart telle quelle");
ok(!(await comme(VENTES, "select purger_champ(id) from champs_definitions where cle = 'passeport' and organisation_id = $1", [OA])).ok, "purger est réservé à l'administratrice");
const idPasseportA = (await un("select id from champs_definitions where cle = 'passeport' and organisation_id = $1", [OA])).id;
ok(!(await comme(ADMIN_B, "select purger_champ($1)", [idPasseportA])).ok, "et à celle de l'organisation (B appelle avec l'identifiant du champ de A : refusé)");
ok(!(await comme(ADMIN_A, "select purger_champ(id) from champs_definitions where cle = 'regime'")).ok, "un champ actif ne se purge pas (le masquer d'abord)");
exige(await comme(ADMIN_A, "update champs_definitions set masque_le = null where cle = 'passeport'"), "ligne 164 : ADMIN_A, \"update champs_definitions set masque_le = null where cle = 'passeport'\"", true);
ok((await comme(VENTES, "update clients set champs = champs || '{\"passeport\": \"Y\"}' where id = $1 returning id", [C])).rows.length === 1, "restauré, il se modifie de nouveau");
exige(await comme(ADMIN_A, "update champs_definitions set masque_le = now() where cle = 'passeport'"), "ligne 166 : ADMIN_A, \"update champs_definitions set masque_le = now() where cle = 'passeport'\"", true);
const purge = await comme(ADMIN_A, "select purger_champ(id) n from champs_definitions where cle = 'passeport'");
ok(purge.ok && purge.rows[0].n === 2, "purge : les deux fiches de A qui portent la valeur (dont la fiche restaurée)");
ok((await un("select count(*)::int n from clients where champs ? 'passeport'")).n === 1 && (await un("select champs->>'passeport' p from clients where entite_id = $1", [B1])).p === "B-1", "la valeur de B, même clé, est restée");

console.log("Import avec champs propres (189) :");
const lot = (l) => JSON.stringify(l.map((x, i) => ({ n: i + 1, ...x })));
const imp = await comme(VENTES, "select importer_clients($1, null, $2) r", [A1, lot([{ nom: "A", champs: { regime: "Sans gluten", valises: 1, vip: false, arrivee: "2026-12-24" } }, { nom: "B", champs: { regime: "Paléo" } }, { nom: "C", champs: { passeport: "x" } }, { nom: "D", champs: { regime: "  " } }])]);
const s = imp.ok ? imp.rows[0].r : [];
ok(s.map((x) => x.statut).join(",") === "nouvelle,erreur,erreur,nouvelle", `classement : ${s.map((x) => `${x.statut} ${x.raison}`).join(" | ")}`);
exige(await comme(ADMIN_A, "update champs_definitions set obligatoire = true where cle = 'regime'"), "ligne 176 : ADMIN_A, \"update champs_definitions set obligatoire = true where cle = 'regime'\"", true);
const imp2 = await comme(VENTES, "select importer_clients($1, null, $2) r", [A1, lot([{ nom: "E" }])]);
ok(imp2.ok && /obligatoire/.test(imp2.rows[0].r[0].raison), "un champ obligatoire vide refuse la ligne à l'import");

console.log("Zwald :");
ok((await un("select count(*)::int n from champs_definitions where organisation_id = '00000000-0000-0000-0000-00000000a000'")).n === 0, "aucune définition pour Zwald");
ok((await comme(ZADMIN, "select * from champs_definitions")).rows.length === 0, "l'administratrice de Zwald ne lit aucun champ (ni ceux de A, ni de B)");
ok((await comme(ZADMIN, "update clients set notes = 'ok' where id = $1 returning id", [zAvant.id])).rows.length === 1, "une fiche Zwald se modifie comme avant");
ok(!(await comme(ZADMIN, "update clients set champs = '{\"regime\": \"Végétarien\"}' where id = $1", [zAvant.id])).ok, "et n'accepte aucune clé sans définition");

console.log("Rejeu, retour deux fois, reprise :");
for (const f of SANS_LISTES) await db.exec(lire(f));
await db.exec(lire(MIG));
for (const f of AVEC_LISTES) await db.exec(lire(f));
ok((await un("select count(*)::int n from champs_definitions")).n > 20, "la 187 se rejoue sans rien perdre");
horsEtatFinal("retours 189 et 188 puis de la 187", 3);
for (const f of [...SANS_LISTES, "retour-189-importer.sql", "retour-188-imports.sql"]) await db.exec(lire(f));
for (let i = 0; i < 2; i++) await db.exec(lire("retour-187-champs-propres.sql"));
ok(!(await un("select count(*)::int n from pg_trigger where tgname = 'controler_champs'")).n, "retour 187 passé deux fois : plus de contrôle");
ok((await comme(VENTES, "select * from champs_definitions")).ok === false, "les définitions ne se lisent plus depuis l'application");
ok((await un("select champs->>'valises' v from clients where id = $1", [C])).v === "3", "les valeurs restent en base");
await db.exec(lire(MIG));
for (const f of ["migration-188-imports.sql", "migration-189-importer.sql", ...AVEC_LISTES]) await db.exec(lire(f));
ok((await comme(VENTES, "select * from champs_definitions")).rows.length > 20 && !(await ins(VENTES, { regime: "Vegan" })).ok, "187 reposée : définitions relues, contrôle de retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
