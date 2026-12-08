// Tâches (MV-04, 29.11.2026) : ce qui se vérifie sans écran (tests/gestion-taches-mouvement.test.js). L'animation est dans taches-mouvement.mjs.
import { tr } from "./i18n.mjs";

// La grille de mouvement commune (audit du 29.11.2026) : trois durées, une courbe d'entrée et de déplacement, une courbe de sortie.
export const MOUVEMENT = { appui: 100, petit: 200, sortie: 120, annulation: 6000, entree: "cubic-bezier(0.2, 0, 0, 1)", courbeSortie: "cubic-bezier(0.3, 0, 1, 1)" };

// « 180ms », « 0.2s » : une durée de :root en millisecondes ; sans jeton lisible, le repli de la grille.
export function enMs(valeur, repli) {
  const m = /^\s*(\d*\.?\d+)(ms|s)\s*$/.exec(String(valeur || ""));
  return m ? Math.round(Number(m[1]) * (m[2] === "s" ? 1000 : 1)) : repli;
}

export const erreurTitre = (titre) => (String(titre ?? "").trim() ? "" : tr("Indiquez la tâche à faire."));

// Une tâche a-t-elle changé ailleurs ? Les échéances et les cases comparées telles quelles, un vide valant un autre vide.
export const CHAMPS_TACHE = ["titre", "description", "echeance", "assignee_id", "fait"];
export const changeAilleurs = (vue, base, champs = CHAMPS_TACHE) => champs.some((c) => (vue[c] || "") !== (base[c] || ""));

// Un seul message « Annuler » à la fois pour toutes les actions sur les tâches : il est remplacé à chaque nouvelle action et « Annuler »
// défait la dernière. `afficher(resume, annuler, parti)` montre le message et rend { retirer() } ; `parti()` s'appelle quand il s'en va
// de lui-même : les actions qu'il couvrait sont alors définitives (`valider`).
export function pileAnnulable({ afficher }) {
  let pile = [];
  let message = null;
  const oter = () => {
    const m = message;
    message = null;
    if (m) m.retirer();
  };
  function montrer() {
    oter();
    if (!pile.length) return;
    const genres = new Set(pile.map((a) => a.genre));
    let moi = null;
    moi = afficher({ n: pile.length, genre: genres.size === 1 ? pile[0].genre : "mixte" }, annulerDerniere, () => {
      if (message !== moi) return;
      const couvertes = pile;
      pile = [];
      message = null;
      for (const a of couvertes) a.valider && a.valider();
    });
    message = moi;
  }
  function annulerDerniere() {
    const action = pile.pop();
    if (!action) return false;
    oter();
    action.annuler(pile.length);
    montrer();
    return true;
  }
  return {
    ajouter(action) {
      pile.push(action);
      montrer();
    },
    annulerDerniere,
    derniere: () => pile[pile.length - 1] || null,
  };
}

// Suppression annulable : la tâche est masquée tout de suite et n'est retirée de la base qu'une fois le message « Annuler » parti
// (`executer`, appelé par pileAnnulable). « Annuler » avant cela ne perd rien : aucune écriture n'a eu lieu. Un échec la fait revenir.
// `garder` : là où les suppressions en attente survivent à la fermeture de la page ({ lire(), ecrire(ids) }). Rien n'est écrit en urgence :
// au lancement suivant elles sont de nouveau proposées, avec « Annuler ».
export function suppressionsDifferees({ supprimer, reussie = () => {}, echec = () => {}, garder = { lire: () => [], ecrire: () => {} }, auLancement = null }) {
  const attente = new Map(); // id → { partie }
  let auDepart = null; // ce qui attendait au lancement : un autre onglet ouvert au même moment garde ses propres suppressions
  async function executer(id) {
    const x = attente.get(id);
    if (!x || x.partie) return;
    x.partie = true;
    try {
      await supprimer(id);
      attente.delete(id);
      oublier(id);
      reussie(id);
    } catch (err) {
      attente.delete(id);
      oublier(id);
      echec(id, err);
    }
  }
  const oublier = (id) => garder.ecrire(garder.lire().filter((x) => x !== id));
  return {
    masquee: (id) => attente.has(id),
    demander(id) {
      if (attente.has(id)) return false;
      attente.set(id, { partie: false });
      garder.ecrire([...new Set([...garder.lire(), id])]);
      return true;
    },
    // true si la suppression est bien annulée ; false si elle est déjà partie vers la base.
    annuler(id) {
      const x = attente.get(id);
      if (!x || x.partie) return false;
      attente.delete(id);
      oublier(id);
      return true;
    },
    executer,
    // Ce qu'une page précédente a laissé en attente, parmi les tâches connues : à reproposer.
    laissees(connues) {
      const gardees = garder.lire();
      auDepart ||= auLancement ? auLancement() : gardees;
      return auDepart.filter((id) => gardees.includes(id) && !attente.has(id) && connues.has(id));
    },
  };
}

// La ligne qui reçoit le curseur quand celle qu'on vient de traiter s'en va : la suivante encore affichée, sinon la précédente.
export function ligneSuivante(ordre, id, presentes) {
  const la = new Set(presentes);
  const i = ordre.indexOf(id);
  if (i < 0) return null;
  return ordre.slice(i + 1).find((x) => la.has(x)) ?? ordre.slice(0, i).reverse().find((x) => la.has(x)) ?? null;
}

// Positions d'avant et d'après un redessin : ce qui s'est déplacé (de combien le ramener au départ) et ce qui apparaît.
export function deplacements(avant, apres) {
  const out = [];
  for (const [cle, b] of apres) {
    const a = avant.get(cle);
    if (!a) {
      if (cle.startsWith("t:")) out.push({ cle, entre: true });
      continue;
    }
    const dx = Math.round(a.left - b.left);
    const dy = Math.round(a.top - b.top);
    if (dx || dy) out.push({ cle, dx, dy });
  }
  return out;
}
