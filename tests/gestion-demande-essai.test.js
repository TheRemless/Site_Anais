// Fonction publique « demande-essai » (migration 194) exécutée pour de vrai avec une base factice : CORS et pré-vol, méthode, origine, taille,
// lecture stricte de chaque champ, champ leurre, formulaire fermé ou sans clé, Turnstile (absent, faux, expiré, autre nom d'hôte, Cloudflare
// injoignable), quotas, réponse identique pour une adresse connue, notification sans donnée personnelle, journaux sans contenu saisi.
// Les quotas eux-mêmes sont vérifiés en SQL par docs/gestion/verif-demandes-essai.mjs ; ici, la base factice rend ce que la vraie rendrait.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { creerGestionnaire } from "../supabase/functions/demande-essai/serveur.js";
import { lireDemande, ACTIVITES, TAILLE_MAX, configPublique, texteNotification, reponseDepot, lireOrigines } from "../supabase/functions/demande-essai/calc.js";
import { MODELES } from "../src/gestion/js/modeles-metier.mjs";

const OUTIL = "https://outil.example";
const ORG_EDITRICE = "00000000-0000-0000-0000-0000000000ed";
const cle = () => crypto.randomUUID();
const demande = (o = {}) => ({ nom: "Personne Fictive", agence: "Agence Fictive", email: "prospect@example.invalid", telephone: "+66 81 234 5678", whatsapp: true, pays: "TH", activite: "tour_agency", personnes: 4, message: "Bonjour", langue: "fr", consentement: true, cle: cle(), controle_vide: "", turnstile_token: "jeton-ok", ...o });

// Base factice : les quatre RPC de la fonction. `depot` imite deposer_demande_essai (clé d'envoi, 2 par adresse, 3 par appareil).
function monde({ config = { ouvert: true, delai_jours: 2, cle_site: "0x4AAAAAAAsite", turnstile: true }, secret = "0x4AAAAAAAsecret", pannes = {}, cloudflare = null, plafond = Infinity } = {}) {
  let refusPlafond = 0;
  const lignes = [];
  const appels = { rpc: [], cloudflare: [], notifier: [], journal: [] };
  const rpc = async (nom, p) => {
    appels.rpc.push(nom);
    if (pannes[nom]) return { data: null, error: pannes[nom] };
    if (nom === "essai_config") return { data: config, error: null };
    if (nom === "essai_turnstile") return { data: secret, error: null };
    if (nom === "organisation_editrice") return { data: ORG_EDITRICE, error: null };
    if (nom === "noter_essai") return { data: false, error: null };
    if (nom === "deposer_demande_essai") {
      if (lignes.some((l) => l.cle === p.p_cle)) return { data: { resultat: "deja_recue" }, error: null };
      if (p.p_ip && lignes.filter((l) => l.ip === p.p_ip).length >= 3) return { data: { resultat: "quota_ip" }, error: null };
      if (lignes.filter((l) => l.demande.email === p.p_demande.email).length >= 2) return { data: { resultat: "quota_email" }, error: null };
      if (lignes.length >= plafond) return { data: { resultat: "plafond", alerter: (refusPlafond += 1) === 1 }, error: null };
      const id = crypto.randomUUID();
      lignes.push({ id, cle: p.p_cle, ip: p.p_ip, demande: p.p_demande });
      return { data: { resultat: "ecrite", id }, error: null };
    }
    throw new Error(`rpc inconnue ${nom}`);
  };
  const recuperer = async (url, init) => {
    appels.cloudflare.push({ url, jeton: init.body.get("response"), secret: init.body.get("secret"), ip: init.body.get("remoteip") });
    if (cloudflare === "panne") throw new Error("injoignable");
    const jeton = init.body.get("response");
    if (jeton === "jeton-ok") return { json: async () => ({ success: true, hostname: "outil.example", action: "demande-essai" }) };
    if (jeton === "jeton-autre-hote") return { json: async () => ({ success: true, hostname: "autre.example", action: "demande-essai" }) };
    if (jeton === "jeton-autre-action") return { json: async () => ({ success: true, hostname: "outil.example", action: "autre-action" }) };
    if (jeton === "jeton-sans-action") return { json: async () => ({ success: true, hostname: "outil.example" }) };
    if (jeton === "jeton-expire") return { json: async () => ({ success: false, "error-codes": ["timeout-or-duplicate"] }) };
    return { json: async () => ({ success: false, "error-codes": ["invalid-input-response"] }) };
  };
  const journal = { error: (...a) => appels.journal.push(a.join(" ")), warn: (...a) => appels.journal.push(a.join(" ")), log: (...a) => appels.journal.push(a.join(" ")) };
  const notifier = async (db, options) => void appels.notifier.push(options);
  const gerer = creerGestionnaire({ base: () => ({ rpc }), env: { origines: `${OUTIL}, https://www.outil.example/`, sel: "sel-de-test" }, fetch: recuperer, journal, notifier });
  return { gerer, lignes, appels };
}
const poster = (gerer, corps, { origine = OUTIL, type = "application/json", ip = "203.0.113.7", entetes = {} } = {}) =>
  gerer(new Request("https://fn.example/demande-essai", { method: "POST", headers: { origin: origine, "content-type": type, ...(ip ? { "cf-connecting-ip": ip } : {}), ...entetes }, body: typeof corps === "string" ? corps : JSON.stringify(corps) }));
