// MV-04 (audit du 29.11.2026) : suppression annulable, curseur après le départ d'une ligne, déplacements sans saut.
const test = require("node:test");
const assert = require("node:assert/strict");

const calc = () => import("../src/gestion/js/taches-calc.mjs");

async function file({ echouer = false } = {}) {
  const { suppressionsDifferees } = await calc();
  const journal = [];
  const f = suppressionsDifferees({
    supprimer: async (id) => { if (echouer) throw new Error("coupure"); journal.push(`supprimé ${id}`); },
    echec: (id, err) => journal.push(`échec ${id} ${err.message}`),
  });
  return { f, journal };
}

test("suppression : masquée tout de suite, écrite seulement quand le message s'en va, jamais deux fois", async () => {
  const { f, journal } = await file();
  assert.equal(f.demander("t1"), true);
  assert.equal(f.demander("t1"), false);
  assert.equal(f.masquee("t1"), true);
  assert.deepEqual(journal, []);
  await f.executer("t1");
  await f.executer("t1");
  assert.deepEqual(journal, ["supprimé t1"]);
  assert.equal(f.masquee("t1"), false);
});

test("suppression annulée avant le départ du message : rien n'est écrit", async () => {
  const { f, journal } = await file();
  f.demander("t1");
  assert.equal(f.annuler("t1"), true);
  assert.equal(f.annuler("t1"), false);
  assert.equal(f.masquee("t1"), false);
  await f.executer("t1");
  assert.deepEqual(journal, []);
});

test("suppression refusée : la tâche revient et l'échec se dit", async () => {
  const { f, journal } = await file({ echouer: true });
  f.demander("t1");
  await f.executer("t1");
  assert.equal(f.masquee("t1"), false);
  assert.deepEqual(journal, ["échec t1 coupure"]);
});

test("suppression : une fois partie vers la base, « Annuler » le dit", async () => {
  const { suppressionsDifferees } = await calc();
  let finir;
  const f = suppressionsDifferees({ supprimer: () => new Promise((r) => (finir = r)) });
  f.demander("t1");
  const fin = f.executer("t1");
  assert.equal(f.annuler("t1"), false);
  assert.equal(f.masquee("t1"), true, "encore masquée tant que la base n'a pas répondu");
  finir();
  await fin;
  assert.equal(f.masquee("t1"), false);
});

test("page fermée pendant l'attente : rien n'est écrit, la suppression est de nouveau proposée au lancement suivant", async () => {
  const { suppressionsDifferees } = await calc();
  let rangees = [];
  const garder = { lire: () => rangees, ecrire: (ids) => (rangees = ids) };
  const journal = [];
  const avant = suppressionsDifferees({ supprimer: async (id) => journal.push(id), garder });
  avant.demander("t1");
  avant.demander("t2");
  avant.annuler("t2");
  assert.deepEqual(rangees, ["t1"]);
  // La page suivante : rien n'a été écrit, la tâche encore là est à reproposer.
  const apres = suppressionsDifferees({ supprimer: async (id) => journal.push(id), garder });
  assert.deepEqual(apres.laissees(new Set(["t1", "t3"])), ["t1"]);
  assert.deepEqual(journal, []);
  apres.demander("t1");
  assert.deepEqual(apres.laissees(new Set(["t1"])), []);
  await apres.executer("t1");
  assert.deepEqual([journal, rangees], [["t1"], []]);
  // Une attente née ensuite ailleurs (autre onglet) n'est pas reprise par une page déjà lancée.
  rangees = ["t3"];
  assert.deepEqual(apres.laissees(new Set(["t3"])), []);
});

test("deux appareils : un changement fait ailleurs se voit avant d'écrire, un vide vaut un vide", async () => {
  const { changeAilleurs } = await calc();
  const vue = { titre: "Rappeler", description: "", echeance: null, assignee_id: "u1", fait: false };
  assert.equal(changeAilleurs(vue, { ...vue, description: null, echeance: "" }), false);
  assert.equal(changeAilleurs(vue, { ...vue, titre: "Rappeler demain" }), true);
  assert.equal(changeAilleurs(vue, { ...vue, fait: true }, ["fait"]), true);
  assert.equal(changeAilleurs({ fait: true }, { ...vue, fait: true, titre: "autre" }, ["fait"]), false);
});

// Un message factice : ce qu'il affiche, et de quoi le faire partir tout seul.
function messages() {
  const vus = [];
  return { vus, afficher: (resume, annuler, parti) => { const m = { resume, annuler, parti, retire: false, retirer() { this.retire = true; } }; vus.push(m); return m; } };
}

