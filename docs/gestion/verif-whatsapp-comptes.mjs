// Vérifie les migrations 233 et 234 (lot L10, comptes WhatsApp par organisation) sur un Postgres en mémoire, avec un faux Telnyx local :
// aucun appel réseau. Le routage est celui des fonctions edge (supabase/functions/whatsapp/comptes.js, importé tel quel) ; le rangement est
// whatsapp_ranger, comme la fonction « whatsapp ». Trois agences (A = Zwald, deux entreprises sur un numéro ; B ; C), une agence sans
// l'option, un numéro inconnu. Puis droits, Realtime (RLS du lecteur), Storage, Zwald identique sans et avec la 234, reprise sur 100 000
// lignes avec durée et verrous, retour rejoué deux fois.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-comptes.mjs   (depuis un dossier où @electric-sql/pglite est installé)
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, horsEtatFinal } from "./verif-migrations.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const FN = pathToFileURL(path.resolve(W, "../../supabase/functions/whatsapp/")).href + "/";
const { citeParEvenement, router, idPourOrganisation, finDeNumero } = await import(FN + "comptes.js");
const { lireEnveloppe, interpreter } = await import(FN + "calc.js");
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = fs.readFileSync(W + "verif-whatsapp-droits.mjs", "utf8").match(/const harnais = `([\s\S]*?)`;/)[1];
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const migrations = migrationsDuDepot();
async function base(sauf = []) {
  const db = new PGlite();
  await db.exec(harnais);
  await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of migrations) if (!sauf.some((x) => f.startsWith(x))) await db.exec(lire(f));
  return db;
}
const db = await base();
const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
async function essaie(role, user, sql, p = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${user || ""}', false);`);
  try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- 1. Agences, entreprises, comptes ----------------------------------------------------------------------------------------------
const Z = "00000000-0000-0000-0000-00000000a000";
const N = { A: "+15550000001", B: "+15550000002", C: "+15550000003", D: "+15550000004" };
const reprise = await tous("select e.slug from whatsapp_compte_entites ce join whatsapp_comptes c on c.id = ce.compte_id join entites e on e.id = ce.entite_id where c.organisation_id = $1 order by 1", [Z]);
ok(JSON.stringify(reprise.map((r) => r.slug)) === JSON.stringify(["secret", "taxi"]), "reprise 233 : le compte de Zwald, sans numéro, relié à ses deux entreprises du numéro");
ok((await un("select numero_e164, profil_messagerie, statut from whatsapp_comptes where organisation_id = $1", [Z])).statut === "a_connecter", "reprise 233 : aucun numéro ni profil réel, état « a_connecter »");
const org = async (nom, options) => (await un("insert into organisations (nom, fuseau, langue, options) values ($1, 'Europe/Lisbon', 'en', $2) returning id", [nom, options])).id;
const O = { A: Z, B: await org("Agence B", ["whatsapp", "assistant"]), C: await org("Agence C", ["whatsapp"]), D: await org("Agence D sans option", []) };
const E = { A: (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id, A2: (await un("select id from entites where organisation_id = $1 and slug = 'taxi'", [Z])).id };
for (const k of ["B", "C", "D"]) E[k] = (await un("insert into entites (nom, slug, organisation_id) values ($1, $2, $3) returning id", [`Entreprise ${k}`, `ent-${k.toLowerCase()}`, O[k]])).id;
// Le témoin de version : sans lui, aucun numéro ne se pose (ancienne fonction « whatsapp » en ligne).
let r = await essaie("postgres", null, "update whatsapp_comptes set numero_e164 = $1 where organisation_id = $2", [N.A, Z]);
ok(!r.ok && /lot L10/.test(r.err), "sans témoin de la fonction du lot L10, le numéro de Zwald est refusé");
// R400-07 : un témoin de plus de 15 minutes ne vaut plus.
await db.query("insert into whatsapp_fonctions_vues (fonction, version, vu_le) values ('whatsapp', 'L10', now() - interval '20 minutes')");
r = await essaie("postgres", null, "update whatsapp_comptes set numero_e164 = $1 where organisation_id = $2", [N.A, Z]);
ok(!r.ok && /lot L10/.test(r.err), "R400-07 : un témoin de 20 minutes ne suffit pas (la fonction l'écrit toutes les 5 minutes)");
await db.query("update whatsapp_fonctions_vues set vu_le = now() where fonction = 'whatsapp'");
// R400-08 : une nouvelle agence (aucun numéro appris) exige aussi le témoin de whatsapp-envoi.
const sansEnvoi = await db.query("insert into whatsapp_comptes (organisation_id, numero_e164) values ($1, '+15550000099')", [O.B]).then(() => "", (e) => e.message);
ok(/whatsapp-envoi/.test(sansEnvoi), "R400-08 : sans témoin de whatsapp-envoi, le numéro d'une nouvelle agence est refusé");
await db.query("select whatsapp_temoin('whatsapp-envoi', 'L10')");
for (const k of ["A", "B", "C", "D"]) {
  if (k !== "A") await db.query("insert into whatsapp_comptes (organisation_id) values ($1)", [O[k]]);
  await db.query("update whatsapp_comptes set numero_e164 = $1, profil_messagerie = $2, statut = 'actif' where organisation_id = $3", [N[k].replace("+1", "1 "), `profil-${k}`, O[k]]);
  if (k !== "A") await db.query("insert into whatsapp_compte_entites (compte_id, entite_id) select id, $2 from whatsapp_comptes where organisation_id = $1", [O[k], E[k]]);
  await db.query("insert into whatsapp_reglages (organisation_id) values ($1) on conflict do nothing", [O[k]]);
}
ok((await un("select numero_e164 from whatsapp_comptes where organisation_id = $1", [O.B])).numero_e164 === N.B, "numéro normalisé une fois (E.164) à l'écriture");
r = await essaie("postgres", null, "insert into whatsapp_compte_entites (compte_id, entite_id) select id, $2 from whatsapp_comptes where organisation_id = $1", [O.B, E.C]);
ok(!r.ok, "une entreprise d'une autre organisation ne se relie pas au compte");
r = await essaie("postgres", null, "insert into whatsapp_comptes (organisation_id, numero_e164) values ($1, $2)", [O.C, N.B]);
ok(!r.ok, "un numéro n'appartient qu'à un compte en service, une organisation n'a qu'un compte en service");

// ---- 2. Faux Telnyx et webhook --------------------------------------------------------------------------------------------------
let seq = 0;
const evRecu = (to, de, texte, extra = {}) => JSON.stringify({ data: { id: extra.id || `ev-${++seq}`, event_type: "message.received", occurred_at: "2026-11-30T10:00:00Z",
  payload: { id: `tx-in-${seq}`, type: "WHATSAPP", direction: "inbound", from: { phone_number: de }, to: [{ phone_number: to }], messaging_profile_id: extra.profil, body: { type: "text", text: { body: texte } } } } });
const evStatut = (de, txId) => JSON.stringify({ data: { id: `ev-st-${++seq}`, event_type: "message.finalized", occurred_at: "2026-11-30T10:01:00Z",
  payload: { id: txId, type: "WHATSAPP", direction: "outbound", from: { phone_number: de }, to: [{ phone_number: "+447700900001", status: "delivered" }] } } });
const comptes = async () => tous("select id, organisation_id, numero_e164, profil_messagerie, statut from whatsapp_comptes");
// Même enchaînement que fn/whatsapp/index.ts : routage, option, événement gardé une fois, puis rangé.
async function webhook(corps) {
  const ev = lireEnveloppe(corps);
  const cite = citeParEvenement(ev);
  const appris = (await un("select numero from whatsapp_reglages where organisation_id = $1", [Z]))?.numero || null;
  let d = router(cite, await comptes(), { organisation: Z, numeroAppris: appris });
  if ("ignore" in d && cite.telnyxId) {
    const m = await un("select c.organisation_id from whatsapp_messages m join whatsapp_conversations c on c.id = m.conversation_id where m.sens = 'sortant' and m.telnyx_id = $1", [cite.telnyxId]);
    if (m) d = router(cite, await comptes(), { organisation: Z, numeroAppris: appris }, { organisationDuMessage: m.organisation_id });
  }
  if ("ignore" in d) {
    await db.query("insert into whatsapp_evenements_ignores (id, type, raison, numero_fin, brut) values ($1, $2, $3, $4, $5::jsonb) on conflict do nothing", [ev.id, ev.type, d.ignore, finDeNumero(cite), JSON.stringify(ev.brut)]);
    return { ignore: d.ignore };
  }
  const ranges = [];
  for (const o of d.organisations) {
    if (!(await un("select option_active($1, 'whatsapp') a", [o.organisation])).a) {
      await db.query("insert into whatsapp_evenements_ignores (id, type, raison, numero_fin, organisation_id) values ($1, $2, 'option_inactive', $3, $4) on conflict do nothing", [ev.id, ev.type, finDeNumero(cite), o.organisation]);
      ranges.push({ org: o.organisation, ignore: "option_inactive" });
      continue;
    }
    const id = idPourOrganisation(ev.id, o.organisation, d.organisations.length > 1);
    const neuf = (await db.query("insert into whatsapp_evenements (id, type, organisation_id, brut) values ($1, $2, $3, $4::jsonb) on conflict (id) do nothing", [id, ev.type, o.organisation, JSON.stringify(ev.brut)])).affectedRows;
    if (!neuf) { ranges.push({ org: o.organisation, doublon: true }); continue; }
    const a = interpreter(ev);
    if (a.action === "message") {
      const x = (await un("select whatsapp_ranger($1, $2, $3, $4::jsonb) r", [o.organisation, a.telephone, a.nom, JSON.stringify(a.message)])).r;
      ranges.push({ org: o.organisation, conversation: x.conversation_id, message: x.message_id });
    } else ranges.push({ org: o.organisation, statut: true });
  }
  return { ranges };
}
const nom = Object.fromEntries(Object.entries(O).map(([k, v]) => [v, k]));
const matrice = [];
const cas = async (libelle, corps, attendu) => {
  const res = await webhook(corps);
  const vu = res.ignore ? `ignoré (${res.ignore})` : res.ranges.map((x) => (x.ignore ? `ignoré (${x.ignore})` : x.doublon ? `${nom[x.org]} (doublon)` : `rangé chez ${nom[x.org]}`)).join(", ");
  matrice.push([libelle, vu]);
  ok(vu === attendu, `${libelle} : ${vu}`);
  return res;
};
const rA = await cas("message vers A (Zwald)", evRecu(N.A, "+447700900101", "Hello A"), "rangé chez A");
const rB = await cas("message vers B", evRecu(N.B, "+447700900102", "Hello B"), "rangé chez B");
await cas("message vers C, numéro écrit sans « + »", evRecu(N.C.slice(1), "+447700900103", "Hello C"), "rangé chez C");
await cas("message vers un numéro inconnu", evRecu("+15559999999", "+447700900104", "Qui ?"), "ignoré (numero_inconnu)");
await cas("message vers D, agence sans l'option", evRecu(N.D, "+447700900105", "Hello D"), "ignoré (option_inactive)");
await cas("message avec « to » mal formé", evRecu("pas-un-numero", "+447700900106", "?"), "ignoré (sans_numero)");
await cas("numéro de A, profil de B", evRecu(N.A, "+447700900107", "?", { profil: "profil-B" }), "ignoré (conflit)");
const rejoue = evRecu(N.B, "+447700900108", "Rejoué", { id: "ev-rejoue" });
for (let i = 0; i < 10; i++) await webhook(rejoue);
ok((await un("select count(*)::int n from whatsapp_messages where texte = 'Rejoué'")).n === 1, "événement rejoué dix fois : un seul message");
const [s1, s2] = await Promise.all([webhook(evRecu(N.C, "+447700900109", "Premier")), webhook(evRecu(N.C, "+447700900109", "Second"))]);
ok(s1.ranges[0].conversation === s2.ranges[0].conversation && (await un("select count(*)::int n from whatsapp_messages where conversation_id = $1", [s1.ranges[0].conversation])).n === 2, "deux événements simultanés : deux messages, une conversation, chez C");
// Statut reçu avant le message sortant : rangé chez la bonne agence par le numéro expéditeur, appliqué quand le message existe.
await cas("statut d'un envoi de B arrivé avant le message", evStatut(N.B, "tx-out-b"), "rangé chez B");
await db.query("select whatsapp_ranger($1, '+447700900102', null, $2::jsonb)", [O.B, JSON.stringify({ sens: "sortant", origine: "gestion", type: "text", texte: "Réponse B", medias: [], telnyx_id: "tx-out-b", envoye_le: "2026-11-30T10:00:30Z", statut_envoi: "envoye" })]);
const st = JSON.parse(evStatut("+19999999999", "tx-out-b"));
st.data.id = "ev-st-sans-numero";
await cas("statut sans numéro reconnu, trouvé par l'id du message", JSON.stringify(st), "rangé chez B");
// ---- Quota IA (lot L9, migration 231) : pris sur l'organisation du NUMÉRO appelé ----------------------------------------------------
// La fonction réserve avec conv.organisation_id (_socle/quota.js, quotaWhatsapp) ; la conversation est celle que le routage a rangée.
if ((await un("select to_regprocedure('quota_ia_reserver(uuid,text,uuid,numeric,text)') f")).f) {
  await db.query("insert into quotas_organisation (organisation_id, ia_plafond_mois, wa_plafond_mois) values ($1, 10, 5) on conflict do nothing", [O.B]);
  const convB = await un("select organisation_id from whatsapp_conversations where id = $1", [rB.ranges[0].conversation]);
  ok(convB.organisation_id === O.B, "quota : la conversation du message vers B est chez B (routage par le numéro)");
  const res = (await un("select quota_ia_reserver($1, 'whatsapp', null, 5, 'whatsapp') r", [convB.organisation_id])).r;
  const ligne = res && res.reservation ? await un("select organisation_id from quotas_reservations where id = $1", [res.reservation]) : null;
  ok(res && res.ok && ligne && ligne.organisation_id === O.B, `quota : la réservation de l'IA pour ce message est prise chez B, jamais chez l'organisation de repli (${JSON.stringify(res)})`);
  ok((await un("select count(*)::int n from quotas_reservations where organisation_id = $1", [Z])).n === 0, "quota : rien n'est réservé chez Zwald pour un message de B");
} else ok(true, "quota : migration 231 absente de cette base, sans objet");

console.log("\nMatrice du webhook :");
for (const [l, v] of matrice) console.log(`  | ${l} | ${v} |`);

// ---- 3. Rien de B chez A : lecture, Realtime (RLS du lecteur), Storage ---------------------------------------------------------
const compte = async (email, o, { admin = false, plateforme = false } = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set organisation_id = $2, super_admin = $3, plateforme = $4, actif = true where user_id = $1", [id, o, admin, plateforme]);
  return id;
};
const role = async (e, perms) => (await un("insert into roles (entite_id, nom, permissions) values ($1, $2, $3) returning id", [e, `r-${perms.join("-")}-${++seq}`, perms])).id;
const u = { editeur: await compte("editeur@test", Z, { plateforme: true }), adminA: await compte("admin-a@test", Z, { admin: true }), repondA: await compte("rep-a@test", Z), sansA: await compte("sans-a@test", Z), adminB: await compte("admin-b@test", O.B, { admin: true }), repondB: await compte("rep-b@test", O.B), partA: await compte("partenaire-a@test", Z) };
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u.repondA, E.A, await role(E.A, ["dossiers.lire", "whatsapp.lire", "whatsapp.repondre"])]);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u.sansA, E.A, await role(E.A, ["dossiers.lire"])]);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [u.repondB, E.B, await role(E.B, ["dossiers.lire", "whatsapp.lire", "whatsapp.repondre"])]);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, (select id from roles where entite_id = $2 and nom = 'Administrateur' limit 1))", [u.adminA, E.A]).catch(() => {});
const msgB = rB.ranges[0].message;
r = await essaie("authenticated", u.repondA, "select id from whatsapp_messages where id = $1", [msgB]);
ok(r.ok && r.rows.length === 0, "Realtime : le message de B n'est pas lisible par un employé de A (Realtime applique la même RLS au moment de l'envoi)");
r = await essaie("authenticated", u.repondB, "select id from whatsapp_messages where id = $1", [msgB]);
ok(r.ok && r.rows.length === 1, "… et l'employé de B le lit (témoin)");
r = await essaie("authenticated", u.repondA, "select organisation_id from whatsapp_conversations");
ok(r.ok && r.rows.length > 0 && r.rows.every((x) => x.organisation_id === Z), "un employé de A ne voit que les conversations de A");
const chemin = `${O.B}/${rB.ranges[0].conversation}/${msgB}-1.jpg`;
await db.query("insert into storage.objects (bucket_id, name) values ('whatsapp', $1)", [chemin]);
r = await essaie("authenticated", u.repondA, "select name from storage.objects where bucket_id = 'whatsapp' and name = $1", [chemin]);
ok(r.ok && r.rows.length === 0, "Storage : la pièce jointe de B n'est pas lisible par A");
r = await essaie("authenticated", u.repondB, "select name from storage.objects where bucket_id = 'whatsapp' and name = $1", [chemin]);
ok(r.ok && r.rows.length === 1, "… et lisible par B (témoin)");

