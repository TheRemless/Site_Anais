// Vérifie les migrations 250 à 253 (lot V6 : statut d'organisation, lecture seule, suspension, abonnement, liste de l'éditeur) sur un Postgres
// en mémoire, toutes les migrations jouées. Organisations inventées : Alizé (Lisbonne), Bora (Bangkok) et Zwald, l'organisation éditrice.
// Chaque essai a son témoin : le même geste chez une agence active, ou avant le passage.
// 1. l'organisation éditrice ne peut pas sortir de « actif », par aucun chemin ; mutation : une seule des deux protections suffit, aucune ne suffit pas ;
// 2. une agence parcourt tous les statuts ; à chacun, sept comptes lisent, créent un dossier, notent un paiement, envoient un message, appellent l'IA ;
// 3. chaque table est verrouillée en lecture seule, et vide pour une agence suspendue ; mutation : un déclencheur retiré se voit ;
// 4. rien de reçu n'est refusé, quel que soit le statut : message WhatsApp, accusé de remise, événement brut, demande du site ;
// 5. passages datés, fuseaux, avis sans doublon, encaissements ;
// 6. les fonctions de l'éditeur refusent tout autre compte ; la liste de 500 agences est mesurée ;
// 7. retour arrière identique, deux fois, et migrations rejouées.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-abonnement.mjs        (MATRICE=<fichier.md> écrit la matrice)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, lot, numero, empreinte, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
import * as chargeur from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const toutes = migrationsDuDepot();
const LOT = lot(toutes, "migration-250-statut-organisation.sql", "migration-253-editeur-agences.sql");
const { avant } = autour(toutes, LOT[0]);
const { apres } = autour(toutes, LOT.at(-1));
// La garde d'ordre du chargeur (horsEtatFinal) arrive avec la PR 423 : sans elle, rien à déclarer.
const horsEtatFinal = chargeur.horsEtatFinal || (() => {});

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avant) await db.exec(lire(f));
const q = async (s, p) => (await db.query(s, p)).rows;
const un = async (s, p) => (await q(s, p))[0];
const Z = "00000000-0000-0000-0000-00000000a000";

// ---- 0. Aller, retour, aller ----------------------------------------------------------------------------------------------------------
{
  const e0 = await empreinte(db);
  for (const f of LOT) await db.exec(lire(f));
  const e1 = await empreinte(db);
  for (const f of LOT) await db.exec(lire(f));
  const ecart = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
  ok(ecart(e1, await empreinte(db)).length === 0, "les quatre migrations se rejouent sans rien changer");
  horsEtatFinal("retours 253 à 250 essayés à leur place, avant les migrations suivantes", 1);
  for (const f of LOT.map((x) => x.replace("migration", "retour")).reverse()) await db.exec(lire(f));
  const e2 = await empreinte(db);
  ok(ecart(e0, e2).length === 0, `après les quatre retours, la base est celle d'avant${ecart(e0, e2).length ? " : " + ecart(e0, e2).slice(0, 8).join(" | ") : ""}`);
  for (const f of LOT.map((x) => x.replace("migration", "retour")).reverse()) await db.exec(lire(f));
  for (const f of LOT) await db.exec(lire(f));
  ok(ecart(e1, await empreinte(db)).length === 0, "retours rejoués puis migrations : même base");
}
for (const f of apres) await db.exec(lire(f));
// Aucun rattrapage ici : une migration qui crée une table sans finir par « select poser_verrou_abonnement(); » fait échouer ce contrôle.
const sansVerrou = async () => (await q("select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition and not (c.relname = any (verrou_abonnement_exemptions())) and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'a_verrou_abonnement')")).map((x) => x.t);
{
  const oubliees = await sansVerrou();
  ok(oubliees.length === 0, `chaque table est verrouillée en lecture seule, ou déclarée avec sa raison dans verrou_abonnement_exemptions()${oubliees.length ? " ; à finir par « select poser_verrou_abonnement(); » ou à déclarer : " + oubliees.join(", ") : ""}`);
  // Les tables des migrations 247 et 249, attendues d'autres PR : déclarées d'avance.
  const ATTENDUES = ["second_facteur_codes", "second_facteur_exigences", "second_facteur_revocations", "fermetures_organisation"];
  const absentes = (await q("select e from unnest(verrou_abonnement_exemptions()) e where to_regclass('public.' || e) is null")).map((x) => x.e).filter((x) => !ATTENDUES.includes(x));
  ok(absentes.length === 0, `chaque exemption désigne une table${absentes.length ? " ; inconnues : " + absentes.join(", ") : ""}`);
  // Le départ d'une agence (249) : raccordé à l'organisation du compte, et jamais les notes de l'éditeur dans l'export.
  const DEPART = ["fermeture_en_cours", "fermeture_etat", "demander_fermeture", "annuler_fermeture", "export_tables", "export_page"];
  const ecarts = async () => [
    ...(await q("select p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any ($1) and (p.prosrc not like '%organisation_du_compte()%' or p.prosrc like '%est_super_admin()%')", [DEPART])).map((x) => x.n),
    ...(await q("select proname n from pg_proc where pronamespace = 'public'::regnamespace and proname = 'export_exclues' and not (prosrc like '%abonnements_historique%' and prosrc like '%abonnements_encaissements%')")).map((x) => x.n),
  ];
  const la = async () => (await un("select count(distinct proname)::int n from pg_proc where pronamespace = 'public'::regnamespace and proname = any ($1)", [[...DEPART, "export_exclues"]])).n;
  const M249 = toutes.find((f) => numero(f) === 249);
  ok((await la()) === (M249 ? 7 : 0) && !(await ecarts()).length, `le départ d'une agence ${M249 ? "est raccordé" : "n'est pas encore là"}, dans l'ordre des numéros${(await ecarts()).length ? " ; " + (await ecarts()).join(", ") : ""}`);
  // L'ordre inverse : la 249 arrive après le lot Abonnement et doit finir par poser_verrou_abonnement(). Absente du dossier : une doublure aux mêmes
  // ancres. Témoin : sans cet appel, les sept fonctions sont en écart.
  await db.exec("begin");
  const garde = "declare org uuid := mon_organisation(); begin if org is null or not est_super_admin() then raise exception ''non''; end if; return org; end";
  if (M249) await db.exec(lire(M249).replace(/^\s*(begin|commit);\s*$/gim, ""));
  else {
    // Le déclencheur d'événement (250) les raccorderait aussitôt : coupé ici, verif-abonnement-postgres.mjs le joue dans tous les ordres.
    await db.exec("alter event trigger abonnement_ddl disable");
    await db.exec(["fermeture_etat(p uuid)", "demander_fermeture(p text)", "annuler_fermeture(p uuid)", "export_tables(p uuid)", "export_page(p text, a integer, b integer, c uuid)"].map((f) => `create function ${f} returns uuid language plpgsql security definer as '${garde}';`).join("\n")
      + "create function fermeture_en_cours(p_org uuid) returns boolean language sql security definer as 'select p_org = mon_organisation() and est_super_admin()'; create function export_exclues() returns text[] language sql as 'select array[''abonnements_push'', ''journal'']';");
    ok((await ecarts()).length === 7, "témoin : posées après le lot, les sept fonctions du départ ne sont pas raccordées toutes seules");
    await db.exec("select poser_verrou_abonnement()");
  }
  const reste = await ecarts(), nb = await la();
  await db.exec("rollback");
  ok(nb === 7 && !reste.length, `la 249 posée après le lot Abonnement : raccordée, et l'export sans les notes de l'éditeur${reste.length ? " ; en écart : " + reste.join(", ") + ". Elle doit finir par poser_verrou_abonnement()" : ""}`);
}

// ---- Outils -------------------------------------------------------------------------------------------------------------------------------
// Un geste avec un compte, toujours annulé (garder = false). Rend { ok, r, n, err, code }.
async function comme(uid, sql, { params = [], role = uid ? "authenticated" : "anon", garder = false } = {}) {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true)", [uid || "", role]);
    await db.exec(`set local role ${role}`);
    const r = await db.query(sql, params);
    await db.exec(garder ? "commit" : "rollback");
    return { ok: true, r: r.rows, n: r.affectedRows || r.rows.length };
  } catch (e) {
    await db.exec("rollback");
    return { ok: false, err: e.message, code: e.code };
  }
}
const faire = async (uid, sql, params) => {
  const r = await comme(uid, sql, { params, garder: true });
  if (!r.ok) throw new Error(`préparation refusée : ${r.err} (${sql})`);
  return r.r[0];
};
// L'organisation d'un compte vient de la métadonnée que seule la clé de service écrit ; sans elle, le compte attend la sienne.
const compte = async (email, { organisation_id = null, ...champs } = {}) => {
  const { id } = await un("insert into auth.users (email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, $3) returning id", [email, organisation_id ? { organisation_id } : {}, organisation_id ? {} : { nouvelle_organisation: "true" }]);
  for (const [k, v] of Object.entries(champs)) await db.query(`update profils set ${k} = $2 where user_id = $1`, [id, v]);
  return id;
};
const editeur = await compte("editeur@exemple.test", { organisation_id: Z, plateforme: true, nom: "Éditeur" });