const json = async (r) => ({ status: r.status, corps: await r.json(), cors: r.headers.get("access-control-allow-origin") });

test("envoi normal : écrite, réponse « reçue », numéro mis en E.164, IP jamais gardée en clair, éditeur prévenu sans donnée personnelle", async () => {
  const m = monde();
  const r = await json(await poster(m.gerer, demande()));
  assert.deepEqual(r, { status: 200, corps: { ok: true }, cors: OUTIL });
  assert.equal(m.lignes.length, 1);
  const l = m.lignes[0];
  assert.equal(l.demande.telephone, "+66812345678");
  assert.match(l.ip, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(m.lignes).includes("203.0.113.7"));
  assert.equal(m.appels.cloudflare[0].secret, "0x4AAAAAAAsecret");
  assert.equal(m.appels.notifier.length, 1);
  const n = m.appels.notifier[0];
  assert.equal(n.type, "plateforme.essai_demande");
  assert.deepEqual(n.cible, { plateforme: true });
  assert.equal(n.organisation, ORG_EDITRICE);
  assert.equal(n.lien, "#/demandes-essai");
  const textes = JSON.stringify([n.texte("fr"), n.texte("en"), n.donnees || {}]);
  for (const v of ["Fictive", "prospect", "+66", "TH", "Bonjour"]) assert.ok(!textes.includes(v), v);
  assert.deepEqual(m.appels.journal, ['demande-essai : en-têtes d\'adresse présents {"cf-connecting-ip":true,"x-real-ip":false,"x-forwarded-for":false}'], "la présence seule, une fois");
});

test("double clic : la même clé d'envoi deux fois ne donne qu'une demande et la même réponse", async () => {
  const m = monde();
  const d = demande();
  const [a, b] = await Promise.all([poster(m.gerer, d), poster(m.gerer, d)].map(async (p) => json(await p)));
  assert.deepEqual(a.corps, { ok: true });
  assert.deepEqual(b.corps, { ok: true });
  assert.equal(m.lignes.length, 1);
  assert.equal(m.appels.notifier.length, 1);
});

test("même e-mail deux puis trois fois : la réponse ne dit jamais si l'adresse est connue", async () => {
  const m = monde();
  const reponses = [];
  for (const ip of ["198.51.100.1", "198.51.100.2", "198.51.100.3"]) reponses.push(await json(await poster(m.gerer, demande(), { ip })));
  assert.equal(new Set(reponses.map((r) => JSON.stringify(r))).size, 1, "trois réponses identiques");
  assert.equal(m.lignes.length, 2, "la troisième n'est pas écrite (quota de l'adresse)");
  assert.equal(m.appels.notifier.length, 2);
});