// ---- 4. Droits : rôle × table × fonction ---------------------------------------------------------------------------------------
const droits = [];
const D = async (qui, role, user, sql, p, attendu) => {
  const x = await essaie(role, user, sql, p);
  const vu = !x.ok ? "refus" : x.rows && x.rows.length ? `lit ${x.rows.length}` : x.n ? `écrit ${x.n}` : "rien";
  droits.push([qui, sql.slice(0, 70), vu]);
  ok(attendu.test(vu), `${qui} · ${sql.slice(0, 60)} : ${vu}`);
};
const SEL = "select id, organisation_id, numero_e164, statut from whatsapp_comptes";
await D("éditeur", "authenticated", u.editeur, SEL, [], /^lit 4$/);
await D("administratrice A", "authenticated", u.adminA, SEL, [], /^lit 1$/);
await D("employé A whatsapp.repondre sans reglages.ecrire", "authenticated", u.repondA, SEL, [], /^lit 1$/);
await D("employé A sans droit", "authenticated", u.sansA, SEL, [], /^rien$/);
await D("partenaire A", "authenticated", u.partA, SEL, [], /^rien$/);
await D("anon", "anon", null, SEL, [], /^refus$/);
await D("employé A whatsapp.repondre", "authenticated", u.repondA, "select profil_messagerie from whatsapp_comptes", [], /^refus$/);
await D("administratrice A", "authenticated", u.adminA, "select waba_id, secret_id from whatsapp_comptes", [], /^refus$/);
await D("éditeur", "authenticated", u.editeur, "select profil_messagerie from whatsapp_comptes", [], /^refus$/);
await D("administratrice A", "authenticated", u.adminA, "update whatsapp_comptes set numero_e164 = '+15550000009'", [], /^refus$/);
await D("administratrice A", "authenticated", u.adminA, "insert into whatsapp_compte_entites (compte_id, entite_id) select id, $1 from whatsapp_comptes where organisation_id = $2", [E.A, Z], /^refus$/);
await D("administratrice A", "authenticated", u.adminA, "select whatsapp_regler_compte($1, '+15550000009')", [Z], /^refus$/);
await D("administratrice B", "authenticated", u.adminB, "select entite_id from whatsapp_compte_entites", [], /^lit 1$/);
await D("employé A whatsapp.repondre", "authenticated", u.repondA, "select * from entites_whatsapp($1)", [O.B], /^rien$/);
await D("employé A whatsapp.repondre", "authenticated", u.repondA, "select * from entites_whatsapp($1)", [Z], /^lit 2$/);
await D("employé A whatsapp.repondre", "authenticated", u.repondA, "select est_entite_whatsapp($1) x where est_entite_whatsapp($1)", [E.B], /^rien$/);
await D("employé A whatsapp.repondre", "authenticated", u.repondA, "select 1 x where whatsapp_lit(null, $1)", [Z], /^lit 1$/);
await D("employé A whatsapp.repondre", "authenticated", u.repondA, "select 1 x where whatsapp_lit(null, $1)", [O.B], /^rien$/);
await D("anon", "anon", null, "select * from entites_whatsapp($1)", [Z], /^refus$/);
await D("employé A", "authenticated", u.repondA, "select id, type, raison, numero_fin from whatsapp_evenements_ignores", [], /^rien$/);
await D("éditeur", "authenticated", u.editeur, "select id, type, raison, numero_fin from whatsapp_evenements_ignores", [], /^lit/);
await D("éditeur", "authenticated", u.editeur, "select brut from whatsapp_evenements_ignores", [], /^refus$/);
await D("administratrice A", "authenticated", u.adminA, "select * from whatsapp_fonctions_vues", [], /^refus$/);
await D("administratrice A", "authenticated", u.adminA, "select * from gestion_retours.whatsapp_l10_avant", [], /^refus$/);
await D("éditeur", "authenticated", u.editeur, "select whatsapp_regler_compte($1, null, null, 'actif', null) is not null x", [O.C], /^lit 1$/);
await D("administratrice A", "authenticated", u.adminA, "select whatsapp_nommer_entite($1, 'Pirate')", [E.A], /^refus$/);
await D("éditeur", "authenticated", u.editeur, "select whatsapp_nommer_entite($1, 'Sorties') is null x", [E.A], /^lit 1$/);
await D("employé A whatsapp.repondre", "authenticated", u.repondA, "select libelle from whatsapp_compte_entites where libelle = 'Sorties'", [], /^lit 1$/);
await D("clé de service (postgres ici)", "postgres", null, "select profil_messagerie from whatsapp_comptes where organisation_id = $1", [O.B], /^lit 1$/);

