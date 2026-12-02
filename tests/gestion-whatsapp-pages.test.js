// Boîte WhatsApp de plus de 500 conversations et tri stable des listes lues par pages (02.12.2026, rapport de performance de la base).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boiteComplete, PAGE_CONVERSATIONS } from "../src/gestion/js/whatsapp-pages.mjs";
import { creer } from "../src/gestion/js/store-supabase.mjs";

const T0 = Date.parse("2026-12-01T00:00:00Z");
const iso = (ms) => new Date(T0 + ms).toISOString();
const MIN = 60_000;
// Une base de conversations : la plus récente d'abord.
function base(n) {
  const lignes = Array.from({ length: n }, (_, i) => ({ id: `c${String(i).padStart(5, "0")}`, nom: `Contact ${i}`, dernier_message_le: iso(-i * MIN), updated_at: iso(-i * MIN) }));
  const tri = () => [...lignes].sort((a, b) => Date.parse(b.dernier_message_le) - Date.parse(a.dernier_message_le) || (a.id < b.id ? -1 : 1));
  const b = {
    lignes,
    lectures: [],
    lirePage: async (debut) => (b.lectures.push(`page ${debut}`), structuredClone(tri().slice(debut, debut + PAGE_CONVERSATIONS))),
    lireChangees: async (depuis) => (b.lectures.push("changees"), structuredClone(lignes.filter((x) => Date.parse(x.updated_at) >= Date.parse(depuis)))),
    lireIdentifiants: async () => (b.lectures.push("identifiants"), lignes.map((x) => x.id)),
  };
  return b;
}
const attendre = () => new Promise((r) => setTimeout(r, 5));
async function lire(boite, b) {
  const complement = boite.complement();
  return boite.completer(await b.lirePage(0), await complement);
}

test("moins de 500 conversations : une seule lecture, rien d'autre ne part", async () => {
  const b = base(243);
  const boite = boiteComplete({ ...b });
  for (let i = 0; i < 3; i++) assert.equal((await lire(boite, b)).length, 243);
  await attendre();
  assert.deepEqual(b.lectures, ["page 0", "page 0", "page 0"]);
  assert.equal(boite.complete(), false);
});

test("1 240 conversations : la première page tout de suite, puis toutes, dans l'ordre et sans doublon, avec un seul signal", async () => {
  const b = base(1240);
  let signaux = 0;
  const boite = boiteComplete({ ...b, surComplet: () => signaux++ });
  assert.equal((await lire(boite, b)).length, 500, "l'écran n'attend pas les pages suivantes");
  await attendre();
  assert.equal(signaux, 1);
  const tout = await lire(boite, b);
  assert.equal(tout.length, 1240);
  assert.equal(new Set(tout.map((c) => c.id)).size, 1240);
  assert.deepEqual(tout.map((c) => c.id), b.lignes.map((c) => c.id));
  await attendre();
  assert.equal(signaux, 1, "pas de boucle de relectures");
  b.lectures.length = 0;
  await lire(boite, b);
  await attendre();
  assert.deepEqual(b.lectures.sort(), ["changees", "identifiants", "page 0"], "à chaque message : la première page, ce qui a changé et les identifiants lisibles, jamais toute la boîte");
});

test("une ancienne classée, archivée ou attribuée par une autre personne se met à jour ; une ancienne qui écrit remonte en tête", async () => {
  const b = base(900);
  const boite = boiteComplete({ ...b });
  await lire(boite, b);
  await attendre();
  await lire(boite, b);
  Object.assign(b.lignes[800], { type_contact: "partenaire", updated_at: iso(5 * MIN) });
  assert.equal((await lire(boite, b)).find((c) => c.id === "c00800").type_contact, "partenaire");
  Object.assign(b.lignes[850], { dernier_message_le: iso(10 * MIN), updated_at: iso(10 * MIN), non_lus: 1 });
  const tout = await lire(boite, b);
  assert.equal(tout[0].id, "c00850");
  assert.equal(tout.length, 900);
});

