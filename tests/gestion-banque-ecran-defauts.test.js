// Défauts de l'écran Banque relevés en production le 01.12.2026 (premier relevé importé). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const acorn = require("acorn");

const CALC = () => import("../src/gestion/js/banque-calc.mjs");
const VUE = fs.readFileSync(require.resolve("../src/gestion/js/views/banque.mjs"), "utf8");

test("défaut 1 : aucun replaceChildren de l'écran ne reçoit un « null » (il s'écrirait « null » à l'écran)", () => {
  const arbre = acorn.parse(VUE, { ecmaVersion: "latest", sourceType: "module" });
  const nulle = (n) => n && n.type === "Literal" && n.value === null;
  const peutEtreNul = new Set();
  const appels = [];
  (function parcourir(n) {
    if (!n || typeof n.type !== "string") return;
    if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init && n.init.type === "ConditionalExpression" && (nulle(n.init.consequent) || nulle(n.init.alternate))) peutEtreNul.add(n.id.name);
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === "replaceChildren") appels.push(n);
    for (const v of Object.values(n)) (Array.isArray(v) ? v : [v]).forEach((x) => x && typeof x.type === "string" && parcourir(x));
  })(arbre);
  const fautifs = appels.flatMap((a) => a.arguments.filter((x) => nulle(x) || (x.type === "Identifier" && peutEtreNul.has(x.name)) || (x.type === "ConditionalExpression" && (nulle(x.consequent) || nulle(x.alternate)))).map((x) => VUE.slice(x.start, x.end).slice(0, 60)));
  assert.deepEqual(fautifs, []);
});

test("défaut 2 : l'adresse de l'écran ne porte jamais « compte=null »", async () => {
  const { adresseBanque } = await CALC();
  assert.equal(adresseBanque({ compteId: null, periode: "2026-11", onglet: "mouvements" }), "#/banque?mois=2026-11&vue=mouvements");
  assert.equal(adresseBanque({ compteId: "c-1", periode: "2026-11", onglet: "questions" }), "#/banque?compte=c-1&mois=2026-11&vue=questions");
  // Fermer « Comptes » après le premier compte : l'écran prend ce compte, l'adresse le dit.
  assert.match(VUE, /ferme: \(\) => \(\(ecran\.compteId = ecran\.compteId \|\| premierCompte\(\)\), naviguer\(adresse\(\)\)\)/);
});

test("défaut 3 : les dates AAAA-MM-JJ écrites par l'IA s'affichent au format de l'outil", async () => {
  const { datesLisibles } = await CALC();
  const f = (iso) => iso.split("-").reverse().join("/");
  assert.equal(datesLisibles("L'entrée de 25,00 THB le 2026-11-15 et celle du 2026-11-08.", f), "L'entrée de 25,00 THB le 15/11/2026 et celle du 08/11/2026.");
  assert.equal(datesLisibles("Montant 1 250 000, réf. 20261115123", f), "Montant 1 250 000, réf. 20261115123");
  assert.equal(datesLisibles(null, f), "");
  for (const champ of ["q.question", "p.raison"]) assert.ok(VUE.includes(`lisible(${champ})`), champ);
});