// ---- 5. Zwald identique sans et avec la 234 --------------------------------------------------------------------------------------
async function photo(x) {
  const q = async (sql, p = []) => (await x.query(sql, p)).rows;
  const ent = Object.fromEntries((await q("select slug, id from entites where organisation_id = $1", [Z])).map((e) => [e.slug, e.id]));
  const us = [];
  for (const [mail, perms, e] of [["p-lire", ["whatsapp.lire"], ent.secret], ["p-rep", ["whatsapp.lire", "whatsapp.repondre"], ent.taxi], ["p-reg", ["whatsapp.regler"], ent.secret], ["p-rien", ["dossiers.lire"], ent.secret], ["p-ztp", ["whatsapp.lire"], ent.ztp]]) {
    const id = (await q("insert into auth.users (email) values ($1) returning id", [mail + "@z"]))[0].id;
    await x.query("update profils set organisation_id = $1, actif = true where user_id = $2", [Z, id]);
    const rid = (await q("insert into roles (entite_id, nom, permissions) values ($1, $2, $3) returning id", [e, mail, perms]))[0].id;
    await x.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [id, e, rid]);
    us.push(id);
  }
  const sortie = {};
  for (const id of us) {
    await x.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${id}', false);`);
    sortie[String(us.indexOf(id))] = (await q(`select whatsapp_lit(null, $1) l, whatsapp_ecrit(null, $1) e, whatsapp_regle(null, $1) g, whatsapp_admin($2) a, whatsapp_admin($3) t, whatsapp_admin($4) z`, [Z, ent.secret, ent.taxi, ent.ztp]))[0];
    await x.exec("reset role");
  }
  sortie.pour = (await q("select whatsapp_lit_pour(user_id, $1) v from profils where organisation_id = $1 order by email", [Z])).map((r) => r.v);
  await x.query("update whatsapp_reglages set numero = '+66800000001', nuit_active = true, nuit_debut = '22:00', nuit_fin = '06:00' where organisation_id = $1", [Z]);
  const nuits = [];
  for (const t of ["2026-11-27T14:59:00Z", "2026-11-27T15:00:00Z", "2026-11-27T22:59:00Z", "2026-11-27T23:00:00Z", "2026-11-28T05:00:00Z"]) {
    const conv = (await q("select (whatsapp_ranger($1, $2, null, $3::jsonb))->>'conversation_id' c", [Z, `+4477009${String(nuits.length).padStart(5, "0")}`, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "hi", medias: [], envoye_le: t })]))[0].c;
    nuits.push((await q("select (whatsapp_nuit_motif($1, $2::timestamptz)).nuit::text n", [conv, t]))[0].n);
  }
  sortie.nuits = nuits;
  sortie.client = (await q("select count(*)::int n from whatsapp_trouver_client($1, '+66812345678')", [Z]))[0].n;
  return sortie;
}
// Sans la 234 : sans la 245 ni la 246 non plus, qui réécrivent ses politiques et refusent de passer sans elle.
const sans = await base(["migration-234-", "migration-245-", "migration-246-"]);
const avant = await photo(sans);
const apres = await photo(await base());
ok(JSON.stringify(avant) === JSON.stringify(apres), `Zwald : droits (lire, répondre, régler, par entreprise, ZTP), destinataires des notifications, nuits de Bangkok et recherche du client identiques sans et avec la 234 ${JSON.stringify(apres.nuits)}`);

