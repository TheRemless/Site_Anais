// Prouve le tableau des combinaisons de mise en ligne du lot L10 sur un Postgres en mémoire : code des fonctions edge (ancien ou nouveau)
// × migration 233 (appliquée ou non) × migration 234 (appliquée ou non) × ligne de Zwald (numéro posé ou non). Pour chaque combinaison
// possible : un message entrant, un statut d'envoi, l'expéditeur d'un envoi, la reprise (organisations parcourues) et le message de nuit.
// Les combinaisons dangereuses doivent être refusées par la base. Aucun appel réseau : l'ancien code range tout chez WHATSAPP_ORGANISATION
// (comme avant le lot), le nouveau passe par supabase/functions/whatsapp/comptes.js, importé tel quel.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-whatsapp-mise-en-ligne-l10.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const FN = pathToFileURL(path.resolve(W, "../../supabase/functions/whatsapp/")).href + "/";
const { citeParEvenement, router, expediteur } = await import(FN + "comptes.js");
const { lireEnveloppe, interpreter } = await import(FN + "calc.js");
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const harnais = fs.readFileSync(W + "verif-whatsapp-droits.mjs", "utf8").match(/const harnais = `([\s\S]*?)`;/)[1];
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const toutes = fs.readdirSync(W).filter((n) => /^migration-(1[89]|[2-9]\d|\d{3,})-.*\.sql$/.test(n)).sort((a, b) => parseInt(a.split("-")[1]) - parseInt(b.split("-")[1]));
const Z = "00000000-0000-0000-0000-00000000a000";
const NUM = "+15550000001";
const RANG_250 = toutes.findIndex((f) => f.startsWith("migration-250-"));
if (RANG_250 < 0) throw new Error("migration 250 introuvable");
const DEPUIS_250 = toutes.filter((f, i) => i >= RANG_250);
const PROFIL_ENV = "profil-env";

async function base({ m233, m234 }) {
  const db = new PGlite();
  await db.exec(harnais);
  await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
  for (const f of toutes) {
    if (f.startsWith("migration-233-") && !m233) continue;
    if (f.startsWith("migration-234-") && !m234) continue;
    // Le lot Abonnement (250 et suivantes) lit whatsapp_comptes : il suit la 233, sur une base où elle est passée.
    if (DEPUIS_250.includes(f) && !m233) continue;
    await db.exec(lire(f));
  }
  await db.query("update whatsapp_reglages set numero = $1, nuit_active = true, nuit_debut = '22:00', nuit_fin = '06:00' where organisation_id = $2", [NUM, Z]);
  return db;
}
const un = async (db, sql, p = []) => (await db.query(sql, p)).rows[0];
const comptes = async (db) => ((await un(db, "select to_regclass('public.whatsapp_comptes') t")).t ? (await db.query("select id, organisation_id, numero_e164, profil_messagerie, statut from whatsapp_comptes")).rows : null);
let n = 0;
const recu = (tel, texte, quand) => JSON.stringify({ data: { id: `ev-${++n}`, event_type: "message.received", occurred_at: quand, payload: { id: `tx-in-${n}`, type: "WHATSAPP", from: { phone_number: tel }, to: [{ phone_number: NUM }], body: { type: "text", text: { body: texte }, timestamp: String(Math.floor(Date.parse(quand) / 1000)) } } } });
const statut = (txId) => JSON.stringify({ data: { id: `ev-st-${++n}`, event_type: "message.finalized", occurred_at: new Date().toISOString(), payload: { id: txId, type: "WHATSAPP", direction: "outbound", from: { phone_number: NUM }, to: [{ phone_number: "+447700900001", status: "delivered" }] } } });

async function organisationDe(db, code, corps) {
  if (code === "ancien") return Z; // WHATSAPP_ORGANISATION, quel que soit le numéro
  const ev = lireEnveloppe(corps);
  const d = router(citeParEvenement(ev), await comptes(db), { organisation: Z, numeroAppris: (await un(db, "select numero from whatsapp_reglages where organisation_id = $1", [Z])).numero });
  return "ignore" in d ? null : d.organisations[0].organisation;
}

