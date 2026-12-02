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
    lireChangees: async (depuis) => (b.lectures.push("changees"), structuredClone(lignes.filter((x) => Date.parse(x.updated_at) >= Date.parse(depuis)).sort((x, y) => Date.parse(y.updated_at) - Date.parse(x.updated_at)).slice(0, PAGE_CONVERSATIONS))),
  };
  return b;
}
const attendre = () => new Promise((r) => setTimeout(r, 5));
async function lire(boite, b) {
  const changees = boite.changees();
  return boite.completer(await b.lirePage(0), await changees);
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
  assert.deepEqual(b.lectures.sort(), ["changees", "page 0"], "à chaque message : la première page et ce qui a changé, jamais toute la boîte");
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

test("une conversation effacée sort : tout de suite parmi les récentes, au plus tard un quart d'heure après parmi les anciennes", async () => {
  const b = base(900);
  let t = T0;
  const boite = boiteComplete({ ...b, maintenant: () => t });
  await lire(boite, b);
  await attendre();
  b.lignes.splice(3, 1);
  assert.ok(!(await lire(boite, b)).some((c) => c.id === "c00003"));
  b.lignes.splice(b.lignes.findIndex((c) => c.id === "c00800"), 1);
  t += 16 * MIN;
  await lire(boite, b);
  await attendre();
  const tout = await lire(boite, b);
  assert.ok(!tout.some((c) => c.id === "c00800"));
  assert.equal(tout.length, 898);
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
      order: (k, o = {}) => (e.tris.push([k, o.ascending !== false]), q),
      range: (de, a) => ((e.de = de), (e.a = a), q),
      limit: (n) => ((e.a = e.de + n - 1), q),
      then: (ok, ko) => {
        journal.push({ table: nom, tris: e.tris.map((x) => x[0]), de: e.de });
        let l = [...(tables[nom] || [])].sort(() => Math.random() - 0.5);
        if (e.gte) l = l.filter((x) => Date.parse(x[e.gte[0]]) >= Date.parse(e.gte[1]));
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
