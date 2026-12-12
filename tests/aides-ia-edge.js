// Joue les vrais fichiers TypeScript des fonctions edge (assemblés par esbuild) contre une fausse base et un serveur local qui tient le rôle
// de l'API. L'horloge va trente fois plus vite (setTimeout et AbortSignal.timeout) : 45 s durent 1,5 s.
// Le SDK n'est pas une dépendance du dépôt : un petit client reprend ses règles de rappel (client.js 1.3.0 : 408, 409, 429, 5xx et coupure
// réseau ; retry-after suivi sans maximum ; signal du demandeur jamais rappelé). SDK_REEL=<dossier du paquet> joue les mêmes tests avec lui.
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const esbuild = require("esbuild");

const FONCTIONS = path.join(__dirname, "../supabase/functions");
const VITESSE = 30;
const vraiDelai = globalThis.setTimeout;
const vraiSignal = AbortSignal.timeout.bind(AbortSignal);
const signaux = []; // les bornes demandées, en millisecondes vraies
function accelerer() {
  globalThis.setTimeout = (f, ms = 0, ...a) => vraiDelai(f, ms / VITESSE, ...a);
  AbortSignal.timeout = (ms) => signaux.push(ms) && vraiSignal(Math.max(1, Math.round(ms / VITESSE)));
}

const PETIT_SDK = `
class APIError extends Error { constructor(status, corps, message) { super(message || String(status || "") + " " + JSON.stringify(corps || "")); this.status = status; this.error = corps; this.type = corps && corps.error && corps.error.type; } }
class RateLimitError extends APIError {} class AuthenticationError extends APIError {} class PermissionDeniedError extends APIError {}
class APIConnectionError extends APIError {} class APIUserAbortError extends APIError {}
const dormir = (ms, signal) => new Promise((ok, non) => { const t = setTimeout(ok, ms); signal && signal.addEventListener("abort", () => (clearTimeout(t), non(new APIUserAbortError(undefined, null, "abandon")))); });
export default class Anthropic {
  constructor({ apiKey, timeout = 600000, maxRetries = 2, fetch: appeler = fetch }) { this.o = { timeout, maxRetries, appeler }; this.messages = { create: (p, o) => this.creer(p, o), stream: (p, o) => this.flux(p, o) }; this.beta = { messages: this.messages }; }
  async requete(corps, o = {}) {
    const { timeout, maxRetries, signal, appeler } = { ...this.o, ...o };
    for (let essai = 0; ; essai++) {
      if (signal && signal.aborted) throw new APIUserAbortError(undefined, null, "abandon");
      const c = new AbortController(); const couper = () => c.abort(); signal && signal.addEventListener("abort", couper);
      const t = setTimeout(couper, timeout);
      let r = null;
      try { r = await appeler(process.env.ANTHROPIC_BASE_URL + "/v1/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps), signal: c.signal }); } catch { /* coupure ou délai */ } finally { clearTimeout(t); }
      if (signal && signal.aborted) throw new APIUserAbortError(undefined, null, "abandon");
      if (r && r.ok) return r;
      if (essai >= maxRetries || (r && ![408, 409, 429].includes(r.status) && r.status < 500)) {
        if (!r) throw new APIConnectionError(undefined, null, "connexion");
        const j = await r.json().catch(() => null);
        throw new (r.status === 429 ? RateLimitError : APIError)(r.status, j);
      }
      const attente = r && Number(r.headers.get("retry-after"));
      if (r) await r.text();
      await dormir(attente > 0 ? attente * 1000 : 500 * 2 ** essai, signal);
    }
  }
  async creer(p, o) { return (await this.requete(p, o)).json(); }
  flux(p, o = {}) {
    const c = new AbortController(); o.signal && (o.signal.aborted ? c.abort() : o.signal.addEventListener("abort", () => c.abort()));
    const evenements = []; let reveil = () => {}; let fin = false; let faute = null;
    const f = { currentMessage: undefined, abort: () => c.abort() };
    const fini = (async () => {
      const r = await this.requete({ ...p, stream: true }, { ...o, signal: c.signal });
      let reste = ""; const dec = new TextDecoder();
      try {
        for await (const m of r.body) {
          reste += dec.decode(m, { stream: true });
          for (let i; (i = reste.indexOf("\\n\\n")) >= 0; reste = reste.slice(i + 2)) {
            const e = JSON.parse(reste.slice(0, i).split("data: ")[1]); const x = f.currentMessage;
            if (e.type === "error") throw new APIError(undefined, e);
            if (e.type === "message_start") f.currentMessage = e.message;
            else if (e.type === "content_block_start") x.content.push({ ...e.content_block, _j: "" });
            else if (e.type === "content_block_delta") { const b = x.content[e.index]; e.delta.type === "text_delta" ? (b.text += e.delta.text) : (b._j += e.delta.partial_json || ""); }
            else if (e.type === "content_block_stop") { const b = x.content[e.index]; if (b.type === "tool_use") b.input = JSON.parse(b._j || "{}"); delete b._j; }
            else if (e.type === "message_delta") { x.stop_reason = e.delta.stop_reason; Object.assign(x.usage, e.usage); }
            evenements.push(e); reveil();
          }
        }
      } catch (e) { throw c.signal.aborted ? new APIUserAbortError(undefined, null, "abandon") : e instanceof APIError ? e : new APIConnectionError(undefined, null, "coupure"); }
      return f.currentMessage;
    })();
    fini.then(() => ((fin = true), reveil()), (e) => ((faute = e), (fin = true), reveil()));
    f.finalMessage = () => fini;
    f[Symbol.asyncIterator] = async function* () { for (let i = 0; ; ) { if (i < evenements.length) yield evenements[i++]; else if (faute) throw faute; else if (fin) return; else await new Promise((ok) => (reveil = ok)); } };
    return f;
  }
}
Object.assign(Anthropic, { APIError, RateLimitError, AuthenticationError, PermissionDeniedError, APIConnectionError, APIUserAbortError, APIConnectionTimeoutError: APIConnectionError });
`;