test("cent envois d'une même adresse IP : 3 passent, les autres « trop » (429)", async () => {
  const m = monde();
  const codes = [];
  for (let i = 0; i < 100; i++) codes.push((await poster(m.gerer, demande({ email: `robot${i}@example.invalid` }))).status);
  assert.deepEqual(codes.slice(0, 3), [200, 200, 200]);
  assert.ok(codes.slice(3).every((c) => c === 429));
  assert.equal(m.lignes.length, 3);
});

test("Turnstile absent, faux, expiré, émis pour un autre nom d'hôte ou Cloudflare injoignable : refusé, rien d'écrit", async () => {
  for (const [cas, o, opts] of [["absent", { turnstile_token: undefined }], ["vide", { turnstile_token: "" }], ["faux", { turnstile_token: "n-importe-quoi" }], ["expiré ou déjà servi", { turnstile_token: "jeton-expire" }], ["autre nom d'hôte", { turnstile_token: "jeton-autre-hote" }], ["autre widget (action)", { turnstile_token: "jeton-autre-action" }], ["sans action", { turnstile_token: "jeton-sans-action" }], ["Cloudflare injoignable", {}, { cloudflare: "panne" }], ["trop long", { turnstile_token: "x".repeat(3000) }]]) {
    const m = monde(opts);
    const d = demande(o);
    if (o.turnstile_token === undefined && "turnstile_token" in o) delete d.turnstile_token;
    const r = await json(await poster(m.gerer, d));
    assert.deepEqual(r.corps, { erreur: "verification" }, cas);
    assert.equal(r.status, 403, cas);
    assert.equal(m.lignes.length, 0, cas);
  }
});

test("aucune clé Turnstile posée, formulaire fermé ou configuration illisible : la fonction refuse tout envoi, le GET dit « pas prêt »", async () => {
  for (const [cas, opts, attendu] of [
    ["sans clé", { config: { ouvert: true, delai_jours: 2, cle_site: null, turnstile: false } }, "fermee"],
    ["clé publique seule", { config: { ouvert: true, delai_jours: 2, cle_site: "0x4AAAAAAAsite", turnstile: false } }, "fermee"],
    ["fermé", { config: { ouvert: false, delai_jours: 2, cle_site: "0x4AAAAAAAsite", turnstile: true } }, "fermee"],
    ["config illisible", { pannes: { essai_config: { code: "PGRST202", message: "x" } } }, "fermee"],
  ]) {
    const m = monde(opts);
    const r = await json(await poster(m.gerer, demande()));
    assert.equal(r.corps.erreur, attendu, cas);
    assert.equal(m.lignes.length, 0, cas);
    assert.equal(m.appels.cloudflare.length, 0, `${cas} : rien n'est demandé à Cloudflare`);
  }
  const sansCle = monde({ config: { ouvert: true, delai_jours: 4, cle_site: null, turnstile: false } });
  const g = await json(await sansCle.gerer(new Request("https://fn.example/demande-essai", { headers: { origin: OUTIL } })));
  assert.deepEqual(g.corps, { pret: false, delai_jours: 4, cle_site: null });
  const pret = await json(await monde().gerer(new Request("https://fn.example/demande-essai", { headers: { origin: OUTIL } })));
  assert.deepEqual(pret.corps, { pret: true, delai_jours: 2, cle_site: "0x4AAAAAAAsite" });
  assert.ok(!JSON.stringify(pret.corps).includes("secret"));
});

test("corps de 1 Mo, sans Content-Length : coupé à 8 Ko, 413, rien d'écrit", async () => {
  const m = monde();
  const gros = JSON.stringify(demande({ message: "a".repeat(1024 * 1024) }));
  const flux = new ReadableStream({ start(c) { for (let i = 0; i < gros.length; i += 65536) c.enqueue(new TextEncoder().encode(gros.slice(i, i + 65536))); c.close(); } });
  const r = await m.gerer(new Request("https://fn.example/demande-essai", { method: "POST", headers: { origin: OUTIL, "content-type": "application/json" }, body: flux, duplex: "half" }));
  assert.equal(r.status, 413);
  assert.equal(m.lignes.length, 0);
  const annonce = await poster(m.gerer, "{}", { entetes: { "content-length": String(1024 * 1024) } });
  assert.equal(annonce.status, 413);
  assert.ok(TAILLE_MAX >= Buffer.byteLength(JSON.stringify(demande({ message: "é".repeat(600), nom: "é".repeat(120), agence: "é".repeat(120), turnstile_token: "x".repeat(2048) }))), "une demande pleine tient dans la limite");
});

