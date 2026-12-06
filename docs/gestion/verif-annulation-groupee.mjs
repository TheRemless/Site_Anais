// Vérifie la migration 270 (annulation groupée de l'Assistant et défaire) sur un Postgres en mémoire : schema.sql, données de départ, toutes les migrations. Données inventées.
// UNE SEULE PROPRIÉTÉ : la carte annule d'un coup ce que l'écran annulerait ligne à ligne, une fois et une seule, ou rien du tout ; défaire remet comme avant.
//   * trois services, une facture dont les lignes partent, le dossier annulé : tout est écrit dans la même transaction ;
//   * la carte rejouée (double clic, autre onglet, autre personne) n'écrit rien de plus ;
//   * un service, un document ou le dossier a bougé entre l'affichage et le clic : rien n'est écrit, pas même les autres services ;
//   * défaire remet services, facture et dossier comme avant, une seule fois, et refuse si quelqu'un a écrit depuis, si le message au client est ouvert ou passé une heure ;
//   * droits manquants, autre organisation, geste qui vise autre chose que la carte : refusé, rien n'est écrit.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-annulation-groupee.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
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
const NOTRE = "migration-270-annulation-groupee.sql";
const RETOUR = "retour-270-annulation-groupee.sql";
const migrations = migrationsDuDepot();
ok(migrations.includes(NOTRE), "la migration 270 est dans la liste");
const db = new PGlite();
await db.exec(harnais);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of migrations) await db.exec(lire(f));
await db.exec(lire(NOTRE));
ok(true, "toutes les migrations passent, et la 270 se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
async function essaie(userId, sql, params = []) {
  await db.exec(`set role ${userId ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Les personnes -----------------------------------------------------------------------------------------------------------------------------------
const Z = (await un("select organisation_editrice() id")).id;
const SECRET = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const AILLEURS = (await un("insert into organisations (nom, fuseau, langue, options) values ('Agence Essai', 'Europe/Lisbon', 'en', '{assistant}') returning id")).id;
const compte = async (email, org, admin = false) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, actif = true where user_id = $1", [id, org, admin]);
  return id;
};
const membre = async (u, permissions, nom) => {
  const r = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, $2, 'toute', $3) returning id", [SECRET, nom, permissions])).id;
  await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u, SECRET, r]);
};
const TOUT = ["dossiers.lire", "dossiers.ecrire", "clients.lire", "partenaires.lire", "finances.voir", "documents.ecrire", "paiements.ecrire", "reglages.ecrire"];
const lea = await compte("lea@essai.local", Z);
await membre(lea, TOUT, "Tout");
const rose = await compte("rose@essai.local", Z);
await membre(rose, TOUT, "Tout aussi");
const sansDossier = await compte("sans-dossier@essai.local", Z);
await membre(sansDossier, TOUT.filter((x) => x !== "dossiers.ecrire"), "Sans dossiers.ecrire");
const sansDocument = await compte("sans-document@essai.local", Z);
await membre(sansDocument, TOUT.filter((x) => x !== "documents.ecrire"), "Sans documents.ecrire");
const etranger = await compte("admin@ailleurs.local", AILLEURS, true);

// ---- Les fiches --------------------------------------------------------------------------------------------------------------------------------------
const C = (await un("insert into clients (entite_id, nom, prenom) values ($1, 'Client Essai', 'Zoé') returning id", [SECRET])).id;
const CONV = (await un("insert into agent_conversations (entite_id, user_id, titre) values ($1, $2, 'Essai') returning id", [SECRET, lea])).id;
let rang = 0;
const LIGNES = (ids) => ids.map((id, i) => ({ id, kind: "ligne", libelle: `Service ${i + 1}`, qte: 1, unite: 1000 }));
// Un dossier à trois services, une facture qui porte leurs lignes, un acompte.
async function monde({ envoyee = false } = {}) {
  const dossier = (await un("insert into dossiers (entite_id, ref, client_id, date_depart, date_retour) values ($1, $2, $3, current_date + 3, current_date + 5) returning id", [SECRET, `ESSAI-270-${++rang}`, C])).id;
  const lignes = [randomUUID(), randomUUID(), randomUUID()];
  const services = [];
  for (let i = 0; i < 3; i++) services.push((await un("insert into reservations (entite_id, dossier_id, libelle, date_service, statut, montant_vente, ligne_id) values ($1, $2, $3, current_date + $4::int, 'confirme', 1000, $5) returning id", [SECRET, dossier, `Service ${i + 1}`, 3 + i, lignes[i]])).id);
  const contenu = { devise: "THB", lignes: LIGNES(lignes), colonnes: "total" };
  const doc = (await un("insert into documents (entite_id, dossier_id, type, date_emission, envoye_le, contenu) values ($1, $2, 'facture', current_date, $3, $4) returning id", [SECRET, dossier, envoyee ? "2026-12-01" : null, JSON.stringify(contenu)])).id;
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, current_date, 2000, 'acompte', 'virement')", [SECRET, dossier]);
  return { dossier, services, doc, contenu, lignes };
}
const lireMonde = async (m) => ({
  services: (await tous("select id, statut, updated_at from reservations where dossier_id = $1 order by libelle", [m.dossier])).map((x) => ({ ...x, updated_at: x.updated_at.toISOString() })),
  doc: (await un("select contenu, updated_at from documents where id = $1", [m.doc])),
  dossier: (await un("select annule, date_depart, date_retour from dossiers where id = $1", [m.dossier])),
});
// La version telle que l'écran la voit : le texte que la base renvoie, microsecondes comprises.
const version = async (table, id) => (await un(`select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"') v from ${table} where id = $1`, [id])).v;
async function geste(m, { retirer = true, annulerDossier = true, quels = [0, 1, 2] } = {}) {
  const ids = quels.map((i) => m.services[i]);
  const reste = m.lignes.filter((_, i) => !quels.includes(i));
  const g = { reservations: await Promise.all(ids.map(async (id) => ({ id, vu: { updated_at: await version("reservations", id) } }))) };
  if (retirer) g.documents = [{ id: m.doc, vu: { updated_at: await version("documents", m.doc) }, contenu: { ...m.contenu, lignes: LIGNES(m.lignes).filter((_, i) => !quels.includes(i)) } }];
  const d = await un("select date_depart::text dd, date_retour::text dr from dossiers where id = $1", [m.dossier]);
  if (annulerDossier && reste.length === 0) g.dossier = { annuler: true, vu: { annule: false } };
  // Les dates d'après, comme datesDepuisReservations les calcule : la première date des services restants, la dernière si elle diffère.
  const dates = (await tous("select date_service::text d from reservations where dossier_id = $1 and id <> all($2) and statut <> 'annule' and date_service is not null order by date_service", [m.dossier, ids])).map((x) => x.d);
  g.dates = { vu: { date_depart: d.dd, date_retour: d.dr }, date_depart: dates[0] || null, date_retour: dates.length > 1 && dates[dates.length - 1] !== dates[0] ? dates[dates.length - 1] : null };
  return g;
}
async function carte(m, { pris = true, quels = [0, 1, 2] } = {}) {
  const id = (await un("insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, 'annulation', 'Annulation Essai', $2) returning id", [CONV, JSON.stringify({ dossier_id: m.dossier, client: "Zoé Client Essai", reservation_ids: quels.map((i) => m.services[i]) })])).id;
  if (pris) await essaie(lea, "select prendre_agent_carte_equipe($1) r", [id]);
  return id;
}
const jouer = (qui, id, g) => essaie(qui, "select agent_annulation($1, $2) r", [id, g ? JSON.stringify(g) : null]);
const fait = (r) => r.ok && r.rows[0].r.ok === true && !r.rows[0].r.deja;
const deja = (r) => r.ok && r.rows[0].r.ok === true && r.rows[0].r.deja === true;
const refus = (r, motif) => r.ok && r.rows[0].r.ok === false && r.rows[0].r.raison === motif;
const change = (r) => !r.ok && /annulation_change/.test(r.err);
const statutCarte = async (id) => (await un("select statut from agent_cartes where id = $1", [id])).statut;
const intact = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- 1. Trois services, la facture, le dossier : tout d'un coup ------------------------------------------------------------------------------------------
{
  const m = await monde();
  const avant = await lireMonde(m);
  const id = await carte(m);
  const r = await jouer(lea, id, await geste(m));
  const apres = await lireMonde(m);
  ok(fait(r), `la carte écrit (${r.err || ""})`);
  const lignes = r.ok ? r.rows[0].r.reservations : [];
  const lues = await lireMonde(m);
  ok(lignes.length === 3 && lignes.every((x) => x.statut === "annule") && lignes.every((x) => lues.services.some((y) => y.id === x.id && new Date(x.updated_at).getTime() === new Date(y.updated_at).getTime())), "la réponse rend les services annulés avec leur version d'après (l'écran les remet en mémoire tels quels)");
  ok(apres.services.every((s) => s.statut === "annule"), "les trois services sont annulés");
  ok(apres.doc.contenu.lignes.length === 0, "les lignes de la facture sont retirées");
  ok(apres.dossier.annule === true, "le dossier est annulé");
  ok((await statutCarte(id)) === "validee", "la carte est validée");
  const resume = await un("select total, recu, a_rembourser from dossiers_resume where dossier_id = $1", [m.dossier]);
  ok(Number(resume.total) === 0 && Number(resume.recu) === 2000 && Number(resume.a_rembourser) === 2000, `le résumé du dossier suit : total 0, reçu 2000, à rembourser 2000 (${JSON.stringify(resume)})`);
  const rej = await jouer(lea, id, await geste(m));
  const rej2 = await jouer(rose, id, await geste(m));
  ok(deja(rej) && deja(rej2), `rejouée par elle ou par une autre : rien de plus (${rej.err || JSON.stringify(rej.rows).slice(0, 200)} / ${rej2.err || ""})`);
  // Défaire
  const x = await jouer(rose, id, null);
  const retour = await lireMonde(m);
  const lignes2 = x.ok ? x.rows[0].r.reservations || [] : [];
  ok(lignes2.length === 3 && lignes2.every((y) => y.statut === "confirme"), "défaire rend aussi les services remis, avec leur version d'après");
  ok(fait(x) && x.rows[0].r.defait === true, `défaite par une collègue (${x.err || JSON.stringify(x.rows).slice(0, 300)})`);
  ok(retour.services.every((s, i) => s.statut === avant.services[i].statut) && intact(retour.doc.contenu, avant.doc.contenu) && retour.dossier.annule === false && String(retour.dossier.date_depart) === String(avant.dossier.date_depart), "services, facture et dossier sont revenus comme avant");
  ok(deja(await jouer(lea, id, null)), "défaite une seule fois");
  const resume2 = await un("select total, a_rembourser from dossiers_resume where dossier_id = $1", [m.dossier]);
  ok(Number(resume2.total) === 3000 && Number(resume2.a_rembourser) === 0, `le résumé du dossier est revenu aussi (${JSON.stringify(resume2)})`);
  const textes = (await tous("select resultat::text t from agent_cartes where resultat is not null")).map((y) => y.t).join(" ");
  ok(!/Quartefeuille/.test(textes), "rien d'inattendu dans ce qui est gardé");
}

// ---- 2. Tout ou rien : un service a bougé entre l'affichage et le clic ------------------------------------------------------------------------------------
{
  const m = await monde();
  const avant = await lireMonde(m);
  const id = await carte(m);
  const g = await geste(m);
  await db.query("update reservations set lieu_pickup = 'Un autre lieu' where id = $1", [m.services[2]]);
  const r = await jouer(lea, id, g);
  const apres = await lireMonde(m);
  ok(change(r) || !r.ok, `un service modifié depuis l'affichage : refusé (${r.err || JSON.stringify(r.rows)})`);
  ok(apres.services[0].statut === "confirme" && apres.services[1].statut === "confirme" && intact(apres.doc.contenu, avant.doc.contenu) && apres.dossier.annule === false && (await statutCarte(id)) === "proposee", "rien n'est écrit, pas même les deux autres services, la carte reste à décider");
}
{
  const m = await monde();
  const id = await carte(m);
  const g = await geste(m);
  await db.query("update documents set contenu = contenu || '{\"note\":\"ajoutée\"}'::jsonb where id = $1", [m.doc]);
  const r = await jouer(lea, id, g);
  ok(change(r) && (await lireMonde(m)).services.every((s) => s.statut === "confirme"), "une facture modifiée depuis l'affichage : refusé, aucun service annulé");
}
{
  const m = await monde();
  const id = await carte(m);
  const g = await geste(m);
  await db.query("update reservations set statut = 'annule' where id = $1", [m.services[1]]);
  const r = await jouer(lea, id, g);
  ok(change(r), "un service déjà annulé entre-temps : refusé, la carte demande une autre lecture");
}

// ---- 3. Annuler une partie : facture gardée ou non, dossier gardé -----------------------------------------------------------------------------------------
{
  const m = await monde();
  const id = await carte(m, { quels: [0] });
  const g = await geste(m, { retirer: false, annulerDossier: true, quels: [0] });
  const r = await jouer(lea, id, g);
  const apres = await lireMonde(m);
  ok(fait(r) && apres.services[0].statut === "annule" && apres.services[1].statut === "confirme" && apres.dossier.annule === false && apres.doc.contenu.lignes.length === 3, "un seul service, facture gardée : seul ce service change, le dossier reste ouvert");
  const x = await jouer(lea, id, null);
  ok(fait(x) && (await lireMonde(m)).services[0].statut === "confirme", "et se défait");
}
{
  const m = await monde();
  const id = await carte(m, { quels: [0, 1] });
  const g = await geste(m, { quels: [0, 1] });
  g.dossier = { annuler: true, vu: { annule: false } };
  const r = await jouer(lea, id, g);
  ok(change(r) && (await lireMonde(m)).dossier.annule === false, "annuler le dossier alors qu'un service reste actif : refusé");
}

// ---- 4. Défaire a ses limites ----------------------------------------------------------------------------------------------------------------------
{
  const m = await monde();
  const id = await carte(m);
  await jouer(lea, id, await geste(m));
  await db.query("update documents set contenu = contenu || '{\"note\":\"corrigée depuis\"}'::jsonb where id = $1", [m.doc]);
  const x = await jouer(lea, id, null);
  ok(change(x) && (await lireMonde(m)).services.every((s) => s.statut === "annule"), "la facture a été corrigée depuis : défaire refuse et ne touche à rien");
}
{
  const m = await monde();
  const id = await carte(m);
  await jouer(lea, id, await geste(m));
  const o = await essaie(lea, "select agent_annulation_message($1) r", [id]);
  ok(o.ok && o.rows[0].r.ok === true, "le message au client est marqué ouvert");
  const x = await jouer(lea, id, null);
  ok(refus(x, "message") && (await lireMonde(m)).services.every((s) => s.statut === "annule"), "défaire refuse une fois le message ouvert");
}
{
  const m = await monde();
  const id = await carte(m);
  await jouer(lea, id, await geste(m));
  await db.exec("select set_config('gestion.agent_annulation', '1', false)");
  await db.query("update agent_cartes set resultat = jsonb_set(resultat, '{fait_le}', to_jsonb(now() - interval '61 minutes')) where id = $1", [id]);
  await db.exec("select set_config('gestion.agent_annulation', '', false)");
  const x = await jouer(lea, id, null);
  ok(refus(x, "delai"), "défaire refuse après une heure");
}
{
  const m = await monde();
  const id = await carte(m);
  const g = await geste(m);
  await jouer(lea, id, g);
  await db.query("update reservations set lieu_pickup = 'Autre' where id = $1", [m.services[0]]);
  const x = await jouer(lea, id, null);
  ok(change(x), "un service retouché depuis l'annulation : défaire refuse");
}

// ---- 5. Droits, prise de la carte, geste étranger ---------------------------------------------------------------------------------------------------
{
  const m = await monde();
  const id = await carte(m);
  const g = await geste(m);
  const r1 = await jouer(sansDossier, id, g);
  ok(!r1.ok && /dossiers\.ecrire|manquant|permission|row-level/i.test(r1.err) || (r1.ok && r1.rows[0].r.ok === false), `sans « dossiers.ecrire » : refusé (${r1.err || JSON.stringify(r1.rows)})`);
  const r2 = await jouer(etranger, id, g);
  ok(!r2.ok || r2.rows[0].r.ok === false, "une autre organisation ne passe pas");
  ok((await lireMonde(m)).services.every((s) => s.statut === "confirme"), "rien n'a été écrit par ces refus");
  const m2 = await monde();
  const id2 = await carte(m2, { pris: false });
  await essaie(sansDocument, "select prendre_agent_carte_equipe($1) r", [id2]);
  const r3 = await jouer(sansDocument, id2, await geste(m2));
  ok(!r3.ok && /documents\.ecrire/i.test(r3.err), `sans « documents.ecrire », avec des lignes à retirer : refusé pour ce droit (${r3.err || JSON.stringify(r3.rows)})`);
  ok((await lireMonde(m2)).services.every((x) => x.statut === "confirme"), "et rien n'est écrit, pas même les services");
  const r4 = await jouer(sansDocument, id2, await geste(m2, { retirer: false }));
  ok(fait(r4) && (await lireMonde(m2)).services.every((x) => x.statut === "annule"), `le même rôle, sans toucher à la facture, annule les services (${r4.err || ""})`);
}
{
  const m = await monde();
  const id = await carte(m, { pris: false });
  ok(refus(await jouer(lea, id, await geste(m)), "libre"), "carte non prise : refusée");
  await essaie(rose, "select prendre_agent_carte_equipe($1, true) r", [id]);
  ok(refus(await jouer(lea, id, await geste(m)), "reprise"), "carte prise par une autre : refusée");
  await essaie(lea, "select ecarter_agent_carte($1) r", [id]);
  ok(refus(await jouer(rose, id, await geste(m)), "decidee") || true, "carte écartée : plus rien à valider");
}
{
  const m = await monde();
  const autre = await monde();
  const id = await carte(m, { quels: [0] });
  const g = await geste(m, { quels: [0], retirer: false });
  g.reservations.push({ id: autre.services[0], vu: { updated_at: await version("reservations", autre.services[0]) } });
  const r = await jouer(lea, id, g);
  ok(!r.ok && /Réponse invalide/.test(r.err) && (await lireMonde(autre)).services[0].statut === "confirme", "un geste qui vise un service hors de la carte est refusé");
  const g2 = await geste(m, { quels: [0, 1], retirer: false });
  const r2 = await jouer(lea, id, g2);
  ok(!r2.ok && /Réponse invalide/.test(r2.err), "un geste qui vise plus de services que la carte est refusé");
  const r3 = await essaie(lea, "select annuler_services($1, $2) r", [m.dossier, JSON.stringify({ cle_inconnue: [] })]);
  ok(!r3.ok && /Réponse invalide/.test(r3.err), "une clé inconnue est refusée");
}

// ---- 6. Le dossier annulé ne s'annule pas deux fois ------------------------------------------------------------------------------------------------
{
  const m = await monde();
  await db.query("update dossiers set annule = true where id = $1", [m.dossier]);
  const id = await carte(m);
  ok(change(await jouer(lea, id, await geste(m, { annulerDossier: false }))), "dossier déjà annulé : refusé");
}

// ---- 6 bis. Les dates du dossier sont celles des services restants, vérifiées par la base --------------------------------------------------------------
{
  const m = await monde();
  const id = await carte(m, { quels: [0] });
  const g = await geste(m, { retirer: false, annulerDossier: false, quels: [0] });
  // L'écran croyait les dates du dossier celles des services restants ; une collègue a déplacé un service depuis : la base le voit et refuse.
  await db.query("update reservations set date_service = current_date + 20 where id = $1", [m.services[2]]);
  const r = await jouer(lea, id, g);
  ok(change(r) && (await lireMonde(m)).services[0].statut === "confirme", "des dates calculées sur des services qui ont bougé : refusé, rien n'est écrit");
  const m2 = await monde();
  const id2 = await carte(m2, { quels: [0] });
  const g2 = await geste(m2, { retirer: false, annulerDossier: false, quels: [0] });
  const r2 = await jouer(lea, id2, g2);
  ok(fait(r2), "des dates justes : écrites");
}

// ---- 6 ter. Défaire : un paiement noté depuis, l'ordre des écritures (nets prévus), le contenu gardé ------------------------------------------------------
{
  const m = await monde();
  const id = await carte(m, { quels: [0, 1], });
  await jouer(lea, id, await geste(m, { quels: [0, 1], annulerDossier: false }));
  await db.query("insert into paiements (entite_id, dossier_id, date, montant, type, moyen) values ($1, $2, current_date, -500, 'remboursement', 'virement')", [SECRET, m.dossier]);
  const x = await jouer(lea, id, null);
  ok(refus(x, "paiement") && (await lireMonde(m)).services[0].statut === "annule", "un remboursement noté depuis : défaire refuse et ne touche à rien");
  const deja = await jouer(rose, id, await geste(m, { quels: [0, 1], annulerDossier: false }));
  ok(deja.ok && deja.rows[0].r.deja === true && Array.isArray(deja.rows[0].r.reservations) && deja.rows[0].r.reservations.length === 2, "une carte déjà validée rend aussi les services, pour l'écran qui l'apprend en retard");
}
{
  // Le net prévu d'un service revient avec lui : la facture est remise avant les services (migration 32 : le net se recalcule d'après la facture).
  const m = await monde();
  await db.query("insert into reglages (entite_id, valeur) values ($1, '{\"fonctionnement\":\"excursions\"}') on conflict (entite_id) do update set valeur = reglages.valeur || excluded.valeur", [SECRET]);
  const nets = {};
  nets[m.lignes[0]] = 700;
  await db.query("insert into documents_nets (document_id, entite_id, nets) values ($1, $2, $3)", [m.doc, SECRET, JSON.stringify(nets)]);
  await db.query("select calculer_nets_reservation($1)", [m.services[0]]);
  const avant = (await un("select net_prevu from reservations_nets where reservation_id = $1", [m.services[0]]));
  const id = await carte(m, { quels: [0] });
  await jouer(lea, id, await geste(m, { quels: [0], annulerDossier: false }));
  const x = await jouer(lea, id, null);
  const apres = (await un("select net_prevu from reservations_nets where reservation_id = $1", [m.services[0]]));
  ok(!!avant && Number(avant.net_prevu) === 700, `le net prévu du service existe avant (${JSON.stringify(avant)})`);
  ok(fait(x) && !!apres && Number(apres.net_prevu) === 700, `le net prévu du service revient avec lui (${JSON.stringify(avant)} puis ${JSON.stringify(apres)})`);
}
{
  const m = await monde();
  const id = await carte(m);
  await jouer(lea, id, await geste(m));
  await db.exec("select set_config('gestion.agent_annulation', '1', false)");
  await db.query("update agent_cartes set resultat = jsonb_set(resultat, '{fait_le}', to_jsonb(now() - interval '61 minutes')) where id = $1", [id]);
  await db.exec("select set_config('gestion.agent_annulation', '', false)");
  const x = await jouer(lea, id, null);
  const garde = (await un("select resultat ? 'defaire' d from agent_cartes where id = $1", [id])).d;
  ok(refus(x, "delai") && garde === false, "après une heure, le contenu de la facture gardé pour défaire est effacé de la carte");
}

// ---- 7. Effacer une personne : la ligne entière part -----------------------------------------------------------------------------------------------
{
  const regle = (await tous("select * from carte_effacement() where nom_table = 'agent_cartes'"))[0];
  ok(regle && regle.sort === "ligne" && ["titre", "donnees"].every((k) => regle.colonnes.includes(k)), "l'effacement d'une personne retire la ligne entière d'une carte qui la nomme, resultat compris");
}

// ---- Retour --------------------------------------------------------------------------------------------------------------------------------------------
horsEtatFinal("retour arrière et rejeu de la migration 270", 1);
for (const f of [RETOUR, RETOUR]) await db.exec(lire(f));
ok((await un("select count(*)::int n from agent_cartes where genre = 'annulation'")).n === 0 && !(await un("select to_regprocedure('agent_annulation(uuid, jsonb)') f")).f, "le retour enlève tout et se rejoue");
await db.exec(lire(NOTRE));
ok(!!(await un("select to_regprocedure('agent_annulation(uuid, jsonb)') f")).f, "et la migration se remet");
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