// ---- 6. Reprise sur 100 000 lignes, durée et verrous -----------------------------------------------------------------------------
const gros = await base(["migration-234-", "migration-245-", "migration-246-"]);
const conv = (await gros.query("select (whatsapp_ranger($1, '+447700900999', null, $2::jsonb))->>'conversation_id' c", [Z, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "x", medias: [], envoye_le: "2026-11-30T10:00:00Z" })])).rows[0].c;
await gros.query("insert into whatsapp_propositions (conversation_id, statut, entreprise_proposee) select $1, 'traitee', case when g % 3 = 0 then null when g % 3 = 1 then 'secret' else 'taxi' end from generate_series(1, 100000) g", [conv]);
await gros.exec("alter table whatsapp_conversations disable trigger user");
await gros.query("insert into whatsapp_conversations (organisation_id, telephone, type_contact, type_source) select $1, '+4478' || lpad(g::text, 8, '0'), 'client', 'nani' from generate_series(1, 100000) g", [Z]);
await gros.exec("alter table whatsapp_conversations enable trigger user");
const corps234 = lire("migration-234-whatsapp-sans-slug.sql").replace(/^begin;$/m, "").replace(/^commit;\s*$/m, "");
const t0 = Date.now();
await gros.exec("begin;" + corps234);
const verrous = (await gros.query("select relation::regclass::text t, mode from pg_locks where locktype = 'relation' and relation::regclass::text in ('whatsapp_messages', 'whatsapp_conversations', 'whatsapp_propositions') group by 1, 2 order by 1, 2")).rows;
await gros.exec("commit;");
const duree = Date.now() - t0;
console.log("\nVerrous tenus jusqu'à la fin de la transaction :", verrous.map((v) => `${v.t} ${v.mode}`).join(" ; "));
ok(!verrous.some((v) => v.t === "whatsapp_messages"), "whatsapp_messages : aucun verrou");
ok(duree < 60_000, `234 sur 100 000 propositions et 100 000 conversations : ${duree} ms`);
const ecart = (await gros.query("select count(*)::int n from whatsapp_propositions p left join entites e on e.id = p.entreprise_proposee_id where (p.entreprise_proposee is null) <> (p.entreprise_proposee_id is null) or (p.entreprise_proposee is not null and (e.slug is distinct from p.entreprise_proposee or e.organisation_id <> $1))", [Z])).rows[0].n;
ok(ecart === 0, "reprise ligne par ligne : chaque slug a sa référence d'entreprise, de la même organisation, et seulement lui");
ok((await gros.query("select count(*)::int n from whatsapp_conversations where type_source = 'nani'")).rows[0].n === 0, "type_source : toutes les lignes renommées « equipe »");
// R400-14 : une conversation dont le type a été retiré garde l'ancienne valeur (lue par l'écran encore en ligne), renommée par la 235.
const sansType = await base(["migration-234-", "migration-245-", "migration-246-"]);
await sansType.exec("alter table whatsapp_conversations disable trigger user");
await sansType.query("insert into whatsapp_conversations (organisation_id, telephone, type_contact, type_source) values ($1, '+447700911111', null, 'nani'), ($1, '+447700911112', 'client', 'nani')", [Z]);
await sansType.exec("alter table whatsapp_conversations enable trigger user");
await sansType.exec(lire("migration-234-whatsapp-sans-slug.sql"));
const rs = (await sansType.query("select telephone, type_source from whatsapp_conversations where telephone in ('+447700911111', '+447700911112') order by telephone")).rows.map((x) => x.type_source);
ok(JSON.stringify(rs) === JSON.stringify(["nani", "equipe"]), `R400-14 : type retiré : valeur d'avant gardée ; type posé : « equipe » (${rs.join(", ")})`);
await gros.query("insert into whatsapp_propositions (conversation_id, statut, entreprise_proposee) values ($1, 'a_faire', 'taxi')", [conv]);
ok((await gros.query("select e.slug from whatsapp_propositions p join entites e on e.id = p.entreprise_proposee_id order by p.cree_le desc limit 1")).rows[0].slug === "taxi", "l'ancien code écrit le slug : la référence suit");
const refus = await gros.query("insert into whatsapp_propositions (conversation_id, statut, entreprise_proposee) values ($1, 'a_faire', 'ztp')", [conv]).then(() => false, () => true);
ok(refus, "une entreprise hors du numéro est refusée comme avant");

