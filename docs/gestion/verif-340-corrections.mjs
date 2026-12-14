// Vérifie les migrations 340 à 343 (corriger ses erreurs seule : corbeille du catalogue, déplacer et copier, fusionner, modifier en lot)
// sur un Postgres en mémoire : schema.sql et toutes les migrations.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-340-corrections.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC || new URL("../../src/gestion/js/", import.meta.url).href;
const { fusionFiches, fusionPrive } = await import(`${SRC}fusion-partenaires-calc.mjs`);
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = `
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), raw_user_meta_data jsonb, raw_app_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null) returns void language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
grant execute on function auth.uid() to authenticated, anon;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql")); await db.exec(lire("donnees-ztp-depart.sql"));
for (const f of migrationsDuDepot()) await db.exec(lire(f));
for (const f of ["migration-340-corbeille-catalogue.sql", "migration-341-transferer-catalogue.sql", "migration-342-fusion-partenaires.sql", "migration-343-tarifs-en-lot.sql"]) await db.exec(lire(f));
ok(true, "les migrations 340 à 343 s'appliquent, puis se rejouent sans erreur");

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const un = async (sql, p = []) => (await q(sql, p))[0];
const essaie = async (userId, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows, val: r.rows[0] ? Object.values(r.rows[0])[0] : undefined }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role;"); }
};

const S = (await un("select id from entites where slug = 'secret'")).id;
let T = (await un("select id from entites where slug = 'taxi'"))?.id;
if (!T) T = (await un("insert into entites (slug, nom, ordre, organisation_id) select 'taxi', 'Taxi', 3, organisation_id from entites where id = $1 returning id", [S])).id;
const regler = (e, v) => db.query("insert into reglages (entite_id, valeur) values ($1, $2) on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [e, JSON.stringify(v)]);
await regler(S, { fonctionnement: "excursions", devise: "THB" });
await regler(T, { fonctionnement: "taxi", devise: "THB" });

const U = {};
for (const k of ["admin", "editeur", "sansnets", "unseul"]) U[k] = (await un("insert into auth.users (email) values ($1) returning id", [k + "@test"])).id;
const ORG = (await un("select organisation_id o from entites where id = $1", [S])).o;
await db.query("update profils set organisation_id = $1, actif = true, super_admin = false where user_id = any ($2::uuid[])", [ORG, Object.values(U)]);
const TOUT = ["clients.lire", "clients.ecrire", "clients.supprimer", "dossiers.lire", "dossiers.ecrire", "dossiers.supprimer", "taches.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix", "partenaires.nets", "partenaires.supprimer"];
const role = async (e, nom, droits) => (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [e, nom, `{${droits.join(",")}}`])).id;
const membre = (u, e, r) => db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [U[u], e, r]);
for (const [u, e, droits] of [
  ["admin", S, TOUT], ["admin", T, TOUT],
  ["editeur", S, ["partenaires.lire", "partenaires.ecrire", "dossiers.lire"]], ["editeur", T, ["partenaires.lire", "partenaires.ecrire", "dossiers.lire"]],
  ["sansnets", S, TOUT.filter((d) => d !== "partenaires.nets")], ["sansnets", T, TOUT.filter((d) => d !== "partenaires.nets")],
  ["unseul", S, TOUT],
]) await membre(u, e, await role(e, `${u}-${e === S ? "s" : "t"}`, droits));

let rang = 0;
const partenaire = async (e, o = {}) => (await un("insert into partenaires (entite_id, nom, groupe, role, contact, regles, notes, taxi_defaut) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
  [e, o.nom || `P${++rang}`, o.groupe || "mer", o.role || "", JSON.stringify(o.contact || {}), JSON.stringify(o.regles || {}), o.notes || "", !!o.taxi])).id;
const tarif = async (e, p, o = {}) => {
  const id = (await un("insert into prestations (entite_id, partenaire_id, famille, libelle, prix_vente, unite, details, option_de) values ($1, $2, $3, $4, $5, 'pp', $6, $7::uuid[]) returning id",
    [e, p, o.famille || "excursion", o.libelle || `T${++rang}`, o.prix === undefined ? 1000 : o.prix, JSON.stringify(o.details || {}), `{${(o.option_de || []).join(",")}}`])).id;
  if (o.net !== undefined) await db.query("insert into prestations_nets (entite_id, prestation_id, net) values ($1, $2, $3)", [e, id, o.net]);
  return id;
};
const trajet = async (e, p, numero, net) => {
  const id = (await un("insert into trajets (entite_id, partenaire_id, numero, de, vers, prix_adulte) values ($1, $2, $3, 'A', 'B', 500) returning id", [e, p, numero])).id;
  if (net !== undefined) await db.query("insert into trajets_nets (entite_id, trajet_id, net_adulte) values ($1, $2, $3)", [e, id, net]);
  return id;
};
const prive = (e, p, banque, paiement = "") => db.query("insert into partenaires_prives (entite_id, partenaire_id, banque, paiement) values ($1, $2, $3, $4)", [e, p, JSON.stringify(banque), paiement]);
const tache = async (e, p) => (await un("insert into taches (entite_id, partenaire_id, titre) values ($1, $2, 'à voir') returning id", [e, p])).id;
let ref = 0;
const service = async (e, p, prestation, o = {}) => {
  const c = (await un("insert into clients (entite_id, nom) values ($1, 'Client') returning id", [e])).id;
  const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [e, `C-${++ref}`, c])).id;
  const r = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, prestation_id, libelle, montant_vente, personnes) values ($1, $2, $3, $4, 'service', $5, '{\"adultes\":2}') returning id",
    [e, d, p, prestation, o.vente || 2000])).id;
  return { d, r };
};
const entites = async (table, ids) => [...new Set((await q(`select entite_id from ${table} where id = any ($1::uuid[])`, [`{${ids.join(",")}}`])).map((x) => x.entite_id))];
const rpc = async (u, nom, args) => essaie(U[u], `select ${nom}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args);
const transferer = (u, p, vers, o = {}) => rpc(u, "transferer_partenaire", [p, vers, !!o.copier, o.type || null, JSON.stringify(o.genres || {}), o.masquer !== false, !!o.apercu]);
const codes = (l) => (l || []).map((x) => x.code);

