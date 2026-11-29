// R378-10 (relecture de la PR 378) : les fonctions publiques demande-site et bandeau-site exécutées pour de vrai, avec une base factice.
// Le gestionnaire (serveur.js) est celui que Deno sert : CORS, pré-vol, méthode, origine, Turnstile (Vault, nom d'hôte), écriture, repli de la fenêtre
// de déploiement (fonction SQL absente, colonne page_privee absente), notification dans la langue de chaque personne.
import { test } from "node:test";
import assert from "node:assert/strict";
import { creerGestionnaire } from "../supabase/functions/demande-site/serveur.js";
import { creerBandeau } from "../supabase/functions/bandeau-site/serveur.js";

const ZWALD = "00000000-0000-0000-0000-00000000a000";
const AGENCE = "11111111-1111-1111-1111-111111111111";
const SITE_ZWALD = {
  id: "s-zwald", organisation_id: ZWALD, origines: ["https://secrettravelandtour.com", "https://www.secrettravelandtour.com"], marques: ["secret", "taxi"],
  pages_privees: [{ origines: ["https://zwaldtravelplanner.com", "https://www.zwaldtravelplanner.com"], chemin: "/carnet/", marques: ["secret"], libelle: "Carnet ZTP" }],
  turnstile_obligatoire: false, turnstile: false,
};
const SITE_AGENCE = { id: "22222222-2222-2222-2222-222222222222", organisation_id: AGENCE, origines: ["https://agence-test.example"], marques: ["agence"], pages_privees: [], turnstile_obligatoire: false, turnstile: false };

// Base factice : les tables en mémoire, les appels de supabase-js utilisés par les deux fonctions (select, eq, gte, lte, in, or, limit, maybeSingle, single,
// insert, delete, rpc). `pannes` : une erreur à rendre pour une table ou une RPC donnée.
function baseFactice({ sites = [SITE_ZWALD, SITE_AGENCE], cle = null, pannes = {} } = {}) {
  const t = {
    organisations: [{ id: ZWALD, fuseau: "Asia/Bangkok" }, { id: AGENCE, fuseau: "Europe/Lisbon" }],
    entites: [
      { id: "e-ztp", nom: "ZTP", slug: "ztp", organisation_id: ZWALD, publie_site: false },
      { id: "e-secret", nom: "Secret Travel & Tour", slug: "secret", organisation_id: ZWALD, publie_site: true },
      { id: "e-taxi", nom: "VIP Taxi Lanta", slug: "taxi", organisation_id: ZWALD, publie_site: true },
      { id: "e-agence", nom: "Agence Test", slug: "agence", organisation_id: AGENCE, publie_site: true },
    ],
    demandes_site: [],
    profils: [
      { user_id: "u-anais", actif: true, super_admin: true, langue: "fr", organisation_id: ZWALD },
      { user_id: "u-en", actif: true, super_admin: true, langue: "en", organisation_id: ZWALD },
      { user_id: "u-marc", actif: true, super_admin: true, langue: "en", organisation_id: AGENCE },
    ],
    membres: [],
    roles: [],
    abonnements_push: [
      { id: "a1", user_id: "u-anais", endpoint: "https://push.example/1", p256dh: "k", auth: "a" },
      { id: "a2", user_id: "u-en", endpoint: "https://push.example/2", p256dh: "k", auth: "a" },
      { id: "a3", user_id: "u-marc", endpoint: "https://push.example/3", p256dh: "k", auth: "a" },
    ],
    bandeaux_site: [
      { id: "b1", entite_id: "e-secret", marques: ["secret"], type: "info", texte: "Zwald", lien: "aucun", cible: "tout", sections: [], produits: [], debut: "2026-01-01T00:00:00Z", fin: null, actif: true },
      { id: "b2", entite_id: "e-agence", marques: ["agence"], type: "info", texte: "Agence", lien: "aucun", cible: "tout", sections: [], produits: [], debut: "2026-01-01T00:00:00Z", fin: null, actif: true },
    ],
  };
  const appels = { rpc: [], insert: [] };
  const rpc = async (nom, p) => {
    appels.rpc.push(nom);
    if (pannes[nom]) return { data: null, error: pannes[nom] };
    if (nom === "site_de_l_origine") return { data: sites.filter((s) => s.origines.includes(p.p_origine) || s.pages_privees.some((x) => x.origines.includes(p.p_origine))), error: null };
    if (nom === "site_par_id") return { data: sites.filter((s) => s.id === p.p_site), error: null };
    if (nom === "site_turnstile") return { data: cle, error: null };
    throw new Error(`rpc inconnue ${nom}`);
  };
  const from = (table) => {
    const filtres = [];
    let opts = {};
    let mode = "select";
    let ligne = null;
    let unique = false;
    const q = {
      select(_c, o = {}) { if (mode !== "insert") mode = "select"; opts = o; return q; },
      eq(c, v) { filtres.push((r) => r[c] === v); return q; },
      gte() { return q; },
      lte() { return q; },
      or() { return q; },
      limit() { return q; },
      in(c, vs) { filtres.push((r) => vs.includes(r[c])); return q; },
      insert(l) { mode = "insert"; ligne = l; return q; },
      delete() { mode = "delete"; return q; },
      maybeSingle() { unique = true; return q; },
      single() { unique = true; return q; },
      then(ok, ko) { return Promise.resolve(executer()).then(ok, ko); },
    };
    const executer = () => {
      if (pannes[table]) return { data: null, error: pannes[table], count: null };
      if (mode === "insert") {
        appels.insert.push(ligne);
        const panne = pannes[`${table}.insert`];
        if (panne && panne.si(ligne)) return { data: null, error: panne.erreur };
        const r = { id: `d${t[table].length + 1}`, ...ligne };
        t[table].push(r);
        return { data: r, error: null };
      }
      const rows = (t[table] || []).filter((r) => filtres.every((f) => f(r)));
      if (mode === "delete") { t[table] = t[table].filter((r) => !rows.includes(r)); return { data: null, error: null }; }
      if (opts.head) return { count: rows.length, error: null };
      return { data: unique ? rows[0] || null : rows, error: null };
    };
    return q;
  };
  return { db: { rpc, from }, t, appels };
}

