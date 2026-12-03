// Vérifie l'Assistant comptable contre une vraie base Postgres en mémoire (schema.sql, données de départ, TOUTES les migrations, puis la
// migration des discussions réservées) : 1. la réservation d'une discussion (ce que l'équipe ne relit plus, ce qui ne se contourne pas, le
// retour arrière) ; 2. la source de lecture des outils comptables (compta-source.js) avec la session et les règles RLS de la personne : les
// chiffres sortent, ceux d'une autre organisation jamais, ni ceux qu'un droit ferme. Données inventées. Rien ne touche la production.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   GESTION_SQL=<repo>/docs/gestion/ node verif-agent-discussions-reservees.mjs
import { PGlite } from "@electric-sql/pglite";
import { migrations as listeMigrations, horsEtatFinal, autour, retoursApres, empreinte } from "./verif-migrations.mjs";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const AGENT = pathToFileURL(path.resolve(W, "../../supabase/functions/agent") + "/").href;
const { creerSourceBanque } = await import(`${AGENT}banque-source.js`);
const { creerSourceCompta } = await import(`${AGENT}compta-source.js`);
const { OUTILS_COMPTA, executerCompta, paiementsCandidats } = await import(`${AGENT}compta-lecture.js`);
const { executer, memoDepuis, outilsDuContexte } = await import(`${AGENT}outils.js`);
const { droitsAReserver } = await import(`${AGENT}banque-lecture.js`);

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
const migrations = listeMigrations(W);
const MIGRATION = "migration-262-discussions-reservees.sql";
const RETOUR = "retour-262-discussions-reservees.sql";
const { avant, apres } = autour(migrations, MIGRATION);

// Comme l'API de la base : dates en texte AAAA-MM-JJ, montants en nombres.
const db = new PGlite({ parsers: { 1082: (v) => v, 1114: (v) => v, 1184: (v) => v, 1700: (v) => Number(v) } });
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avant) await db.exec(lire(f));
const SANS_262 = await empreinte(db, { donnees: false });
for (const f of [MIGRATION, ...apres]) await db.exec(lire(f));
ok(true, `toutes les migrations passent (${migrations.length}, jusqu'à ${migrations[migrations.length - 1]})`);
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];

// ---- Le « sb » : supabase-js en SQL, joué avec la session de la personne ------------------------------------------------------------------
let file = Promise.resolve();
// Un refus attendu ne doit pas bloquer les requêtes suivantes de la file.
const sous = (userId, fn) => (file = file.catch(() => {}).then(async () => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try { return await fn(); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}));
function filtre(op, col, v, p) {
  const c = `"${col}"`;
  if (op === "eq") return (p.push(v), `${c} = $${p.length}`);
  if (op === "in") return (p.push(v), `${c} = any($${p.length})`);
  if (op === "gte") return (p.push(v), `${c} >= $${p.length}`);
  if (op === "lte") return (p.push(v), `${c} <= $${p.length}`);
  if (op === "contains") return (p.push(v), `${c} @> $${p.length}`);
  throw new Error(`filtre inconnu ${op}`);
}
function ou(texte, p) {
  const morceaux = []; let prof = 0, debut = 0;
  for (let i = 0; i < texte.length; i++) { if (texte[i] === "(") prof++; if (texte[i] === ")") prof--; if (texte[i] === "," && !prof) (morceaux.push(texte.slice(debut, i)), (debut = i + 1)); }
  morceaux.push(texte.slice(debut));
  return "(" + morceaux.map((m) => { const e = /^and\((.*)\)$/.exec(m); return "(" + (e ? e[1].split(",") : [m]).map((x) => { const [col, op, val] = x.split("."); return filtre(op, col, val, p); }).join(" and ") + ")"; }).join(" or ") + ")";
}
const colonnes = (liste) => liste.split(",").map((x) => x.trim()).map((x) => { const m = /^(\w+):(\w+)->>(\w+)$/.exec(x); return m ? `${m[2]} ->> '${m[3]}' as ${m[1]}` : x; }).join(", ");
function creerSb(userId) {
  const builder = (kind, cible, args) => {
    const q = { cols: "*", where: [], p: [], ordre: [], lim: null, de: null, a: null, args };
    const b = {
      select: (c) => ((q.cols = colonnes(c)), b),
      eq: (c, v) => (q.where.push(filtre("eq", c, v, q.p)), b),
      in: (c, v) => (q.where.push(filtre("in", c, v, q.p)), b),
      gte: (c, v) => (q.where.push(filtre("gte", c, v, q.p)), b),
      lte: (c, v) => (q.where.push(filtre("lte", c, v, q.p)), b),
      contains: (c, v) => (q.where.push(filtre("contains", c, v, q.p)), b),
      or: (t) => (q.where.push(ou(t, q.p)), b),
      order: (c, o = {}) => (q.ordre.push(`"${c}" ${o.ascending === false ? "desc" : "asc"}`), b),
      limit: (n) => ((q.lim = n), b),
      range: (de, a) => ((q.de = de), (q.a = a), b),
      then: (res, rej) => sous(userId, async () => {
        try {
          let sql, p = q.p;
          if (kind === "from") sql = `select ${q.cols} from ${cible}${q.where.length ? " where " + q.where.join(" and ") : ""}`;
          else { p = Object.values(args); sql = `select * from ${cible}(${Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(", ")})`; }
          if (q.ordre.length) sql = kind === "from" ? `${sql} order by ${q.ordre.join(", ")}` : `select * from (${sql}) t order by ${q.ordre.join(", ")}`;
          if (q.a !== null) sql += ` limit ${q.a - q.de + 1} offset ${q.de}`;
          else if (q.lim) sql += ` limit ${q.lim}`;
          let r = await db.query(sql, p);
          let data = r.rows;
          // Une fonction qui rend un ensemble (setof) donne un tableau, vide compris, comme l'API de la base ; les autres, leur valeur.
          if (kind === "rpc" && r.fields.length === 1 && r.fields[0].name === cible && cible !== "banque_parts_disparues") data = r.rows[0][cible];
          return { data, error: null };
        } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
      }).then(res, rej),
    };
    return b;
  };
  return { from: (t) => builder("from", t), rpc: (n, a = {}) => builder("rpc", n, a) };
}

