// Socle des notifications (lot L19) : catalogue identique en code et en base, enveloppe notifier(), calculs du distributeur.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CATALOGUE, RAISONS, URGENCES, lignesCatalogue, titreResume, categories } from "../supabase/functions/_socle/notifications-catalogue.js";
import { notifier, parametres, textesParLangue, nettoyer, reveillerDistributeur } from "../supabase/functions/_socle/notifier.js";
import { chargePush, optionsPush, resultatEnvoi, urlDe, parPaquets, paquets, CHARGE_MAX, DELAI_ENVOI } from "../supabase/functions/notifications/calc.js";

const racine = new URL("../", import.meta.url);
const lire = (chemin) => fs.readFileSync(new URL(chemin, racine), "utf8");
const M177 = lire("docs/gestion/migration-177-notifications.sql");
const M178 = lire("docs/gestion/migration-178-preferences-notifications.sql");

// Les lignes « ('type', 'categorie', 'urgence', push, email, fenetre, ttl) » de l'insertion du catalogue dans la migration 177, puis dans
// les migrations suivantes qui ajoutent un type (194 : plateforme.essai_demande ; la 177 est gelée).
const SUIVANTES = fs.readdirSync(new URL("docs/gestion/", racine)).filter((f) => /^migration-(\d+)-.*\.sql$/.test(f) && Number(f.split("-")[1]) > 177).map((f) => lire(`docs/gestion/${f}`)).filter((t) => t.includes("insert into notifications_types"));
function catalogueSql() {
  const bloc = [M177, ...SUIVANTES].map((m) => m.slice(m.indexOf("insert into notifications_types"), m.indexOf("on conflict (type)", m.indexOf("insert into notifications_types")))).join("\n");
  return [...bloc.matchAll(/\('([a-z0-9._]+)', '([a-z_]+)', '([a-z]+)', (true|false), (true|false), (\d+), (\d+), (\d+), (true|false)\)/g)].map((m) => ({
    type: m[1], categorie: m[2], urgence: m[3], push: m[4] === "true", email: m[5] === "true", fenetre: Number(m[6]), ttl: Number(m[7]),
    absence: Number(m[8]), groupe_type: m[9] === "true",
  }));
}

test("catalogue : la migration 177 et celles qui ajoutent un type écrivent exactement le catalogue du code", () => {
  const sql = catalogueSql().sort((a, b) => a.type.localeCompare(b.type));
  const js = lignesCatalogue().sort((a, b) => a.type.localeCompare(b.type));
  assert.equal(sql.length, Object.keys(CATALOGUE).length);
  assert.deepEqual(sql, js);
});

test("catalogue : chaque type a des défauts valides et un résumé dans chaque langue", () => {
  for (const [type, t] of Object.entries(CATALOGUE)) {
    assert.match(type, /^[a-z]+\.[a-z0-9_]+$/, type);
    assert.equal(type.split(".")[0], t.categorie, type);
    assert.ok(URGENCES.includes(t.urgence), type);
    assert.ok(t.fenetre >= 0 && t.fenetre <= 3600 && t.ttl >= 60 && t.ttl <= 604800, type);
    assert.match(t.resume.fr(3), /^3 /, type);
    assert.match(t.resume.en(3), /^3 /, type);
  }
  assert.equal(titreResume("site.demande_recue", 3, "fr"), "3 nouvelles demandes du site");
  assert.equal(titreResume("site.demande_recue", 3, "en"), "3 new website requests");
  assert.equal(titreResume("site.demande_recue", 2, "de"), "2 nouvelles demandes du site", "langue inconnue : français");
  assert.equal(titreResume("inconnu.x", 2, "fr"), "2 notifications");
});

