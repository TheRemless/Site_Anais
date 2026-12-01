// Un siège n'est jamais une personne (Jérémy, 01.12.2026) : « 2 adults, 2 children, 1 baby seat » ajoutait un bébé au groupe, imprimé sur
// la Booking confirmation (« 2 adults, 2 children, 1 baby (1 baby seat) »). Données fictives.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lirePersonnes, lireLibre, siegesDemande } from "../src/gestion/js/demande-calc.mjs";
import { bebesDemandes } from "../src/gestion/js/operations-calc.mjs";
import { champsCreation } from "../src/gestion/js/creation-voucher-calc.mjs";
import { OUTILS } from "../supabase/functions/agent/outils.js";

const ici = path.dirname(fileURLToPath(import.meta.url));
const lire = (f) => fs.readFileSync(path.join(ici, "..", f), "utf8");
const gens = (t) => lirePersonnes(t);
// Une phrase sur les sièges seuls n'est pas une demande (lireLibre rend null) : elle suit une demande de transfert.
const sieges = (t) => siegesDemande(lireLibre(`Taxi from Krabi Airport to Koh Lanta on 12 December, 2 adults. ${t}`, "2026-12-01"));

test("un siège n'ajoute ni bébé ni enfant au groupe", () => {
  const attendu = { adultes: 2, enfants: 2, bebes: 0 };
  for (const t of [
    "2 adults, 2 children, 1 baby seat",
    "2 adults, 2 children, 2 baby seats",
    "2 adults 2 kids, we need 1 infant seat",
    "2 adults, 2 children (1 baby car seat)",
    "2 adults and 2 children + one babyseat",
    "1 child seat please, 2 adults and 2 children",
    "1 kid's car seat, 2 adults and 2 kids",
    "1 siège enfant, 2 adultes et 2 enfants",
    "2 adultes, 2 enfants, 1 siège auto bébé",
  ]) assert.deepEqual(gens(t), attendu, t);
  assert.deepEqual(gens("price for 2 child seats please, we are 2 adults"), { adultes: 2, enfants: 0, bebes: 0 });
  assert.deepEqual(gens("3 people, 1 car seat"), { adultes: 3, enfants: 0, bebes: 0 });
});

test("un bébé annoncé comme une personne reste compté", () => {
  assert.deepEqual(gens("2 adults, 2 children, 1 baby"), { adultes: 2, enfants: 2, bebes: 1 });
  assert.deepEqual(gens("2 adults, 1 baby, 1 baby seat"), { adultes: 2, enfants: 0, bebes: 1 });
  assert.deepEqual(gens("2 adults, a car seat for 1 baby"), { adultes: 2, enfants: 0, bebes: 1 });
});

test("le nombre de sièges est lu par type", () => {
  const cas = [
    ["2 adults, 2 children, 2 baby seats", 0, 2],
    ["1 child seat and 2 baby seats", 1, 2],
    ["two child seats", 2, 0],
    ["we need a baby seat", 0, 1],
    ["baby seat please", 0, 1],
    ["1 infant seat", 0, 1],
    ["1 baby car seat", 0, 1],
    ["a car seat", 1, 0],
    ["a car seat for the baby", 0, 1],
    ["1 child seat and 1 booster", 2, 0],
    ["2 sièges bébé", 0, 2],
    ["1 siège auto", 1, 0],
    ["un siège pour bébé", 0, 1],
    ["2 rehausseurs", 2, 0],
    // Le nombre écrit après le siège (« Child seats: 2 », « baby seat x2 »), jamais quand il compte des personnes.
    ["Child seats: 2", 2, 0],
    ["baby seat x2", 0, 2],
    ["baby seat: 2 adults", 0, 1],
    ["a car seat for 1 baby", 0, 1],
    // Un nombre ne passe ni d'une ligne à l'autre, ni d'un libellé au suivant.
    ["Child seats: 2\nBaby seats: 1", 2, 1],
    ["child seats: 2 baby seats: 1", 2, 1],
    ["Children: 2\nBaby seat: 1", 0, 1],
    ["Adults: 2\nbaby seat", 0, 1],
    ["We need: 2 baby seats", 0, 2],
    // Une durée n'est pas un nombre de sièges, et une question n'est pas un refus.
    ["baby seat x 3 days", 0, 1],
    ["siège enfant x 2 jours", 1, 0],
    ["No baby seat? We need one", 0, 1],
    // Une liste « siège nombre siège nombre » : chaque nombre suit son siège.
    ["child seat 2 baby seat 1", 2, 1],
    ["baby seat 1 child seat 3", 3, 1],
    ["2 child seats 3 baby seats", 2, 3],
    // La même demande répétée ne s'additionne pas.
    ["1 baby seat please. Is the baby seat free?", 0, 1],
    ["2 child seats. So 2 child seats, thanks", 2, 0],
  ];
  for (const [t, enfant, bebe] of cas) assert.deepEqual(sieges(t), { sieges: enfant, sieges_bebe: bebe }, t);
});