test("une panne pendant les pages suivantes ne casse rien : la première page reste, la lecture suivante réessaie ; la déconnexion oublie tout", async () => {
  const b = base(700);
  let panne = true;
  const avertir = console.warn;
  console.warn = () => {};
  try {
    const boite = boiteComplete({ ...b, lirePage: async (d) => { if (panne && d) throw new Error("réseau"); return b.lirePage(d); } });
    assert.equal((await lire(boite, b)).length, 500);
    await attendre();
    panne = false;
    assert.equal((await lire(boite, b)).length, 500);
    await attendre();
    assert.equal((await lire(boite, b)).length, 700);
    boite.oublier();
    assert.equal(boite.complete(), false);
  } finally {
    console.warn = avertir;
  }
});

// Une base qui respecte l'ordre demandé et coupe à `range` : les lignes à égalité changent d'ordre à chaque lecture, comme Postgres en a le droit.
function postgrest(tables) {
  const journal = [];
  const from = (nom) => {
    const e = { tris: [], de: 0, a: Infinity, gte: null };
    const q = {
      select: () => q, eq: () => q, or: () => q, in: () => q, single: () => q,
      gte: (k, v) => ((e.gte = [k, v]), q),
      gt: (k, v) => ((e.gt = [k, v]), q),
      order: (k, o = {}) => (e.tris.push([k, o.ascending !== false]), q),
      range: (de, a) => ((e.de = de), (e.a = a), q),
      limit: (n) => ((e.a = e.de + n - 1), q),
      then: (ok, ko) => {
        journal.push({ table: nom, tris: e.tris.map((x) => x[0]), de: e.de });
        let l = [...(tables[nom] || [])].sort(() => Math.random() - 0.5);
        if (e.gte) l = l.filter((x) => Date.parse(x[e.gte[0]]) >= Date.parse(e.gte[1]));
        if (e.gt) l = l.filter((x) => x[e.gt[0]] > e.gt[1]);
        l.sort((x, y) => { for (const [k, asc] of e.tris) if (x[k] !== y[k]) return (x[k] < y[k] ? -1 : 1) * (asc ? 1 : -1); return 0; });
        return Promise.resolve({ data: structuredClone(l.slice(e.de, e.a + 1)), error: null }).then(ok, ko);
      },
    };
    return q;
  };
  return { from, journal, rpc: async (f) => ({ data: f === "toutes_permissions" ? ["whatsapp.lire"] : [], error: null }) };
}

test("tri stable : 2 350 trajets créés à 26 dates, lus par pages de 1 000, tous là une seule fois", async () => {
  const sb = postgrest({ trajets: Array.from({ length: 2350 }, (_, i) => ({ id: `t${i}`, created_at: `2026-10-${String((i % 26) + 1).padStart(2, "0")}` })) });
  const lu = await creer({}, { client: sb }).charger();
  assert.equal(lu.trajets.length, 2350);
  assert.equal(new Set(lu.trajets.map((x) => x.id)).size, 2350, "ni trou ni doublon entre deux pages");
});

test("toute lecture par pages finit son tri par une colonne unique", async () => {
  const sb = postgrest({});
  await creer({}, { client: sb }).charger();
  const UNIQUES = { dossiers_resume: "dossier_id", reglages: "entite_id", membres: "user_id", profils: "user_id" };
  for (const l of sb.journal.filter((x) => x.tris.length && !["organisations", "partages_clients", "demandes_site", "bandeaux_site", "taches"].includes(x.table) && !x.table.startsWith("whatsapp_"))) assert.equal(l.tris.at(-1), UNIQUES[l.table] || "id", l.table);
  // Les autres lectures par pages de l'outil (documents, paiements, tâches, salaires, suivi de l'assistant).
  const source = fs.readFileSync(new URL("../src/gestion/js/store-supabase.mjs", import.meta.url), "utf8");
  for (const ligne of source.split("\n").filter((l) => /\.range\(/.test(l))) assert.match(ligne, /\.order\("id"\)\.range\(|parPages\(/, ligne.trim().slice(0, 160));
});

test("boîte entière par la connexion : 620 conversations, l'outil est prévenu une fois la seconde page lue", async () => {
  const conversations = Array.from({ length: 620 }, (_, i) => ({ id: `w${String(i).padStart(4, "0")}`, dernier_message_le: iso(-i * MIN), updated_at: iso(-i * MIN), reponses: "auto", tri: null }));
  const sb = { ...postgrest({ whatsapp_conversations: conversations, organisations: [{ id: "o", options: ["whatsapp"] }] }), auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null } }) }, realtime: { setAuth() {} }, channel: () => ({ on() { return this; }, subscribe() {} }), removeChannel: async () => {} };
  const store = creer({}, { client: sb });
  const premier = await store.charger();
  assert.equal(premier.whatsapp_conversations.length, 500);
  await attendre();
  const appels = [];
  // Branché après coup, comme app.mjs au démarrage : le signal déjà passé est redonné.
  store.ecouterWhatsApp(["whatsapp_conversations"], (t) => appels.push(t));
  await attendre();
  assert.deepEqual(appels, ["whatsapp_conversations"]);
  assert.equal((await store.chargerWhatsApp()).whatsapp_conversations.length, 620);
});