test("catalogue : décisions du 29.11 (push WhatsApp reçu éteint, urgences) et catégories connues des préférences", () => {
  assert.equal(CATALOGUE["whatsapp.message_recu"].push, false);
  assert.equal(CATALOGUE["whatsapp.conversation_attribuee"].push, true);
  assert.equal(CATALOGUE["rappel.h1"].urgence, "urgente");
  assert.equal(CATALOGUE["whatsapp.envoi_echoue"].urgence, "urgente");
  assert.equal(CATALOGUE["site.demande_recue"].fenetre, 120);
  // La reprise de la migration 178 ne nomme que des catégories du catalogue.
  const reprise = M178.match(/unnest\(array\[([^\]]+)\]\)/)[1].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1));
  for (const c of reprise) assert.ok(categories().includes(c), c);
  // Ce qui pousse aujourd'hui garde son push dans la reprise ; tout le reste est coupé.
  const gardees = categories().filter((c) => !reprise.includes(c)).sort();
  assert.deepEqual(gardees, ["amelioration", "compte", "plateforme", "rappel", "retour", "site"]);
});

test("raisons : un texte par langue pour chaque code posé par notifier()", () => {
  for (const code of ["personne", "permission", "administrateur", "plateforme"]) assert.ok(M177.includes(`'${code}`), code);
  for (const r of Object.values(RAISONS)) assert.ok(r.fr && r.en);
});

test("notifier.js : textes nettoyés, une langue au moins, paramètres vérifiés", () => {
  assert.deepEqual(nettoyer({ titre: "  Deux\n lignes  ", corps: "a  b\n\n\n\nc" }), { titre: "Deux lignes", corps: "a b\n\nc" });
  assert.equal(nettoyer({ titre: "x".repeat(300) }).titre.length, 120);
  // Lot L16 : une personne en thaï lit l'anglais quand le type n'a pas de texte thaï (copie de « en » sous « th »).
  assert.deepEqual(textesParLangue((l) => ({ titre: l === "fr" ? "Bonjour" : "Hello" })), { fr: { titre: "Bonjour", corps: "" }, en: { titre: "Hello", corps: "" }, th: { titre: "Hello", corps: "" } });
  assert.deepEqual(Object.keys(textesParLangue({ fr: { titre: "Seul" } })), ["fr"]);
  assert.throws(() => textesParLangue(() => ({ titre: " " })), /aucun titre/);
  const p = parametres({ organisation: "o", type: "site.demande_recue", cible: { permission: "dossiers.ecrire" }, texte: () => ({ titre: "T", corps: "C" }), lien: "#/demandes?d=1", entite: "e", donnees: { demande: 1 }, cleUnique: "demande:1", cleGroupe: "g" });
  assert.deepEqual(p, {
    p_org: "o", p_type: "site.demande_recue", p_cible: { permission: "dossiers.ecrire" },
    p_donnees: { demande: 1, textes: { fr: { titre: "T", corps: "C" }, en: { titre: "T", corps: "C" }, th: { titre: "T", corps: "C" } }, lien: "#/demandes?d=1", entite: "e" },
    p_cle_unique: "demande:1", p_cle_groupe: "g",
  });
  const base = { organisation: "o", type: "tache.due", cible: { administrateurs: true }, texte: () => ({ titre: "T" }) };
  assert.throws(() => parametres({ ...base, type: "x.y" }), /type inconnu/);
  assert.throws(() => parametres({ ...base, organisation: null }), /organisation/);
  assert.throws(() => parametres({ ...base, cible: {} }), /cible/);
  assert.throws(() => parametres({ ...base, lien: "https://ailleurs.test/" }), /lien/);
  assert.throws(() => parametres({ ...base, lien: "//ailleurs.test/" }), /lien/);
});