console.log("== déplacer un partenaire créé dans la mauvaise entreprise ==");
const p1 = await partenaire(T, { nom: "Bateaux", taxi: true, groupe: "transport" });
const a1 = await tarif(T, p1, { libelle: "Tour", net: 700, details: { genre: "g_taxiaaa" } });
const o1 = await tarif(T, p1, { libelle: "Déjeuner", prix: 200, option_de: [a1] });
const tr1 = await trajet(T, p1, 1, 300);
await prive(T, p1, { compte: "123" }, "virement");
const t1 = await tache(T, p1);
await regler(T, { taxi: { chauffeur_id: p1 } });
let r = await transferer("admin", p1, S, { apercu: true });
ok(r.ok && r.val.tarifs === 2 && r.val.trajets === 1 && r.val.taches === 1 && r.val.nets && r.val.prive && !r.val.deplacer.length, "l'aperçu dit ce qui partira, sans rien bloquer");
ok((await un("select entite_id from partenaires where id = $1", [p1])).entite_id === T, "l'aperçu n'écrit rien");
r = await transferer("editeur", p1, S);
ok(!r.ok && /transfert:/.test(r.err), "sans les droits (supprimer, nets, prix), le déplacement est refusé");
r = await transferer("unseul", p1, S);
ok(!r.ok && /introuvable|droit/.test(r.err), "sans droit sur l'entreprise de départ, refusé");
r = await transferer("sansnets", p1, S, { apercu: true });
ok(r.ok && codes(r.val.deplacer).includes("droit_nets"), "sans le droit des nets, une fiche qui en a ne se déplace pas");
r = await transferer("admin", p1, S, { type: "mer", genres: { g_taxiaaa: "g_secretbb" } });
ok(r.ok && r.val.id === p1, "le déplacement garde la fiche et son identifiant : " + (r.err || "ok"));
ok((await entites("partenaires", [p1]))[0] === S && (await entites("prestations", [a1, o1])).join() === S && (await entites("trajets", [tr1])).join() === S && (await entites("taches", [t1])).join() === S, "fiche, tarifs, trajets et tâche sont chez Secret");
ok((await un("select count(*)::int n from prestations_nets where prestation_id = $1 and entite_id = $2 and net = 700", [a1, S])).n === 1 && (await un("select count(*)::int n from trajets_nets where trajet_id = $1 and entite_id = $2", [tr1, S])).n === 1 && (await un("select count(*)::int n from partenaires_prives where partenaire_id = $1 and entite_id = $2", [p1, S])).n === 1, "les nets et les coordonnées ont suivi");
ok((await un("select option_de::text t from prestations where id = $1", [o1])).t === `{${a1}}`, "l'option reste rattachée à son service");
ok((await un("select details->>'genre' g from prestations where id = $1", [a1])).g === "g_secretbb", "le genre prend celui de la nouvelle entreprise");
ok((await un("select taxi_defaut from partenaires where id = $1", [p1])).taxi_defaut === false && !(await un("select valeur #>> '{taxi,chauffeur_id}' c from reglages where entite_id = $1", [T])).c, "Taxi ne le désigne plus comme chauffeur, et il n'est le chauffeur par défaut nulle part");

console.log("== un partenaire qui a des services se copie ==");
const p2 = await partenaire(T, { nom: "Utilisé" });
const a2 = await tarif(T, p2, { net: 500 });
const b2 = await tarif(T, p2, { prix: 100, option_de: [a2] });
await trajet(T, p2, 2);
const s2 = await service(T, p2, a2);
r = await transferer("admin", p2, S, { apercu: true });
ok(r.ok && codes(r.val.deplacer).includes("reservations") && !r.val.copier.length, "l'aperçu refuse le déplacement et propose la copie");
r = await transferer("admin", p2, S);
ok(!r.ok && /transfert:reservations/.test(r.err) && (await entites("partenaires", [p2]))[0] === T, "le déplacement est refusé, rien ne bouge");
r = await transferer("admin", p2, S, { copier: true });
ok(r.ok && r.val.id !== p2, "la copie naît chez Secret : " + (r.err || "ok"));
const copie = r.val.id;
ok((await un("select actif, entite_id from partenaires where id = $1", [p2])).actif === false, "l'ancienne fiche est masquée");
ok((await un("select count(*)::int n from prestations where partenaire_id = $1 and entite_id = $2", [copie, S])).n === 2 && (await un("select count(*)::int n from trajets where partenaire_id = $1", [copie])).n === 1, "tarifs et trajets copiés");
ok((await un("select count(*)::int n from prestations_nets a join prestations b on b.id = a.prestation_id where b.partenaire_id = $1 and a.net = 500", [copie])).n === 1, "le net est copié");
ok((await un("select count(*)::int n from prestations o join prestations s on s.id = any (o.option_de) where o.partenaire_id = $1 and s.partenaire_id = $1", [copie])).n === 1, "l'option copiée complète le service copié");
ok((await un("select partenaire_id, prestation_id, entite_id from reservations where id = $1", [s2.r])).partenaire_id === p2, "la réservation ne change pas");

console.log("== des tarifs vers un autre partenaire ==");
const p3 = await partenaire(S, { nom: "Trois" });
const p4 = await partenaire(S, { nom: "Quatre" });
const a3 = await tarif(S, p3, { net: 10 });
const o3 = await tarif(S, p3, { prix: 50, option_de: [a3] });
const c3 = await tarif(S, p3);
const transfererT = (u, ids, vers, o = {}) => rpc(u, "transferer_tarifs", [`{${ids.join(",")}}`, vers, !!o.copier, JSON.stringify(o.genres || {}), o.masquer !== false, !!o.apercu]);
r = await transfererT("admin", [a3], p4, { apercu: true });
ok(r.ok && r.val.tarifs === 2 && r.val.options === 1 && !r.val.deplacer.length, "l'option du service part avec lui : " + (r.err || "ok"));
r = await transfererT("admin", [a3], p4);
ok(r.ok && (await un("select count(*)::int n from prestations where id = any ($1::uuid[]) and partenaire_id = $2", [`{${a3},${o3}}`, p4])).n === 2 && (await un("select option_de::text t from prestations where id = $1", [o3])).t === `{${a3}}`, "déplacés ensemble, liés : " + (r.err || "ok"));
const p5 = await partenaire(T, { nom: "Cinq" });
r = await transfererT("admin", [o3], p5);
ok(r.ok && (await un("select option_de::text t, entite_id from prestations where id = $1", [o3])).t === "{}" && (await entites("prestations", [o3]))[0] === T, "une option seule, vers une autre entreprise, perd son lien : " + (r.err || "ok"));
await service(S, p3, c3);
r = await transfererT("admin", [c3], p4);
ok(!r.ok && /transfert:reservations/.test(r.err), "un tarif utilisé ne se déplace pas");
r = await transfererT("admin", [c3], p4, { copier: true });
ok(r.ok && (await un("select actif, partenaire_id from prestations where id = $1", [c3])).actif === false && (await un("select count(*)::int n from prestations where partenaire_id = $1 and actif and libelle = (select libelle from prestations where id = $2)", [p4, c3])).n === 1, "il se copie, l'ancien est masqué : " + (r.err || "ok"));
r = await transfererT("editeur", [c3], p5, { copier: true });
ok(!r.ok && /droit_prix/.test(r.err), "sans « modifier les prix de vente », un tarif chiffré ne se recrée pas ailleurs");

