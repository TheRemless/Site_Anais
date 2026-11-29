// tests/gestion-i18n-visible.test.js : garde-fou G4, toute chaîne visible passe par tr(), en cliquet.
// Tout le code des écrans (js/**, démo et dictionnaires anglais exceptés). Mode d'emploi des plafonds dans aides-code-en-dur.js.
// La traduction de chaque tr() est déjà contrôlée par gestion-i18n.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const a = require("./aides-code-en-dur.js");

test("G4 : aucun nouveau texte visible hors tr()", () => {
  assert.deepEqual(a.ecarts(a.releverTout().G4, a.lirePlafonds().G4), [], `
Passez le texte par tr("…") (et sa traduction dans un fichier i18n-en) au lieu d'un ternaire « en ? … » ou d'un littéral.
S'il est légitime, marquez la ligne : // code-en-dur: <raison>. Après un nettoyage : node tests/aides-code-en-dur.js baisser`);
});

const g4 = (code) => a.g4("src/gestion/js/views/essai.mjs", code).occurrences.map((o) => o.regle).sort();
const ATTRIBUT = "attribut hors tr()";

test("G4 refuse les ternaires de langue et les attributs visibles écrits en dur", () => {
  assert.deepEqual(g4('const t = en ? "Save" : "Enregistrer";'), ["ternaire de langue"]);
  assert.deepEqual(g4('h("input", { placeholder: "Nom du client" });'), [ATTRIBUT]);
  assert.deepEqual(g4('h("button", { title: x ? "Fermer" : tr("Ouvrir"), "aria-label": `Dossier ${n}` });'), [ATTRIBUT, ATTRIBUT]);
  assert.deepEqual(g4('e.textContent = "Envoyé"; e.title = nom || "Sans nom"; e.setAttribute("aria-label", "Menu");'), [ATTRIBUT, ATTRIBUT, ATTRIBUT]);
  assert.deepEqual(g4('const html = `<input placeholder="Rechercher">`;'), [ATTRIBUT]);
});

test("G4 refuse les textes enfants de h(), les messages, les images et le HTML écrits en dur", () => {
  const TEXTE = "texte hors tr()";
  for (const c of ['h("p", null, "Bonjour à tous")', 'h("p", {}, ok ? [tr("a"), "Fermé"] : null)', 'toast("Envoyé")', 'confirm("Supprimer ?")', 'window.alert("Erreur")', 'e.innerHTML = "Fermé"', 'x = `<b>Fermé</b>`', 'e.innerHTML = "<b>Fermé</b>"', 'h("x", { text: "Fermé" })', 'e.append("Fermé")']) assert.deepEqual(g4(c), [TEXTE], c);
  assert.deepEqual(g4('h("img", { alt: "Plage" })'), [ATTRIBUT]);
  assert.deepEqual(g4('h("div", { class: "carte" }, nom, tr("Oui"), " · ", `${n} km`); form.append("fichier", f); toast(tr("Envoyé")); x = `<p>${nom}</p>`;'), []);
});

test("G4 laisse passer tr(), les variables, les symboles, les unités et les exceptions", () => {
  assert.deepEqual(g4('h("input", { placeholder: tr("Nom"), title: aide, "aria-label": libelle(x), value: "abc" });'), []);
  assert.deepEqual(g4('e.textContent = ""; e.textContent = `${n} km`; e.textContent = "→ 3 h"; e.title = "Booking confirmation";'), []);
  assert.deepEqual(g4('h("select", { "aria-label": "Langue / Language" }); const ouvert = bien ?? "x"; // en ? "x"'), []);
  assert.deepEqual(g4('e.textContent = "Wise"; // code-en-dur: nom de produit'), []);
  assert.deepEqual(g4('e.textContent = en ? "Wise" : x; // code-en-dur: x'), ["attribut hors tr()", "ternaire de langue"]);
});
