// Chaque problème de l'Assistant corrigé devient un cas ici (cas/*.json, tout est fictif). `npm run rejeu` les joue seuls ; `npm test` aussi.
// Un cas en brouillon (scripts/incident-vers-cas.mjs, à relire) est annoncé, jamais compté comme réussi.
import { test, after } from "node:test";
import { lireCas, rejouer, DOSSIER_CAS } from "./banc.mjs";

after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

// REJEU_CAS : un seul cas (scripts/verifier-incident.mjs).
const seul = process.env.REJEU_CAS || "";
const cas = lireCas(process.env.REJEU_DOSSIER || DOSSIER_CAS).filter((c) => !seul || c.id === seul);

test("le banc de rejeu a des cas", { skip: !!seul }, async () => {
  const assert = await import("node:assert/strict");
  assert.default.ok(cas.length >= 4);
});
for (const c of cas) test(`rejeu : ${c.id} — ${c.titre}`, { todo: c.brouillon ? "brouillon à relire" : false, skip: c.brouillon ? "brouillon à relire" : false }, () => rejouer(c));
