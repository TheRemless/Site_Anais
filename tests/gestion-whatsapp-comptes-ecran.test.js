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

test("Réglages : qui a quel droit, comme whatsapp_peut (permission dans une entreprise du numéro, tous droits de portée toute, administratrice générale)", async () => {
  const { droitsWhatsAppParPersonne, etatDuCompte } = await import("../src/gestion/js/whatsapp-comptes-calc.mjs");
  const entites = [{ id: "e-sorties" }, { id: "e-courses" }];
  const roles = [
    { id: "r-tous", tous_droits: true, portee: "toute", permissions: [] },
    { id: "r-tous-mes", tous_droits: true, portee: "mes_dossiers", permissions: [] },
    { id: "r-rep", permissions: ["whatsapp.lire", "whatsapp.repondre"] },
    { id: "r-rien", permissions: ["dossiers.lire"] },
  ];
  const profils = [
    { user_id: "a", nom: "Ada", actif: true }, { user_id: "b", nom: "Béa", actif: true }, { user_id: "c", nom: "Céline", actif: true },
    { user_id: "d", nom: "Dan", actif: true }, { user_id: "e", nom: "Eve", actif: false }, { user_id: "g", nom: "Gina", actif: true, super_admin: true },
    { user_id: "h", nom: "Hors numéro", actif: true },
  ];
  const membres = [
    { user_id: "a", entite_id: "e-sorties", role_id: "r-tous" }, { user_id: "b", entite_id: "e-courses", role_id: "r-rep" },
    { user_id: "c", entite_id: "e-sorties", role_id: "r-rien" }, { user_id: "d", entite_id: "e-sorties", role_id: "r-tous-mes" },
    { user_id: "e", entite_id: "e-sorties", role_id: "r-tous" }, { user_id: "h", entite_id: "e-agence", role_id: "r-tous" },
  ];
  assert.deepEqual(droitsWhatsAppParPersonne({ entites, membres, roles, profils }).map((p) => [p.nom, p.droits.join("+")]), [["Ada", "lire+repondre+regler"], ["Béa", "lire+repondre"], ["Gina", "lire+repondre+regler"]]);
  assert.equal(etatDuCompte({ statut: "actif" }).libelle, "En service");
  assert.equal(etatDuCompte(null).cle, "a_connecter");
});

test("R400-10 : une lecture en échec des entreprises du numéro garde la liste précédente ; seule une table absente rend une liste vide", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/gestion/js/store-supabase.mjs", import.meta.url), "utf8");
  assert.match(src, /if \(error\) return \["42P01", "PGRST205"\]\.includes\(error\.code\) \? \[\] : null;/);
  assert.match(src, /whatsapp_compte_entites: compteEntites,/);
  const etat = (await import("node:fs")).readFileSync(new URL("../src/gestion/js/etat.mjs", import.meta.url), "utf8");
  assert.match(etat, /if \(b\.whatsapp_compte_entites === null\) return numeroCalcule\.liste;/);
});
