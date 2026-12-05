// Relecture R431 (02.12.2026) : le tri, la promesse, le résumé, la réponse préparée et le rapprochement, joués avec leurs vrais fichiers face à
// une API qui refuse, fait attendre ou se tait. Ce qui est vérifié : le nombre d'appels, la ligne du journal, la place du quota, le jour.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { VITESSE, accelerer, base, charger, flux, refus, serveur, signaux, surcharge, texte } = require("./aides-ia-edge.js");

const COUT_OPUS = 0.006; // 1000 jetons d'entrée à 4 $ et 100 de sortie à 20 $ le million
const COUT_HAIKU = 0.00015;
const TRI = JSON.stringify({ preparer: true, motif: "demande_client", entreprise: "a", nom_client: "", type_contact: "client", raison_type: "essai" });
const PROMESSE = JSON.stringify({ promesse: true, quoi: "confirmer le bateau", echeance: null });
const attendre = { "retry-after": "900" };
const BORNE = 300_000; // sans signal, deux attentes de 900 s ; large, pour une machine lente (la borne exacte se lit dans `signaux`)
let S, WA, BANQUE, erreurs;

before(async () => {
  accelerer();
  erreurs = console.error;
  console.error = () => {};
  const env = { ANTHROPIC_API_KEY: "essai", SUPABASE_URL: "http://base", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s" };
  let servi;
  globalThis.Deno = { env: { get: (k) => env[k] }, serve: (...a) => (servi = a.find((x) => typeof x === "function")) };
  S = await serveur();
  S.jouer(texte(""));
  await (await fetch(`${process.env.ANTHROPIC_BASE_URL}/`, { method: "POST", body: "{}" })).text(); // la première connexion est la plus lente
  WA = await charger('export { apresMessageClient, preparerALaDemande } from "./whatsapp/reponse.ts"; export { suiviApresMessage } from "./whatsapp/suivi.ts";');
  await charger('import "./banque/index.ts";');
  BANQUE = servi;
});
after(() => {
  S.fermer();
  console.error = erreurs;
});

const reglages = { agent_ia: true, fonctionnement: "excursions", assistant_voix: {} };
const message = (i, sens, t) => ({ id: `m${i}`, conversation_id: "c1", sens, origine: "client", type: "text", texte: t, medias: [], envoye_le: new Date(Date.now() - (60 - i) * 60_000).toISOString(), supprime_le: null });
function boite({ dernier = ["entrant", "How much is the island tour for two?"], n = 12 } = {}) {
  return base({
    whatsapp_conversations: [{ id: "c1", organisation_id: "o1", telephone: "0", nom: null, entite_id: "e1", entite_source: "manuel", client_id: null, dossier_id: null, reponses: "auto", type_contact: "client", partenaire_id: null, tri: null, promesse_le: null, resume: null, resume_le: null }],
    whatsapp_messages: [...Array.from({ length: n - 1 }, (_, i) => message(i, i % 2 ? "sortant" : "entrant", `repere-${i} texte`)), message(n - 1, ...dernier)],
    whatsapp_reglages: [{ organisation_id: "o1", reception_active: true }],
    whatsapp_compte_entites: [{ entite_id: "e1" }],
    entites: [{ id: "e1", organisation_id: "o1", slug: "a", nom: "Agence Essai", ordre: 1 }],
    reglages: [{ entite_id: "e1", valeur: reglages }],
    organisations: [{ id: "o1", pays: "TH" }],
  });
}
const conv = (b) => b.tables.whatsapp_conversations[0];
const journal = (b) => (b.tables.assistant_journal || []).map((l) => [l.statut, l.jetons_entree, l.cout_estime_usd]);
// La durée au calendrier de la fonction (l'horloge du test est accélérée).
async function duree(f) {
  const t = Date.now();
  await f();
  return (Date.now() - t) * VITESSE;
}

test("tri : deux refus puis une réponse donnent une décision, une ligne de journal et une place rendue", async () => {
  const b = boite();
  S.jouer(surcharge, surcharge, texte(TRI));
  await WA.apresMessageClient(b, "c1", "m11");
  assert.equal(S.corps.length, 3);
  assert.equal(conv(b).tri.motif, "demande_client");
  assert.deepEqual(journal(b), [["tri", 1000, COUT_HAIKU]]);
  assert.deepEqual([b.prises, b.places.length], [1, 0]);
});

test("tri : l'API demande 900 s d'attente, la main revient sous la borne, la décision est écrite et la place rendue", async () => {
  const b = boite();
  S.jouer(refus(429, "rate_limit_error", attendre));
  assert.ok((await duree(() => WA.apresMessageClient(b, "c1", "m11"))) < BORNE);
  assert.deepEqual(signaux, [45_000]);
  assert.equal(conv(b).tri.motif, "tri_illisible");
  assert.deepEqual([journal(b).length, b.prises, b.places.length], [0, 1, 0]);
});

test("un second tri garde sa borne entière (le signal n'est pas partagé entre les appels)", async () => {
  await new Promise((ok) => setTimeout(ok, 50_000));
  const b = boite();
  S.jouer(texte(TRI));
  await WA.apresMessageClient(b, "c1", "m11");
  assert.equal(conv(b).tri.motif, "demande_client");
});

test("promesse puis résumé : refus, refus, réponse ; une tâche, deux lignes de journal, aucune place", async () => {
  const b = boite({ dernier: ["sortant", "I will confirm tomorrow"] });
  S.jouer(surcharge, surcharge, texte(PROMESSE), surcharge, texte("Un\nDeux\nTrois"));
  await WA.suiviApresMessage(b, "c1", "m11");
  assert.equal(b.tables.taches.length, 1);
  assert.match(String(conv(b).promesse_le), /^\d{4}-\d{2}-\d{2}$/, "une tâche posée garde le jour : pas de seconde tâche");
  assert.equal(conv(b).resume, "Un\nDeux\nTrois");
  assert.deepEqual(journal(b), [["promesse", 1000, COUT_HAIKU], ["resume", 1000, COUT_HAIKU]]);
  assert.deepEqual([b.prises, b.places.length], [2, 0]);
});

test("promesse et résumé face à 900 s d'attente demandée : finis avant 150 s, jour et places rendus", async () => {
  const b = boite({ dernier: ["sortant", "I will confirm tomorrow"] });
  S.jouer(refus(429, "rate_limit_error", attendre));
  assert.ok((await duree(() => WA.suiviApresMessage(b, "c1", "m11"))) < BORNE);
  assert.equal(signaux[0], 45_000);
  assert.ok(signaux[1] <= 45_000 && signaux[1] > 40_000);
  assert.equal(S.corps.length, 2, "la promesse en panne n'empêche pas d'essayer le résumé");
  assert.equal(conv(b).promesse_le, null);
  assert.deepEqual([b.prises, b.places.length], [2, 0]);
});

test("réglages illisibles avant l'appel : ni place ni jour pris", async () => {
  const b = boite({ dernier: ["sortant", "I will confirm tomorrow"] });
  const from = b.from;
  let lectures = 0;
  // La première lecture sert à savoir si l'IA est permise ; les suivantes (la voix) lèvent.
  b.from = (t) => {
    if (t === "reglages" && ++lectures > 1) throw new Error("base");
    return from(t);
  };
  S.jouer(texte(PROMESSE));
  await WA.suiviApresMessage(b, "c1", "m11");
  assert.ok(lectures > 1);
  assert.deepEqual([S.corps.length, b.prises, conv(b).promesse_le], [0, 0, null]);
});

test("une exécution déjà entamée laisse moins de temps à l'appel suivant : 110 s en tout", async () => {
  const b = boite({ dernier: ["sortant", "I will confirm tomorrow"] });
  const vrai = Date.now;
  S.jouer((r, c) => {
    // L'API répond à la promesse après 90 s à l'horloge de la fonction.
    Date.now = () => vrai() + 90_000;
    texte(PROMESSE)(r, c);
  }, texte("Un"));
  try {
    await WA.suiviApresMessage(b, "c1", "m11");
  } finally {
    Date.now = vrai;
  }
  assert.ok(signaux[1] <= 20_000 && signaux[1] > 10_000, String(signaux[1]));
});

// Un essai par sortie : la base refuse le journal, refuse la tâche, ou la réponse ne contient pas de promesse.
test("tri, promesse, résumé : journal refusé par la base, la place part quand même", async () => {
  const t = boite();
  t.refus.add("assistant_journal");
  S.jouer(texte(TRI));
  await WA.apresMessageClient(t, "c1", "m11");
  assert.deepEqual([conv(t).tri.motif, t.prises, t.places.length], ["demande_client", 1, 0]);
  const s = boite({ dernier: ["sortant", "I will confirm tomorrow"] });
  s.refus.add("assistant_journal");
  S.jouer(texte(PROMESSE), texte("Un"));
  await WA.suiviApresMessage(s, "c1", "m11");
  assert.deepEqual([s.tables.taches.length, conv(s).resume, s.prises, s.places.length], [1, "Un", 2, 0]);
});

test("promesse sans suite (pas de promesse dans la réponse, réponse illisible, tâche refusée) : jour et place rendus", async () => {
  for (const [reponse, refusee] of [['{"promesse": false}', false], ["illisible", false], [PROMESSE, true]]) {
    const b = boite({ dernier: ["sortant", "I will confirm tomorrow"] });
    if (refusee) b.refus.add("taches");
    S.jouer(texte(reponse), texte("Un"));
    await WA.suiviApresMessage(b, "c1", "m11");
    assert.deepEqual([conv(b).promesse_le, b.places.length, (b.tables.taches || []).length], [null, 0, 0], reponse);
  }
});

test("deux messages croisés, l'un en rappel puis en échec, l'autre réussi : aucune place ne reste prise (R431-04)", async () => {
  const b = boite();
  b.tables.whatsapp_conversations.push({ ...conv(b), id: "c2" });
  b.tables.whatsapp_messages.push({ ...message(11, "entrant", "Second client"), id: "autre", conversation_id: "c2" });
  S.jouer((r, c) => (JSON.stringify(c).includes("Second client") ? texte(TRI) : refus(429, "rate_limit_error", attendre))(r, c));
  await Promise.all([WA.apresMessageClient(b, "c1", "m11"), WA.apresMessageClient(b, "c2", "autre")]);
  assert.deepEqual([b.prises, b.places.length], [2, 0]);
});

const REPONSE = { name: "proposer_reponse", input: { titre: "Réponse", langue: "en", message: "Hello! Which day would you like?" } };
test("réponse préparée à la demande : refus, refus, réponse ; chaque tour compté une fois, toute la conversation envoyée", async () => {
  const b = boite({ n: 30 });
  S.jouer(surcharge, surcharge, flux(REPONSE), flux("Prêt."));
  const r = await WA.preparerALaDemande(b, "c1");
  assert.ok(r.tache, JSON.stringify(r));
  await r.tache;
  assert.deepEqual(b.tables.whatsapp_propositions.map((p) => [p.statut, p.texte]), [["a_faire", REPONSE.input.message]]);
  assert.equal(S.corps.length, 4);
  assert.deepEqual(journal(b), [["ok", 2000, 2 * COUT_OPUS]]);
  assert.deepEqual([b.prises, b.places.length], [1, 0]);
  const envoye = JSON.stringify(S.corps[0].messages);
  assert.ok(envoye.includes("repere-0 ") && envoye.includes("repere-28 "));
  assert.equal(S.corps[0].max_tokens, 16000);
});

test("réponse préparée d'office : le client créé après le tri rappelle aussi", async () => {
  const b = boite();
  b.tables.reglages[0].valeur = { ...reglages, whatsapp_reponses_auto: true };
  S.jouer(texte(TRI), surcharge, surcharge, flux(REPONSE), flux("Prêt."));
  await WA.apresMessageClient(b, "c1", "m11");
  assert.equal(b.tables.whatsapp_propositions[0].statut, "a_faire");
  assert.deepEqual([b.prises, b.places.length], [2, 0]);
});

test("réponse préparée, API muette (sans réponse, ou flux ouvert puis silencieux) : coupée, échec visible et place rendue", { timeout: 60_000 }, async () => {
  for (const muet of [() => {}, flux("", { fin: false })]) {
    const b = boite();
    S.jouer(muet);
    const ms = await duree(async () => (await WA.preparerALaDemande(b, "c1")).tache);
    assert.ok(ms < BORNE, `${ms} ms`);
    assert.equal(b.tables.whatsapp_propositions[0].statut, "echec");
    assert.equal(b.places.length, 0);
  }
});

test("réponse préparée (à la demande et d'office), journal refusé par la base : la place part quand même", async () => {
  for (const office of [false, true]) {
    const b = boite();
    b.refus.add("assistant_journal");
    if (office) b.tables.reglages[0].valeur = { ...reglages, whatsapp_reponses_auto: true };
    S.jouer(...(office ? [texte(TRI)] : []), flux(REPONSE), flux("Prêt."));
    await (office ? WA.apresMessageClient(b, "c1", "m11") : (await WA.preparerALaDemande(b, "c1")).tache);
    assert.deepEqual([b.tables.whatsapp_propositions[0].statut, b.prises, b.places.length], ["a_faire", office ? 2 : 1, 0]);
  }
});

// ---- Banque ------------------------------------------------------------------------------------------------------------------------
const IMPORT = "00000000-0000-4000-8000-00000000000a";
const COMPTE = "00000000-0000-4000-8000-00000000000b";
async function rapprocher(...pas) {
  return rapprocherSur(() => {}, ...pas);
}
async function rapprocherSur(regler, ...pas) {
  const b = base({
    banque_comptes: [{ id: COMPTE, organisation_id: "o1", entite_id: "e1", devise: "THB", actif: true }],
    banque_imports: [{ id: IMPORT, organisation_id: "o1", compte_id: COMPTE, periode: "2026-11", statut: "garde" }],
    banque_mouvements: [{ id: "mv1", organisation_id: "o1", import_id: IMPORT, rang: 1, date: "2026-11-03", heure: "10:00", code: "X", description: "essai", montant: 100, contrepartie: {}, statut: "a_expliquer" }],
    entites: [{ id: "e1", organisation_id: "o1", nom: "Agence Essai" }],
    reglages: [{ entite_id: "e1", devise: "THB", valeur: {} }],
    organisations: [{ id: "o1", pays: "TH" }],
  });
  regler(b);
  globalThis.__base = b;
  S.jouer(...pas);
  const req = new Request("http://f/", { method: "POST", headers: { Authorization: "Bearer x", "content-type": "application/json" }, body: JSON.stringify({ action: "rapprocher", compte_id: COMPTE, import_id: IMPORT }) });
  let r;
  const ms = await duree(async () => (r = await (await BANQUE(req)).json()));
  return { b, r, ms };
}
const VIDE = JSON.stringify({ propositions: [], questions: [] });

test("Banque : refus, refus, réponse ; une ligne de journal à son prix, place rendue", async () => {
  const { b, r } = await rapprocher(surcharge, surcharge, flux(VIDE));
  assert.equal(r.statut_ia, "ok", JSON.stringify(r));
  assert.deepEqual(journal(b), [["ok", 1000, COUT_OPUS]]);
  assert.deepEqual([S.corps.length, b.prises, b.places.length], [3, 1, 0]);
});

test("Banque : un flux coupé en route (délai ou surcharge) écrit son coût au journal", async () => {
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 25_000 };
  const long = await rapprocher(flux("", { usage, fin: false }));
  assert.ok(long.ms < BORNE, `${long.ms} ms`);
  assert.ok(signaux.length === 1 && signaux[0] <= 130_000 && signaux[0] > 120_000);
  const net = await rapprocher(flux("", { usage, erreur: true }));
  for (const { b, r } of [long, net]) {
    assert.equal(r.statut_ia, "erreur_api");
    assert.ok(journal(b).length === 1 && journal(b)[0][2] >= 0.125, JSON.stringify(journal(b)));
    assert.equal(b.places.length, 0);
  }
});

