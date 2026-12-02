// tests/deno/verifier.mjs : lecture des erreurs de Deno et plafonds. Le contrôle lui-même demande Deno et tourne dans la CI (job « fonctions »).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { contournements, lireErreurs, listes, enPlus, VERSION_DENO } from "./deno/verifier.mjs";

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
  assert.deepEqual(listes([e, e]), { "agent/index.ts": ["TS18048 'numeroLu' is possibly 'undefined'."], "whatsapp/reponse.ts": ["TS2322 Type 'a' is not assignable to type 'b'."] }, "un paramètre « = null » ne compte pas, deux fonctions qui embarquent le même fichier non plus");
});

test("R433-05 : une erreur corrigée n'en autorise pas une autre du même code, une répétition non plus", () => {
  const e = (message, fichier = "a/index.ts", code = "TS2322") => ({ code, message, fichier, ligne: 1 });
  const avant = listes([[e("un"), e("un"), e("deux")]]);
  assert.deepEqual(enPlus(listes([[e("un"), e("un"), e("trois")]]), avant), [{ fichier: "a/index.ts", erreur: "TS2322 trois" }]);
  assert.deepEqual(enPlus(listes([[e("un"), e("un"), e("un")]]), avant), [{ fichier: "a/index.ts", erreur: "TS2322 un" }]);
  assert.deepEqual(enPlus(listes([[e("deux")]]), avant), []);
  const js = (code, message) => e(message, "a/calc.js", code);
  assert.deepEqual(Object.keys(listes([[js("TS2339", "Property 'x' does not exist"), js("TS2554", "Expected 0 arguments, but got 1.")]])), [], "ce que TypeScript devine mal d'un module sans annotations");
  assert.deepEqual(listes([[js("TS2362", "The left-hand side"), js("TS2554", "Expected 2 arguments, but got 1.")]])["a/calc.js"].length, 2);
});

test("cliquet contre la base : la liste ne peut que raccourcir", () => {
  const base = { deno: { erreurs: { "a.ts": ["TS1 x", "TS1 x", "TS2 y"] } } };
  const apres = (erreurs) => hausses(base, { deno: { erreurs } }).length;
  assert.equal(apres({ "a.ts": ["TS1 x"] }), 0);
  assert.equal(apres({ "a.ts": ["TS1 x", "TS1 z"] }), 1, "échangée contre une autre");
  assert.equal(apres({ "a.ts": ["TS1 x", "TS1 x", "TS1 x"] }), 1);
  assert.equal(apres({ "b.ts": ["TS2 y"] }), 1);
});

test("la CI installe la version de Deno que le contrôle demande", () => {
  const ci = fs.readFileSync(path.join(ici, "../.github/workflows/ci.yml"), "utf8");
  assert.deepEqual([...ci.matchAll(/deno-version: '([^']+)'/g)].map((m) => m[1]), [VERSION_DENO]);
});

test("R433-12 et R433-14 : rien ne fait taire ni ne dévie les contrôles des fonctions", (t) => {
  assert.deepEqual(contournements(path.join(ici, "..")), []);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "contournements-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const essai = (fichiers) => {
    fs.rmSync(path.join(d, "supabase"), { recursive: true, force: true });
    for (const [f, x] of Object.entries({ "functions/a/index.ts": "export {};\n", ...fichiers })) (fs.mkdirSync(path.dirname(path.join(d, "supabase", f)), { recursive: true }), fs.writeFileSync(path.join(d, "supabase", f), x));
    return contournements(d).length;
  };
  assert.equal(essai({}), 0);
  assert.equal(essai({ "functions/a/index.ts": "// deno-lint-ignore no-explicit-any\nexport const x: any = 1; /* deno-lint-ignore no-explicit-any -- raison */\n" }), 0);
  for (const x of ["// @ts-nocheck", "//@ts-ignore", "/* @ts-expect-error essai */", "/** @ts-ignore */", "// deno-lint-ignore-file", "// deno-lint-ignore no-dupe-keys", "// deno-lint-ignore no-explicit-any no-dupe-keys", "// deno-lint-ignore"]) assert.equal(essai({ "functions/_socle/x.js": `${x}\nexport const a = 1;\n` }), 1, x);
  for (const f of ["functions/a/deno.json", "functions/deno.jsonc", "functions/import_map.json", "functions/a/package.json", "functions/a/.npmrc"]) assert.equal(essai({ [f]: "{}" }), 1, f);
  assert.equal(essai({ "config.toml": '[functions.a]\nentrypoint = "./functions/a/main.ts"\nimport_map = "./x.json"\n' }), 2);
});