console.log("== fusionner deux fiches ==");
const G = await partenaire(S, { nom: "Ferry Co", contact: { personne: "Ann", telephones: [{ numero: "+66 81 000 0001", whatsapp: true }], emails: ["a@example.test"], zone: "Krabi" }, regles: { checkin: ["30 min avant"] }, notes: "Ancienne fiche" });
const A = await partenaire(S, { nom: "Ferry Company", role: "Ferries", contact: { personne: "Bob", telephones: [{ numero: "+66810000001" }, { numero: "+66 81 000 0002" }], emails: ["b@example.test", "a@example.test"], line: "ferry" }, regles: { checkin: ["30 min avant", "Passeport"], annulation: "48 h" }, notes: "Autre note" });
await prive(S, G, { compte: "111", banque: "KBank" }, "virement");
await prive(S, A, { compte: "222", titulaire: "Bob" }, "espèces");
const at = await tarif(S, A, { net: 300 });
const aopt = await tarif(S, A, { prix: 20, option_de: [at] });
const atr = await trajet(S, A, 9, 100);
const ta = await tache(S, A);
const sa = await service(S, A, at);
const netAvant = await un("select net_prevu, net_prevu_auto, commission_prevue from reservations_nets where reservation_id = $1", [sa.r]);
await db.query("update prestations_nets set net = 999 where prestation_id = $1", [at]);
const avantG = await un("select to_jsonb(p) j from partenaires p where id = $1", [G]);
const avantA = await un("select to_jsonb(p) j from partenaires p where id = $1", [A]);
const privG = (await un("select to_jsonb(p) j from partenaires_prives p where partenaire_id = $1", [G])).j;
const privA = (await un("select to_jsonb(p) j from partenaires_prives p where partenaire_id = $1", [A])).j;
r = await rpc("editeur", "fusionner_partenaires", [G, A, false]);
ok(!r.ok && /fusion:droit_fusion/.test(r.err), "sans le droit de supprimer, pas de fusion");
r = await rpc("admin", "fusionner_partenaires", [G, A, true]);
ok(r.ok && r.val.services === 1 && r.val.tarifs === 2 && r.val.trajets === 1 && r.val.taches === 1, "l'aperçu compte ce qui passera");
r = await rpc("admin", "fusionner_partenaires", [G, A, false]);
ok(r.ok && r.val.id === G, "fusion faite : " + (r.err || "ok"));
ok(!(await un("select id from partenaires where id = $1", [A])) && (await un("select count(*)::int n from prestations where partenaire_id = $1", [G])).n === 2 && (await un("select partenaire_id from trajets where id = $1", [atr])).partenaire_id === G && (await un("select partenaire_id from taches where id = $1", [ta])).partenaire_id === G && (await un("select partenaire_id from reservations where id = $1", [sa.r])).partenaire_id === G, "services, tarifs, trajets et tâches passent sur la fiche gardée");
const netApres = await un("select net_prevu, net_prevu_auto, commission_prevue from reservations_nets where reservation_id = $1", [sa.r]);
ok(JSON.stringify(netAvant) === JSON.stringify(netApres), `le net prévu de la réservation ne bouge pas (${netAvant?.net_prevu})`);
const apres = (await un("select to_jsonb(p) j from partenaires p where id = $1", [G])).j;
const attendu = fusionFiches(avantG.j, avantA.j);
const memes = (x, y) => JSON.stringify(x, Object.keys(x || {}).sort()) === JSON.stringify(y, Object.keys(y || {}).sort());
const stable = (v) => Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v;
for (const k of ["contact", "regles", "contrat", "notes", "role", "nom_thai"]) ok(JSON.stringify(stable(apres[k])) === JSON.stringify(stable(attendu[k])), `la base et l'écran fusionnent pareil : ${k}`);
ok(apres.contact.telephones.length === 2 && apres.contact.emails.length === 2 && /personne : Bob/.test(apres.notes) && /Autre note/.test(apres.notes), "numéros et e-mails réunis, ce qui différait est dans les notes");
const privApres = (await un("select to_jsonb(p) j from partenaires_prives p where partenaire_id = $1", [G])).j;
const privAttendu = fusionPrive(privG, privA, "Ferry Company");
ok(JSON.stringify(stable(privApres.banque)) === JSON.stringify(stable(privAttendu.banque)) && privApres.paiement === privAttendu.paiement && /222/.test(privApres.banque.autre), "l'autre compte bancaire est gardé à part, comme à l'écran");
const trace = r.val.corbeille;
ok(!!(await un("select id from corbeille where id = $1 and table_name = 'partenaires' and liees ->> 'fusion_nom' = 'Ferry Co'", [trace])), "la fiche partie est dans la corbeille");
r = await rpc("admin", "restaurer_catalogue", [trace]);
ok(r.ok, "annuler la fusion : " + (r.err || "ok"));
ok((await un("select partenaire_id from reservations where id = $1", [sa.r])).partenaire_id === A && (await un("select count(*)::int n from prestations where partenaire_id = $1", [A])).n === 2 && (await un("select partenaire_id from trajets where id = $1", [atr])).partenaire_id === A && (await un("select partenaire_id from taches where id = $1", [ta])).partenaire_id === A, "tout revient sur l'autre fiche");
ok((await un("select option_de::text t from prestations where id = $1", [aopt])).t === `{${at}}`, "l'option revient avec son service");
ok(JSON.stringify(stable((await un("select to_jsonb(p) j from partenaires p where id = $1", [G])).j.contact)) === JSON.stringify(stable(avantG.j.contact)) && (await un("select banque from partenaires_prives where partenaire_id = $1", [G])).banque.compte === "111" && !(await un("select banque from partenaires_prives where partenaire_id = $1", [G])).banque.autre, "la fiche gardée retrouve ses informations d'avant");
ok(JSON.stringify(netAvant) === JSON.stringify(await un("select net_prevu, net_prevu_auto, commission_prevue from reservations_nets where reservation_id = $1", [sa.r])), "et le net prévu n'a toujours pas bougé");

