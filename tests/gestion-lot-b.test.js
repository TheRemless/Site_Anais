// Lot B de l'audit du quotidien (07.12.2026) : relancer un devis sans réponse ou un acompte pas payé, ne jamais copier un message avec ses
// accolades, saisir l'e-mail au moment d'envoyer, modifier un rappel avant le Point du soir. Données fictives seulement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { relanceDuDossier, variablesRelance, derniereRelance, TITRES_RELANCE, MESSAGE_RELANCE_DEVIS, MESSAGE_RELANCE_ACOMPTE, usageParDefaut, aDesVariables, relancesConnues } from "../src/gestion/js/messages-calc.mjs";
import { remplirGabarit } from "../src/gestion/js/operations-calc.mjs";

const reglages = { fonctionnement: "sur_mesure", devise: "CHF", conditions: { acompte_pct: 50, delai_jours: 10, relance_jours: 7 }, paiement: { texte: "IBAN fictif" } };
const AJD = "2026-12-07";
const resume = (extra = {}, dossier = {}) => ({ statut: "devis_envoye", total: 840, recu: 0, reste: 840, devise: "CHF", devisEnvoyeLe: "2026-11-28", pct: null, dossier: { id: "d1", ref: "XX20261128", accepte_le: null, annule: false, ...dossier }, ...extra });

test("devis envoyé sans réponse : relance proposée, dès l'envoi, Agence seulement", () => {
  assert.deepEqual(relanceDuDossier({ resume: resume(), reglages, aujourdhui: AJD }), { type: "devis", envoyeLe: "2026-11-28" });
  assert.equal(relanceDuDossier({ resume: resume({ devisEnvoyeLe: null }), reglages, aujourdhui: AJD }), null);
  assert.equal(relanceDuDossier({ resume: resume(), reglages: { ...reglages, fonctionnement: "excursions" }, aujourdhui: AJD }), null);
  assert.equal(relanceDuDossier({ resume: resume({ statut: "sans_suite" }), reglages, aujourdhui: AJD }), null);
  assert.equal(relanceDuDossier({ resume: resume({ statut: "annule" }, { annule: true }), reglages, aujourdhui: AJD }), null);
  assert.equal(relanceDuDossier({ resume: resume({ statut: "brouillon", devisEnvoyeLe: null }), reglages, aujourdhui: AJD }), null);
});

test("acompte : relance seulement une fois l'échéance passée, pour le montant qui manque", () => {
  const accepte = (d, extra = {}) => resume({ statut: "accepte", ...extra }, { accepte_le: d });
  assert.deepEqual(relanceDuDossier({ resume: accepte("2026-11-20"), reglages, aujourdhui: AJD }), { type: "acompte", echeance: "2026-11-30", montant: 420 });
  assert.deepEqual(relanceDuDossier({ resume: accepte("2026-11-20", { recu: 100 }), reglages, aujourdhui: AJD }).montant, 320);
  assert.equal(relanceDuDossier({ resume: accepte("2026-12-01"), reglages, aujourdhui: AJD }), null, "pas encore échu");
  assert.equal(relanceDuDossier({ resume: accepte("2026-11-27"), reglages, aujourdhui: AJD }), null, "échéance aujourd'hui");
  assert.equal(relanceDuDossier({ resume: accepte("2026-11-20", { pct: 0 }), reglages, aujourdhui: AJD }), null, "aucun acompte demandé");
});

test("les messages de relance se remplissent entièrement, sans accolade ni paragraphe vide", () => {
  for (const [m, r] of [[MESSAGE_RELANCE_DEVIS, resume()], [MESSAGE_RELANCE_ACOMPTE, resume({ statut: "accepte" }, { accepte_le: "2026-11-20" })]]) {
    const relance = relanceDuDossier({ resume: r, reglages, aujourdhui: AJD });
    const texte = remplirGabarit(m.corps, variablesRelance({ resume: r, relance, client: { prenom: "Ada" }, reglages, entreprise: { nom: "Agence Exemple" } }));
    assert.doesNotMatch(texte, /\{\w+\}/, m.id);
    assert.match(texte, /^Bonjour Ada,/);
    assert.match(texte, /XX20261128/);
    assert.match(texte, /Bonne journée,\nAgence Exemple$/);
    assert.doesNotMatch(texte, /, et /, "jamais de virgule avant « et »");
  }
  const acompte = variablesRelance({ resume: resume({ statut: "accepte" }, { accepte_le: "2026-11-20" }), relance: { type: "acompte", echeance: "2026-11-30", montant: 420 }, client: {}, reglages, entreprise: {} });
  assert.match(acompte.acompte, /420/);
  assert.equal(acompte.bonjour, "Bonjour,");
  assert.equal(acompte.signature, "");
});

test("dernière relance : la tâche faite la plus récente de ce dossier et de ce genre", () => {
  const taches = [
    { dossier_id: "d1", titre: TITRES_RELANCE.devis, fait: true, echeance: "2026-12-01" },
    { dossier_id: "d1", titre: TITRES_RELANCE.devis, fait: true, echeance: "2026-12-05" },
    { dossier_id: "d1", titre: TITRES_RELANCE.acompte, fait: true, echeance: "2026-12-06" },
    { dossier_id: "d1", titre: TITRES_RELANCE.devis, fait: false, echeance: "2026-12-20" },
    { dossier_id: "d2", titre: TITRES_RELANCE.devis, fait: true, echeance: "2026-12-07" },
  ];
  assert.equal(derniereRelance(taches, "d1", "devis"), "2026-12-05");
  assert.equal(derniereRelance(taches, "d1", "solde"), "");
  assert.equal(derniereRelance(null, "d1", "devis"), "");
});

test("le bouton WhatsApp de la fiche propose d'abord la relance qui correspond à l'état", () => {
  assert.equal(usageParDefaut({ agence: true, relance: "devis" }), "relance_devis");
  assert.equal(usageParDefaut({ agence: true, relance: "acompte" }), "relance_acompte");
  assert.equal(usageParDefaut({ agence: true, enRetard: true }), "relance_solde");
  assert.equal(usageParDefaut({ agence: true, relance: "devis", demande: "confirmation" }), "confirmation");
});

test("un message avec des variables ne se copie pas tel quel", () => {
  assert.equal(aDesVariables("Bonjour {prenom},"), true);
  assert.equal(aDesVariables("Merci et à bientôt !"), false);
  assert.equal(aDesVariables(""), false);
});

test("relances anciennes : relues au-delà d'un mois, le dernier mois suit ce qui est chargé (une note retirée disparaît)", () => {
  const note = (echeance) => ({ dossier_id: "d1", titre: TITRES_RELANCE.devis, fait: true, echeance });
  assert.equal(derniereRelance(relancesConnues([], [note("2026-10-20")], AJD), "d1", "devis"), "2026-10-20");
  assert.equal(derniereRelance(relancesConnues([], [note("2026-12-07")], AJD), "d1", "devis"), "", "retirée depuis la lecture");
  assert.equal(derniereRelance(relancesConnues([note("2026-12-01")], [note("2026-10-20")], AJD), "d1", "devis"), "2026-12-01");
});
