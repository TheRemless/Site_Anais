// tests/deno/verifier.mjs : lecture des erreurs de Deno et plafonds. Le contrôle lui-même demande Deno et tourne dans la CI (job « fonctions »).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { lireErreurs, compter, ecarts, VERSION_DENO } from "./deno/verifier.mjs";

const { hausses } = createRequire(import.meta.url)("./aides-cliquet-base.js");
const ici = path.dirname(fileURLToPath(import.meta.url));

// Sortie réelle de Deno 2.1.4, raccourcie : la première erreur porte « error: », une erreur peut tenir sur plusieurs lignes.
const SORTIE = `Check file:///w/supabase/functions/agent/index.ts
error: TS2322 [ERROR]: Type 'string' is not assignable to type 'null | undefined'.
  const o = await verifierOptions(sb, { entiteId });
                                        ~~~~~~~~
    at file:///w/supabase/functions/agent/index.ts:194:55

TS18048 [ERROR]: 'numeroLu' is possibly 'undefined'.
  const duNumeroActif = !numeroLu.error;
                         ~~~~~~~~
    at file:///w/supabase/functions/agent/index.ts:227:26

TS2322 [ERROR]: Type 'a' is not assignable to type 'b'.
  Type 'c' is not assignable to type 'd'.
    at file:///w/supabase/functions/whatsapp/reponse.ts:84:1

    The expected type comes from property 'x'
    6   x?: null;
        at file:///w/supabase/functions/agent/unifie.js:6:3

Found 3 errors.`;

test("chaque erreur est lue une fois, avec son fichier, sa ligne et son code", () => {
  const e = lireErreurs(SORTIE);
  assert.deepEqual(e.map((x) => [x.fichier, x.ligne, x.code]), [["agent/index.ts", 194, "TS2322"], ["agent/index.ts", 227, "TS18048"], ["whatsapp/reponse.ts", 84, "TS2322"]]);
  assert.deepEqual(compter(e), { "agent/index.ts TS18048": 1, "whatsapp/reponse.ts TS2322": 1 }, "un paramètre « = null » d'un module .js ne compte pas");
  assert.deepEqual(ecarts(compter(e), { "whatsapp/reponse.ts TS2322": 2 }), [{ cle: "agent/index.ts TS18048", plafond: 0, constat: 1 }, { cle: "whatsapp/reponse.ts TS2322", plafond: 2, constat: 1 }]);
});

test("cliquet contre la base : une hausse ou une clé nouvelle est refusée, un fichier partagé embarqué en plus passe", () => {
  const base = { deno: { fonctions: { a: { "a/index.ts TS2322": 2, "commun.ts TS7006": 1 }, b: {} } } };
  const apres = (fonctions) => hausses(base, { deno: { fonctions } });
  assert.deepEqual(apres({ a: { "a/index.ts TS2322": 1, "commun.ts TS7006": 1 } }), []);
  assert.deepEqual(apres({ b: { "commun.ts TS7006": 1 } }), []);
  assert.equal(apres({ a: { "a/index.ts TS2322": 3 } }).length, 1);
  assert.equal(apres({ b: { "b/index.ts TS2304": 1 } }).length, 1);
});

test("la CI installe la version de Deno que le contrôle demande", () => {
  const ci = fs.readFileSync(path.join(ici, "../.github/workflows/ci.yml"), "utf8");
  assert.deepEqual([...ci.matchAll(/deno-version: '([^']+)'/g)].map((m) => m[1]), [VERSION_DENO]);
});