test("notifier.js : appelle la base, réveille le distributeur seulement s'il y a de l'immédiat", async () => {
  const appels = [];
  const db = (data, error = null) => ({ rpc: async (nom, args) => { appels.push([nom, args]); return { data, error }; } });
  let reveils = 0;
  const reveil = async () => { reveils++; return true; };
  const base = { organisation: "o", type: "rappel.h1", cible: { personnes: ["u"] }, texte: () => ({ titre: "Dans 1 h" }) };
  let r = await notifier(db({ creees: 1, immediats: 1 }), base, { reveil });
  assert.equal(appels[0][0], "notifier");
  assert.equal(r.reveil, true);
  r = await notifier(db({ creees: 1, immediats: 0 }), base, { reveil });
  assert.equal(r.reveil, false);
  assert.equal(reveils, 1);
  await assert.rejects(() => notifier(db(null, { message: "refusé" }), base, { reveil }), /notifier : refusé/);
  // Sur Supabase : le réveil part en arrière-plan, l'émetteur n'attend pas.
  let attendu = null;
  globalThis.EdgeRuntime = { waitUntil: (p) => { attendu = p; } };
  try {
    r = await notifier(db({ creees: 1, immediats: 1 }), base, { reveil });
    assert.equal(r.reveil, "lance");
    assert.ok(attendu instanceof Promise);
  } finally { delete globalThis.EdgeRuntime; }
});

test("notifier.js : le réveil poste mode distribuer avec la clé, et ne casse rien en cas de panne", async () => {
  let vu = null;
  const ok = await reveillerDistributeur({ url: "https://projet.test", cle: "k", fetchImpl: async (u, o) => { vu = [u, o]; return { ok: true }; } });
  assert.equal(ok, true);
  assert.equal(vu[0], "https://projet.test/functions/v1/notifications");
  assert.equal(vu[1].headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(vu[1].body), { mode: "distribuer" });
  assert.equal(await reveillerDistributeur({ url: "https://projet.test", cle: "k", fetchImpl: async () => { throw new Error("réseau"); } }), false);
  assert.equal(await reveillerDistributeur({ url: "", cle: "" }), false);
});

test("distributeur : un élément garde son texte, un groupe devient un résumé (iOS ignore tag)", () => {
  const seul = JSON.parse(chargePush({ nombre: 1, type: "rappel.h1", titre: "Dans 1 h", corps: "Excursion", lien: "#/reservation?id=1", cle_groupe: null, langue: "fr", nonlus: 4 }));
  assert.deepEqual(seul, { titre: "Dans 1 h", corps: "Excursion", url: "/gestion/#/reservation?id=1", tag: "gestion", type: "rappel.h1", nonlus: 4 });
  const groupe = JSON.parse(chargePush({ nombre: 3, type: "site.demande_recue", titre: "Demande de Marie", corps: "…", lien: "#/demandes", cle_groupe: "demandes:e1", langue: "en", nonlus: 3 }));
  assert.equal(groupe.titre, "3 new website requests");
  assert.equal(groupe.corps, "Demande de Marie");
  assert.equal(groupe.tag, "n-demandes:e1");
  assert.equal(urlDe(null), "/gestion/");
  assert.equal(urlDe("/gestion/#/x"), "/gestion/#/x");
});

test("distributeur : la charge tient sous la limite Web Push", () => {
  const charge = chargePush({ nombre: 1, type: "tache.due", titre: "é".repeat(120), corps: "😀".repeat(400), lien: "#/taches", langue: "fr" });
  assert.ok(new TextEncoder().encode(charge).length <= CHARGE_MAX);
  assert.equal(JSON.parse(charge).url, "/gestion/#/taches");
});