// Rejouée à sa place : elle est idempotente.
await db.exec(lire(MIGRATION));
await db.exec(lire(MIGRATION));
ok(true, `${MIGRATION} passe, deux fois de suite`);

// ---- Deux agences, des comptes, des services ------------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
const ent = async (slug) => (await un("select id from entites where organisation_id = $1 and slug = $2", [Z, slug])).id;
const SECRET = await ent("secret");
const ZTP = await ent("ztp");
const ORG_B = (await un("insert into organisations (nom, options) values ('Autre agence', '{banque}') returning id")).id;
const ENT_B = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise B', 'principale', $1) returning id", [ORG_B])).id;
await db.query("insert into reglages (entite_id, valeur) values ($1, $2::jsonb) on conflict (entite_id) do update set valeur = reglages.valeur || $2::jsonb", [ENT_B, JSON.stringify({ devise: "THB", fonctionnement: "excursions" })]);
await db.query("update reglages set valeur = valeur || $2::jsonb where entite_id = $1", [SECRET, JSON.stringify({ devise: "THB", fonctionnement: "excursions", agent_ia: true, fiduciaire: { actif: true, disponible: true, releves: true } })]);
await db.query("update reglages set valeur = valeur || '{\"devise\":\"CHF\"}'::jsonb where entite_id = $1", [ZTP]);

const compte = async (email, org, entites, permissions, portee = "toute") => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, actif = true where user_id = $1", [id, org]);
  for (const e of entites) {
    const r = (await un("insert into roles (entite_id, nom, permissions, portee) values ($1, $2, $3, $4) returning id", [e, `${email} ${e}`, permissions, portee])).id;
    await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [id, e, r]);
  }
  return id;
};
const BASE = ["clients.lire", "dossiers.lire", "dossiers.ecrire", "partenaires.lire"];
const TOUT = [...BASE, "partenaires.nets", "finances.voir", "analytics.voir", "journal.voir", "fiduciaire.gerer", "fiduciaire.preparer", "reglages.ecrire"];
const nani = await compte("nani@essai.local", Z, [SECRET, ZTP], TOUT);
const adminSansNets = await compte("admin@essai.local", Z, [SECRET], [...BASE, "reglages.ecrire"]);
const seulementZtp = await compte("ztp@essai.local", Z, [ZTP], [...BASE, "finances.voir"]);
const agenceB = await compte("b@essai.local", ORG_B, [ENT_B], TOUT);

