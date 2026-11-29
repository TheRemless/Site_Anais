// Vague 2 de l'Assistant (29.11.2026) : un essai par fiche de l'audit produit corrigée (AS-01 à AS-14, design D2 à D10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---- AS-01 : demandes d'amélioration réservées à l'organisation éditrice ----------------------------------------------------------
test("AS-01 : l'organisation éditrice suit la règle de organisation_editrice() (compte éditeur, sinon la plus ancienne)", async () => {
  const { organisationEditrice, estEditrice } = await import("../supabase/functions/agent/editrice.js");
  const organisations = [
    { id: "org-b", created_at: "2026-05-01" },
    { id: "org-a", created_at: "2026-01-01" },
  ];
  assert.equal(organisationEditrice({ profils: [], organisations }), "org-a");
  const profils = [{ user_id: "u1", organisation_id: "org-b", plateforme: true, actif: true, created_at: "2026-06-01" }];
  assert.equal(organisationEditrice({ profils, organisations }), "org-b");
  // Un compte éditeur sans organisation ou inactif ne compte pas.
  assert.equal(organisationEditrice({ profils: [{ ...profils[0], actif: false }], organisations }), "org-a");
  assert.equal(organisationEditrice({ profils: [{ ...profils[0], organisation_id: null }], organisations }), "org-a");
  assert.equal(estEditrice("org-b", { profils, organisations }), true);
  assert.equal(estEditrice("org-a", { profils, organisations }), false);
  // Lecture impossible ou organisation inconnue : non, rien de public ne part.
  assert.equal(estEditrice("org-b", null), false);
  assert.equal(estEditrice(null, { profils, organisations }), false);
});

function fauxClaude(reponses) {
  const vus = [];
  return {
    vus,
    beta: {
      messages: {
        stream(p) {
          vus.push(p.tools.map((t) => t.name));
          const r = reponses.shift();
          return { async *[Symbol.asyncIterator]() {}, finalMessage: async () => r };
        },
      },
    },
  };
}

test("AS-01 : hors organisation éditrice, proposer_amelioration n'est pas envoyé à Claude et un appel est refusé", async () => {
  const { tourner } = await import("../supabase/functions/agent/boucle.js");
  const appel = { type: "tool_use", id: "t1", name: "proposer_amelioration", input: { titre: "x", besoin: "y", changements: ["z"] } };
  const fin = { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: {}, model: "m" };
  for (const editrice of [false, true]) {
    const anthropic = fauxClaude([{ content: [appel], stop_reason: "tool_use", usage: {}, model: "m" }, fin]);
    const gardes = [];
    await tourner({
      anthropic,
      systeme: "s",
      contexte: "",
      messages: [],
      ctx: { editrice, permissions: ["reglages.ecrire", "dossiers.lire"], historique: [], fichiers: [], reglages: {}, charger: async () => [] },
      memo: {},
      garder: async (role, contenu) => gardes.push({ role, contenu }),
      garderCarte: async (c) => ({ id: "c1", ...c }),
      envoyer: async () => {},
      appels: [],
    });
    assert.equal(anthropic.vus[0].includes("proposer_amelioration"), editrice, `outil envoyé quand editrice=${editrice}`);
    const resultat = gardes.find((g) => g.role === "user").contenu[0];
    if (!editrice) assert.match(resultat.content, /outil_non_permis/);
    else assert.doesNotMatch(resultat.content, /outil_non_permis/);
  }
});

test("AS-01 : la fonction « ameliorations » refuse hors de l'organisation éditrice, l'écran le dit, sans prénom dans les statuts", () => {
  const f = lire("supabase/functions/ameliorations/index.ts");
  assert.match(f, /estEditrice\(/);
  assert.match(f, /reserve_editrice/);
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /reserve_editrice: N_\(/);
  assert.doesNotMatch(a, /N_\("Prête, Jérémy relit"\)|N_\("En attente de Jérémy"\)/);
  const i = lire("supabase/functions/agent/index.ts");
  assert.match(i, /const ctx = \{ editrice,/);
});

// ---- AS-04 : le choix de fichier caché n'élargit plus la page -------------------------------------------------------------------
test("AS-04 : un champ .visuellement-cache garde 1 px malgré la règle des champs (page de 390 px pour 375 sans la règle)", () => {
  const css = lire("src/gestion/css/app.css");
  const regle = css.match(/input\.visuellement-cache:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)[^{]*\{([^}]*)\}/);
  assert.ok(regle, "règle au moins aussi précise que celle des champs");
  for (const d of ["width: 1px", "min-height: 0", "padding: 0"]) assert.ok(regle[1].includes(d), d);
  // Elle vient après la règle des champs (même spécificité ou plus).
  assert.ok(css.indexOf("input.visuellement-cache:not(") > css.indexOf('input:not([type="checkbox"]):not([type="radio"]), select, textarea {'));
  assert.match(lire("src/gestion/js/views/agent-pieces.mjs"), /type: "file"[^}]*class: "visuellement-cache"/);
});