// ---- Relecture indépendante de la PR 438 (02.12.2026) ----------------------------------------------------------------------------------
test("R438-05 : une conversation effacée entre deux pages n'en fait manquer aucune autre", async () => {
  const b = base(1500);
  let efface = false;
  const boite = boiteComplete({ ...b, lirePage: async (d) => { const l = await b.lirePage(d); if (d && !efface) (efface = true), b.lignes.splice(10, 3); return l; } });
  await lire(boite, b);
  await attendre();
  const tout = await lire(boite, b);
  assert.deepEqual(b.lignes.map((c) => c.id).filter((id) => !tout.some((c) => c.id === id)), [], "aucune ne manque");
  assert.equal(tout.length, 1497, "les effacées, récentes, sortent aussi");
});

test("R438-04 : un autre compte n'hérite de rien, même pendant une lecture en arrière-plan", async () => {
  const [alice, bob] = [base(900), base(700)];
  bob.lignes.forEach((c) => (c.id = `b${c.id}`));
  let source = alice;
  const boite = boiteComplete({ lirePage: (d) => source.lirePage(d), lireChangees: (d) => source.lireChangees(d), lireIdentifiants: () => source.lireIdentifiants() });
  assert.equal(boite.pour("alice"), false);
  await lire(boite, source);
  await attendre();
  assert.equal((await lire(boite, source)).length, 900);
  source = bob;
  assert.equal(boite.pour("bob"), true);
  await lire(boite, source);
  await attendre();
  const lues = await lire(boite, source);
  assert.equal(lues.length, 700);
  assert.ok(lues.every((c) => c.id.startsWith("b")));
  // Le changement tombe pendant les pages suivantes d'Alice : elles sont jetées.
  source = alice;
  boite.pour("alice");
  await lire(boite, source);
  source = bob;
  boite.pour("bob");
  await attendre();
  assert.equal(boite.complete(), false);
});

const avecSession = (sb, qui) => ({ ...sb, auth: { getSession: async () => ({ data: { session: { user: { id: qui() } } } }) } });
const grandeBoite = (n, entite = () => "e1") => Array.from({ length: n }, (_, i) => ({ id: `w${String(i).padStart(4, "0")}`, entite_id: entite(i), dernier_message_le: iso(-i * MIN), updated_at: iso(-i * MIN), reponses: "auto", tri: null }));

test("R438-02 : un droit retiré fait sortir tout de suite les conversations qu'il donnait, anciennes comprises", async () => {
  const toutes = grandeBoite(1300, (i) => (i % 3 ? "e1" : "e2"));
  const tables = { organisations: [{ id: "o", options: ["whatsapp"] }], whatsapp_conversations: toutes, entites: [{ id: "e1", actif: true, created_at: "2026-01-01" }, { id: "e2", actif: true, created_at: "2026-01-02" }], membres: [{ entite_id: "e1", user_id: "u", role_id: "r1" }, { entite_id: "e2", user_id: "u", role_id: "r2" }], roles: [{ id: "r1", created_at: "2026-01-01", permissions: ["whatsapp.lire"] }, { id: "r2", created_at: "2026-01-01", permissions: ["whatsapp.lire"] }] };
  const store = creer({}, { client: avecSession(postgrest(tables), () => "u") });
  let lu = await store.charger();
  await attendre();
  lu = await store.charger({ ancien: lu });
  assert.equal(lu.whatsapp_conversations.length, 1300);
  // Le rôle de la seconde entreprise perd la lecture : la base ne rend plus ses conversations, `updated_at` ne bouge pas.
  tables.roles = [tables.roles[0], { ...tables.roles[1], permissions: [] }];
  tables.whatsapp_conversations = toutes.filter((c) => c.entite_id === "e1");
  lu = await store.charger({ ancien: lu });
  assert.equal(lu.whatsapp_conversations.filter((c) => c.entite_id === "e2").length, 0, "aucune à la lecture qui apprend le changement");
  await attendre();
  const apres = (await store.chargerWhatsApp()).whatsapp_conversations;
  assert.equal(apres.length, tables.whatsapp_conversations.length, "et toutes les autres reviennent");
});