console.log("== la corbeille ==");
const p6 = await partenaire(S, { nom: "Six" });
const a6 = await tarif(S, p6, { net: 42, libelle: "Six A" });
const b6 = await tarif(S, p6, { prix: 5, libelle: "Six option", option_de: [a6] });
const tr6 = await trajet(S, p6, 20, 7);
await prive(S, p6, { compte: "COMPTE-SECRET" });
const ta6 = await tache(S, p6);
r = await essaie(U.admin, "delete from partenaires where id = $1", [p6]);
ok(r.ok && !(await un("select id from prestations where id = $1", [a6])), "le partenaire part avec ses tarifs");
ok((await un("select count(*)::int n from corbeille where table_name = 'prestations' and ligne ->> 'partenaire_id' = $1", [p6])).n === 0, "ses tarifs ne sont pas listés un à un : ils sont dans sa ligne");
r = await rpc("admin", "corbeille_catalogue", [S]);
const ligne = r.ok && r.val.find((x) => x.ligne.id === p6);
ok(!!ligne && ligne.type === "partenaires" && ligne.tarifs === 2 && ligne.trajets === 1 && !JSON.stringify(r.val).includes("COMPTE-SECRET") && !JSON.stringify(r.val).includes('"net"'), "la liste le dit, sans net ni compte : " + (r.err || "ok"));
r = await essaie(U.admin, "select liees from corbeille where table_name = 'partenaires'");
ok(!r.ok, "les nets gardés dans la corbeille ne se lisent pas");
r = await rpc("editeur", "corbeille_catalogue", [S]);
ok(!r.ok && /corbeille:droit/.test(r.err), "sans le droit de supprimer, pas de corbeille");
r = await rpc("editeur", "restaurer_catalogue", [ligne.id]);
ok(!r.ok && /corbeille:droit/.test(r.err), "ni de récupération");
r = await rpc("admin", "restaurer_catalogue", [ligne.id]);
ok(r.ok, "récupéré : " + (r.err || "ok"));
ok((await un("select count(*)::int n from prestations where partenaire_id = $1", [p6])).n === 2 && (await un("select net::float n from prestations_nets where prestation_id = $1", [a6])).n === 42 && (await un("select count(*)::int n from trajets_nets where trajet_id = $1", [tr6])).n === 1 && (await un("select banque->>'compte' c from partenaires_prives where partenaire_id = $1", [p6])).c === "COMPTE-SECRET" && (await un("select partenaire_id from taches where id = $1", [ta6])).partenaire_id === p6, "tarifs, nets, trajets, banque et tâche reviennent");
ok((await un("select option_de::text t from prestations where id = $1", [b6])).t === `{${a6}}`, "avec le lien de l'option");
r = await essaie(U.admin, "delete from prestations where id = $1", [a6]);
ok(r.ok && (await un("select option_de::text t from prestations where id = $1", [b6])).t === "{}", "un tarif supprimé sort des options");
const l2 = (await rpc("admin", "corbeille_catalogue", [S])).val.find((x) => x.ligne.id === a6);
ok(l2 && l2.partenaire === "Six", "le tarif supprimé est dans la corbeille, avec son partenaire");
r = await rpc("admin", "restaurer_catalogue", [l2.id]);
ok(r.ok && (await un("select option_de::text t from prestations where id = $1", [b6])).t === `{${a6}}` && (await un("select net::float n from prestations_nets where prestation_id = $1", [a6])).n === 42, "récupéré avec son net et son option : " + (r.err || "ok"));
await essaie(U.admin, "delete from trajets where id = $1", [tr6]);
const l3 = (await rpc("admin", "corbeille_catalogue", [S])).val.find((x) => x.ligne.id === tr6);
await essaie(U.admin, "delete from partenaires where id = $1", [p6]);
r = await rpc("admin", "restaurer_catalogue", [l3.id]);
ok(!r.ok && /partenaire_absent/.test(r.err), "un trajet dont le partenaire est parti attend qu'il revienne");

console.log("== modifier en lot ==");
const p7 = await partenaire(S, { nom: "Sept" });
const x1 = await tarif(S, p7, { prix: 100, net: 60 });
const x2 = await tarif(S, p7, { prix: 200, details: { enfant: 100 } });
const lot = (u, lignes, strict = true) => rpc(u, "tarifs_en_lot", [S, JSON.stringify(lignes), strict]);
const hausse = [
  { id: x1, attendu: { prix_vente: 100, net: 60 }, valeurs: { prix_vente: 110, net: 66, genre: "g_abcdef" } },
  { id: x2, attendu: { prix_vente: 200, enfant: 100, net: null }, valeurs: { prix_vente: 220, enfant: 110, net: 130 } },
];
r = await lot("sansnets", hausse);
ok(!r.ok && (await un("select prix_vente::float p from prestations where id = $1", [x1])).p === 100, "sans le droit des nets, tout est refusé, rien n'est écrit : " + r.err);
r = await lot("editeur", [{ id: x1, attendu: { prix_vente: 100 }, valeurs: { prix_vente: 110 } }]);
ok(!r.ok && /prix de vente/.test(r.err), "sans « modifier les prix », la garde habituelle refuse");
r = await lot("admin", hausse);
ok(r.ok && r.val.modifies === 2, "la hausse s'applique : " + (r.err || "ok"));
ok((await un("select prix_vente::float p, details->>'genre' g from prestations where id = $1", [x1])).g === "g_abcdef" && (await un("select net::float n from prestations_nets where prestation_id = $1", [x2])).n === 130 && (await un("select details->>'enfant' e from prestations where id = $1", [x2])).e === "110", "prix, enfant, net et genre");
await db.query("update prestations set prix_vente = 250 where id = $1", [x2]);
const inverse = hausse.map((l) => ({ id: l.id, attendu: l.valeurs, valeurs: l.id === x1 ? { ...l.attendu, genre: null } : l.attendu }));
r = await lot("admin", inverse);
ok(!r.ok && /lot:change/.test(r.err) && (await un("select prix_vente::float p from prestations where id = $1", [x1])).p === 110, "un tarif changé entre-temps annule tout le lot");
r = await lot("admin", inverse, false);
ok(r.ok && r.val.modifies === 1 && r.val.sautes[0] === x2 && (await un("select prix_vente::float p, details ? 'genre' g from prestations where id = $1", [x1])).g === false && (await un("select prix_vente::float p from prestations where id = $1", [x2])).p === 250, "annuler rend les valeurs d'avant et laisse ce qui a changé depuis");
r = await lot("unseul", [{ id: a1, attendu: { actif: true }, valeurs: { actif: false } }]);
ok(r.ok && (await un("select actif from prestations where id = $1", [a1])).actif === false, "masquer passe par les droits de l'entreprise : " + (r.err || "ok"));

await db.exec("set role anon;");
let refuse = 0;
for (const sql of [`select transferer_partenaire('${p7}', '${T}')`, `select transferer_tarifs(array['${x1}']::uuid[], '${p5}')`, `select fusionner_partenaires('${G}', '${p7}')`, `select corbeille_catalogue('${S}')`, `select restaurer_catalogue('${p7}')`, `select tarifs_en_lot('${S}', '[]')`, `select annuler_transfert('${p7}')`, `select rendre_retrait('${p7}')`]) {
  try { await db.query(sql); } catch { refuse++; }
}
await db.exec("reset role;");
ok(refuse === 8, "un visiteur sans compte n'appelle aucune de ces fonctions");