// Assemble un fichier d'entrée (du code qui importe les fonctions) et le charge.
async function charger(entree) {
  const reel = process.env.SDK_REEL;
  const r = await esbuild.build({
    stdin: { contents: entree, resolveDir: FONCTIONS, loader: "ts" }, bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent",
    banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
    plugins: [{ name: "edge", setup(b) {
      b.onResolve({ filter: /^npm:@anthropic-ai\/sdk/ }, () => (reel ? { path: require.resolve(reel) } : { path: "sdk", namespace: "faux" }));
      b.onResolve({ filter: /^(npm|jsr):/ }, () => ({ path: "base", namespace: "faux" }));
      b.onLoad({ filter: /.*/, namespace: "faux" }, (a) => ({ contents: a.path === "sdk" ? PETIT_SDK : "export const createClient = () => globalThis.__base;" }));
    } }],
  });
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ia-edge-")), "f.mjs");
  fs.writeFileSync(f, r.outputFiles[0].text);
  return import(pathToFileURL(f).href);
}

// Le serveur : `pas` dit quoi répondre à chaque requête (la dernière règle se répète). Rend { corps } : les demandes reçues.
async function serveur() {
  const s = { corps: [], pas: [], ouverts: new Set() };
  const srv = http.createServer((q, r) => {
    let c = "";
    q.on("data", (d) => (c += d));
    q.on("end", () => {
      s.corps.push(JSON.parse(c));
      const p = s.pas[Math.min(s.corps.length - 1, s.pas.length - 1)];
      p(r, s.corps.at(-1));
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  s.jouer = (...pas) => ((s.corps.length = 0), (signaux.length = 0), (s.pas = pas));
  s.fermer = () => (srv.closeAllConnections(), srv.close());
  return s;
}
const refus = (status, type, entetes = {}) => (r) => (r.writeHead(status, { "content-type": "application/json", ...entetes }), r.end(JSON.stringify({ type: "error", error: { type, message: type } })));
const surcharge = refus(529, "overloaded_error");
const USAGE = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const texte = (t, usage = USAGE) => (r, c) => (r.writeHead(200, { "content-type": "application/json" }), r.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: c.model, content: [{ type: "text", text: t }], stop_reason: "end_turn", usage })));
// Un flux : `bloc` (texte ou appel d'outil) ; `fin` faux laisse le flux ouvert après son début ; `erreur` l'arrête par une surcharge.
const flux = (bloc, { usage = USAGE, fin = true, erreur = false } = {}) => (r, c) => {
  const e = (type, d) => r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  r.writeHead(200, { "content-type": "text/event-stream" });
  e("message_start", { message: { id: "m", type: "message", role: "assistant", model: c.model, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } });
  if (erreur) return e("error", { error: { type: "overloaded_error", message: "overloaded" } }), r.end();
  if (!fin && !bloc) return;
  const outil = typeof bloc !== "string";
  e("content_block_start", { index: 0, content_block: outil ? { type: "tool_use", id: "t1", name: bloc.name, input: {} } : { type: "text", text: "" } });
  e("content_block_delta", { index: 0, delta: outil ? { type: "input_json_delta", partial_json: JSON.stringify(bloc.input) } : { type: "text_delta", text: bloc } });
  if (!fin) return;
  e("content_block_stop", { index: 0 });
  e("message_delta", { delta: { stop_reason: outil ? "tool_use" : "end_turn" }, usage: { output_tokens: usage.output_tokens } });
  e("message_stop", {});
  r.end();
};

// Une fausse base : des tables en mémoire, les filtres simples, et le quota (une ligne du journal rend la plus ancienne place, comme la 231).
function base(tables) {
  const b = { tables, places: [], prises: 0, refus: new Set() }; // refus : les tables dont l'écriture échoue
  let n = 0;
  const requete = (nom) => {
    const t = (tables[nom] ||= []);
    let filtres = [], action = "lire", corps = null, un = false, tri = null, max = Infinity;
    const q = {};
    const f = (g) => (filtres.push(g), q);
    Object.assign(q, {
      select: () => q, range: () => q, or: () => q,
      eq: (c, v) => (c.includes(".") ? q : f((l) => l[c] === v)), neq: (c, v) => (c.includes(".") ? q : f((l) => l[c] !== v)), is: (c, v) => f((l) => (l[c] ?? null) === v),
      in: (c, v) => f((l) => v.includes(l[c])), not: (c, _o, v) => (c.includes(".") ? q : f((l) => (l[c] ?? null) !== v)),
      gte: (c, v) => (c.includes(".") ? q : f((l) => l[c] >= v)), lte: (c, v) => (c.includes(".") ? q : f((l) => l[c] <= v)), gt: (c, v) => f((l) => l[c] > v),
      order: (c, o = {}) => ((tri ||= [c, o.ascending === false ? -1 : 1]), q), limit: (x) => ((max = x), q),
      single: () => ((un = true), q), maybeSingle: () => ((un = true), q),
      insert: (x) => ((action = "inserer"), (corps = x), q), update: (x) => ((action = "modifier"), (corps = x), q), delete: () => ((action = "effacer"), q),
      then: (ok, non) => Promise.resolve().then(jouer).then(ok, non),
    });
    const jouer = () => {
      let l;
      if (action === "inserer" && b.refus.has(nom)) return { data: null, count: null, error: { code: "XX000", message: "refus" } };
      if (action === "inserer") {
        l = [].concat(corps).map((x) => ({ id: `${nom}-${++n}`, ...x }));
        t.push(...l);
        if (nom === "assistant_journal") b.places.shift();
      } else {
        l = t.filter((x) => filtres.every((g) => g(x)));
        if (action === "modifier") l.forEach((x) => Object.assign(x, corps));
        if (action === "effacer") tables[nom].splice(0, tables[nom].length, ...t.filter((x) => !l.includes(x)));
        if (tri) l = [...l].sort((x, y) => (x[tri[0]] < y[tri[0]] ? -1 : x[tri[0]] > y[tri[0]] ? 1 : 0) * tri[1]);
        l = l.slice(0, max);
      }
      return { data: un ? (l[0] ? { ...l[0] } : null) : l.map((x) => ({ ...x })), count: l.length, error: null };
    };
    return q;
  };
  b.from = requete;
  b.auth = { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) };
  b.rpc = async (nom, p) => {
    if (nom === "quota_ia_reserver") return b.places.push(`place-${++b.prises}`), { data: { ok: true, reservation: b.places.at(-1), en_vol_personne: 1 }, error: null };
    if (nom === "quota_ia_liberer") return (b.places = b.places.filter((x) => x !== p.p_reservation)), { data: null, error: null };
    if (["option_active", "banque_peut", "a_permission", "est_membre"].includes(nom)) return { data: true, error: null };
    if (nom === "permissions_dans") return { data: ["partenaires.lire", "dossiers.ecrire"], error: null };
    if (nom === "prendre_agent_conversation") return { data: { ok: true, jeton: "00000000-0000-4000-8000-0000000000f1" }, error: null };
    return { data: nom === "banque_budget" ? { appels_jour: 0 } : nom === "banque_masques_liste" ? [] : null, error: null };
  };
  return b;
}
module.exports = { VITESSE, accelerer, base, charger, flux, refus, serveur, signaux, surcharge, texte };