test("distributeur : TTL restant, urgence, résultat de chaque envoi", () => {
  const maintenant = new Date("2026-11-29T10:00:00Z");
  assert.deepEqual(optionsPush({ expire_le: "2026-11-29T11:00:00Z", urgence: "urgente" }, maintenant), { TTL: 3600, urgency: "high", timeout: 10_000 });
  assert.deepEqual(optionsPush({ expire_le: "2026-11-29T10:00:10Z", urgence: "basse" }, maintenant), { TTL: 60, urgency: "low", timeout: 10_000 });
  assert.equal(optionsPush({ expire_le: "2026-11-29T12:00:00Z", urgence: "normale" }, maintenant).urgency, "normal");
  const g = { envois: [1, 2] };
  assert.deepEqual(resultatEnvoi(g, null), { envois: [1, 2], etat: "envoye" });
  assert.equal(resultatEnvoi(g, { statusCode: 410 }).etat, "retire");
  assert.equal(resultatEnvoi(g, { statusCode: 404 }).etat, "retire");
  assert.deepEqual(resultatEnvoi(g, { statusCode: 500 }), { envois: [1, 2], etat: "echec", erreur: "500" });
  assert.equal(resultatEnvoi(g, new Error("délai")).erreur, "délai");
});

test("distributeur : parPaquets garde l'ordre et limite le parallélisme", async () => {
  let enCours = 0, max = 0;
  const sorties = await parPaquets([5, 1, 3, 2, 4], 2, async (x) => { enCours++; max = Math.max(max, enCours); await new Promise((r) => setTimeout(r, x)); enCours--; return x * 10; });
  assert.deepEqual(sorties, [50, 10, 30, 20, 40]);
  assert.equal(max, 2);
  assert.deepEqual(await parPaquets([], 3, async (x) => x), []);
});