// ---- Défauts trouvés à la relecture (14.12.2026) ---------------------------------------------------------------------------------
const lien = async (r) => (await un("select r.partenaire_id p, r.prestation_id pr, r.trajet_id t, n.net_prevu::float net, n.commission_prevue::float com from reservations r left join reservations_nets n on n.reservation_id = r.id where r.id = $1", [r]));
const dernier = async (u, e, id) => (await rpc(u, "corbeille_catalogue", [e])).val.find((x) => x.ligne.id === id);
const effacerDossier = (id) => essaie(U.admin, "delete from dossiers where id = $1", [id]);
const revenirDossier = async (id) => essaie(U.admin, "select restaurer_dossier($1)", [(await un("select id from corbeille where table_name = 'dossiers' and ligne ->> 'id' = $1", [id])).id]);
const conversation = async (o) => (await un("insert into whatsapp_conversations (organisation_id, telephone, entite_id, entite_source, partenaire_id, client_id) values ($1, $2, $3, 'manuel', $4, $5) returning id", [ORG, `+6680000${String(++rang).padStart(4, "0")}`, o.e, o.p || null, o.c || null])).id;
const contrepartie = async (o) => (await un("insert into banque_contreparties (organisation_id, compte, genre, partenaire_id, client_id) values ($1, $2, $3, $4, $5) returning id", [ORG, String(100000 + ++rang), o.p ? "partenaire" : "client", o.p || null, o.c || null])).id;
const devisDe = async (e, lignes, type = "devis") => {
  const c = (await un("insert into clients (entite_id, nom) values ($1, 'Devis') returning id", [e])).id;
  const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [e, `C-${++ref}`, c])).id;
  const doc = (await un("insert into documents (entite_id, dossier_id, type, contenu, date_emission) values ($1, $2, $3, $4, current_date) returning id", [e, d, type, JSON.stringify({ lignes })])).id;
  return { d, doc };
};
const lignesDe = async (doc) => (await un("select contenu -> 'lignes' l from documents where id = $1", [doc])).l;

console.log("== 1. récupérer un élément supprimé relie ses services ==");
{
  const p = await partenaire(S, { nom: "Utilisé 1" });
  const a = await tarif(S, p, { net: 500 });
  const t = await trajet(S, p, 31, 100);
  const s = await service(S, p, a);
  const s2 = await service(S, p, null);
  await db.query("update reservations set trajet_id = $1 where id = $2", [t, s2.r]);
  const avant = await lien(s.r), avant2 = await lien(s2.r);
  await essaie(U.admin, "delete from partenaires where id = $1", [p]);
  let x = await rpc("admin", "restaurer_catalogue", [(await dernier("admin", S, p)).id]);
  ok(x.ok && JSON.stringify(await lien(s.r)) === JSON.stringify(avant) && JSON.stringify(await lien(s2.r)) === JSON.stringify(avant2), `partenaire, tarif, trajet et net prévu reviennent sur les services (${JSON.stringify(await lien(s.r))}) ${x.err || ""}`);
  await essaie(U.admin, "delete from prestations where id = $1", [a]);
  ok((await lien(s.r)).pr === null, "le tarif supprimé quitte le service");
  await rpc("admin", "restaurer_catalogue", [(await dernier("admin", S, a)).id]);
  ok(JSON.stringify(await lien(s.r)) === JSON.stringify(avant), "récupéré, il y revient avec son net");
  const autre = await partenaire(S, { nom: "Choisi depuis" });
  await essaie(U.admin, "delete from partenaires where id = $1", [p]);
  await db.query("update reservations set partenaire_id = $1 where id = $2", [autre, s.r]);
  await rpc("admin", "restaurer_catalogue", [(await dernier("admin", S, p)).id]);
  ok((await lien(s.r)).p === autre && (await lien(s2.r)).p === p, "un service confié à un autre entre-temps le garde");

  // Dossier dans la corbeille, dans les trois ordres possibles.
  for (const [nom, gestes] of [
    ["dossier supprimé, fiche supprimée, dossier récupéré, fiche récupérée", ["dossier", "fiche", "rdossier", "rfiche"]],
    ["dossier supprimé, fiche supprimée, fiche récupérée, dossier récupéré", ["dossier", "fiche", "rfiche", "rdossier"]],
    ["fiche supprimée, dossier supprimé, fiche récupérée, dossier récupéré", ["fiche", "dossier", "rfiche", "rdossier"]],
  ]) {
    const q1 = await partenaire(S, {}), a1 = await tarif(S, q1, { net: 7 }), s1 = await service(S, q1, a1);
    await db.query("insert into taches (entite_id, partenaire_id, dossier_id, titre) values ($1, $2, $3, 'du dossier')", [S, q1, s1.d]);
    const voulu = await lien(s1.r);
    let err = "";
    for (const g of gestes) {
      const r1 = g === "dossier" ? await effacerDossier(s1.d) : g === "fiche" ? await essaie(U.admin, "delete from partenaires where id = $1", [q1]) : g === "rdossier" ? await revenirDossier(s1.d) : await rpc("admin", "restaurer_catalogue", [(await dernier("admin", S, q1)).id]);
      if (!r1.ok) err += r1.err;
    }
    const apresL = await lien(s1.r);
    ok(!err && JSON.stringify(apresL) === JSON.stringify(voulu) && (await un("select partenaire_id p from taches where dossier_id = $1", [s1.d])).p === q1, `${nom} : ${err || JSON.stringify(apresL)}`);
  }
}

console.log("== 2. « Annuler » un service supprimé rend le net payé ==");
{
  const rm = await role(S, "saisie", ["clients.lire", "dossiers.lire", "dossiers.ecrire", "partenaires.lire"]);
  U.saisie = (await un("insert into auth.users (email) values ('saisie@test') returning id")).id;
  await db.query("update profils set organisation_id = $1, actif = true where user_id = $2", [ORG, U.saisie]);
  await membre("saisie", S, rm);
  const p = await partenaire(S, {}), a = await tarif(S, p, { net: 500 }), s = await service(S, p, a);
  await db.query("update reservations_nets set net_prevu = 777, net_paye = 777, paye_le = '2026-12-01' where reservation_id = $1", [s.r]);
  const ligne = (await un("select to_jsonb(r) j from reservations r where id = $1", [s.r])).j;
  const nets = async () => (await un("select net_prevu::float v, net_paye::float p, paye_le::text l from reservations_nets where reservation_id = $1", [s.r]));
  const voulu = JSON.stringify(await nets());
  // Comme « Annuler » : la ligne est recréée, puis ce qui était parti avec elle est redemandé.
  const remettre = async (u) => {
    const r1 = await essaie(U[u], "insert into reservations select * from jsonb_populate_record(null::reservations, $1::jsonb)", [JSON.stringify(ligne)]);
    return r1.ok ? rpc(u, "rendre_retrait", [s.r]) : r1;
  };
  let x = await essaie(U.saisie, "delete from reservations where id = $1", [s.r]);
  ok(x.ok && x.n === 1, "un rôle sans le droit des nets supprime un service payé");
  x = await remettre("saisie");
  ok(x.ok && JSON.stringify(await nets()) === voulu, `remis par la même personne, avec son net payé : ${x.err || JSON.stringify(await nets())}`);
  await essaie(U.saisie, "delete from reservations where id = $1", [s.r]);
  await remettre("admin");
  ok(JSON.stringify(await nets()) !== voulu, "le net d'avant ne passe pas à quelqu'un d'autre qui recrée la ligne");
  await db.query("delete from reservations where id = $1", [s.r]);
  const s3 = await service(S, p, a);
  await effacerDossier(s3.d);
  x = await revenirDossier(s3.d);
  ok(x.ok && (await un("select count(*)::int n from reservations_nets where reservation_id = $1", [s3.r])).n === 1, "un dossier supprimé puis récupéré garde ses nets, une seule fois : " + (x.err || "ok"));
  ok(!(await essaie(U.admin, "select liees from corbeille where table_name = 'retrait_service'")).ok, "personne ne lit ce qui est gardé");
}