test("R438-04, par la connexion : le compte changé dans un autre onglet ne mêle pas deux boîtes", async () => {
  const tables = { organisations: [{ id: "o", options: ["whatsapp"] }], whatsapp_conversations: grandeBoite(900) };
  let qui = "alice";
  const store = creer({}, { client: avecSession(postgrest(tables), () => qui) });
  await store.charger();
  await attendre();
  assert.equal((await store.chargerWhatsApp()).whatsapp_conversations.length, 900);
  qui = "bob";
  tables.whatsapp_conversations = grandeBoite(600).map((c) => ({ ...c, id: `bob-${c.id}` }));
  await store.chargerWhatsApp();
  await attendre();
  const lues = (await store.chargerWhatsApp()).whatsapp_conversations;
  assert.equal(lues.length, 600);
  assert.ok(lues.every((c) => c.id.startsWith("bob-")));
});

test("R438-01 : un prix changé pendant une ouverture en deux pages est relu à la synchronisation suivante", async () => {
  const prestations = Array.from({ length: 1500 }, (_, i) => ({ id: `p${String(i).padStart(5, "0")}`, created_at: "2026-01-01", updated_at: "2026-11-01T00:00:00+00:00", prix_vente: 100 }));
  const tables = { prestations };
  const sb = postgrest(tables);
  const from = sb.from;
  let pages = 0;
  // Juste après la lecture de la première page : une ligne de cette page change, puis une ligne de la seconde, plus tard.
  sb.from = (nom) => {
    const q = from(nom);
    if (nom !== "prestations") return q;
    const alors = q.then;
    q.then = (ok, ko) => alors((r) => {
      if (++pages === 1) {
        Object.assign(prestations[5], { prix_vente: 999, updated_at: "2026-12-01T10:00:00+00:00" });
        Object.assign(prestations[1400], { prix_vente: 555, updated_at: "2026-12-01T10:00:05+00:00" });
      }
      return ok(r);
    }, ko);
    return q;
  };
  const store = creer({}, { client: sb });
  const premier = await store.charger();
  assert.equal(premier.prestations.find((p) => p.id === "p00005").prix_vente, 100, "lue avant le changement, comme avant la PR");
  const second = await store.charger({ ancien: premier });
  assert.equal(second.prestations.find((p) => p.id === "p00005").prix_vente, 999);
});

