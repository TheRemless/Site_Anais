// Relectures de l'assemblage (10.12.2026) : deux cartes pour un même service, montants internes dans une procédure, retour sans prix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { doublonPossible } from "../src/gestion/js/agent-calc.mjs";
import { raisonRefus } from "../supabase/functions/agent/procedures-regles.js";

const service = (o = {}) => ({ texte: "Private transfer", offre: { genre: "prestation", id: "p1" }, date: "2026-12-10", lieu_pickup: "Villa Exemple", vers: "Hotel Plage Exemple", ...o });
const dossier = (id, services, o = {}) => ({ id, genre: "dossier", statut: "proposee", donnees: { client: { nom: "Camille Exemple" }, services }, ...o });
const resa = (id, s, o = {}) => ({ id, genre: "reservation", statut: "proposee", donnees: { dossier_id: "d1", service: s }, ...o });

test("une carte refaite sans un service ou à une autre date : les deux le disent, aucune ne part avec « Tout valider »", () => {
  const a = dossier("a", [service(), service({ texte: "Cooking class", offre: { genre: "prestation", id: "p2" }, lieu_pickup: "", vers: "" })]);
  const b = dossier("b", [service()]);
  assert.ok(doublonPossible(a, [a, b]) && doublonPossible(b, [a, b]));
  const x = resa("x", service());
  const y = resa("y", service({ date: "2026-12-11" }));
  assert.ok(doublonPossible(x, [y, x]) && doublonPossible(y, [y, x]), "carte retenue affichée après sa correction");
  assert.ok(doublonPossible(y, [{ ...x, statut: "validee" }, y]), "une fois l'une validée, l'autre le dit encore");
});

test("ni un aller et son retour, ni deux services différents, ni deux clients, ni une carte écartée ne sont un doublon", () => {
  const aller = resa("a", service());
  const retour = resa("b", service({ date: "2026-12-14", lieu_pickup: "Hotel Plage Exemple", vers: "Villa Exemple" }));
  assert.ok(!doublonPossible(aller, [aller, retour]));
  const a = dossier("a", [service()]);
  assert.ok(!doublonPossible(a, [a, dossier("b", [service({ texte: "Cooking class", offre: { genre: "prestation", id: "p2" }, lieu_pickup: "", vers: "" })])]));
  assert.ok(!doublonPossible(a, [a, dossier("b", [service()], { donnees: { client: { nom: "Alex Exemple" }, services: [service()] } })]));
  assert.ok(!doublonPossible(a, [a, dossier("b", [service()], { statut: "ecartee" })]));
});

test("procédures : un montant interne écrit avec des séparateurs ou en pourcentage est refusé, le texte ordinaire passe", () => {
  for (const t of ["net 1 500 THB", "commission 1'500", "nets: 1,500", "commission : 8 %", "marge 1.500", "8 % de commission", "1 500 net"]) assert.equal(raisonRefus(t), "montant_interne", t);
  for (const t of ["5. A commission is never written in a message.", "Demander le nombre de personnes et l'heure.", "Pickup 30 minutes before the ferry."]) assert.equal(raisonRefus(t), null, t);
});

test("« Vérifier avant » d'un aller-retour : rien ne s'ouvre tant que le retour n'a pas son prix et son programme", () => {
  const src = readFileSync(new URL("../src/gestion/js/views/agent.mjs", import.meta.url), "utf8");
  const f = src.slice(src.indexOf("async function ouvrirReservation(c)"));
  assert.match(f.slice(0, 900), /retourSansPrix\(vuAvant\.retour\)[\s\S]*?if \(manqueRetour\) return[\s\S]*?prendrePourFenetre/);
});
