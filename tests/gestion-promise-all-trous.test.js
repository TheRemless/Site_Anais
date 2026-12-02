// Relecture R400-01 : « const [a, b] = await Promise.all([x,, y]) » laisse un trou (undefined) et décale les noms ; une double virgule dans
// agent/index.ts faisait rendre 500 à l'Assistant. Chaque « const [...] = await Promise.all([...]) » des fonctions edge : aucun trou, autant
// de noms que d'éléments. Le TypeScript est d'abord réduit en JavaScript (esbuild), puis lu par acorn.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { transformSync } from "esbuild";
import * as acorn from "acorn";

const RACINE = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const fichiers = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(path.join(d, e.name)) : /\.(ts|js)$/.test(e.name) ? [path.join(d, e.name)] : []));

function ecarts(source, nom) {
  const js = nom.endsWith(".ts") ? transformSync(source, { loader: "ts", format: "esm" }).code : source;
  const arbre = acorn.parse(js, { ecmaVersion: "latest", sourceType: "module", allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true });
  const sortie = [];
  const voir = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(voir);
    if (n.type === "VariableDeclarator" && n.id && n.id.type === "ArrayPattern" && n.init && n.init.type === "AwaitExpression") {
      const appel = n.init.argument;
      const pa = appel && appel.type === "CallExpression" && appel.callee.type === "MemberExpression" && appel.callee.object.name === "Promise" && appel.callee.property.name === "all";
      const tableau = pa && appel.arguments[0];
      if (tableau && tableau.type === "ArrayExpression") {
        if (tableau.elements.some((x) => x === null)) sortie.push(`${nom} : trou dans Promise.all`);
        if (!n.id.elements.some((x) => x && x.type === "RestElement") && n.id.elements.length > tableau.elements.length) sortie.push(`${nom} : ${n.id.elements.length} noms pour ${tableau.elements.length} éléments`);
      }
    }
    for (const k of Object.keys(n)) if (k !== "type") voir(n[k]);
  };
  voir(arbre);
  return sortie;
}

test("R400-01 : aucun Promise.all des fonctions edge n'a de trou ni plus de noms que d'éléments", () => {
  const tout = fichiers(path.join(RACINE, "supabase/functions")).flatMap((f) => ecarts(fs.readFileSync(f, "utf8"), path.relative(RACINE, f)));
  assert.deepEqual(tout, []);
});

test("R400-01 : le contrôle voit la double virgule", () => {
  assert.equal(ecarts("const [a, b, c] = await Promise.all([x(), , y()]);", "x.ts").length, 1);
  assert.equal(ecarts("const [a, b, c] = await Promise.all([x(), y()]);", "x.ts").length, 1);
  assert.deepEqual(ecarts("const [a, b] = await Promise.all([x(), y()]);", "x.ts"), []);
});