test("HTML, script, unicode de contrôle et retours à la ligne : gardés comme texte, contrôles retirés, une ligne pour le nom", async () => {
  const m = monde();
  const r = await json(await poster(m.gerer, demande({ nom: "<img src=x onerror=alert(1)>\u202E\u200B Nom\nSuite", agence: "Agence\u0000 <b>Test</b>", message: "<script>alert(1)</script>\r\nLigne 2\n\n\n\nLigne 3\u2028fin" })));
  assert.equal(r.status, 200);
  const d = m.lignes[0].demande;
  assert.equal(d.nom, "<img src=x onerror=alert(1)> Nom Suite");
  assert.equal(d.agence, "Agence <b>Test</b>");
  assert.equal(d.message, "<script>alert(1)</script>\nLigne 2\n\nLigne 3fin");
  assert.ok(![d.nom, d.agence, d.message].some((s) => /[\u0000-\u0009\u000B-\u001F\u202E\u200B\u2028]/.test(s)));
});

test("lecture stricte : chaque champ faux est refusé avec son nom, jamais sa valeur", async () => {
  const m = monde();
  for (const [champ, o] of [
    ["nom", { nom: "" }], ["nom", { nom: "a".repeat(121) }], ["nom", { nom: 42 }], ["agence", { agence: "   " }], ["email", { email: "pas-un-email" }], ["email", { email: "a@b" }],
    ["email", { email: "<a>@b.cd" }], ["telephone", { telephone: "0812345678" }], ["telephone", { telephone: "+66 81" }], ["telephone", { telephone: "+66812345678<script>" }],
    ["whatsapp", { whatsapp: "oui" }], ["pays", { pays: "Thaïlande" }], ["activite", { activite: "hotel" }], ["personnes", { personnes: 0 }], ["personnes", { personnes: 2.5 }],
    ["personnes", { personnes: "4" }], ["message", { message: "a".repeat(601) }], ["langue", { langue: "de" }], ["consentement", { consentement: false }], ["consentement", { consentement: "true" }],
    ["cle", { cle: "1" }], ["corps", { inconnu: 1 }],
  ]) {
    const r = await json(await poster(m.gerer, demande(o)));
    assert.deepEqual(r.corps, { erreur: "invalide", champ }, JSON.stringify(o).slice(0, 60));
    assert.equal(r.status, 400);
  }
  for (const corps of ["pas du json", "[]", "null", "\"texte\""]) assert.deepEqual((await json(await poster(m.gerer, corps))).corps, { erreur: "invalide", champ: "corps" });
  const binaire = await m.gerer(new Request("https://fn.example/demande-essai", { method: "POST", headers: { origin: OUTIL, "content-type": "application/json" }, body: new Uint8Array([0xff, 0xfe, 0x00]) }));
  assert.equal(binaire.status, 400, "un corps qui n'est pas de l'UTF-8 est refusé");
  assert.equal(m.lignes.length, 0);
  assert.equal(m.appels.cloudflare.length, 0, "rien n'est vérifié chez Cloudflare pour une demande mal formée");
  assert.equal(m.appels.journal.length, 0, "rien n'est écrit au journal pour une demande mal formée");
});

test("R393-03 : sans aucun en-tête d'adresse, les envois partagent un seau commun et le quota par appareil s'applique", async () => {
  const m = monde();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await poster(m.gerer, demande({ email: `sans-ip${i}@example.invalid` }), { ip: null })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429, 429]);
  assert.ok(m.lignes.every((l) => /^[0-9a-f]{32}$/.test(l.ip)), "toujours une empreinte, jamais null");
  assert.deepEqual(m.appels.journal, ['demande-essai : en-têtes d\'adresse présents {"cf-connecting-ip":false,"x-real-ip":false,"x-forwarded-for":false}'], "une seule ligne par instance, sans valeur");
});