test("L19 : aucun émetteur branché, le distributeur seul envoie des push par notifier()", () => {
  // Lot L9 (migration 231) : les alertes du quota IA passent par notifier() ; les autres envois de « rappels » restent au lot L21.
  const rappels = lire("supabase/functions/rappels/index.ts");
  assert.equal((rappels.match(/await notifier\(db, /g) || []).length, 1);
  assert.ok(rappels.indexOf("await notifier(db, ") > rappels.indexOf("async function verifierBudget(") && rappels.indexOf("await notifier(db, ") < rappels.indexOf("async function suivreAmeliorations("));
  assert.ok(!lire("supabase/functions/demande-site/index.ts").includes("_socle/notifier"));
  const fonction = lire("supabase/functions/notifications/index.ts");
  assert.ok(fonction.includes("notifications_a_distribuer") && fonction.includes("notifications_distribuees"));
  assert.match(lire("supabase/config.toml"), /\[functions\.notifications\]\s*\nverify_jwt = false/);
});

test("L19 : notifier() et le distributeur restent fermés aux connectés", () => {
  for (const f of ["notifier(uuid, text, jsonb, jsonb, text, text)", "notifications_a_distribuer(integer)", "notifications_distribuees(jsonb)", "purger_notifications()"]) {
    assert.ok(M177.includes(`revoke all on function ${f} from public, anon, authenticated;`), f);
  }
  assert.ok(/grant execute on function marquer_notifications_lues\(uuid\[\]\) to authenticated;/.test(M177));
  assert.ok(!/grant execute on function notifier[^;]*to authenticated/.test(M177));
});

test("L19 : textes du socle sans nom propre, lieu ni fournisseur (G1)", () => {
  const interdits = /Nani|Ana[iï]s|J[ée]r[ée]my|Mook|Zwald|Secret Travel|VIP Taxi|\bZTP\b|Lanta|Krabi|Phuket|Tha[iï]lande?|Thailand|Bangkok|Anthropic|Telnyx|Supabase|\+66|\bTHB\b|\bCHF\b/i;
  const textes = [
    ...Object.values(CATALOGUE).flatMap((t) => [t.resume.fr(2), t.resume.en(2)]),
    ...Object.values(RAISONS).flatMap((r) => [r.fr, r.en]),
  ];
  for (const t of textes) assert.doesNotMatch(t, interdits, t);
  // La seule donnée de l'organisation d'origine dans ces migrations est son identifiant, marqué pour le garde-fou G2.
  for (const sql of [M177, M178]) {
    for (const ligne of sql.split("\n").filter((l) => /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.test(l) && !l.includes("00000000-0000-0000-0000-000000000000'::uuid"))) {
      assert.match(ligne, /-- code-en-dur: reprise Zwald/, ligne);
    }
  }
});

test("R382 : texte de l'écran verrouillé, langues en plus, langue imposée", () => {
  assert.deepEqual(nettoyer({ titre: "Dans 1 h : M. X", corps: "Hôtel", titre_push: " Dans 1 h ", corps_push: "" }), { titre: "Dans 1 h : M. X", corps: "Hôtel", titre_push: "Dans 1 h", corps_push: "" });
  assert.deepEqual(Object.keys(nettoyer({ titre: "T" })), ["titre", "corps"]);
  assert.deepEqual(Object.keys(textesParLangue((l) => ({ titre: `T ${l}` }), ["fr", "en", "th"])), ["fr", "en", "th"]);
  const base = { organisation: "o", type: "rappel.veille", cible: { personnes: ["u"], langue: "th" }, texte: (l) => ({ titre: `T ${l}` }), langues: ["th"] };
  assert.deepEqual(parametres(base).p_donnees.textes, { th: { titre: "T th", corps: "" } });
  assert.throws(() => parametres({ ...base, langues: ["thai"] }), /langues/);
  assert.throws(() => parametres({ ...base, cible: { personnes: ["u"], langue: "thai" } }), /langue invalide/);
  assert.equal(titreResume("site.demande_recue", 2, "th"), titreResume("site.demande_recue", 2, "en"), "résumé absent en thaï : l'anglais, comme l'interface (lot L16)");
  assert.equal(titreResume("site.demande_recue", 2, "de"), titreResume("site.demande_recue", 2, "fr"), "langue inconnue : français");
});

test("R382 : la base a déjà réveillé le distributeur, notifier.js ne le refait pas", async () => {
  let reveils = 0;
  const db = { rpc: async () => ({ data: { creees: 1, immediats: 1, reveil_sql: true }, error: null }) };
  const r = await notifier(db, { organisation: "o", type: "rappel.h1", cible: { personnes: ["u"] }, texte: () => ({ titre: "T" }) }, { reveil: async () => { reveils++; return true; } });
  assert.equal(reveils, 0);
  assert.equal(r.reveil, "base");
});

test("R382 : la migration 177 porte les corrections de la relecture", () => {
  assert.match(M177, /create unique index if not exists notifications_cle_unique_type on notifications \(user_id, type, cle_unique\)/);
  assert.match(M177, /on conflict \(user_id, type, cle_unique\) where cle_unique is not null do nothing/);
  assert.match(M177, /r\.portee = 'toute'/);
  assert.match(M177, /greatest\(v_prevu, now\(\)\) \+ make_interval\(secs => t\.ttl\)/);
  assert.ok(!/from pg_timezone_names/.test(M178));
  assert.match(lire(".github/workflows/ci.yml"), /\bverif-notifications\b[^;\n]*; do/);
});

test("R382 mineurs : délai d'envoi, paquets notés, lien borné, absence et regroupement par type au catalogue", () => {
  assert.equal(optionsPush({ expire_le: new Date(Date.now() + 3600_000).toISOString(), urgence: "normale" }).timeout, DELAI_ENVOI);
  assert.deepEqual(paquets([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(paquets([], 20), []);
  const base = { organisation: "o", type: "tache.due", cible: { administrateurs: true }, texte: () => ({ titre: "T" }) };
  assert.throws(() => parametres({ ...base, lien: "#/" + "a".repeat(600) }), /trop long/);
  assert.equal(CATALOGUE["assistant.reponse_terminee"].absence, 30);
  assert.equal(CATALOGUE["whatsapp.message_recu"].groupeType, true);
  const fonction = lire("supabase/functions/notifications/index.ts");
  assert.match(fonction, /for \(const paquet of paquets\(groupes, NOTE\)\)/);
});