test("un seul message : remplacé à chaque action, « Annuler » défait la dernière", async () => {
  const { pileAnnulable } = await calc();
  const { vus, afficher } = messages();
  const pile = pileAnnulable({ afficher });
  const journal = [];
  const action = (genre, nom) => ({ genre, annuler: (n) => journal.push(`annulé ${nom}, reste ${n}`), valider: () => journal.push(`définitif ${nom}`) });
  pile.ajouter(action("faite", "a"));
  pile.ajouter(action("faite", "b"));
  assert.deepEqual(vus.map((m) => [m.resume.n, m.resume.genre, m.retire]), [[1, "faite", true], [2, "faite", false]]);
  vus[0].parti();
  assert.deepEqual(journal, [], "un message remplacé ne valide rien");
  pile.ajouter(action("supprimee", "c"));
  assert.equal(vus.at(-1).resume.genre, "mixte");
  assert.equal(pile.annulerDerniere(), true);
  assert.deepEqual(journal, ["annulé c, reste 2"]);
  assert.deepEqual([vus.at(-1).resume.n, vus.at(-1).resume.genre], [2, "faite"]);
  vus.at(-1).parti();
  assert.deepEqual(journal.slice(1), ["définitif a", "définitif b"]);
  assert.equal(pile.annulerDerniere(), false);
});

test("jetons : les durées viennent de :root, la grille sert de repli ; la feuille n'écrit plus de repli des jetons présents", async () => {
  const { enMs } = await calc();
  assert.equal(enMs("0.18s", 1), 180);
  assert.equal(enMs(" 200ms ", 1), 200);
  assert.equal(enMs("", 120), 120);
  const css = require("node:fs").readFileSync("src/gestion/css/formulaires-taches.css", "utf8");
  assert.doesNotMatch(css, /var\(--(cible|rayon-carte|rayon-puce|haut-barre),/);
  for (const m of css.matchAll(/(?:^|[;{]\s*)(?:margin|padding)[a-z-]*:\s*([^;}]+)/gm)) for (const v of m[1].matchAll(/(?<![\w.-])(\d+)px/g)) assert.equal(Number(v[1]) % 4, 0, m[0]);
});

test("R386-01 : la tâche part avec un identifiant gardé hors de l'écran, avant l'écriture", () => {
  const vue = require("node:fs").readFileSync("src/gestion/js/views/taches.mjs", "utf8");
  const ecrire = vue.slice(vue.indexOf("async function ecrireTache"), vue.indexOf("// Formulaire d'ajout."));
  assert.ok(ecrire.indexOf("garde.garder(") < ecrire.indexOf("ecrireUneFois("), "gardée avant d'écrire");
  assert.ok(ecrire.indexOf("garde.oublier()") > ecrire.indexOf("ecrireUneFois("), "oubliée seulement une fois écrite");
  assert.match(ecrire, /inserer\("taches", \{ id: idTache, \.\.\.ligne \}\)/);
});

test("fiche dossier et accueil : chaque liste de tâches garde le curseur pendant un redessin du routeur", () => {
  const vue = require("node:fs").readFileSync("src/gestion/js/views/taches.mjs", "utf8");
  assert.match(vue, /export function listeTaches\([^\n]*\{\n  garderFoyer\(\);/);
});

test("curseur : la ligne suivante encore affichée, sinon la précédente, sinon aucune", async () => {
  const { ligneSuivante } = await calc();
  const ordre = ["a", "b", "c", "d"];
  assert.equal(ligneSuivante(ordre, "b", ["a", "c", "d"]), "c");
  assert.equal(ligneSuivante(ordre, "b", ["a", "d"]), "d");
  assert.equal(ligneSuivante(ordre, "d", ["a", "b"]), "b");
  assert.equal(ligneSuivante(ordre, "a", []), null);
  assert.equal(ligneSuivante(ordre, "z", ["a"]), null);
});

test("déplacements : de combien ramener chaque bloc, les lignes nouvelles apparaissent, l'immobile ne bouge pas", async () => {
  const { deplacements } = await calc();
  const r = (top, left = 0) => ({ top, left });
  const avant = new Map([["t:a", r(100)], ["t:b", r(160)], ["b:H2#1", r(300)]]);
  const apres = new Map([["t:b", r(100)], ["b:H2#1", r(300.2)], ["t:n", r(160)], ["b:P#1", r(400)]]);
  assert.deepEqual(deplacements(avant, apres), [{ cle: "t:b", dx: 0, dy: 60 }, { cle: "t:n", entre: true }]);
});

test("grille de mouvement : trois durées, courbes d'entrée et de sortie, « Annuler » 6 s", async () => {
  const { MOUVEMENT, erreurTitre } = await calc();
  assert.deepEqual([MOUVEMENT.appui, MOUVEMENT.petit, MOUVEMENT.sortie, MOUVEMENT.annulation], [100, 180, 120, 6000]);
  assert.equal(MOUVEMENT.entree, "cubic-bezier(0.2, 0, 0, 1)");
  assert.equal(MOUVEMENT.courbeSortie, "cubic-bezier(0.3, 0, 1, 1)");
  assert.equal(erreurTitre("  "), "Indiquez la tâche à faire.");
  assert.equal(erreurTitre("Rappeler"), "");
});
