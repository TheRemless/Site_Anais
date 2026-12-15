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
  // (depuis le lot 2 : seulement si un compte a été ajouté, jamais par-dessus une explication commencée).
  assert.match(VUE, /ferme: \(\) => \{[\s\S]{0,200}ecran\.compteId = ecran\.compteId \|\| premierCompte\(\);\s+if \(change && !\(ecran\.d && saisieEnCours\(\)\)\) naviguer\(adresse\(\)\);/);
  assert.match(VUE, /change = true;\s+retirerAvertissements\(\);\s+toast\(tr\("Compte ajouté"\)\)/);
});

test("défaut 3 : les dates AAAA-MM-JJ écrites par l'IA s'affichent au format de l'outil", async () => {
  const { datesLisibles } = await CALC();
  const f = (iso) => iso.split("-").reverse().join("/");
  assert.equal(datesLisibles("L'entrée de 25,00 THB le 2026-11-15 et celle du 2026-11-08.", f), "L'entrée de 25,00 THB le 15/11/2026 et celle du 08/11/2026.");
  assert.equal(datesLisibles("Montant 1 250 000, réf. 20261115123", f), "Montant 1 250 000, réf. 20261115123");
  assert.equal(datesLisibles(null, f), "");
  for (const champ of ["q.question", "p.raison"]) assert.ok(VUE.includes(`lisible(${champ})`), champ);
});

test("défaut 8a : la devise proposée pour un nouveau compte vient des comptes de l'organisation ou de la devise du pays, jamais de la devise de facturation", async () => {
  const { deviseCompteProposee } = await CALC();
  const reglages = { devise: "CHF", facture_locale: { devise: "THB" } };
  assert.equal(deviseCompteProposee([], reglages), "THB");
  assert.equal(deviseCompteProposee([{ devise: "usd", actif: true }], reglages), "USD");
  assert.equal(deviseCompteProposee([], { devise: "CHF" }), "", "rien de sûr : à choisir");
  assert.ok(!/value: \(etat\.db\.reglages \|\| \{\}\)\.devise/.test(VUE));
  assert.ok(VUE.includes("deviseCompteProposee([...ecran.comptes.filter((c) => c.entite_id === entreprise.value), ...ecran.comptes]"), "l'entreprise choisie d'abord");
});

test("défaut 8b : la fiche de salaire créée depuis une ligne du relevé prend la devise du compte", async () => {
  const { lienSalaire } = await CALC();
  const { lireParametres } = await import("../src/gestion/js/salaires-calc.mjs");
  const lien = lienSalaire({ id: "00000000-0000-4000-8000-000000000001", date: "2026-11-30", montant: -19995 }, 5, "THB");
  assert.equal(lien, "#/salaires/nouveau?mouvement=00000000-0000-4000-8000-000000000001&date=2026-11-30&montant=19995&frais=5&devise=THB");
  assert.equal(lireParametres(lien).devise, "THB");
  assert.deepEqual(lireParametres("#/salaires/nouveau?devise=xx1").ignores, ["devise"]);
  const salaires = fs.readFileSync(require.resolve("../src/gestion/js/views/salaires.mjs"), "utf8");
  assert.match(salaires, /devise: params\.devise \|\| modele\?\.devise \|\| regl\.devise/);
  assert.ok(VUE.includes(".reduce((t, x) => t + Math.abs(Number(x.montant)), 0), devise())) }"), "le lien porte la devise du compte");
});

test("questions de l'IA (15.12.2026) : plus d'onglet, le doute suit le mouvement et disparaît une fois le mouvement réglé", () => {
  assert.doesNotMatch(VUE, /ongletQuestions|"questions", tr\(/);
  assert.match(VUE, /m\.statut !== "a_expliquer" && m\.statut !== "propose"\) \? \[\]/);
  // Une ancienne adresse « vue=questions » ouvre les mouvements.
  assert.match(VUE, /onglet: \["depenses", "mois"\]\.includes\(params\.get\("vue"\)\)/);
});