test("clé Turnstile illisible dans Vault : « indisponible », jamais « vérification » (le prospect n'y peut rien)", async () => {
  for (const opts of [{ secret: null }, { pannes: { essai_turnstile: { code: "42501", message: "x" } } }]) {
    const m = monde(opts);
    const r = await json(await poster(m.gerer, demande()));
    assert.deepEqual(r.corps, { erreur: "indisponible" });
    assert.equal(m.lignes.length, 0);
  }
});

test("R393-02 : premier refus « plafond » de la fenêtre : l'éditeur est prévenu une fois, sans donnée personnelle", async () => {
  const m = monde({ plafond: 2 });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await poster(m.gerer, demande({ email: `p${i}@example.invalid` }), { ip: `198.51.100.${i}` })).status);
  assert.deepEqual(codes, [200, 200, 429, 429, 429]);
  const alertes = m.appels.notifier.filter((n) => n.type === "plateforme.essai_plafond");
  assert.equal(alertes.length, 1, "une seule alerte pour trois refus");
  assert.deepEqual(alertes[0].cible, { plateforme: true });
  const textes = JSON.stringify([alertes[0].texte("fr"), alertes[0].texte("en")]);
  for (const v of ["p2@", "p3@", "Fictive", "+66", "198.51"]) assert.ok(!textes.includes(v), v);
});

test("champ leurre rempli : réponse « reçue », rien d'écrit, rien demandé à Cloudflare, refus compté et journalisé sans valeur (R393-14)", async () => {
  const m = monde();
  const r = await json(await poster(m.gerer, demande({ controle_vide: "http://spam.example" })));
  assert.deepEqual(r.corps, { ok: true });
  assert.equal(m.lignes.length, 0);
  assert.equal(m.appels.cloudflare.length, 0);
  assert.equal(m.appels.notifier.length, 0);
  assert.deepEqual(m.appels.rpc, ["noter_essai"], "seul le compteur est touché");
  assert.ok(m.appels.journal.includes("demande-essai : leurre rempli"));
  assert.ok(!m.appels.journal.some((j) => j.includes("spam")), "jamais la valeur");
});

test("origine, méthode, type et pré-vol : CORS limité à l'origine de l'outil", async () => {
  const m = monde();
  for (const origine of ["https://autre.example", "null", "", "http://outil.example", "https://outil.example.attaque.example", null]) {
    const r = await poster(m.gerer, demande(), { origine });
    assert.equal(r.status, 403, String(origine));
    assert.equal(r.headers.get("access-control-allow-origin"), null, String(origine));
  }
  const pre = await m.gerer(new Request("https://fn.example/demande-essai", { method: "OPTIONS", headers: { origin: OUTIL } }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), OUTIL);
  assert.equal(pre.headers.get("access-control-allow-headers"), "Content-Type");
  const preAutre = await m.gerer(new Request("https://fn.example/demande-essai", { method: "OPTIONS", headers: { origin: "https://autre.example" } }));
  assert.equal(preAutre.status, 403);
  assert.equal(preAutre.headers.get("access-control-allow-origin"), null);
  const www = await poster(m.gerer, demande(), { origine: "https://www.outil.example" });
  assert.equal(www.status, 200, "la seconde origine du secret est admise");
  assert.equal((await m.gerer(new Request("https://fn.example/demande-essai", { method: "PUT", headers: { origin: OUTIL }, body: "{}" }))).status, 405);
  assert.equal((await poster(m.gerer, demande(), { type: "text/plain" })).status, 415);
  assert.equal(m.lignes.length, 1);
});

test("sans INVITATION_ORIGINES : tout est refusé, et le journal le dit une fois sans rien de saisi", async () => {
  const journal = [];
  const gerer = creerGestionnaire({ base: () => ({ rpc: async () => ({ data: null, error: null }) }), env: { origines: "", sel: "s" }, journal: { error: (...a) => journal.push(a.join(" ")) } });
  const r = await poster(gerer, demande());
  assert.equal(r.status, 403);
  assert.equal(journal.length, 1);
});