test("R438-06 : l'accueil a un second essai, et un écran qui n'arrive pas propose de recharger", () => {
  const app = fs.readFileSync(new URL("../src/gestion/js/app.mjs", import.meta.url), "utf8");
  assert.match(app, /importerAccueil\(\)\.catch\(\(\) => new Promise\(\(f\) => setTimeout\(f, 1000\)\)\.then\(importerAccueil\)\)/);
  assert.match(app, /FICHIER_DISPARU\.test\(String\(err\.message \|\| ""\)\) \? h\("p", null, h\("button", \{[^}]*location\.reload\(\)/);
});

test("R438-02, seconde demande : un droit retiré se voit à la lecture suivante, même celle qui ne relit que la boîte, et une déconnexion ne laisse rien", async () => {
  for (const n of [1300, 2700]) {
    const toutes = grandeBoite(n, (i) => (i % 3 ? "e1" : "e2"));
    const tables = { organisations: [{ id: "o", options: ["whatsapp"] }], whatsapp_conversations: toutes };
    const store = creer({}, { client: avecSession(postgrest(tables), () => "u") });
    await store.charger();
    await attendre();
    assert.equal((await store.chargerWhatsApp()).whatsapp_conversations.length, n);
    // Retirée par la base seule : aucun rôle relu, aucun `updated_at` changé.
    tables.whatsapp_conversations = toutes.filter((c) => c.entite_id === "e1");
    const lues = (await store.chargerWhatsApp()).whatsapp_conversations;
    assert.equal(lues.filter((c) => c.entite_id === "e2").length, 0, `${n} conversations : aucune de l'entreprise perdue`);
    assert.equal(lues.length, tables.whatsapp_conversations.length);
    // Rendu : les anciennes reviennent dès que leurs pages sont relues.
    tables.whatsapp_conversations = toutes;
    await store.chargerWhatsApp();
    await attendre();
    assert.equal((await store.chargerWhatsApp()).whatsapp_conversations.length, n);
  }
});

test("une ancienne conversation effacée ou reclassée ailleurs sort à la lecture suivante, sans attendre", async () => {
  const b = base(1200);
  const boite = boiteComplete({ ...b });
  await lire(boite, b);
  await attendre();
  await lire(boite, b);
  b.lignes.splice(900, 1);
  const tout = await lire(boite, b);
  assert.equal(tout.length, 1199);
  assert.ok(!tout.some((c) => c.id === "c00900"));
});

test("une déconnexion vide tout : ni boîte, ni option retenue dans le navigateur, ni paiements lus en avance", async () => {
  const stockage = new Map();
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  try {
    for (const sortir of ["deconnecter", "deconnecterPartout"]) {
      const tables = { organisations: [{ id: "o", options: ["whatsapp"] }], whatsapp_conversations: grandeBoite(900) };
      const client = avecSession(postgrest(tables), () => "u");
      client.auth.signOut = async () => ({ error: null });
      const store = creer({}, { client });
      await store.charger();
      await attendre();
      assert.equal((await store.chargerWhatsApp()).whatsapp_conversations.length, 900);
      assert.equal(stockage.get("gestion-option-whatsapp"), "1");
      await store[sortir]();
      assert.equal(stockage.has("gestion-option-whatsapp"), false, sortir);
      // La même personne revient sans recharger la page : la première page seulement, rien n'est ressorti de la mémoire.
      assert.equal((await store.charger()).whatsapp_conversations.length, 500, sortir);
    }
    const etat = fs.readFileSync(new URL("../src/gestion/js/etat.mjs", import.meta.url), "utf8");
    assert.match(etat, /const cleAvance = \(entiteId, du, au\) => `\$\{\(etat\.session \|\| \{\}\)\.id\}\|/);
  } finally {
    delete globalThis.localStorage;
  }
});

test("une panne des identifiants fait échouer la lecture au lieu de montrer des anciennes sans savoir si elles sont encore lisibles", async () => {
  const b = base(900);
  let panne = false;
  const boite = boiteComplete({ ...b, lireIdentifiants: async () => { if (panne) throw new Error("réseau"); return b.lignes.map((c) => c.id); } });
  await lire(boite, b);
  await attendre();
  await lire(boite, b);
  panne = true;
  await assert.rejects(() => lire(boite, b), /réseau/);
  panne = false;
  assert.equal((await lire(boite, b)).length, 900);
});

test("un changement en masse de 800 conversations se voit en entier, sans relectures en boucle", async () => {
  const toutes = grandeBoite(1300);
  const tables = { organisations: [{ id: "o", options: ["whatsapp"] }], whatsapp_conversations: toutes };
  const sb = avecSession({ ...postgrest(tables), realtime: { setAuth() {} }, channel: () => ({ on() { return this; }, subscribe() {} }), removeChannel: async () => {} }, () => "u");
  const store = creer({}, { client: sb });
  await store.charger();
  await attendre();
  await store.chargerWhatsApp();
  toutes.slice(400, 1200).forEach((c) => Object.assign(c, { type_contact: "partenaire", updated_at: iso(60 * MIN) }));
  sb.journal.length = 0;
  const lues = (await store.chargerWhatsApp()).whatsapp_conversations;
  assert.equal(lues.filter((c) => c.type_contact === "partenaire").length, 800);
  await attendre();
  assert.ok(sb.journal.filter((l) => l.table === "whatsapp_conversations").length <= 6, "première page, changées, identifiants : pas toute la boîte");
});