const partenaire = (await un("insert into partenaires (entite_id, nom, contact) values ($1, 'Bateaux Exemple', '{}'::jsonb) returning id", [SECRET])).id;
let rang = 0;
async function service(entite, { jour, vente = 3000, surPlace = false, nets = {} }) {
  const c = (await un("insert into clients (entite_id, prenom, nom) values ($1, 'Léa', 'Exemple') returning id", [entite])).id;
  const d = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, $2, $3) returning id", [entite, `2026-${String(++rang).padStart(4, "0")}`, c])).id;
  const r = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, personnes, statut, montant_vente, paye_sur_place, details) values ($1, $2, $3, 'Sortie bateau', $4, '{\"adultes\":2}'::jsonb, 'confirme', $5, $6, '{}'::jsonb) returning id", [entite, d, entite === SECRET ? partenaire : null, jour, vente, surPlace])).id;
  await db.query("delete from reservations_nets where reservation_id = $1", [r]);
  await db.query("insert into reservations_nets (entite_id, reservation_id, net_prevu, net_paye, paye_le, commission_prevue, commission_recue, commission_recue_le) values ($1, $2, $3, $4, $5, $6, $7, $8)", [entite, r, nets.net ?? null, nets.paye ?? null, nets.paye_le ?? null, nets.prevue ?? null, nets.recue ?? null, nets.recue_le ?? null]);
  return { r, d };
}
await service(SECRET, { jour: "2026-11-05", surPlace: true, nets: { prevue: 500 } });
await service(SECRET, { jour: "2026-11-06", surPlace: true, nets: { prevue: 800, recue: 800, recue_le: "2026-11-20" } });
await service(SECRET, { jour: "2026-11-07", nets: { net: 1400, paye: 400, paye_le: "2026-11-08" } });
await service(ENT_B, { jour: "2026-11-07", surPlace: true, nets: { prevue: 98765 } });

