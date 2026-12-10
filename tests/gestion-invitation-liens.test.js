// Fonction « invitation » : lien de mot de passe d'un compte (liens.js), avec un faux client Supabase.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { alerterLien, lienDeMotDePasse } from "../supabase/functions/invitation/liens.js";
import { adresseDuCompte, suppressionPermise } from "../supabase/functions/invitation/calc.js";

const ORG = "org-a", U = "u1", ADMIN = "admin";
const monde = ({ profil = {}, compte = {}, rendu = U, erreurCompte = null } = {}) => {
  const appels = { liens: [], refus: 0 };
  const p = profil && { user_id: U, email: "a@exemple.test", nom: "Mara", langue: "fr", plateforme: false, organisation_id: ORG, ...profil };
  const service = {
    from: (t) => (assert.equal(t, "profils"), { select: () => ({ eq: (c, v) => (assert.equal(c, "user_id"), { maybeSingle: async () => ({ data: p && v === p.user_id ? p : null, error: null }) }) }) }),
    auth: { admin: {
      getUserById: async (id) => (erreurCompte ? { data: { user: null }, error: erreurCompte } : { data: { user: { id, email: "a@exemple.test", ...compte } }, error: null }),
      generateLink: async (d) => (appels.liens.push(d), { data: { user: { id: rendu }, properties: { action_link: "https://lien.test" } }, error: null }),
    } },
  };
  const demander = (plus = {}) => lienDeMotDePasse({ service, userId: U, organisation: ORG, appelant: ADMIN, retour: "https://outil.test/", refuser: async () => void appels.refus++, ...plus });
  return { appels, demander };
};

test("un compte de l'organisation reçoit son lien, à l'adresse du service d'authentification", async () => {
  const m = monde({ profil: { email: "A@Exemple.test " } });
  assert.deepEqual(await m.demander(), { ok: true, lien: "https://lien.test", compte: U, dejaConnecte: false, email: "a@exemple.test", nom: "Mara", langue: "fr" });
  assert.deepEqual(m.appels.liens, [{ type: "recovery", email: "a@exemple.test", options: { redirectTo: "https://outil.test/" } }]);
  assert.equal(m.appels.refus, 0);
});

test("adresse du profil et adresse du compte différentes ou absentes : aucun lien, un refus noté", async () => {
  for (const cas of [{ profil: { email: "b@exemple.test" } }, { profil: { email: null } }, { compte: { email: "" } }, { compte: { id: "u2" } }]) {
    const m = monde(cas);
    assert.deepEqual(await m.demander(), { ok: false, erreur: "compte_a_verifier", statut: 409 });
    assert.equal(m.appels.liens.length, 0);
    assert.equal(m.appels.refus, 1);
  }
});

test("le lien d'un autre compte n'est jamais rendu", async () => {
  const m = monde({ rendu: "u2" });
  const r = await m.demander();
  assert.deepEqual(r, { ok: false, erreur: "compte_a_verifier", statut: 409 });
  assert.ok(!("lien" in r));
});

test("compte inconnu, d'une autre organisation, sans organisation ou de l'éditeur : même réponse, aucun lien", async () => {
  for (const cas of [{ profil: null }, { profil: { organisation_id: "org-b" } }, { profil: { organisation_id: null } }, { profil: { plateforme: true } }, { erreurCompte: { message: "x" } }]) {
    const m = monde(cas);
    assert.deepEqual(await m.demander(), { ok: false, erreur: "personne_inconnue", statut: 404 });
    assert.equal(m.appels.liens.length, 0);
  }
  assert.equal((await monde({ profil: { organisation_id: null } }).demander({ organisation: null })).erreur, "personne_inconnue");
  assert.equal((await monde({ profil: { plateforme: true } }).demander({ appelant: U })).ok, true, "son propre compte");
});

test("règles pures : adresse du compte, compte de l'éditeur hors de la gestion d'une organisation", () => {
  assert.equal(adresseDuCompte({ user_id: U, email: "a@x.test" }, { id: U, email: "A@x.test" }), "a@x.test");
  assert.equal(adresseDuCompte({ user_id: U, email: "" }, { id: U, email: "" }), null);
  assert.equal(suppressionPermise({ appelant: ADMIN, cible: { user_id: U, organisation_id: ORG, plateforme: true }, superAdminsActifs: 2, organisation: ORG }).erreur, "personne_inconnue");
});

test("index.ts ne crée un lien de mot de passe que par liens.js et n'écrit pas d'adresse dans un refus", () => {
  const src = fs.readFileSync("supabase/functions/invitation/index.ts", "utf8");
  assert.doesNotMatch(src, /type: "recovery"/);
  assert.equal((src.match(/await lienDeMotDePasse\(\{/g) || []).length, 2);
  assert.match(src, /noterClient\("lien_refuse", "", cible\.user_id\)/);
  assert.match(src, /noter\("lien_refuse", "", lu\.userId\)/);
});

test("un lien créé pour une autre personne prévient l'administration, jamais pour soi, et une alerte impossible n'arrête rien", async () => {
  const appels = [];
  const service = { rpc: async (f, p) => (appels.push([f, p]), { error: null }) };
  const base = { service, organisation: ORG, appelant: ADMIN, compte: U };
  assert.equal(await alerterLien({ ...base, dejaConnecte: true }), true);
  assert.equal(await alerterLien({ ...base, dejaConnecte: false }), true);
  assert.equal(await alerterLien({ ...base, compte: ADMIN, dejaConnecte: true }), false);
  assert.deepEqual(appels, [["alerter_compte", { p_org: ORG, p_evenement: "lien", p_sauf: [ADMIN], p_compte: U }], ["alerter_compte", { p_org: ORG, p_evenement: "lien", p_sauf: [ADMIN, U], p_compte: U }]]);
  const muet = console.error; console.error = () => {};
  try {
    assert.equal(await alerterLien({ ...base, service: { rpc: async () => ({ error: { code: "PGRST202" } }) } }), false);
    assert.equal(await alerterLien({ ...base, service: { rpc: async () => { throw new Error("réseau"); } } }), false);
  } finally { console.error = muet; }
  const src = fs.readFileSync("supabase/functions/invitation/index.ts", "utf8");
  assert.equal((src.match(/await alerterLien\(\{/g) || []).length, 2);
  assert.match(src, /noter\("lien_mot_de_passe", r\.nom, r\.compte, \{ expire_le \}\)/);
  assert.match(src, /noterClient\("lien_mot_de_passe", r\.nom, r\.compte\)/);
  assert.doesNotMatch(src, /noter(Client)?\([^;]*(email|\.email)/, "aucune adresse au journal des comptes");
});