// ---- R400-02 : quarantaine avec l'enveloppe, rejouée quand un compte reconnaît le numéro ; numéro posé = numéro appris -------------
{
  const E2 = "+15550000088";
  const D2 = await org("Agence E", ["whatsapp"]);
  const enAttente = await webhook(evRecu(E2, "+447700900199", "Message avant la pose du numéro"));
  ok(enAttente.ignore === "numero_inconnu", "R400-02 : avant sa ligne, le message de l'agence E est mis en quarantaine");
  const q = await un("select brut is not null b from whatsapp_evenements_ignores where numero_fin = '0088'");
  ok(q && q.b, "R400-02 : la quarantaine garde l'enveloppe (clé de service)");
  r = await essaie("authenticated", u.editeur, "select brut from whatsapp_evenements_ignores");
  ok(!r.ok, "R400-02 : l'éditeur ne lit pas le contenu de la quarantaine");
  await db.query("insert into whatsapp_comptes (organisation_id, numero_e164, profil_messagerie, statut) values ($1, $2, 'profil-e', 'actif')", [D2, E2]);
  // Rejeu (comme rejouerQuarantaine de la fonction) : routage contre les comptes du moment, puis rangé.
  const lignesQ = await tous("select id, type, brut from whatsapp_evenements_ignores where brut is not null and numero_fin = '0088'");
  for (const l of lignesQ) {
    const res = await webhook(JSON.stringify(l.brut));
    ok(res.ranges && res.ranges[0] && res.ranges[0].org === D2, "R400-02 : rejouée après la pose du numéro, la conversation arrive chez E");
    await db.query("delete from whatsapp_evenements_ignores where id = $1", [l.id]);
  }
  // Un numéro posé différent de celui appris : refusé, sauf choix explicite.
  await db.query("insert into whatsapp_reglages (organisation_id, numero) values ($1, '+15550000077') on conflict (organisation_id) do update set numero = excluded.numero", [D2]);
  const refus = await db.query("update whatsapp_comptes set numero_e164 = '+15550000078' where organisation_id = $1", [D2]).then(() => "", (e) => e.message);
  ok(/différent/.test(refus), "R400-02 : un numéro posé différent du numéro appris est refusé (faute de frappe)");
  await db.exec("begin; set local gestion.numero_force = 'oui';");
  await db.query("update whatsapp_comptes set numero_e164 = '+15550000078' where organisation_id = $1", [D2]);
  await db.exec("commit;");
  ok((await un("select numero_e164 from whatsapp_comptes where organisation_id = $1", [D2])).numero_e164 === "+15550000078", "… et accepté avec le choix explicite de l'éditeur");
}

