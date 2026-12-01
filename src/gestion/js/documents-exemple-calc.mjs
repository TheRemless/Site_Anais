// MR-07 (audit du 29.11.2026) : le document d'exemple de l'aperçu des réglages, dans la langue des documents de l'entreprise, avec sa devise
// et sa numérotation. Logique pure, testée dans tests/gestion-l7-documents.test.js.
import { CONTENU_DEFAUT, nouvelleLigne } from "./defauts.mjs";
import { nouvelleRef } from "./calc.mjs";
import { langueDocuments } from "./documents-reglages-calc.mjs";

const TEXTES = {
  fr: { periode: "DU 2 AU 12 DÉCEMBRE", titre: "Titre du document", prestation: "Prestation d'exemple", intro: "comprenant:", puces: ["premier détail", "second détail"], supplement: "Supplément d'exemple", remise: "exemple", prenom: "Prénom", nom: "Nom", adresse: "1 rue de l'Exemple\n00000 Ville" },
  en: { periode: "2 TO 12 DECEMBER", titre: "Document title", prestation: "Sample service", intro: "including:", puces: ["first detail", "second detail"], supplement: "Sample extra", remise: "sample", prenom: "First name", nom: "Last name", adresse: "1 Sample Street\n00000 City" },
};

// `sur_mesure` : l'aperçu est un devis (une facture sinon). La référence suit la numérotation réglée ; ZTP (initiales et date) garde
// « EXEMPLE-0001 », sa référence d'aperçu d'avant le lot.
export function exempleDocument(r, { aujourdhui, sur_mesure = false }) {
  const langue = langueDocuments(r);
  const t = TEXTES[langue];
  const sequence = r.numerotation && r.numerotation.mode === "sequence";
  const ref = sequence ? nouvelleRef({ numerotation: r.numerotation, prenom: "", nom: "", dateIso: aujourdhui, pays: "", refsExistantes: [] }) : "EXEMPLE-0001";
  const modele = r.dossier.modele_bandeau.replace("{PAYS}", (r.listes.pays[0] || "").toUpperCase()).replace("{PERIODE}", t.periode).replace(/^[\s-]+|[\s-]+$/g, "");
  const doc = {
    date_emission: aujourdhui,
    contenu: {
      ...CONTENU_DEFAUT(),
      // La langue principale, sauf chez une entreprise anglaise hors sur mesure : son aperçu était déjà en anglais explicite (rendu identique).
      langue: sur_mesure || langue === "fr" ? "" : "en",
      devise: r.devise || "",
      bandeau: modele || t.titre,
      colonnes: "detail",
      variante: (r.textes.variantes[0] || {}).id || "",
      lignes: [nouvelleLigne("bloc", { libelle: t.prestation, intro: t.intro, puces: [...t.puces], unite: 100, qte: 2 }), nouvelleLigne("ligne", { libelle: t.supplement, montant: 50 }), nouvelleLigne("remise", { libelle: t.remise, pct: 10 })],
    },
  };
  return { type: sur_mesure ? "devis" : "facture", doc, dossier: { ref }, client: { civilite: r.listes.civilites[0] || "", prenom: t.prenom, nom: t.nom, adresse: t.adresse, telephone: "+00 00 000 00 00" } };
}
