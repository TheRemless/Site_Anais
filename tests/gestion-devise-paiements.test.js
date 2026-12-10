// tests/gestion-devise-paiements.test.js : les paiements d'un dossier n'ont pas de devise à eux, ils prennent celle de la facture (sinon du
// devis, sinon de l'entreprise). Tant qu'un paiement est noté, aucun geste ne doit changer cette devise : CHF 280 reçus devenaient EUR 280.
const test = require("node:test");
const assert = require("node:assert/strict");

const charge = () => import("../src/gestion/js/devise-paiements-calc.mjs");

const doc = (type, devise, date = "2026-11-01", id = `${type}-${devise}-${date}`) => ({ id, type, date_emission: date, created_at: date, contenu: devise ? { devise } : {} });
const PAIE = [{ id: "p", montant: 280 }];

test("devise du dossier : la dernière facture, sinon le dernier devis, sinon l'entreprise", async () => {
  const { deviseDuDossier } = await charge();
  assert.equal(deviseDuDossier([], "CHF"), "CHF");
  assert.equal(deviseDuDossier([doc("devis", "EUR")], "CHF"), "EUR");
  assert.equal(deviseDuDossier([doc("devis", "EUR"), doc("facture", "CHF")], "THB"), "CHF");
  assert.equal(deviseDuDossier([doc("facture", "CHF", "2026-01-01"), doc("facture", "EUR", "2026-02-01")], "THB"), "EUR");
  // La facture locale est une copie pour la comptabilité : elle ne dit pas dans quelle monnaie le client a payé.
  assert.equal(deviseDuDossier([doc("devis", "CHF"), doc("facture_locale", "THB")], "CHF"), "CHF");
  // Un ancien document sans devise écrite suit l'entreprise.
  assert.equal(deviseDuDossier([doc("facture", "")], "CHF"), "CHF");
});

test("matrice : chaque geste qui ferait changer la devise d'un dossier encaissé est refusé, les autres passent", async () => {
  const { refusDevise } = await charge();
  const devis = doc("devis", "CHF", "2026-10-01", "d");
  const facture = doc("facture", "CHF", "2026-11-01", "f");
  const avec = (x, devise) => ({ ...x, contenu: { ...x.contenu, devise } });
  const cas = [
    ["changer la devise de la facture", [devis, facture], [devis, avec(facture, "EUR")], true],
    ["changer la devise du devis seul document", [devis], [avec(devis, "EUR")], true],
    ["changer la devise du devis quand la facture fait foi", [devis, facture], [avec(devis, "EUR"), facture], false],
    ["créer une facture dans une autre devise", [devis], [devis, avec(facture, "EUR")], true],
    ["créer une facture dans la même devise", [devis], [devis, facture], false],
    ["créer le premier document dans une autre devise que l'entreprise", [], [avec(facture, "EUR")], true],
    ["supprimer la facture, le devis est dans une autre devise", [avec(devis, "EUR"), facture], [avec(devis, "EUR")], true],
    ["supprimer la facture, le devis est dans la même devise", [devis, facture], [devis], false],
    ["supprimer le dernier document d'un dossier en euros", [avec(facture, "EUR")], [], true],
    ["modifier une ligne sans toucher à la devise", [facture], [{ ...facture, contenu: { devise: "CHF", lignes: [1] } }], false],
    ["ancien document sans devise, écrite avec la devise de l'entreprise", [doc("facture", "", "2026-11-01", "f")], [facture], false],
    ["ajouter une facture locale en bahts", [facture], [facture, doc("facture_locale", "THB")], false],
    ["revenir de euros à francs, version restaurée", [avec(facture, "EUR")], [facture], true],
  ];
  for (const [nom, avant, apres, refuse] of cas) {
    const r = refusDevise({ documentsAvant: avant, documentsApres: apres, paiements: PAIE, deviseEntreprise: "CHF" });
    assert.equal(!!r, refuse, nom);
    // Sans paiement, tout passe.
    assert.equal(refusDevise({ documentsAvant: avant, documentsApres: apres, paiements: [], deviseEntreprise: "CHF" }), null, `${nom} (sans paiement)`);
  }
  assert.deepEqual(refusDevise({ documentsAvant: [facture], documentsApres: [avec(facture, "EUR")], paiements: PAIE, deviseEntreprise: "CHF" }), { avant: "CHF", apres: "EUR" });
});

test("un remboursement qui ramène le reçu à zéro compte encore : ses montants restent dans la devise du dossier", async () => {
  const { refusDevise } = await charge();
  const f = doc("facture", "CHF", "2026-11-01", "f");
  const r = refusDevise({ documentsAvant: [f], documentsApres: [{ ...f, contenu: { devise: "EUR" } }], paiements: [{ montant: 100 }, { montant: -100 }], deviseEntreprise: "CHF" });
  assert.deepEqual(r, { avant: "CHF", apres: "EUR" });
});