const lignes = [];
async function combinaison(code, m233, m234, ligne) {
  const nom = `${code} · 233 ${m233 ? "oui" : "non"} · 234 ${m234 ? "oui" : "non"} · ligne ${ligne ? "posée" : "non"}`;
  // Garde 1 : la 234 sans la 233.
  if (m234 && !m233) {
    const db = await base({ m233: false, m234: false });
    const refus = await db.exec(lire("migration-234-whatsapp-sans-slug.sql")).then(() => "", (e) => e.message);
    ok(/233/.test(refus), `${nom} : impossible, la 234 refuse sans la 233`);
    lignes.push([nom, "impossible (garde de la 234)", "", "", "", ""]);
    return;
  }
  const db = await base({ m233, m234 });
  if (ligne) {
    if (!m233) { lignes.push([nom, "sans objet (pas de table des comptes)", "", "", "", ""]); return; }
    if (code === "ancien") {
      // Garde 2 : aucun témoin de la fonction L10, le numéro est refusé.
      const refus = await db.query("update whatsapp_comptes set numero_e164 = $1, profil_messagerie = 'profil-z', statut = 'actif' where organisation_id = $2", [NUM, Z]).then(() => "", (e) => e.message);
      ok(/lot L10/.test(refus), `${nom} : impossible, la base refuse le numéro sans la fonction L10`);
      lignes.push([nom, "impossible (témoin de version)", "", "", "", ""]);
      return;
    }
    await db.query("insert into whatsapp_fonctions_vues (fonction, version) values ('whatsapp', 'L10')");
    await db.query("update whatsapp_comptes set numero_e164 = $1, profil_messagerie = 'profil-z', statut = 'actif' where organisation_id = $2", [NUM, Z]);
  }
  // Entrant, de nuit à Bangkok (23:30) et de jour.
  const nuit = new Date(Date.now()); // la clé de nuit compare à « maintenant » : on prend l'heure du moment
  const corps = recu("+447700900301", "Hello, tour tomorrow?", nuit.toISOString());
  const org = await organisationDe(db, code, corps);
  const a = interpreter(lireEnveloppe(corps));
  const r = org ? (await un(db, "select whatsapp_ranger($1, $2, $3, $4::jsonb) r", [org, a.telephone, a.nom, JSON.stringify(a.message)])).r : null;
  const entrant = org === Z && r && r.message_id ? "chez Zwald" : "PERDU";
  // Statut d'un envoi de Gestion : le message sortant, puis le statut, rangé chez son organisation.
  await db.query("select whatsapp_ranger($1, '+447700900301', null, $2::jsonb)", [Z, JSON.stringify({ sens: "sortant", origine: "gestion", type: "text", texte: "Yes", medias: [], telnyx_id: "tx-out-1", envoye_le: new Date().toISOString(), statut_envoi: "envoye" })]);
  const orgStatut = await organisationDe(db, code, statut("tx-out-1"));
  const st = orgStatut === Z ? "chez Zwald" : "PERDU";
  // Expéditeur d'un envoi.
  let envoi;
  if (code === "ancien") envoi = `${(await un(db, "select numero from whatsapp_reglages where organisation_id = $1", [Z])).numero} + profil d'environnement`;
  else {
    const c = (await comptes(db) || []).find((x) => x.organisation_id === Z && x.statut !== "retire") || null;
    const de = expediteur({ organisation: Z, compte: c, numeroAppris: (await un(db, "select numero from whatsapp_reglages where organisation_id = $1", [Z])).numero, repli: { organisation: Z, profil: PROFIL_ENV } });
    envoi = de.ok ? `${de.numero} + ${de.profil === PROFIL_ENV ? "profil d'environnement" : "profil du compte"}` : `REFUS ${de.erreur}`;
  }
  // Reprise : les organisations parcourues.
  const liste = await comptes(db);
  const servies = code === "ancien" ? [Z] : [...new Set([...(liste || []).filter((c) => c.statut !== "retire" && c.numero_e164).map((c) => c.organisation_id), Z])];
  const reprise = servies.length === 1 && servies[0] === Z ? "Zwald" : `ERREUR ${servies.join(",")}`;
  // Nuit : la clé de la nuit et le motif pour ce message (mêmes réponses dans toutes les combinaisons).
  const motif = r ? (await un(db, "select (whatsapp_nuit_motif($1, $2::timestamptz)).motif m", [r.conversation_id, nuit.toISOString()])).m : "-";
  // Le reste de la boîte (droits) : une entreprise du numéro de Zwald a toujours la boîte.
  const avec234 = (await un(db, "select to_regprocedure('est_entite_whatsapp(uuid)') f")).f;
  const boite = (await un(db, avec234 ? "select count(*)::int n from entites e where e.organisation_id = $1 and est_entite_whatsapp(e.id)" : "select count(*)::int n from entites e where e.organisation_id = $1 and e.slug in ('secret', 'taxi')", [Z])).n;
  lignes.push([nom, entrant, envoi, st, reprise, `motif ${motif ?? "aucun (part)"}`]);
  ok(entrant === "chez Zwald" && st === "chez Zwald" && !envoi.startsWith("REFUS") && reprise === "Zwald" && boite === 2, `${nom} : entrant ${entrant}, statut ${st}, envoi ${envoi}, reprise ${reprise}, nuit ${motif ?? "part"}`);
  return motif ?? "part";
}

