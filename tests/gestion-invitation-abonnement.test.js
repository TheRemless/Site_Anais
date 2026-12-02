// Fonction « invitation » et abonnement de l'agence (R452-17) : index.ts entier, exécuté avec de faux clients Supabase. Une agence en lecture seule ou
// suspendue ne crée aucun compte et reçoit « abonnement » ; une agence active, ou une base sans la migration 251, invite comme avant.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as mod from "node:module";
import { refusAbonnement } from "../supabase/functions/invitation/abonnement.js";
import { ERREURS_INVITATION, messageInvitation } from "../src/gestion/js/compte-calc.mjs";

const DOSSIER = new URL("../supabase/functions/invitation/", import.meta.url);
const ORG = "aaaaaaaa-0000-4000-8000-000000000001", ADMIN = "aaaaaaaa-0000-4000-8000-000000000003";

// Node 20 (CI) ne sait pas retirer les types : les annotations de ce fichier sont retirées à la main, et une nouvelle forme fait échouer l'import.
const sansTypes = mod.stripTypeScriptTypes || ((s) => s
  .replace(/(\(|, )(\w+): (?:Request|unknown|string|Record<string, unknown>|\{[^{}]*\})(?=[,)]| = )/g, "$1$2")
  .replace(/ as string\b/g, "")
  .replace(/\)!(?=[;,.)])/g, ")").replace(/\b(\w+)!\./g, "$1."));
let n = 0;
// Rend une fonction demander(corps) et la liste des écritures faites avec la clé de service.
async function fonction({ ecrit = { data: true, error: null }, admin = true, source = fs.readFileSync(new URL("index.ts", DOSSIER), "utf8") } = {}) {
  const ecritures = [], rpc = [];
  let servir = null;
  const personne = { auth: { getUser: async () => ({ data: { user: { id: ADMIN } }, error: null }) }, rpc: async (f) => (rpc.push(f), f === "organisation_ecrit" ? ecrit : { data: admin, error: null }) };
  const table = (t) => {
    const r = { data: t === "organisations" ? { langue: "fr" } : null, error: null, count: 0 };
    const q = { select: () => q, eq: (c, v) => ((r.data = t === "profils" && c === "user_id" && v === ADMIN ? { organisation_id: ORG } : r.data), q), in: () => q, gte: () => q, maybeSingle: async () => r, then: (f, g) => Promise.resolve(r).then(f, g) };
    for (const g of ["insert", "update", "upsert", "delete"]) q[g] = () => (ecritures.push(`${t} ${g}`), q);
    return q;
  };
  const service = { from: table, rpc: async () => ({ data: null, error: null }), auth: { admin: { generateLink: async () => (ecritures.push("compte créé"), { data: { user: { id: "nouveau" }, properties: { action_link: "https://lien.test" } }, error: null }) } } };
  const env = { SUPABASE_URL: "https://base.test", SUPABASE_ANON_KEY: "publique", SUPABASE_SERVICE_ROLE_KEY: "service", INVITATION_ORIGINES: "https://outil.test" };
  const cle = `__invitation${++n}`;
  globalThis[cle] = { createClient: (_, k) => (k === "service" ? service : personne), Deno: { env: { get: (k) => env[k] }, serve: (f) => void (servir = f) } };
  const js = sansTypes(source).replace(/import \{ createClient \} from "jsr:[^"]+";/, `const { createClient, Deno } = globalThis.${cle};`).replace(/from "\.\/([\w-]+\.js)"/g, (_, f) => `from "${new URL(f, DOSSIER).href}"`);
  await import(`data:text/javascript,${encodeURIComponent(js)}`);
  const demander = async (corps) => {
    const r = await servir(new Request("https://f.test", { method: "POST", headers: { authorization: "Bearer x", origin: "https://outil.test", "content-type": "application/json" }, body: JSON.stringify({ retour: "https://outil.test/", ...corps }) }));
    return { statut: r.status, ...(await r.json()) };
  };
  return { demander, ecritures, rpc };
}
const INVITER = { action: "inviter", email: "mara@exemple.test", nom: "Mara", langue: "fr", acces: [] };

test("lecture seule : refus « abonnement », aucun compte créé, rien d'écrit", async () => {
  const f = await fonction({ ecrit: { data: false, error: null } });
  assert.deepEqual(await f.demander(INVITER), { statut: 403, erreur: "abonnement" });
  assert.deepEqual(await f.demander(INVITER), { statut: 403, erreur: "abonnement" }, "le même refus à chaque fois");
  assert.deepEqual(f.ecritures, []);
});
test("suspendue : l'administration n'a plus de droit, la raison reste « abonnement »", async () => {
  const f = await fonction({ ecrit: { data: false, error: null }, admin: false });
  assert.deepEqual(await f.demander(INVITER), { statut: 403, erreur: "abonnement" });
  assert.deepEqual(f.ecritures, []);
});
test("agence active : l'invitation part comme avant ; un compte sans droit reste refusé", async () => {
  const f = await fonction();
  const r = await f.demander(INVITER);
  assert.equal(r.statut, 200);
  assert.equal(r.lien, "https://lien.test");
  assert.ok(f.ecritures.includes("compte créé") && f.ecritures.includes("profils upsert"));
  assert.deepEqual(await (await fonction({ admin: false })).demander(INVITER), { statut: 403, erreur: "droit_manquant" });
});
test("base sans la migration 251 : rien ne change ; une panne refuse au lieu de laisser passer", async () => {
  const sans = await fonction({ ecrit: { data: null, error: { code: "PGRST202" } } });
  assert.equal((await sans.demander(INVITER)).statut, 200);
  const panne = await fonction({ ecrit: { data: null, error: { code: "57014" } } });
  assert.deepEqual(await panne.demander(INVITER), { statut: 500, erreur: "base" });
  assert.deepEqual(panne.ecritures, []);
  assert.deepEqual(await refusAbonnement({ rpc: async () => ({ data: null, error: null }) }), { statut: 403, erreur: "abonnement" });
});
test("en lecture seule, les gestes de sécurité ne passent pas par ce refus", async () => {
  const f = await fonction({ ecrit: { data: false, error: null } });
  const r = await f.demander({ action: "lien_mot_de_passe", user_id: "aaaaaaaa-0000-4000-8000-000000000004" });
  assert.notEqual(r.erreur, "abonnement");
  assert.ok(!f.rpc.includes("organisation_ecrit"));
});
test("témoin : sans la garde, l'agence en lecture seule crée un compte", async () => {
  const source = fs.readFileSync(new URL("index.ts", DOSSIER), "utf8");
  const sans = source.replace(/    if \(refus\) return json\(\{ erreur: refus\.erreur \}, refus\.statut\);\n/, "");
  assert.notEqual(sans, source);
  const f = await fonction({ ecrit: { data: false, error: null }, source: sans });
  await f.demander(INVITER);
  assert.ok(f.ecritures.includes("compte créé"));
});
test("l'écran dit pourquoi, en clair", () => {
  assert.match(messageInvitation("abonnement"), /abonnement/);
  assert.ok(ERREURS_INVITATION.abonnement);
});