const silencieux = { error() {}, warn() {}, log() {} };
const pousses = [];
const preparer = (o = {}) => {
  const b = baseFactice(o);
  pousses.length = 0;
  const gerer = creerGestionnaire({ base: () => b.db, env: o.env || {}, fetch: o.fetch, journal: silencieux, envoyerPush: async (abo, charge) => pousses.push({ endpoint: abo.endpoint, ...JSON.parse(charge) }) });
  return { ...b, gerer };
};
const requete = (methode, origine, corps, entetes = {}) =>
  new Request("https://fn.example/functions/v1/demande-site", { method: methode, headers: { ...(origine ? { Origin: origine } : {}), "Content-Type": "text/plain;charset=UTF-8", "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 250)}`, ...entetes }, ...(corps ? { body: JSON.stringify(corps) } : {}) });
const DATE = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

test("serveur demande-site : pré-vol, méthode, origine illisible ou inconnue, sans lecture inutile", async () => {
  const { gerer, appels } = preparer();
  const ok = await gerer(requete("OPTIONS", "https://secrettravelandtour.com"));
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://secrettravelandtour.com");
  assert.equal(ok.headers.get("vary"), "Origin");
  const non = await gerer(requete("OPTIONS", "https://inconnu.example"));
  assert.equal(non.status, 403);
  assert.equal(non.headers.get("access-control-allow-origin"), null, "aucun en-tête CORS pour une origine refusée");
  const avant = appels.rpc.length;
  assert.equal((await gerer(requete("GET", "https://secrettravelandtour.com"))).status, 405);
  assert.equal((await gerer(requete("POST", "javascript:alert(1)", { brand: "secret", product_id: "x" }))).status, 403);
  assert.equal((await gerer(requete("POST", null, { brand: "secret", product_id: "x" }))).status, 403);
  assert.equal(appels.rpc.length, avant, "méthode refusée et origine illisible : aucune lecture en base (R378-07)");
  assert.equal((await gerer(requete("POST", "http://localhost:8080", { brand: "secret", product_id: "x" }))).status, 403, "localhost sans repli : refusé");
});

test("serveur demande-site : Zwald (Secret, Taxi, carnet ZTP) comme master, Agence Test chez elle seulement, notifications par langue", async () => {
  const { gerer, t } = preparer();
  const r1 = await gerer(requete("POST", "https://secrettravelandtour.com", { brand: "secret", product_id: "4-islands", product: "4 Islands", date: DATE, adults: 2, page_url: "https://secrettravelandtour.com/tours/4-islands/" }));
  assert.equal(r1.status, 202);
  assert.equal(t.demandes_site.at(-1).entite_id, "e-secret");
  assert.equal(t.demandes_site.at(-1).page_privee, null);
  const fr = pousses.find((p) => p.endpoint.endsWith("/1"));
  const en = pousses.find((p) => p.endpoint.endsWith("/2"));
  assert.equal(fr.titre, "Nouvelle demande Secret Travel & Tour");
  assert.match(fr.corps, /2 adultes/);
  assert.equal(en.titre, "New request Secret Travel & Tour");
  assert.match(en.corps, /2 adults/);
  assert.ok(!pousses.some((p) => p.endpoint.endsWith("/3")), "l'administrateur d'Agence Test ne reçoit rien de Zwald");
  assert.equal((await gerer(requete("POST", "https://www.secrettravelandtour.com", { brand: "taxi", product_id: "krabi-airport-koh-lanta" }))).status, 202);
  assert.equal(t.demandes_site.at(-1).entite_id, "e-taxi");
  const r3 = await gerer(requete("POST", "https://zwaldtravelplanner.com", { brand: "secret", product_id: "pig-island-groupe", page_url: "https://zwaldtravelplanner.com/carnet/koh-samui-excursions-bateau-xc8do3/", message: "https://zwaldtravelplanner.com/carnet/koh-samui-excursions-bateau-xc8do3/" }));
  assert.equal(r3.status, 202);
  const c = t.demandes_site.at(-1);
  assert.equal(c.page_privee, "Carnet ZTP");
  assert.ok(!JSON.stringify(c).includes("xc8do3"), "code d'accès effacé");
  assert.match(pousses.at(-1).corps, /^Carnet ZTP, /);
  const r4 = await gerer(requete("POST", "https://zwaldtravelplanner.com", { brand: "taxi", product_id: "x", page_url: "https://zwaldtravelplanner.com/carnet/koh-samui-xc8do3/" }));
  assert.equal(r4.status, 400);
  assert.equal(r4.headers.get("access-control-allow-origin"), "https://zwaldtravelplanner.com");
  assert.equal((await gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "city" }))).status, 202);
  assert.equal(t.demandes_site.at(-1).entite_id, "e-agence");
  assert.equal(pousses.at(-1).endpoint, "https://push.example/3");
  assert.equal((await gerer(requete("POST", "https://agence-test.example", { brand: "secret", product_id: "x" }))).status, 400, "Agence Test n'écrit jamais chez Zwald");
  assert.equal((await gerer(requete("POST", "https://secrettravelandtour.com", { brand: "agence", product_id: "x" }))).status, 400, "ni Zwald chez Agence Test");
});