// ---- R400-03 : retirer puis recréer un compte garde la boîte ----------------------------------------------------------------------
r = await essaie("authenticated", u.editeur, "select whatsapp_regler_compte($1, null, null, 'retire', null)", [O.C]);
ok(r.ok && (await un("select count(*)::int n from whatsapp_compte_entites ce join whatsapp_comptes c on c.id = ce.compte_id where c.organisation_id = $1", [O.C])).n === 0, "R400-03 : un compte retiré rend ses entreprises");
r = await essaie("authenticated", u.editeur, "select whatsapp_regler_compte($1, $2, 'profil-c2', 'actif', array[$3]::uuid[]) c", [O.C, "+15550000033", E.C]);
ok(r.ok && (await un("select count(*)::int n from entites_whatsapp($1)", [O.C])).n === 1, `R400-03 : le compte recréé reçoit l'entreprise ${r.ok ? "" : r.err}`);
r = await essaie("authenticated", u.editeur, "select whatsapp_regler_compte($1, null, null, null, array[$2]::uuid[])", [O.B, E.C]);
ok(!r.ok, "R400-03 : une entreprise d'un autre compte (ou d'une autre organisation) est refusée, jamais avalée");

// ---- 7. Retours rejoués deux fois -------------------------------------------------------------------------------------------------
// Ordre inverse des numéros (exploitation.md) : les retours 246 et 245 d'abord, les politiques de la boîte passent par eux.
horsEtatFinal("retours 234 puis 233 rejoués deux fois, et garde de la 234", 2);
for (const f of ["retour-246-chemins-chauds.sql", "retour-245-droits-une-fois.sql", "retour-234-whatsapp-sans-slug.sql", "retour-234-whatsapp-sans-slug.sql", "retour-233-whatsapp-comptes.sql", "retour-233-whatsapp-comptes.sql"]) await db.exec(lire(f));
ok((await un("select to_regclass('whatsapp_comptes') c, to_regprocedure('entites_whatsapp(uuid)') f")).c === null, "retours 234 puis 233, chacun deux fois : tables et fonctions retirées");
await db.exec(lire("migration-233-whatsapp-comptes.sql"));
// B et C ont des conversations mais, la 233 rejouée, aucune entreprise reliée : la garde de la 234 refuse (elles perdraient leur boîte).
const garde = await db.exec(lire("migration-234-whatsapp-sans-slug.sql")).then(() => "", (e) => e.message);
await db.exec("rollback").catch(() => {});
ok(/sans entreprise reliée/.test(garde) && (await un("select to_regprocedure('entites_whatsapp(uuid)') f")).f === null, "garde de la 234 : refusée (et rien d'appliqué) tant qu'une agence qui a des conversations n'a pas ses entreprises reliées");
for (const k of ["B", "C"]) {
  await db.query("insert into whatsapp_comptes (organisation_id) values ($1)", [O[k]]);
  await db.query("insert into whatsapp_compte_entites (compte_id, entite_id) select id, $2 from whatsapp_comptes where organisation_id = $1", [O[k], E[k]]);
}
// L'agence E (R400-02) a aussi des conversations : son entreprise reliée à un compte, comme le ferait l'éditeur.
for (const { organisation_id: o } of await tous("select distinct w.organisation_id from whatsapp_conversations w where not exists (select 1 from whatsapp_comptes c where c.organisation_id = w.organisation_id)")) {
  const e = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise E', 'ent-e', $1) returning id", [o])).id;
  await db.query("insert into whatsapp_comptes (organisation_id) values ($1)", [o]);
  await db.query("insert into whatsapp_compte_entites (compte_id, entite_id) select id, $2 from whatsapp_comptes where organisation_id = $1", [o, e]);
}
for (const f of ["migration-234-whatsapp-sans-slug.sql", "migration-245-droits-une-fois.sql", "migration-246-chemins-chauds.sql"]) await db.exec(lire(f));
ok((await un("select count(*)::int n from entites_whatsapp($1)", [Z])).n === 2, "233 et 234 rejouées après les retours : Zwald retrouve ses deux entreprises du numéro");

console.log(echecs ? `\nÉCHEC : ${echecs} contrôle(s).` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