test("un siège refusé n'est pas demandé", () => {
  for (const t of ["no baby seat needed", "we don't need a child seat", "without car seat", "child seat not needed", "sans siège enfant", "pas besoin de siège bébé"])
    assert.deepEqual(sieges(t), { sieges: 0, sieges_bebe: 0 }, t);
  assert.deepEqual(sieges("no problem, 1 baby seat"), { sieges: 0, sieges_bebe: 1 });
});

test("le champ « Bébés » se montre dès qu'un bébé est noté, pour pouvoir le corriger", () => {
  assert.equal(bebesDemandes("transfert", { trajet: false, bebes: 1 }), true);
  assert.equal(bebesDemandes("bateau", { bebes: 1 }), true);
  assert.equal(bebesDemandes("transfert", { trajet: false, bebes: 0 }), false);
  assert.equal(bebesDemandes("transfert"), false);
  assert.ok(champsCreation({ type: "transfert" }, { taxi: true, bebes: 1 }).includes("bebes"), "Taxi");
  assert.ok(champsCreation({ type: "transfert" }, { bebes: 1 }).includes("bebes"), "Secret, hors trajet");
  assert.equal(champsCreation({ type: "billet" }, { bebes: 1 }).filter((c) => c === "bebes").length, 1);
  assert.ok(!champsCreation({ type: "transfert" }, { taxi: true }).includes("bebes"), "sans bébé, l'écran ne change pas");
  assert.match(lire("src/gestion/js/views/reservations.mjs"), /bebesDemandes\(type, \{ trajet: !!r\.trajet_id, bebes: p\.bebes \}\)/);
  assert.match(lire("src/gestion/js/views/champs-voucher.mjs"), /champsCreation\(service, \{ taxi, bebes: s\.bebes \}\)/);
});

test("« Changer le jour, l'heure ou les personnes » montre aussi un bébé déjà noté", () => {
  const vue = lire("src/gestion/js/views/prestataire.mjs");
  assert.match(vue, /p\.bebes > 0 \? champ\(tr\("Bébés"\), bebes\) : null/);
  assert.match(vue, /p\.bebes > 0 \? \{ bebes: nombre\(bebes\) \} : \{\}/);
});

test("l'Assistant reçoit la même règle", () => {
  const dossier = OUTILS.find((o) => o.name === "proposer_dossier").input_schema.properties;
  assert.match(dossier.bebes.description, /siège bébé.*pas un bébé/i);
  assert.match(dossier.enfants.description, /siège.*pas/i);
  assert.match(dossier.services.items.properties.enfants.description, /siège.*pas/i);
  for (const f of ["supabase/functions/agent/prompt.js", "supabase/functions/assistant/calc.js"]) assert.match(lire(f), /Un siège n'est jamais une personne/, f);
});
