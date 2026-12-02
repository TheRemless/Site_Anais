// Lot L8 (migration 162) : les options payantes deviennent des verrous. Modules à option, verrou des fonctions edge, garde de l'Assistant.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const racine = path.join(__dirname, "..");
const lireFn = (f) => fs.readFileSync(path.join(racine, "supabase/functions", f), "utf8");

test("modules à option : fermés sans l'option, dans toutes les façons de travailler, quels que soient les réglages", async () => {
  const M = await import("../src/gestion/js/modules.mjs");
  assert.deepEqual([...M.OPTIONS].sort(), ["ameliorations", "assistant", "banque", "whatsapp"]);
  for (const fonctionnement of M.FONCTIONNEMENTS) {
    const reglages = { fonctionnement, modules: { whatsapp: true, assistant: true, ameliorations: true } };
    for (const id of ["whatsapp", "assistant", "ameliorations"]) {
      assert.equal(M.moduleAllume(id, { reglages, options: [] }), false, `${id} fermé sans option (${fonctionnement})`);
      assert.equal(M.moduleAllume(id, { reglages }), false, `${id} fermé quand les options ne sont pas lues (${fonctionnement})`);
    }
    assert.equal(M.moduleAllume("whatsapp", { reglages, options: ["whatsapp"] }), true);
    assert.equal(M.moduleAllume("assistant", { reglages, options: ["assistant"] }), true);
    // Les améliorations demandent l'Assistant (ce sont des cartes de l'Assistant).
    assert.equal(M.moduleAllume("ameliorations", { reglages, options: ["ameliorations"] }), false);
    assert.equal(M.moduleAllume("ameliorations", { reglages, options: ["ameliorations", "assistant"] }), true);
  }
});

test("modules à option : jamais proposés dans « Écrans », écrans et adresses rattachés", async () => {
  const M = await import("../src/gestion/js/modules.mjs");
  const ids = M.modulesReglables({ reglages: { fonctionnement: "excursions" }, options: ["whatsapp", "assistant", "ameliorations"] }).map((m) => m.id);
  assert.ok(!ids.includes("whatsapp") && !ids.includes("assistant") && !ids.includes("ameliorations"));
  assert.equal(M.moduleDeLEcran("whatsapp").id, "whatsapp");
  assert.equal(M.moduleDeLEcran("agent").id, "assistant");
  assert.equal(M.moduleDeLEcran("temps-trajets").id, "assistant");
  assert.equal(M.moduleDeLAdresse("#/assistant?entite=x").id, "assistant");
  assert.equal(M.moduleDeLAdresse("#/memoire").id, "assistant", "mémoire de l'assistant (migration 186)");
  assert.equal(M.moduleDeLAdresse("#/reglages"), null);
  // Les modules sans option ne changent pas : une liste d'options absente ne les ferme pas.
  assert.equal(M.moduleAllume("catalogue", { reglages: { fonctionnement: "sur_mesure" } }), true);
});