test("sel absent, panne de la base au dépôt ou à la notification : « indisponible » ou « reçue », journal sans contenu saisi", async () => {
  const sansSel = monde();
  const g = creerGestionnaire({ base: () => ({ rpc: async (n) => (n === "essai_config" ? { data: { ouvert: true, delai_jours: 2, cle_site: "0x4AAAAAAAsite", turnstile: true }, error: null } : n === "essai_turnstile" ? { data: "0x4AAAAAAAsecret", error: null } : { data: null, error: null }) }), env: { origines: OUTIL, sel: "" }, fetch: async () => ({ json: async () => ({ success: true, hostname: "outil.example", action: "demande-essai" }) }), journal: { error: (...a) => sansSel.appels.journal.push(a.join(" ")) } });
  assert.equal((await json(await poster(g, demande()))).corps.erreur, "indisponible");
  const panne = monde({ pannes: { deposer_demande_essai: { code: "23514", message: "new row violates check constraint, Failing row contains (Personne Fictive, prospect@example.invalid)" } } });
  assert.deepEqual((await json(await poster(panne.gerer, demande()))).corps, { erreur: "indisponible" });
  const notif = monde({ pannes: { organisation_editrice: { code: "42883", message: "x" } } });
  assert.deepEqual((await json(await poster(notif.gerer, demande()))).corps, { ok: true }, "une notification ratée ne fait pas perdre la demande");
  assert.equal(notif.lignes.length, 1);
  for (const j of [...sansSel.appels.journal, ...panne.appels.journal, ...notif.appels.journal]) for (const v of ["Fictive", "prospect", "+66", "203.0.113", "Bonjour"]) assert.ok(!j.includes(v), `${v} dans « ${j} »`);
});

test("calc : activités = modèles métier de l'outil et « autre », origines lues, réponses du dépôt, configuration publique, textes de la notification", () => {
  assert.deepEqual(ACTIVITES, [...MODELES.map((m) => m.id), "autre"]);
  assert.deepEqual(lireOrigines("https://a.example, https://a.example/ ,http://b.example,https://c.example/chemin"), ["https://a.example"]);
  for (const r of ["ecrite", "deja_recue", "quota_email"]) assert.deepEqual(reponseDepot(r).corps, { ok: true }, r);
  assert.equal(reponseDepot("quota_ip").status, 429);
  assert.equal(reponseDepot("plafond").corps.erreur, "plafond");
  assert.equal(reponseDepot("fermee").corps.erreur, "fermee");
  assert.equal(reponseDepot("autre").corps.erreur, "indisponible");
  assert.deepEqual(configPublique(null), { pret: false, delai_jours: 2, cle_site: null });
  assert.deepEqual(configPublique({ ouvert: true, turnstile: true, cle_site: "k", delai_jours: 99 }), { pret: true, delai_jours: 2, cle_site: "k" });
  for (const l of ["fr", "en"]) {
    const t = texteNotification(l);
    assert.ok(t.titre && t.corps && t.titre_push && t.corps_push, l);
  }
  const lu = lireDemande(JSON.stringify(demande({ email: "  Prospect@Example.INVALID ", message: "" })));
  assert.equal(lu.demande.email, "prospect@example.invalid");
  assert.equal(lu.demande.message, null);
  assert.equal(lu.piege, false);
});

test("aucun console.log ni journal d'une valeur saisie dans la fonction", () => {
  for (const f of ["calc.js", "serveur.js", "index.ts"]) {
    const s = fs.readFileSync(new URL(`../supabase/functions/demande-essai/${f}`, import.meta.url), "utf8");
    assert.ok(!/console\.log/.test(s), f);
    for (const appel of s.match(/journal\.(error|warn|log)\([^;]*\)/g) || []) assert.ok(!/demande|lu\.|ip\b|email|corps\b/.test(appel.replace(/^journal\.\w+\("[^"]*"/, "")), `${f} : ${appel}`);
  }
});
