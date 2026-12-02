// Un avoir pour la fiduciaire imprimait sa ligne « - THB 50 » puis « TOTAL THB 0 » (en production depuis le 28.11.2026, e182ef6c) : la borne à
// zéro du reste à payer, posée pour un reçu qui dépasse le dû (migration 131), effaçait aussi un net négatif. Montants et noms inventés.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
const { totaux } = await import("../src/gestion/js/calc.mjs");
const { contenuDepuisFacture, reglagesFiduciaire } = await import("../src/gestion/js/fiduciaire-calc.mjs");
const { renderDocument } = await import("../src/gestion/js/document.mjs");
const { completerReglages } = await import("../src/gestion/js/defauts.mjs");

const reglages = completerReglages({ emetteur: { nom: "Agence Exemple" }, devise: "THB", fonctionnement: "excursions" });
const piece = (o) => ({ id: "f", numero: "INV-1", type: "facture", montant: 50, devise: "THB", libelle: "Commission", date_facture: "2026-12-02", destinataire: { nom: "Partenaire Exemple" }, emetteur: {}, ...o });
// Même appel que views/fiduciaire-pdf.mjs (feuilleFacture). Rend le montant de la barre finale.
const barre = (f) => {
  const { doc, client, dossier } = contenuDepuisFacture(f);
  const n = renderDocument({ type: "facture", doc, dossier, client, reglages: reglagesFiduciaire(reglages, f), recu: 0 });
  return n.querySelector(".barre.fonce .barre-valeur").textContent;
};

test("avoir de 50 : la barre du total dit - THB 50, comme sa ligne", () => {
  assert.equal(barre(piece({ type: "avoir", numero: "CN-1", montant: -50, avoir_de_numero: "INV-1" })), "- THB 50");
});

test("avoir partiel, à décimales : le total est celui de l'avoir, jamais zéro", () => {
  assert.equal(barre(piece({ type: "avoir", numero: "CN-2", montant: -750.5, avoir_de_numero: "INV-1" })), "- THB 750.50");
  assert.equal(barre(piece({})), "THB 50", "la facture d'origine ne bouge pas");
});

test("la borne de la migration 131 reste : un reçu au-delà du dû n'imprime jamais un reste négatif", () => {
  const l = (montant) => ({ lignes: [{ kind: "ligne", montant }] });
  assert.equal(totaux(l(100), 130).reste, 0, "130 reçus pour 100 dus : le trop-perçu paie les services sur place");
  assert.equal(totaux(l(0), 400).reste, 0, "tout est payé sur place, un acompte est noté");
  assert.equal(totaux(l(100), 100).reste, 0);
  assert.equal(totaux(l(100), 40).reste, 60);
  assert.equal(totaux(l(100)).reste, 100);
  assert.equal(totaux(l(-50), 10).reste, 0, "un net négatif avec un paiement noté : inchangé");
  assert.equal(totaux(l(-50)).reste, -50);
});

test("choix du 02.12.2026 : un devis ou une facture client dont les remises dépassent les lignes garde un total de zéro", () => {
  const remise = (r) => ({ lignes: [{ kind: "ligne", montant: 100 }, { kind: "remise", ...r }] });
  const t = totaux(remise({ montant: 130 }));
  assert.deepEqual([t.sousTotal, t.net, t.reste], [100, -30, 0], "l'exception vise les avoirs, pas une remise mal saisie");
  assert.equal(totaux(remise({ pct: 120 })).reste, 0);
  assert.equal(totaux(remise({ montant: 130 }), 20).reste, 0);
  assert.equal(totaux({ lignes: [{ kind: "remise", montant: 30 }] }).reste, 0, "une remise seule");
});
