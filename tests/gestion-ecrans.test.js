// « Personnaliser » (14.12.2026) : menu, barre, blocs d'Aujourd'hui, colonnes, vues, formulaires et noms des statuts. La règle qui compte :
// sans réglage, rien ne change ; avec un réglage, rien ne se perd.
const test = require("node:test");
const assert = require("node:assert/strict");

const base = () => ({
  principales: [{ cle: "tableau" }, { cle: "dossiers" }, { cle: "clients" }],
  reglages: { cle: "reglages" },
  autres: [{ titre: "A", items: [{ cle: "taches" }, { cle: "trajets" }] }, { titre: "B", items: [{ cle: "journal" }] }],
});
const cles = (m) => ({ haut: m.principales.map((e) => e.cle), plus: m.autres.flatMap((g) => g.items.map((e) => e.cle)) });

test("sans réglage : le menu, la barre et Aujourd'hui sont ceux de départ", async () => {
  const E = await import("../src/gestion/js/ecrans-calc.mjs");
  E.reglerEcrans(undefined, "u", "e");
  const m = base();
  assert.equal(E.disposerMenu(m), m);
  const barre = ["tableau", "dossiers", "dire", "clients", "plus"];
  assert.equal(E.disposerBarre(barre, () => true), barre);
  assert.deepEqual(E.ordreBlocs(), ["prepare", "demandes", "afaire", "locations"]);
  assert.equal(E.blocVisible("afaire"), true);
  assert.equal(E.ongletDepart(), "jour");
  assert.equal(E.nomEcran("dossiers", "Dossiers"), "Dossiers");
  assert.equal(E.statutRenomme("dossier", "solde"), "");
});

test("menu : ordre, mise en haut, masqués ; un écran apparu depuis garde sa place et les fixes restent", async () => {
  const E = await import("../src/gestion/js/ecrans-calc.mjs");
  const conf = { haut: ["trajets", "tableau", "inconnu"], plus: ["clients", "dossiers"], masques: ["journal", "tableau", "reglages"] };
  const m = E.disposerMenu(base(), conf);
  // « taches » n'était pas réglé : il reste dans « Plus ». Aujourd'hui ne se masque pas.
  assert.deepEqual(cles(m), { haut: ["trajets", "tableau"], plus: ["clients", "dossiers", "taches"] });
  assert.equal(m.reglages.cle, "reglages");
  assert.equal(E.cleMasquee("journal", conf), true);
  assert.equal(E.cleMasquee("tableau", conf), false);
});

test("barre : places choisies, place vide, écran sans droit remplacé par celui de départ, jamais deux fois le même", async () => {
  const E = await import("../src/gestion/js/ecrans-calc.mjs");
  const barre = ["tableau", "dossiers", "dire", "clients", "plus"];
  const dispo = (c) => c !== "comptabilite";
  assert.deepEqual(E.disposerBarre(barre, dispo, ["clients", "tableau", "taches"]), ["clients", "tableau", "dire", "taches", "plus"]);
  assert.deepEqual(E.disposerBarre(barre, dispo, ["comptabilite", "", "taches"]), ["tableau", "dire", "taches", "plus"]);
  assert.deepEqual(E.disposerBarre(barre, dispo, ["clients", "clients", "clients"]), ["clients", "dire", "plus"]);
});

test("la personne passe devant l'entreprise, sur son appareil, et se retire", async () => {
  const E = await import("../src/gestion/js/ecrans-calc.mjs");
  E.reglerEcrans({ accueil: { masques: ["locations"] }, statuts: { dossier: { solde: " Payé " } } }, "u2", "e2");
  assert.equal(E.blocVisible("locations"), false);
  E.ecrirePerso({ accueil: { masques: [], depart: "afaire" } });
  assert.equal(E.blocVisible("locations"), true);
  assert.equal(E.ongletDepart(), "afaire");
  E.ecrirePerso({});
  assert.equal(E.blocVisible("locations"), false);
  assert.equal(E.statutRenomme("dossier", "solde"), "Payé");
  assert.equal(E.nomStatutDossier("solde"), "Payé");
  assert.equal(E.nomStatutDossier("annule"), "Annulé");
  // Une autre personne ou une autre entreprise ne reçoit pas ces choix.
  E.reglerEcrans({}, "u3", "e2");
  assert.equal(E.blocVisible("locations"), true);
});

const cx = (plus = {}) => ({ taxi: false, agence: false, voir: true, netsDossiers: true, nets: true, du: true, devise: "XXX", reglages: { champs_fiches: [{ objet: "partenaire", cle: "permis", libelle: "Permis", type: "oui_non" }] }, defs: [{ objet: "client", cle: "regime", libelle: "Régime", type: "texte" }], formats: { oui: "Oui", non: "Non", date: (x) => x, nombre: String }, nomPartenaire: () => "", partenaireDe: () => null, telephoneDe: () => "", ...plus });