console.log("== 3, 4 et 5. annuler une fusion rend tout ==");
{
  const G = await partenaire(T, { nom: "Chauffeur G" }), A = await partenaire(T, { nom: "Chauffeur A" });
  await db.query("update partenaires set payer_avant_veille = true, payer_avant_veille_sauf = 'dimanche', checkin_passeport = 'X', tarif_zone = true, taxi_defaut = true where id = $1", [A]);
  const u = (await un("insert into auth.users (email) values ('chauffeur@test') returning id")).id;
  await db.query("update profils set organisation_id = $1, actif = true where user_id = $2", [ORG, u]);
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [u, A]);
  await regler(T, { taxi: { chauffeur_id: A } });
  const a = await tarif(T, A, { net: 100 });
  const s = await service(T, A, a);
  await db.query("update dossiers set apporteur_id = null where id = $1", [s.d]);
  await db.query("insert into taches (entite_id, partenaire_id, dossier_id, titre) values ($1, $2, $3, 'du dossier')", [T, A, s.d]);
  await effacerDossier(s.d);
  const dv = await devisDe(T, [{ id: "l1", kind: "ligne", partenaire_id: A, prestation_id: a, qte: 1 }, { id: "l2", kind: "ligne", partenaire_id: G, qte: 1 }]);
  let r = await rpc("admin", "fusionner_partenaires", [G, A, false]);
  ok(r.ok, "fusion : " + (r.err || "ok"));
  ok((await lignesDe(dv.doc))[0].partenaire_id === G, "4. la ligne du devis désigne la fiche gardée");
  const trace = r.val.corbeille;
  r = await rpc("admin", "restaurer_catalogue", [trace]);
  ok(r.ok && !r.val.garde_modifiee, "annulation : " + (r.err || "ok"));
  ok((await un("select partenaire_id p from partenaires_acces where user_id = $1", [u])).p === A, "3. le compte chauffeur revient sur sa fiche");
  const g = await un("select payer_avant_veille pav, payer_avant_veille_sauf s, checkin_passeport c, tarif_zone z, taxi_defaut t from partenaires where id = $1", [G]);
  ok(!g.pav && g.s === "" && g.c === "" && !g.z && !g.t, "5. les réglages de la fiche gardée reviennent : " + JSON.stringify(g));
  ok((await un("select valeur #>> '{taxi,chauffeur_id}' c from reglages where entite_id = $1", [T])).c === A, "5. le chauffeur par défaut aussi");
  const lignes = await lignesDe(dv.doc);
  ok(lignes[0].partenaire_id === A && lignes[1].partenaire_id === G, "4. seule la ligne qui citait la fiche retirée revient");
  await revenirDossier(s.d);
  ok((await lien(s.r)).p === A && (await un("select partenaire_id p from taches where dossier_id = $1", [s.d])).p === A, "5. le dossier de la corbeille revient avec la bonne fiche");

  // Modifiée depuis : ce champ reste, les autres reviennent.
  const H = await partenaire(S, { nom: "H1", notes: "avant" }), B = await partenaire(S, { nom: "B1", notes: "de B", contact: { zone: "Nord" } });
  const t2 = (await rpc("admin", "fusionner_partenaires", [H, B, false])).val.corbeille;
  await db.query("update partenaires set notes = 'récrites' where id = $1", [H]);
  r = await rpc("admin", "restaurer_catalogue", [t2]);
  const h = await un("select notes, contact from partenaires where id = $1", [H]);
  ok(r.val.garde_modifiee && h.notes === "récrites" && !h.contact.zone, "5. un champ modifié depuis reste, le reste revient, et l'écran le dit");
}

console.log("== 6. fusions en chaîne ==");
{
  const H = await partenaire(S, { nom: "Chaîne H" }), G = await partenaire(S, { nom: "Chaîne G" }), A = await partenaire(S, { nom: "Chaîne A" });
  await tarif(S, A, { net: 5 });
  const t1 = (await rpc("admin", "fusionner_partenaires", [G, A, false])).val.corbeille;
  const t2 = (await rpc("admin", "fusionner_partenaires", [H, G, false])).val.corbeille;
  let r = await rpc("admin", "restaurer_catalogue", [t1]);
  ok(!r.ok && /fusion_suite:Chaîne G/.test(r.err) && !(await un("select id from partenaires where id = $1", [A])) && !!(await un("select id from corbeille where id = $1", [t1])), "annuler la première d'abord est refusé, sans rien consommer : " + r.err);
  await rpc("admin", "restaurer_catalogue", [t2]);
  r = await rpc("admin", "restaurer_catalogue", [t1]);
  ok(r.ok && (await un("select count(*)::int n from prestations where partenaire_id = $1", [A])).n === 1, "dans l'ordre inverse, les deux s'annulent : " + (r.err || "ok"));
}

console.log("== 7 et 10. annuler un changement d'entreprise rend tout ==");
{
  const p = await partenaire(T, { nom: "Parti par erreur", groupe: "transport", taxi: true });
  const a = await tarif(T, p, { details: { genre: "g_propre" } });
  const t = await trajet(T, p, 41);
  await trajet(S, await partenaire(S, { nom: "Déjà là" }), 41);
  await regler(T, { taxi: { chauffeur_id: p } });
  const conv = await conversation({ e: T, p });
  const banque = await contrepartie({ p });
  let r = await transferer("admin", p, S, { apercu: true });
  ok(r.ok && r.val.contreparties === 1, "10. l'aperçu compte les comptes bancaires appris");
  r = await transferer("admin", p, S, { type: "mer", genres: { g_propre: null } });
  ok(r.ok && !!r.val.annulation, "déplacée : " + (r.err || "ok"));
  ok((await un("select partenaire_id p from banque_contreparties where id = $1", [banque])).p === null, "10. le compte bancaire appris ne la désigne plus");
  ok((await un("select count(*)::int n from trajets where entite_id = $1 and numero = 41", [S])).n === 1, "10. le numéro de trajet déjà pris n'est pas doublé");
  r = await rpc("admin", "annuler_transfert", [r.val.annulation]);
  ok(r.ok, "annulé : " + (r.err || "ok"));
  ok((await un("select details ->> 'genre' g from prestations where id = $1", [a])).g === "g_propre", "7. le genre revient");
  ok((await un("select valeur #>> '{taxi,chauffeur_id}' c from reglages where entite_id = $1", [T])).c === p, "7. le chauffeur par défaut revient");
  ok((await un("select partenaire_id p from whatsapp_conversations where id = $1", [conv])).p === p && (await un("select partenaire_id p from banque_contreparties where id = $1", [banque])).p === p, "7. les liens WhatsApp et banque reviennent");
  const f = await un("select entite_id e, groupe, taxi_defaut t from partenaires where id = $1", [p]);
  ok(f.e === T && f.groupe === "transport" && f.t === true && (await un("select numero n from trajets where id = $1", [t])).n === 41, "7. type, taxi par défaut et numéro de trajet aussi");
}