test("serveur demande-site : Turnstile par site (Vault, obligatoire, nom d'hôte, jeton qui passe la limite d'organisation)", async () => {
  const cloudflare = (hostname, success = true) => async () => ({ json: async () => ({ success, hostname }) });
  const avecCle = { ...SITE_AGENCE, turnstile: true, turnstile_obligatoire: true };
  let p = preparer({ sites: [SITE_ZWALD, { ...SITE_AGENCE, turnstile_obligatoire: true }] });
  assert.equal((await p.gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x" }))).status, 403, "obligatoire sans clé : refus (R378-05)");
  p = preparer({ sites: [SITE_ZWALD, avecCle], cle: "0x4AAAAAAAtest", fetch: cloudflare("agence-test.example") });
  assert.equal((await p.gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x" }))).status, 403, "sans jeton");
  assert.equal((await p.gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x", turnstile_token: "jeton" }))).status, 202, "jeton valide");
  p = preparer({ sites: [SITE_ZWALD, avecCle], cle: "0x4AAAAAAAtest", fetch: cloudflare("autre.example") });
  assert.equal((await p.gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x", turnstile_token: "jeton" }))).status, 403, "jeton d'un autre nom d'hôte (R378-06)");
  // 300 demandes dans l'heure : sans jeton refus (429), avec jeton valide la demande passe (R378-03).
  const pleine = preparer({ sites: [SITE_ZWALD, { ...avecCle, turnstile_obligatoire: false }], cle: "0x4AAAAAAAtest", fetch: cloudflare("agence-test.example") });
  for (let i = 0; i < 300; i++) pleine.t.demandes_site.push({ id: `x${i}`, entite_id: "e-agence" });
  assert.equal((await pleine.gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x" }))).status, 429);
  assert.equal((await pleine.gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x", turnstile_token: "jeton" }))).status, 202);
  // Zwald sans clé : rien ne change, comme master.
  assert.equal((await pleine.gerer(requete("POST", "https://secrettravelandtour.com", { brand: "secret", product_id: "x" }))).status, 202);
  // Clé illisible dans Vault et vérification facultative : la vraie demande n'est pas perdue.
  const panneCle = preparer({ sites: [SITE_ZWALD, { ...avecCle, turnstile_obligatoire: false }], pannes: { site_turnstile: { message: "panne" } } });
  assert.equal((await panneCle.gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x", turnstile_token: "jeton" }))).status, 202);
});

test("serveur demande-site : fenêtre de déploiement, fonction neuve avant la migration 159 (R378-02, R378-10)", async () => {
  const absente = { code: "PGRST202", message: "Could not find the function public.site_de_l_origine(p_origine) in the schema cache" };
  const colonne = { si: (l) => "page_privee" in l, erreur: { code: "PGRST204", message: "Could not find the 'page_privee' column of 'demandes_site' in the schema cache" } };
  const { gerer, t } = preparer({ pannes: { site_de_l_origine: absente, "demandes_site.insert": colonne } });
  // Aucun secret posé : le chemin de master (Zwald, site Secret, carnet et ses règles).
  assert.equal((await gerer(requete("POST", "https://secrettravelandtour.com", { brand: "secret", product_id: "4-islands" }))).status, 202);
  assert.equal(t.demandes_site.at(-1).entite_id, "e-secret");
  assert.equal("page_privee" in t.demandes_site.at(-1), false, "écrite sans la colonne qui n'existe pas encore");
  assert.equal((await gerer(requete("POST", "https://zwaldtravelplanner.com", { brand: "secret", product_id: "x", page_url: "https://zwaldtravelplanner.com/carnet/koh-samui-abc123/" }))).status, 202);
  assert.equal(t.demandes_site.at(-1).page_url, "https://zwaldtravelplanner.com/carnet/koh-samui/", "code effacé comme master");
  assert.equal((await gerer(requete("POST", "https://zwaldtravelplanner.com", { brand: "taxi", product_id: "x", page_url: "https://zwaldtravelplanner.com/carnet/koh-samui-abc123/" }))).status, 400, "taxi refusé depuis le carnet, comme master");
  assert.equal((await gerer(requete("POST", "http://localhost:8080", { brand: "taxi", product_id: "x" }))).status, 202, "localhost vers Zwald, comme master");
  assert.equal((await gerer(requete("POST", "https://agence-test.example", { brand: "agence", product_id: "x" }))).status, 403, "un autre site attend la migration");
  // Une autre panne de lecture n'ouvre jamais le chemin de master.
  const panne = preparer({ pannes: { site_de_l_origine: { code: "57014", message: "timeout" } } });
  assert.equal((await panne.gerer(requete("POST", "https://secrettravelandtour.com", { brand: "secret", product_id: "x" }))).status, 403);
});

test("serveur bandeau-site : par ?site=, par origine, repli et chemin de master, jamais les bandeaux d'une autre organisation", async () => {
  const lire = async (o, url = "https://fn.example/functions/v1/bandeau-site", origine = null) => {
    const b = baseFactice(o);
    const gerer = creerBandeau({ base: () => b.db, env: o.env || {}, journal: silencieux });
    const r = await gerer(new Request(url, { headers: origine ? { Origin: origine } : {} }));
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    assert.equal(r.headers.get("vary"), "Origin");
    return (await r.json()).banners.map((x) => x.text);
  };
  assert.deepEqual(await lire({}, "https://fn.example/functions/v1/bandeau-site?site=22222222-2222-2222-2222-222222222222"), ["Agence"]);
  assert.deepEqual(await lire({}, undefined, "https://secrettravelandtour.com"), ["Zwald"]);
  assert.deepEqual(await lire({}, undefined, "https://zwaldtravelplanner.com"), ["Zwald"]);
  assert.deepEqual(await lire({}, undefined, "https://agence-test.example"), ["Agence"]);
  assert.deepEqual(await lire({}), [], "sans site ni secret : rien");
  assert.deepEqual(await lire({ env: { organisation: ZWALD } }), ["Zwald"], "repli SITE_ORGANISATION");
  assert.deepEqual(await lire({ pannes: { site_de_l_origine: { code: "PGRST202", message: "Could not find the function" } } }, undefined, "https://secrettravelandtour.com"), ["Zwald"], "avant la 159 : master");
  assert.deepEqual(await lire({}, "https://fn.example/functions/v1/bandeau-site?site=11111111-0000-0000-0000-000000000000"), [], "identifiant inconnu : rien, pas de repli");
});