// ---- Le bucket des fichiers envoyés : la mise en ligne du lot ne rejoue jamais la migration 73 (elle remettrait 5 Mo après la 137) ----
{
  for (const f of ["migration-233-whatsapp-comptes.sql", "migration-234-whatsapp-sans-slug.sql", "retour-233-whatsapp-comptes.sql", "retour-234-whatsapp-sans-slug.sql"]) {
    ok(!/storage\.buckets|whatsapp-sortant|migration-73/.test(lire(f)), `${f} ne touche ni au bucket des fichiers envoyés ni à la migration 73`);
  }
  const db = await base({ m233: true, m234: true });
  await db.exec(lire("migration-233-whatsapp-comptes.sql") + lire("migration-234-whatsapp-sans-slug.sql"));
  for (const f of DEPUIS_250) await db.exec(lire(f)); // la 251 complète le message de nuit de la 234
  const b = await un(db, "select file_size_limit from storage.buckets where id = 'whatsapp-sortant'");
  ok(b && Number(b.file_size_limit) === 16777216, "après toutes les migrations puis 233 et 234 rejouées : le bucket garde 16 Mo (migration 137)");
}

const motifs = new Set();
for (const code of ["ancien", "nouveau"]) for (const m233 of [false, true]) for (const m234 of [false, true]) for (const ligne of [false, true]) {
  const m = await combinaison(code, m233, m234, ligne);
  if (m) motifs.add(m);
}
ok(motifs.size === 1, `message de nuit : la même décision dans toutes les combinaisons possibles (${[...motifs].join(", ")})`);
// ---- Retour arrière : nouvelle fonction déployée (témoin présent), numéros posés, puis retour à l'ancienne fonction -------------------------
{
  const db = await base({ m233: true, m234: true });
  await db.query("insert into whatsapp_fonctions_vues (fonction, version) values ('whatsapp', 'L10'), ('whatsapp-envoi', 'L10')");
  await db.query("update whatsapp_comptes set numero_e164 = $1, profil_messagerie = 'profil-z', statut = 'actif' where organisation_id = $2", [NUM, Z]);
  const B = (await un(db, "insert into organisations (nom, fuseau, langue, options) values ('Agence B', 'Europe/Lisbon', 'en', array['whatsapp']) returning id")).id;
  const eB = (await un(db, "insert into entites (nom, slug, organisation_id) values ('Entreprise B', 'ent-b', $1) returning id", [B])).id;
  await db.query("insert into whatsapp_comptes (organisation_id, numero_e164, profil_messagerie, statut) values ($1, '+15550000002', 'profil-b', 'actif')", [B]);
  await db.query("insert into whatsapp_compte_entites (compte_id, entite_id) select id, $2 from whatsapp_comptes where organisation_id = $1", [B, eB]);
  // L'ancienne fonction : l'événement gardé chez WHATSAPP_ORGANISATION, puis whatsapp_reserver_evenement et whatsapp_ranger chez elle.
  const ancien = async (corps) => {
    const ev = lireEnveloppe(corps);
    await db.query("insert into whatsapp_evenements (id, type, organisation_id, brut) values ($1, $2, $3, $4::jsonb) on conflict (id) do nothing", [ev.id, ev.type, Z, JSON.stringify(ev.brut)]);
    const pris = (await db.query("select * from whatsapp_reserver_evenement($1)", [ev.id])).rows[0];
    if (!pris) return { ev, range: null };
    const a = interpreter({ ...ev, payload: pris.brut.data.payload });
    return { ev, range: (await un(db, "select whatsapp_ranger($1, $2, $3, $4::jsonb) r", [Z, a.telephone, a.nom, JSON.stringify(a.message)])).r };
  };
  const versB = (tel, texte) => recu(tel, texte, new Date().toISOString()).replace(NUM, "+15550000002");
  const zw = await ancien(recu("+447700900401", "Hello Zwald", new Date().toISOString()));
  ok(zw.range && zw.range.message_id, "retour arrière : un message vers Zwald est rangé chez Zwald par l'ancienne fonction");
  const b = await ancien(versB("+447700900402", "Hello B"));
  const ligneB = await un(db, "select organisation_id, essais, erreur, traite_le from whatsapp_evenements where id = $1", [b.ev.id]);
  ok(!b.range && ligneB.organisation_id === B && ligneB.essais === 5 && ligneB.erreur === "autre_organisation", "retour arrière : un message vers le numéro de B n'est PAS rangé chez Zwald ; l'événement est gardé chez B, mis de côté");
  ok((await un(db, "select count(*)::int n from whatsapp_messages where texte = 'Hello B'")).n === 0, "… et aucun message de B n'apparaît nulle part pendant le retour");
  // Numéro de Zwald déjà posé : l'ancienne fonction envoie avec le numéro appris et le profil d'environnement, les mêmes valeurs pour Zwald.
  ok((await un(db, "select numero from whatsapp_reglages where organisation_id = $1", [Z])).numero === NUM, "retour arrière : l'envoi de Zwald part du même numéro (appris = posé)");
  // Un numéro posé pendant le retour (témoin encore frais) : la garde range ses messages de côté aussi.
  const C = (await un(db, "insert into organisations (nom, fuseau, langue, options) values ('Agence C', 'UTC', 'en', array['whatsapp']) returning id")).id;
  await db.query("insert into whatsapp_comptes (organisation_id, numero_e164, profil_messagerie, statut) values ($1, '+15550000003', 'profil-c', 'actif')", [C]);
  const c = await ancien(recu("+447700900403", "Hello C", new Date().toISOString()).replace(NUM, "+15550000003"));
  ok(!c.range && (await un(db, "select organisation_id from whatsapp_evenements where id = $1", [c.ev.id])).organisation_id === C, "retour arrière : un numéro posé pendant le retour n'envoie rien chez Zwald non plus");
  // R400-04 : « to » en chaîne et en liste de chaînes (formes lues par e164() de calc.js) : gardés chez B aussi.
  for (const [nom, forme] of [["chaîne", "\"+15550000002\""], ["liste de chaînes", "[\"15550000002\"]"]]) {
    const corps = JSON.parse(recu("+447700900405", `Forme ${nom}`, new Date().toISOString()));
    corps.data.payload.to = JSON.parse(forme);
    const x = await ancien(JSON.stringify(corps));
    ok(!x.range && (await un(db, "select organisation_id from whatsapp_evenements where id = $1", [x.ev.id])).organisation_id === B, `retour arrière, « to » en ${nom} : gardé chez B, jamais chez Zwald`);
  }
  ok((await un(db, "select count(*)::int n from whatsapp_messages m join whatsapp_conversations c on c.id = m.conversation_id where c.organisation_id = $1 and m.texte like 'Forme %'", [Z])).n === 0, "aucun message de B visible chez Zwald, quelle que soit la forme");
  // R400-09 : tant que des messages sont mis de côté, les retours 234 puis 233 refusent de les abandonner.
  await db.exec(lire("retour-234-whatsapp-sans-slug.sql"));
  const refus233 = await db.exec(lire("retour-233-whatsapp-comptes.sql")).then(() => "", (e) => e.message);
  await db.exec("rollback").catch(() => {});
  ok(/mis de côté/.test(refus233) && (await un(db, "select to_regclass('public.whatsapp_comptes') t")).t, "R400-09 : retour-233 refuse tant que des événements « autre_organisation » attendent, et n'a rien retiré");
  await db.exec(lire("migration-234-whatsapp-sans-slug.sql"));
  for (const f of DEPUIS_250) await db.exec(lire(f));
  // La fonction du lot L10 revient : sa reprise remet en file les événements de B, rangés chez B.
  await db.query("update whatsapp_evenements set essais = 0, erreur = null where organisation_id = $1 and erreur = 'autre_organisation' and traite_le is null", [B]);
  const pris = (await db.query("select * from whatsapp_reserver_evenement($1)", [b.ev.id])).rows[0];
  const a = interpreter({ ...b.ev, payload: pris.brut.data.payload });
  const r = (await un(db, "select whatsapp_ranger($1, $2, $3, $4::jsonb) r", [B, a.telephone, a.nom, JSON.stringify(a.message)])).r;
  ok(r && r.message_id && (await un(db, "select c.organisation_id from whatsapp_messages m join whatsapp_conversations c on c.id = m.conversation_id where m.id = $1", [r.message_id])).organisation_id === B, "la fonction du lot L10 revenue : le message de B, gardé pendant le retour, est rangé chez B");
  // La garde ne touche pas la nouvelle fonction (bonne organisation écrite d'emblée).
  const ev2 = lireEnveloppe(versB("+447700900404", "Direct B"));
  await db.query("insert into whatsapp_evenements (id, type, organisation_id, brut) values ($1, $2, $3, $4::jsonb)", [ev2.id, ev2.type, B, JSON.stringify(ev2.brut)]);
  ok((await un(db, "select essais, erreur from whatsapp_evenements where id = $1", [ev2.id])).erreur === null, "nouvelle fonction : l'événement de B reste normal");
  lignes.push(["retour à l'ancien code après numéros posés", "Zwald : chez Zwald ; autre agence : gardé chez elle, mis de côté, rangé au retour du nouveau code", "Zwald : même numéro et profil", "chez l'organisation du numéro", "Zwald", "même décision"]);
}

console.log("\n| Combinaison | Entrant | Envoi | Statut | Reprise | Nuit |\n|---|---|---|---|---|---|");
for (const l of lignes) console.log(`| ${l.join(" | ")} |`);
console.log(echecs ? `\nÉCHEC : ${echecs} contrôle(s).` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
