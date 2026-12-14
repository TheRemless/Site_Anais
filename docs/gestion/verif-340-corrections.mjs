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
const TOUT = ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire", "dossiers.supprimer", "taches.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix", "partenaires.nets", "partenaires.supprimer"];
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
for (const sql of [`select transferer_partenaire('${p7}', '${T}')`, `select transferer_tarifs(array['${x1}']::uuid[], '${p5}')`, `select fusionner_partenaires('${G}', '${p7}')`, `select corbeille_catalogue('${S}')`, `select restaurer_catalogue('${p7}')`, `select tarifs_en_lot('${S}', '[]')`]) {
  try { await db.query(sql); } catch { refuse++; }
}
await db.exec("reset role;");
ok(refuse === 6, "un visiteur sans compte n'appelle aucune de ces fonctions");

console.log("== retours ==");
horsEtatFinal("retours des migrations 340 à 343", 1);
for (const f of ["retour-343-tarifs-en-lot.sql", "retour-342-fusion-partenaires.sql", "retour-341-transferer-catalogue.sql", "retour-340-corbeille-catalogue.sql"]) await db.exec(lire(f));
ok(!(await un("select 1 from pg_proc where proname in ('transferer_partenaire', 'transferer_tarifs', 'fusionner_partenaires', 'restaurer_catalogue', 'corbeille_catalogue', 'tarifs_en_lot', 'archiver_catalogue')")), "les retours retirent tout");

console.log(echecs ? `== ${echecs} ECHEC(S) ==` : "== tout est bon ==");
process.exit(echecs ? 1 : 0);