test("colonnes : sans réglage celles de départ ; réglées, dans l'ordre choisi, la colonne fixe reste, une colonne apparue depuis aussi", async () => {
  const L = await import("../src/gestion/js/ecrans-listes-calc.mjs");
  const spec = L.colonnesDe("clients", cx());
  assert.deepEqual(L.choisirColonnes(spec).map((c) => c.cle), ["nom", "tel", "n", "prochaine", "reste"]);
  const conf = { colonnes: ["email", "tel", "cc:regime", "disparue"], connues: ["nom", "tel", "n", "prochaine", "email"] };
  // « nom » est fixe, « reste » n'était pas connu au moment du réglage (droit reçu depuis).
  assert.deepEqual(L.choisirColonnes(spec, conf).map((c) => c.cle), ["nom", "email", "tel", "cc:regime", "reste"]);
  // Sans le droit de voir l'argent, la colonne n'existe pas, réglée ou non.
  assert.ok(!L.colonnesDe("clients", cx({ voir: false })).some((c) => c.cle === "reste"));
  assert.ok(!L.colonnesDe("tarifs", cx({ nets: false })).some((c) => c.cle === "net" || c.cle === "marge"));
});

test("colonnes ajoutées : champs de l'agence et zone se lisent et se trient, les vides en dernier", async () => {
  const L = await import("../src/gestion/js/ecrans-listes-calc.mjs");
  const spec = L.colonnesDe("partenaires", cx());
  const permis = spec.find((c) => c.cle === "cf:permis");
  assert.equal(permis.texte({ contact: { champs: { permis: true } } }), "Oui");
  assert.equal(permis.texte({ contact: {} }), "");
  assert.equal(permis.valeur({ contact: {} }), null);
  assert.equal(spec.find((c) => c.cle === "zone").texte({ contact: { zone: " Nord " } }), "Nord");
  const l = [null, "b", "a"];
  assert.deepEqual([...l].sort((a, b) => L.comparerValeurs(a, b, 1)), ["a", "b", null]);
  assert.deepEqual([...l].sort((a, b) => L.comparerValeurs(a, b, -1)), ["b", "a", null]);
});

test("vues et tri de départ : la vue choisie complète le réglage ; un tri impossible est ignoré", async () => {
  const E = await import("../src/gestion/js/ecrans-calc.mjs");
  const L = await import("../src/gestion/js/ecrans-listes-calc.mjs");
  E.reglerEcrans({ listes: { dossiers: { tri: { cle: "date", sens: -1 } } }, vues: { dossiers: [{ id: "v1", nom: "Dus", filtres: { onglet: "encaisser" }, tri: { cle: "client", sens: 1 }, colonnes: ["client"] }] } }, "u4", "e4");
  assert.deepEqual(L.triDeDepart("e4", "dossiers", cx()), { cle: "date", sens: -1 });
  // En agence, « par date » s'appelle « depart ».
  assert.deepEqual(L.triDeDepart("e4", "dossiers", cx({ agence: true })), { cle: "depart", sens: -1 });
  L.choisirVue("e4", "dossiers", "v1");
  assert.deepEqual(L.triDeDepart("e4", "dossiers", cx()), { cle: "client", sens: 1 });
  assert.deepEqual(L.confListe("e4", "dossiers").colonnes, ["client"]);
  assert.equal(L.vueActive("autre", "dossiers"), null);
  L.choisirVue("e4", "dossiers", "");
  E.reglerEcrans({ listes: { clients: { tri: { cle: "reste" } } } }, "u4", "e4");
  assert.equal(L.triDeDepart("e4", "clients", cx({ voir: false })), null);
  // « Pour moi » : une liste à la fois, et la retirer rend celle de l'entreprise.
  const couche = L.poserDans({}, "listes", "clients", { colonnes: ["nom"] });
  assert.deepEqual(couche, { listes: { clients: { colonnes: ["nom"] } } });
  assert.deepEqual(L.poserDans(couche, "listes", "clients", null), {});
});

test("formulaires : un champ nécessaire ne se masque pas, un champ masqué n'est pas exigé, rien de vide n'est gardé", async () => {
  const F = await import("../src/gestion/js/ecrans-formulaires-calc.mjs");
  const r = F.nettoyerRegles("tarif", {
    prix: { masque: true, nom: " Tarif public " },
    horaires: { masque: true, requis: true },
    duree: { defaut: "4 h" },
    bateau: { nom: "  ", masque: false },
    libelle: { defaut: "x" },
    inconnu: { masque: true },
  });
  assert.deepEqual(r, { prix: { nom: "Tarif public" }, horaires: { masque: true }, duree: { defaut: "4 h" } });
  for (const [form, def] of Object.entries(F.FORMULAIRES)) {
    const clesVues = def.champs.map((c) => c.cle);
    assert.equal(new Set(clesVues).size, clesVues.length, form);
  }
});

test("formulaires : chaque champ réglable existe bien dans un écran", async () => {
  const fs = require("node:fs");
  const F = await import("../src/gestion/js/ecrans-formulaires-calc.mjs");
  const code = ["clients", "partenaires", "dossiers", "dossier", "nouveau-excursions", "reservations"].map((f) => fs.readFileSync(`src/gestion/js/views/${f}.mjs`, "utf8")).join("\n");
  for (const def of Object.values(F.FORMULAIRES)) for (const c of def.champs) for (const id of c.ids) assert.ok(code.includes(`id: "${id}"`) || code.includes(`("${id}"`), `${c.cle} : #${id}`);
});