// Une agence complète : créée par l'éditeur, une entreprise en mode taxi (pour le compte chauffeur), un dossier, WhatsApp et IA.
async function agence(nom, fuseau, marque) {
  const a = { nom };
  a.admin = await compte(`admin@${marque}.test`, { nom: `Admin ${marque}` });
  a.org = (await faire(editeur, "select creer_organisation($1, $2, $3, 'fr') id", [nom, `admin@${marque}.test`, fuseau])).id;
  await db.query("update organisations set options = '{whatsapp,assistant}' where id = $1", [a.org]);
  a.entite = (await un("insert into entites (nom, slug, organisation_id, actif, publie_site) values ($1, $2, $3, true, true) returning id", [nom, marque, a.org])).id;
  await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"fonctionnement\": \"taxi\", \"devise\": \"EUR\"}') on conflict (entite_id) do update set valeur = excluded.valeur", [a.entite]);
  a.employe = await compte(`employe@${marque}.test`, { organisation_id: a.org, nom: `Employé ${marque}` });
  const role = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Équipe', 'toute', toutes_permissions()) returning id", [a.entite])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [a.employe, a.entite, role]);
  a.partenaire = (await un("insert into partenaires (entite_id, nom) values ($1, 'Chauffeur') returning id", [a.entite])).id;
  a.chauffeur = await compte(`chauffeur@${marque}.test`, { organisation_id: a.org, nom: `Chauffeur ${marque}` });
  await db.query("insert into partenaires_acces (user_id, partenaire_id) values ($1, $2)", [a.chauffeur, a.partenaire]);
  a.client = (await un("insert into clients (entite_id, nom) values ($1, 'Cliente Fictive') returning id", [a.entite])).id;
  a.dossier = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'X-1', $2) returning id", [a.entite, a.client])).id;
  a.resa = (await un("insert into reservations (entite_id, dossier_id, libelle, date_service, partenaire_id) values ($1, $2, 'Course', current_date + 2, $3) returning id", [a.entite, a.dossier, a.partenaire])).id;
  a.banque = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '1234567890', 'EUR') returning id", [a.org, a.entite])).id;
  const wa = (await un("insert into whatsapp_comptes (organisation_id) values ($1) returning id", [a.org])).id;
  await db.query("insert into whatsapp_compte_entites (compte_id, entite_id) values ($1, $2)", [wa, a.entite]);
  a.conv = (await un("insert into whatsapp_conversations (organisation_id, entite_id, telephone, non_lus) values ($1, $2, $3, 2) returning id", [a.org, a.entite, marque === "alize" ? "+351900000001" : "+66800000001"])).id;
  await db.query("insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le, statut_envoi) values ($1, 'sortant', 'gestion', 'text', 'Envoyé avant', now(), 'envoye')", [a.conv]);
  await faire(editeur, "select regler_quota_organisation($1, '{\"ia_plafond_mois\": 20}')", [a.org]);
  a.site = (await un("insert into sites (organisation_id, nom, origines, marques) values ($1, $2, $3, $4) returning id", [a.org, nom, [`https://${marque}.test`], [marque]])).id;
  return a;
}
const A = await agence("Alizé Voyages", "Europe/Lisbon", "alize");
const B = await agence("Bora Trips", "Asia/Bangkok", "bora");
const statut = async (o) => (await un("select statut from organisations where id = $1", [o.org || o])).statut;
const abo = async (o) => un("select *, jour_organisation(organisation_id)::text jour, essai_fin::text ef, grace_fin::text gf, prochaine_echeance::text pe from abonnements_organisation where organisation_id = $1", [o.org]);
const jour = async (o, n = 0) => (await un("select (jour_organisation($1) + $2::int)::text j", [o.org, n])).j;
const gerer = (o, vers, date = null, motif = null) => comme(editeur, "select editeur_changer_statut($1, $2, $3, $4::date) s", { params: [o.org, vers, motif, date], garder: true });
const echeances = async () => (await un("select abonnement_echeances() r")).r;
const dates = (o, c, champs = "prochaine_echeance" in c ? { ...c, echeance_reglee: c.prochaine_echeance, echeance_reglee_le: new Date(Date.now() + 1000).toISOString() } : c) => db.query(`update abonnements_organisation set ${Object.keys(champs).map((k, i) => `${k} = $${i + 2}`).join(", ")} where organisation_id = $1`, [o.org, ...Object.values(champs)]);

console.log("== 1. L'organisation éditrice ==");
{
  ok((await un("select hors_cycle, statut from organisations where id = $1", [Z])).hors_cycle, "Zwald est hors cycle et « actif »");
  ok((await un("select count(*)::int n from abonnements_organisation where organisation_id = $1", [Z])).n === 0, "Zwald n'a aucune ligne d'abonnement : ni essai, ni échéance, ni montant");
  const TOUS = ["essai", "impaye", "lecture_seule", "suspendu"];
  // Les chemins : fonctions de l'éditeur, fonction interne, clé de service, administration, SQL direct du propriétaire.
  const chemins = async () => {
    const passes = [];
    const essayer = async (nom, f) => { const r = await f(); if (r.ok && (await un("select statut from organisations where id = $1", [Z])).statut !== "actif") passes.push(nom); };
    for (const s of TOUS) {
      const sql = async (texte, p) => { await db.exec("savepoint e"); try { await db.query(texte, p); return { ok: true }; } catch (e) { await db.exec("rollback to e"); return { ok: false, err: e.message }; } };
      await db.exec("savepoint s");
      await essayer(`transition ${s}`, () => sql("select organisation_transition($1, $2)", [Z, s]));
      await essayer(`SQL direct ${s}`, () => sql("update organisations set statut = $2 where id = $1", [Z, s]));
      await db.exec("rollback to s");
    }
    return passes;
  };
  await db.exec("begin");
  ok((await chemins()).length === 0, "aucun des quatre autres statuts, ni par la fonction, ni par une écriture directe du propriétaire de la base");
  await db.exec("rollback");
  for (const s of ["suspendu", "lecture_seule", "impaye", "essai"]) {
    const r = await comme(editeur, "select editeur_changer_statut($1, $2)", { params: [Z, s] });
    ok(!r.ok && /hors du cycle/.test(r.err), `l'éditeur ne passe pas Zwald en « ${s} » (${r.err})`);
  }
  for (const [nom, sql, p] of [["régler une formule", "select editeur_regler_abonnement($1, '{\"formule\": \"x\"}')", [Z]], ["noter un encaissement", "select editeur_noter_encaissement($1, gen_random_uuid(), '{\"recu_le\": \"2026-01-01\", \"montant\": 1, \"devise\": \"CHF\", \"moyen\": \"x\"}')", [Z]], ["rétablir", "select editeur_retablir($1)", [Z]]]) {
    const r = await comme(editeur, sql, { params: p });
    ok(!r.ok && /hors du cycle/.test(r.err), `l'éditeur ne peut pas ${nom} chez Zwald`);
  }
  const service = await comme(editeur, "update organisations set statut = 'suspendu' where id = $1", { params: [Z], role: "service_role" });
  ok(!service.ok, "la clé de service ne suspend pas Zwald");
  ok(!(await comme(editeur, "update organisations set hors_cycle = false where id = $1", { params: [Z] })).ok, "un compte éditeur ne sort pas Zwald du hors-cycle");
  // Des dates posées par erreur chez Zwald n'ont aucun effet : elle n'est pas dans la boucle.
  await db.exec("begin");
  await db.query("insert into abonnements_organisation (organisation_id, essai_fin, prochaine_echeance, grace_fin) values ($1, '2020-01-01', '2020-01-01', '2020-01-01')", [Z]);
  await echeances();
  ok((await un("select statut from organisations where id = $1", [Z])).statut === "actif", "une échéance de 2020 posée par erreur chez Zwald : le passage daté l'ignore");
  await db.exec("rollback");
  // Mutations : chaque protection, retirée seule, laisse l'autre tenir. Les deux retirées : le contrôle voit passer les statuts.
  await db.exec("begin; alter table organisations disable trigger user");
  await db.exec("create or replace function organisation_hors_cycle(p_org uuid) returns boolean language sql stable as 'select false'");
  ok((await chemins()).length === 0, "mutation : déclencheurs coupés et fonction faussée, la contrainte de table tient encore");
  await db.exec("rollback; begin; alter table organisations drop constraint organisations_hors_cycle");
  ok((await chemins()).length === 0, "mutation : contrainte retirée, la garde tient encore");
  await db.exec("create or replace function organisation_hors_cycle(p_org uuid) returns boolean language sql stable as 'select false'");
  ok((await chemins()).length > 0, "mutation : les deux retirées, le contrôle le voit (il n'est pas vert par construction)");
  await db.exec("rollback");
}

