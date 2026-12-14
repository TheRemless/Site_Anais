// Types de partenaires réglés par l'agence et zone (src/gestion/js/types-partenaires-calc.mjs).
const test = require("node:test");
const assert = require("node:assert/strict");

const charger = () => import("../src/gestion/js/types-partenaires-calc.mjs");

test("sans réglage, la liste d'avant ; « Autres » existe toujours", async () => {
  const t = await charger();
  assert.deepEqual(t.typesPartenaires({}).map((x) => x.cle), ["mer", "activite", "location", "transport", "autre"]);
  assert.equal(t.typesPartenaires({}).find((x) => x.cle === "transport").route, true);
  const propres = t.typesPartenaires({ partenaires: { types: [{ cle: "t_spa001", nom: "Spa" }, { cle: "t_spa001", nom: "Doublon" }, { cle: "Koh Samui", nom: "x" }] } });
  assert.deepEqual(propres.map((x) => x.cle), ["t_spa001", "autre"]);
  assert.equal(t.nomType(propres[0]), "Spa");
  assert.equal(t.nomType(propres[1]), "Autres");
});

test("un type supprimé ou inconnu tombe dans « Autres » ; une ville rangée dans le groupe se lit comme la zone", async () => {
  const t = await charger();
  const types = t.typesPartenaires({});
  assert.equal(t.typeDuPartenaire({ groupe: "t_efface" }, types).cle, "autre");
  assert.equal(t.zoneDe({ groupe: "Koh Samui", contact: {} }), "Koh Samui");
  assert.equal(t.zoneDe({ groupe: "mer", contact: { zone: "Krabi" } }), "Krabi");
  assert.equal(t.zoneDe({ groupe: "t_efface1", contact: {} }), "");
  assert.equal(t.zoneDe({ groupe: "", contact: {} }), "");
  assert.deepEqual(t.zonesDe([{ groupe: "Krabi" }, { contact: { zone: "krabi" } }, { contact: { zone: "Ao Nang" } }]), ["Ao Nang", "Krabi"]);
});

test("les noms sont obligatoires et uniques", async () => {
  const t = await charger();
  assert.ok(t.erreurTypes([{ cle: "t_aaaaaa", nom: "" }]));
  assert.ok(t.erreurTypes([{ cle: "t_aaaaaa", nom: "Spa" }, { cle: "t_bbbbbb", nom: " spa " }]));
  assert.ok(t.erreurTypes([{ cle: "autre", nom: "" }, { cle: "t_bbbbbb", nom: "Autres" }]));
  assert.equal(t.erreurTypes([{ cle: "mer", nom: "" }, { cle: "t_bbbbbb", nom: "Spa" }]), null);
  assert.match(t.nouvelleCleType([]), /^t_[a-z0-9]{6}$/);
});

test("la mention technique ne bouge que si le type change de nature, et ce qu'elle remplace revient", async () => {
  const t = await charger();
  const route = { route: true };
  const autre = { route: false };
  // Réenregistrer sans changer de nature ne touche à rien, même une fiche de la route rangée dans « Autres ».
  assert.equal(t.suiviCategorie({ categorie: t.CATEGORIE_ROUTE }, autre, autre), null);
  assert.equal(t.suiviCategorie({ categorie: "Ferries and speedboats" }, route, route), null);
  assert.deepEqual(t.suiviCategorie({ categorie: "", contact: {} }, null, route), { categorie: t.CATEGORIE_ROUTE, contact: {} });
  assert.equal(t.suiviCategorie({ categorie: "Ferries, speedboats and transfers" }, autre, route), null);
  const aller = t.suiviCategorie({ categorie: "Boat tour", contact: { web: "x" } }, autre, route);
  assert.deepEqual(aller, { categorie: t.CATEGORIE_ROUTE, contact: { web: "x", categorie_avant: "Boat tour" } });
  assert.deepEqual(t.suiviCategorie(aller, route, autre), { categorie: "Boat tour", contact: { web: "x" } });
  assert.deepEqual(t.suiviCategorie({ categorie: t.CATEGORIE_ROUTE, contact: {} }, route, autre), { categorie: "", contact: {} });
  assert.equal(t.suiviCategorie({ categorie: "Taxi", contact: {} }, route, autre), null);
});
