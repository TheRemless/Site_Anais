// Refonte fidèle à la maquette D (07.12.2026) : la barre latérale courte ne perd aucune entrée, l'écran porteur reste allumé, l'origine d'une fiche
// garde une seule forme, l'aide des raccourcis s'ouvre.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { partagerMenu, parentDe } from "../src/gestion/js/coque-calc.mjs";

const lire = (f) => fs.readFileSync(new URL(`../src/gestion/js/${f}`, import.meta.url), "utf8");
const groupes = [
  { titre: "Opérations", items: ["tableau", "reservations", "soir", "taches"].map((cle) => ({ cle })) },
  { titre: "Ventes", items: ["agent", "agent-historique", "dossiers", "clients", "catalogue"].map((cle) => ({ cle })) },
  { titre: "Prestataires", items: ["partenaires", "tarifs"].map((cle) => ({ cle })) },
  { titre: "Finances", items: [{ cle: "comptabilite" }] },
  { titre: "Pilotage", items: ["retours", "reglages", "admin"].map((cle) => ({ cle })) },
];
const cles = (l) => l.map((e) => e.cle);

test("barre latérale : six écrans de tous les jours dans l'ordre de la maquette, Réglages à part, rien de perdu", () => {
  const { principales, reglages, autres } = partagerMenu(groupes);
  assert.deepEqual(cles(principales), ["tableau", "dossiers", "clients", "partenaires", "comptabilite", "agent"]);
  assert.equal(reglages.cle, "reglages");
  const tout = new Set(groupes.flatMap((g) => cles(g.items)));
  const montre = [...cles(principales), reglages.cle, ...autres.flatMap((g) => cles(g.items))];
  assert.equal(montre.length, tout.size, "aucune entrée en double");
  assert.deepEqual(new Set(montre), tout, "aucune entrée perdue");
  assert.ok(autres.every((g) => g.items.length), "pas de groupe vide");
});

test("barre latérale : l'agence montre Catalogue, une entreprise sans argent ni assistant n'a pas de trou", () => {
  assert.deepEqual(cles(partagerMenu(groupes, { agence: true }).principales), ["tableau", "dossiers", "clients", "catalogue", "comptabilite", "agent"]);
  const sans = partagerMenu([{ titre: "x", items: [{ cle: "tableau" }, { cle: "dossiers" }, { cle: "clients" }] }]);
  assert.deepEqual(cles(sans.principales), ["tableau", "dossiers", "clients"]);
  assert.equal(sans.reglages, null);
  assert.deepEqual(sans.autres, []);
});

test("écran porteur : Partenaires sur Tarifs, Dossiers sur les demandes, Argent sur Statistiques, Aujourd'hui sur la Feuille du jour", () => {
  assert.equal(parentDe("tarifs"), "partenaires");
  assert.equal(parentDe("demandes"), "dossiers");
  assert.equal(parentDe("analyses"), "comptabilite");
  assert.equal(parentDe("feuille"), "tableau");
  assert.equal(parentDe("soir"), "tableau");
  assert.equal(parentDe("journal"), null);
});

test("origine de la fiche : la coque écrit la même clé et la même forme que fiche-origine.mjs", async () => {
  const cle = lire("fiche-origine.mjs").match(/const CLE = "([^"]+)"/)[1];
  const app = lire("app.mjs");
  assert.equal((app.match(new RegExp(`"${cle}"`, "g")) || []).length, 2, "lue puis écrite par la coque");
  assert.match(app, /JSON\.stringify\(\{ libelle: [^}]*, href: ici, ids \}\)/);
  const { voisins } = await import("../src/gestion/js/fiche-origine.mjs");
  assert.deepEqual(voisins({ href: "#/", ids: ["a", "b", "c"] }, "b"), { precedent: "a", suivant: "c", rang: 2, total: 3 });
  assert.equal(voisins({ href: "#/", ids: ["a"] }, "z"), null);
});

test("aide des raccourcis : le module chargé à l'ouverture importe tout ce qu'il appelle (relecture du 07.12.2026)", () => {
  const aide = lire("coque-aide.mjs");
  const importes = new Set([...aide.matchAll(/import \{([^}]+)\}/g)].flatMap((m) => m[1].split(",").map((x) => x.trim())));
  for (const f of ["moduleActif", "modeTaxi", "modeExcursions", "h", "modal", "tr", "N_"]) if (new RegExp(`\\b${f}\\(`).test(aide)) assert.ok(importes.has(f), f);
  const plus = lire("coque-plus.mjs");
  const importesPlus = new Set([...plus.matchAll(/import \{([^}]+)\}/g)].flatMap((m) => m[1].split(",").map((x) => x.trim())));
  for (const f of ["entitesAccessibles", "changerEntite", "moduleActif", "modeExcursions", "modeTaxi", "h", "modal", "icone", "tr"]) if (new RegExp(`\\b${f}\\(`).test(plus)) assert.ok(importesPlus.has(f), f);
});