console.log("== 4. un devis en attente bloque le déplacement ==");
{
  const p = await partenaire(T, { nom: "Citée" }), a = await tarif(T, p, {}), p2 = await partenaire(T, { nom: "Autre" });
  const dv = await devisDe(T, [{ id: "x1", kind: "ligne", partenaire_id: p, prestation_id: a, qte: 1 }]);
  let r = await transferer("admin", p, S, { apercu: true });
  ok(r.ok && codes(r.val.deplacer).includes("devis"), "la fiche citée ne se déplace pas");
  r = await rpc("admin", "transferer_tarifs", [`{${a}}`, p2, false, "{}", true, true]);
  ok(r.ok && codes(r.val.deplacer).includes("devis"), "ni son tarif, même dans la même entreprise");
  await db.query("insert into reservations (entite_id, dossier_id, partenaire_id, ligne_id, libelle) values ($1, $2, null, 'x1', 'fait')", [T, dv.d]);
  r = await transferer("admin", p, S, { apercu: true });
  ok(r.ok && !codes(r.val.deplacer).includes("devis"), "le service créé, la ligne ne bloque plus");
}

console.log("== 8. fusion et données bancaires ==");
{
  const G = await partenaire(S, {}), A = await partenaire(S, {});
  await prive(S, A, { compte: "999-AUTRE" });
  let r = await rpc("sansnets", "fusionner_partenaires", [G, A, false]);
  ok(!r.ok && /fusion:droit_nets/.test(r.err) && !(await un("select id from partenaires_prives where partenaire_id = $1", [G])), "sans le droit des nets, aucune donnée bancaire n'est écrite");
  const t = (await rpc("admin", "fusionner_partenaires", [G, A, false])).val.corbeille;
  r = await rpc("sansnets", "restaurer_catalogue", [t]);
  ok(!r.ok && /corbeille:droit_nets/.test(r.err), "ni réécrite par l'annulation");
  r = await rpc("sansnets", "fusionner_partenaires", [await partenaire(S, {}), await partenaire(S, {}), false]);
  ok(r.ok, "sans données bancaires, la fusion reste permise : " + (r.err || "ok"));
}

console.log("== 9. « Annuler » un client supprimé rend tout ==");
{
  const c = (await un("insert into clients (entite_id, nom) values ($1, 'Souvenir') returning id", [S])).id;
  await db.query("insert into agent_memoire (entite_id, client_id, texte) values ($1, $2, 'revient chaque année en décembre')", [S, c]);
  const conv = await conversation({ e: S, c });
  const banque = await contrepartie({ c });
  const ligne = (await un("select to_jsonb(c) j from clients c where id = $1", [c])).j;
  const journal = (await un("select count(*)::int n from agent_memoire_journal where client_id = $1", [c])).n;
  let r = await essaie(U.admin, "delete from clients where id = $1", [c]);
  ok(r.ok && !(await un("select 1 from agent_memoire where client_id = $1", [c])), "supprimé, sa mémoire part avec lui");
  r = await essaie(U.admin, "insert into clients select * from jsonb_populate_record(null::clients, $1::jsonb)", [JSON.stringify(ligne)]);
  if (r.ok) r = await rpc("admin", "rendre_retrait", [c]);
  ok(r.ok && r.val === true, "remis : " + (r.err || "ok"));
  ok((await un("select count(*)::int n from agent_memoire where client_id = $1", [c])).n === 1 && (await un("select count(*)::int n from agent_memoire_journal where client_id = $1", [c])).n === journal, "la mémoire et son journal reviennent");
  ok((await un("select client_id c from whatsapp_conversations where id = $1", [conv])).c === c && (await un("select client_id c from banque_contreparties where id = $1", [banque])).c === c, "la conversation WhatsApp et le compte bancaire le désignent de nouveau");
  await essaie(U.admin, "delete from clients where id = $1", [c]);
  await essaie(U.admin, "insert into clients select * from jsonb_populate_record(null::clients, $1::jsonb)", [JSON.stringify(ligne)]);
  ok(!(await un("select 1 from agent_memoire where client_id = $1", [c])), "réinsérer seul ne remet rien (l'annulation d'une fusion de l'assistant remet elle-même sa mémoire)");
  ok((await rpc("sansnets", "rendre_retrait", [c])).val === false, "ni à une autre personne");
  ok((await rpc("admin", "rendre_retrait", [c])).val === true && (await un("select count(*)::int n from agent_memoire where client_id = $1", [c])).n === 1, "puis la personne qui a supprimé reprend ce qui lui revient");
  await db.exec("begin; select set_config('gestion.effacement', 'oui', true); delete from clients where id = '" + c + "'; commit;");
  ok(!(await un("select 1 from corbeille where table_name = 'retrait_client' and ligne ->> 'id' = $1", [c])), "un effacement de personne ne garde rien");
}

console.log("== un tarif utilisé comme option d'un service ne change pas d'entreprise ==");
{
  const pa = await partenaire(S, {}), base = await tarif(S, pa, { net: 700 }), opt = await tarif(S, pa, { net: 100, option_de: [base] });
  const s = await service(S, pa, base);
  await db.query("update reservations set details = jsonb_build_object('options', jsonb_build_array(jsonb_build_object('prestation_id', $2::text, 'qte', 2))) where id = $1", [s.r, opt]);
  const pb = await partenaire(T, {});
  const essaieT = (apercu) => rpc("admin", "transferer_tarifs", [`{${opt}}`, pb, false, "{}", true, apercu]);
  let r = await essaieT(true);
  ok(r.ok && codes(r.val.deplacer).includes("reservations") && r.val.utilises.length === 1, "l'aperçu compte l'option d'un service : " + (r.err || JSON.stringify(r.val.deplacer)));
  r = await essaieT(false);
  ok(!r.ok && /transfert:reservations/.test(r.err) && (await entites("prestations", [opt]))[0] === S, "le déplacement est refusé");
  await effacerDossier(s.d);
  r = await essaieT(true);
  ok(r.ok && codes(r.val.deplacer).includes("reservations"), "de même quand le dossier est dans la corbeille");
  // La fiche dont un service d'un autre prestataire cite un tarif en option ne part pas non plus.
  const pc = await partenaire(S, {}), extra = await tarif(S, pc, {}), pd = await partenaire(S, {}), s2 = await service(S, pd, await tarif(S, pd, {}));
  await db.query("update reservations set details = jsonb_build_object('options', jsonb_build_array(jsonb_build_object('prestation_id', $2::text, 'qte', 1))) where id = $1", [s2.r, extra]);
  r = await transferer("admin", pc, T, { apercu: true });
  ok(r.ok && codes(r.val.deplacer).includes("reservations"), "la fiche entière non plus");
  await effacerDossier(s2.d);
  r = await transferer("admin", pc, T, { apercu: true });
  ok(r.ok && codes(r.val.deplacer).includes("corbeille"), "même dossier en corbeille");
}

