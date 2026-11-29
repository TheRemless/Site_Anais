// MV-04 (audit du 29.11.2026) : suppression annulable, curseur après le départ d'une ligne, déplacements sans saut.
const test = require("node:test");
const assert = require("node:assert/strict");

const calc = () => import("../src/gestion/js/taches-calc.mjs");

// Un minuteur à la main : rien ne dépend de l'horloge.
function horloge() {
  const prevus = new Map();
  let n = 0;
  return {
    planifier: (f) => (prevus.set(++n, f), n),
    deplanifier: (m) => prevus.delete(m),
    echoir: async () => { for (const [m, f] of [...prevus]) { prevus.delete(m); await f(); } },
    prevus,
  };
}
async function file({ echouer = false } = {}) {
  const { suppressionsDifferees } = await calc();
  const h = horloge();
  const journal = [];
  const f = suppressionsDifferees({
    supprimer: async (id) => { if (echouer) throw new Error("coupure"); journal.push(`supprimé ${id}`); },
    echec: (id, err) => journal.push(`échec ${id} ${err.message}`),
    planifier: h.planifier,
    deplanifier: h.deplanifier,
  });
  return { f, h, journal };
}

test("suppression : masquée tout de suite, écrite seulement après le délai, jamais deux fois", async () => {
  const { f, h, journal } = await file();
  assert.equal(f.demander("t1"), true);
  assert.equal(f.demander("t1"), false);
  assert.equal(f.masquee("t1"), true);
  assert.deepEqual(journal, []);
  await h.echoir();
  assert.deepEqual(journal, ["supprimé t1"]);
  assert.equal(f.masquee("t1"), false);
});

test("suppression annulée avant le délai : rien n'est écrit", async () => {
  const { f, h, journal } = await file();
  f.demander("t1");
  assert.equal(f.annuler("t1"), true);
  assert.equal(f.annuler("t1"), false);
  assert.equal(f.masquee("t1"), false);
  assert.equal(h.prevus.size, 0);
  await h.echoir();
  assert.deepEqual(journal, []);
});

test("suppression refusée : la tâche revient et l'échec se dit", async () => {
  const { f, h, journal } = await file({ echouer: true });
  f.demander("t1");
  await h.echoir();
  assert.equal(f.masquee("t1"), false);
  assert.deepEqual(journal, ["échec t1 coupure"]);
});

test("suppression : une fois partie vers la base, « Annuler » le dit ; à la fermeture, ce qui attend part", async () => {
  const { suppressionsDifferees } = await calc();
  const h = horloge();
  let finir;
  const partis = [];
  const f = suppressionsDifferees({ supprimer: (id) => new Promise((r) => { partis.push(id); finir = r; }), planifier: h.planifier, deplanifier: h.deplanifier });
  f.demander("t1");
  const fin = f.vider();
  assert.deepEqual(partis, ["t1"]);
  assert.equal(f.annuler("t1"), false);
  assert.equal(f.masquee("t1"), true, "encore masquée tant que la base n'a pas répondu");
  finir();
  await fin;
  assert.equal(f.masquee("t1"), false);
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
