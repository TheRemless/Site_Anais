// V-12 (audit du 02.12.2026) : un tarif importé avec « Adult price » et sans colonne d'unité facturait UN adulte pour deux au dossier.
// Le chemin entier : fichier lu, ligne préparée, import de la démo (les règles de la base), ligne de facture au choix de la prestation.
import test from "node:test";
import assert from "node:assert/strict";
import { devinerCorrespondance, preparerLignes, UNITES_IMPORT, uniteProposee } from "../src/gestion/js/import-calc.mjs";
import { ligneDepuisPrestation, quantiteParDefaut } from "../src/gestion/js/partenaires-calc.mjs";
import { totaux } from "../src/gestion/js/calc.mjs";

const ENTETES = ["Partner", "Tour", "Adult price", "Child price", "Net"];
const DONNEES = [["Rio Boats", "Douro cruise, 6 bridges", "18.50", "9", "12.50"]];
const prepare = (options = {}, entetes = ENTETES, donnees = DONNEES) => preparerLignes(donnees, devinerCorrespondance(entetes, "tarifs"), "tarifs", options);
// Ce que fait « Ajouter un service » (views/choix-prestation.mjs, qteDefaut) pour deux adultes au dossier.
const facture = (v, p = { adultes: 2, enfants: 0 }) => totaux({ lignes: [ligneDepuisPrestation({ id: "x", ...v }, null, { qte: quantiteParDefaut(v.unite, p) })] }).net;

test("V-12 : « Adult price » sans colonne d'unité, deux adultes sont facturés deux fois", () => {
  const [l] = prepare({ uniteDefaut: uniteProposee() });
  assert.deepEqual(l.erreurs, []);
  assert.equal(facture(l.valeurs), 37);
  assert.equal(facture(l.valeurs, { adultes: 3, enfants: 0 }), 55.5);
});

test("V-12 : sans réponse donnée, l'unité absente vaut « par personne », jamais « le groupe »", () => {
  const [l] = prepare();
  assert.equal(l.valeurs.unite, "pp");
  assert.equal(l.uniteSupposee, true);
  assert.equal(uniteProposee(), "pp");
});

test("V-12 : la réponse de l'aperçu s'applique aux lignes sans unité, pas aux autres", () => {
  const entetes = [...ENTETES, "Unit"];
  const lignes = prepare({ uniteDefaut: "boat" }, entetes, [["Rio Boats", "Private boat", "300", "", "", ""], ["Rio Boats", "Walking tour", "20", "", "", "per adult"]]);
  assert.deepEqual(lignes.map((l) => l.valeurs.unite), ["boat", "ad"]);
  assert.deepEqual(lignes.map((l) => !!l.uniteSupposee), [true, false]);
  assert.equal(facture(lignes[0].valeurs), 300, "un bateau privé reste un prix de bateau");
});

test("V-12 : chaque unité proposée est une unité de la base, et l'aperçu l'écrit sur la ligne", () => {
  for (const u of UNITES_IMPORT) {
    const [l] = prepare({ uniteDefaut: u });
    assert.equal(l.valeurs.unite, u);
    assert.match(l.resume, /18\.50 (par|per) /, l.resume);
  }
  assert.equal(prepare({ uniteDefaut: "n'importe quoi" })[0].valeurs.unite, "pp");
});

test("V-12 : clients et partenaires ne reçoivent pas d'unité", () => {
  assert.equal("unite" in preparerLignes([["Costa", ""]], ["nom", "prenom"], "clients", { uniteDefaut: "pp" })[0].valeurs, false);
});
