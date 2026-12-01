// Étiquettes et filtres d'entreprise de l'écran WhatsApp (lot L10, src/gestion/js/whatsapp-comptes-calc.mjs) : seulement quand le numéro
// sert plusieurs entreprises (décision de Jérémy du 01.12.2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { entreprisesDuNumero, etiquettesAffichees, filtresEntreprises, etiquetteDe } from "../src/gestion/js/whatsapp-comptes-calc.mjs";

const ENT = [
  { id: "e-agence", nom: "Agence Exemple Voyages", ordre: 1 },
  { id: "e-sorties", nom: "Sorties Exemple Co., Ltd", ordre: 2 },
  { id: "e-courses", nom: "Courses Exemple", ordre: 3 },
];

test("deux entreprises sur le numéro : un nom court chacune, dans l'ordre, le nom complet à défaut", () => {
  const liste = entreprisesDuNumero(ENT, [{ entite_id: "e-courses", libelle: "Courses" }, { entite_id: "e-sorties", libelle: " Sorties " }]);
  assert.deepEqual(liste.map((e) => e.id), ["e-sorties", "e-courses"], "l'entreprise hors du numéro n'y est pas, l'ordre des entreprises est gardé");
  assert.deepEqual(etiquettesAffichees(liste).map((e) => e.libelle), ["Sorties", "Courses"]);
  assert.deepEqual(filtresEntreprises(liste).map((f) => [f.valeur, f.libelle]), [["entite:e-sorties", "Sorties"], ["entite:e-courses", "Courses"]]);
  assert.equal(etiquetteDe(liste, "e-courses"), "Courses");
  assert.equal(etiquetteDe(liste, null), null, "à trier : pas d'étiquette d'entreprise");
  const sansNom = entreprisesDuNumero(ENT, [{ entite_id: "e-courses", libelle: null }, { entite_id: "e-sorties", libelle: "" }]);
  assert.deepEqual(etiquettesAffichees(sansNom).map((e) => e.libelle), ["Sorties Exemple Co., Ltd", "Courses Exemple"]);
});

test("une seule entreprise sur le numéro : ni étiquette ni filtre", () => {
  const liste = entreprisesDuNumero(ENT, [{ entite_id: "e-agence", libelle: "Agence" }]);
  assert.equal(liste.length, 1);
  assert.deepEqual(etiquettesAffichees(liste), []);
  assert.deepEqual(filtresEntreprises(liste), []);
  assert.equal(etiquetteDe(liste, "e-agence"), null);
  assert.deepEqual(filtresEntreprises(entreprisesDuNumero(ENT, [])), [], "aucun compte : rien");
});