test("Banque : 900 s d'attente demandée, coupée par le signal, journal écrit et place rendue", async () => {
  const { b, ms } = await rapprocher(refus(429, "rate_limit_error", attendre));
  assert.ok(ms < BORNE, `${ms} ms`);
  assert.deepEqual([journal(b).length, b.places.length], [1, 0]);
});

test("Banque : la sortie déjà reçue d'un flux coupé compte aussi (la réflexion, elle, reste inconnue)", async () => {
  const { b } = await rapprocher(flux("x".repeat(20_000), { fin: false }));
  assert.equal(b.tables.assistant_journal[0].jetons_sortie, 10_000);
  assert.equal(b.tables.assistant_journal[0].cout_estime_usd, 0.204);
});

test("Banque : journal refusé par la base, la place part quand même ; les lectures d'avant l'appel sont prises sur les 130 s", async () => {
  const vrai = Date.now;
  try {
    const { b } = await rapprocherSur((x) => {
      x.refus.add("assistant_journal");
      const rpc = x.rpc;
      x.rpc = (n, p) => ((n === "banque_budget" && (Date.now = () => vrai() + 30_000)), rpc(n, p));
    }, flux(VIDE));
    assert.deepEqual([b.prises, b.places.length], [1, 0]);
    assert.ok(signaux[0] <= 100_000 && signaux[0] > 80_000, String(signaux[0]));
  } finally {
    Date.now = vrai;
  }
});