// ---- 1. La réservation d'une discussion -------------------------------------------------------------------------------------------------
console.log("1. discussions réservées");
// La 262 n'ajoute que des politiques restrictives : agent_ma_conversation et son verrou d'option (162) restent à l'identique.
const MA = "fonction agent_ma_conversation(uuid)";
const AVEC_262 = await empreinte(db, { donnees: false });
const defMienne = (await un("select pg_get_functiondef('public.agent_ma_conversation(uuid)'::regprocedure) d")).d;
ok(AVEC_262[MA] === SANS_262[MA] && /option_active/.test(defMienne), "agent_ma_conversation n'est pas réécrite et garde le verrou d'option");
const convB = (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Option') returning id", [ENT_B, agenceB])).id;
const voitB = async () => (await sous(agenceB, async () => (await db.query("select id from agent_conversations where id = $1", [convB])).rows)).length;
await db.query("update organisations set options = '{banque}' where id = $1", [ORG_B]);
const sansOption = await voitB();
await db.query("update organisations set options = '{banque,assistant}' where id = $1", [ORG_B]);
const avecOption = await voitB();
await db.query("update organisations set options = '{banque}' where id = $1", [ORG_B]);
ok(sansOption === 0 && avecOption === 1, `option « assistant » éteinte : invisible (${sansOption}) ; allumée : lisible (${avecOption})`);
const sql = (userId, texte, p = []) => sous(userId, async () => (await db.query(texte, p)).rows);
const conv = (await sql(nani, "insert into agent_conversations (entite_id, titre, droits_requis) values ($1, 'Point de novembre', array['x:y']) returning id, droits_requis", [SECRET]))[0];
ok(conv.droits_requis.length === 0, "la liste ne se pose pas à l'ouverture");
await sql(nani, "insert into agent_messages (conversation_id, role, contenu) values ($1, 'assistant', $2::jsonb)", [conv.id, JSON.stringify([{ type: "text", text: "Commissions à recevoir : 500 THB" }])]);
const lit = async (qui) => ({
  conv: (await sql(qui, "select id from agent_conversations where id = $1", [conv.id])).length,
  messages: (await sql(qui, "select id from agent_messages where conversation_id = $1", [conv.id])).length,
  cherche: (await sql(qui, "select * from chercher_agent($1, 'Commissions')", [SECRET])).length,
});
ok(JSON.stringify(await lit(adminSansNets)) === '{"conv":1,"messages":1,"cherche":1}', "avant réservation : l'équipe lit (comme avant)");
const reserver = async (qui, droits) => (await sql(qui, "select reserver_agent_conversation($1, $2) r", [conv.id, droits]))[0].r;
ok((await reserver(adminSansNets, [`${SECRET}:partenaires.nets`])) === false, "on n'exige pas un droit qu'on n'a pas");
ok((await reserver(agenceB, [`${ENT_B}:partenaires.nets`])) === false, "une autre agence ne réserve rien ici");
ok((await reserver(nani, ["n'importe quoi"])) === false, "un élément illisible : refus");
ok((await reserver(nani, [])) === false, "une liste vide ne réserve rien");
ok((await reserver(nani, [`${SECRET}:partenaires.nets`, `${SECRET}:voit_tout`])) === true, "la propriétaire réserve");
ok(JSON.stringify(await lit(nani)) === '{"conv":1,"messages":1,"cherche":1}', "elle relit sa discussion");
ok(JSON.stringify(await lit(adminSansNets)) === '{"conv":0,"messages":0,"cherche":0}', "l'administratrice sans les nets ne lit plus rien : ni la discussion, ni les messages, ni la recherche");
let refuse = false;
try { await sql(adminSansNets, "insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[]'::jsonb)", [conv.id]); } catch { refuse = true; }
ok(refuse, "elle n'y écrit pas non plus");
await sql(nani, "update agent_conversations set droits_requis = '{}', titre = 'Renommée' where id = $1", [conv.id]);
ok((await un("select droits_requis d from agent_conversations where id = $1", [conv.id])).d.length === 2, "l'écran ne peut pas vider la liste");
ok((await reserver(nani, [`${ZTP}:finances.voir`])) === true && (await un("select droits_requis d from agent_conversations where id = $1", [conv.id])).d.length === 3, "la liste s'allonge, sans doublon");
await db.query("update roles set permissions = array_remove(permissions, 'partenaires.nets') where id in (select role_id from membres where user_id = $1 and entite_id = $2)", [nani, SECRET]);
ok((await lit(nani)).conv === 0, "droit retiré : la propriétaire ne relit plus les siennes non plus");
await db.query("update roles set permissions = permissions || '{partenaires.nets}' where id in (select role_id from membres where user_id = $1 and entite_id = $2)", [nani, SECRET]);

// Portée « mes dossiers » (RD-04) : ses réponses ne se relisent que par elle ou par qui voit toute l'entreprise, même rangées dans une autre
// entreprise qu'administre quelqu'un de portée limitée.
const portee = "mes_dossiers";
const equipeZtp = [...BASE, "reglages.ecrire"];
const roleDe = async (qui, e, permissions, p) => {
  const r = (await un("insert into roles (entite_id, nom, permissions, portee) values ($1, $2, $3, $4) returning id", [e, `${qui} ${e} ${p}`, permissions, p])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [qui, e, r]);
};
const limitee = await compte("limitee@essai.local", Z, [], []);
await roleDe(limitee, SECRET, BASE, portee);
await roleDe(limitee, ZTP, BASE, "toute");
const autreLimitee = await compte("autre@essai.local", Z, [], []);
await roleDe(autreLimitee, SECRET, [...BASE, "partenaires.nets"], portee);
await roleDe(autreLimitee, ZTP, equipeZtp, "toute");
const convL = (await sql(limitee, "insert into agent_conversations (entite_id, titre) values ($1, 'Mes dossiers') returning id", [ZTP]))[0].id;
const voitL = async (qui) => (await sql(qui, "select id from agent_conversations where id = $1", [convL])).length;
await sql(limitee, "insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[]'::jsonb)", [convL]);
ok((await voitL(autreLimitee)) === 1, "avant réservation, l'administratrice de ZTP la lit");
ok((await sql(limitee, "select reserver_agent_conversation($1, $2) r", [convL, [`${SECRET}:dossiers.lire`, `${SECRET}:portee`]]))[0].r === true, "portée limitée : réservation « portée »");
ok((await voitL(limitee)) === 1 && (await voitL(autreLimitee)) === 0, "elle la relit, l'autre personne de portée limitée non");
ok((await sql(autreLimitee, "select id from agent_messages where conversation_id = $1", [convL])).length === 0, "ni ses messages");
ok((await voitL(nani)) === 1 || !(await sql(nani, "select agent_voit_equipe($1) v", [ZTP]))[0].v, "qui voit toute l'entreprise la relit si elle voit l'équipe");

// La purge des 90 jours efface aussi une discussion devenue illisible à sa propriétaire (RD-10).
await db.query("update agent_conversations set maj_le = now() - interval '200 days' where id = $1", [convL]);
await db.query("delete from membres where user_id = $1 and entite_id = $2", [limitee, SECRET]);
ok((await voitL(limitee)) === 0, "droit retiré : illisible");
await db.query("update profils set actif = false where user_id = $1", [limitee]);
await db.query("update agent_conversations set maj_le = now() - interval '200 days' where id = $1", [convL]);
await sql(limitee, "select purger_agent_conversations(7)");
ok((await un("select count(*)::int n from agent_conversations where id = $1", [convL])).n === 1, "compte désactivé : la purge n'efface rien (RD-16)");
await db.query("update profils set actif = true where user_id = $1", [limitee]);
await db.query("update agent_conversations set maj_le = now() - interval '10 days' where id = $1", [convL]);
await sql(limitee, "select purger_agent_conversations(7)");
ok((await un("select count(*)::int n from agent_conversations where id = $1", [convL])).n === 1, "plancher de 90 jours : une discussion de 10 jours reste");
await db.query("update agent_conversations set maj_le = now() - interval '200 days' where id = $1", [convL]);
await sql(limitee, "select purger_agent_conversations(90)");
ok((await un("select count(*)::int n from agent_conversations where id = $1", [convL])).n === 0, "et pourtant purgée");

// Les droits se calculent une fois par requête, pas par ligne (RD-03) : le plan les place en « InitPlan ».
const plan = JSON.stringify(await sql(nani, "explain select id from agent_messages where conversation_id = $1", [conv.id]));
ok(/InitPlan/.test(plan), "les messages : la liste des discussions fermées est calculée une fois par requête");

// ---- 2. La source de lecture, avec la session et les règles RLS -----------------------------------------------------------------------------
console.log("2. outils comptables sur la base");
function contexte(userId, org = Z) {
  const sb = creerSb(userId);
  const banque = creerSourceBanque({ sb, organisation: org, candidats: paiementsCandidats });
  return { compta: { ...creerSourceCompta({ sb, organisation: org, banque }), outils: OUTILS_COMPTA, executer: executerCompta }, banque, aujourdhui: "2026-12-03", permissions: [], reglages: {}, charger: async () => [], reserver: async () => true, droitsStricts: banque.droitsStricts };
}
const outil = async (userId, nom, entree, org) => {
  const r = await executerCompta(nom, entree, contexte(userId, org));
  return { ...r, texte: JSON.stringify(r.resultat) };
};
const VIDE = { vue: "", mois: "", partenaire: "", entreprise: "" };
let r = await outil(nani, "compta_dus", VIDE);
const secret = r.resultat.entreprises.find((e) => e.commissions_a_recevoir);
ok(secret && secret.commissions_a_recevoir.commission_total === 500, `commission à recevoir : 500 (${secret && secret.commissions_a_recevoir.commission_total})`);
ok(secret && secret.nets_a_payer.net_total_reste === 1000, `net à payer : 1000 (${secret && secret.nets_a_payer.net_total_reste})`);
ok(!r.texte.includes("98765"), "rien de l'autre agence");
const aTenir = droitsAReserver("compta_dus", await contexte(nani).droitsStricts());
ok(aTenir.includes(`${SECRET}:partenaires.nets`) && aTenir.includes(`${SECRET}:voit_tout`) && aTenir.includes(`${ZTP}:finances.voir`), "la déclaration de l'outil dit d'avance les droits à tenir");
for (const [nom, entree] of [["compta_mois", { mois: "2026-11", entreprise: "" }], ["compta_a_boucler", { mois: "2026-11", entreprise: "" }], ["compta_fiduciaire", { mois: "2026-11", entreprise: "" }], ["compta_detail", { recherche: "Bateaux", entreprise: "" }]]) {
  r = await outil(nani, nom, entree);
  ok(!r.resultat.erreur && !r.texte.includes("98765"), `${nom} lit la base sans erreur ni autre agence (${r.resultat.erreur || r.texte.length + " caractères"})`);
}
r = await outil(nani, "compta_mois", { mois: "2026-11", entreprise: "" });
ok(r.texte.includes('"commission_recue":{"montant":800'), "point du mois : 800 de commission reçue (statistiques)");
r = await outil(nani, "compta_fiduciaire", { mois: "2026-11", entreprise: "" });
ok(/"factures":\[\{"devise":"THB","nombre":1,"montant":800\}\]/.test(r.texte), `fiduciaire : une facture de 800 à émettre (${r.texte.slice(0, 200)})`);
r = await outil(nani, "compta_detail", { recherche: "2026-0002", entreprise: "" });
ok(r.texte.includes('"montant_qui_revient_a_l_agence":800') && r.texte.includes('"historique"'), "détail : le calcul de la base et le journal");
for (const [qui, libelle] of [[adminSansNets, "sans les nets"], [seulementZtp, "droits dans ZTP seulement"]]) {
  for (const o of OUTILS_COMPTA) {
    const entree = o.name === "compta_dus" ? VIDE : o.name === "compta_detail" ? { recherche: "Bateaux", entreprise: "" } : { mois: "2026-11", entreprise: "" };
    r = await outil(qui, o.name, entree);
    ok(!/commission_prevue|net_total|"net_reste"|"commission_reste"|\b(500|800|1400)\b/.test(r.texte), `${o.name}, ${libelle} : aucun net ni commission`);
  }
}
r = await outil(agenceB, "compta_dus", VIDE, Z);
ok(r.resultat.entreprises.length === 0 && !r.texte.includes("Bateaux"), "une personne d'une autre agence ne lit aucune ligne de celle-ci");
// Par l'exécuteur de la fonction : sans réservation possible, rien n'est rendu.
const sansReserve = { ...contexte(nani), reserver: async () => false };
const refusee = await executer("compta_dus", VIDE, sansReserve, memoDepuis([]));
ok(refusee.contenu.erreur === "discussion_non_reservee" && !JSON.stringify(refusee.contenu).includes("500"), "discussion non réservée : aucun chiffre");
ok(outilsDuContexte(contexte(nani)).filter((o) => o.name.startsWith("compta_")).length === 5, "les cinq outils sont proposés");

// Noté mais introuvable en banque, avec les vraies lectures (relevés gardés, parts, paiements, réponses) : le cas du 22.11, noms fictifs.
console.log("2 bis. noté mais introuvable en banque");
const chef = await compte("chef@essai.local", Z, [SECRET], TOUT);
await db.query("update profils set super_admin = true where user_id = $1", [chef]);
await db.query("update organisations set options = options || '{banque}' where id = $1 and not ('banque' = any (options))", [Z]);
const quad = (await un("insert into partenaires (entite_id, nom, contact) values ($1, 'Quad Exemple', '{}'::jsonb) returning id", [SECRET])).id;
const fiche = await service(SECRET, { jour: "2026-11-20", surPlace: true, nets: { prevue: 600, recue: 600, recue_le: "2026-11-21" } });
await db.query("update reservations set partenaire_id = $2 where id = $1", [fiche.r, quad]);
await db.query("update reservations_nets set commission_recue_moyen = 'virement' where reservation_id = $1", [fiche.r]);
const cpt = (await un("insert into banque_comptes (organisation_id, entite_id, banque, libelle, numero, devise) values ($1, $2, 'Banque Essai', 'Courant', '111-1-11111-1', 'THB') returning id", [Z, ZTP])).id;
const imp = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin, statut, demande_le) values ($1, $2, $3, '2026-11', 'xls', repeat('b', 64), 0, 1600, 'garde', '2026-12-01') returning id", [Z, ZTP, cpt])).id;
await db.query("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, heure, code, description, montant, solde, contrepartie, empreinte, statut) values ($1, $2, $3, $4, 1, '2026-11-22', '10:00', 'NBSDT', 'TR fr QUAD EXEMPLE', 1600, 1600, $5, 'q1', 'a_expliquer')", [imp, cpt, Z, ZTP, { nom: "Quad Exemple", compte: "7000999999" }]);
r = await outil(chef, "compta_a_boucler", { mois: "2026-11", entreprise: "" });
const constat = (r.resultat.constats || []).find((c) => c.montant === 600);
ok(!!constat && /resteraient à expliquer/.test(constat.solutions[0].raison || "") && /1.?000/.test(constat.solutions[0].raison), `la commission de 600 se propose sur l'entrée de 1 600 (${constat ? constat.solutions[0].proposition : r.resultat.controles_banque_non_faits || r.texte.slice(0, 300)})`);
r = await outil(nani, "compta_a_boucler", { mois: "2026-11", entreprise: "" });
ok(!!r.resultat.controles_banque_non_faits, "sans la Banque de toutes les entreprises : ce qui n'est pas vérifié se dit");
// Membre de Secret seulement, avec la Banque : le compte de ZTP lui est invisible. « Non vérifiable », jamais « introuvable » (RD-06). La
// réponse vient de la fonction de la migration 261, comme à l'écran.
const secretSeul = await compte("secretseul@essai.local", Z, [SECRET], [...TOUT, "banque.voir"]);
ok(JSON.stringify((await sql(secretSeul, "select banque_devises_cachees($1) v", [Z]))[0].v) === '["THB"]', "la base dit qu'un compte en THB lui échappe");
r = await outil(secretSeul, "compta_a_boucler", { mois: "2026-11", entreprise: "" });
ok((r.resultat.controles_banque_non_faits || []).some((x) => /Non vérifiable avec vos droits/.test(x)) && !(r.resultat.constats || []).some((c) => /introuvable|n'est rattaché/.test(c.constat + c.verifie)), `compte invisible : « non vérifiable avec vos droits » (${JSON.stringify(r.resultat.controles_banque_non_faits || "")})`);

// Un nom de salarié sur une ligne qui ne dit pas « salaire » (RD-01) : qui voit les salaires réserve aussi ce droit, avant de lire.
const paie = await compte("paie@essai.local", Z, [SECRET, ZTP], [...TOUT, "banque.voir", "salaires.voir"]);
const sansPaie = await compte("sanspaie@essai.local", Z, [SECRET, ZTP], [...TOUT, "banque.voir", "reglages.ecrire"]);
const convP = (await sql(paie, "insert into agent_conversations (entite_id, titre) values ($1, 'Virements') returning id", [SECRET]))[0].id;
const ctxP = { ...contexte(paie), reserver: async (liste) => (await sql(paie, "select reserver_agent_conversation($1, $2) r", [convP, liste]))[0].r };
const lue = await executer("banque_mouvements", { mois: "2026-11", compte: "", statut: "", sens: "", montant: "", recherche: "", entreprise: "" }, ctxP, memoDepuis([]));
ok(!lue.erreur, `la lecture passe après réservation (${lue.contenu.erreur || "ok"})`);
ok((await sql(sansPaie, "select id from agent_conversations where id = $1", [convP])).length === 0, "sans « salaires.voir », la discussion ne se relit pas, quel que soit le contenu");

// ---- 3. Retour arrière --------------------------------------------------------------------------------------------------------------------
console.log("3. retour");
horsEtatFinal("retour arrière de la migration 262, puis rejeu", 3);
for (const f of retoursApres(migrations, MIGRATION, W)) await db.exec(lire(f));
await db.exec(lire(RETOUR));
await db.exec(lire(RETOUR));
const REVENU = await empreinte(db, { donnees: false });
const ecarts = [...new Set([...Object.keys(SANS_262), ...Object.keys(REVENU)])].filter((k) => SANS_262[k] !== REVENU[k]);
ok(!ecarts.length, `le retour rend le schéma d'avant la 262${ecarts.length ? ` ; écarts : ${ecarts.slice(0, 8).join(", ")}` : ""}`);
ok((await un("select count(*)::int n from information_schema.columns where table_name = 'agent_conversations' and column_name = 'droits_requis'")).n === 0, "la colonne est partie");
ok((await un("select count(*)::int n from agent_conversations where id = $1", [conv.id])).n === 0, "les discussions réservées sont supprimées, jamais rouvertes à l'équipe");
await db.exec(lire(MIGRATION));
ok(true, "la migration repasse après le retour");

console.log(echecs ? `\n${echecs} ECHEC(S)` : "\nTout passe.");
process.exit(echecs ? 1 : 0);