console.log("== 2. Le parcours et la matrice ==");
const COMPTES = [["administratrice", A.admin], ["employé", A.employe], ["chauffeur", A.chauffeur], ["éditeur", editeur], ["autre agence", B.admin], ["anonyme", null]];
const GESTES = {
  lire: async (u) => { const r = await comme(u, "select id from dossiers where entite_id = $1", { params: [A.entite] }); return r.ok && r.r.length > 0; },
  "lire ses courses": async (u) => { const r = await comme(u, "select * from partenaire_mon_acces()"); return r.ok && r.r.length > 0; },
  "créer un dossier": async (u) => (await comme(u, "insert into dossiers (entite_id, ref, client_id) values ($1, 'X-2', $2)", { params: [A.entite, A.client] })).ok,
  "noter un paiement": async (u) => (await comme(u, "insert into paiements (entite_id, dossier_id, date, montant) values ($1, $2, current_date, 10)", { params: [A.entite, A.dossier] })).ok,
  "noter sa commission": async (u) => (await comme(u, "select partenaire_saisir_commission($1, 50)", { params: [A.resa] })).ok,
  "envoyer un message": async (u) => { const r = await comme(u, "select whatsapp_peut_ecrire($1) p", { params: [A.conv] }); return r.ok && r.r[0].p === true; },
  "parler à l'assistant": async (u) => (await comme(u, "insert into agent_conversations (entite_id, user_id) values ($1, $2)", { params: [A.entite, u] })).ok,
};
const OUVERT = { administratrice: ["lire", "créer un dossier", "noter un paiement", "envoyer un message", "parler à l'assistant"], employé: ["lire", "créer un dossier", "noter un paiement", "envoyer un message", "parler à l'assistant"], chauffeur: ["lire ses courses", "noter sa commission"] };
const LECTURE = { administratrice: ["lire"], employé: ["lire"], chauffeur: ["lire ses courses"] };
const matrice = [];
async function passer(nom, attendu, ia) {
  const s = await statut(A);
  const faux = [];
  const ligne = {};
  for (const [c, u] of COMPTES) {
    ligne[c] = [];
    for (const [g, f] of Object.entries(GESTES)) {
      const oui = await f(u);
      if (oui) ligne[c].push(g);
      if (oui !== (attendu[c] || []).includes(g)) faux.push(`${c} / ${g} : ${oui}`);
    }
  }
  const r = (await un("select quota_ia_reserver($1, 'agent', $2) r", [A.org, A.admin])).r;
  await db.query("delete from quotas_reservations");
  if (r.ok !== ia) faux.push(`appel à l'IA : ${JSON.stringify(r)}`);
  // Témoin : l'agence B, active tout du long, garde tout.
  const b = [await comme(B.admin, "insert into dossiers (entite_id, ref, client_id) values ($1, 'Y-2', $2)", { params: [B.entite, B.client] }), await comme(B.admin, "select whatsapp_peut_ecrire($1) p", { params: [B.conv] })];
  if (!b[0].ok || b[1].r[0].p !== true) faux.push("l'agence B a perdu un droit");
  matrice.push({ nom, s, ligne, ia: r.ok });
  ok(faux.length === 0, `${nom} (${s}) : ${COMPTES.length * Object.keys(GESTES).length} gestes comme attendu, l'autre agence intacte${faux.length ? " ; écarts : " + faux.join(" | ") : ""}`);
}
ok((await statut(A)) === "essai" && (await abo(A)).ef === (await jour(A, 30)), `une agence créée par l'éditeur commence en essai, 30 jours (jusqu'au ${(await abo(A)).ef})`);
ok((await un("select organisation_neuve($1) n", [A.org])).n === false && (await un("select pg_get_functiondef('organisation_neuve(uuid)'::regprocedure) d")).d.includes("'essai', 'actif'"), "une agence en essai s'installe comme une agence active (organisation_neuve)");
await gerer(B, "actif");
await passer("essai", OUVERT, true);
const payer = (o, echeance, id) => comme(editeur, "select editeur_noter_encaissement($1, $2, $3) s", { params: [o.org, id, JSON.stringify({ recu_le: "2026-12-01", montant: 10, devise: "EUR", moyen: "Virement", reference: "T-1", echeance })], garder: true });
const P1 = "11111111-0000-4000-8000-000000000001";
ok((await payer(A, await jour(A, 30), P1)).r[0].s === "actif", "un encaissement qui couvre jusqu'à une date à venir rend l'essai payé");
await payer(A, await jour(A, 30), P1);
ok((await un("select count(*)::int n from abonnements_encaissements where organisation_id = $1", [A.org])).n === 1, "le même encaissement envoyé deux fois ne compte qu'une fois");
await passer("payé", OUVERT, true);
await dates(A, { prochaine_echeance: await jour(A, -1) });
await echeances();
ok((await statut(A)) === "impaye" && (await abo(A)).gf === (await jour(A, 27)), `échéance dépassée : impayé, grâce jusqu'au ${(await abo(A)).gf} (28 jours après l'échéance)`);
await passer("impayé, délai de grâce", OUVERT, true);
await dates(A, { grace_fin: await jour(A, 0) });
await echeances();
ok((await statut(A)) === "impaye", "le dernier jour de grâce est compris");
await dates(A, { grace_fin: await jour(A, -1) });
await echeances();
ok((await statut(A)) === "lecture_seule", "grâce finie : lecture seule");
await passer("lecture seule", LECTURE, false);
{
  const r = await comme(A.admin, "insert into dossiers (entite_id, ref, client_id) values ($1, 'X-3', $2)", { params: [A.entite, A.client] });
  ok(/lecture seule/.test(r.err || "") && r.code === "42501", `le refus se lit : « ${r.err} »`);
  const ouverts = [["lire son abonnement", "select mon_abonnement() m", []], ["changer sa langue", "select definir_ma_langue('en')", []], ["retirer l'accès d'une personne", "update profils set actif = false where user_id = $1", [A.employe]], ["ouvrir une conversation (marquée lue)", "update whatsapp_conversations set non_lus = 0 where id = $1", [A.conv]]];
  for (const [nom, sql, p] of ouverts) { const x = await comme(A.admin, sql, { params: p }); ok(x.ok && x.n === 1, `en lecture seule, encore permis : ${nom}${x.ok ? "" : " ; " + x.err}`); }
  // Les comptes : retirer oui, donner non. Témoin : les mêmes gestes passent chez B, active.
  for (const [nom, set] of [["promouvoir un compte", "super_admin = true"], ["réactiver un compte", "actif = true"], ["renommer un compte", "nom = 'Autre Nom'"]]) {
    await db.query("update profils set actif = $2 where user_id = any ($1)", [[A.employe, B.employe], !set.startsWith("actif")]);
    const x = await comme(A.admin, `update profils set ${set} where user_id = $1`, { params: [A.employe] }), y = await comme(B.admin, `update profils set ${set} where user_id = $1`, { params: [B.employe] });
    ok(!x.ok && /lecture seule/.test(x.err) && y.ok && y.n === 1, `en lecture seule, refusé : ${nom} (permis chez l'agence active)${x.ok ? " ; accepté" : ""}${y.ok ? "" : " ; B : " + y.err}`);
  }
  await db.query("update profils set actif = true where user_id = any ($1)", [[A.employe, B.employe]]);
  ok(!(await comme(A.admin, "update whatsapp_conversations set resume = 'x' where id = $1", { params: [A.conv] })).ok, "mais pas modifier la conversation");
  ok(!(await comme(A.admin, "update organisations set fuseau = 'Pacific/Niue' where id = $1", { params: [A.org] })).ok, "ni changer le fuseau de l'agence pour gagner des heures");
  ok(!(await comme(A.admin, "update organisations set statut = 'actif' where id = $1", { params: [A.org] })).ok, "ni se remettre « actif »");
  ok(!(await comme(A.admin, "select organisation_transition($1, 'actif')", { params: [A.org] })).ok, "ni appeler la fonction de passage");
  const f = (u) => comme(u, "insert into storage.objects (bucket_id, name) values ('pieces', $1)", { params: [`${u === A.admin ? A.entite : B.entite}/x/y.pdf`] });
  ok(!(await f(A.admin)).ok && (await f(B.admin)).ok, "un fichier ne s'ajoute plus chez A, il s'ajoute chez B");
}
{
  const x = await comme(null, "select abonnement_echeances(true)", { role: "service_role" }), y = await comme(editeur, "select abonnement_echeances(true)");
  ok(!x.ok && x.code === "42501" && !y.ok && y.code === "42501", "passer outre le plafond de fermetures : ni la clé de service ni un compte éditeur, seulement le propriétaire de la base");
}
{
  // Le verrou laisse passer une fonction de la base quand « gestion.effacement » vaut « oui » (248). Un compte ne doit donc pouvoir poser aucun réglage
  // de session de son choix : aucune fonction ouverte ne passe à set_config un nom qui n'est pas écrit en toutes lettres.
  const ouvertes = await q("select p.proname n, p.prosrc s from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))");
  const libre = (s) => /set_config\s*\(\s*(?!')/i.test(s) || /execute[^;]*\bset\s+(local\s+|session\s+)?%/i.test(s);
  const fautives = ouvertes.filter((f) => libre(f.s)).map((f) => f.n);
  ok(libre("perform set_config(p_nom, p_valeur, true)") && !libre("perform set_config('gestion.effacement', 'oui', true)") && ouvertes.length > 100 && !fautives.length, `${ouvertes.length} fonctions ouvertes, aucune ne pose un réglage de session au nom libre${fautives.length ? " ; " + fautives.join(", ") : ""}`);
}
console.log("== 3. Toutes les tables ==");
const exemptees = (await un("select verrou_abonnement_exemptions() e")).e;
const tables = (await q("select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition order by 1")).map((x) => x.t);
// Le verrou se lit sous l'identité de la personne, avec les droits du propriétaire : c'est le cas d'une fonction « security definer ».
async function verrouillees(uid) {
  const refus = [];
  for (const t of tables.filter((x) => !exemptees.includes(x))) {
    const col = (await un("select attname a from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attidentity = '' and attgenerated = '' order by attnum limit 1", [t])).a;
    const gestes = [`insert into "${t}" select * from "${t}" where false`, `delete from "${t}" where false`];
    if (!["profils", "organisations", "whatsapp_conversations", "fiduciaire_releves"].includes(t)) gestes.push(`update "${t}" set "${col}" = "${col}" where false`);
    for (const g of gestes) {
      await db.exec("begin");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [uid || ""]);
      try { await db.exec(g.replace(/select \*/, `overriding system value select *`)); } catch (e) { if (e.message.includes("lecture seule")) refus.push(`${t} ${g.split(" ")[0]}`); else throw new Error(`${g} : ${e.message}`); }
      await db.exec("rollback");
    }
  }
  return refus;
}
const attenduVerrous = tables.filter((x) => !exemptees.includes(x)).length * 3 - 4;
{
  const vus = await verrouillees(A.admin);
  ok(vus.length === attenduVerrous, `lecture seule : les ${tables.length - exemptees.length} tables refusent ajout, modification et suppression, même depuis une fonction « security definer » (${vus.length} refus sur ${attenduVerrous})`);
  ok((await verrouillees(B.admin)).length === 0, "témoin : aucun refus pour l'agence B, active");
  ok((await verrouillees(null)).length === 0, "témoin : aucun refus pour la clé de service et les tâches planifiées");
  for (const [t, g] of [["organisations", "update organisations set nom = 'x' where id = $1"], ["whatsapp_conversations", "update whatsapp_conversations set nom = 'x' where organisation_id = $1"]]) {
    await db.exec("begin"); await db.query("select set_config('request.jwt.claim.sub', $1, true)", [A.admin]);
    let err = ""; try { await db.query(g, [A.org]); } catch (e) { err = e.message; } await db.exec("rollback");
    ok(/lecture seule/.test(err), `${t} : la modification d'une ligne est refusée aussi`);
  }
  // Le drapeau des fonctions d'effacement (248) : il ouvre depuis une fonction de la base, jamais pour une écriture directe par l'API.
  await db.exec("create function effacer_personne(p_essai_controle integer) returns void language plpgsql security definer set search_path = public as $$ begin update clients set notes = notes; update whatsapp_conversations set nom = 'x'; end $$; create function autre_fonction() returns void language plpgsql security definer set search_path = public as $$ begin update clients set notes = notes; end $$");
  const drapeau = async (sql, role = null) => { await db.exec("begin"); await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('gestion.effacement', 'oui', true)", [A.admin]); if (role) await db.exec(`set local role ${role}`); let err = ""; try { await db.query(sql); } catch (e) { err = e.message; } await db.exec("rollback"); return err; };
  ok((await drapeau("select effacer_personne(1)", "authenticated")) === "", "effacer une personne reste possible en lecture seule, par la fonction d'effacement");
  for (const [nom, sql, role] of [["une écriture directe", "update clients set notes = notes", "authenticated"], ["une autre fonction de la base", "select autre_fonction()", "authenticated"], ["un ordre du propriétaire qui cite la fonction", "update clients set notes = 'effacer_personne('", null]]) ok(/lecture seule/.test(await drapeau(sql, role)), `le même drapeau posé par le compte n'ouvre rien : ${nom}`);
  await db.exec("drop function effacer_personne(integer); drop function autre_fonction()");
  await db.exec("drop trigger a_verrou_abonnement on paiements");
  ok((await verrouillees(A.admin)).length === attenduVerrous - 3, "mutation : le verrou retiré d'une table se voit aussitôt");
  await db.exec("create table temoin_v6 (id int)");
  ok((await sansVerrou()).length === 0, "une table nouvelle est verrouillée dès sa création, et la table oubliée l'est de nouveau");
  // Une table que le déclencheur n'a pas pu verrouiller (ici coupé, comme pour un rôle qui n'est pas le propriétaire de la base) se voit et arrête la migration suivante.
  await db.exec("create role autre_role_v6; grant usage, create on schema public to autre_role_v6; alter event trigger abonnement_ddl disable; set role autre_role_v6; create table temoin_autre_role_v6 (id int); reset role; alter event trigger abonnement_ddl enable");
  ok((await sansVerrou()).join() === "temoin_autre_role_v6", "une table créée par un autre rôle sans verrou est nommée par ce contrôle");
  // Le contrôle de nuit : une alerte à l'éditeur, une seule par jour, qui nomme la table ; aucune quand tout est verrouillé. La pose est coupée, comme pour une table
  // qui n'appartient pas au rôle de la tâche.
  {
    const alertes = async () => q("select titre, corps from notifications where user_id = $1 and donnees->>'evenement' = 'verrou'", [editeur]);
    const def = (await un("select pg_get_functiondef('poser_verrou_abonnement()'::regprocedure) d")).d;
    await db.exec("create or replace function poser_verrou_abonnement() returns integer language sql as $$ select 0 $$");
    const rendu = (await un("select abonnement_alerter_verrou() r")).r, un1 = await alertes();
    await db.exec("select abonnement_alerter_verrou(); select abonnement_alerter_verrou()");
    ok(/temoin_autre_role_v6/.test(rendu) && un1.length === 1 && /temoin_autre_role_v6/.test(un1[0].corps) && (await alertes()).length === 1, `contrôle de nuit en échec : l'éditeur reçoit une alerte qui nomme la table, une seule même rejoué (${un1.length}, puis ${(await alertes()).length})`);
    ok((await un("select count(*)::int n from notifications where donnees->>'evenement' = 'verrou' and user_id <> $1", [editeur])).n === 0, "et personne d'autre");
    let refus = ""; try { await db.exec("select verifier_verrou_abonnement()"); } catch (e) { refus = e.message; }
    ok(/temoin_autre_role_v6/.test(refus), "la tâche de contrôle, elle, échoue : la trace reste dans cron.job_run_details");
    // Une panne du contrôle au message interminable prévient aussi : le texte est coupé à la taille d'une notification.
    await db.query("delete from notifications where donnees->>'evenement' = 'verrou'");
    await db.exec("create or replace function poser_verrou_abonnement() returns integer language plpgsql as $$ begin raise exception '%', repeat('panne ', 300); end $$");
    await db.exec("select abonnement_alerter_verrou()");
    ok((await alertes()).length === 1 && /panne/.test((await alertes())[0].corps), "une panne du contrôle au message interminable prévient aussi");
    await db.exec(def);
    await db.query("delete from notifications where donnees->>'evenement' = 'verrou'");
  }
  await db.exec("drop owned by autre_role_v6; drop role autre_role_v6");
  ok((await un("select abonnement_alerter_verrou() r")).r === null && (await un("select count(*)::int n from notifications where donnees->>'evenement' = 'verrou'")).n === 0, "tout verrouillé : aucune alerte");
  await db.exec("drop trigger a_verrou_abonnement on temoin_v6; drop trigger a_verrou_abonnement on paiements");
  const sans = await sansVerrou();
  ok(sans.join() === "paiements,temoin_v6", "mutation : une table nouvelle sans verrou se voit");
  ok((await un("select poser_verrou_abonnement() n")).n === 2 && (await un("select poser_verrou_abonnement() n")).n === 0, "poser_verrou_abonnement() ferme les deux oubliées, et rien d'autre la seconde fois");
  await db.exec("drop table temoin_v6");
}
// L'accès recopié sur chaque compte suit le statut, quel que soit le chemin.
const copies = async () => (await un("select count(*)::int n from profils p left join organisations o on o.id = p.organisation_id where p.acces is distinct from coalesce(acces_du_statut(o.statut), 'complet')")).n;
const nacces = async (a) => (await un("select count(*)::int n from profils where acces = $1", [a])).n;
console.log("== 4. Rien de reçu n'est refusé ==");
ok((await copies()) === 0 && (await nacces("lecture")) === 3, "lecture seule : les trois comptes de l'agence sont en « lecture », aucun autre");
for (const s of ["lecture_seule", "suspendu"]) {
  if (s === "suspendu") await gerer(A, "suspendu", null, "essai du contrôle");
  const service = (sql, params) => comme(null, sql, { params, role: "service_role", garder: true });
  const compter = async (t) => (await un(`select count(*)::int n from ${t}`)).n;
  let n0 = await compter("whatsapp_messages");
  const r = await service("select whatsapp_ranger($1, '+351900000099', 'Visiteuse', $2) r", [A.org, JSON.stringify({ telnyx_id: `m-${s}`, sens: "entrant", origine: "client", type: "texte", texte: "Bonjour", envoye_le: new Date().toISOString() })]);
  ok(r.ok && (await compter("whatsapp_messages")) === n0 + 1, `${s} : le message WhatsApp d'un client est rangé${r.ok ? "" : " ; " + r.err}`);
  const acc = await service("update whatsapp_messages set statut_envoi = 'lu', statut_le = now() where conversation_id = $1 returning id", [A.conv]);
  ok(acc.ok && acc.r.length > 0, `${s} : l'accusé de remise d'un message déjà envoyé est noté${acc.ok ? "" : " ; " + acc.err}`);
  n0 = await compter("whatsapp_evenements");
  const ev = await service("insert into whatsapp_evenements (id, organisation_id, type, brut) values ($1, $2, 'message.received', '{}')", [`ev-${s}`, A.org]);
  ok(ev.ok && (await compter("whatsapp_evenements")) === n0 + 1, `${s} : l'événement brut du webhook est gardé${ev.ok ? "" : " ; " + ev.err}`);
  n0 = await compter("demandes_site");
  const bq = await service("insert into banque_comptes_secrets (compte_id, organisation_id, chiffre) values ($1, $2, repeat('x', 40))", [A.banque, A.org]), bb = await service("insert into banque_comptes_secrets (compte_id, organisation_id, chiffre) values ($1, $2, repeat('x', 40)) on conflict do nothing", [B.banque, B.org]);
  ok(/lecture seule/.test(bq.err || "") && bb.ok, `${s} : la Banque n'écrit plus pour l'agence, même avec la clé de service ; elle écrit chez B (témoin)${bb.ok ? "" : " ; " + bb.err}`);
  const de = await service("insert into demandes_site (entite_id, marque, produit_id) values ($1, 'alize', 'x')", [A.entite]);
  ok(de.ok && (await compter("demandes_site")) === n0 + 1 && (await service("select * from site_de_l_origine('https://alize.test')", [])).r.length === 1, `${s} : le formulaire du site répond et la demande est rangée${de.ok ? "" : " ; " + de.err}`);
  const nuit = async (o) => (await un("select motif from whatsapp_nuit_motif($1, now())", [o.conv])).motif;
  ok((await nuit(A)) === "abonnement" && (await nuit(B)) !== "abonnement", `${s} : le message automatique de nuit ne part plus chez A, rien ne change chez B`);
}
{
  ok((await copies()) === 0 && (await nacces("coupe")) === 3, "suspendu : les trois comptes de l'agence sont coupés, aucun autre");
  // Les fonctions d'identité se ferment ensemble : reconnu administrateur et sans organisation, un compte passerait les gardes qui comparent les deux.
  const id = async (u) => (await comme(u, "select mon_organisation() o, est_super_admin() a, est_plateforme() p")).r[0];
  const sa = await id(A.admin), ba = await id(B.admin);
  ok(sa.o === null && sa.a === false && sa.p === false && ba.o === B.org && ba.a === true, "l'administratrice suspendue n'a plus ni organisation ni droit d'administration ; celle de B a les deux (témoin)");
  await db.exec("begin");
  const tard = await compte("tard@alize.test", { organisation_id: A.org });
  await db.query("update profils set acces = 'complet' where user_id = any ($1)", [[tard, A.admin]]);
  ok((await copies()) === 0, "un compte créé pendant la suspension est coupé aussi, et l'écrire à la main ne rouvre rien");
  await db.exec("rollback");
  ok(!(await comme(A.admin, "update profils set acces = 'complet' where user_id = $1", { params: [A.admin] })).ok, "un compte connecté n'a pas le droit d'écrire cette colonne");
}
console.log("== 5. Suspendue : plus rien ne se lit =="); 
await passer("suspendu", {}, false);
{
  // Chaque table, trois comptes : seul le profil de la personne reste lisible, et les deux listes communes à la plateforme.
  const COMMUNES = ["profils", "notifications_types", "plateforme_reglages"];
  const lues = async (uid) => {
    const vus = [];
    for (const t of tables) { const r = await comme(uid, `select count(*)::int n from "${t}"`); if (r.ok && r.r[0].n > 0) vus.push(t); }
    return vus;
  };
  const temoin = await lues(B.admin);
  ok(temoin.length >= 15, `témoin : l'administration de B lit ${temoin.length} tables remplies`);
  const PERMIS = { administratrice: COMMUNES, employé: [...COMMUNES, "membres"], chauffeur: [...COMMUNES, "partenaires_acces"] };
  for (const [nom, uid] of COMPTES.slice(0, 3)) {
    const restes = (await lues(uid)).filter((t) => !PERMIS[nom].includes(t));
    ok(restes.length === 0, `${nom} d'une agence suspendue : aucune donnée de l'agence${restes.length ? ", sauf " + restes.join(", ") : ""}`);
  }
  ok((await comme(A.admin, "select count(*)::int n from profils")).r[0].n === 1, "l'administratrice ne voit plus que son propre profil");
  const m = (await comme(A.employe, "select mon_abonnement() m")).r[0].m;
  ok(m.statut === "suspendu" && m.ouverte === false && !("formule" in m) && !JSON.stringify(m).includes("essai du contrôle"), "elle lit son statut, jamais la note de l'éditeur ni un montant");
  // Aucune fonction ouverte aux connectés ne rend encore des lignes : celles sans argument, plus celles qui prennent l'entreprise.
  // Ouvertes exprès à l'administration d'une agence suspendue (migration 249) : éprouvées plus bas, refus de l'employé compris.
  const libres = ["mon_abonnement", "toutes_permissions", "dossiers_a_exporter", "fermeture_etat", "fermeture_en_cours", "export_tables"];
  const fonctions = await q("select p.proname n, p.proretset s, pg_get_function_identity_arguments(p.oid) a, p.prorettype::regtype::text t from pg_proc p where p.pronamespace = 'public'::regnamespace and p.provolatile <> 'v' and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute') and (p.pronargs = 0 or (p.pronargs = 1 and p.proargtypes[0] = 'uuid'::regtype))");
  const parlantes = [];
  let temoins = 0;
  for (const f of fonctions.filter((x) => !libres.includes(x.n))) {
    const parle = (r, dedans) => r.ok && JSON.stringify(r.r).includes(dedans);
    const appel = (o) => (f.a ? `select to_jsonb(x) j from ${f.n}('${f.n.startsWith("whatsapp_peut") ? o.conv : /org/.test(f.a) ? o.org : o.entite}') x` : `select to_jsonb(x) j from ${f.n}() x`);
    for (const [o, u] of [[A, A.admin], [A, A.employe], [A, A.chauffeur]]) { const r = await comme(u, appel(o)); if (parle(r, "alize") || parle(r, "Alizé") || parle(r, o.org) || parle(r, o.entite) || (r.ok && r.r.some((x) => x.j === true && f.a))) parlantes.push(f.n); }
    const r = await comme(B.admin, appel(B)); if (parle(r, "bora") || parle(r, B.org) || parle(r, B.entite) || (r.ok && r.r.some((x) => x.j === true && f.a))) temoins++;
  }
  ok(parlantes.length === 0 && temoins > 5, `${fonctions.length} fonctions de lecture appelées par les comptes suspendus : aucune ne répond sur l'agence (${temoins} répondent chez B)${parlantes.length ? " ; parlent : " + [...new Set(parlantes)].join(", ") : ""}`);
}
// Un téléphone perdu ne doit enfermer personne dehors (migration 247, dès qu'elle est dans le dossier) : un vrai code de secours, dans les deux états.
async function secours() {
  if (!(await un("select to_regprocedure('public.utiliser_code_secours(text)') f")).f) return;
  await db.exec("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, status text); create table if not exists auth.sessions (id uuid primary key, user_id uuid)");
  await db.exec("begin");
  await db.query("insert into auth.mfa_factors (id, user_id, status) values (gen_random_uuid(), $1, 'verified')", [A.admin]);
  await db.query("insert into second_facteur_codes (user_id, sel, empreinte) select $1, s, sha256(uuid_send(s) || convert_to('ABCDEFGHJKLMNPQR', 'UTF8')) from (select gen_random_uuid() s) x", [A.admin]);
  await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [A.admin, JSON.stringify({ sub: A.admin, role: "authenticated", aal: "aal1", session_id: "11111111-0000-4000-8000-00000000000a" })]);
  await db.exec("set local role authenticated");
  let r; try { r = (await un("select utiliser_code_secours('ABCD-EFGH-JKLM-NPQR') r")).r; } catch (e) { r = { err: e.message }; }
  await db.exec("rollback");
  ok(r.ok === true, `${await statut(A)} : un code de secours du second facteur est accepté${r.ok ? "" : " ; " + JSON.stringify(r)}`);
}
await secours();
{
  // Partir reste possible : les fichiers de l'agence se téléchargent par son administration seule, jamais ceux d'une autre. Les données et la demande de
  // fermeture passent par les fonctions de la 249, éprouvées ici dès qu'elle est dans le dossier.
  await db.query("insert into storage.objects (bucket_id, name) values ('pieces', $1), ('images-entreprises', $2), ('pieces', $3), ('banque-pieces', $1), ('whatsapp', $2), ('whatsapp-sortant', $1)", [`${A.entite}/${A.dossier}/a.pdf`, `${A.org}/logo.png`, `${B.entite}/${B.dossier}/b.pdf`]);
  const fichiers = async (u) => { const r = await comme(u, "select bucket_id || '/' || name f from storage.objects order by 1"); return r.ok ? r.r.map((x) => x.f) : [r.err]; };
  const f = await fichiers(A.admin);
  ok(f.length === 4 && f.every((x) => x.includes(A.entite) || x.includes(A.org)), `suspendue : l'administration télécharge encore les fichiers de son agence, et eux seuls (${f.length})`);
  ok((await fichiers(A.employe)).length === 0 && (await fichiers(A.chauffeur)).length === 0, "ni l'employé ni le chauffeur");
  ok((await fichiers(B.admin)).every((x) => !x.includes(A.entite) && !x.includes(A.org)), "l'autre agence n'en voit aucun (témoin)");
  if ((await un("select to_regprocedure('public.export_tables(uuid)') f")).f) {
    const x = await comme(A.admin, "select export_tables() e");
    ok(x.ok && x.r[0].e.tables.some((t) => t.table === "clients" && t.lignes === 1) && !x.r[0].e.tables.some((t) => t.table === "abonnements_historique"), `suspendue : l'export rend les données de l'agence, sans les notes de l'éditeur${x.ok ? "" : " ; " + x.err}`);
    const pg = await comme(A.admin, "select export_page('clients') p");
    ok(pg.ok && JSON.stringify(pg.r[0].p).includes("Cliente Fictive"), "page par page aussi");
    ok(!(await comme(A.employe, "select export_tables()")).ok, "un employé n'exporte pas");
    const dem = await comme(A.admin, "select demander_fermeture('Alizé Voyages') d", { garder: true });
    ok(dem.ok && (await statut(A)) === "suspendu", `suspendue : la fermeture se demande, le statut ne bouge pas${dem.ok ? "" : " ; " + dem.err}`);
    const li = (await comme(editeur, "select editeur_agence($1) f", { params: [A.org] })).r[0].f;
    ok(!!li.effacable_le && li.alertes.includes("fermeture"), "l'éditeur voit la date à côté du statut");
    ok((await comme(A.admin, "select annuler_fermeture() d", { garder: true })).ok && !(await comme(editeur, "select editeur_agence($1) f", { params: [A.org] })).r[0].f.effacable_le, "et elle s'annule");
  } else {
    const li = (await comme(editeur, "select editeur_agence($1) f", { params: [A.org] })).r[0].f;
    ok("effacable_le" in li && li.effacable_le === null, "sans la migration 249, la fiche tient : aucune fermeture à montrer");
  }
}
{
  const r = await comme(editeur, "select editeur_retablir($1, 'réglé au téléphone') s", { params: [A.org], garder: true });
  ok(r.r[0].s === "lecture_seule", "rétablir : l'agence revient à son statut d'avant la suspension (lecture seule)");
  await payer(A, await jour(A, 31), "11111111-0000-4000-8000-000000000002");
  ok((await statut(A)) === "actif", "puis un encaissement rouvre tout");
  await passer("retour à payé", OUVERT, true);
  await gerer(A, "suspendu");
  ok((await payer(A, await jour(A, 40), "11111111-0000-4000-8000-000000000003")).r[0].s === "suspendu", "un encaissement ne lève pas une suspension : seul l'éditeur rétablit");
  await dates(A, { prochaine_echeance: await jour(A, -3) });
  ok((await comme(editeur, "select editeur_retablir($1) s", { params: [A.org], garder: true })).r[0].s === "impaye", "rétablir après une échéance passée : impayé, avec son délai de grâce");
  ok((await abo(A)).gf === (await jour(A, 25)), `délai compté depuis l'échéance (${(await abo(A)).gf})`);
  const avant = (await abo(A)).gf;
  await gerer(A, "suspendu");
  await comme(editeur, "select editeur_retablir($1)", { params: [A.org], garder: true });
  ok((await statut(A)) === "impaye" && (await abo(A)).gf === avant, "suspendre puis rétablir une agence impayée ne lui rajoute pas un jour de grâce");
  for (const v of ["fermeture_demandee", "ferme", "n'importe quoi"]) { let e = ""; try { await db.query("select organisation_transition($1, $2)", [A.org, v]); } catch (x) { e = x.message; } ok(/Passage de statut refusé/.test(e), `« ${v} » n'est pas un statut`); }
  let e = ""; try { await db.query("update organisations set statut = 'essai' where id = $1", [A.org]); } catch (x) { e = x.message; }
  ok(/Passage de statut refusé/.test(e), "un passage interdit (impayé vers essai) est refusé aussi par une écriture directe en SQL");
  await db.query("select organisation_transition($1, 'lecture_seule')", [A.org]);
  await gerer(A, "essai", await jour(A, 10));
  ok((await statut(A)) === "essai" && (await abo(A)).ef === (await jour(A, 10)), "l'éditeur peut rouvrir un essai, avec sa date");
}

console.log("== 6. Dates, fuseaux, avis ==");
{
  const h = await q("select genre, avant, apres, auto, par_nom, motif from abonnements_historique where organisation_id = $1 order by id", [A.org]);
  ok(h.filter((x) => x.genre === "statut").length >= 12 && h.some((x) => x.auto && x.apres === "impaye" && !x.par_nom) && h.some((x) => !x.auto && x.par_nom === "Éditeur" && x.motif === "essai du contrôle"), `chaque passage est dans l'historique, avec qui, quand et pourquoi (${h.length} lignes)`);
  const nb = async (u, t) => (await un("select count(*)::int n from notifications where user_id = $1 and type like 'abonnement.%' and donnees->>'evenement' = $2", [u, t])).n;
  ok((await nb(A.admin, "lecture_seule")) >= 1 && (await nb(editeur, "lecture_seule")) >= 1 && (await nb(A.employe, "lecture_seule")) === 0 && (await nb(B.admin, "lecture_seule")) === 0, "l'administration de l'agence et l'éditeur sont prévenus, pas l'employé ni l'autre agence");
  await gerer(A, "essai", await jour(A, 12));
  ok((await un("select count(*)::int n from abonnements_historique where organisation_id = $1 and genre = 'essai'", [A.org])).n === 1, "prolonger l'essai s'écrit aussi dans l'historique");

  // Avis à 7, 3 et 1 jour, une seule fois chacun, même si la tâche repasse dans la journée ou saute un jour.
  await db.exec("delete from notifications");
  const recus = [];
  for (const reste of [9, 8, 7, 7, 6, 4, 2, 2, 1, 0]) { await dates(A, { essai_fin: "2030-01-31" }); await db.exec(`create or replace function jour_organisation(p_org uuid) returns date language sql stable as $$ select date '2030-01-31' - ${reste} $$`); await echeances(); recus.push((await nb(A.admin, "avis_essai"))); }
  ok(JSON.stringify(recus) === JSON.stringify([0, 0, 1, 1, 1, 1, 2, 2, 3, 3]), `avis de fin d'essai à 7, 3 et 1 jour, sans doublon (reçus au fil des jours : ${recus.join(", ")})`);
  await db.exec(lire("migration-157-contexte-organisation.sql").match(/create or replace function jour_organisation[\s\S]*?\$\$;/)[0]);

  // « Le 5 » à Lisbonne et à Bangkok, la même seconde : 5 mars 2027, 18 h 30 UTC = le 5 à Lisbonne, déjà le 6 à Bangkok.
  const vraie = (await un("select pg_get_functiondef('jour_organisation(uuid)'::regprocedure) d")).d;
  await gerer(A, "actif", await jour(A, 5));
  await dates(A, { prochaine_echeance: "2027-03-05" });
  await dates(B, { prochaine_echeance: "2027-03-05" });
  const a = async (instant) => { await db.exec(vraie.replace("now()", `timestamptz '${instant}'`)); await echeances(); return `${await statut(A)} / ${await statut(B)}`; };
  ok((await a("2027-03-05 16:59:00+00")) === "actif / actif", "échéance « le 5 », le 5 à 16 h 59 UTC : les deux agences sont à jour (23 h 59 à Bangkok)");
  ok((await a("2027-03-05 18:30:00+00")) === "actif / impaye", "à 18 h 30 UTC : le 6 à Bangkok, impayé ; encore le 5 à Lisbonne, à jour");
  ok((await a("2027-03-06 00:01:00+00")) === "impaye / impaye", "à 0 h 01 UTC le 6 : Lisbonne aussi");
  await db.exec(vraie);

  // Une tâche posée en retard ne ferme pas d'un coup.
  await gerer(A, "actif", await jour(A, 5));
  await dates(A, { prochaine_echeance: await jour(A, -90), grace_jours: null });
  await echeances();
  ok((await statut(A)) === "impaye" && (await abo(A)).gf === (await jour(A, 7)), "échéance passée depuis 90 jours au premier passage : sept jours de grâce quand même");

  // Encaissements : partiel, autre devise, remboursement, annulation.
  const noter = (champs, id) => comme(editeur, "select editeur_noter_encaissement($1, $2, $3) s", { params: [A.org, id, JSON.stringify({ recu_le: "2026-12-01", devise: "EUR", moyen: "Espèces", ...champs })], garder: true });
  const avantPartiel = (await abo(A)).pe;
  ok((await noter({ montant: 3 }, "22222222-0000-4000-8000-000000000001")).r[0].s === "impaye" && (await abo(A)).pe === avantPartiel, "un encaissement partiel, sans échéance, ne rouvre rien et ne bouge pas la date");
  ok((await noter({ montant: 7, devise: "chf", echeance: await jour(A, 20) }, "22222222-0000-4000-8000-000000000002")).r[0].s === "actif", "le reste, dans une autre devise, avec l'échéance suivante : actif");
  ok((await noter({ montant: -2 }, "22222222-0000-4000-8000-000000000003")).ok, "un remboursement se note en négatif");
  {
    const avant = (await abo(A)).pe, r = await noter({ montant: -100, echeance: await jour(A, 200) }, "22222222-0000-4000-8000-000000000007");
    ok(!r.ok && /remboursement/.test(r.err) && (await abo(A)).pe === avant, "un remboursement ne pose jamais d'échéance");
  }
  ok(!(await noter({ montant: 0 }, "22222222-0000-4000-8000-000000000004")).ok && !(await noter({ montant: 5, recu_le: "2099-01-01" }, "22222222-0000-4000-8000-000000000005")).ok && !(await noter({ montant: 5, moyen: " " }, "22222222-0000-4000-8000-000000000006")).ok, "montant nul, date future et moyen vide sont refusés");
  const annuler = (id, motif) => comme(editeur, "select editeur_annuler_encaissement($1, $2)::text e", { params: [id, motif], garder: true });
  ok(!(await annuler("22222222-0000-4000-8000-000000000002", " ")).ok, "annuler demande une raison");
  ok((await annuler("22222222-0000-4000-8000-000000000002", "saisi deux fois")).r[0].e === avantPartiel, "annuler rend l'échéance d'avant");
  // Trois encaissements qui s'enchaînent, annulés dans les six ordres : toujours la date de départ, et jamais celle d'un encaissement annulé.
  {
    const depart = (await abo(A)).pe, dates = [await jour(A, 31), await jour(A, 62), await jour(A, 62)], faux = [];
    let k = 0;
    for (const ordre of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const ids = dates.map(() => `33333333-0000-4000-8000-${String(++k).padStart(12, "0")}`);
      for (const [i, id] of ids.entries()) await noter({ montant: 1, echeance: dates[i] }, id);
      const restants = new Set([0, 1, 2]);
      for (const i of ordre) {
        restants.delete(i);
        await annuler(ids[i], "essai");
        const attendue = restants.size ? dates[Math.max(...restants)] : depart, lue = (await abo(A)).pe;
        if (lue !== attendue) faux.push(`${ordre.map((x) => x + 1).join(", ")}, après l'annulation du ${i + 1} : ${lue} au lieu de ${attendue}`);
      }
    }
    await db.query("delete from abonnements_encaissements where id::text like '33333333-%'");
    ok(faux.length === 0, `trois encaissements annulés dans les six ordres : l'échéance suit ceux qui restent, puis revient au départ${faux.length ? " ; " + faux.join(" | ") : ""}`);
  }
  await echeances();
  ok((await statut(A)) === "impaye", "et le passage suivant remet l'agence en impayé, avec un délai de grâce");
  const m = (await comme(A.admin, "select mon_abonnement() m")).r[0].m;
  ok(m.encaissements.length === 5 && !m.encaissements.some((x) => Number(x.montant) === 7), `l'administration voit ses règlements, sans l'annulé (${m.encaissements.length})`);
  ok(!("montant" in (await comme(A.employe, "select mon_abonnement() m")).r[0].m), "l'employé voit le statut et les dates, pas les montants");
  ok((await comme(editeur, "select mon_abonnement() m")).r[0].m.hors_cycle === true, "Zwald : hors cycle, aucun bandeau");
}

{
  // Un essai déjà fini que personne n'a annoncé gagne sept jours et son avis ; annoncé, il se ferme.
  await db.exec("delete from notifications");
  await gerer(A, "lecture_seule"); await secours(); await gerer(A, "essai", await jour(A, 10));
  await dates(A, { essai_debut: null, essai_fin: await jour(A, -4) });
  await echeances();
  ok((await statut(A)) === "essai" && (await abo(A)).ef === (await jour(A, 7)) && (await un("select count(*)::int n from notifications where user_id = $1 and donnees->>'evenement' = 'avis_essai'", [A.admin])).n === 1, "essai fini depuis quatre jours sans aucun avis : sept jours de plus et l'administration prévenue, jamais une fermeture surprise");
  await dates(A, { essai_fin: await jour(A, -1) });
  await echeances();
  ok((await statut(A)) === "lecture_seule", "une fois prévenue, la date passée ferme");
  await gerer(A, "essai", await jour(A, 10));
  ok((await un("select essai_averti_le e from abonnements_organisation where organisation_id = $1", [A.org])).e === null, "une nouvelle date d'essai remet l'avis à zéro");
  // Trop de fermetures d'un coup : rien ne se ferme, l'éditeur est prévenu une fois.
  await db.exec(`insert into organisations (nom, statut) select 'Lot ' || i, 'impaye' from generate_series(1, 8) i; insert into abonnements_organisation (organisation_id, grace_fin) select id, current_date - 10 from organisations where nom like 'Lot %'`);
  const lot = async () => (await un("select count(*)::int n from organisations where nom like 'Lot %' and statut = 'lecture_seule'")).n;
  const r1 = await echeances(); await echeances();
  const prevenu = (await un("select count(*)::int n from notifications where user_id = $1 and donnees->>'evenement' = 'plafond'", [editeur])).n;
  ok(r1.retenus === 8 && (await lot()) === 0 && prevenu === 1, `huit agences sur dix à fermer d'un coup : aucune ne ferme, l'éditeur est prévenu une fois (${prevenu})`);
  await db.query("select abonnement_echeances(true)");
  ok((await lot()) === 8, "les dates vérifiées, l'éditeur passe outre");
  await db.exec("delete from organisations where nom like 'Lot %'");
}
console.log("== 7. L'éditeur seul ==");
{
  const fonctions = [["editeur_agences", "select editeur_agences('{}')", []], ["editeur_agence", "select editeur_agence($1)", [B.org]], ["editeur_changer_statut", "select editeur_changer_statut($1, 'suspendu')", [B.org]], ["editeur_retablir", "select editeur_retablir($1)", [B.org]], ["editeur_regler_abonnement", "select editeur_regler_abonnement($1, '{\"formule\": \"x\"}')", [B.org]], ["editeur_abonnement_defauts", "select editeur_abonnement_defauts(10, 10)", []], ["editeur_noter_encaissement", "select editeur_noter_encaissement($1, gen_random_uuid(), '{}')", [B.org]], ["editeur_annuler_encaissement", "select editeur_annuler_encaissement($1, 'x')", ["22222222-0000-4000-8000-000000000001"]]];
  for (const [nom, sql, p] of fonctions) {
    const refus = [];
    for (const u of [A.admin, A.employe, A.chauffeur, B.admin, null]) { const r = await comme(u, sql, { params: p }); if (!r.ok && r.code === "42501") refus.push(u); }
    ok(refus.length === 5, `${nom} : refusée à l'administration, à l'employé, au chauffeur, à l'autre agence et au visiteur`);
  }
  ok((await comme(editeur, "select editeur_abonnement_defauts(21, 14) d")).r[0].d.essai_jours === 21, "témoin : l'éditeur règle les durées par défaut");
  for (const t of ["abonnements_organisation", "abonnements_historique", "abonnements_encaissements"]) ok(!(await comme(A.admin, `select * from ${t}`)).ok && !(await comme(editeur, `select * from ${t}`)).ok, `${t} : aucun accès direct, éditeur compris`);
  const r = await comme(editeur, "select editeur_regler_abonnement($1, $2) r", { params: [A.org, JSON.stringify({ formule: "Formule d'essai", montant: "12.50", devise: "eur", periode: "an" })], garder: true });
  ok(r.ok && r.r[0].r.devise === "EUR" && Number(r.r[0].r.montant) === 12.5, "formule, montant, devise et période se règlent");
  ok(!(await comme(editeur, "select editeur_regler_abonnement($1, '{\"statut\": \"actif\"}')", { params: [A.org] })).ok, "un champ inconnu est refusé");
  await db.exec("begin");
  const v = await un("select formule, montant, devise from abonnements_organisation where organisation_id = $1", [B.org]);
  ok(v.formule === null && v.montant === null && v.devise === null, "aucun prix au départ : formule, montant et devise sont vides");
  await db.exec("rollback");
}

console.log("== 8. Cinq cents agences ==");
{
  await db.exec(`insert into organisations (nom, fuseau, langue, statut, options) select 'Agence fictive ' || lpad(i::text, 3, '0'), (array['Europe/Lisbon', 'Asia/Bangkok', 'America/New_York'])[1 + i % 3], 'fr', (array['essai', 'actif', 'actif', 'impaye', 'lecture_seule', 'suspendu'])[1 + i % 6], case when i % 2 = 0 then array['assistant', 'whatsapp'] else '{}' end from generate_series(1, 500) i;
    insert into abonnements_organisation (organisation_id, essai_fin, prochaine_echeance, grace_fin, formule) select id, current_date + 5, current_date + 12, current_date + 3, 'Formule' from organisations where nom like 'Agence fictive%';
    insert into entites (nom, slug, organisation_id) select nom, 'f', id from organisations where nom like 'Agence fictive%';
    insert into auth.users (email, raw_app_meta_data, last_sign_in_at) select 'a' || n || '-' || row_number() over () || '@fictif.test', jsonb_build_object('organisation_id', o.id), now() - interval '1 day' * n from organisations o, generate_series(1, 4) n where o.nom like 'Agence fictive%';
    insert into journal (entite_id, organisation_id, table_name, action, created_at) select e.id, e.organisation_id, 'dossiers', 'update', now() - interval '1 hour' * n from entites e, generate_series(1, 40) n where e.slug = 'f';
    insert into quotas_organisation (organisation_id, ia_plafond_mois) select id, 20 from organisations where nom like 'Agence fictive%' on conflict do nothing;
    insert into assistant_journal (entite_id, user_id, usage, statut, cout_estime_usd) select e.id, p.user_id, 'agent', 'ok', 0.5 from entites e join lateral (select user_id from profils where organisation_id = e.organisation_id limit 1) p on true, generate_series(1, 20) where e.slug = 'f'; analyze`);
  const lister = async (p) => { const t = performance.now(); const r = await comme(editeur, "select editeur_agences($1) l", { params: [JSON.stringify(p)] }); if (!r.ok) throw new Error(r.err); return { ...r.r[0].l, ms: performance.now() - t }; };
  const tours = []; for (let i = 0; i < 4; i++) tours.push(await lister({}));
  const l = tours.sort((x, y) => x.ms - y.ms)[0];
  ok(l.agences === 502 && l.lignes.length === 50, `502 agences, 50 lignes rendues en ${Math.round(l.ms)} ms`);
  ok(l.ms < 8000, "sous les huit secondes de l'API, même sur une machine saturée (54 ms sur PostgreSQL 17, mesuré à part)");
  ok(!JSON.stringify(await lister({ recherche: "Zwald" })).includes("Zwald") && !l.lignes.some((x) => x.id === Z), "l'organisation éditrice n'est jamais dans la liste");
  const vus = new Set(); for (let d = 0; d < 520; d += 100) for (const x of (await lister({ tri: "echeance", limite: 100, decalage: d })).lignes) vus.add(x.id);
  ok(vus.size === 502, "les pages ne sautent ni ne répètent aucune agence");
  ok((await lister({ recherche: "fictive 04" })).total === 10 && (await lister({ recherche: "ADMIN@ALIZE" })).total === 1, "recherche par nom et par adresse de l'administration");
  ok((await lister({ recherche: "%" })).total === 0, "un signe de recherche SQL est cherché tel quel");
  ok((await lister({ statuts: ["impaye", "suspendu"] })).lignes.every((x) => ["impaye", "suspendu"].includes(x.statut)), "filtre par statut");
  const al = await lister({ alerte: "toutes", limite: 100 });
  ok(al.total > 0 && al.total < 502 && al.lignes.every((x) => x.alertes.length), `filtre par alerte (${al.total} agences)`);
  const u = (await lister({ tri: "usage", sens: "desc", limite: 100 })).lignes.map((x) => x.usage_le || "");
  ok(JSON.stringify(u) === JSON.stringify([...u].sort().reverse()), "tri par dernier usage");
  const t = performance.now(); const p = await echeances();
  ok(p.erreurs === 0, `passage daté sur 502 agences en ${Math.round(performance.now() - t)} ms, sans erreur`);
  const f = (await comme(editeur, "select editeur_agence($1) f", { params: [A.org] })).r[0].f;
  ok(f.historique.length > 10 && f.encaissements.some((x) => x.annule_le) && f.admin_email === "admin@alize.test", "la fiche rend l'historique, les encaissements (annulés compris) et l'administration");
  const clefs = JSON.stringify(f); ok(!clefs.includes("Cliente Fictive"), "aucune donnée de client final dans la fiche");
  ok((await copies()) === 0, "après tout le parcours, chaque compte a l'état de son organisation");
  // Coût du verrou : une modification d'une ligne, même agence, avec et sans le déclencheur.
  const mesurer = async () => { await db.exec("begin"); await db.query("select set_config('request.jwt.claim.sub', $1, true)", [B.admin]); const d = performance.now(); for (let i = 0; i < 500; i++) await db.query("update clients set nom = nom where id = $1", [B.client]); const r = (performance.now() - d) / 500; await db.exec("rollback"); return r; };
  await mesurer(); const avec = await mesurer();
  await db.exec("alter table clients disable trigger a_verrou_abonnement"); const sans = await mesurer(); await db.exec("alter table clients enable trigger a_verrou_abonnement");
  console.log(`  mesure : une écriture avec le verrou ${avec.toFixed(3)} ms, sans ${sans.toFixed(3)} ms, 502 agences en base`);
}

if (process.env.MATRICE) {
  const md = [`| Étape | Statut | ${COMPTES.map((c) => c[0]).join(" | ")} | IA |`, `|---|---|${COMPTES.map(() => "---").join("|")}|---|`, ...matrice.map((m) => `| ${m.nom} | ${m.s} | ${COMPTES.map(([c]) => m.ligne[c].join(", ") || "rien").join(" | ")} | ${m.ia ? "oui" : "non"} |`)];
  fs.writeFileSync(process.env.MATRICE, md.join("\n") + "\n");
}
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
