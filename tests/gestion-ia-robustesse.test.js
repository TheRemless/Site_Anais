// Appels à l'IA face à une surcharge ou une panne (02.12.2026) : message juste à l'écran et bornes.
// Le comportement face à l'API (rappels, journal, place, jour) est joué dans gestion-ia-comportement.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { estSurcharge, estCreditEpuise } from "../supabase/functions/assistant/budget.js";
import { BORNE_APPEL_COURT_MS, DUREE_BOITE_MS, FIN_BOITE_MS, essaisAppelCourt } from "../supabase/functions/whatsapp/proposer.js";
import { DUREE_MAX_MS } from "../supabase/functions/agent/prompt.js";
import { tourner } from "../supabase/functions/agent/boucle.js";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("surcharge reconnue : 529, ou erreur arrivée au milieu d'un flux ; ni un 400 ni un crédit épuisé", () => {
  assert.equal(estSurcharge({ status: 529 }), true);
  assert.equal(estSurcharge({ error: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } }), true);
  assert.equal(estSurcharge({ type: "overloaded_error" }), true);
  assert.equal(estSurcharge({ status: 400, error: { error: { type: "invalid_request_error" } } }), false);
  assert.equal(estSurcharge({ status: 402 }), false);
  assert.equal(estCreditEpuise({ status: 529 }), false);
  assert.equal(estSurcharge(null), false);
});

test("l'écran dit « très demandé » sur une surcharge, dans l'Assistant comme dans la brochure", () => {
  for (const f of ["agent", "assistant"]) assert.match(lire(`supabase/functions/${f}/index.ts`), /RateLimitError \|\| estSurcharge\(err\)/);
});

test("tri et suivi WhatsApp : deux rappels, un signal neuf par appel, et promesse, attente et résumé tiennent sous 150 s", () => {
  const [x, y] = [essaisAppelCourt(), essaisAppelCourt()];
  assert.equal(x.maxRetries, 2);
  assert.ok(x.signal instanceof AbortSignal && x.signal !== y.signal);
  assert.ok(2 * BORNE_APPEL_COURT_MS + 8000 < 110_000);
});

test("préparation WhatsApp : un appel qui ne répond plus est coupé à la fin dure, rien ne reste « en cours »", async () => {
  assert.ok(FIN_BOITE_MS > DUREE_BOITE_MS && FIN_BOITE_MS + 8000 < 140_000);
  assert.match(lire("supabase/functions/whatsapp/reponse.ts"), /limiteMur: DUREE_MAX_MS - DUREE_BOITE_MS \+ FIN_BOITE_MS/);
  // Les mêmes bornes, en accéléré : il reste 40 ms avant la fin dure et le flux n'envoie jamais rien.
  const debut = Date.now() - (DUREE_MAX_MS - DUREE_BOITE_MS) - 1000;
  let rejeter;
  const attente = new Promise((_, non) => (rejeter = non));
  const flux = { abort: () => rejeter(new Error("coupé")), async *[Symbol.asyncIterator]() { await attente; }, currentMessage: null };
  const evenements = [];
  const r = await tourner({ anthropic: { beta: { messages: { stream: () => flux } } }, modele: "claude-opus-5-5", systeme: "s", contexte: "c", messages: [{ role: "user", content: [{ type: "text", text: "essai" }] }], ctx: {}, memo: {}, outils: [], garder: async () => {}, garderCarte: async () => null, envoyer: async (e) => evenements.push(e), appels: [], debut, limiteMur: DUREE_MAX_MS - DUREE_BOITE_MS + 1040 });
  assert.equal(r.statut, "trop_long");
});

// Un appel au modèle ajouté plus tard sans borne de durée fait échouer ce test : « timeout » ne borne qu'un essai, et le SDK suit sans
// maximum l'attente demandée par l'API. La boucle de l'Assistant est coupée par sa minuterie (limiteMur, boucle.js).
test("aucun appel au modèle sans borne de durée dans supabase/functions", () => {
  const tous = (d) => fs.readdirSync(new URL(`../${d}/`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tous(`${d}/${e.name}`) : /\.(ts|js|mjs)$/.test(e.name) ? [`${d}/${e.name}`] : []));
  const sans = [];
  let vus = 0;
  for (const f of tous("supabase/functions")) {
    lire(f).split("\n").forEach((l, i) => {
      if (/^\s*\/\//.test(l) || !/\.messages\.(create|stream)\s*\(/.test(l)) return;
      vus++;
      const bornee = /\bsignal\b|essaisAppelCourt\(|borneOutil\(\)|\bborne\b/.test(l) || (f.endsWith("agent/boucle.js") && /stream\(\{ \.\.\.p,/.test(l));
      if (!bornee) sans.push(`${f}:${i + 1}`);
    });
  }
  assert.ok(vus >= 13, String(vus));
  assert.deepEqual(sans, []);
});

test("agent : un journal refusé ou une panne d'échange rend la place du quota ; la Banque prend sa place après ses lectures", () => {
  const agent = lire("supabase/functions/agent/index.ts");
  assert.match(agent, /if \(errJ\) \{[^}]*await libererQuota\(admin, place\.reservation\);\s*\} else journalEcrit = true;/);
  assert.match(agent, /await signalerFin\("echec"\);\n\s+if \(!journalEcrit\) await libererQuota\(admin, place\.reservation\)/);
  const banque = lire("supabase/functions/banque/index.ts");
  assert.ok(banque.indexOf("const prompt = promptRapprochement(") < banque.lastIndexOf("await controlerBudget()"));
});