test("G2 : aucun slug ni uuid en dur dans modules.mjs", () => {
  const src = fs.readFileSync(path.join(racine, "src/gestion/js/modules.mjs"), "utf8");
  assert.doesNotMatch(src, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  // Règle G2 (PR 379) : aucun slug comparé, filtré ni listé (« taxi » de FONCTIONNEMENTS est une façon de travailler, pas un slug).
  assert.doesNotMatch(src, /\bslug\b/);
  assert.doesNotMatch(src, /\bMARQUES\b/);
});

test("agentActif et assistantActif suivent l'option posée, réglages gardés", async () => {
  const A = await import("../src/gestion/js/agent-calc.mjs");
  const B = await import("../src/gestion/js/assistant-calc.mjs");
  const regl = { agent_ia: true, assistant_ia: true };
  try {
    A.reglerOptionAssistant(() => false);
    assert.equal(A.agentActif(regl), false);
    assert.equal(B.assistantActif(regl), false);
    assert.equal(regl.agent_ia, true, "le réglage n'est pas touché");
    A.reglerOptionAssistant(() => true);
    assert.equal(A.agentActif(regl), true);
    assert.equal(B.assistantActif(regl), true);
  } finally {
    A.reglerOptionAssistant(null);
  }
  assert.equal(A.agentActif(regl), true, "sans fournisseur : comme avant le lot");
});

// Client Supabase factice : rpc et from, réponses fixées par test.
function client({ rpc = {}, tables = {} } = {}) {
  const appels = [];
  return {
    appels,
    rpc: async (nom, args) => (appels.push(["rpc", nom, args]), typeof rpc[nom] === "function" ? rpc[nom](args) : rpc[nom] || { data: null, error: { code: "PGRST202" } }),
    from: (t) => {
      const q = { filtres: [] };
      const chaine = { select: () => chaine, eq: (c, v) => (q.filtres.push([c, v]), chaine), maybeSingle: async () => (appels.push(["from", t, q.filtres]), tables[t] ? tables[t](q.filtres) : { data: null, error: null }) };
      return chaine;
    },
  };
}

test("verrou edge : refus stable sans l'option, base en échec jamais ouverte, repli sans la migration 162", async () => {
  const O = await import("../supabase/functions/_socle/options.js");
  const ORG = "o1";
  const ent = { entites: () => ({ data: { organisation_id: ORG }, error: null }) };
  let r = await O.verifierOptions(client({ rpc: { option_active: { data: false, error: null } }, tables: ent }), { entiteId: "e1" }, ["assistant"]);
  assert.deepEqual(r, { ok: false, statut: 403, corps: { erreur: "option_inactive", option: "assistant" } });
  r = await O.verifierOptions(client({ rpc: { option_active: { data: true, error: null } }, tables: ent }), { entiteId: "e1" }, ["assistant"]);
  assert.deepEqual(r, { ok: true, organisation: ORG });
  // Deux options : la première absente est celle dite.
  r = await O.verifierOptions(client({ rpc: { option_active: ({ p_option }) => ({ data: p_option === "assistant", error: null }) }, tables: ent }), { entiteId: "e1" }, ["assistant", "ameliorations"]);
  assert.equal(r.corps.option, "ameliorations");
  // Entreprise illisible avec la session : fermée, sans dire si elle existe.
  r = await O.verifierOptions(client({ rpc: { option_active: { data: true, error: null } } }), { entiteId: "e-autre" }, ["whatsapp"]);
  assert.equal(r.statut, 403);
  // Lecture en échec : « base », jamais ouvert.
  r = await O.verifierOptions(client({ rpc: { option_active: { data: null, error: { code: "57014", message: "délai" } } }, tables: ent }), { entiteId: "e1" }, ["whatsapp"]);
  assert.deepEqual(r, { ok: false, statut: 500, corps: { erreur: "base" } });
  // Sans la 162 (pas encore passée ou retirée par son retour) : comme avant le lot, rien n'est fermé, et aucune table n'est lue (G7).
  const repli = client({ tables: ent });
  assert.equal((await O.verifierOptions(repli, { entiteId: "e1" }, ["whatsapp"])).ok, true);
  assert.ok(!repli.appels.some(([t, n]) => t === "from" && n === "organisations"));
  // Option inconnue : fermée sans appel.
  const c = client();
  assert.deepEqual(await O.lireOption(c, ORG, "autre"), { ok: true, active: false });
  assert.equal(c.appels.length, 0);
});

test("verrou edge : cache par instance, une lecture en échec n'est pas gardée", async () => {
  const O = await import("../supabase/functions/_socle/options.js");
  let n = 0;
  let t = 0;
  let echec = true;
  const lire = O.cacheOption(async () => (n++, echec ? { ok: false } : { ok: true, active: true }), { duree: 1000, maintenant: () => t });
  assert.equal((await lire("o", "whatsapp")).ok, false);
  echec = false;
  await lire("o", "whatsapp");
  await lire("o", "whatsapp");
  assert.equal(n, 2);
  t = 1500;
  await lire("o", "whatsapp");
  assert.equal(n, 3);
  // Webhook (R-L8-02) : « inactive » n'est jamais gardée, une option réactivée vaut dès l'appel suivant.
  let actif = false;
  let m = 0;
  const webhook = O.cacheOption(async () => (m++, { ok: true, active: actif }), { duree: 30000, maintenant: () => 0, garder: (r) => r.active === true });
  assert.equal((await webhook("o", "whatsapp")).active, false);
  actif = true;
  assert.equal((await webhook("o", "whatsapp")).active, true, "réactivée : lue tout de suite");
  await webhook("o", "whatsapp");
  assert.equal(m, 2, "« active » est gardée");
});

test("rappels (R-L8-01) : le filtre de l'option passe avant la coupe à 30", () => {
  const src = lireFn("rappels/index.ts");
  assert.match(src, /\.limit\(300\);/);
  assert.match(src, /if \(suivies\.length >= 30\) break;/);
  assert.match(src, /for \(const l of suivies\) \{/);
});

test("verrou edge : posé dans chaque fonction qui sert une option, avant le fournisseur d'IA et Telnyx", () => {
  const avant = (src, verrou, apres, nom) => {
    const i = src.indexOf(verrou);
    assert.ok(i > 0, `${nom} : verrou présent`);
    for (const a of [].concat(apres)) {
      const j = src.indexOf(a);
      assert.ok(j < 0 || i < j, `${nom} : verrou avant « ${a} »`);
    }
  };
  avant(lireFn("agent/index.ts"), 'verifierOptions(sb, { entiteId }, ["assistant"])', ["chercher_agent", "arreter_agent_reponse", "assistant_journal", "ANTHROPIC_API_KEY"], "agent");
  avant(lireFn("assistant/index.ts"), 'verifierOptions(sb, { entiteId }, ["assistant"])', ["assistant_journal", "new Anthropic"], "assistant");
  avant(lireFn("ameliorations/index.ts"), '["assistant", "ameliorations"]', ["agent_cartes", "api.github.com"], "ameliorations");
  avant(lireFn("whatsapp-preparer/index.ts"), '["whatsapp", "assistant"]', ["whatsapp_conversations", "preparerALaDemande(admin"], "whatsapp-preparer");
  const envoi = lireFn("whatsapp-envoi/index.ts");
  assert.equal((envoi.match(/await verrouWhatsApp\(sb, qui\.user\.id\)/g) || []).length, 3, "whatsapp-envoi : texte, voucher et pièce");
  avant(envoi, "await verrouWhatsApp(sb, qui.user.id)", ["whatsapp_conversations"], "whatsapp-envoi");
  const webhook = lireFn("whatsapp/index.ts");
  avant(webhook, 'optionLue(org, "whatsapp").catch', ['from("whatsapp_evenements").upsert'], "webhook");
  assert.match(webhook, /garder: \(r: \{ active\?: boolean \}\) => r\.active === true/, "le webhook ne garde que « active »");
  assert.match(webhook, /console\.error\("whatsapp : option inactive, événements ignorés sans contenu :", ignores, "organisation", org, "type", String\(ev\.type/, "erreur visible, organisation et type, sans contenu (R390-08)");
  avant(webhook, 'const option = await optionLue(org, "whatsapp");', ["traiterEnAttente(cron, null, org)"], "reprise");
  assert.match(lireFn("whatsapp/reponse.ts"), /export async function iaOuverte[\s\S]{0,200}lireOption\(db, conv\.organisation_id, "assistant"\)/);
  assert.match(lireFn("agent/apprendre-whatsapp.js"), /async function agentsOuverts[\s\S]{0,200}lireOption\(db, conv\.organisation_id, "assistant"\)/);
  assert.match(lireFn("rappels/index.ts"), /optionDe\(org, "ameliorations"\)/);
});

// Client Supabase factice pour store-supabase : toute requête rend une liste vide, sauf organisations ; chaque table et fonction lue est notée.
function clientStore(options) {
  const lus = [];
  const rpcs = [];
  const chaine = (t) => {
    const resultat = () => (t === "organisations" ? { data: [{ id: "o1", nom: "Agence", fuseau: "UTC", langue: "fr", statut: "actif", options, created_at: "2026-11-29" }], error: null } : { data: [], error: null, count: 0 });
    const p = new Proxy(function () {}, {
      get: (_, k) => (k === "then" ? (ok, ko) => Promise.resolve(resultat()).then(ok, ko) : () => p),
      apply: () => p,
    });
    return p;
  };
  const sb = {
    from: (t) => (lus.push(t), chaine(t)),
    rpc: async (n) => (rpcs.push(n), { data: n === "toutes_permissions" ? ["whatsapp.lire"] : null, error: null }),
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: async () => {},
    functions: { invoke: async (n) => (rpcs.push(`fn:${n}`), { data: {}, error: null }) },
  };
  return { sb, lus, rpcs };
}

test("magasin Supabase : sans l'option, aucune requête vers WhatsApp, la pastille, les améliorations ni la fonction assistant", async () => {
  const { creer } = await import("../src/gestion/js/store-supabase.mjs");
  const sans = clientStore([]);
  const store = creer({}, { client: sans.sb });
  const out = await store.charger();
  assert.equal(out.whatsapp_disponible, false);
  assert.deepEqual(sans.lus.filter((t) => t.startsWith("whatsapp_")), [], "aucune table WhatsApp lue au chargement");
  assert.ok(!sans.rpcs.includes("toutes_permissions"), "pas même le catalogue des droits WhatsApp");
  assert.equal((await store.chargerWhatsApp()).whatsapp_disponible, false);
  assert.deepEqual(await store.agentReponsesNonVues(), []);
  assert.deepEqual(await store.ameliorations("e1"), []);
  assert.deepEqual(await store.memoireLister("e1"), []);
  await assert.rejects(store.memoireAjouter("e1", "Toujours confirmer"), /option_inactive/);
  assert.deepEqual(await store.assistant({ usage: "lire" }), { erreur: "option_inactive", option: "assistant" });
  assert.deepEqual(sans.lus.filter((t) => t.startsWith("whatsapp_") || t.startsWith("agent_") || t === "ameliorations"), []);
  assert.ok(!sans.rpcs.includes("fn:assistant"));
  // Avec les options : tout repart comme avant le lot.
  const avec = clientStore(["whatsapp", "assistant", "ameliorations"]);
  const s2 = creer({}, { client: avec.sb });
  const out2 = await s2.charger();
  assert.equal(out2.whatsapp_disponible, true);
  // Lot L10 : plus les entreprises du numéro (whatsapp_compte_entites).
  assert.deepEqual([...new Set(avec.lus.filter((t) => t.startsWith("whatsapp_")))].sort(), ["whatsapp_compte_entites", "whatsapp_comptes", "whatsapp_conversations", "whatsapp_propositions", "whatsapp_reglages"]);
  await s2.agentReponsesNonVues();
  await s2.ameliorations("e1");
  assert.ok(avec.lus.includes("agent_reponses_non_vues") && avec.lus.includes("ameliorations"));
});