console.log("== la fusion ne récrit pas les lignes d'un document envoyé qui ont leur service ==");
{
  const G = await partenaire(S, {}), A = await partenaire(S, {});
  const lignes = [{ id: "fx1", kind: "ligne", partenaire_id: A, qte: 1 }, { id: "fx2", kind: "ligne", partenaire_id: A, qte: 1 }];
  const envoye = await devisDe(S, lignes, "facture");
  const brouillon = await devisDe(S, [{ id: "fx3", kind: "ligne", partenaire_id: A, qte: 1 }]);
  await db.query("update documents set envoye_le = '2026-12-01' where id = $1", [envoye.doc]);
  for (const [dos, ligne] of [[envoye.d, "fx1"], [brouillon.d, "fx3"]]) await db.query("insert into reservations (entite_id, dossier_id, partenaire_id, ligne_id, libelle) values ($1, $2, $3, $4, 'fait')", [S, dos, A, ligne]);
  const trace = (await rpc("admin", "fusionner_partenaires", [G, A, false])).val.corbeille;
  let l = await lignesDe(envoye.doc);
  ok(l[0].partenaire_id === A, "la ligne envoyée qui a son service reste telle quelle");
  ok(l[1].partenaire_id === G, "celle qui n'a pas encore de service désigne la fiche gardée");
  ok((await lignesDe(brouillon.doc))[0].partenaire_id === G, "un brouillon suit, service ou non");
  await rpc("admin", "restaurer_catalogue", [trace]);
  l = await lignesDe(envoye.doc);
  ok(l[0].partenaire_id === A && l[1].partenaire_id === A, "l'annulation rend les lignes");
}

console.log("== « Annuler » ne rejoue pas un ancien paiement ==");
{
  const p = await partenaire(S, {}), a = await tarif(S, p, { net: 500 });
  const nets = async (r) => un("select net_paye::float p, paye_le::text l from reservations_nets where reservation_id = $1", [r]);
  const preparer = async () => {
    const s = await service(S, p, a);
    await db.query("update reservations_nets set net_paye = 1000, paye_le = '2026-12-01' where reservation_id = $1", [s.r]);
    const ligne = JSON.stringify((await un("select to_jsonb(r) j from reservations r where id = $1", [s.r])).j);
    const supprimer = () => essaie(U.admin, "delete from reservations where id = $1", [s.r]);
    const recreer = () => essaie(U.admin, "insert into reservations select * from jsonb_populate_record(null::reservations, $1::jsonb)", [ligne]);
    await supprimer();
    await recreer();
    return { ...s, supprimer, recreer };
  };
  let s = await preparer();
  await db.query("update reservations_nets set net_paye = 1000, paye_le = '2026-12-02' where reservation_id = $1", [s.r]);
  await db.query("update reservations_nets set net_paye = null, paye_le = null where reservation_id = $1", [s.r]);
  let r = await rpc("admin", "rendre_retrait", [s.r]);
  ok(!r.ok && /corbeille:change/.test(r.err) && (await nets(s.r)).p === null, "un paiement noté puis annulé entre-temps ne revient pas : " + (r.err || r.val));
  s = await preparer();
  await db.query("update reservations_nets set net_paye = 400, paye_le = '2026-12-03' where reservation_id = $1", [s.r]);
  r = await rpc("admin", "rendre_retrait", [s.r]);
  ok(!r.ok && (await nets(s.r)).p === 400, "un paiement noté depuis n'est pas effacé : " + (r.err || r.val));
  s = await preparer();
  await db.query("update reservations set libelle = 'changé' where id = $1", [s.r]);
  r = await rpc("admin", "rendre_retrait", [s.r]);
  ok(!r.ok, "un service modifié depuis ne reprend rien : " + (r.err || r.val));
  s = await preparer();
  await s.supprimer();
  await s.recreer();
  r = await rpc("admin", "rendre_retrait", [s.r]);
  ok(r.ok && r.val === true && (await nets(s.r)).p === null, "une nouvelle suppression oublie l'instantané d'avant : " + (r.err || r.val));
  ok((await un("select count(*)::int n from corbeille where table_name = 'retrait_service' and ligne ->> 'id' = $1", [s.r])).n === 0, "il n'en reste aucun");
  s = await preparer();
  await db.query("update corbeille set supprime_le = now() - interval '6 minutes' where table_name = 'retrait_service' and ligne ->> 'id' = $1", [s.r]);
  r = await rpc("admin", "rendre_retrait", [s.r]);
  ok(r.ok && r.val === false && (await nets(s.r)).p === null, "après cinq minutes, plus de reprise : " + (r.err || r.val));
  // La suppression suivante, même d'une autre entreprise, efface ce qui a expiré.
  const c = (await un("insert into clients (entite_id, nom) values ($1, 'Ailleurs') returning id", [T])).id;
  await db.query("insert into agent_memoire (entite_id, client_id, texte) values ($1, $2, 'note')", [T, c]);
  await essaie(U.admin, "delete from clients where id = $1", [c]);
  await db.query("update corbeille set supprime_le = now() - interval '6 minutes' where table_name = 'retrait_client' and ligne ->> 'id' = $1", [c]);
  const autre = await service(S, p, a);
  await essaie(U.admin, "delete from reservations where id = $1", [autre.r]);
  ok(!(await un("select 1 from corbeille where table_name = 'retrait_client' and ligne ->> 'id' = $1", [c])), "la mémoire d'un client supprimé part à la suppression suivante, quelle que soit l'entreprise");
}

console.log("== retours ==");
horsEtatFinal("retours des migrations 340 à 343", 1);
for (const f of ["retour-343-tarifs-en-lot.sql", "retour-342-fusion-partenaires.sql", "retour-341-transferer-catalogue.sql", "retour-340-corbeille-catalogue.sql"]) await db.exec(lire(f));
ok(!(await un("select 1 from pg_proc where proname in ('transferer_partenaire', 'transferer_tarifs', 'fusionner_partenaires', 'restaurer_catalogue', 'corbeille_catalogue', 'tarifs_en_lot', 'archiver_catalogue', 'annuler_transfert', 'devis_en_attente', 'services_lies', 'relier_services', 'changer_partenaire_corbeille', 'garder_retrait_service', 'garder_retrait_client', 'rendre_retrait', 'temoigner_retrait')")), "les retours retirent tout");

console.log(echecs ? `== ${echecs} ECHEC(S) ==` : "== tout est bon ==");
process.exit(echecs ? 1 : 0);
